/**
 * Development warnings over templates, the checks the runtime cannot make:
 * a signal read with `.get()` bound as content or attribute, which freezes
 * the value at creation, and the accessibility defects visible in static
 * markup. Each finding carries a stable code and the offset in the module.
 */
import { type AstNode, walk } from "./ast.js";
import type { ModuleParser } from "./transform.js";

/** The checks `lintModule` runs. */
export type LintCode = "template_frozen_read" | "template_component_uncalled" | "image_without_alt" | "button_without_name" | "frame_without_title";

/** One finding. */
export interface Finding
{
    /** The check that produced the finding, also the diagnostic code whose documentation page the plugin's warning links. */
    readonly code: LintCode;
    /** What is wrong and how to fix it; the plugin's warning prints it between the code and the code's documentation URL. */
    readonly message: string;
    /** Offset of the finding in the module. */
    readonly offset: number;
}

interface TaggedTemplate extends AstNode
{
    type: "TaggedTemplateExpression";
    tag: AstNode & { name?: string };
    quasi: { quasis: (AstNode & { value: { raw: string } })[]; expressions: AstNode[] };
}

interface CallExpression extends AstNode
{
    type: "CallExpression";
    callee: AstNode & { property?: AstNode & { name?: string }; computed?: boolean; optional?: boolean };
    arguments: AstNode[];
}

const TAGS: ReadonlySet<string> = new Set(["html", "__zl_html", "__zl_svg"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression"]);
const HOLE = "\u0000";

/**
 * The names a module binds to a function or imports, which, capitalized and
 * bound as a template's content, are most likely a component passed instead of
 * called. A parameter or a value such as `const Title = html`...`` is not among
 * them, since either can hold a view.
 */
function callables(body: AstNode[]): Set<string>
{
    const names = new Set<string>();
    walk(body, (node) =>
    {
        const named = node as AstNode & { id?: { name?: string } | null; init?: AstNode | null; local?: { name?: string } };
        if (node.type === "FunctionDeclaration" && named.id?.name !== undefined)
        {
            names.add(named.id.name);
        }
        else if (node.type === "VariableDeclarator" && named.id?.name !== undefined && named.init !== null && named.init !== undefined && FUNCTIONS.has(named.init.type))
        {
            names.add(named.id.name);
        }
        else if (["ImportSpecifier", "ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(node.type) && named.local?.name !== undefined)
        {
            names.add(named.local.name);
        }
        return true;
    });
    return names;
}

/** True when a template's text up to a binding leaves it outside any tag, in a child slot. */
function inContent(before: string): boolean
{
    const open = before.lastIndexOf("<");
    return open === -1 || before.slice(open).includes(">");
}

/** The tags a module's templates are read under: `html`, the bindings the JSX lowering imports `html` and `svg` under, and `svg` where the module imports it under that name from zerolith, since other libraries name a tag `svg` too. */
function tagsOf(body: AstNode[]): ReadonlySet<string>
{
    for (const statement of body)
    {
        const declaration = statement as AstNode & { source?: { value?: unknown }; specifiers?: (AstNode & { imported?: { name?: string; value?: string }; local?: { name?: string } })[] };
        if (statement.type === "ImportDeclaration" && declaration.source?.value === "zerolith" && (declaration.specifiers ?? []).some((specifier) => specifier.type === "ImportSpecifier" && specifier.local?.name === "svg" && (specifier.imported?.name ?? specifier.imported?.value) === "svg"))
        {
            return new Set([...TAGS, "svg"]);
        }
    }
    return TAGS;
}

/** A `.get()` call with no arguments outside any function in the expression, which a template binds once and never again; a template nested in it, tagged with one of `tags`, is checked on its own. */
function frozenRead(expression: AstNode, tags: ReadonlySet<string>): AstNode | undefined
{
    let found: AstNode | undefined;
    walk(expression, (node) =>
    {
        if (found !== undefined || FUNCTIONS.has(node.type))
        {
            return false;
        }
        if (node.type === "TaggedTemplateExpression" && tags.has((node as AstNode & { tag: AstNode & { name?: string } }).tag.name ?? ""))
        {
            return false;
        }
        if (node.type === "CallExpression")
        {
            const call = node as CallExpression;
            if (call.arguments.length === 0 && call.callee.type === "MemberExpression" && call.callee.computed !== true && call.callee.property?.name === "get")
            {
                found = node;
                return false;
            }
        }
        return true;
    });
    return found;
}

function attributes(tag: string): string
{
    return tag.replace(/^<[a-zA-Z][^\s/>]*/, "");
}

function hasAttribute(tag: string, name: string): boolean
{
    return new RegExp(`[\\s]${name}(?:[\\s=/>]|$)`, "i").test(attributes(tag));
}

/**
 * Static markup checks over the template text, with expressions replaced by
 * a marker so a bound attribute still counts. The text is read from the
 * source, since the parser's raw value turns `\r\n` into `\n` and its
 * indexes would drift from the offsets.
 */
function markup(code: string, template: TaggedTemplate, findings: Finding[]): void
{
    const parts = template.quasi.quasis.map((part) => ({ start: part.start, raw: code.slice(part.start, part.end) }));
    const text = parts.map((part) => part.raw).join(HOLE);
    const offsetOf = (index: number): number =>
    {
        let remaining = index;
        for (const part of parts)
        {
            if (remaining <= part.raw.length)
            {
                return part.start + remaining;
            }
            remaining -= part.raw.length + HOLE.length;
        }
        return template.start;
    };
    for (const match of text.matchAll(/<(img|button|iframe)\b[^>]*>/gi))
    {
        const tag = match[0];
        const name = (match[1] ?? "").toLowerCase();
        const offset = offsetOf(match.index);
        if (name === "img" && !hasAttribute(tag, "alt"))
        {
            findings.push({ code: "image_without_alt", message: "<img> has no alt attribute; give it alternative text or alt=\"\" when it is decorative.", offset });
        }
        else if (name === "iframe" && !hasAttribute(tag, "title"))
        {
            findings.push({ code: "frame_without_title", message: "<iframe> has no title attribute; name what it embeds.", offset });
        }
        else if (name === "button" && !hasAttribute(tag, "aria-label") && !hasAttribute(tag, "aria-labelledby") && !hasAttribute(tag, "title"))
        {
            const after = text.slice(match.index + tag.length);
            const close = after.search(/<\/button\s*>/i);
            if (close !== -1 && after.slice(0, close).trim() === "")
            {
                findings.push({ code: "button_without_name", message: "<button> has no content and no aria-label; a button needs an accessible name.", offset });
            }
        }
    }
}

/**
 * Checks every `html` template in a module, and every `svg` template where
 * the module imports `svg` from zerolith. Returns the findings in source
 * order; a module without templates, or one that does not parse, yields
 * none, since the parser's own errors come first.
 */
export function lintModule(code: string, id: string, parse: ModuleParser): Finding[]
{
    if (!code.includes("html`") && !code.includes("svg`"))
    {
        return [];
    }
    const { program, errors } = parse(id, code);
    if (errors.length > 0)
    {
        return [];
    }
    const findings: Finding[] = [];
    const named = callables(program.body as AstNode[]);
    const tags = tagsOf(program.body as AstNode[]);
    walk(program.body, (node) =>
    {
        if (node.type !== "TaggedTemplateExpression")
        {
            return true;
        }
        const template = node as TaggedTemplate;
        if (template.tag.type !== "Identifier" || !tags.has(template.tag.name ?? ""))
        {
            return true;
        }
        let before = "";
        for (const [index, expression] of template.quasi.expressions.entries())
        {
            before += template.quasi.quasis[index]?.value.raw ?? "";
            const name = (expression as AstNode & { name?: string }).name;
            if (expression.type === "Identifier" && name !== undefined && /^\p{Lu}/u.test(name) && named.has(name) && inContent(before))
            {
                findings.push({ code: "template_component_uncalled", message: "A component is bound as content without being called, which fails when the page renders; call it, as ${AddItem()}.", offset: expression.start });
            }
            const read = frozenRead(expression, tags);
            if (read !== undefined)
            {
                findings.push({ code: "template_frozen_read", message: "A .get() read is bound in a template, so the value is read once when the template is created and never updates. Bind the signal itself, or computed(() => ...) for a derived value.", offset: read.start });
            }
        }
        markup(code, template, findings);
        return true;
    });
    return findings.toSorted((a, b) => a.offset - b.offset);
}

/** The line and column, 1-based, of an offset in a module. */
export function position(code: string, offset: number): { line: number; column: number }
{
    const before = code.slice(0, offset);
    const line = before.split("\n").length;
    const column = offset - before.lastIndexOf("\n");
    return { line, column };
}
