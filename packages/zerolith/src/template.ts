/**
 * Template preparation. The static strings of an `html` literal are scanned
 * once into markup with markers and a part table, by the scanner at run
 * time or by a build tool ahead of time, then parsed into a `<template>`
 * through the Trusted Types policy. Parts are located by their position in
 * a tree walk, so binding a clone is a single walk with no searching.
 */
import { fail } from "./diagnostics.js";
import { CHILD, MARK, type PartSpec, type PreparedPart, type Scanned } from "./parts.js";
import { scan } from "./scan.js";

export { ATTRIBUTE, BOOLEAN, CHILD, EVENT, PROPERTY, REF } from "./parts.js";
export type { PartSpec, PreparedPart, Scanned } from "./parts.js";
export { scan } from "./scan.js";

/** A parsed template and the parts to bind on each clone. */
export interface Prepared
{
    /**
     * What instances are made of: the scan's markup with an empty text node
     * before each child part's marker, and no marker for a child part that
     * is its element's only child.
     */
    content: DocumentFragment;
    /**
     * The template with every child part's marker, which hydration walks in
     * step with the server's markup; `content` itself when every child part
     * keeps its marker.
     */
    model: DocumentFragment;
    parts: readonly PartSpec[];
    /** Per part, whether it is a child part with no marker, so the node at its path is the empty text node it fills. */
    unmarked: readonly boolean[];
    /**
     * The child indexes from `content` down to each part's node, in the order
     * of `parts`, one array shared by the parts of an element. A template
     * with a part whose node was not found, such as one inside a nested
     * `<template>` element, binds no parts.
     */
    paths: readonly (readonly number[])[];
    /** Whether a child part sits at the top level, where its content lands among the template's own nodes. */
    edges: boolean;
    /** Whether the template has a node and no child part at its top level, so a row of `each` holds its nodes with no markers around them. */
    rooted: boolean;
    /**
     * A copy of `content` owned by the page's document, which instances clone:
     * the one top-level node, or a fragment holding several. Undefined when
     * the template holds a custom element or an element that fetches, whose
     * copy would construct or load once more, so instances import `content`.
     */
    master: Node | undefined;
    /** Whether `master` is the template's one top-level node rather than a fragment holding several, kept so an instance need not ask the node. */
    single: boolean;
}

interface Policy
{
    createHTML(input: string): string;
}

interface PolicyFactory
{
    createPolicy(name: string, rules: { createHTML(input: string): string }): Policy;
}

let policy: Policy | undefined;

/** Passes template markup through the `zerolith` Trusted Types policy when the browser enforces one. */
export function trusted(markup: string): string
{
    if (policy === undefined)
    {
        const factory = (globalThis as { trustedTypes?: PolicyFactory }).trustedTypes;
        policy = factory === undefined
            ? { createHTML: (input: string): string => input }
            : factory.createPolicy("zerolith", { createHTML: (input: string): string => input });
    }
    return policy.createHTML(markup);
}

const scans: WeakMap<readonly string[], Scanned> = new WeakMap();

/** The strings of `svg` templates, whose markup is parsed as the content of an `<svg>` element. */
export const svgTemplates: WeakSet<readonly string[]> = new WeakSet();
const templates: WeakMap<readonly string[], Prepared> = new WeakMap();

/**
 * Registers the scan a build tool made of a template's strings, so the
 * runtime binds the template without scanning it, and returns the strings
 * for use as the tag's first argument:
 * `html(prepared(strings, markup, parts), ...values)`. The prepare pass in
 * `@zerolith/vite` emits these calls from what `scan` produced; a build for
 * the browser empties each string, since the runtime keys the template by
 * the array and builds it from `markup`, so the page carries the template's
 * text once.
 */
export function prepared(strings: readonly string[], markup: string, parts: readonly PreparedPart[]): TemplateStringsArray
{
    scans.set(strings, {
        markup,
        parts: parts.map(([kind, name, pieces]) => ({ kind, index: -1, name, strings: pieces, count: kind === CHILD ? 1 : pieces.length - 1 }))
    });
    return strings as TemplateStringsArray;
}

/** The scan of a template's strings: the one registered ahead of time, or one made now and kept. */
export function scanned(strings: readonly string[]): Scanned
{
    let entry = scans.get(strings);
    if (entry === undefined)
    {
        entry = scan(strings);
        scans.set(strings, entry);
    }
    return entry;
}

const SHOW: number = 1 | 128;

/** Elements that construct something or start a request as soon as the page's document owns them. */
const EAGER: ReadonlySet<string> = new Set(["audio", "embed", "iframe", "image", "img", "input", "link", "object", "picture", "script", "source", "track", "use", "video"]);

/** Whether copying `content` into the page's document once has no effect beyond the copy. */
function inert(content: DocumentFragment): boolean
{
    const walk = document.createTreeWalker(content, 1);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode())
    {
        const element = node as Element;
        if (element.localName.includes("-") || element.hasAttribute("is") || EAGER.has(element.localName))
        {
            return false;
        }
    }
    return true;
}

/** Walks elements and comments in document order, the order parts are listed in. */
export function walker(root: Node): TreeWalker
{
    return document.createTreeWalker(root, SHOW);
}

/**
 * The child indexes from `root` down to each part's node, one array shared
 * by the parts of a node, or undefined when a part has no node.
 */
function pathsOf(parts: readonly PartSpec[], targets: ReadonlyMap<PartSpec, Node>, root: Node): number[][] | undefined
{
    const shared = new Map<Node, number[]>();
    const paths: number[][] = [];
    for (const spec of parts)
    {
        const target = targets.get(spec);
        if (target === undefined)
        {
            return undefined;
        }
        let path = shared.get(target);
        if (path === undefined)
        {
            path = [];
            for (let node: Node = target; node !== root; node = node.parentNode as Node)
            {
                let position = 0;
                for (let sibling = node.previousSibling; sibling !== null; sibling = sibling.previousSibling)
                {
                    position++;
                }
                path.push(position);
            }
            path.reverse();
            shared.set(target, path);
        }
        paths.push(path);
    }
    return paths;
}

/**
 * Parses a template literal's strings once and locates its parts. Each
 * child part's marker gets an empty text node before it, which the part
 * fills when its value is text instead of creating and inserting one. A
 * marker that is its element's only child is removed, so the copies hold
 * no comment for it, and its part is located by that text node instead.
 */
export function prepare(strings: TemplateStringsArray): Prepared
{
    const cached = templates.get(strings);
    if (cached !== undefined)
    {
        return cached;
    }
    const entry = scanned(strings);
    const parts = entry.parts.map((spec) => ({ ...spec }));
    const template = document.createElement("template");
    const foreign = svgTemplates.has(strings);
    template.innerHTML = trusted(foreign ? `<svg>${entry.markup}</svg>` : entry.markup);
    if (foreign)
    {
        const wrapper = template.content.firstChild as Element;
        if (wrapper.nextSibling !== null)
        {
            throw fail("html_in_svg_template");
        }
        template.content.replaceChildren(...wrapper.childNodes);
    }
    const walk = walker(template.content);
    let index = 0;
    let child = 0;
    let edges = false;
    const targets = new Map<PartSpec, Node>();
    const markers: Array<{ node: ChildNode; spec: PartSpec | undefined }> = [];
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode(), index++)
    {
        if (node.nodeType === 1)
        {
            const element = node as Element;
            const names: string[] = [];
            for (const attribute of element.attributes)
            {
                if (attribute.name.startsWith(MARK))
                {
                    names.push(attribute.name);
                }
            }
            for (const name of names)
            {
                const spec = parts[Number(name.slice(MARK.length))];
                if (spec !== undefined)
                {
                    spec.index = index;
                    targets.set(spec, element);
                }
                element.removeAttribute(name);
            }
        }
        else if ((node as Comment).data === MARK)
        {
            if (node.parentNode === template.content)
            {
                edges = true;
            }
            while (child < parts.length && parts[child]?.kind !== CHILD)
            {
                child++;
            }
            const spec = parts[child];
            if (spec !== undefined)
            {
                spec.index = index;
                targets.set(spec, node);
            }
            markers.push({ node: node as ChildNode, spec });
            child++;
        }
    }
    const lone: Array<{ node: ChildNode; text: Text; spec: PartSpec }> = [];
    for (const { node, spec } of markers)
    {
        const parent = node.parentNode;
        const text = document.createTextNode("");
        parent?.insertBefore(text, node);
        if (spec !== undefined && parent !== null && parent !== template.content && text.previousSibling === null && node.nextSibling === null)
        {
            lone.push({ node, text, spec });
        }
    }
    const model = lone.length === 0 ? template.content : template.content.cloneNode(true) as DocumentFragment;
    for (const { node, text, spec } of lone)
    {
        node.remove();
        targets.set(spec, text);
    }
    parts.sort((a, b) => a.index - b.index);
    const paths = pathsOf(parts, targets, template.content);
    let master: Node | undefined;
    let single = false;
    if (paths !== undefined && inert(template.content))
    {
        const copy = document.importNode(template.content, true);
        single = copy.firstChild !== null && copy.firstChild.nextSibling === null;
        master = single ? copy.firstChild as ChildNode : copy;
    }
    const unmarked = parts.map((spec) => targets.get(spec)?.nodeType === 3);
    const rooted = template.content.firstChild !== null && !edges;
    const result: Prepared = paths === undefined
        ? { content: template.content, model, parts: [], unmarked: [], paths: [], edges, rooted, master, single }
        : { content: template.content, model, parts, unmarked, paths, edges, rooted, master, single };
    templates.set(strings, result);
    return result;
}
