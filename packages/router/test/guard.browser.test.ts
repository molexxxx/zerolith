import { afterEach, describe, expect, it, vi } from "vitest";
import { type Diagnostic, type Renderable, type Root, html, onDiagnostic, render, scope } from "zerolith";
import { type RouteTable, type Router, createRouter, defineRoutes, route } from "@zerolith/router";

let root: Root | undefined;
let host: HTMLElement | undefined;
let router: Router<RouteTable> | undefined;

/** Waits until `condition` holds, polling, for up to a second. */
async function until(condition: () => boolean): Promise<void>
{
    for (let i = 0; i < 100 && !condition(); i++)
    {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(condition()).toBe(true);
}

function mount(view: Renderable | (() => Renderable)): HTMLElement
{
    host = document.createElement("div");
    document.body.append(host);
    root = render(view, host);
    return host;
}

function pages()
{
    return defineRoutes({
        home: route({ path: "/", view: () => html`<h1>Home</h1>` }),
        edit: route({ path: "/edit", view: () => html`<h1>Edit</h1><a id="away" href="/other">Other</a>` }),
        other: route({ path: "/other", view: () => html`<h1>Other</h1>` }),
        note: route({ path: "/notes/:id", view: ({ params }) => html`<h1>Note ${params.id}</h1>` })
    });
}

/** A `beforeunload` event as the browser sends one, cancelable, and whether a listener held it. */
function unload(): boolean
{
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
}

afterEach(() =>
{
    router?.dispose();
    router = undefined;
    root?.dispose();
    root = undefined;
    host?.remove();
    host = undefined;
    history.replaceState(null, "", "/");
});

describe("router.guard", () =>
{
    it("holds a navigation its check refuses, from navigate() and from a link, and lets it go once the check agrees", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        const el = mount(() => current.outlet());
        await current.ready;
        let saved = false;
        current.guard(() => saved);
        await current.navigate("/other");
        expect([location.pathname, current.current.get()?.name, el.querySelector("h1")?.textContent]).toEqual(["/edit", "edit", "Edit"]);
        (el.querySelector("#away") as HTMLAnchorElement).click();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect([location.pathname, current.pending.get()]).toEqual(["/edit", false]);
        saved = true;
        await current.navigate("/other");
        expect([location.pathname, current.current.get()?.name]).toEqual(["/other", "other"]);
    });

    it("asks with the target, waits for a promise, and is not asked for a navigation that keeps the page", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        const asked: string[] = [];
        current.guard(async (to) =>
        {
            asked.push(to?.pathname ?? "unload");
            await new Promise((resolve) => setTimeout(resolve, 10));
            return false;
        });
        await current.navigate("/edit?draft=1", { shallow: true });
        await current.navigate("/edit?draft=1#part");
        expect(asked).toEqual([]);
        await current.navigate("/notes/7");
        expect(asked).toEqual(["/notes/7"]);
        expect([location.pathname, location.search, current.current.get()?.name]).toEqual(["/edit", "?draft=1", "edit"]);
    });

    it("returns the browser to the entry back or forward left when its check refuses", async () =>
    {
        history.replaceState(null, "", "/");
        const current = createRouter(pages(), { window });
        router = current;
        const el = mount(() => current.outlet());
        await current.ready;
        await current.navigate("/edit");
        const stop = current.guard(() => false);
        history.back();
        await until(() => location.pathname === "/edit");
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect([location.pathname, current.current.get()?.name, el.querySelector("h1")?.textContent]).toEqual(["/edit", "edit", "Edit"]);
        stop();
        history.back();
        await until(() => current.current.get()?.name === "home");
        expect(location.pathname).toBe("/");
    });

    it("stops asking once the owner it was made in is disposed, or once the function it returns is called", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        const page = scope(() => current.guard(() => false));
        await current.navigate("/other");
        expect(location.pathname).toBe("/edit");
        page.dispose();
        await current.navigate("/other");
        expect(location.pathname).toBe("/other");
        const stop = current.guard(() => false);
        stop();
        stop();
        await current.navigate("/edit");
        expect(location.pathname).toBe("/edit");
    });

    it("holds closing the tab through the browser's prompt while a check does not answer true, and listens only while a guard is kept", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        await current.ready;
        const listen = vi.spyOn(window, "addEventListener");
        const forget = vi.spyOn(window, "removeEventListener");
        expect(unload()).toBe(false);
        let dirty = true;
        const asked: (URL | undefined)[] = [];
        const stop = current.guard((to) =>
        {
            asked.push(to);
            return !dirty;
        });
        const pending = current.guard(() => Promise.resolve(true));
        expect(unload()).toBe(true);
        expect(asked).toEqual([undefined]);
        dirty = false;
        const warned: string[] = [];
        const off = onDiagnostic((d) => warned.push(d.code));
        expect(unload(), "a promise cannot be waited for as the tab closes").toBe(true);
        off();
        expect(warned).toEqual(["guard_promise_on_unload"]);
        pending();
        expect(unload()).toBe(false);
        stop();
        expect(unload()).toBe(false);
        expect(listen.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(1);
        expect(forget.mock.calls.filter(([type]) => type === "beforeunload")).toHaveLength(1);
        listen.mockRestore();
        forget.mockRestore();
    });

    it("holds a navigation whose check throws, and gives the error to onError", async () =>
    {
        history.replaceState(null, "", "/edit");
        const errors: unknown[] = [];
        const current = createRouter(pages(), { window, onError: (error) => errors.push(error) });
        router = current;
        await current.ready;
        const failure = new Error("guard failed");
        current.guard(() =>
        {
            throw failure;
        });
        await current.navigate("/other");
        expect([location.pathname, errors]).toEqual(["/edit", [failure]]);
    });
});

describe("createRouter with hash: true", () =>
{
    it("routes by the path after the #, and writes it with href, links, and navigate", async () =>
    {
        history.replaceState(null, "", "/#/notes/1");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        const el = mount(() => html`<nav><a id="two" href=${current.href("note", { id: "2" })}>Two</a><a id="part" href="#part">Part</a></nav>${current.outlet()}`);
        await current.ready;
        expect([current.current.get()?.name, el.querySelector("h1")?.textContent, current.url.get().pathname]).toEqual(["note", "Note 1", "/notes/1"]);
        expect(current.href("note", { id: "2" })).toBe("#/notes/2");
        (el.querySelector("#two") as HTMLAnchorElement).click();
        await until(() => el.querySelector("h1")?.textContent === "Note 2");
        expect([location.pathname, location.hash]).toEqual(["/", "#/notes/2"]);
        await current.navigate("/other?tab=a");
        expect([location.pathname, location.hash, current.url.get().searchParams.get("tab")]).toEqual(["/", "#/other?tab=a", "a"]);
        await current.navigate("#/notes/3");
        expect(location.hash).toBe("#/notes/3");
        expect(current.matches("/notes").get()).toBe(true);
    });

    it("follows back and forward between hash entries, and starts at the home route with no hash", async () =>
    {
        history.replaceState(null, "", "/");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        expect(current.current.get()?.name).toBe("home");
        await current.navigate("/edit");
        await current.navigate("/other");
        history.back();
        await until(() => current.current.get()?.name === "edit");
        expect(location.hash).toBe("#/edit");
        history.forward();
        await until(() => current.current.get()?.name === "other");
    });
});

/** The window of a page whose origin is opaque, as one opened from a file: its address and history are stand-ins the router writes, and the rest is this window. */
function opaqueWindow(href: string): { win: Window; pushed: string[]; assigned: string[] }
{
    const pushed: string[] = [];
    const assigned: string[] = [];
    let state: unknown = null;
    const address = { href, assign: (to: string) => assigned.push(to), replace: (to: string) => assigned.push(to) };
    const entries = {
        get state(): unknown
        {
            return state;
        },
        scrollRestoration: "auto",
        pushState(next: unknown, _title: string, to?: string | URL | null): void
        {
            state = next;
            address.href = String(to);
            pushed.push(address.href);
        },
        replaceState(next: unknown, _title: string, to?: string | URL | null): void
        {
            state = next;
            if (to !== undefined && to !== null)
            {
                address.href = String(to);
            }
        },
        go(): void
        {
            return undefined;
        }
    };
    const win = new Proxy(window, {
        get(target, key)
        {
            if (key === "location")
            {
                return address;
            }
            if (key === "history")
            {
                return entries;
            }
            const value: unknown = Reflect.get(target, key);
            return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        }
    });
    return { win, pushed, assigned };
}

describe("guards and the hash mode at the edges", () =>
{
    it("leaves an in-page hash to the page in hash mode, without routing or asking a guard", async () =>
    {
        history.replaceState(null, "", "/#/notes/1");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        const el = mount(() => html`<a id="jump" href="#part">Part</a>${current.outlet()}<p id="part">Part</p>`);
        await current.ready;
        let asked = 0;
        current.guard(() =>
        {
            asked++;
            return false;
        });
        (el.querySelector("#jump") as HTMLAnchorElement).click();
        await until(() => location.hash === "#/notes/1#part");
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect([current.current.get()?.name, el.querySelector("h1")?.textContent, current.url.get().hash, asked]).toEqual(["note", "Note 1", "#part", 0]);
        history.back();
        await until(() => location.hash === "#/notes/1");
        expect([current.current.get()?.name, asked]).toEqual(["note", 0]);
    });

    it("matches a path href() gave in hash mode", async () =>
    {
        history.replaceState(null, "", "/#/notes/1");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        await current.ready;
        expect(current.matches(current.href("note", { id: "1" }), { exact: true }).get()).toBe(true);
        expect(current.matches(current.href("other")).get()).toBe(false);
    });

    it("routes a page whose origin is opaque, as one opened from a file, and hands another document to the browser", async () =>
    {
        const { win, pushed, assigned } = opaqueWindow("file:///C:/app/index.html#/notes/1");
        const current = createRouter(pages(), { window: win, hash: true });
        router = current;
        await current.ready;
        expect(current.current.get()?.name).toBe("note");
        await current.navigate("/notes/2");
        expect(pushed.at(-1)).toBe("file:///C:/app/index.html#/notes/2");
        expect(current.url.get().pathname).toBe("/notes/2");
        await current.navigate("file:///C:/app/help.html");
        expect(assigned).toEqual(["file:///C:/app/help.html"]);
    });

    it("lets a navigation already under way finish when the guard holds a later one", async () =>
    {
        history.replaceState(null, "", "/edit");
        let release: (() => void) | undefined;
        const current = createRouter(defineRoutes({
            edit: route({ path: "/edit", view: () => html`<h1>Edit</h1>` }),
            slow: route({ path: "/slow", load: () => new Promise<string>((resolve) =>
            {
                release = () => resolve("loaded");
            }), view: ({ data }) => html`<h1>Slow ${data}</h1>` }),
            other: route({ path: "/other", view: () => html`<h1>Other</h1>` })
        }), { window });
        router = current;
        const el = mount(() => current.outlet());
        await current.ready;
        current.guard((to) => to?.pathname !== "/other");
        const slow = current.navigate("/slow");
        await until(() => release !== undefined);
        await current.navigate("/other");
        release?.();
        await slow;
        expect([location.pathname, el.querySelector("h1")?.textContent]).toEqual(["/slow", "Slow loaded"]);
    });

    it("returns to the entry of the page shown after two quick moves back, and keeps an entry the browser added", async () =>
    {
        history.replaceState(null, "", "/#/");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        await current.navigate("/other");
        await current.navigate("/edit");
        location.hash = "#/notes/9";
        await until(() => current.current.get()?.name === "note");
        const stop = current.guard(async () =>
        {
            await new Promise((resolve) => setTimeout(resolve, 60));
            return false;
        });
        history.back();
        await until(() => location.hash === "#/edit");
        history.back();
        await until(() => location.hash === "#/other");
        await until(() => location.hash === "#/notes/9");
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect([location.hash, current.current.get()?.name]).toEqual(["#/notes/9", "note"]);
        stop();
        history.back();
        await until(() => current.current.get()?.name === "edit");
        expect(location.hash).toBe("#/edit");
    });

    it("lets a promise a check returns as the tab closes settle unobserved, even when it rejects", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        await current.ready;
        current.guard(() => Promise.reject(new Error("dialog closed")));
        expect(unload()).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 10));
    });

    it("reports a check that throws to observe as a navigation's start and error", async () =>
    {
        history.replaceState(null, "", "/edit");
        const events: string[] = [];
        const current = createRouter(pages(), { window, onError: () => undefined, observe: (event) => events.push(`${event.type} ${event.url.pathname}`) });
        router = current;
        await current.ready;
        events.length = 0;
        current.guard(() =>
        {
            throw new Error("guard failed");
        });
        await current.navigate("/other");
        expect(events).toEqual(["start /other", "error /other"]);
    });

    it("asks nothing and listens for nothing once disposed", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        await current.ready;
        current.dispose();
        const stop = current.guard(() => false);
        expect(unload()).toBe(false);
        stop();
    });
});

describe("guards and the hash mode, second look", () =>
{
    it("drops a guard's late answer once back or forward has moved again", async () =>
    {
        history.replaceState(null, "", "/");
        const current = createRouter(pages(), { window });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        await current.navigate("/edit");
        current.guard(async () =>
        {
            await new Promise((resolve) => setTimeout(resolve, 80));
            return true;
        });
        history.back();
        await until(() => location.pathname === "/");
        history.forward();
        await until(() => location.pathname === "/edit");
        await new Promise((resolve) => setTimeout(resolve, 160));
        expect([location.pathname, current.current.get()?.name]).toEqual(["/edit", "edit"]);
    });

    it("aborts the loader of a navigation under way when a guard throws for a later one", async () =>
    {
        history.replaceState(null, "", "/edit");
        let signal: AbortSignal | undefined;
        const current = createRouter(defineRoutes({
            edit: route({ path: "/edit", view: () => html`<h1>Edit</h1>` }),
            slow: route({ path: "/slow", load: ({ abort }) =>
            {
                signal = abort;
                return new Promise<string>(() => undefined);
            }, view: () => html`<h1>Slow</h1>` }),
            other: route({ path: "/other", view: () => html`<h1>Other</h1>` })
        }), { window, onError: () => undefined });
        router = current;
        await current.ready;
        current.guard((to) =>
        {
            if (to?.pathname === "/other")
            {
                throw new Error("guard failed");
            }
            return true;
        });
        void current.navigate("/slow");
        await until(() => signal !== undefined);
        await current.navigate("/other");
        expect([signal?.aborted, current.pending.get(), location.pathname]).toEqual([true, false, "/edit"]);
    });

    it("keeps a hash path that starts with two slashes, or a backslash, a path on the page's own origin", async () =>
    {
        history.replaceState(null, "", "/#//evil.example/x");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        await current.ready;
        expect([current.url.get().origin, current.url.get().pathname]).toEqual([location.origin, "//evil.example/x"]);
        await current.navigate("//evil.example/y");
        expect([current.url.get().origin, current.url.get().pathname, location.origin + location.pathname]).toEqual([location.origin, "//evil.example/y", `${location.origin}/`]);
    });

    it("saves no scroll position while a guard answers", async () =>
    {
        history.replaceState(null, "", "/");
        const current = createRouter(pages(), { window });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        await current.navigate("/edit");
        current.guard(async () =>
        {
            await new Promise((resolve) => setTimeout(resolve, 400));
            return false;
        });
        const writes = vi.spyOn(history, "replaceState");
        history.back();
        await until(() => location.pathname === "/");
        window.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(writes.mock.calls.filter(([state]) => typeof state === "object" && state !== null && "scroll" in state)).toEqual([]);
        writes.mockRestore();
        await until(() => location.pathname === "/edit");
    });

    it("leaves an entry other code pushed without a place where the router found it, outside hash mode", async () =>
    {
        history.replaceState(null, "", "/");
        const current = createRouter(defineRoutes({
            home: route({ path: "/", view: () => html`<h1>Home</h1>` }),
            x: route({ path: "/x", load: () => Promise.reject(new Error("missing")), view: () => html`<h1>X</h1>` }),
            y: route({ path: "/y", view: () => html`<h1>Y</h1>` })
        }), { window, onError: () => undefined });
        router = current;
        await current.ready;
        history.pushState(null, "", "/x");
        history.pushState(null, "", "/y");
        const moves = vi.spyOn(history, "go");
        history.back();
        await until(() => location.pathname === "/x");
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(moves).not.toHaveBeenCalled();
        moves.mockRestore();
    });

    it("takes navigate(\"#part\") in hash mode as a jump on the page shown", async () =>
    {
        history.replaceState(null, "", "/#/notes/1");
        const current = createRouter(pages(), { window, hash: true });
        router = current;
        mount(() => current.outlet());
        await current.ready;
        await current.navigate("#part");
        expect([current.current.get()?.name, current.url.get().pathname, current.url.get().hash, location.hash]).toEqual(["note", "/notes/1", "#part", "#/notes/1#part"]);
    });

    it("gives the error of a check that throws as the tab closes to onError", async () =>
    {
        history.replaceState(null, "", "/edit");
        const errors: unknown[] = [];
        const current = createRouter(pages(), { window, onError: (error) => errors.push(error) });
        router = current;
        await current.ready;
        const failure = new Error("store disposed");
        current.guard(() =>
        {
            throw failure;
        });
        expect(unload()).toBe(true);
        expect(errors).toEqual([failure]);
    });

    it("does not ask a guard removed while an earlier one answers", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        await current.ready;
        let later = 0;
        const held: { stop?: () => void } = {};
        current.guard(async () =>
        {
            held.stop?.();
            await new Promise((resolve) => setTimeout(resolve, 10));
            return true;
        });
        held.stop = current.guard(() =>
        {
            later++;
            return false;
        });
        await current.navigate("/other");
        expect([later, location.pathname]).toEqual([0, "/other"]);
    });
});

describe("a guard that answers the tab closing with a promise", () =>
{
    it("is warned about once, with guard_promise_on_unload, and still holds the tab", async () =>
    {
        history.replaceState(null, "", "/edit");
        const current = createRouter(pages(), { window });
        router = current;
        await current.ready;
        const seen: Diagnostic[] = [];
        const off = onDiagnostic((d) => seen.push(d));
        try
        {
            let asked = 0;
            current.guard(() =>
            {
                asked++;
                return true;
            });
            current.guard(async () => true);
            expect(unload()).toBe(true);
            expect(unload()).toBe(true);
            expect(asked).toBe(2);
        }
        finally
        {
            off();
        }
        expect(seen.map((d) => [d.code, d.severity])).toEqual([["guard_promise_on_unload", "warning"]]);
    });
});

