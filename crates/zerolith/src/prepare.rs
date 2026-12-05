//! The template prepare pass for `zerolith build`, mirroring
//! `prepare.ts` in the Vite plugin: every `html` and `svg` literal is
//! scanned ahead of time, and the lowered module registers the markup and the part table
//! next to the literal through the core's `prepared`, so the browser binds
//! the template without scanning it. The parity test holds the output to
//! the plugin's, byte for byte.

use std::collections::{BTreeSet, HashMap, HashSet};

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    BindingIdentifier, Expression, Function, IdentifierReference, ImportDeclarationSpecifier,
    Program, Statement, StaticMemberExpression, TSExternalModuleDeclaration, TSGlobalDeclaration,
    TSInterfaceDeclaration, TSNamespaceDeclaration, TSType, TSTypeAliasDeclaration,
    TSTypeParameterDeclaration, TaggedTemplateExpression,
};
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Parser;
use oxc_semantic::ScopeFlags;
use oxc_span::{GetSpan, SourceType, Span};

use crate::lint::position;
use crate::scan::scan;
use crate::transform::{Edit, TransformError, apply_edits, fail, json, parse_errors, prologue_end};

/// Why a template's strings cannot be carried: an escape with no value leaves its cooked string undefined.
const NO_VALUE: &str =
    "this template has an escape sequence with no value, which the prepare pass cannot lower";

/// Why a template's strings cannot be carried: half of a surrogate pair, which a Rust string cannot hold.
const LONE_SURROGATE: &str = "this template holds a lone surrogate, half of a character that takes two, which the prepare pass cannot carry; write the whole character, or move it into a binding";

/// The binding the lowered code imports `prepared` under, chosen not to clash with user code.
pub const PREPARED_BINDING: &str = "__zl_prepared";
/// The prefix of the hoisted template bindings, numbered per module.
pub const TEMPLATE_BINDING: &str = "__zl_t";
/// The prefix of the module-scope views of templates with no bindings, numbered like their templates.
pub const VIEW_BINDING: &str = "__zl_v";

const SPECIFIER: &str = "zerolith";

/// The template tags of zerolith the prepare pass lowers.
const TAGS: [&str; 2] = ["html", "svg"];

/// The tag `name` is, when it is one the prepare pass lowers.
fn tag_named(name: &str) -> Option<&'static str> {
    TAGS.iter().copied().find(|tag| *tag == name)
}

/// Appended to the refusals a project can opt out of.
const NO_PREPARE_HINT: &str = "; build with --no-prepare to keep the scanner";

struct Template {
    span: Span,
    tag: Span,
    strings: Result<Vec<String>, &'static str>,
    expressions: Vec<Span>,
}

struct Finder<'s> {
    source: &'s str,
    locals: HashMap<String, &'static str>,
    namespaces: HashSet<String>,
    allowed: BTreeSet<u32>,
    templates: Vec<Template>,
    error: Option<TransformError>,
}

fn newlines(text: &str) -> String {
    "\n".repeat(text.matches('\n').count())
}

impl Finder<'_> {
    fn refuse(&mut self, message: &str, offset: u32) {
        if self.error.is_none() {
            let (line, column) = position(self.source, offset);
            self.error = Some(fail(format!(
                "{message} ({line}:{column}){NO_PREPARE_HINT}"
            )));
        }
    }

    fn tag_of(&self, expression: &Expression<'_>) -> Option<&'static str> {
        match expression {
            Expression::Identifier(identifier) => {
                self.locals.get(identifier.name.as_str()).copied()
            }
            Expression::StaticMemberExpression(member) => self.namespace_tag(member),
            _ => None,
        }
    }

    /// The tag a member of a namespace import of zerolith names, as `z.html` or `z.svg` does.
    fn namespace_tag(&self, member: &StaticMemberExpression<'_>) -> Option<&'static str> {
        match &member.object {
            Expression::Identifier(object) if self.namespaces.contains(object.name.as_str()) => {
                tag_named(member.property.name.as_str())
            }
            _ => None,
        }
    }

    /// Refuses a use of the tag `local` names, when it names one, other than as a template tag.
    fn refuse_local(&mut self, local: &str, offset: u32, what: &str) {
        if self.error.is_none()
            && !self.allowed.contains(&offset)
            && let Some(&tag) = self.locals.get(local)
        {
            let message =
                format!("{tag} from zerolith is {what}, which the prepare pass cannot follow");
            self.refuse(&message, offset);
        }
    }
}

impl<'a> Visit<'a> for Finder<'_> {
    fn visit_ts_type(&mut self, _it: &TSType<'a>) {}

    fn visit_ts_type_alias_declaration(&mut self, _it: &TSTypeAliasDeclaration<'a>) {}

    fn visit_ts_interface_declaration(&mut self, _it: &TSInterfaceDeclaration<'a>) {}

    fn visit_ts_type_parameter_declaration(&mut self, _it: &TSTypeParameterDeclaration<'a>) {}

    fn visit_ts_namespace_declaration(&mut self, it: &TSNamespaceDeclaration<'a>) {
        if !it.declare {
            walk::walk_ts_namespace_declaration(self, it);
        }
    }

    fn visit_ts_external_module_declaration(&mut self, _it: &TSExternalModuleDeclaration<'a>) {}

    fn visit_ts_global_declaration(&mut self, _it: &TSGlobalDeclaration<'a>) {}

    fn visit_function(&mut self, it: &Function<'a>, flags: ScopeFlags) {
        if it.body.is_some() && !it.declare {
            walk::walk_function(self, it, flags);
        }
    }

    fn visit_tagged_template_expression(&mut self, it: &TaggedTemplateExpression<'a>) {
        if self.error.is_some() {
            return;
        }
        if self.tag_of(&it.tag).is_some() {
            self.allowed.insert(it.tag.span().start);
            let strings: Result<Vec<String>, &'static str> = it
                .quasi
                .quasis
                .iter()
                .map(|quasi| match quasi.value.cooked {
                    None => Err(NO_VALUE),
                    Some(cooked) => cooked.as_str().map(str::to_string).ok_or(LONE_SURROGATE),
                })
                .collect();
            self.templates.push(Template {
                span: it.span,
                tag: it.tag.span(),
                strings,
                expressions: it
                    .quasi
                    .expressions
                    .iter()
                    .map(|expression| expression.span())
                    .collect(),
            });
        }
        walk::walk_tagged_template_expression(self, it);
    }

    fn visit_static_member_expression(&mut self, it: &StaticMemberExpression<'a>) {
        if self.error.is_some() {
            return;
        }
        if let Some(tag) = self.namespace_tag(it)
            && !self.allowed.contains(&it.span.start)
        {
            let message = format!(
                "{tag} from zerolith is used here other than as a template tag, which the prepare pass cannot follow"
            );
            self.refuse(&message, it.span.start);
            return;
        }
        walk::walk_static_member_expression(self, it);
    }

    fn visit_identifier_reference(&mut self, it: &IdentifierReference<'a>) {
        self.refuse_local(
            it.name.as_str(),
            it.span.start,
            "used here other than as a template tag",
        );
    }

    fn visit_binding_identifier(&mut self, it: &BindingIdentifier<'a>) {
        self.refuse_local(
            it.name.as_str(),
            it.span.start,
            "declared here as something else",
        );
    }
}

/// The tag a statement re-exports from zerolith: `html` for `export * from "zerolith"` and `export * as z from "zerolith"`, the tag named in `export { svg } from "zerolith"`, and none for any other statement.
fn reexported_tag(statement: &Statement<'_>) -> Option<&'static str> {
    match statement {
        Statement::ExportAllDeclaration(declaration) if declaration.source.value == SPECIFIER => {
            Some("html")
        }
        Statement::ExportFromDeclaration(declaration) if declaration.source.value == SPECIFIER => {
            declaration
                .specifiers
                .iter()
                .find_map(|specifier| tag_named(&specifier.local.name()))
        }
        _ => None,
    }
}

fn collect_imports(
    program: &Program<'_>,
    finder: &mut Finder<'_>,
) -> Result<Option<u32>, TransformError> {
    let mut first_statement = None;
    for statement in &program.body {
        if let Some(tag) = reexported_tag(statement) {
            let (line, column) = position(finder.source, statement.span().start);
            return Err(fail(format!(
                "{tag} from zerolith is re-exported here, so templates tagged through this module would reach the browser unprepared; import {tag} from zerolith in each module that uses it ({line}:{column}){NO_PREPARE_HINT}"
            )));
        }
        let Statement::ImportDeclaration(declaration) = statement else {
            first_statement.get_or_insert(statement.span().start);
            continue;
        };
        if declaration.source.value != SPECIFIER {
            continue;
        }
        let Some(specifiers) = &declaration.specifiers else {
            continue;
        };
        for specifier in specifiers {
            match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(import) => {
                    finder.allowed.insert(import.local.span.start);
                    if let Some(tag) = tag_named(&import.imported.name()) {
                        finder.locals.insert(import.local.name.to_string(), tag);
                    }
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(import) => {
                    finder.allowed.insert(import.local.span.start);
                    finder.namespaces.insert(import.local.name.to_string());
                }
                ImportDeclarationSpecifier::ImportDefaultSpecifier(import) => {
                    finder.allowed.insert(import.local.span.start);
                }
            }
        }
    }
    Ok(first_statement)
}

/// Prepares every `html` and `svg` literal of a JavaScript module; a module that imports neither from zerolith comes back unchanged.
pub fn prepare(source: &str) -> Result<String, TransformError> {
    prepare_source(source, SourceType::mjs())
}

/// Prepares every `html` and `svg` literal of a module of any source type, TypeScript and JSX included; types are skipped, as the Vite plugin skips them.
pub fn prepare_source(source: &str, source_type: SourceType) -> Result<String, TransformError> {
    if !source.contains(SPECIFIER) {
        return Ok(source.to_string());
    }
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if let Some(error) = parse_errors(parsed.diagnostics, source) {
        return Err(error);
    }
    let mut finder = Finder {
        source,
        locals: HashMap::new(),
        namespaces: HashSet::new(),
        allowed: BTreeSet::new(),
        templates: Vec::new(),
        error: None,
    };
    let first_statement = collect_imports(&parsed.program, &mut finder)?;
    if finder.locals.is_empty() && finder.namespaces.is_empty() {
        return Ok(source.to_string());
    }
    finder.visit_program(&parsed.program);
    if let Some(error) = finder.error {
        return Err(error);
    }
    if finder.templates.is_empty() {
        return Ok(source.to_string());
    }
    let head = prologue_end(&parsed.program);
    let mut edits = vec![Edit {
        start: head,
        end: head,
        text: format!("import {{ prepared as {PREPARED_BINDING} }} from \"zerolith/internal\";"),
    }];
    let mut hoisted = String::new();
    for (index, template) in finder.templates.iter().enumerate() {
        let strings = match &template.strings {
            Ok(strings) => strings,
            Err(reason) => {
                let (line, column) = position(source, template.span.start);
                return Err(fail(format!("{reason} ({line}:{column})")));
            }
        };
        let scanned = scan(strings).map_err(|error| {
            let (line, column) = position(source, template.span.start);
            fail(format!("{error} ({line}:{column})"))
        })?;
        let name = format!("{TEMPLATE_BINDING}{index}");
        let table: Vec<(u8, &str, &[String])> = scanned
            .parts
            .iter()
            .map(|part| (part.kind, part.name.as_str(), part.strings.as_slice()))
            .collect();
        hoisted.push_str(&format!(
            "const {name} = /*#__PURE__*/{PREPARED_BINDING}({}, {}, {});",
            serde_json::to_string(&vec![""; strings.len()]).unwrap_or_else(|_| "[]".to_string()),
            json(&scanned.markup),
            serde_json::to_string(&table).unwrap_or_else(|_| "[]".to_string())
        ));
        let slice = |span: Span| &source[span.start as usize..span.end as usize];
        let tag = slice(template.tag);
        let Some(first) = template.expressions.first() else {
            let view = format!("{VIEW_BINDING}{index}");
            hoisted.push_str(&format!("const {view} = /*#__PURE__*/{tag}({name});"));
            edits.push(Edit {
                start: template.span.start,
                end: template.span.end,
                text: format!("({view}{})", newlines(slice(template.span))),
            });
            continue;
        };
        edits.push(Edit {
            start: template.span.start,
            end: first.start,
            text: format!(
                "{tag}({name},{} ",
                newlines(&source[template.span.start as usize..first.start as usize])
            ),
        });
        for pair in template.expressions.windows(2) {
            let (previous, next) = (pair[0], pair[1]);
            edits.push(Edit {
                start: previous.end,
                end: next.start,
                text: format!(
                    ",{} ",
                    newlines(&source[previous.end as usize..next.start as usize])
                ),
            });
        }
        let last = template.expressions[template.expressions.len() - 1];
        edits.push(Edit {
            start: last.end,
            end: template.span.end,
            text: format!(
                "{})",
                newlines(&source[last.end as usize..template.span.end as usize])
            ),
        });
    }
    let at = first_statement.unwrap_or(source.len() as u32);
    edits.push(Edit {
        start: at,
        end: at,
        text: hoisted,
    });
    Ok(apply_edits(source, edits))
}

#[cfg(test)]
mod tests {
    use super::{prepare, prepare_source};
    use oxc_span::SourceType;
    use std::fs;
    use std::path::Path;

    #[test]
    fn skips_type_declarations_and_overloads_keeps_directives_first_and_refuses_lone_surrogates() {
        let typed = prepare_source(
            "import { html } from \"zerolith\";\ninterface Sanitizer { clean(html: string): string }\ntype html = string;\nfunction pick<html>(value: html): void;\nfunction pick(value: unknown) {}\nexport const v = html`<p>${1}</p>`;\n",
            SourceType::ts(),
        );
        assert!(typed.is_ok(), "{typed:?}");
        let directive = prepare(
            "\"use strict\";\nimport { html } from \"zerolith\";\nexport const v = html`<p>${1}</p>`;\n",
        )
        .unwrap();
        assert!(
            directive.starts_with("\"use strict\";import { prepared as __zl_prepared }"),
            "{directive}"
        );
        let surrogate =
            prepare("import { html } from \"zerolith\";\nexport const v = html`\\uD800`;\n")
                .unwrap_err()
                .to_string();
        assert!(surrogate.contains("holds a lone surrogate"), "{surrogate}");
    }

    /// The TypeScript half of the shared fixture: type declarations, overloads, labels, aliases, a directive, a namespace, and a parameter property, which both passes treat alike.
    #[test]
    fn matches_the_vite_plugin_on_the_shared_typescript_fixture() {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        if !repository.join("package.json").is_file() {
            return;
        }
        let fixture = repository.join("packages/vite/test/fixture-prepare");
        let input = fs::read_to_string(fixture.join("input.ts"))
            .expect("the shared fixture packages/vite/test/fixture-prepare/input.ts");
        let expected = fs::read_to_string(fixture.join("output.ts")).unwrap();
        assert_eq!(prepare_source(&input, SourceType::ts()).unwrap(), expected);
    }

    #[test]
    fn hoists_the_scan_and_calls_html_with_it() {
        let out = prepare("import { html } from \"zerolith\";\nexport const view = (cls, name) => html`<p class=\"${cls}\">${name}</p>`;\n").unwrap();
        assert!(out.starts_with(
            "import { prepared as __zl_prepared } from \"zerolith/internal\";import { html } from \"zerolith\";\n"
        ));
        assert!(out.contains("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\",\"\",\"\"], \"<p zl$0><!--zl$--></p>\", [[1,\"class\",[\"\",\"\"]],[0,\"\",[]]]);"));
        assert!(out.contains("export const view = (cls, name) => html(__zl_t0, cls, name);"));
    }

    #[test]
    fn keeps_line_counts_follows_aliases_and_hoists_before_the_first_statement() {
        let source = "import { html } from \"zerolith\";\n\nexport const list = (items) => html`\n    <ul>\n        ${items.map((item) => html`<li>${item}</li>`)}\n    </ul>\n`;\n";
        let out = prepare(source).unwrap();
        assert_eq!(out.lines().count(), source.lines().count());
        assert!(out.contains("html(__zl_t0,\n\n items.map((item) => html(__zl_t1, item))\n\n)"));
        assert!(
            prepare("import { html as h } from \"zerolith\";\nexport const v = h`<p></p>`;\n")
                .unwrap()
                .contains("const __zl_v0 = /*#__PURE__*/h(__zl_t0);")
        );
        assert!(
            prepare("import * as z from \"zerolith\";\nexport const v = z.html`<p></p>`;\n")
                .unwrap()
                .contains(
                    "const __zl_v0 = /*#__PURE__*/z.html(__zl_t0);export const v = (__zl_v0);"
                )
        );
        let top = prepare(
            "import { html, render } from \"zerolith\";\nrender(html`<p></p>`, \"#app\");\n",
        )
        .unwrap();
        assert_eq!(
            top.lines().nth(1),
            Some(
                "const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\"], \"<p></p>\", []);const __zl_v0 = /*#__PURE__*/html(__zl_t0);render((__zl_v0), \"#app\");"
            )
        );
        assert_eq!(
            prepare("import { render } from \"zerolith\";\nrender(1, \"#app\");\n").unwrap(),
            "import { render } from \"zerolith\";\nrender(1, \"#app\");\n"
        );
    }

    #[test]
    fn refuses_other_uses_of_html_and_templates_the_scanner_refuses() {
        let value = prepare("import { html } from \"zerolith\";\nconst tag = html;\n").unwrap_err();
        assert!(
            value.message.contains(
                "other than as a template tag, which the prepare pass cannot follow (2:13)"
            ),
            "{}",
            value.message
        );
        let shadow =
            prepare("import { html } from \"zerolith\";\nexport function f(html) { return 1; }\n")
                .unwrap_err();
        assert!(shadow.message.contains(
            "declared here as something else, which the prepare pass cannot follow (2:19)"
        ));
        let member =
            prepare("import * as z from \"zerolith\";\nconst tag = z.html;\n").unwrap_err();
        assert!(
            member.message.contains(
                "other than as a template tag, which the prepare pass cannot follow (2:13)"
            )
        );
        let key = prepare("import { html } from \"zerolith\";\nexport const o = { html: 1 };\nexport const p = o.html;\n").unwrap();
        assert!(key.contains("{ html: 1 }"));
        let bad = prepare(
            "import { html } from \"zerolith\";\nexport const v = (x) => html`<p ${x}></p>`;\n",
        )
        .unwrap_err();
        assert!(
            bad.message.contains("binding_in_tag_position"),
            "{}",
            bad.message
        );
        assert!(bad.message.contains("(2:25)"), "{}", bad.message);
    }

    #[test]
    fn prepares_svg_templates_and_names_svg_in_its_refusals() {
        let named = prepare(
            "import { svg } from \"zerolith\";\nexport const dot = (r) => svg`<circle r=${r}></circle>`;\n",
        )
        .unwrap();
        assert!(named.contains("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\",\"\"], \"<circle zl$0></circle>\", [[1,\"r\",[\"\",\"\"]]]);"));
        assert!(named.contains("export const dot = (r) => svg(__zl_t0, r);"));
        assert!(
            prepare("import { svg as s } from \"zerolith\";\nexport const v = s`<g></g>`;\n")
                .unwrap()
                .contains("const __zl_v0 = /*#__PURE__*/s(__zl_t0);")
        );
        assert!(
            prepare("import * as z from \"zerolith\";\nexport const v = z.svg`<g></g>`;\n")
                .unwrap()
                .contains("const __zl_v0 = /*#__PURE__*/z.svg(__zl_t0);")
        );
        let value = prepare("import { svg } from \"zerolith\";\nconst tag = svg;\n").unwrap_err();
        assert!(
            value.message.contains("svg from zerolith is used here other than as a template tag, which the prepare pass cannot follow (2:13)"),
            "{}",
            value.message
        );
        let member = prepare("import * as z from \"zerolith\";\nconst tag = z.svg;\n").unwrap_err();
        assert!(
            member.message.contains("svg from zerolith is used here"),
            "{}",
            member.message
        );
        for source in [
            "export { svg } from \"zerolith\";\n",
            "export { render, svg as tag } from \"zerolith\";\n",
        ] {
            let error = prepare(source).unwrap_err();
            assert!(
                error
                    .message
                    .contains("svg from zerolith is re-exported here"),
                "{}",
                error.message
            );
        }
    }

    #[test]
    fn refuses_re_exports_of_html() {
        for source in [
            "export * from \"zerolith\";\n",
            "export * as z from \"zerolith\";\n",
            "export { html } from \"zerolith\";\n",
            "export { html as tag, render } from \"zerolith\";\n",
        ] {
            let error = prepare(source).unwrap_err();
            assert!(
                error.message.contains("re-exported here"),
                "{}",
                error.message
            );
            assert!(error.message.contains("(1:1)"), "{}", error.message);
            assert!(error.message.ends_with("--no-prepare to keep the scanner"));
        }
        assert_eq!(
            prepare("export { render } from \"zerolith\";\n").unwrap(),
            "export { render } from \"zerolith\";\n"
        );
    }

    #[test]
    fn prepares_typescript_and_skips_types() {
        let source = "import { html } from \"zerolith\";
type Tag = typeof html;
export const view = (label: string): unknown => html`<p>${label as string}</p>`;
";
        let out = super::prepare_source(source, oxc_span::SourceType::ts()).unwrap();
        assert!(out.contains("html(__zl_t0, label as string)"), "{out}");
        assert!(out.contains("type Tag = typeof html;"), "{out}");
    }

    /// Compares with the fixture the Vite plugin's test reads. It is skipped only outside the repository, as in the published crate, which ships no fixture; in the repository a missing fixture fails.
    #[test]
    fn matches_the_vite_plugin_on_the_shared_fixture() {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        if !repository.join("package.json").is_file() {
            return;
        }
        let fixture = repository.join("packages/vite/test/fixture-prepare");
        let input = fs::read_to_string(fixture.join("input.js"))
            .expect("the shared fixture packages/vite/test/fixture-prepare/input.js");
        let expected = fs::read_to_string(fixture.join("output.js")).unwrap();
        assert_eq!(prepare(&input).unwrap(), expected);
    }
}
