// Executed examples for the routing guide: unsaved changes and the hash mode.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Root, type View, html, render, signal } from "zerolith";
import { type RouteTable, type Router, createRouter, defineRoutes, route } from "@zerolith/router";

let root: Root | undefined;
let host: HTMLElement | undefined;
let current: Router<RouteTable> | undefined;

afterEach(() =>
{
    current?.dispose();
    current = undefined;
    root?.dispose();
    root = undefined;
    host?.remove();
    host = undefined;
    vi.restoreAllMocks();
    history.replaceState(null, "", "/");
});

/** Mounts `view` into a fresh element. */
function mount(view: () => View): HTMLElement
{
    host = document.createElement("div");
    document.body.append(host);
    root = render(view, host);
    return host;
}

describe("routing guide: holding a navigation", () =>
{
    it("asks before leaving a note with unsaved changes", async () =>
    {
        history.replaceState(null, "", "/notes/7/edit");
        const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
        // #region guard
        /** A note's editor, which asks before the reader leaves unsaved text. */
        function EditNote(): View
        {
            const draft = signal("");
            const saved = signal("");
            router.guard((to) => draft.get() === saved.get()
                || (to !== undefined && confirm("Leave without saving?")));
            const type = (event: Event): void =>
                draft.set((event.target as HTMLTextAreaElement).value);
            return html`
                <textarea @input=${type}></textarea>
                <button @click=${() => saved.set(draft.get())}>Save</button>`;
        }
        // #endregion guard
        const router = createRouter(defineRoutes({
            edit: route({ path: "/notes/:id/edit", view: () => EditNote() }),
            notes: route({ path: "/notes", view: () => html`<h1>Notes</h1>` })
        }), { window });
        current = router;
        const shown = router;
        const el = mount(() => shown.outlet() as View);
        await shown.ready;
        const area = el.querySelector("textarea") as HTMLTextAreaElement;
        area.value = "first line";
        area.dispatchEvent(new Event("input"));
        await shown.navigate("/notes");
        expect([location.pathname, ask.mock.calls.length]).toEqual(["/notes/7/edit", 1]);
        (el.querySelector("button") as HTMLButtonElement).click();
        await shown.navigate("/notes");
        expect([location.pathname, ask.mock.calls.length]).toEqual(["/notes", 1]);
    });
});

describe("routing guide: the hash mode", () =>
{
    it("routes by the path after the #", async () =>
    {
        history.replaceState(null, "", "/#/notes/7");
        const routes = defineRoutes({
            note: route({ path: "/notes/:id", view: ({ params }) => html`<h1>Note ${params.id}</h1>` })
        });
        // #region hash
        const router = createRouter(routes, { hash: true });

        const link = router.href("note", { id: "8" });   // "#/notes/8"
        // #endregion hash
        current = router;
        const el = mount(() => router.outlet() as View);
        await router.ready;
        expect(el.querySelector("h1")?.textContent).toBe("Note 7");
        expect(link).toBe("#/notes/8");
        await router.navigate(link);
        expect([location.pathname, location.hash, el.querySelector("h1")?.textContent]).toEqual(["/", "#/notes/8", "Note 8"]);
    });
});
