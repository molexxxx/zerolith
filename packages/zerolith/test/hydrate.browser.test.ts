import { afterEach, describe, expect, it, vi } from "vitest";
import { type Diagnostic, type HydrateResult, type Renderable, type Signal, boundary, computed, context, each, effect, html, hydrate, keyed, match, onDiagnostic, onDispose, signal, svg, unsafeHtml, when } from "zerolith";
import { prepared, scan } from "zerolith/internal";
import { renderToString } from "zerolith/ssr";
import { withoutComments } from "./markup.js";

let host: HTMLElement | undefined;
let result: HydrateResult | undefined;

/** Server-renders `view` into a fresh host, then hydrates `clientView` (the same view by default) into it. */
function serverThenClient(view: Renderable | (() => Renderable), clientView: Renderable | (() => Renderable) = view): HTMLElement
{
    host = document.createElement("div");
    host.innerHTML = renderToString(view);
    document.body.append(host);
    result = hydrate(clientView, host);
    return host;
}

/** A keyed list of one row per id, each showing its id. */
function numbered(ids: number[]): Renderable
{
    return html`<ul>${each(signal(ids.map((id) => ({ id }))), (item) => item.id, (item) => html`<li>${item.get().id}</li>`)}</ul>`;
}

/** The markup of a `div` that holds one branch, with an element the view does not hold between the branch's closing marker and its part's. */
function extraAfterBranch(markup: string): string
{
    return markup.replace("<!--/zl:p--><!--/zl:p--></div>", "<!--/zl:p--><b>extra</b><!--/zl:p--></div>");
}

/** Hydrates `view` over the markup the server rendered for it, changed by `edit` first, as a page whose markup a script or a proxy altered. */
function editedThenClient(view: () => Renderable, edit: (markup: string) => string): HTMLElement
{
    host = document.createElement("div");
    const markup = renderToString(view);
    const edited = edit(markup);
    expect(edited).not.toBe(markup);
    host.innerHTML = edited;
    document.body.append(host);
    result = hydrate(view, host);
    return host;
}

afterEach(() =>
{
    vi.restoreAllMocks();
    result?.dispose();
    result = undefined;
    host?.remove();
    host = undefined;
});

describe("a template whose strings a build emptied", () =>
{
    it("server-renders and hydrates from its markup alone", () =>
    {
        const { markup, parts } = scan(["<p class=\"", "\">", "</p>"]);
        const tag = prepared(["", "", ""], markup, parts.map((part) => [part.kind, part.name, part.strings]));
        const text = signal("first");
        const el = serverThenClient(() => html(tag, "note", text));
        const paragraph = el.querySelector("p");
        expect(paragraph?.className).toBe("note");
        expect(paragraph?.textContent).toBe("first");
        text.set("second");
        expect(el.querySelector("p")).toBe(paragraph);
        expect(paragraph?.textContent).toBe("second");
    });
});

describe("hydrate", () =>
{
    it("takes a selector for the container and reports one that matches nothing", () =>
    {
        host = document.createElement("div");
        host.id = "hydrate-host";
        host.innerHTML = renderToString(html`<p>${"same"}</p>`);
        document.body.append(host);
        result = hydrate(html`<p>${"same"}</p>`, "#hydrate-host");
        expect(result.container).toBe(host);
        expect(result.mismatches).toEqual([]);
        expect(() => hydrate(html`<p>${"same"}</p>`, "#nowhere")).toThrow(/mount_target_missing/);
    });

    it("reuses the server-rendered nodes and binds signals, listeners, and properties", () =>
    {
        const count = signal(1);
        const title = signal("t");
        const clicks: number[] = [];
        const view = () => html`<section title=${title}><p>Count: ${count}</p><button @click=${() => clicks.push(1)} .tabIndex=${3}>+</button></section>`;

        const el = serverThenClient(view());
        const section = el.querySelector("section") as HTMLElement;
        const text = el.querySelector("p")?.lastChild?.previousSibling;
        expect(result?.mismatches).toEqual([]);

        count.set(2);
        title.set("u");
        expect(el.querySelector("section")).toBe(section);
        expect(el.querySelector("p")?.textContent).toBe("Count: 2");
        expect(el.querySelector("p")?.lastChild?.previousSibling).toBe(text);
        expect(section.getAttribute("title")).toBe("u");
        expect(el.querySelector("button")?.tabIndex).toBe(3);
        el.querySelector("button")?.click();
        expect(clicks).toEqual([1]);
    });

    it("replaces the server's content with the fallback when the content throws as the client adopts it", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        let client = false;
        const Panel = (): Renderable =>
        {
            if (client)
            {
                throw new Error("client");
            }
            return html`<i>server</i><b>more</b>`;
        };
        const view = (): Renderable => html`<div>${boundary(() => Panel(), (error) => html`<p>${(error as Error).message}</p>`)}</div>`;
        host = document.createElement("div");
        host.innerHTML = renderToString(view);
        document.body.append(host);
        client = true;
        result = hydrate(view, host);
        expect(withoutComments(host.querySelector("div")?.innerHTML ?? "")).toBe("<p>client</p>");
    });

    it("adopts a boundary's content, and replaces every adopted node with the fallback when the content throws later", () =>
    {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const count = signal(1);
        const shown = computed(() =>
        {
            if (count.get() > 1)
            {
                throw new Error("later");
            }
            return count.get();
        });
        const view = (): Renderable => html`<div>${boundary(() => html`<i>${shown}</i><b>kept</b>`, (error) => html`<p>${(error as Error).message}</p>`)}</div>`;
        const el = serverThenClient(view);
        expect(result?.mismatches).toEqual([]);
        expect(el.querySelector("i")?.textContent).toBe("1");
        count.set(2);
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<p>later</p>");
    });

    it("gives adopted rows and branches the value provided around the view", () =>
    {
        const user = context("guest");
        const page = (): Renderable => html`<ul>${each([1], (row) => row, () => html`<li>${user.read()}</li>`)}</ul>${when(true, () => html`<p>${user.read()}</p>`)}`;
        const el = serverThenClient(() => user.provide("ada", page));
        expect(result?.mismatches).toEqual([]);
        expect([el.querySelector("li")?.textContent, el.querySelector("p")?.textContent]).toEqual(["ada", "ada"]);
    });

    it("adopts keyed rows and conditional branches and keeps updating them", () =>
    {
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const show = signal(true);
        const view = () => html`
            <ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>
            ${when(show, () => html`<p>shown</p>`, () => html`<p>hidden</p>`)}`;

        const el = serverThenClient(view());
        expect(result?.mismatches).toEqual([]);
        const [first, second] = Array.from(el.querySelectorAll("li"));
        expect(el.querySelector("p")?.textContent).toBe("shown");

        items.set([{ id: 2, name: "B" }, { id: 1, name: "a" }, { id: 3, name: "c" }]);
        const after = Array.from(el.querySelectorAll("li"));
        expect(after.map((li) => li.textContent)).toEqual(["B", "a", "c"]);
        expect(after[0]).toBe(second);
        expect(after[1]).toBe(first);

        show.set(false);
        expect(el.querySelector("p")?.textContent).toBe("hidden");
    });

    it("stops the effects of the rows a list had adopted when a later row's view throws, and leaves the server's rows", () =>
    {
        const tick = signal(0);
        let runs = 0;
        host = document.createElement("div");
        host.innerHTML = renderToString(html`<ul>${each([1, 2, 3], (item) => item, (item) => html`<li>${item}</li>`)}</ul>`);
        document.body.append(host);
        expect(() => hydrate(html`<ul>${each([1, 2, 3], (item) => item, (item) =>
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
        })}</ul>`, host as HTMLElement)).toThrow("bad row");
        expect(runs).toBe(2);
        tick.set(1);
        expect(runs).toBe(2);
        expect([...host.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["1", "2", "3"]);
    });

    it("keeps the server's markers around an adopted only child, adds none to rows the client creates, and updates both", () =>
    {
        const items = signal([{ id: 1, name: "a" }]);
        const view = () => html`<ul>${each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`)}</ul>`;

        const el = serverThenClient(view());
        expect(result?.mismatches).toEqual([]);
        const adopted = el.querySelector("li") as HTMLLIElement;
        const served = adopted.childNodes.length;
        expect(served).toBeGreaterThan(1);

        items.set([{ id: 1, name: "A" }, { id: 2, name: "b" }]);
        const created = el.querySelectorAll("li")[1] as HTMLLIElement;
        expect(adopted.textContent).toBe("A");
        expect(adopted.childNodes.length).toBe(served);
        expect(created.textContent).toBe("b");
        expect(created.childNodes.length).toBe(1);

        items.set([{ id: 1, name: "A" }, { id: 2, name: "B" }]);
        expect(created.textContent).toBe("B");
        expect(withoutComments(el.innerHTML)).toBe("<ul><li>A</li><li>B</li></ul>");
    });

    it("removes an adopted branch's edge bindings with the branch", () =>
    {
        const show = signal(true);
        const greeting = signal<unknown>("hi");
        const items = signal([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const view = () => html`
            <div id="branch">${when(show, () => html`${greeting}<b>!</b>${greeting}`, () => html`<i>off</i>`)}</div>
            <div id="rows">${each(items, (item) => item.id, (item) => html`${computed(() => item.get().name)}<hr>`)}</div>`;

        const el = serverThenClient(view());
        expect(result?.mismatches).toEqual([]);
        const branch = el.querySelector("#branch") as HTMLElement;
        const rows = el.querySelector("#rows") as HTMLElement;
        expect(branch.textContent).toBe("hi!hi");
        expect(rows.textContent).toBe("ab");

        greeting.set(html`<em>yo</em>`);
        expect(branch.textContent).toBe("yo!yo");
        show.set(false);
        expect(branch.textContent).toBe("off");

        items.set([{ id: 3, name: "c" }, { id: 2, name: "b" }]);
        expect(rows.textContent).toBe("cb");
        items.set([{ id: 2, name: "b" }]);
        expect(rows.textContent).toBe("b");
        expect(rows.querySelectorAll("hr")).toHaveLength(1);
    });

    it("adopts a template once and updates it as a client template after", () =>
    {
        const x = signal("a");
        const view = () => html`<div>${computed(() => html`<b>${x.get()}</b>`)}</div>`;
        const el = serverThenClient(view());
        const bold = el.querySelector("b");
        const seen: Diagnostic[] = [];
        const off = onDiagnostic((d) => seen.push(d));
        x.set("b");
        x.set("c");
        off();
        expect(el.querySelector("b")).toBe(bold);
        expect(bold?.textContent).toBe("c");
        expect(seen).toEqual([]);
        expect(result?.mismatches).toEqual([]);
    });

    it("hydrates an empty string without a mismatch and keeps updating it", () =>
    {
        const message = signal("");
        const el = serverThenClient(html`<p>${""}</p><span>${message}</span>`);
        expect(result?.mismatches).toEqual([]);
        message.set("saved");
        expect(el.querySelector("span")?.textContent).toBe("saved");
    });

    it("repairs a differing text node and records the mismatch", () =>
    {
        const seen: Diagnostic[] = [];
        const off = onDiagnostic((d) => seen.push(d));
        const el = serverThenClient(html`<p>${"server"}</p>`, html`<p>${"client"}</p>`);
        off();
        expect(el.querySelector("p")?.textContent).toBe("client");
        expect(result?.mismatches).toEqual([{ kind: "text", expected: "client", found: "server" }]);
        expect(seen.map((d) => d.code)).toEqual(["hydration_mismatch"]);
    });

    it("renders every row when the server markup holds none of them, and keeps updating them", () =>
    {
        type Item = { id: number; name: string };
        const view = (items: Signal<Item[]>) => html`<ul>${when(computed(() => items.get().length === 0), () => "Loading", () => each(items, (item) => item.id, (item) => html`<li>${computed(() => item.get().name)}</li>`))}</ul>`;
        const items = signal<Item[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
        const el = serverThenClient(view(signal<Item[]>([])), view(items));
        const names = (): (string | null)[] => Array.from(el.querySelectorAll("li"), (li) => li.textContent);
        expect(names()).toEqual(["a", "b"]);
        expect(el.querySelector("ul")?.textContent).toBe("ab");

        items.set([...items.get(), { id: 3, name: "c" }]);
        expect(names()).toEqual(["a", "b", "c"]);
    });

    it("removes the rows the server rendered past the client's list, reporting them as extra", () =>
    {
        const el = serverThenClient(numbered([1, 2, 3]), numbered([1, 2]));
        expect(Array.from(el.querySelectorAll("li"), (li) => li.textContent)).toEqual(["1", "2"]);
        expect(result?.mismatches).toEqual([{ kind: "extra", expected: "", found: "#comment" }]);
    });

    it("creates the rows the server left out of a list, reporting each as missing", () =>
    {
        const el = serverThenClient(numbered([1]), numbered([1, 2]));
        expect(Array.from(el.querySelectorAll("li"), (li) => li.textContent)).toEqual(["1", "2"]);
        expect(result?.mismatches).toEqual([{ kind: "missing", expected: "row", found: "" }]);
    });

    it("replaces server content that holds no branch with the client's branch, reporting the branch as missing", () =>
    {
        const el = serverThenClient(html`<p>${"text"}</p>`, html`<p>${when(signal(true), () => "yes")}</p>`);
        expect(el.querySelector("p")?.textContent).toBe("yes");
        expect(result?.mismatches).toEqual([{ kind: "missing", expected: "branch", found: "#text" }]);
    });

    it("removes nodes after an adopted branch that the view does not hold, reporting them as extra", () =>
    {
        const el = editedThenClient(() => html`<div>${when(signal(true), () => html`<i>a</i>`)}</div>`, extraAfterBranch);
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<i>a</i>");
        expect(result?.mismatches).toEqual([{ kind: "extra", expected: "", found: "B" }]);
    });

    it("removes nodes after a boundary's adopted content that the view does not hold, reporting them as extra", () =>
    {
        const el = editedThenClient(() => html`<div>${boundary(() => html`<i>a</i>`, () => "fallback")}</div>`, extraAfterBranch);
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<i>a</i>");
        expect(result?.mismatches).toEqual([{ kind: "extra", expected: "", found: "B" }]);
    });

    it("keeps what follows a branch whose closing marker the markup lost", () =>
    {
        const el = editedThenClient(
            () => html`<div>${when(signal(true), () => html`<i>a</i>`)}<p>after</p></div>`,
            (markup) => markup.replace("<i>a</i><!--/zl:p--><!--/zl:p--><p>", "<i>a</i><!--/zl:p--><p>")
        );
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<i>a</i><p>after</p>");
        expect(result?.mismatches.length).toBeGreaterThan(0);
    });

    it("keeps what follows a list whose last row's closing marker the markup lost", () =>
    {
        const el = editedThenClient(
            () => html`<div>${each(signal([{ id: 1 }, { id: 2 }]), (item) => item.id, (item) => html`<i>${item.get().id}</i>`)}<p>after</p></div>`,
            (markup) => markup.replace("</i><!--/zl:p--><!--/zl:p--><p>", "</i><!--/zl:p--><p>")
        );
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<i>1</i><i>2</i><p>after</p>");
        expect(result?.mismatches.length).toBeGreaterThan(0);
    });

    it("renders every item of an array hydrated over server text", () =>
    {
        const el = serverThenClient(html`<p>${"server"}</p>`, html`<p>${["x", "y"]}</p>`);
        expect(el.querySelector("p")?.textContent).toBe("xy");
    });

    it("repairs a node bound as content with a structure mismatch, and reports missing and extra nodes by kind", () =>
    {
        const strong = document.createElement("strong");
        strong.textContent = "node";
        const el = serverThenClient(html`<p>${"server"}</p>`, html`<p>${strong}</p>`);
        expect(el.querySelector("strong")).toBe(strong);
        expect(el.querySelector("p")?.textContent).toBe("node");
        expect(result?.mismatches.map((m) => m.kind)).toEqual(["structure"]);
        result?.dispose();
        const items = serverThenClient(html`<p>${["a"]}</p>`, html`<p>${["a", "b"]}</p>`);
        expect(items.querySelector("p")?.textContent).toBe("ab");
        expect(result?.mismatches.map((m) => m.kind)).toEqual(["missing"]);
        result?.dispose();
        serverThenClient(html`<p>${["a", "b"]}</p>`, html`<p>${["a"]}</p>`);
        expect(result?.mismatches.map((m) => m.kind)).toEqual(["extra"]);
    });

    it("adopts raw markup the server wrote and keeps it", () =>
    {
        const el = serverThenClient(html`<div>${unsafeHtml("<i>raw</i>")}</div>`);
        expect(el.querySelector("i")?.textContent).toBe("raw");
        expect(result?.mismatches).toEqual([]);
    });

    it("repairs a structural difference by rendering that part on the client", () =>
    {
        const el = serverThenClient(html`<div>${html`<i>old</i>`}</div>`, html`<div>${html`<b>new</b>`}</div>`);
        expect(withoutComments(el.querySelector("div")?.innerHTML ?? "")).toBe("<b>new</b>");
        expect(result?.mismatches.map((m) => m.kind)).toEqual(["structure"]);
    });

    it("falls back to rendering when the container has no server markup", () =>
    {
        host = document.createElement("div");
        host.innerHTML = "<p>static</p>";
        document.body.append(host);
        result = hydrate(html`<span>fresh</span>`, host);
        expect(host.querySelector("span")?.textContent).toBe("fresh");
        expect(result.mismatches.map((m) => m.kind)).toEqual(["root"]);
    });

    it("leaves the container as it was, and reports both errors, when rendering in place of missing server markup fails and its cleanup throws too", () =>
    {
        host = document.createElement("div");
        host.innerHTML = "<p>static</p>";
        document.body.append(host);
        let caught: unknown;
        try
        {
            hydrate(() =>
            {
                onDispose(() =>
                {
                    throw new Error("cleanup");
                });
                throw new Error("view failed");
            }, host);
        }
        catch (error)
        {
            caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors.map((error) => (error as Error).message)).toEqual(["view failed", "cleanup"]);
        expect(host.innerHTML).toBe("<p>static</p>");
    });

    it("takes every adopted row out of the page when the root goes and a row's cleanup throws", () =>
    {
        const disposed: number[] = [];
        let client = false;
        const view = (): Renderable => html`<ul>${each(signal([1, 2, 3]), (item) => item, (item) =>
        {
            const id = item.get();
            onDispose(() =>
            {
                if (client)
                {
                    disposed.push(id);
                }
                if (client && id === 2)
                {
                    throw new Error("cleanup 2");
                }
            });
            return html`<li>${id}</li>`;
        })}</ul>`;
        host = document.createElement("div");
        host.innerHTML = renderToString(view);
        document.body.append(host);
        client = true;
        result = hydrate(view, host);
        const el = host;
        expect(el.querySelectorAll("li")).toHaveLength(3);
        expect(() => result?.dispose()).toThrow("cleanup 2");
        result = undefined;
        expect(disposed.toSorted()).toEqual([1, 2, 3]);
        expect(withoutComments(el.innerHTML)).toBe("");
    });

    it("shows the new value of an adopted signal another signal holds when the old value's cleanup throws, and keeps following it", () =>
    {
        let client = false;
        const on = signal(true);
        const view = (): Renderable =>
        {
            const list = each(signal([1, 2]), (item) => item, (item) =>
            {
                const id = item.get();
                onDispose(() =>
                {
                    if (client && id === 1)
                    {
                        throw new Error("cleanup 1");
                    }
                });
                return html`<li>${id}</li>`;
            });
            return html`<div>${signal<unknown>(computed(() => (on.get() ? html`<ul>${list}</ul>` : html`<p>none</p>`)))}</div>`;
        };
        host = document.createElement("div");
        host.innerHTML = renderToString(view);
        document.body.append(host);
        client = true;
        result = hydrate(view, host);
        const shown = (): string => withoutComments((host as HTMLElement).querySelector("div")?.innerHTML ?? "");
        expect(shown()).toBe("<ul><li>1</li><li>2</li></ul>");
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(shown()).toBe("<p>none</p>");
        on.set(true);
        expect(shown()).toBe("<ul><li>1</li><li>2</li></ul>");
        expect(() => on.set(false)).toThrow("cleanup 1");
        expect(shown()).toBe("<p>none</p>");
    });

    it("leaves the server's nodes of a row whose binding throws as it hydrates", () =>
    {
        let client = false;
        const view = (): Renderable => html`<ul>${each(signal([1, 2, 3]), (item) => item, (item) => html`<li>${computed(() =>
        {
            if (client && item.get() === 2)
            {
                throw new Error("bad row");
            }
            return item.get();
        })}</li>`)}</ul>`;
        host = document.createElement("div");
        host.innerHTML = renderToString(view);
        document.body.append(host);
        client = true;
        const el = host;
        expect(() => hydrate(view, el)).toThrow("bad row");
        expect(withoutComments(el.innerHTML)).toBe("<ul><li>1</li><li>2</li><li>3</li></ul>");
    });

    it("disposes everything it bound", () =>
    {
        const count = signal(0);
        const runs = vi.fn();
        const el = serverThenClient(html`<p>${computed(() =>
        {
            runs();
            return count.get();
        })}</p>`);
        const calls = runs.mock.calls.length;
        result?.dispose();
        result = undefined;
        count.set(1);
        expect(runs).toHaveBeenCalledTimes(calls);
        expect(el.querySelector("p")).toBeNull();
    });
});

describe("svg templates", () =>
{
    it("adopt the SVG elements the server rendered, and create new rows in the SVG namespace", () =>
    {
        const items = signal([1, 2]);
        const el = serverThenClient(() => html`<svg>${each(items, (item) => item, (item) => svg`<circle r=${item}></circle>`)}</svg>`);
        const adopted = [...el.querySelectorAll("circle")];
        expect(result?.mismatches).toEqual([]);
        expect(adopted.map((circle) => circle.namespaceURI)).toEqual(["http://www.w3.org/2000/svg", "http://www.w3.org/2000/svg"]);
        items.set([1, 2, 3]);
        const circles = [...el.querySelectorAll("circle")];
        expect(circles.slice(0, 2)).toEqual(adopted);
        expect(circles[2]?.namespaceURI).toBe("http://www.w3.org/2000/svg");
        expect(circles[2]?.getAttribute("r")).toBe("3");
    });
});

describe("match and keyed", () =>
{
    it("adopt the case and the view the server rendered, then switch in the browser", () =>
    {
        const status = signal<"draft" | "sent">("draft");
        const id = signal(1);
        const el = serverThenClient(() => html`<div>${match(status, { draft: () => html`<p>Draft</p>`, sent: () => html`<p>Sent</p>` })}</div><section>${keyed(id, () => html`<b>Record</b>`)}</section>`);
        const adopted = [el.querySelector("p"), el.querySelector("b")];
        expect(result?.mismatches).toEqual([]);
        expect(adopted.map((node) => node?.textContent)).toEqual(["Draft", "Record"]);
        status.set("sent");
        id.set(2);
        expect(el.querySelector("p")?.textContent).toBe("Sent");
        expect(el.querySelector("b")).not.toBe(adopted[1]);
    });
});
