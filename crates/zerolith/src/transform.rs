//! TypeScript and JSX to JavaScript. The dev server, the bundled build, and
//! the unbundled build hand `.ts`, `.tsx`, `.jsx`, and `.mts` sources
//! through here: the JSX lowering as text edits over the parser's tree,
//! mirroring the Vite plugin so both produce the same `html` calls, then
//! type stripping through oxc's transformer and code generation.

use std::cell::Cell;
use std::fmt;
use std::path::Path;

/// The HTML elements that take no end tag. Every other self-closing JSX element is written with one, since the HTML parser leaves `<div>` open and would nest the siblings that follow inside it, and inside `svg` and `math` an element closes only on an end tag or `/>`.
const VOID_ELEMENTS: [&str; 13] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Expression, JSXAttribute, JSXAttributeItem, JSXAttributeName, JSXAttributeValue, JSXChild,
    JSXElement, JSXElementName, JSXFragment, JSXMemberExpression, JSXMemberExpressionObject,
    Program,
};
use oxc_ast_visit::Visit;
use oxc_codegen::{Codegen, CodegenOptions};
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::{GetSpan, SourceType, Span};
use oxc_transformer::{TransformOptions, Transformer};

/// The binding the lowered code imports `html` under, chosen not to clash with user code.
pub const HTML_BINDING: &str = "__zl_html";

/// The binding the lowered code imports `svg` under, for a tree of elements only SVG has.
pub const SVG_BINDING: &str = "__zl_svg";

/// Elements only SVG has; a tree with one of them at its top, and none only HTML has, lowers to `svg`, so a component's shapes are created as SVG. `svg` itself, which starts SVG content in an `html` template, is not among them.
const SVG_ONLY: [&str; 58] = [
    "animate",
    "animateMotion",
    "animateTransform",
    "circle",
    "clipPath",
    "defs",
    "desc",
    "ellipse",
    "feBlend",
    "feColorMatrix",
    "feComponentTransfer",
    "feComposite",
    "feConvolveMatrix",
    "feDiffuseLighting",
    "feDisplacementMap",
    "feDistantLight",
    "feDropShadow",
    "feFlood",
    "feFuncA",
    "feFuncB",
    "feFuncG",
    "feFuncR",
    "feGaussianBlur",
    "feImage",
    "feMerge",
    "feMergeNode",
    "feMorphology",
    "feOffset",
    "fePointLight",
    "feSpecularLighting",
    "feSpotLight",
    "feTile",
    "feTurbulence",
    "filter",
    "foreignObject",
    "g",
    "image",
    "line",
    "linearGradient",
    "marker",
    "mask",
    "metadata",
    "mpath",
    "path",
    "pattern",
    "polygon",
    "polyline",
    "radialGradient",
    "rect",
    "set",
    "stop",
    "switch",
    "symbol",
    "text",
    "textPath",
    "tspan",
    "use",
    "view",
];

/// Why a source could not be transformed.
#[derive(Debug)]
pub struct TransformError {
    pub message: String,
}

impl fmt::Display for TransformError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for TransformError {}

pub(crate) fn fail(message: impl Into<String>) -> TransformError {
    TransformError {
        message: message.into(),
    }
}

/// Whether the dev server and the builds transform files with this extension to JavaScript.
pub fn transforms(extension: &str) -> bool {
    matches!(extension, "ts" | "mts" | "tsx" | "jsx")
}

/// Transforms one source as its extension says: JSX lowered, types stripped, JavaScript out.
pub fn transform(path: &Path, source: &str) -> Result<String, TransformError> {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("");
    match extension {
        "tsx" => {
            let lowered = lower_jsx(source, SourceType::tsx())?;
            strip_types(path, &lowered)
        }
        "jsx" => lower_jsx(source, SourceType::jsx()),
        "ts" | "mts" => strip_types(path, source),
        _ => Ok(source.to_string()),
    }
}

pub(crate) fn parse_errors(
    diagnostics: oxc_diagnostics::Diagnostics,
    source: &str,
) -> Option<TransformError> {
    diagnostics
        .into_vec()
        .into_iter()
        .next()
        .map(|diagnostic| fail(diagnostic.render_with_source_code(source.to_string())))
}

/// Removes the types from a TypeScript module and prints it as JavaScript. An import whose names are used only as types goes with them, as TypeScript removes it without `verbatimModuleSyntax` and as the bundled build does, so `zerolith dev`, `build --unbundled`, and `build` load the same modules.
pub fn strip_types(path: &Path, source: &str) -> Result<String, TransformError> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::ts()).parse();
    if let Some(error) = parse_errors(parsed.diagnostics, source) {
        return Err(error);
    }
    let mut program = parsed.program;
    let semantic = SemanticBuilder::new().build(&program);
    if let Some(error) = parse_errors(semantic.diagnostics, source) {
        return Err(error);
    }
    let scoping = semantic.semantic.into_scoping();
    let options = TransformOptions::default();
    let result =
        Transformer::new(&allocator, path, &options).build_with_scoping(scoping, &mut program);
    if let Some(error) = parse_errors(result.diagnostics, source) {
        return Err(error);
    }
    Ok(Codegen::new()
        .with_options(CodegenOptions::default())
        .build(&program)
        .code)
}

pub(crate) struct Edit {
    pub(crate) start: u32,
    pub(crate) end: u32,
    pub(crate) text: String,
}

pub(crate) fn apply_edits(text: &str, mut edits: Vec<Edit>) -> String {
    edits.sort_by(|a, b| a.start.cmp(&b.start).then(a.end.cmp(&b.end)));
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    for edit in edits {
        let start = edit.start as usize;
        let end = edit.end as usize;
        out.push_str(&text[cursor..start]);
        out.push_str(&edit.text);
        cursor = end;
    }
    out.push_str(&text[cursor..]);
    out
}

/// JSX text semantics: lines trimmed, whitespace-only lines dropped, the rest joined with one space.
fn clean_text(raw: &str) -> String {
    let lines: Vec<&str> = raw.split(['\n', '\r']).collect();
    let last_non_empty = lines
        .iter()
        .rposition(|line| line.chars().any(|c| c != ' ' && c != '\t'))
        .unwrap_or(0);
    let mut text = String::new();
    let count = lines.len();
    for (index, line) in lines.iter().enumerate() {
        let mut trimmed: String = line.replace('\t', " ");
        if index != 0 {
            trimmed = trimmed.trim_start_matches(' ').to_string();
        }
        if index != count - 1 {
            trimmed = trimmed.trim_end_matches(' ').to_string();
        }
        if !trimmed.is_empty() {
            text.push_str(&trimmed);
            if index != last_non_empty {
                text.push(' ');
            }
        }
    }
    text
}

/// Escapes text for the inside of a template literal.
fn literal(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('`', "\\`")
        .replace("${", "\\${")
}

fn member_name(expression: &JSXMemberExpression<'_>) -> String {
    let object = match &expression.object {
        JSXMemberExpressionObject::IdentifierReference(identifier) => identifier.name.to_string(),
        JSXMemberExpressionObject::MemberExpression(inner) => member_name(inner),
        JSXMemberExpressionObject::ThisExpression(_) => "this".to_string(),
    };
    format!("{object}.{}", expression.property.name)
}

fn element_name(name: &JSXElementName<'_>) -> String {
    match name {
        JSXElementName::Identifier(identifier) => identifier.name.to_string(),
        JSXElementName::IdentifierReference(identifier) => identifier.name.to_string(),
        JSXElementName::NamespacedName(namespaced) => {
            format!("{}:{}", namespaced.namespace.name, namespaced.name.name)
        }
        JSXElementName::MemberExpression(member) => member_name(member),
        JSXElementName::ThisExpression(_) => "this".to_string(),
    }
}

/// Names HTML and SVG both have, which leave the choice of tag to the elements inside them.
const SHARED: [&str; 4] = ["a", "script", "style", "title"];

/// Collects the intrinsic elements a list of JSX children puts at the top of its template, through the fragments it inlines.
fn outermost<'n, 'a>(children: &'n [JSXChild<'a>], found: &mut Vec<&'n JSXElement<'a>>) {
    for child in children {
        match child {
            JSXChild::Fragment(fragment) => outermost(&fragment.children, found),
            JSXChild::Element(element) if !is_component(&element.opening_element.name) => {
                found.push(element);
            }
            _ => {}
        }
    }
}

/// What the elements at the top of a template make its content: `Some(true)` for SVG when one of them is an element only SVG has and none is one only HTML has, `Some(false)` for HTML when one is only HTML's, and `None` when they leave it open, as names both have do, which look to the elements inside them, and a nested `svg`, which SVG and HTML content both hold.
fn settle(elements: &[&JSXElement<'_>]) -> Option<bool> {
    let mut svg = false;
    let mut shared = Vec::new();
    for element in elements {
        let name = element_name(&element.opening_element.name);
        if SVG_ONLY.contains(&name.as_str()) {
            svg = true;
        } else if SHARED.contains(&name.as_str()) {
            shared.push(*element);
        } else if name != "svg" {
            return Some(false);
        }
    }
    if svg {
        return Some(true);
    }
    if shared.is_empty() {
        return None;
    }
    let mut inner = Vec::new();
    for element in shared {
        outermost(&element.children, &mut inner);
    }
    settle(&inner)
}

/// Whether a tag is a component, as oxc reads it the way React does: a name that starts with a lowercase ASCII letter or holds a dash is an element, parsed as an `Identifier`, and any other name, as `<Card>`, `<_Row>`, `<$slot>`, `<ñandú>`, a member such as `<ui.Card>`, or `<this>`, is a component.
fn is_component(name: &JSXElementName<'_>) -> bool {
    !matches!(
        name,
        JSXElementName::Identifier(_) | JSXElementName::NamespacedName(_)
    )
}

/// The template attribute spelling of a JSX attribute name: `prop:value` is `.value`, `on:click` is `@click`, `bool:open` is `?open`.
fn attribute_name(name: &JSXAttributeName<'_>) -> String {
    match name {
        JSXAttributeName::Identifier(identifier) => identifier.name.to_string(),
        JSXAttributeName::NamespacedName(namespaced) => {
            let local = namespaced.name.name.as_str();
            match namespaced.namespace.name.as_str() {
                "prop" => format!(".{local}"),
                "on" => format!("@{local}"),
                "bool" => format!("?{local}"),
                "attr" => local.to_string(),
                other => format!("{other}:{local}"),
            }
        }
    }
}

fn is_identifier(text: &str) -> bool {
    let mut chars = text.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

pub(crate) fn json(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_string())
}

enum JsxNode<'n, 'a> {
    Element(&'n JSXElement<'a>),
    Fragment(&'n JSXFragment<'a>),
}

struct Lowering<'s> {
    source: &'s str,
    /// Whether a tree lowered to `html`, whose binding the module then imports.
    used_html: Cell<bool>,
    /// Whether a tree lowered to `svg`, whose binding the module then imports.
    used_svg: Cell<bool>,
    /// Whether the code being lowered sits in SVG content: an `svg` template's, or an `<svg>` element's outside a `<foreignObject>`.
    in_svg: Cell<bool>,
}

/// Collects the outermost JSX nodes under a node as edits relative to `base`.
struct Collector<'c, 's> {
    lowering: &'c Lowering<'s>,
    base: u32,
    edits: Vec<Edit>,
    error: Option<TransformError>,
}

impl<'c, 's> Collector<'c, 's> {
    fn record(&mut self, span: Span, node: JsxNode<'_, '_>) {
        if self.error.is_some() {
            return;
        }
        match self.lowering.view(node, None) {
            Ok(text) => self.edits.push(Edit {
                start: span.start - self.base,
                end: span.end - self.base,
                text,
            }),
            Err(error) => self.error = Some(error),
        }
    }
}

impl<'a> Visit<'a> for Collector<'_, '_> {
    fn visit_jsx_element(&mut self, it: &JSXElement<'a>) {
        self.record(it.span, JsxNode::Element(it));
    }

    fn visit_jsx_fragment(&mut self, it: &JSXFragment<'a>) {
        self.record(it.span, JsxNode::Fragment(it));
    }
}

impl Lowering<'_> {
    fn slice(&self, span: Span) -> &str {
        &self.source[span.start as usize..span.end as usize]
    }

    /// The source of an expression with every JSX inside it lowered.
    fn expression(&self, expression: &Expression<'_>) -> Result<String, TransformError> {
        let span = expression.span();
        let mut collector = Collector {
            lowering: self,
            base: span.start,
            edits: Vec::new(),
            error: None,
        };
        collector.visit_expression(expression);
        if let Some(error) = collector.error {
            return Err(error);
        }
        Ok(apply_edits(self.slice(span), collector.edits))
    }

    /// A whole JSX tree as an `html` call, or an `svg` one when the elements at its top make SVG content, padded to the lines it replaces; a tree they leave open takes `settled`, a decision made for it and its siblings, or else the content it sits in.
    fn view(&self, node: JsxNode<'_, '_>, settled: Option<bool>) -> Result<String, TransformError> {
        let mut top = Vec::new();
        match node {
            JsxNode::Element(element) => {
                if !is_component(&element.opening_element.name) {
                    top.push(element);
                }
            }
            JsxNode::Fragment(fragment) => outermost(&fragment.children, &mut top),
        }
        let svg = settle(&top).or(settled).unwrap_or(self.in_svg.get());
        let outer = self.in_svg.replace(svg);
        let lowered = match node {
            JsxNode::Element(element) => self.element(element).map(|inner| (element.span, inner)),
            JsxNode::Fragment(fragment) => self
                .children(&fragment.children)
                .map(|inner| (fragment.span, inner)),
        };
        self.in_svg.set(outer);
        let (span, inner) = lowered?;
        if svg {
            self.used_svg.set(true);
        } else {
            self.used_html.set(true);
        }
        let tag = if svg { SVG_BINDING } else { HTML_BINDING };
        let call = format!("{tag}`{inner}`");
        let original_lines = self.slice(span).matches('\n').count();
        let padding = original_lines.saturating_sub(call.matches('\n').count());
        Ok(format!("({call}{})", "\n".repeat(padding)))
    }

    /// A source offset as `line:column`, as the prepare pass reports positions.
    fn at(&self, offset: u32) -> String {
        let (line, column) = crate::lint::position(self.source, offset);
        format!("{line}:{column}")
    }

    fn element(&self, element: &JSXElement<'_>) -> Result<String, TransformError> {
        let opening = &element.opening_element;
        if is_component(&opening.name) {
            return Ok(format!("${{{}}}", self.component(element)?));
        }
        let tag = element_name(&opening.name);
        let mut markup = format!("<{tag}");
        for attribute in &opening.attributes {
            match attribute {
                JSXAttributeItem::Attribute(attribute) => {
                    markup.push(' ');
                    markup.push_str(&self.attribute(attribute)?);
                }
                JSXAttributeItem::SpreadAttribute(spread) => {
                    return Err(fail(format!(
                        "spread attributes on <{tag}> cannot become a template; spread onto a component instead ({})",
                        self.at(spread.span.start)
                    )));
                }
            }
        }
        if element.closing_element.is_none() {
            if VOID_ELEMENTS.contains(&tag.as_str()) {
                markup.push('>');
                return Ok(markup);
            }
            return Ok(format!("{markup}></{tag}>"));
        }
        let outer = self
            .in_svg
            .replace(tag == "svg" || (tag != "foreignObject" && self.in_svg.get()));
        let children = self.children(&element.children);
        self.in_svg.set(outer);
        Ok(format!("{markup}>{}</{tag}>", children?))
    }

    fn attribute(&self, attribute: &JSXAttribute<'_>) -> Result<String, TransformError> {
        let name = attribute_name(&attribute.name);
        match &attribute.value {
            None => Ok(name),
            Some(JSXAttributeValue::StringLiteral(text)) => {
                Ok(format!("{name}={}", literal(self.slice(text.span))))
            }
            Some(JSXAttributeValue::ExpressionContainer(container)) => {
                match container.expression.as_expression() {
                    Some(expression) => Ok(format!("{name}=${{{}}}", self.expression(expression)?)),
                    None => Ok(name),
                }
            }
            Some(JSXAttributeValue::Element(element)) => Ok(format!(
                "{name}=${{{}}}",
                self.view(JsxNode::Element(element), None)?
            )),
            Some(JSXAttributeValue::Fragment(fragment)) => Ok(format!(
                "{name}=${{{}}}",
                self.view(JsxNode::Fragment(fragment), None)?
            )),
        }
    }

    fn children(&self, children: &[JSXChild<'_>]) -> Result<String, TransformError> {
        let mut markup = String::new();
        for child in children {
            match child {
                JSXChild::Text(text) => markup.push_str(&literal(&clean_text(&text.value))),
                JSXChild::Element(element) => markup.push_str(&self.element(element)?),
                JSXChild::Fragment(fragment) => {
                    markup.push_str(&self.children(&fragment.children)?)
                }
                JSXChild::ExpressionContainer(container) => {
                    if let Some(expression) = container.expression.as_expression() {
                        markup.push_str(&format!("${{{}}}", self.expression(expression)?));
                    }
                }
                JSXChild::Spread(spread) => {
                    return Err(fail(format!(
                        "spread children cannot become a template ({})",
                        self.at(spread.span.start)
                    )));
                }
            }
        }
        Ok(markup)
    }

    /// A child as a JavaScript value, for the `children` prop of a component, whose element children were settled together as `settled`.
    fn child_value(
        &self,
        child: &JSXChild<'_>,
        settled: Option<bool>,
    ) -> Result<Option<String>, TransformError> {
        Ok(match child {
            JSXChild::Text(text) => {
                let cleaned = clean_text(&text.value);
                if cleaned.is_empty() {
                    None
                } else {
                    Some(json(&cleaned))
                }
            }
            JSXChild::Element(element) => Some(self.view(JsxNode::Element(element), settled)?),
            JSXChild::Fragment(fragment) => Some(self.view(JsxNode::Fragment(fragment), settled)?),
            JSXChild::ExpressionContainer(container) => {
                match container.expression.as_expression() {
                    Some(expression) => Some(self.expression(expression)?),
                    None => None,
                }
            }
            JSXChild::Spread(spread) => {
                return Err(fail(format!(
                    "spread children cannot become a template ({})",
                    self.at(spread.span.start)
                )));
            }
        })
    }

    fn component(&self, element: &JSXElement<'_>) -> Result<String, TransformError> {
        let opening = &element.opening_element;
        let mut entries: Vec<String> = Vec::new();
        for attribute in &opening.attributes {
            match attribute {
                JSXAttributeItem::SpreadAttribute(spread) => {
                    entries.push(format!("...{}", self.expression(&spread.argument)?))
                }
                JSXAttributeItem::Attribute(attribute) => {
                    let key = match &attribute.name {
                        JSXAttributeName::Identifier(identifier) => identifier.name.to_string(),
                        JSXAttributeName::NamespacedName(namespaced) => {
                            format!("{}:{}", namespaced.namespace.name, namespaced.name.name)
                        }
                    };
                    let quoted = if is_identifier(&key) { key } else { json(&key) };
                    let value = match &attribute.value {
                        None => "true".to_string(),
                        Some(JSXAttributeValue::StringLiteral(text)) => match text.value.as_str() {
                            Some(value) => json(value),
                            None => self.slice(text.span).to_string(),
                        },
                        Some(JSXAttributeValue::ExpressionContainer(container)) => {
                            match container.expression.as_expression() {
                                Some(expression) => self.expression(expression)?,
                                None => "true".to_string(),
                            }
                        }
                        Some(JSXAttributeValue::Element(inner)) => {
                            self.view(JsxNode::Element(inner), None)?
                        }
                        Some(JSXAttributeValue::Fragment(inner)) => {
                            self.view(JsxNode::Fragment(inner), None)?
                        }
                    };
                    entries.push(format!("{quoted}: {value}"));
                }
            }
        }
        let mut top = Vec::new();
        outermost(&element.children, &mut top);
        let settled = settle(&top);
        let mut values = Vec::new();
        for child in &element.children {
            if let Some(value) = self.child_value(child, settled)? {
                values.push(value);
            }
        }
        match values.len() {
            0 => {}
            1 => entries.push(format!("children: {}", values[0])),
            _ => entries.push(format!("children: [{}]", values.join(", "))),
        }
        let arguments = if entries.is_empty() {
            "{}".to_string()
        } else {
            format!("{{ {} }}", entries.join(", "))
        };
        Ok(format!("{}({arguments})", element_name(&opening.name)))
    }
}

/// The offset just past a module's directive prologue, such as `"use strict";` or `"use client";`, where an added import goes, since a directive stays a directive only before every other statement; 0 for a module with none.
pub(crate) fn prologue_end(program: &Program<'_>) -> u32 {
    program
        .directives
        .last()
        .map_or(0, |directive| directive.span.end)
}

/// Lowers every JSX expression in a module to `html` calls, or `svg` calls for a tree of SVG shapes, and imports each tag it uses under a private name; a module without JSX comes back unchanged.
pub fn lower_jsx(source: &str, source_type: SourceType) -> Result<String, TransformError> {
    if !source.contains('<') {
        return Ok(source.to_string());
    }
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if let Some(error) = parse_errors(parsed.diagnostics, source) {
        return Err(error);
    }
    let lowering = Lowering {
        source,
        used_html: Cell::new(false),
        used_svg: Cell::new(false),
        in_svg: Cell::new(false),
    };
    let mut collector = Collector {
        lowering: &lowering,
        base: 0,
        edits: Vec::new(),
        error: None,
    };
    collector.visit_program(&parsed.program);
    if let Some(error) = collector.error {
        return Err(error);
    }
    if collector.edits.is_empty() {
        return Ok(source.to_string());
    }
    let mut edits = collector.edits;
    let head = prologue_end(&parsed.program);
    edits.push(Edit {
        start: head,
        end: head,
        text: format!(
            "import {{ {} }} from \"zerolith\"; ",
            [
                (lowering.used_html.get(), format!("html as {HTML_BINDING}")),
                (lowering.used_svg.get(), format!("svg as {SVG_BINDING}")),
            ]
            .into_iter()
            .filter_map(|(used, tag)| used.then_some(tag))
            .collect::<Vec<_>>()
            .join(", ")
        ),
    });
    Ok(apply_edits(source, edits))
}

#[cfg(test)]
mod tests {
    use super::{lower_jsx, strip_types, transform};
    use oxc_span::SourceType;
    use std::path::Path;

    /// Compares with the lowering fixture the Vite plugin's test reads; skipped only outside the repository, as in the published crate.
    #[test]
    fn lowers_jsx_as_the_vite_plugin_does_on_the_shared_fixture() {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        if !repository.join("package.json").is_file() {
            return;
        }
        let fixture = repository.join("packages/vite/test/fixture-lower");
        let input = std::fs::read_to_string(fixture.join("input.tsx"))
            .expect("the shared fixture packages/vite/test/fixture-lower/input.tsx");
        let expected = std::fs::read_to_string(fixture.join("output.tsx")).unwrap();
        assert_eq!(lower_jsx(&input, SourceType::tsx()).unwrap(), expected);
    }

    fn lower(source: &str) -> String {
        lower_jsx(source, SourceType::tsx()).unwrap()
    }

    #[test]
    fn lowers_a_tree_of_svg_only_elements_to_svg_importing_it_where_used() {
        assert_eq!(
            lower("const Dot = (r) => <circle r={r} />;"),
            "import { svg as __zl_svg } from \"zerolith\"; const Dot = (r) => (__zl_svg`<circle r=${r}></circle>`);"
        );
        assert_eq!(
            lower("const v = <><rect /><text>a</text>{label}</>;"),
            "import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<rect></rect><text>a</text>${label}`);"
        );
        assert_eq!(
            lower("const v = <g>{items.map((item) => <circle r={item} />)}</g>;"),
            "import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<g>${items.map((item) => (__zl_svg`<circle r=${item}></circle>`))}</g>`);"
        );
        assert_eq!(
            lower("const v = <><Dot r={1} /><circle /></>; const w = <p>{v}</p>;"),
            "import { html as __zl_html, svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`${Dot({ r: 1 })}<circle></circle>`); const w = (__zl_html`<p>${v}</p>`);"
        );
        assert_eq!(
            lower("const v = <><title>Pin</title><circle r=\"3\" /></>;"),
            "import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<title>Pin</title><circle r=\"3\"></circle>`);"
        );
        for svg in [
            "const v = <a href=\"#x\"><text>a</text></a>;",
            "const v = <><><circle /></></>;",
        ] {
            assert!(
                lower(svg).starts_with("import { svg as __zl_svg } from \"zerolith\"; "),
                "{svg}"
            );
        }
        for mixed in [
            "const v = <><rect /><p /></>;",
            "const v = <><><p /></><circle /></>;",
            "const v = <a href=\"#x\"><span>a</span></a>;",
            "const v = <title>t</title>;",
            "const v = <svg><circle /></svg>;",
            "const v = <><Dot /></>;",
        ] {
            assert!(
                lower(mixed).starts_with("import { html as __zl_html } from \"zerolith\"; "),
                "{mixed}"
            );
        }
    }

    #[test]
    fn lowers_an_open_tree_by_where_it_sits_and_a_components_children_together() {
        assert!(
            lower("const v = <svg>{tip && <title>{tip}</title>}</svg>;")
                .contains("(__zl_html`<svg>${tip && (__zl_svg`<title>${tip}</title>`)}</svg>`)")
        );
        assert!(
            lower("const v = <Chart><title>Sales</title><rect /></Chart>;").contains(
                "Chart({ children: [(__zl_svg`<title>Sales</title>`), (__zl_svg`<rect></rect>`)] })"
            )
        );
        assert!(
            lower("const v = <><svg viewBox=\"0 0 8 8\"><path d=\"M0 0\" /></svg><circle r=\"2\" /></>;")
                .contains("(__zl_svg`<svg viewBox=\"0 0 8 8\"><path d=\"M0 0\"></path></svg><circle r=\"2\"></circle>`)")
        );
        assert!(
            lower("const v = <svg><foreignObject>{note && <title>{note}</title>}</foreignObject></svg>;")
                .contains("(__zl_html`<title>${note}</title>`)")
        );
        assert!(
            lower("const Link = ({ href, children }) => <a href={href}>{children}</a>;")
                .starts_with("import { html as __zl_html } from \"zerolith\"; ")
        );
    }

    #[test]
    fn closes_every_self_closing_element_but_the_void_ones() {
        assert_eq!(
            lower("const v = <section><div class=\"spacer\" /><br /><p>x</p></section>;"),
            "import { html as __zl_html } from \"zerolith\"; const v = (__zl_html`<section><div class=\"spacer\"></div><br><p>x</p></section>`);"
        );
        assert_eq!(
            lower("const v = <svg><path d=\"a\" /><path d=\"b\" /></svg>;"),
            "import { html as __zl_html } from \"zerolith\"; const v = (__zl_html`<svg><path d=\"a\"></path><path d=\"b\"></path></svg>`);"
        );
    }

    #[test]
    fn lowers_elements_namespaces_components_and_fragments() {
        assert_eq!(
            lower("const view = <main class=\"app\"><h1>Hello {name}</h1><p>plain</p></main>;\n"),
            "import { html as __zl_html } from \"zerolith\"; const view = (__zl_html`<main class=\"app\"><h1>Hello ${name}</h1><p>plain</p></main>`);\n"
        );
        let attributes = lower(
            "const v = <input id={id} prop:value={name} on:input={handle} bool:disabled={pending} ref={box} attr:title={t} autofocus data-x='1' />;",
        );
        assert!(attributes.contains("<input id=${id} .value=${name} @input=${handle} ?disabled=${pending} ref=${box} title=${t} autofocus data-x='1'>"));
        let component = lower(
            "const v = <Counter start={1} label=\"n\" live>\n    <b>child</b>\n    second\n    {third}\n</Counter>;",
        );
        assert!(component.contains("${Counter({ start: 1, label: \"n\", live: true, children: [(__zl_html`<b>child</b>`), \"second\", third] })}"));
        assert!(
            lower("const v = <Nav.Item {...props} active />;")
                .contains("${Nav.Item({ ...props, active: true })}")
        );
        assert!(lower("const v = <Empty />;").contains("${Empty({})}"));
        assert!(
            lower("const v = <><b>a</b> and <i>b</i></>;")
                .contains("(__zl_html`<b>a</b> and <i>b</i>`)")
        );
        let nested =
            lower("const v = <ul>{items.map((item) => <li key={item.id}>{item.name}</li>)}</ul>;");
        assert!(nested.contains(
            "<ul>${items.map((item) => (__zl_html`<li key=${item.id}>${item.name}</li>`))}</ul>"
        ));
        assert!(
            lower("const v = <Card title={<b>t</b>} />;")
                .contains("Card({ title: (__zl_html`<b>t</b>`) })")
        );
    }

    #[test]
    fn applies_whitespace_rules_escapes_and_keeps_line_counts() {
        assert!(
            lower("const v = (\n    <p>\n        first line\n        second line\n    </p>\n);\n")
                .contains("<p>first line second line</p>")
        );
        assert!(
            lower("const v = <p>{\"a\"} `tick` and ${not}</p>;")
                .contains("<p>${\"a\"} \\`tick\\` and $${not}</p>")
        );
        assert!(lower("const v = <p>{/* a comment */}x</p>;").contains("<p>x</p>"));
        let source = "const v = (\n    <main>\n        <h1>{title}</h1>\n    </main>\n);\nexport const after = 1;\n";
        let out = lower(source);
        assert_eq!(out.lines().count(), source.lines().count());
        assert_eq!(out.lines().nth(5), Some("export const after = 1;"));
        assert_eq!(lower("const a = 1 < 2;\n"), "const a = 1 < 2;\n");
    }

    #[test]
    fn refuses_spreads_on_elements_and_reports_parse_errors() {
        assert!(
            lower_jsx("const v = <div {...props} />;", SourceType::tsx())
                .unwrap_err()
                .message
                .contains("spread attributes on <div>")
        );
        assert!(
            lower_jsx("const v = <div>{...children}</div>;", SourceType::tsx())
                .unwrap_err()
                .message
                .contains("spread children")
        );
        assert!(lower_jsx("const v = <div>", SourceType::tsx()).is_err());
    }

    #[test]
    fn strips_types_and_transforms_by_extension() {
        let stripped = strip_types(Path::new("a.ts"), "export function add(a: number, b: number): number { return a + b; }\ninterface X { a: string }\nexport const x: X = { a: \"s\" };\n").unwrap();
        assert!(stripped.contains("export function add(a, b) {"));
        assert!(!stripped.contains("interface"));
        assert!(!stripped.contains(": number"));
        let typed = strip_types(Path::new("b.ts"), "import { Props } from \"./types.ts\";\nimport { render } from \"zerolith\";\nexport const props: Props = {};\nrender(props);\n").unwrap();
        assert!(!typed.contains("./types.ts"), "{typed}");
        assert!(
            typed.contains("import { render } from \"zerolith\""),
            "{typed}"
        );
        let tsx = transform(Path::new("c.tsx"), "import { signal } from \"zerolith\";\nexport function C({ n }: { n: number }) {\n    const count = signal(n);\n    return <p>{count}</p>;\n}\n").unwrap();
        assert!(tsx.contains("__zl_html`<p>${count}</p>`"));
        assert!(!tsx.contains(": number"));
        assert!(tsx.contains("import { html as __zl_html } from \"zerolith\""));
        let jsx = transform(Path::new("c.jsx"), "export const v = <p>{x}</p>;\n").unwrap();
        assert!(jsx.contains("__zl_html`<p>${x}</p>`"));
        assert_eq!(
            transform(Path::new("c.js"), "const a = 1;\n").unwrap(),
            "const a = 1;\n"
        );
    }
}

/// Whether a relative specifier names a source the build renames to `.js`.
fn renamed_source(specifier: &str) -> bool {
    (specifier.starts_with("./") || specifier.starts_with("../"))
        && [".ts", ".tsx", ".jsx", ".mts"]
            .iter()
            .any(|extension| specifier.ends_with(extension))
}

fn renamed(specifier: &str) -> String {
    match specifier.rfind('.') {
        Some(index) => format!("{}.js", &specifier[..index]),
        None => specifier.to_string(),
    }
}

/// The `.js` name a relative specifier of a `.ts`, `.tsx`, `.jsx`, or `.mts` file gets once the file is transformed.
pub fn renamed_module(specifier: &str) -> Option<String> {
    renamed_source(specifier).then(|| renamed(specifier))
}

/// Rewrites the specifiers of static and dynamic imports and exports that `rename` gives a new name, and leaves the others as written.
pub fn rewrite_specifiers(
    source: &str,
    rename: &mut dyn FnMut(&str) -> Option<String>,
) -> Result<String, TransformError> {
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, SourceType::mjs()).parse();
    if let Some(error) = parse_errors(parsed.diagnostics, source) {
        return Err(error);
    }
    let mut edits = Vec::new();
    let mut spans: Vec<Span> = Vec::new();
    for requests in parsed.module_record.requested_modules.values() {
        for request in requests {
            spans.push(request.span);
        }
    }
    for dynamic in &parsed.module_record.dynamic_imports {
        spans.push(dynamic.module_request);
    }
    for span in spans {
        let text = &source[span.start as usize..span.end as usize];
        let Some(quote) = text.chars().next().filter(|c| *c == '"' || *c == '\'') else {
            continue;
        };
        if text.len() < 2 || !text.ends_with(quote) {
            continue;
        }
        let Some(name) = rename(&text[1..text.len() - 1]) else {
            continue;
        };
        edits.push(Edit {
            start: span.start,
            end: span.end,
            text: format!("{quote}{name}{quote}"),
        });
    }
    Ok(apply_edits(source, edits))
}

#[cfg(test)]
mod specifier_tests {
    use super::{renamed_module, rewrite_specifiers};

    #[test]
    fn renames_relative_source_specifiers_only() {
        let source = "import { a } from \"./a.ts\";\nimport b from './b.tsx';\nexport * from \"../c.mts\";\nimport \"./side.jsx\";\nimport { keep } from \"./keep.js\";\nimport { bare } from \"zerolith\";\nconst lazy = () => import(\"./lazy.ts\");\nconst dynamic = import(name);\n";
        let out = rewrite_specifiers(source, &mut renamed_module).unwrap();
        assert!(out.contains("from \"./a.js\""));
        assert!(out.contains("from './b.js'"));
        assert!(out.contains("from \"../c.js\""));
        assert!(out.contains("import \"./side.js\""));
        assert!(out.contains("from \"./keep.js\""));
        assert!(out.contains("from \"zerolith\""));
        assert!(out.contains("import(\"./lazy.js\")"));
        assert!(out.contains("import(name)"));
        assert_eq!(out.lines().count(), source.lines().count());
    }
}

#[cfg(test)]
mod properties {
    use super::{lower_jsx, transform};
    use oxc_span::SourceType;
    use proptest::prelude::*;
    use std::path::Path;

    /// Pieces of JSX, TypeScript, and markup that put the lowering's parser and writer in unusual states when strung together at random.
    fn jsx_soup() -> impl Strategy<Value = String> {
        let pieces = vec![
            "<",
            ">",
            "</",
            "/>",
            "<>",
            "</>",
            "{",
            "}",
            "div",
            "a",
            "Row",
            "zl-x",
            " ",
            "\n",
            "\r\n",
            "=",
            "\"x\"",
            "'y'",
            "{x}",
            "{...p}",
            "on:click",
            "prop:value",
            "bool:disabled",
            "class",
            "ref",
            "<!--",
            "-->",
            "`",
            "${",
            "&amp;",
            "&lt;",
            "\\",
            "const ",
            "let v = ",
            ";",
            "() => ",
            "(",
            ")",
            "as",
            "<T,>",
            "html`",
            "/*",
            "*/",
            "//",
        ];
        prop::collection::vec(prop::sample::select(pieces), 0..48).prop_map(|parts| parts.concat())
    }

    proptest! {
        /// Lowering returns code or an error for any string of JSX pieces, without a panic.
        #[test]
        fn lowering_returns_for_any_jsx(source in jsx_soup()) {
            let _ = lower_jsx(&source, SourceType::tsx());
            let _ = lower_jsx(&source, SourceType::jsx());
        }

        /// The dev server's transform returns code or an error for any text, without a panic.
        #[test]
        fn transforming_returns_for_any_text(source in any::<String>()) {
            for name in ["a.ts", "a.tsx", "a.jsx"] {
                let _ = transform(Path::new(name), &source);
            }
        }
    }
}
