/**
 * The template prepare pass: every `html` and `svg` literal in a module
 * is scanned at build time, and the lowered module registers the markup and
 * the part table next to the literal, so the browser binds the template
 * without scanning it and the scanner leaves the bundle. Pure string work
 * over the parser's tree; the lowered module keeps its line count.
 */
import { type AstNode, type Edit, type IdentityMap, applyEdits, identityMap, prologueEnd, walk } from "./ast.js";
import type { ModuleParser } from "./transform.js";

/** The result of preparing one module. */
export interface PrepareOutput
{
    /** The module text, line for line: each `html` and `svg` literal becomes a call of its tag on a template registered before the first statement that is not an import, and one without values becomes a view made once there. */
    code: string;
    /** The identity source map from each prepared line to the same line of the original module. */
    map: IdentityMap;
}

/** One scanned part, as the core's `scan` reports it. */
export interface ScannedPart
{
    /** How the part binds, numbered as the core's part constants are: `0` child, `1` attribute, `2` boolean, `3` property, `4` event, `5` ref. */
    readonly kind: number;
    /** The bound attribute, property, or event name without its `.`, `?`, or `@` prefix; empty for a child part. */
    readonly name: string;
    /** The static text around an attribute value's expressions, one entry longer than their count; empty for a child part. */
    readonly strings: readonly string[];
}

/** Scans a template's cooked strings: the core's `scan`, passed in so the pass has no import of its own. */
export type TemplateScanner = (strings: readonly string[]) => { markup: string; parts: readonly ScannedPart[] };

/** The binding the lowered code imports `prepared` under, chosen not to clash with user code. */
export const PREPARED_BINDING: string = "__zl_prepared";
/** The prefix of the hoisted template bindings, numbered per module. */
export const TEMPLATE_BINDING: string = "__zl_t";
/** The prefix of the module-scope views of templates with no bindings, numbered like their templates. */
export const VIEW_BINDING: string = "__zl_v";

const SPECIFIER = "zerolith";
const HEAD = `import { prepared as ${PREPARED_BINDING} } from "zerolith/internal";`;

/** TypeScript nodes that hold only types, which the walk skips, as the Rust pass does, the signatures of an overload or an abstract method among them; every other node is walked, since an enum initializer, a namespace, or a parameter property's default can hold a template. */
const TS_TYPES: ReadonlySet<string> = new Set(["TSTypeAnnotation", "TSTypeAliasDeclaration", "TSInterfaceDeclaration", "TSTypeParameterDeclaration", "TSTypeParameterInstantiation", "TSDeclareFunction", "TSEmptyBodyFunctionExpression"]);

/** Why a template's strings cannot be carried into the hoisted registration: half of a surrogate pair, which the Rust pass cannot hold either. */
const LONE_SURROGATE = "this template holds a lone surrogate, half of a character that takes two, which the prepare pass cannot carry; write the whole character, or move it into a binding";

interface Identifier extends AstNode
{
    type: "Identifier";
    name: string;
}

interface ImportDeclaration extends AstNode
{
    type: "ImportDeclaration";
    source: { value: string };
    specifiers: readonly (AstNode & { local: Identifier; imported?: Identifier | { value: string } })[];
}

interface ExportDeclaration extends AstNode
{
    type: "ExportAllDeclaration" | "ExportNamedDeclaration";
    source: { value: string } | null;
    specifiers?: readonly { local: Identifier | { value: string } }[];
}

interface MemberExpression extends AstNode
{
    type: "MemberExpression";
    object: AstNode;
    property: AstNode;
    computed: boolean;
}

interface TaggedTemplate extends AstNode
{
    type: "TaggedTemplateExpression";
    tag: AstNode;
    quasi: { quasis: readonly { value: { cooked: string | null } }[]; expressions: readonly AstNode[] };
}

/** Thrown for a module the pass refuses, with the offset in the module. */
export class PrepareError extends Error
{
    /** Offset in the module of the statement, expression, or template the pass refused; the plugin turns it into the error's line and column. */
    readonly offset: number;

    /** Creates the error with `message` after a `zerolith: ` prefix and the offset of the refused code. */
    constructor(message: string, offset: number)
    {
        super(`zerolith: ${message}`);
        this.name = "PrepareError";
        this.offset = offset;
    }
}

function isIdentifier(node: AstNode, name?: string): node is Identifier
{
    return node.type === "Identifier" && (name === undefined || (node as Identifier).name === name);
}

function importedName(specifier: ImportDeclaration["specifiers"][number]): string | undefined
{
    const imported = specifier.imported;
    if (imported === undefined)
    {
        return undefined;
    }
    return "name" in imported ? imported.name : imported.value;
}

/** The template tags of zerolith the prepare pass lowers. */
const TAGS: ReadonlySet<string> = new Set(["html", "svg"]);

/** The tag a statement re-exports from zerolith: `html` for `export * from "zerolith"` and `export * as z from "zerolith"`, the tag named in `export { svg } from "zerolith"`, and undefined for any other statement. */
function reExportedTag(statement: AstNode): string | undefined
{
    if (statement.type !== "ExportAllDeclaration" && statement.type !== "ExportNamedDeclaration")
    {
        return undefined;
    }
    const declaration = statement as ExportDeclaration;
    if (declaration.source?.value !== SPECIFIER)
    {
        return undefined;
    }
    if (declaration.type === "ExportAllDeclaration")
    {
        return "html";
    }
    return (declaration.specifiers ?? []).map(({ local }) => ("name" in local ? local.name : local.value)).find((name) => TAGS.has(name));
}

function newlines(text: string): string
{
    let count = 0;
    for (const c of text)
    {
        if (c === "\n")
        {
            count++;
        }
    }
    return "\n".repeat(count);
}

/**
 * Prepares one module. Returns null when the module imports no `html` or
 * `svg` from zerolith, and throws a `PrepareError` when either is declared or
 * used other than as a template tag, since the bundle will carry no scanner.
 * Each literal's strings are emptied, since the runtime builds a prepared
 * template from its markup and the stand-in that replaces the scanner
 * reports a template whose registration it misses. With `server`, for a
 * server build, they stay: zerolith can stay outside a server bundle with
 * its scanner, which scans such a template from its strings.
 */
export function prepareModule(code: string, id: string, parse: ModuleParser, scan: TemplateScanner, server: boolean = false): PrepareOutput | null
{
    const parsed = parse(id, code);
    if (parsed.errors.length > 0)
    {
        return null;
    }
    const locals = new Map<string, string>();
    const namespaces = new Set<string>();
    const allowed = new Set<number>();
    let firstStatement: number | undefined;
    const prologue = prologueEnd(parsed.program);
    for (const statement of parsed.program.body)
    {
        if (statement.end <= prologue)
        {
            continue;
        }
        const reExported = reExportedTag(statement);
        if (reExported !== undefined)
        {
            throw new PrepareError(`${reExported} from zerolith is re-exported here, so templates tagged through this module would reach the browser unprepared; import ${reExported} from zerolith in each module that uses it, or pass prepare: false to the plugin to keep the scanner`, statement.start);
        }
        if (statement.type !== "ImportDeclaration")
        {
            firstStatement ??= statement.start;
            continue;
        }
        const declaration = statement as ImportDeclaration;
        if (declaration.source.value !== SPECIFIER)
        {
            continue;
        }
        for (const specifier of declaration.specifiers)
        {
            allowed.add(specifier.local.start);
            if (specifier.type === "ImportNamespaceSpecifier")
            {
                namespaces.add(specifier.local.name);
            }
            else
            {
                const imported = importedName(specifier);
                if (imported !== undefined && TAGS.has(imported))
                {
                    locals.set(specifier.local.name, imported);
                }
            }
        }
    }
    if (locals.size === 0 && namespaces.size === 0)
    {
        return null;
    }
    const templates: TaggedTemplate[] = [];
    const tagOf = (node: AstNode): string | undefined =>
    {
        if (isIdentifier(node))
        {
            return locals.get(node.name);
        }
        if (node.type !== "MemberExpression")
        {
            return undefined;
        }
        const member = node as MemberExpression;
        return !member.computed && isIdentifier(member.object) && namespaces.has(member.object.name) && isIdentifier(member.property) && TAGS.has(member.property.name) ? member.property.name : undefined;
    };
    walk(parsed.program, (node) =>
    {
        if (TS_TYPES.has(node.type) || (node.type === "TSModuleDeclaration" && (node as AstNode & { declare?: boolean }).declare === true))
        {
            return false;
        }
        switch (node.type)
        {
            case "TaggedTemplateExpression":
            {
                const tagged = node as TaggedTemplate;
                if (tagOf(tagged.tag) !== undefined)
                {
                    allowed.add(tagged.tag.start);
                    templates.push(tagged);
                }
                break;
            }
            case "MemberExpression":
            {
                const member = node as MemberExpression;
                if (!member.computed)
                {
                    allowed.add(member.property.start);
                }
                if (tagOf(member) !== undefined && !allowed.has(member.start))
                {
                    throw new PrepareError(`${(member.property as Identifier).name} from zerolith is used here other than as a template tag, which the prepare pass cannot follow; pass prepare: false to the plugin to keep the scanner`, member.start);
                }
                break;
            }
            case "Property":
            case "MethodDefinition":
            case "PropertyDefinition":
            case "TSAbstractMethodDefinition":
            case "TSAbstractPropertyDefinition":
            {
                const keyed = node as AstNode & { key: AstNode; computed: boolean; shorthand?: boolean };
                if (!keyed.computed && keyed.shorthand !== true)
                {
                    allowed.add(keyed.key.start);
                }
                break;
            }
            case "LabeledStatement":
            case "BreakStatement":
            case "ContinueStatement":
            {
                const label = (node as AstNode & { label: AstNode | null }).label;
                if (label !== null)
                {
                    allowed.add(label.start);
                }
                break;
            }
            case "ImportSpecifier":
            case "ExportSpecifier":
            {
                const specifier = node as AstNode & { local: AstNode; imported?: AstNode; exported?: AstNode };
                const named = specifier.imported ?? specifier.exported;
                if (named !== undefined && named.start !== specifier.local.start)
                {
                    allowed.add(named.start);
                }
                break;
            }
            case "ExportNamedDeclaration":
            {
                const declaration = node as AstNode & { source: AstNode | null; specifiers: readonly (AstNode & { local: AstNode; exported: AstNode })[] };
                if (declaration.source !== null)
                {
                    for (const specifier of declaration.specifiers)
                    {
                        allowed.add(specifier.local.start);
                        allowed.add(specifier.exported.start);
                    }
                }
                break;
            }
            case "Identifier":
            {
                const tag = locals.get((node as Identifier).name);
                if (tag !== undefined && !allowed.has(node.start))
                {
                    throw new PrepareError(`${tag} from zerolith is declared or used here other than as a template tag, which the prepare pass cannot follow; pass prepare: false to the plugin to keep the scanner`, node.start);
                }
                break;
            }
            default:
                break;
        }
        return true;
    });
    if (templates.length === 0)
    {
        return null;
    }
    const edits: Edit[] = [{ start: prologue, end: prologue, text: HEAD }];
    let hoisted = "";
    for (const [index, template] of templates.entries())
    {
        const strings: string[] = [];
        for (const quasi of template.quasi.quasis)
        {
            if (quasi.value.cooked === null)
            {
                throw new PrepareError("this template has an escape sequence with no value, which the prepare pass cannot lower", template.start);
            }
            if (/\p{Cs}/u.test(quasi.value.cooked))
            {
                throw new PrepareError(LONE_SURROGATE, template.start);
            }
            strings.push(quasi.value.cooked);
        }
        let markup: string;
        let parts: readonly ScannedPart[];
        try
        {
            ({ markup, parts } = scan(strings));
        }
        catch (error)
        {
            throw new PrepareError(error instanceof Error ? error.message : String(error), template.start);
        }
        const name = `${TEMPLATE_BINDING}${index}`;
        const table = parts.map((part) => [part.kind, part.name, part.strings]);
        hoisted += `const ${name} = /*#__PURE__*/${PREPARED_BINDING}(${JSON.stringify(server ? strings : strings.map(() => ""))}, ${JSON.stringify(markup)}, ${JSON.stringify(table)});`;
        const tag = code.slice(template.tag.start, template.tag.end);
        const { expressions } = template.quasi;
        const first = expressions[0];
        if (first === undefined)
        {
            const view = `${VIEW_BINDING}${index}`;
            hoisted += `const ${view} = /*#__PURE__*/${tag}(${name});`;
            edits.push({ start: template.start, end: template.end, text: `(${view}${newlines(code.slice(template.start, template.end))})` });
            continue;
        }
        edits.push({ start: template.start, end: first.start, text: `${tag}(${name},${newlines(code.slice(template.start, first.start))} ` });
        for (let i = 1; i < expressions.length; i++)
        {
            const previous = expressions[i - 1] as AstNode;
            const next = expressions[i] as AstNode;
            edits.push({ start: previous.end, end: next.start, text: `,${newlines(code.slice(previous.end, next.start))} ` });
        }
        const last = expressions[expressions.length - 1] as AstNode;
        edits.push({ start: last.end, end: template.end, text: `${newlines(code.slice(last.end, template.end))})` });
    }
    edits.push({ start: firstStatement ?? code.length, end: firstStatement ?? code.length, text: hoisted });
    const output = applyEdits(code, edits);
    return { code: output, map: identityMap(id, code, output) };
}
