import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Diagnostic, type ReadableSignal, type Renderable, type Root, type View, ZerolithError, boundary, computed, context, each, effect, html, keyed, match, onDiagnostic, onDispose, render, signal, svg, unsafeHtml, when } from "zerolith";
import { type DevtoolsHook, devtoolsInternal, prepared, scan } from "zerolith/internal";
import { withoutComments } from "./markup.js";

let root: Root | undefined;
let host: HTMLElement | undefined;

function notRenderable(): unknown
{
    return undefined;
}

/** A component that takes props, for the check that one passed uncalled is refused. */
function Greeting({ name }: { name: string }): View
{
    return html`<p>Hello, ${name}</p>`;
}

function mount(view: Renderable | (() => Renderable)): HTMLElement
{
    host = document.createElement("div");
    document.body.append(host);
    root = render(view, host);
    return host;
}

/** Mounts a list of one row with `view` as the row's view. */
function oneRow(view: () => View): HTMLElement
{
    return mount(html`<ul>${each([1], (item) => item, view)}</ul>`);
}

/** A `ref` callback that dispatches a `ping` event on its element as soon as it gets it. */
function ping(element: Element): void
{
    element.dispatchEvent(new Event("ping"));
}

/** A `ref` callback that puts nodes among those of the template its element belongs to: before the element, after it, and after the node that follows it. */
function crowd(element: Element): void
{
    (element.parentNode as Element).prepend(document.createElement("u"), "loose text");
    element.after(document.createElement("u"));
    (element.nextSibling as ChildNode).nextSibling?.after(document.createElement("u"));
}

/** A row function whose computed value carries `name`, to find it among the development tools' nodes. */
function namedRow(name: string): (item: { get(): { id: number } }) => Renderable
{
    return (item) => html`<li>${computed(() => item.get().id, { name })}</li>`;
}

/** A paragraph whose ref is the value given, the same strings on every call. */
function referenced(ref: unknown): View
{
    return html`<p ref=${ref}></p>`;
}

/** A template of one bold element, the same strings on every call. */
function card(text: string): unknown
{
    return html`<b>${text}</b>`;
}

/** The comments inside `node`, which only part markers put there. */
function comments(node: Node): Comment[]
{
    const found: Comment[] = [];
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_COMMENT);
    while (walk.nextNode() !== null)
    {
        found.push(walk.currentNode as Comment);
    }
    return found;
}

/** A list of items whose rows show their names and log their ids as they are disposed; the rows whose ids `failing` holds throw from their cleanup. */
function loggedList(items: ReadableSignal<ReadonlyArray<{ id: number; name: string }>>, failing: ReadonlySet<number>, disposed: number[]): View
{
    return each(items, (item) => item.id, (item) =>
    {
        const { id } = item.get();
        onDispose(() =>
        {
            disposed.push(id);
            if (failing.has(id))
            {
                throw new Error(`cleanup ${id}`);
            }
        });
        return html`<li>${computed(() => item.get().name)}</li>`;
    });
}

/** The error `fn` throws. */
function thrown(fn: () => void): unknown
{
    try
    {
        fn();
    }
    catch (error)
    {
        return error;
    }
    throw new Error("nothing was thrown");
}

/** The messages an AggregateError holds, or the message of any other error. */
function messages(error: unknown): string[]
{
    return error instanceof AggregateError ? error.errors.map((item) => (item as Error).message) : [(error as Error).message];
}

afterEach(() =>
{
    root?.dispose();
    root = undefined;
    host?.remove();
    host = undefined;
});

describe("html and render", () =>
{
    it("takes a selector for the container and reports one that matches nothing", () =>
    {
        host = document.createElement("div");
        host.id = "selector-host";
        document.body.append(host);
        root = render(html`<p>by selector</p>`, "#selector-host");
        expect(root.container).toBe(host);
        expect(host.textContent).toBe("by selector");
        expect(() => render(html`<p></p>`, "#nowhere")).toThrow(/mount_target_missing/);
    });

    it("renders one view object in several places at once, as hoisted static views are", () =>
    {
        const icon = html`<b>static</b>`;
        const el = mount(html`<p>${icon}${icon}</p>${[icon, icon]}`);
        expect(el.querySelectorAll("b")).toHaveLength(4);
        expect(el.querySelector("p")?.textContent).toBe("staticstatic");
    });

    it("renders a template prepared ahead of time as it renders a scanned one", () =>
    {
        const strings = ["<p class=\"", "\">", "</p>"];
        const { markup, parts } = scan(strings);
        const tag = prepared(strings, markup, parts.map((part) => [part.kind, part.name, part.strings]));
        const scannedHost = document.createElement("div");
        const scannedRoot = render(html`<p class="${"note"}">${"prepared"}</p>`, scannedHost);
        const el = mount(html(tag, "note", "prepared"));
        expect(el.innerHTML).toBe(scannedHost.innerHTML);
        expect(el.querySelector("p")?.className).toBe("note");
        scannedRoot.dispose();
    });

    it("renders and updates a template whose strings a build emptied, from its markup alone", () =>
    {
        const { markup, parts } = scan(["<p class=\"", "\">", "</p>"]);
        const tag = prepared(["", "", ""], markup, parts.map((part) => [part.kind, part.name, part.strings]));
        const text = signal("first");
        const el = mount(html(tag, "note", text));
        expect(el.querySelector("p")?.className).toBe("note");
        expect(el.querySelector("p")?.textContent).toBe("first");
        text.set("second");
        expect(el.querySelector("p")?.textContent).toBe("second");
    });

    it("renders text, numbers, nested templates, nodes, and iterables", () =>
    {
        const strong = document.createElement("strong");
        strong.textContent = "node";
        const el = mount(html`<p>${"text"} ${1} ${html`<em>nested</em>`} ${strong} ${[html`<i>a</i>`, "b"]}</p>`);
        expect(el.querySelector("p")?.textContent).toBe("text 1 nested node ab");
        expect(el.querySelector("em")?.textContent).toBe("nested");
        expect(el.querySelector("strong")).toBe(strong);
    });

    it("renders nothing for booleans, null, and undefined", () =>
    {
        const el = mount(html`<p>${true}${false}${null}${undefined}</p>`);
        expect(el.querySelector("p")?.textContent).toBe("");
    });

    it("escapes markup in values", () =>
    {
        const el = mount(html`<p>${"<b>not bold</b>"}</p>`);
        expect(el.querySelector("p")?.textContent).toBe("<b>not bold</b>");
        expect(el.querySelector("b")).toBeNull();
    });

    it("binds each part on its own node, past siblings, deeper elements, and back up, in one root and in several", () =>
    {
        const el = mount(html`<section data-a=${"a"}><div><p title=${"p"} lang=${"en"}>${"one"}<b>${"two"}</b></p><i data-i=${"i"}></i></div><span>${"three"} tail</span><em data-e=${"e"}>${"four"}</em></section>`);
        expect(el.querySelector("section")?.dataset["a"]).toBe("a");
        expect([el.querySelector("p")?.title, el.querySelector("p")?.lang]).toEqual(["p", "en"]);
        expect(el.querySelector("p")?.firstChild?.textContent).toBe("one");
        expect(el.querySelector("b")?.textContent).toBe("two");
        expect(el.querySelector("i")?.dataset["i"]).toBe("i");
        expect(el.querySelector("span")?.textContent).toBe("three tail");
        expect([el.querySelector("em")?.dataset["e"], el.querySelector("em")?.textContent]).toEqual(["e", "four"]);
        const lists = mount(html`<ul><li data-x=${"x"}>${"first"}</li><li><span data-y=${"y"}></span></li><li></li><li data-z=${"z"}></li></ul><ol><li>${"second"}</li></ol>`);
        expect(lists.querySelector("[data-x]")?.textContent).toBe("first");
        expect(lists.querySelector("span")?.dataset["y"]).toBe("y");
        expect(lists.querySelector("ul")?.lastElementChild?.getAttribute("data-z")).toBe("z");
        expect(lists.querySelector("ol li")?.textContent).toBe("second");
    });

    it("updates a signal binding in place without re-running the template", () =>
    {
        const count = signal(1);
        const factory = vi.fn(() => html`<p>Count: ${count}</p>`);
        const el = mount(factory());
        const text = el.querySelector("p")?.firstChild?.nextSibling;
        expect(el.querySelector("p")?.textContent).toBe("Count: 1");
        count.set(2);
        expect(el.querySelector("p")?.textContent).toBe("Count: 2");
        expect(el.querySelector("p")?.firstChild?.nextSibling).toBe(text);
        expect(factory).toHaveBeenCalledTimes(1);
    });

    it("switches between value kinds in one position", () =>
    {
        const value = signal<unknown>("text");
        const el = mount(html`<div>${value}</div>`);
        const div = el.querySelector("div") as HTMLDivElement;
        expect(div.textContent).toBe("text");
        value.set(html`<span>el</span>`);
        expect(div.querySelector("span")?.textContent).toBe("el");
        value.set(null);
        expect(div.textContent).toBe("");
        value.set(3);
        expect(div.textContent).toBe("3");
    });

    it("shows a template again after showing nothing, though its strings are the ones it showed before", () =>
    {
        const value = signal<unknown>(card("first"));
        const el = mount(html`<div>${value}</div>`);
        const div = el.querySelector("div") as HTMLDivElement;
        value.set(null);
        expect(div.querySelector("b")).toBeNull();
        value.set(card("second"));
        expect(div.querySelector("b")?.textContent).toBe("second");
    });

    it("removes a list's rows and stops updating them once the position shows something else", () =>
    {
        const items = signal([{ id: 1 }, { id: 2 }]);
        const value = signal<unknown>(each(items, (item) => item.id, (item) => html`<i>${item.get().id}</i>`));
        const el = mount(html`<div>${value}</div>`);
        const div = el.querySelector("div") as HTMLDivElement;
        expect(div.querySelectorAll("i").length).toBe(2);
        value.set("text");
        expect(div.querySelectorAll("i").length).toBe(0);
        items.set([{ id: 1 }, { id: 2 }, { id: 3 }]);
        expect(div.querySelectorAll("i").length).toBe(0);
        expect(div.textContent).toBe("text");
    });

    it("keeps the DOM when a signal yields a template with the same strings", () =>
    {
        const name = signal("a");
        const view = computed(() => html`<p class="row">${name.get()}</p>`);
        const el = mount(html`<div>${view}</div>`);
        const p = el.querySelector("p");
        name.set("b");
        expect(el.querySelector("p")).toBe(p);
        expect(p?.textContent).toBe("b");
    });

    it("rejects functions and plain objects as content with a coded error", () =>
    {
        expect(() => mount(html`<p>${notRenderable}</p>`)).toThrow(ZerolithError);
        try
        {
            mount(html`<p>${{ a: 1 }}</p>`);
        }
        catch (error)
        {
            expect((error as ZerolithError).diagnostic.code).toBe("unrenderable_value");
        }
    });

    it("disposes effects and removes nodes on dispose", () =>
    {
        const count = signal(0);
        const runs = vi.fn(() =>
        {
            count.get();
        });
        const el = mount(html`<p>${computed(() =>
        {
            effect(runs);
            return count.get();
        })}</p>`);
        expect(el.querySelector("p")).not.toBeNull();
        root?.dispose();
        root = undefined;
        expect(el.querySelector("p")).toBeNull();
        const calls = runs.mock.calls.length;
        count.set(1);
        expect(runs).toHaveBeenCalledTimes(calls);
    });
});

describe("render with a function", () =>
{
    it("calls the function inside the root's owner, so its cleanups end with the root", () =>
    {
        let cleaned = 0;
        function Panel(): View
        {
            onDispose(() =>
            {
                cleaned += 1;
            });
            return html`<p>panel</p>`;
        }
        const el = mount(() => Panel());
        expect(el.textContent).toBe("panel");
        expect(cleaned).toBe(0);
        root?.dispose();
        root = undefined;
        expect(cleaned).toBe(1);
        expect(el.textContent).toBe("");
    });

    it("calls a function that returns such a function, as a build tool's wrapper does", () =>
    {
        const el = mount((() => () => html`<p>wrapped</p>`) as unknown as Renderable);
        expect(el.textContent).toBe("wrapped");
    });

    it("refuses a component passed instead of called, naming it", () =>
    {
        expect(() => mount(Greeting as unknown as Renderable)).toThrow(/mount_component_uncalled.*name=Greeting/);
        expect(() => mount((() => Greeting) as unknown as Renderable)).toThrow(/mount_component_uncalled/);
    });
});

describe("attribute bindings", () =>
{
    it("sets static and live attributes and removes them for null", () =>
    {
        const title = signal<string | null>("one");
        const el = mount(html`<p title=${title} data-x="static ${"v"}"></p>`);
        const p = el.querySelector("p") as HTMLParagraphElement;
        expect(p.getAttribute("title")).toBe("one");
        expect(p.getAttribute("data-x")).toBe("static v");
        title.set("two");
        expect(p.getAttribute("title")).toBe("two");
        title.set(null);
        expect(p.hasAttribute("title")).toBe(false);
    });

    it("toggles boolean attributes", () =>
    {
        const disabled = signal(false);
        const el = mount(html`<button ?disabled=${disabled}>x</button>`);
        const button = el.querySelector("button") as HTMLButtonElement;
        expect(button.disabled).toBe(false);
        disabled.set(true);
        expect(button.hasAttribute("disabled")).toBe(true);
    });

    it("sets properties with the source case", () =>
    {
        const value = signal("hello");
        const el = mount(html`<input .value=${value} .tabIndex=${3}>`);
        const input = el.querySelector("input") as HTMLInputElement;
        expect(input.value).toBe("hello");
        expect(input.tabIndex).toBe(3);
        value.set("world");
        expect(input.value).toBe("world");
    });

    it("attaches event listeners and swaps them when the template updates", () =>
    {
        const first = vi.fn();
        const second = vi.fn();
        const handler = signal<() => void>(first);
        const view = computed(() => html`<button @click=${handler.get()}>x</button>`);
        const el = mount(html`<div>${view}</div>`);
        const button = el.querySelector("button") as HTMLButtonElement;
        button.click();
        expect(first).toHaveBeenCalledTimes(1);
        handler.set(second);
        expect(el.querySelector("button")).toBe(button);
        button.click();
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
    });

    it("rejects a signal as an event handler with a coded error", () =>
    {
        const handler = signal(() => undefined);
        expect(() => mount(html`<button @click=${handler}>x</button>`)).toThrow(/event_handler_not_function/);
    });

    it("hands the element to a ref signal and resets it on removal, or calls a ref function once", () =>
    {
        const input = signal<HTMLInputElement | undefined>(undefined);
        const seen: Element[] = [];
        const el = mount(html`<input ref=${input}><p ref=${(element: Element) => seen.push(element)}></p>`);
        expect(input.get()).toBe(el.querySelector("input"));
        expect(seen).toEqual([el.querySelector("p")]);
        root?.dispose();
        root = undefined;
        expect(input.get()).toBeUndefined();
        expect(seen).toHaveLength(1);
    });

    it("rejects a ref target that is neither a signal nor a function", () =>
    {
        expect(() => mount(html`<p ref=${"x"}></p>`)).toThrow(/ref_not_assignable/);
    });

    it("hands the element to nothing for a null or undefined ref, and releases a ref a signal replaces", () =>
    {
        const target = signal<Element | null | undefined>(undefined);
        const holder = signal<Element | undefined>(undefined);
        const el = mount(html`<p ref=${target}></p><i ref=${null}></i><b ref=${undefined}></b>`);
        expect(target.get()).toBe(el.querySelector("p"));
        expect(el.querySelectorAll("i, b")).toHaveLength(2);
        const current = signal<unknown>(holder);
        const second = mount(html`${computed(() => referenced(current.get()))}`);
        expect(holder.get()).toBe(second.querySelector("p"));
        current.set(null);
        expect(holder.get()).toBeUndefined();
        current.set(undefined);
        current.set(holder);
        expect(holder.get()).toBe(second.querySelector("p"));
    });

    it("shows a fragment's nodes as content and replaces them with the next value", () =>
    {
        const content = signal<unknown>(undefined);
        const fragment = document.createDocumentFragment();
        fragment.append(document.createElement("b"), document.createTextNode("two"));
        const el = mount(html`<p>${content}</p>`);
        content.set(fragment);
        expect(el.querySelector("p")?.innerHTML).toContain("<b></b>two");
        content.set("plain");
        expect(el.querySelector("p")?.textContent).toBe("plain");
        expect(el.querySelector("b")).toBeNull();
        content.set(fragment);
        expect(el.querySelector("p")?.textContent).toBe("");
    });

    it("adds a handler object with its options and swaps it for a function", () =>
    {
        const calls: string[] = [];
        const object = {
            handleEvent(event: Event): void
            {
                calls.push(`object:${event.type}`);
            },
            once: true
        };
        const handler = signal<unknown>(object);
        const el = mount(html`${computed(() => html`<button @click=${handler.get()}>go</button>`)}`);
        const button = el.querySelector("button") as HTMLButtonElement;
        button.click();
        button.click();
        expect(calls).toEqual(["object:click"]);
        handler.set(() => calls.push("function"));
        button.click();
        expect(calls).toEqual(["object:click", "function"]);
    });

    it("renders into a fragment and keeps it live, and renders raw markup as it is", () =>
    {
        const fragment = document.createDocumentFragment();
        const count = signal(1);
        const into = render(html`<p>${count}</p>${unsafeHtml("<i>raw &amp; <b>bold</b></i>")}`, fragment);
        expect(into.container).toBe(fragment);
        host = document.createElement("div");
        document.body.append(host);
        host.append(fragment);
        expect(host.querySelector("p")?.textContent).toBe("1");
        count.set(2);
        expect(host.querySelector("p")?.textContent).toBe("2");
        expect(host.querySelector("i")?.innerHTML).toBe("raw &amp; <b>bold</b>");
        into.dispose();
        expect(host.querySelector("p")).toBeNull();
        expect(host.querySelector("i")).toBeNull();
    });

    it("takes plain values for when and each, read once", () =>
    {
        const el = mount(html`<p>${when(true, () => "yes", () => "no")}${when(0, () => "yes", () => "no")}</p><ul>${each([{ id: 1 }, { id: 2 }], (item) => item.id, (item) => html`<li>${computed(() => item.get().id)}</li>`)}</ul>`);
        expect(el.querySelector("p")?.textContent).toBe("yesno");
        expect(Array.from(el.querySelectorAll("li"), (li) => li.textContent)).toEqual(["1", "2"]);
    });

    it("blocks scriptable URLs and reports a warning", () =>
    {
        const seen: Diagnostic[] = [];
        const off = onDiagnostic((d) => seen.push(d));
        const el = mount(html`<a href=${"javascript:alert(1)"}>x</a><img src=${"data:image/png;base64,AA=="}>`);
        off();
        expect(el.querySelector("a")?.hasAttribute("href")).toBe(false);
        expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AA==");
        expect(seen.map((d) => d.code)).toEqual(["unsafe_url_blocked"]);
    });

    it("disposes what a failed render started and leaves the container as it was", () =>
    {
        const container = document.createElement("div");
        host = container;
        container.innerHTML = "<p>kept</p>";
        document.body.append(container);
        const count = signal(0);
        let runs = 0;
        expect(() => render(() =>
        {
            effect(() =>
            {
                count.get();
                runs++;
            });
            throw new Error("view failed");
        }, container)).toThrow("view failed");
        count.set(1);
        expect(runs).toBe(1);
        expect(container.innerHTML).toBe("<p>kept</p>");
    });

    it("leaves the container as it was, and reports both errors, when a failed render's cleanup throws too", () =>
    {
        const container = document.createElement("div");
        host = container;
        container.innerHTML = "<p>kept</p>";
        document.body.append(container);
        const caught = thrown(() => render(() =>
        {
            onDispose(() =>
            {
                throw new Error("cleanup");
            });
            throw new Error("view failed");
        }, container));
        expect(caught).toBeInstanceOf(AggregateError);
        expect(messages(caught)).toEqual(["view failed", "cleanup"]);
        expect(container.innerHTML).toBe("<p>kept</p>");
    });

    it("refuses a function as the items of each", () =>
    {
        expect(() => each((() => []) as never, (item: number) => item, () => html`<li></li>`)).toThrow(/each_items_function/);
    });

    it("leaves no development timing in the page's performance buffer", () =>
    {
        mount(html`<p>${computed(() => "timed")}</p>`);
        expect(performance.getEntriesByType("measure").filter((entry) => /^(zerolith:)?(render|hydrate|effect)$/.test(entry.name))).toEqual([]);
    });

    it("blocks scriptable URLs bound as properties", () =>
    {
        const seen: Diagnostic[] = [];
        const off = onDiagnostic((d) => seen.push(d));
        const url = signal("https://example.com/");
        const el = mount(html`<a .href=${url}>x</a><iframe .src=${"java\tscript:alert(1)"}></iframe>`);
        const link = el.querySelector("a") as HTMLAnchorElement;
        expect(link.href).toBe("https://example.com/");
        url.set(" JAVASCRIPT:alert(1)");
        off();
        expect(link.hasAttribute("href")).toBe(false);
        expect(el.querySelector("iframe")?.hasAttribute("src")).toBe(false);
        expect(seen.map((d) => d.code)).toEqual(["unsafe_url_blocked", "unsafe_url_blocked"]);
    });

    it("keeps a ref and a ref callback's setup when a signal applies the same template again", () =>
    {
        const n = signal(0);
        const input = signal<Element | undefined>(undefined);
        const log: string[] = [];
        const tooltip = (element: Element): void =>
        {
            log.push(`setup ${element.tagName}`);
            onDispose(() => log.push("cleanup"));
        };
        const el = mount(html`<div>${computed(() => html`<input ref=${input} value=${n.get()}><p ref=${tooltip}></p>`)}</div>`);
        const mounted = el.querySelector("input");
        n.set(1);
        expect(el.querySelector("input")).toBe(mounted);
        expect(input.get()).toBe(mounted);
        expect(log).toEqual(["setup P", "cleanup", "setup P"]);
    });
});

describe("a binding that is its element's only child", () =>
{
    it("shows text and nothing in the one text node it starts with, with no marker", () =>
    {
        const value = signal<string | null>("first");
        const el = mount(html`<p>${value}</p>`);
        const p = el.querySelector("p") as HTMLParagraphElement;
        const text = p.firstChild;
        expect(text?.nodeType).toBe(Node.TEXT_NODE);
        expect(p.childNodes.length).toBe(1);
        expect(p.textContent).toBe("first");
        value.set(null);
        expect(p.childNodes.length).toBe(1);
        expect(p.matches(":empty")).toBe(true);
        value.set("again");
        expect(p.firstChild).toBe(text);
        expect(p.textContent).toBe("again");
        expect(comments(p)).toEqual([]);
    });

    it("adds its marker when it first shows a template, a list, or a node, and keeps every later value before it", () =>
    {
        const value = signal<unknown>("text");
        const el = mount(html`<div>${value}</div>`);
        const div = el.querySelector("div") as HTMLDivElement;
        expect(comments(div)).toEqual([]);
        value.set(html`<b>bold</b>`);
        const marker = div.lastChild;
        expect(marker?.nodeType).toBe(Node.COMMENT_NODE);
        expect(div.querySelector("b")?.textContent).toBe("bold");
        value.set(["a", "b"]);
        expect(div.textContent).toBe("ab");
        const node = document.createElement("i");
        value.set(node);
        expect(node.nextSibling).toBe(marker);
        value.set("back");
        expect(div.textContent).toBe("back");
        expect(div.lastChild).toBe(marker);
        value.set(null);
        expect(Array.from(div.childNodes)).toEqual([marker]);
        value.set(html`<b>again</b>`);
        expect(div.querySelector("b")?.nextSibling).toBe(marker);
        expect(comments(div)).toEqual([marker]);
    });

    it("keeps the marker of a binding beside other nodes", () =>
    {
        const value = signal("b");
        const el = mount(html`<p>a ${value}</p>`);
        const p = el.querySelector("p") as HTMLParagraphElement;
        expect(comments(p).length).toBe(1);
        value.set("c");
        expect(p.textContent).toBe("a c");
    });

    it("has no marker in a template imported for each use, as one with a form control is", () =>
    {
        const value = signal("first");
        const el = mount(html`<div><span>${value}</span><input></div>`);
        const span = el.querySelector("span") as HTMLSpanElement;
        expect(span.childNodes.length).toBe(1);
        value.set("second");
        expect(span.textContent).toBe("second");
        expect(comments(span)).toEqual([]);
    });

    it("leaves no marker in keyed rows whose bindings are their elements' only children", () =>
    {
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const el = mount(html`<table><tbody>${each(items, (item) => item.id, (item) => html`<tr><td>${item.get().id}</td><td>${computed(() => item.get().name)}</td></tr>`)}</tbody></table>`);
        const body = el.querySelector("tbody") as HTMLTableSectionElement;
        expect(comments(body).length).toBe(1);
        items.set([{ id: 2, name: "B" }, { id: 1, name: "a" }, { id: 3, name: "c" }]);
        expect(Array.from(body.querySelectorAll("tr")).map((row) => row.textContent)).toEqual(["2B", "1a", "3c"]);
        expect(comments(body).length).toBe(1);
        items.set([]);
        expect(body.childNodes.length).toBe(1);
    });
});

/** A value read through a computed value that throws once `count` passes `limit`. */
function failingAbove(count: ReadableSignal<number>, limit: number, message: string): ReadableSignal<number>
{
    return computed(() =>
    {
        if (count.get() > limit)
        {
            throw new Error(message);
        }
        return count.get();
    });
}

/** A branch that throws as it is created. */
function badBranch(): View
{
    throw new Error("bad branch");
}

/** A fallback that shows the error's message in a paragraph. */
function showMessage(error: unknown): View
{
    return html`<p>${(error as Error).message}</p>`;
}

describe("boundary", () =>
{
    const logged: unknown[] = [];

    beforeEach(() =>
    {
        logged.length = 0;
        vi.spyOn(console, "error").mockImplementation((error: unknown) =>
        {
            logged.push(error);
        });
    });

    afterEach(() =>
    {
        vi.restoreAllMocks();
    });

    it("shows the fallback when the content throws as it renders, and the content again on retry", () =>
    {
        let broken = true;
        let again: (() => void) | undefined;
        const Chart = (): View =>
        {
            if (broken)
            {
                throw new Error("no data");
            }
            return html`<b>chart</b>`;
        };
        const el = mount(html`<section>${boundary(() => Chart(), (error, retry) =>
        {
            again = retry;
            return showMessage(error);
        })}</section>`);
        expect(el.querySelector("p")?.textContent).toBe("no data");
        broken = false;
        again?.();
        expect(el.querySelector("b")?.textContent).toBe("chart");
        expect(el.querySelector("p")).toBeNull();
    });

    it("takes what a binding inside throws on an update in place of the code that changed the signal, and reports it", () =>
    {
        const count = signal(1);
        const shown = failingAbove(count, 1, "too many");
        const codes: string[] = [];
        const stop = onDiagnostic((found) => codes.push(found.code));
        const el = mount(html`<div>${boundary(() => html`<i>${shown}</i>`, showMessage)}</div><span>${count}</span>`);
        expect(el.querySelector("i")?.textContent).toBe("1");
        expect(() => count.set(2)).not.toThrow();
        expect(el.querySelector("p")?.textContent).toBe("too many");
        expect(el.querySelector("i")).toBeNull();
        expect(el.querySelector("span")?.textContent).toBe("2");
        expect(codes).toContain("boundary_caught");
        expect(logged).toHaveLength(1);
        expect((logged[0] as Error).message).toBe("too many");
        stop();
    });

    it("catches a binding that throws as the content first renders, and renders the fallback once", () =>
    {
        const shown = failingAbove(signal(2), 1, "at once");
        let fallbacks = 0;
        const el = mount(html`<div>${boundary(() => html`<i>${shown}</i>`, (error) =>
        {
            fallbacks++;
            return showMessage(error);
        })}</div>`);
        expect(el.querySelector("div")?.textContent).toBe("at once");
        expect(el.querySelector("i")).toBeNull();
        expect(fallbacks).toBe(1);
    });

    it("catches what throws inside a context provided within it", () =>
    {
        const theme = context("light");
        const count = signal(1);
        const shown = failingAbove(count, 1, "inside provide");
        const el = mount(html`<div>${boundary(() => theme.provide("dark", () => html`${when(true, () => html`<i>${shown}</i>`)}`), showMessage)}</div>`);
        expect(() => count.set(2)).not.toThrow();
        expect(el.querySelector("p")?.textContent).toBe("inside provide");
    });

    it("catches a branch or a row the content creates later, and an effect that throws as it runs again", () =>
    {
        const open = signal(false);
        const rows = signal([1]);
        const runs = signal(0);
        const el = mount(html`<div>${boundary(() => html`${when(open, () => badBranch())}`, showMessage)}</div>`);
        open.set(true);
        expect(el.querySelector("p")?.textContent).toBe("bad branch");
        const list = mount(html`<ul>${boundary(() => html`${each(rows, (row) => row, (row) =>
        {
            if (row.get() > 1)
            {
                throw new Error("bad row");
            }
            return html`<li>${row}</li>`;
        })}`, showMessage)}</ul>`);
        rows.set([1, 2]);
        expect(list.querySelector("p")?.textContent).toBe("bad row");
        const watched = mount(html`<div>${boundary(() =>
        {
            effect(() =>
            {
                if (runs.get() > 0)
                {
                    throw new Error("bad effect");
                }
            });
            return html`<b>fine</b>`;
        }, showMessage)}</div>`);
        expect(() => runs.set(1)).not.toThrow();
        expect(watched.querySelector("p")?.textContent).toBe("bad effect");
    });

    it("lets an error outside every boundary reach the code that caused the run", () =>
    {
        const count = signal(1);
        const shown = failingAbove(count, 1, "uncaught");
        mount(html`<i>${shown}</i>`);
        expect(() => count.set(2)).toThrow("uncaught");
    });

    it("hands a fallback that throws to the boundary around it", () =>
    {
        const el = mount(html`<div>${boundary(() => boundary(() =>
        {
            throw new Error("inner");
        }, () =>
        {
            throw new Error("fallback");
        }), showMessage)}</div>`);
        expect(el.querySelector("p")?.textContent).toBe("fallback");
    });
});

describe("boundary when a cleanup throws", () =>
{
    it("disposes an effect inside it that loops, whose error then reaches the code that wrote the signal", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const count = signal(0);
        let runs = 0;
        mount(html`<div>${boundary(() =>
        {
            effect(() =>
            {
                runs++;
                const value = count.get();
                if (value > 0)
                {
                    count.set(value + 1);
                }
            });
            return html`<p>content</p>`;
        }, () => html`<b>fallback</b>`)}</div>`);
        expect(() => count.set(1)).toThrow("effect_loop");
        const before = runs;
        count.set(-5);
        expect(runs).toBe(before);
    });

    it("takes what a binding throws when an update made it for a signal another signal holds", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const broken = signal(false);
        const second = computed(() =>
        {
            if (broken.get())
            {
                throw new Error("second broke");
            }
            return "second";
        });
        const outer = signal<unknown>(signal("first"));
        const el = mount(html`<div>${boundary(() => html`<p>${outer}</p>`, (error) => html`<b>${(error as Error).message}</b>`)}</div>`);
        expect(el.textContent).toBe("first");
        outer.set(second);
        expect(el.textContent).toBe("second");
        expect(() => broken.set(true)).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<b>second broke</b>");
    });

    it("hands the boundary around it the error of a cleanup that throws as an effect disposes itself while it runs", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const done = signal(false);
        const el = mount(html`<div>${boundary(() =>
        {
            const stop = effect(() =>
            {
                if (done.get())
                {
                    onDispose(() =>
                    {
                        throw new Error("released");
                    });
                    stop();
                }
            });
            return html`<p>content</p>`;
        }, (error) => html`<b>${(error as Error).message}</b>`)}</div>`);
        expect(() => done.set(true)).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<b>released</b>");
    });

    it("hands its fallback the error a binding's new value threw, not the AggregateError its old value's cleanup joined it into, and names that error in its report", () =>
    {
        class ChartError extends Error
        {
        }
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const reported: unknown[] = [];
        const stop = onDiagnostic((found) =>
        {
            if (found.code === "boundary_caught")
            {
                reported.push(found.args?.["message"]);
            }
        });
        const bad = signal(false);
        const el = mount(html`<div>${boundary(() => html`<section>${computed(() =>
        {
            if (bad.get())
            {
                throw new ChartError("chart");
            }
            return html`<p>${computed(() =>
            {
                onDispose(() =>
                {
                    throw new Error("cleanup");
                });
                return "ok";
            })}</p>`;
        })}</section>`, (error) => html`<b>${error instanceof ChartError ? error.message : "other"}</b>`)}</div>`);
        expect(() => bad.set(true)).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<b>chart</b>");
        expect(reported).toEqual(["chart"]);
        stop();
    });

    it("shows its content again on a retry when the fallback's cleanup throws, and reports the error", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        let ready = false;
        let again: (() => void) | undefined;
        const el = mount(html`<div>${boundary(() =>
        {
            if (!ready)
            {
                throw new Error("not ready");
            }
            return html`<p>content</p>`;
        }, (_error, retry) =>
        {
            again = retry;
            onDispose(() =>
            {
                throw new Error("fallback cleanup");
            });
            return html`<p>fallback</p>`;
        })}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>fallback</p>");
        ready = true;
        expect(() => again?.()).toThrow("fallback cleanup");
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>content</p>");
    });

    it("shows its fallback for a retry whose content throws after registering a cleanup that throws too, and reports the cleanup's error itself", () =>
    {
        const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
        let attempt = 0;
        let again: (() => void) | undefined;
        const el = mount(html`<div>${boundary(() =>
        {
            attempt++;
            if (attempt === 2)
            {
                onDispose(() =>
                {
                    throw new Error("content cleanup");
                });
            }
            throw new Error(`attempt ${attempt}`);
        }, (error, retry) =>
        {
            again = retry;
            return html`<p>${(error as Error).message}</p>`;
        })}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>attempt 1</p>");
        expect(() => again?.()).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>attempt 2</p>");
        expect(logged.mock.calls.map(([error]) => (error as Error).message)).toEqual(["attempt 1", "attempt 2", "content cleanup"]);
    });
});

describe("boundary when its fallback throws", () =>
{
    it("passes on both errors when a retry's fallback throws and the fallback before it threw from its cleanup", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        let attempt = 0;
        let again: (() => void) | undefined;
        mount(html`<div>${boundary(() =>
        {
            attempt++;
            throw new Error(`attempt ${attempt}`);
        }, (error, retry) =>
        {
            again = retry;
            if ((error as Error).message === "attempt 2")
            {
                throw new Error("fallback failed");
            }
            onDispose(() =>
            {
                throw new Error("fallback cleanup");
            });
            return html`<p>${(error as Error).message}</p>`;
        })}</div>`);
        const caught = thrown(() => again?.());
        expect(caught).toBeInstanceOf(AggregateError);
        expect(messages(caught)).toEqual(["fallback failed", "fallback cleanup"]);
    });

    it("shows the new value of a signal bound in a page when the old value's cleanup throws, and keeps following the signal", () =>
    {
        const disposed: number[] = [];
        const on = signal(true);
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const list = loggedList(items, new Set([1]), disposed);
        const el = mount(html`<div>${computed(() => (on.get() ? html`<ul>${list}</ul>` : html`<p>none</p>`))}</div>`);
        const shown = (): string => withoutComments((el.querySelector("div") as Element).innerHTML);
        expect(el.querySelectorAll("li")).toHaveLength(2);
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(disposed.toSorted()).toEqual([1, 2]);
        expect(shown()).toBe("<p>none</p>");
        on.set(true);
        expect(shown()).toBe("<ul><li>a</li><li>b</li></ul>");
        items.set([{ id: 1, name: "a" }, { id: 2, name: "B" }]);
        expect(shown()).toBe("<ul><li>a</li><li>B</li></ul>");
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(shown()).toBe("<p>none</p>");
    });

    it("shows the new value of a signal another signal holds when the old value's cleanup throws, and keeps following it", () =>
    {
        const disposed: number[] = [];
        const on = signal(true);
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const list = loggedList(items, new Set([1]), disposed);
        const inner = computed(() => (on.get() ? html`<ul>${list}</ul>` : html`<p>none</p>`));
        const el = mount(html`<div>${signal<unknown>(inner)}</div>`);
        const shown = (): string => withoutComments((el.querySelector("div") as Element).innerHTML);
        expect(el.querySelectorAll("li")).toHaveLength(2);
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(disposed.toSorted()).toEqual([1, 2]);
        expect(shown()).toBe("<p>none</p>");
        on.set(true);
        expect(shown()).toBe("<ul><li>a</li><li>b</li></ul>");
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(shown()).toBe("<p>none</p>");
    });

    it("disposes a signal binding that loops when its old value's cleanup throws on every run", () =>
    {
        const go = signal(false);
        const count = signal(0);
        let runs = 0;
        mount(html`<div>${computed(() =>
        {
            const n = count.get();
            const writing = go.get();
            runs++;
            return html`<p>${each(signal([n]), (item) => item, () =>
            {
                onDispose(() =>
                {
                    throw new Error("cleanup");
                });
                if (writing)
                {
                    effect(() =>
                    {
                        count.set(n + 1);
                    });
                }
                return html`<i>${n}</i>`;
            })}</p>`;
        })}</div>`);
        expect(() => go.set(true)).toThrow();
        const before = runs;
        expect(() => count.set(-1)).not.toThrow();
        expect(runs).toBe(before);
    });

    it("throws a signal binding's new value error and its old value's cleanup error together, the new value's first, and keeps following the signal", () =>
    {
        const step = signal(0);
        const el = mount(html`<div>${computed(() =>
        {
            const at = step.get();
            if (at === 1)
            {
                throw new Error("new value");
            }
            return html`<p>${computed(() =>
            {
                onDispose(() =>
                {
                    if (at === 0)
                    {
                        throw new Error("old cleanup");
                    }
                });
                return String(at);
            })}</p>`;
        })}</div>`);
        const shown = (): string => withoutComments((el.querySelector("div") as Element).innerHTML);
        expect(shown()).toBe("<p>0</p>");
        const caught = thrown(() => step.set(1));
        expect(caught).toBeInstanceOf(AggregateError);
        expect(messages(caught)).toEqual(["new value", "old cleanup"]);
        step.set(2);
        expect(shown()).toBe("<p>2</p>");
    });

    it("hands a signal binding's cleanup error to the boundary around it, which shows its fallback", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const on = signal(true);
        const el = mount(html`<div>${boundary(() => html`<section>${computed(() =>
        {
            if (on.get())
            {
                return html`<p>${computed(() =>
                {
                    onDispose(() =>
                    {
                        throw new Error("cleanup");
                    });
                    return "on";
                })}</p>`;
            }
            return "off";
        })}</section>`, (error) => html`<b>${(error as Error).message}</b>`)}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<section><p>on</p></section>");
        expect(() => on.set(false)).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<b>cleanup</b>");
    });

    it("hands the error of an effect's cleanup, thrown as the effect runs again, to the boundary around it, which shows its fallback", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const count = signal(0);
        const runs: number[] = [];
        const el = mount(html`<div>${boundary(() =>
        {
            effect(() =>
            {
                runs.push(count.get());
                return () =>
                {
                    throw new Error("effect cleanup");
                };
            });
            return html`<p>content</p>`;
        }, (error) => html`<b>${(error as Error).message}</b>`)}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>content</p>");
        expect(() => count.set(1)).not.toThrow();
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<b>effect cleanup</b>");
        expect(runs).toEqual([0]);
        count.set(2);
        expect(runs).toEqual([0]);
    });
});

describe("context", () =>
{
    it("reaches components that each and when create after provide returns, as rows are added and branches open", () =>
    {
        const theme = context("light");
        const rows = signal([1]);
        const open = signal(false);
        const Label = (): View => html`<i>${theme.read()}</i>`;
        const el = mount(theme.provide("dark", () => html`
            <ul>${each(rows, (row) => row, () => html`<li>${Label()}</li>`)}</ul>
            <p>${when(open, () => Label(), () => html`<b>closed</b>`)}</p>`));
        expect(el.querySelector("li")?.textContent).toBe("dark");
        rows.set([1, 2]);
        open.set(true);
        expect([...el.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["dark", "dark"]);
        expect(el.querySelector("p")?.textContent).toBe("dark");
    });

    it("gives the initial value to a list made outside every provide, though it is shown inside one", () =>
    {
        const theme = context("light");
        const outside = each([1], (row) => row, () => html`<li>${theme.read()}</li>`);
        const el = mount(theme.provide("dark", () => html`<ul>${outside}</ul>`));
        expect(el.querySelector("li")?.textContent).toBe("light");
    });
});

describe("each", () =>
{
    it("takes out the rows an update made when giving the rows it keeps their values fails", () =>
    {
        const created: number[] = [];
        const disposed: number[] = [];
        const items = signal([{ id: 0, n: 0 }, { id: 1, n: 0 }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, (item) =>
        {
            const { id } = item.get();
            created.push(id);
            onDispose(() =>
            {
                disposed.push(id);
            });
            return html`<li>${id}</li>`;
        })}</ul>`);
        expect(() => effect(() =>
        {
            const list = items.get();
            const last = list[list.length - 1] as { id: number; n: number };
            items.set([{ id: 0, n: last.n + 1 }, { id: last.id + 1, n: last.n + 1 }]);
        })).toThrow();
        const shown = Array.from(el.querySelectorAll("li"), (li) => Number(li.textContent));
        expect(created.filter((id) => !disposed.includes(id)).toSorted((a, b) => a - b)).toEqual(shown.toSorted((a, b) => a - b));
    });

    interface Item
    {
        id: number;
        name: string;
    }

    it("renders keyed rows, updates them in place, and moves nodes instead of recreating them", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`);
        const [a, b, c] = Array.from(el.querySelectorAll("li"));
        expect(Array.from(el.querySelectorAll("li")).map((li) => li.textContent)).toEqual(["a", "b", "c"]);

        items.set([{ id: 3, name: "c" }, { id: 1, name: "A" }, { id: 4, name: "d" }]);
        const after = Array.from(el.querySelectorAll("li"));
        expect(after.map((li) => li.textContent)).toEqual(["c", "A", "d"]);
        expect(after[0]).toBe(c);
        expect(after[1]).toBe(a);
        expect(b?.isConnected).toBe(false);
    });

    it("disposes a removed row's effects", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }]);
        const tick = signal(0);
        const runs = vi.fn(() =>
        {
            tick.get();
        });
        mount(html`${each(items, (item) => item.id, () =>
        {
            effect(runs);
            return html`<i></i>`;
        })}`);
        expect(runs).toHaveBeenCalledTimes(1);
        items.set([]);
        tick.set(1);
        expect(runs).toHaveBeenCalledTimes(1);
    });

    it("moves and removes rows whose template starts or ends with a binding", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const el = mount(html`<div>${each(items, (item) => item.id, (item) => html`${computed(() => item.get().name)}<hr>${item.get().id}`)}</div>`);
        expect(el.textContent).toBe("a1b2c3");
        items.set([{ id: 3, name: "c" }, { id: 1, name: "A" }]);
        expect(el.textContent).toBe("c3A1");
        expect(el.querySelectorAll("hr")).toHaveLength(2);
        items.set([]);
        expect(el.textContent).toBe("");
        expect(el.querySelectorAll("hr")).toHaveLength(0);
    });

    for (const alone of [true, false])
    {
        it(`follows any sequence of changes ${alone ? "as the only content of its parent" : "between other nodes"}`, () =>
        {
            let seed = 7;
            const random = (limit: number): number =>
            {
                seed = (seed * 16807) % 2147483647;
                return seed % limit;
            };
            let next = 1;
            const fresh = (count: number): Item[] => Array.from({ length: count }, () => ({ id: next, name: `n${next++}` }));
            const items = signal<Item[]>([]);
            const rows = each(items, (item) => item.id, (item, index) => html`<li data-index=${index}>${computed(() => item.get().name)}</li>`);
            const el = mount(alone ? html`<ul>${rows}</ul>` : html`<ul><li>first</li>${rows}<li>last</li></ul>`);
            for (let step = 0; step < 300; step++)
            {
                const list = items.get().slice();
                const operation = random(7);
                if (operation === 0)
                {
                    list.length = 0;
                }
                else if (operation === 1)
                {
                    list.push(...fresh(random(4) + 1));
                }
                else if (operation === 2)
                {
                    list.unshift(...fresh(random(4) + 1));
                }
                else if (operation === 3)
                {
                    list.splice(random(list.length + 1), 0, ...fresh(random(3) + 1));
                }
                else if (operation === 4 && list.length > 0)
                {
                    list.splice(random(list.length), random(3) + 1);
                }
                else if (operation === 5)
                {
                    list.splice(0, list.length, ...fresh(random(6)));
                }
                else
                {
                    for (let i = list.length - 1; i > 0; i--)
                    {
                        const j = random(i + 1);
                        [list[i], list[j]] = [list[j] as Item, list[i] as Item];
                    }
                }
                items.set(list);
                const shown = Array.from(el.querySelectorAll("li")).map((li) => li.textContent);
                expect(shown).toEqual([...(alone ? [] : ["first"]), ...list.map((item) => item.name), ...(alone ? [] : ["last"])]);
                expect(Array.from(el.querySelectorAll("li[data-index]")).map((li) => li.getAttribute("data-index"))).toEqual(list.map((_, i) => String(i)));
            }
        });
    }

    it("swaps two rows by moving only those two", () =>
    {
        const items = signal<Item[]>(Array.from({ length: 6 }, (_, i) => ({ id: i, name: `r${i}` })));
        const el = mount(html`<ul>${each(items, (item) => item.id, (item, index) => html`<li data-index=${index}>${computed(() => item.get().name)}</li>`)}</ul>`);
        const before = Array.from(el.querySelectorAll("li"));
        const moved: Node[] = [];
        const observer = new MutationObserver((records) =>
        {
            for (const record of records)
            {
                moved.push(...record.addedNodes);
            }
        });
        observer.observe(el.querySelector("ul") as Node, { childList: true });
        const list = items.get().slice();
        [list[1], list[4]] = [list[4] as Item, list[1] as Item];
        list[2] = { id: 2, name: "two" };
        items.set(list);
        observer.takeRecords().forEach((record) => moved.push(...record.addedNodes));
        observer.disconnect();
        const after = Array.from(el.querySelectorAll("li"));
        expect(after.map((li) => li.textContent)).toEqual(["r0", "r4", "two", "r3", "r1", "r5"]);
        expect(after.map((li) => li.getAttribute("data-index"))).toEqual(["0", "1", "2", "3", "4", "5"]);
        expect(after[1]).toBe(before[4]);
        expect(after[4]).toBe(before[1]);
        expect(new Set(moved)).toEqual(new Set([before[1], before[4]]));
    });

    it("lets a signal in a row's child position change from text to a view, to nothing, and back, alone in its element or beside text", () =>
    {
        const shown = signal<unknown>("text");
        const items = signal([{ id: 1 }, { id: 2 }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, () => html`<li><b>${shown}</b><i>a ${shown} b</i></li>`)}</ul>`);
        const read = (): string[] => Array.from(el.querySelectorAll("li"), (li) => withoutComments(li.innerHTML));
        expect(read()).toEqual(["<b>text</b><i>a text b</i>", "<b>text</b><i>a text b</i>"]);
        shown.set(html`<em>view</em>`);
        expect(read()).toEqual(["<b><em>view</em></b><i>a <em>view</em> b</i>", "<b><em>view</em></b><i>a <em>view</em> b</i>"]);
        shown.set(null);
        expect(read()).toEqual(["<b></b><i>a  b</i>", "<b></b><i>a  b</i>"]);
        shown.set(7);
        expect(read()).toEqual(["<b>7</b><i>a 7 b</i>", "<b>7</b><i>a 7 b</i>"]);
        items.set([{ id: 2 }]);
        shown.set("left");
        expect(read()).toEqual(["<b>left</b><i>a left b</i>"]);
    });

    it("lets a signal in a row's child position start as a view, a node, a list, or nothing, and turn to text and back", () =>
    {
        const starts: [() => unknown, string][] = [
            [() => html`<em>view</em>`, "<em>view</em>"],
            [() => Object.assign(document.createElement("u"), { textContent: "node" }), "<u>node</u>"],
            [() => ["x", html`<s>y</s>`], "x<s>y</s>"],
            [() => null, ""],
            [() => undefined, ""],
            [() => false, ""],
            [() => true, ""],
            [() => 10n, "10"],
        ];
        for (const [make, markup] of starts)
        {
            const alone = signal<unknown>(make());
            const beside = signal<unknown>(make());
            const items = signal([{ id: 1 }]);
            const el = mount(html`<ul>${each(items, (item) => item.id, () => html`<li><b>${alone}</b><i>a ${beside} b</i></li>`)}</ul>`);
            const read = (): string => withoutComments((el.querySelector("li") as Element).innerHTML);
            expect(read()).toBe(`<b>${markup}</b><i>a ${markup} b</i>`);
            alone.set("one");
            beside.set(2);
            expect(read()).toBe("<b>one</b><i>a 2 b</i>");
            alone.set(make());
            beside.set(make());
            expect(read()).toBe(`<b>${markup}</b><i>a ${markup} b</i>`);
        }
    });

    it("stops writing a row's text signal once the row goes, leaving the removed row's text as it was", () =>
    {
        const label = signal("a");
        const items = signal([{ id: 1 }, { id: 2 }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, () => html`<li><b>${label}</b><i>x ${label}</i></li>`)}</ul>`);
        const removed = el.querySelector("li") as Element;
        items.set([{ id: 2 }]);
        label.set("b");
        expect(removed.textContent).toBe("ax a");
        expect(Array.from(el.querySelectorAll("li"), (li) => li.textContent)).toEqual(["bx b"]);
    });

    it("ends what a signal in a row's child position started when its value changes and when the row goes", () =>
    {
        const tick = signal(0);
        const runs = vi.fn(() => tick.get());
        const inner = computed(runs);
        const shown = signal<unknown>(inner);
        const items = signal([{ id: 1 }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, () => html`<li>${shown}</li>`)}</ul>`);
        expect(el.textContent).toBe("0");
        tick.set(1);
        expect(el.textContent).toBe("1");
        shown.set("text");
        const before = runs.mock.calls.length;
        tick.set(2);
        expect(el.textContent).toBe("text");
        expect(runs).toHaveBeenCalledTimes(before);
        shown.set(inner);
        expect(el.textContent).toBe("2");
        items.set([]);
        const after = runs.mock.calls.length;
        tick.set(3);
        shown.set("gone");
        expect(runs).toHaveBeenCalledTimes(after);
        expect(el.textContent).toBe("");
    });

    it("writes numbers and bigints as String() writes them, through every path the client renderer writes text", () =>
    {
        for (const value of [-0, 0.1 + 0.2, 1e21, -1e-7, Number.NaN, -Infinity, 10n, 2n ** 64n, "text"] as const)
        {
            const live = signal<unknown>(value);
            const after = signal<unknown>("x");
            const el = mount(html`<div><ul>${each(signal([{ id: 1 }]), (item) => item.id, () => html`<li><b>${value}</b><i>${after}</i><s>${value}</s><u>${live}</u></li>`)}</ul><p>${value}</p><q>${live}</q></div>`);
            const read = (): string[] => ["b", "s", "u", "p", "q"].map((tag) => el.querySelector(tag)?.textContent ?? "");
            expect(read(), String(value)).toEqual(Array.from({ length: 5 }, () => String(value)));
            live.set(html`<em>view</em>`);
            live.set(value);
            expect(read(), String(value)).toEqual(Array.from({ length: 5 }, () => String(value)));
            root?.dispose();
            el.remove();
            root = undefined;
            host = undefined;
        }
    });

    it("renders rows that take turns between two templates", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const el = mount(html`<ul>${each(items, (item) => item.id, (item) => (item.get().id % 2 === 1 ? html`<li class="odd">${item.get().name}</li>` : html`<li class="even"><b>${item.get().name}</b></li>`))}</ul>`);
        const read = (): string[] => Array.from(el.querySelectorAll("li"), (li) => `${li.className} ${li.textContent ?? ""}`);
        expect(read()).toEqual(["odd a", "even b", "odd c"]);
        items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 4, name: "d" }, { id: 5, name: "e" }]);
        expect(read()).toEqual(["odd a", "even b", "odd c", "even d", "odd e"]);
    });

    it("moves, swaps, and removes rows of several top-level nodes, taking all of each row's nodes", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const el = mount(html`<dl>${each(items, (item) => item.id, (item) => html`<dt>${item.get().id}</dt><dd>${computed(() => item.get().name)}</dd>`)}</dl>`);
        const list = el.querySelector("dl") as HTMLDListElement;
        const read = (): string[] => Array.from(list.children, (node) => node.textContent ?? "");
        expect(read()).toEqual(["1", "a", "2", "b", "3", "c"]);
        items.set([{ id: 3, name: "c" }, { id: 2, name: "B" }, { id: 1, name: "a" }]);
        expect(read()).toEqual(["3", "c", "2", "B", "1", "a"]);
        items.set([{ id: 2, name: "B" }, { id: 4, name: "d" }, { id: 3, name: "c" }]);
        expect(read()).toEqual(["2", "B", "4", "d", "3", "c"]);
        items.set([{ id: 3, name: "c" }]);
        expect(read()).toEqual(["3", "c"]);
    });

    it("counts what a row's view creates as the application's in the development tools, and as the inspector's in rows the inspector renders", () =>
    {
        const tools = (globalThis as { __ZEROLITH_DEVTOOLS__?: DevtoolsHook }).__ZEROLITH_DEVTOOLS__ as DevtoolsHook;
        const items = signal([{ id: 1 }]);
        mount(html`<ul>${each(items, (item) => item.id, namedRow("application row"))}</ul>`);
        const inspector = document.createElement("div");
        document.body.append(inspector);
        const inspectorRoot = devtoolsInternal(() => render(html`<ul>${each(items, (item) => item.id, namedRow("inspector row"))}</ul>`, inspector));
        const nodes = tools.nodes();
        expect(nodes.find((node) => node.name === "application row")?.internal).toBe(false);
        expect(nodes.find((node) => node.name === "inspector row")?.internal).toBe(true);
        inspectorRoot.dispose();
        inspector.remove();
    });

    it("creates the index signal only for a row function that takes it", () =>
    {
        const indexes: unknown[] = [];
        const list = [{ id: 1, name: "a" }];
        const without = each(list, (item) => item.id, (...args: unknown[]) =>
        {
            indexes.push(args[1]);
            return html`<li></li>`;
        });
        const taking = each(list, (item) => item.id, (item, index) =>
        {
            indexes.push(index.get());
            return html`<li>${item.get().name}</li>`;
        });
        mount(html`<ul>${without}</ul><ul>${taking}</ul>`);
        expect(indexes).toEqual([undefined, 0]);
    });

    it("rejects a key an update repeats from a row it keeps in place", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        mount(html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`);
        expect(() => items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 1, name: "again" }])).toThrow(/each_key_duplicate/);
        expect(() => items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 2, name: "again" }])).toThrow(/each_key_duplicate/);
    });

    it("leaves every row as it was when an update repeats or leaves out a key, and takes the next update whole", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`);
        const shown = (): string[] => [...list.querySelectorAll("li")].map((row) => row.textContent ?? "");
        const [first, second] = list.querySelectorAll("li");
        expect(() => items.set([{ id: 1, name: "A" }, { id: 2, name: "B" }, { id: 3, name: "c" }, { id: 3, name: "d" }])).toThrow(/each_key_duplicate/);
        expect(shown()).toEqual(["a", "b"]);
        expect(() => items.set([{ id: 1, name: "A" }, { id: 4, name: "x" }, { id: 4, name: "y" }, { id: 2, name: "B" }])).toThrow(/each_key_duplicate/);
        expect(shown()).toEqual(["a", "b"]);
        expect(() => items.set([{ id: 3, name: "c" }, { id: 1, name: "A" }, { id: 3, name: "d" }])).toThrow(/each_key_duplicate/);
        expect(shown()).toEqual(["a", "b"]);
        expect(() => items.set([{ id: 1, name: "A" }, { id: undefined as unknown as number, name: "x" }, { id: 2, name: "B" }])).toThrow(/each_key_undefined/);
        expect(shown()).toEqual(["a", "b"]);
        items.set([{ id: 2, name: "B" }, { id: 3, name: "c" }, { id: 1, name: "A" }]);
        expect(shown()).toEqual(["B", "c", "A"]);
        const rows = list.querySelectorAll("li");
        expect(rows[0]).toBe(second);
        expect(rows[2]).toBe(first);
        items.set([{ id: 3, name: "C" }]);
        expect(shown()).toEqual(["C"]);
    });

    it("leaves no row behind when a row's view throws as an update creates it, and takes the next update whole", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 9, name: "z" }]);
        const tick = signal(0);
        const failing = signal(3);
        const seen: number[] = [];
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) =>
        {
            const { id } = item.get();
            if (id === failing.get())
            {
                throw new Error("bad row");
            }
            effect(() =>
            {
                tick.get();
                seen.push(id);
            });
            return id % 2 === 0 ? html`<li>${computed(() => item.get().name)}</li>` : html`${computed(() => item.get().name.length)}<li>${computed(() => item.get().name)}</li>`;
        })}</ul>`);
        const shown = (): string[] => [...list.querySelectorAll("li")].map((row) => row.textContent ?? "");
        const ticked = (): number[] =>
        {
            seen.length = 0;
            tick.set(tick.get() + 1);
            return seen.toSorted((a, b) => a - b);
        };
        const longer: Item[] = [{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 4, name: "d" }, { id: 9, name: "z" }];
        expect(() => items.set(longer)).toThrow("bad row");
        expect(shown()).toEqual(["a", "z"]);
        expect((list.querySelector("ul") as Element).textContent).toBe("1a1z");
        expect(ticked()).toEqual([1, 9]);
        const mixed: Item[] = [{ id: 9, name: "z" }, { id: 2, name: "b" }, { id: 4, name: "d" }, { id: 3, name: "c" }, { id: 1, name: "a" }];
        expect(() => items.set(mixed)).toThrow("bad row");
        expect(shown()).toEqual(["a", "z"]);
        expect(ticked()).toEqual([1, 9]);
        failing.set(0);
        items.set(longer);
        expect(shown()).toEqual(["a", "b", "c", "d", "z"]);
        expect(ticked()).toEqual([1, 2, 3, 4, 9]);
        failing.set(5);
        expect(() => items.set([{ id: 6, name: "f" }, { id: 5, name: "e" }])).toThrow("bad row");
        expect(shown()).toEqual(["a", "b", "c", "d", "z"]);
        expect(ticked()).toEqual([1, 2, 3, 4, 9]);
        items.set([{ id: 6, name: "f" }]);
        expect(shown()).toEqual(["f"]);
        expect(ticked()).toEqual([6]);
    });

    it("leaves every row it keeps with its value and index when a row the update creates throws", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item, index) =>
        {
            if (item.get().name === "bad")
            {
                throw new Error("bad row");
            }
            return html`<li data-index=${index}>${computed(() => item.get().name)}</li>`;
        })}</ul>`);
        const shown = (): string[] => [...list.querySelectorAll("li")].map((row) => `${row.getAttribute("data-index")} ${row.textContent}`);
        const before = ["0 a", "1 b", "2 c"];
        expect(shown()).toEqual(before);
        expect(() => items.set([{ id: 1, name: "A" }, { id: 4, name: "bad" }, { id: 2, name: "B" }, { id: 3, name: "C" }])).toThrow("bad row");
        expect(shown()).toEqual(before);
        expect(() => items.set([{ id: 3, name: "C" }, { id: 4, name: "bad" }, { id: 1, name: "A" }, { id: 2, name: "B" }])).toThrow("bad row");
        expect(shown()).toEqual(before);
        items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        expect(shown()).toEqual(before);
        items.set([{ id: 3, name: "C" }, { id: 1, name: "A" }, { id: 2, name: "B" }]);
        expect(shown()).toEqual(["0 C", "1 A", "2 B"]);
    });

    it("removes every row an update drops when a row's cleanup throws, and goes on from the rows it shows", () =>
    {
        const disposed: number[] = [];
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 4, name: "d" }, { id: 5, name: "e" }]);
        const list = mount(html`<ul>${loggedList(items, new Set([2, 3]), disposed)}</ul>`);
        const shown = (): string[] => [...list.querySelectorAll("li")].map((row) => row.textContent ?? "");
        expect(() => items.set([{ id: 1, name: "a" }, { id: 5, name: "e" }])).toThrow("cleanup 2");
        expect(disposed).toEqual([2, 3, 4]);
        expect(shown()).toEqual(["a", "e"]);
        items.set([{ id: 1, name: "a" }, { id: 4, name: "d" }, { id: 5, name: "e" }]);
        expect(shown()).toEqual(["a", "d", "e"]);
    });

    it("clears every row when a row's cleanup throws, whether or not the list holds all of its parent", () =>
    {
        const views = [
            (list: View): Renderable => html`<ul>${list}</ul>`,
            (list: View): Renderable => html`<ul><li>lead</li>${list}</ul>`
        ];
        for (const view of views)
        {
            const disposed: number[] = [];
            const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
            const el = mount(view(loggedList(items, new Set([2]), disposed)));
            const shown = (): string[] => [...el.querySelectorAll("li")].map((row) => row.textContent ?? "");
            const lead = shown().slice(0, -3);
            expect(() => items.set([])).toThrow("cleanup 2");
            expect(disposed.toSorted()).toEqual([1, 2, 3]);
            expect(shown()).toEqual(lead);
            items.set([{ id: 1, name: "A" }, { id: 4, name: "d" }]);
            expect(shown()).toEqual([...lead, "A", "d"]);
            root?.dispose();
            root = undefined;
            el.remove();
            host = undefined;
        }
    });

    it("puts an update's new rows in and takes the dropped ones out when a dropped row's cleanup throws", () =>
    {
        const disposed: number[] = [];
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 4, name: "d" }]);
        const list = mount(html`<ul>${loggedList(items, new Set([2]), disposed)}</ul>`);
        const shown = (): string[] => [...list.querySelectorAll("li")].map((row) => row.textContent ?? "");
        expect(() => items.set([{ id: 4, name: "d" }, { id: 1, name: "a" }, { id: 9, name: "i" }])).toThrow("cleanup 2");
        expect(disposed).toEqual([2, 3]);
        expect(shown()).toEqual(["d", "a", "i"]);
        items.set([{ id: 1, name: "a" }, { id: 9, name: "I" }, { id: 4, name: "d" }]);
        expect(shown()).toEqual(["a", "I", "d"]);
        items.set([{ id: 2, name: "b" }, { id: 5, name: "e" }]);
        disposed.length = 0;
        expect(() => items.set([{ id: 7, name: "g" }, { id: 8, name: "h" }])).toThrow("cleanup 2");
        expect(disposed.toSorted()).toEqual([2, 5]);
        expect(shown()).toEqual(["g", "h"]);
        items.set([{ id: 8, name: "H" }, { id: 7, name: "G" }]);
        expect(shown()).toEqual(["H", "G"]);
    });

    it("reports both errors, and leaves the rows as they were, when a row's view throws and so does the cleanup of a row the update had made", () =>
    {
        const disposed: number[] = [];
        const items = signal<Item[]>([{ id: 1, name: "a" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) =>
        {
            const { id, name } = item.get();
            if (name === "bad")
            {
                throw new Error("bad row");
            }
            onDispose(() =>
            {
                disposed.push(id);
                if (id === 2)
                {
                    throw new Error("cleanup 2");
                }
            });
            return html`<li>${computed(() => item.get().name)}</li>`;
        })}</ul>`);
        const updates: Item[][] = [
            [{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "bad" }],
            [{ id: 2, name: "b" }, { id: 3, name: "bad" }]
        ];
        for (const update of updates)
        {
            disposed.length = 0;
            const caught = thrown(() => items.set(update));
            expect(caught).toBeInstanceOf(AggregateError);
            expect(messages(caught)).toEqual(["bad row", "cleanup 2"]);
            expect(disposed).toEqual([2]);
            expect(withoutComments((list.querySelector("ul") as Element).innerHTML)).toBe("<li>a</li>");
        }
    });

    it("reports every error in one AggregateError, the row function's first, when a row's view and several cleanups throw", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }]);
        mount(html`<ul>${each(items, (item) => item.id, (item) =>
        {
            const { id } = item.get();
            onDispose(() =>
            {
                if (id > 1)
                {
                    throw new Error(`cleanup ${id}`);
                }
            });
            if (id === 3)
            {
                throw new Error("bad row");
            }
            return html`<li>${computed(() => item.get().name)}</li>`;
        })}</ul>`);
        const caught = thrown(() => items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]));
        expect(caught).toBeInstanceOf(AggregateError);
        expect(messages(caught)).toEqual(["bad row", "cleanup 3", "cleanup 2"]);
    });

    it("reports both errors when a row's view throws after it registered a cleanup that throws too", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) =>
        {
            if (item.get().id === 2)
            {
                onDispose(() =>
                {
                    throw new Error("cleanup 2");
                });
                throw new Error("bad row");
            }
            return html`<li>${computed(() => item.get().name)}</li>`;
        })}</ul>`);
        const caught = thrown(() => items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }]));
        expect(messages(caught)).toEqual(["bad row", "cleanup 2"]);
        expect(withoutComments((list.querySelector("ul") as Element).innerHTML)).toBe("<li>a</li>");
    });

    it("takes out the markers it put in the page for a row whose view throws as an update adds it", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) => html`${computed(() =>
        {
            if (item.get().id === 2)
            {
                throw new Error("bad row");
            }
            return item.get().name;
        })}`)}</ul>`);
        const ul = list.querySelector("ul") as Element;
        const markup = ul.innerHTML;
        expect(() => items.set([{ id: 1, name: "a" }, { id: 2, name: "b" }])).toThrow("bad row");
        expect(ul.innerHTML).toBe(markup);
    });

    it("takes every row and node out of the page when the list goes and a row's cleanup throws", () =>
    {
        const views = [
            (list: View): Renderable => html`<ul>${list}</ul>`,
            (list: View): Renderable => list,
            (list: View): Renderable => when(signal(true), () => list),
            (list: View): Renderable => boundary(() => list, () => "fallback")
        ];
        for (const view of views)
        {
            const disposed: number[] = [];
            const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
            const el = mount(view(loggedList(items, new Set([2]), disposed)));
            expect(el.querySelectorAll("li")).toHaveLength(3);
            expect(() => root?.dispose()).toThrow("cleanup 2");
            root = undefined;
            expect(disposed.toSorted()).toEqual([1, 2, 3]);
            expect(withoutComments(el.innerHTML)).toBe("");
            el.remove();
            host = undefined;
        }
    });

    it("leaves nothing in the page when a row's view throws as the list is first shown", () =>
    {
        const tick = signal(0);
        let runs = 0;
        const target = document.createElement("div");
        expect(() => render(html`<ul>${each([1, 2, 3], (item) => item, (item) =>
        {
            if (item.get() === 3)
            {
                throw new Error("bad row");
            }
            effect(() =>
            {
                tick.get();
                runs++;
            });
            return html`<li>${item}</li>`;
        })}</ul>`, target)).toThrow("bad row");
        expect(target.querySelectorAll("li")).toHaveLength(0);
        runs = 0;
        tick.set(1);
        expect(runs).toBe(0);
    });

    it("names the first item at fault when an update's new keys repeat a kept row's or each other's, or one is undefined", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`);
        const fault = (ids: Array<number | undefined>): unknown =>
        {
            try
            {
                items.set(ids.map((id) => ({ id: id as number, name: "x" })));
            }
            catch (error)
            {
                const { code, args } = (error as ZerolithError).diagnostic;
                return [code, args];
            }
            return undefined;
        };
        expect(fault([1, 3, 5, 3])).toEqual(["each_key_duplicate", { key: "3", index: 1 }]);
        expect(fault([1, 5, 1, 3])).toEqual(["each_key_duplicate", { key: "1", index: 2 }]);
        expect(fault([1, 3, 5, 5, 3])).toEqual(["each_key_duplicate", { key: "3", index: 1 }]);
        expect(fault([1, 5, 5, undefined, 3])).toEqual(["each_key_duplicate", { key: "5", index: 2 }]);
        expect(fault([1, undefined, 5, 5, 3])).toEqual(["each_key_undefined", { index: 1 }]);
        expect(fault([4, 4])).toEqual(["each_key_duplicate", { key: "4", index: 1 }]);
        expect([...list.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["a", "b", "c"]);
        expect(fault([3, 4, 1])).toBeUndefined();
        expect([...list.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["x", "x", "x"]);
    });

    it("binds every kind of value in a row, and keeps the live ones live", () =>
    {
        const tone = signal("calm");
        const label = signal("first");
        const hidden = signal(false);
        const held = signal<Element | undefined>(undefined);
        const clicks: string[] = [];
        const once = { handleEvent: (): number => clicks.push("once"), once: true };
        const extra = document.createElement("u");
        const items = signal([7]);
        const list = mount(html`<ul>${each(items, (item) => item, (item) => html`<li class="row ${tone} end" data-id=${item.get()} ?hidden=${hidden} .title=${"tip"} ref=${held} @click=${() => clicks.push("li")}><b>${7n}</b><i>${label}</i><s>${null}</s><em @click=${once} @keydown=${null}>${html`<q>${label}</q>`}</em><span>${[1, "two"]}</span><p>${extra}</p>tail ${"text"}</li>`)}</ul>`);
        const row = list.querySelector("li") as HTMLLIElement;
        expect(withoutComments(row.outerHTML)).toBe("<li class=\"row calm end\" data-id=\"7\" title=\"tip\"><b>7</b><i>first</i><s></s><em><q>first</q></em><span>1two</span><p><u></u></p>tail text</li>");
        expect(held.get()).toBe(row);
        tone.set("loud");
        label.set("second");
        hidden.set(true);
        expect(row.className).toBe("row loud end");
        expect(row.hidden).toBe(true);
        expect(row.querySelector("i")?.textContent).toBe("second");
        expect(row.querySelector("q")?.textContent).toBe("second");
        (row.querySelector("em") as HTMLElement).click();
        (row.querySelector("em") as HTMLElement).click();
        expect(clicks).toEqual(["once", "li", "li"]);
        items.set([]);
        expect(held.get()).toBeUndefined();
        label.set("third");
        expect(row.querySelector("i")?.textContent).toBe("second");
    });

    it("binds a row's values in the order they are written", () =>
    {
        const saw: Array<string | null> = [];
        const textOf = (element: Element): void =>
        {
            saw.push((element.closest("li") as Element).textContent);
        };
        const classOf = (element: Element): void =>
        {
            saw.push(element.getAttribute("class"));
        };
        let pings = 0;
        const count = (): void =>
        {
            pings++;
        };
        oneRow(() => html`<li><i ref=${textOf}></i><b>${"after"}</b></li>`);
        oneRow(() => html`<li><b>${"before"}</b><i ref=${textOf}></i></li>`);
        oneRow(() => html`<li ref=${classOf} class=${"after"}></li>`);
        oneRow(() => html`<li class=${"before"} ref=${classOf}></li>`);
        expect(saw).toEqual(["", "before", null, "before"]);
        oneRow(() => html`<li ref=${ping} @ping=${count}></li>`);
        expect(pings).toBe(0);
        oneRow(() => html`<li @ping=${count} ref=${ping}></li>`);
        expect(pings).toBe(1);
        const inner = signal<Element | undefined>(undefined);
        const nested = oneRow(() => html`<li><span>${html`<i ref=${inner}></i>`}</span><u class=${computed(() => String(inner.get()?.closest("li")?.querySelector("b")?.textContent))}></u><b>${"after"}</b></li>`);
        expect(nested.querySelector("u")?.getAttribute("class")).toBe("");
        expect(nested.querySelector("b")?.textContent).toBe("after");
    });

    it("binds each value to its own node when a row's ref changes the row before the rest is bound", () =>
    {
        const tone = signal("calm");
        const list = mount(html`<ul>${each([1], (item) => item, () => html`<li><i ref=${crowd}></i><b class=${tone}>${"bold"}</b><s>${tone}</s></li>`)}</ul>`);
        expect(list.querySelector("li")?.innerHTML).toBe("<u></u>loose text<i></i><u></u><b class=\"calm\">bold</b><u></u><s>calm</s>");
        tone.set("loud");
        expect(list.querySelector("b")?.className).toBe("loud");
        expect(list.querySelector("s")?.textContent).toBe("loud");
        const between = mount(html`<ul>${each([1], (item) => item, () => html`<li><i ref=${crowd}></i>${"plain"} and ${tone}</li>`)}</ul>`);
        expect(withoutComments(between.querySelector("li")?.innerHTML ?? "")).toBe("<u></u>loose text<i></i><u></u>plain<u></u> and loud");
    });

    it("updates the rows kept at either end of an update that swaps two rows", () =>
    {
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }, { id: 4, name: "d" }]);
        const list = mount(html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`);
        items.set([{ id: 1, name: "A" }, { id: 3, name: "c" }, { id: 2, name: "b" }, { id: 4, name: "D" }]);
        expect([...list.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["A", "c", "b", "D"]);
    });

    it("rejects duplicate and undefined keys", () =>
    {
        const dupes = [{ id: 1, name: "a" }, { id: 1, name: "b" }];
        expect(() => mount(html`${each(dupes, (item) => item.id, () => html`<i></i>`)}`)).toThrow(/each_key_duplicate/);
        expect(() => mount(html`${each(dupes, () => undefined as unknown as number, () => html`<i></i>`)}`)).toThrow(/each_key_undefined/);
    });
});

describe("when", () =>
{
    it("refuses a function as its condition with a coded error, for code the types do not check", () =>
    {
        // @ts-expect-error a function is not a condition
        expect(() => when(() => true, () => html`<p>x</p>`)).toThrow(/when_condition_function/);
    });

    it("hides a branch whose cleanup throws, shows the other branch, and reports the error", () =>
    {
        const show = signal(true);
        const el = mount(html`<div>${when(show, () =>
        {
            onDispose(() =>
            {
                throw new Error("cleanup");
            });
            return html`<p>on</p>`;
        }, () => html`<p>off</p>`)}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>on</p>");
        expect(() => show.set(false)).toThrow("cleanup");
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>off</p>");
        show.set(true);
        expect(() => show.set(false)).toThrow("cleanup");
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>off</p>");
    });

    it("reports both errors when the branch it shows throws and the branch it hides threw from its cleanup", () =>
    {
        const show = signal(true);
        mount(html`<div>${when(show, () =>
        {
            onDispose(() =>
            {
                throw new Error("cleanup");
            });
            return html`<p>on</p>`;
        }, () =>
        {
            throw new Error("off failed");
        })}</div>`);
        const caught = thrown(() => show.set(false));
        expect(caught).toBeInstanceOf(AggregateError);
        expect(messages(caught)).toEqual(["off failed", "cleanup"]);
    });

    it("takes the hidden branch out of the page when the branch it shows throws before it renders", () =>
    {
        const show = signal(true);
        const count = signal(0);
        const el = mount(html`<div>${when(show, () => html`<p>${count}</p>`, () =>
        {
            throw new Error("other branch");
        })}</div>`);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>0</p>");
        expect(() => show.set(false)).toThrow("other branch");
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("");
        show.set(true);
        count.set(1);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>1</p>");
    });

    it("builds a branch again on the next change of its condition after the branch threw as it showed", () =>
    {
        const user = signal<string | undefined>(undefined);
        let failing = true;
        const el = mount(html`<div>${when(user, () =>
        {
            if (failing)
            {
                throw new Error("profile");
            }
            return html`<p>${user}</p>`;
        })}</div>`);
        expect(() => user.set("ada")).toThrow("profile");
        failing = false;
        user.set("grace");
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>grace</p>");
    });

    it("stops the effects a branch started when it throws as it shows", () =>
    {
        const show = signal(false);
        const tick = signal(0);
        let runs = 0;
        mount(html`<div>${when(show, () =>
        {
            effect(() =>
            {
                tick.get();
                runs++;
            });
            throw new Error("on failed");
        })}</div>`);
        expect(() => show.set(true)).toThrow("on failed");
        const before = runs;
        tick.set(1);
        expect(runs).toBe(before);
    });

    it("hides a list whose row's cleanup throws, with every row disposed and taken out", () =>
    {
        const disposed: number[] = [];
        const show = signal(true);
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const el = mount(html`<div>${when(show, () => html`<ul>${loggedList(items, new Set([1]), disposed)}</ul>`, () => html`<p>none</p>`)}</div>`);
        expect(el.querySelectorAll("li")).toHaveLength(2);
        expect(() => show.set(false)).toThrow("cleanup 1");
        expect(disposed.toSorted()).toEqual([1, 2]);
        expect(withoutComments((el.querySelector("div") as Element).innerHTML)).toBe("<p>none</p>");
    });

    it("shows a branch, disposes it when hidden, and ignores changes that keep the same truthiness", () =>
    {
        const user = signal<string | null>(null);
        const thenFactory = vi.fn(() => html`<p>hi ${user}</p>`);
        const el = mount(html`<div>${when(user, thenFactory, () => html`<p>sign in</p>`)}</div>`);
        expect(el.textContent).toBe("sign in");
        user.set("ann");
        expect(el.textContent).toBe("hi ann");
        user.set("bob");
        expect(el.textContent).toBe("hi bob");
        expect(thenFactory).toHaveBeenCalledTimes(1);
        user.set(null);
        expect(el.textContent).toBe("sign in");
    });

    it("removes the content of bindings at a branch's edges when the branch changes", () =>
    {
        const user = signal<string | null>("ann");
        const greeting = signal("hi");
        const el = mount(html`<div>${when(user, () => html`${greeting} <b>${user}</b> ${greeting}`, () => html`${"sign"} in`)}</div>`);
        expect(el.textContent).toBe("hi ann hi");
        user.set(null);
        expect(el.textContent).toBe("sign in");
        greeting.set("hello");
        expect(el.textContent).toBe("sign in");
        user.set("bob");
        expect(el.textContent).toBe("hello bob hello");
    });

    it("removes a template's leading binding content when the view changes", () =>
    {
        const view = signal<unknown>(html`${"first"}<i>one</i>`);
        const el = mount(html`<div>${view}</div>`);
        expect(el.textContent).toBe("firstone");
        view.set(html`<i>two</i>`);
        expect(el.textContent).toBe("two");
    });
});

describe("svg", () =>
{
    const SVG = "http://www.w3.org/2000/svg";
    const HTML = "http://www.w3.org/1999/xhtml";

    afterEach(() =>
    {
        root?.dispose();
        root = undefined;
        host?.remove();
        host = undefined;
    });

    it("creates an svg template's elements in the SVG namespace, as a component's view and as a list's rows", () =>
    {
        const height = signal(4);
        const items = signal([1, 2]);
        const Shape = (): View => svg`<rect width="10" height=${height}></rect>`;
        const el = mount(html`<svg viewBox="0 0 10 10">${Shape()}${each(items, (item) => item, (item) => svg`<circle r=${item}></circle>`)}</svg>`);
        const rect = el.querySelector("rect");
        expect(rect).toBeInstanceOf(SVGRectElement);
        expect(rect?.getAttribute("height")).toBe("4");
        height.set(8);
        expect(rect?.getAttribute("height")).toBe("8");
        items.set([1, 2, 3]);
        expect([...el.querySelectorAll("circle")].map((circle) => [circle.namespaceURI, circle.getAttribute("r")])).toEqual([[SVG, "1"], [SVG, "2"], [SVG, "3"]]);
    });

    it("keeps the case of SVG attribute names, and binds events, text, and branches inside", () =>
    {
        const shown = signal(true);
        const label = signal("first");
        const clicked = vi.fn();
        const el = mount(html`<svg>${svg`<g transform="translate(1 1)"><svg viewBox=${"0 0 4 4"} preserveAspectRatio="none"><text @click=${clicked}>${label}</text>${when(shown, () => svg`<line x1="0" x2="4"></line>`)}</svg></g>`}</svg>`);
        const inner = el.querySelector("g > svg");
        expect(inner?.namespaceURI).toBe(SVG);
        expect(inner?.getAttribute("viewBox")).toBe("0 0 4 4");
        expect(inner?.getAttribute("preserveAspectRatio")).toBe("none");
        const text = el.querySelector("text");
        expect(text?.namespaceURI).toBe(SVG);
        expect(text?.textContent).toBe("first");
        label.set("second");
        expect(text?.textContent).toBe("second");
        text?.dispatchEvent(new Event("click"));
        expect(clicked).toHaveBeenCalledTimes(1);
        expect(el.querySelector("line")?.namespaceURI).toBe(SVG);
        shown.set(false);
        expect(el.querySelector("line")).toBeNull();
        shown.set(true);
        expect(el.querySelector("line")?.namespaceURI).toBe(SVG);
    });

    it("refuses an svg template whose HTML would leave the SVG content, naming html_in_svg_template", () =>
    {
        let failure: unknown;
        try
        {
            mount(html`<svg>${svg`<text>a</text><span>${"b"}</span>`}</svg>`);
        }
        catch (error)
        {
            failure = error;
        }
        expect(failure).toMatchObject({ diagnostic: { code: "html_in_svg_template" } });
    });

    it("leaves HTML in a foreignObject, and html templates, in the HTML namespace", () =>
    {
        const el = mount(html`<svg>${svg`<foreignObject width="10" height="10"><p>${"inside"}</p></foreignObject>`}</svg>${html`<p>outside</p>`}`);
        const [inside, outside] = [...el.querySelectorAll("p")];
        expect(inside?.namespaceURI).toBe(HTML);
        expect(inside?.textContent).toBe("inside");
        expect(outside?.namespaceURI).toBe(HTML);
    });

    it("prepares an svg template a build registered, whose strings it emptied, in the SVG namespace", () =>
    {
        const { markup, parts } = scan(["<circle r=\"", "\"></circle>"]);
        const tag = prepared(["", ""], markup, parts.map((part) => [part.kind, part.name, part.strings]));
        const el = mount(html`<svg>${svg(tag, 3)}</svg>`);
        const circle = el.querySelector("circle");
        expect(circle?.namespaceURI).toBe(SVG);
        expect(circle?.getAttribute("r")).toBe("3");
    });
});

/** A panel of one field, the same template whatever its label. */
function panel(label: string): View
{
    return html`<section><input value=${label}></section>`;
}

/** The diagnostic code of what `make` threw, or undefined when it threw nothing. */
function refusalOf(make: () => unknown): unknown
{
    try
    {
        make();
    }
    catch (error)
    {
        return (error as ZerolithError).diagnostic.code;
    }
    return undefined;
}

describe("match and keyed", () =>
{
    afterEach(() =>
    {
        root?.dispose();
        root = undefined;
        host?.remove();
        host = undefined;
    });

    it("match renders the case its value names, keeps it while the value names it, and disposes it when another takes its place", () =>
    {
        const status = signal<"draft" | "sent" | "failed">("draft");
        const ended: string[] = [];
        const el = mount(html`<div>${match(status, {
            draft: () =>
            {
                onDispose(() => ended.push("draft"));
                return html`<p>Draft</p>`;
            },
            sent: () => html`<p>Sent</p>`,
            failed: () => html`<p>Failed</p>`
        })}</div>`);
        const first = el.querySelector("p");
        expect(first?.textContent).toBe("Draft");
        status.set("draft");
        expect(el.querySelector("p")).toBe(first);
        status.set("sent");
        expect([el.querySelector("p")?.textContent, ended]).toEqual(["Sent", ["draft"]]);
    });

    it("match shows otherwise, or nothing, for a value no case names, and never a case Object.prototype holds", () =>
    {
        const value = signal<string>("draft");
        const el = mount(html`<div>${match(value, { draft: () => "draft" }, () => "other")}</div><span>${match(value, { draft: () => "draft" } as Record<string, () => string>)}</span>`);
        const [div, span] = [el.querySelector("div"), el.querySelector("span")];
        for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "missing"])
        {
            value.set(name);
            expect([div?.textContent, span?.textContent], name).toEqual(["other", ""]);
        }
        value.set("draft");
        expect([div?.textContent, span?.textContent]).toEqual(["draft", "draft"]);
    });

    it("match reads a number as its text, and takes a plain value", () =>
    {
        const step = signal(1);
        const el = mount(html`<p>${match(step, { 1: () => "one", 2: () => "two" })}</p><b>${match("b" as string, { a: () => "A", b: () => "B" })}</b>`);
        expect(el.textContent).toBe("oneB");
        step.set(2);
        expect(el.textContent).toBe("twoB");
    });

    it("keyed builds its view again when the key changes, and keeps it for the same key, NaN included", () =>
    {
        const id = signal<number>(1);
        const built: number[] = [];
        const ended: number[] = [];
        const el = mount(html`<div>${keyed(id, () =>
        {
            const shown = id.get();
            built.push(shown);
            onDispose(() => ended.push(shown));
            return html`<input value=${shown}>`;
        })}</div>`);
        const first = el.querySelector("input");
        id.set(1);
        expect(el.querySelector("input")).toBe(first);
        id.set(2);
        expect(el.querySelector("input")).not.toBe(first);
        expect([built, ended]).toEqual([[1, 2], [1]]);
        id.set(Number.NaN);
        const third = el.querySelector("input");
        id.set(Number.NaN);
        expect(el.querySelector("input")).toBe(third);
    });

    it("match keeps otherwise() as the value moves between values no case names, and shows it for a case left undefined", () =>
    {
        const value = signal<string>("x");
        let built = 0;
        const cases: Record<string, (() => View) | undefined> = { a: () => html`<p>A</p>`, b: undefined };
        const el = mount(html`<div>${match(value, cases, () =>
        {
            built++;
            return html`<p>Other</p>`;
        })}</div>`);
        const first = el.querySelector("p");
        value.set("y");
        value.set("b");
        expect([el.querySelector("p"), built]).toEqual([first, 1]);
        value.set("a");
        value.set("z");
        expect([el.querySelector("p")?.textContent, built]).toEqual(["Other", 2]);
    });

    it("builds the next branch anew when it comes from the same template as the one before, in match and when", () =>
    {
        const tab = signal<"a" | "b">("a");
        const open = signal(true);
        const el = mount(html`<div>${match(tab, { a: () => panel("A"), b: () => panel("B") })}</div><p>${when(open, () => panel("on"), () => panel("off"))}</p>`);
        const [matched, toggled] = [el.querySelector("div section"), el.querySelector("p section")];
        tab.set("b");
        open.set(false);
        expect([el.querySelector("div section") === matched, el.querySelector("p section") === toggled]).toEqual([false, false]);
        expect([(el.querySelector("div input") as HTMLInputElement).value, (el.querySelector("p input") as HTMLInputElement).value]).toEqual(["B", "off"]);
    });

    it("match and keyed refuse a function, which never changes, as when does", () =>
    {
        expect(refusalOf(() => match((() => "draft") as never, { draft: () => "x" }))).toBe("match_value_function");
        expect(refusalOf(() => keyed((() => 1) as never, () => "x"))).toBe("keyed_key_function");
    });
});
