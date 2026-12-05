/**
 * The router: a route table, the current match as a signal, navigation
 * through the History API, delegated handling of plain anchors, loaders
 * that run before the URL changes, head metadata, and scroll restoration.
 * Its parts live under router/: the types in types.ts, route declarations
 * and the router's errors in routes.ts, the embedded state in state.ts,
 * head merging in head.ts, and path helpers in paths.ts.
 */
import { type ReadableSignal, type View, batch, computed, diagnostic, each, hasOwner, onDispose, report, signal, untracked } from "zerolith";
import { type Pattern, build, compile, match } from "./match.js";
import { headOf } from "./router/head.js";
import { decoded, normalizeBase, withoutTrailingSlash } from "./router/paths.js";
import { checkPath, isLazy, unknownRoute } from "./router/routes.js";
import { readEmbeddedState } from "./router/state.js";
import type { Head, LazyView, Match, Router, RouterOptions, RouteDefinition, RouteTable, RouteView } from "./router/types.js";

export { defineRoutes, lazy, route } from "./router/routes.js";
export { ROUTE_STATE_SELECTOR } from "./router/state.js";
export type { AnyRoute, DataOf, EmbeddedRouteState, Head, HeadContext, HrefArgs, LazyView, LoadContext, Match, NavigationEvent, RouteContext, RouteDefinition, RouteParams, RouteTable, RouteView, Router, RouterOptions } from "./router/types.js";

interface Compiled
{
    name: string;
    pattern: Pattern;
    route: RouteDefinition<string, unknown>;
    view: RouteView<unknown, unknown> | undefined;
}

interface Resolved
{
    match: Match | undefined;
    view: RouteView<unknown, unknown> | undefined;
    compiled: Compiled | undefined;
}

/** The origin an application URL is read against in hash mode: the page's own, or a stand-in for a page whose origin is opaque, as one opened from a file. */
function originOf(at: URL): string
{
    return at.origin === "null" ? "http://localhost" : at.origin;
}

/** An application URL in hash mode for a path that starts with `/`, joined to the origin as text so that `//host`, or a backslash after the first `/`, stays a path. */
function pathUrl(path: string, at: URL): URL
{
    return new URL(originOf(at) + path);
}

/**
 * Creates a router over the given table and attaches it to the window when
 * one exists. The table can be a function that returns it, for a table whose
 * components import this router back: the router reads it on first use and
 * starts its first navigation after the modules loading now have run, so the
 * app works whichever of those modules loads first.
 */
export function createRouter<const T extends RouteTable>(routes: T | (() => T), options: RouterOptions = {}): Router<T>
{
    const win = options.window === null ? undefined : (options.window ?? (typeof window === "undefined" ? undefined : window));
    if (win !== undefined && options.focus !== undefined)
    {
        win.document.createDocumentFragment().querySelector(options.focus);
    }
    let embedded = win === undefined ? undefined : readEmbeddedState(win.document);
    const deferred = typeof routes === "function";
    let compiledRoutes: Compiled[] | undefined;
    let byName: Map<string, Compiled> | undefined;
    const table = (): Compiled[] =>
    {
        compiledRoutes ??= Object.entries((deferred ? routes() : routes) as unknown as Record<string, RouteDefinition<string, unknown>>).map(([name, definition]) => ({
            name,
            pattern: (checkPath(name, definition.path), compile(definition.path)),
            route: definition,
            view: isLazy(definition.view) ? undefined : (definition.view as RouteView<unknown, unknown>)
        }));
        return compiledRoutes;
    };
    if (!deferred)
    {
        table();
    }

    const hash = options.hash === true;
    /** The URL a location shows the application: the location itself, or in hash mode the path, query, and hash after its `#`, read against its origin. */
    const routed = (location: string): URL =>
    {
        const at = new URL(location);
        if (!hash)
        {
            return at;
        }
        const inner = at.hash.slice(1);
        return pathUrl(inner.startsWith("/") ? inner : `/${inner === "" ? "" : `#${inner}`}`, at);
    };
    /** The address that shows an application URL: the URL itself, or in hash mode the page's own address with the path, query, and hash after a `#`. */
    const located = (target: URL): string => (hash && win !== undefined ? `${win.location.href.split("#")[0] ?? ""}#${target.pathname}${target.search}${target.hash}` : target.href);
    const initial = win === undefined ? new URL("http://localhost/") : routed(win.location.href);
    const url = signal<URL>(initial, { equals: (a, b) => a.href === b.href });
    const current = signal<Match | undefined>(undefined);
    const pending = signal(false);
    const head = signal<Head>({});
    const views = new Map<string, RouteView<unknown, unknown>>();
    let controller: AbortController | undefined;
    let generation = 0;
    /** Where the entry shown stands among the entries the router wrote, kept in each entry's state, so a back or forward that fails can return by the distance it moved. */
    let position = 0;
    /** Where the entry of the page shown stands, which a held back or forward returns to however far the browser has moved since. */
    let shownAt = 0;
    let settleReady: { resolve: () => void; reject: (error: unknown) => void } | undefined;
    const ready = new Promise<void>((resolve, reject) =>
    {
        settleReady = { resolve, reject };
    });
    /** The scroll position the history entry shown saved in its state, if it saved one. */
    const savedScroll = (): number | undefined =>
    {
        const saved: unknown = win?.history.state?.scroll;
        return typeof saved === "number" ? saved : undefined;
    };
    /**
     * The history entry's state as an object the router can add its keys to,
     * keeping what other code on the page stored there; a state that is not
     * an object, such as a string, starts over as an empty one.
     */
    const entryState = (): Record<string, unknown> =>
    {
        const state: unknown = win?.history.state;
        const plain = typeof state === "object" && state !== null && !Array.isArray(state) && [Object.prototype, null].includes(Object.getPrototypeOf(state) as object | null);
        return plain ? { ...(state as Record<string, unknown>) } : {};
    };
    /**
     * Saves the scroll position into the state of the history entry shown.
     * The browser keeps that state with the entry, so the position survives a
     * reload and a later return to the entry, and it goes away with the entry.
     * A browser that limits how often a page changes its history refuses a
     * call now and then, and the next save catches up.
     */
    const saveScroll = (): void =>
    {
        if (win === undefined || options.scroll === false)
        {
            return;
        }
        try
        {
            win.history.replaceState({ ...entryState(), scroll: win.scrollY }, "");
        }
        catch
        {
            return;
        }
    };
    let scrollPause: ReturnType<typeof setTimeout> | undefined;
    /**
     * Saves the position once scrolling pauses: browsers drop history changes
     * made while a page unloads, so a reload finds only what was saved
     * before. No save happens while a navigation is under way, when the entry
     * shown after back or forward may not be the page on screen.
     */
    const onScroll = (): void =>
    {
        clearTimeout(scrollPause);
        scrollPause = setTimeout(() =>
        {
            if (!pending.get() && questions === 0)
            {
                saveScroll();
            }
        }, 200);
    };

    const base = hash ? "/" : normalizeBase(options.base);
    const bare = base.slice(0, -1);
    /** The path within the application for a URL path, or undefined when it lies outside the base. */
    const local = (pathname: string): string | undefined =>
    {
        if (base === "/")
        {
            return pathname;
        }
        if (pathname === bare)
        {
            return "/";
        }
        return pathname.startsWith(base) ? pathname.slice(bare.length) : undefined;
    };
    /** A root-relative path under the base: one that already starts with it is taken as it is. */
    const within = (path: string): string =>
    {
        if (base === "/" || !path.startsWith("/") || path.startsWith("//") || path === bare || path.startsWith(base))
        {
            return path;
        }
        return bare + path;
    };

    const find = (pathname: string): { compiled: Compiled; params: Record<string, string> } | undefined =>
    {
        const path = local(pathname);
        if (path === undefined)
        {
            return undefined;
        }
        for (const compiled of table())
        {
            const params = match(compiled.pattern, path);
            if (params !== undefined)
            {
                return { compiled, params };
            }
        }
        return undefined;
    };

    const resolve = async (target: URL): Promise<Resolved> =>
    {
        const reusable = embedded;
        embedded = undefined;
        const found = find(target.pathname);
        if (found === undefined)
        {
            return { match: undefined, view: undefined, compiled: undefined };
        }
        const { compiled, params } = found;
        const abort = new AbortController();
        controller = abort;
        let view = compiled.view ?? views.get(compiled.name);
        if (view === undefined)
        {
            view = await (compiled.route.view as LazyView<unknown, unknown>).lazy();
            views.set(compiled.name, view);
        }
        let data: unknown;
        if (reusable !== undefined && reusable.name === compiled.name && reusable.href === target.pathname + target.search)
        {
            data = reusable.data;
        }
        else
        {
            data = compiled.route.load === undefined ? undefined : await compiled.route.load({ params, url: target, abort: abort.signal });
        }
        return { match: { name: compiled.name, params, url: target, data }, view, compiled };
    };

    /** The title and description the document had when the router was created, as written in the page, which a page that gives neither goes back to. */
    const loaded: Head = {};
    if (win !== undefined)
    {
        loaded.title = win.document.title;
        const written = win.document.querySelector<HTMLMetaElement>("meta[name=\"description\"]")?.content;
        if (written !== undefined)
        {
            loaded.description = written;
        }
    }

    /** Writes the merged head as a whole: the title and the description element, each the page's own where the merged head has none. */
    const applyHead = (value: Head): void =>
    {
        if (win === undefined)
        {
            return;
        }
        const doc = win.document;
        doc.title = value.title ?? loaded.title ?? "";
        const description = value.description ?? loaded.description;
        let meta = doc.querySelector<HTMLMetaElement>("meta[name=\"description\"]");
        if (description === undefined)
        {
            meta?.remove();
            return;
        }
        if (meta === null)
        {
            meta = doc.createElement("meta");
            meta.name = "description";
            doc.head.append(meta);
        }
        meta.content = description;
    };

    /** Restores a saved position, or moves to the hash; failing both, to the top unless `top` is false, as on the first navigation, where the browser has placed the page. */
    const scrollTo = (target: URL, restored: number | undefined, top = true): void =>
    {
        if (win === undefined || options.scroll === false)
        {
            return;
        }
        if (restored !== undefined)
        {
            win.scrollTo(0, restored);
            return;
        }
        if (target.hash !== "")
        {
            const element = win.document.getElementById(target.hash.slice(1)) ?? win.document.getElementById(decoded(target.hash.slice(1)));
            if (element !== null)
            {
                element.scrollIntoView();
                return;
            }
        }
        if (top)
        {
            win.scrollTo(0, 0);
        }
    };

    let matchedView: RouteView<unknown, unknown> | undefined;
    /** True once a navigation has committed, so a page is shown that a navigation to its own URL keeps. */
    let committed = false;
    /**
     * The key of the page shown, written into every history entry it owns:
     * the one its navigation wrote, and those a navigation that keeps it
     * adds. Back and forward to an entry with this key keep the page. The
     * document's time origin keeps keys from before a reload apart.
     */
    let pageKey: string | undefined;
    let pageCount = 0;
    const nextPageKey = (): string => `${performance.timeOrigin}:${++pageCount}`;
    /** The commit under way, which records a page view that throws so the commit reports it after the outlet has let go of the page before. */
    let committing: { failed: boolean; error: unknown } | undefined;

    /**
     * Shows the resolved page at `target`. A page view that throws leaves
     * the outlet empty at the new URL, or showing the `failed` view, under
     * the new head, rather than keeping the page before under a URL it does
     * not match, and the commit then throws its error, so the navigation
     * ends in an `error` event.
     */
    const commit = (target: URL, resolved: Resolved, value: Head, restored: number | undefined, first: boolean, key: string): void =>
    {
        matchedView = resolved.view;
        committed = true;
        pageKey = key;
        const attempt = { failed: false, error: undefined as unknown };
        committing = attempt;
        try
        {
            batch(() =>
            {
                url.set(target);
                current.set(resolved.match);
                head.set(value);
                pending.set(false);
            });
        }
        finally
        {
            committing = undefined;
        }
        applyHead(value);
        scrollTo(target, restored, !first);
        if (!first && options.focus !== undefined && target.hash === "")
        {
            const element = win?.document.querySelector<HTMLElement>(options.focus);
            if (element !== null && element !== undefined)
            {
                if (element.tabIndex < 0)
                {
                    element.setAttribute("tabindex", "-1");
                }
                element.focus({ preventScroll: true });
            }
        }
        if (attempt.failed)
        {
            committed = false;
            throw attempt.error;
        }
        settleReady?.resolve();
        settleReady = undefined;
    };

    /** The checks `guard` keeps, one entry for each call, so the same function kept twice is asked twice and removed once at a time. */
    const guards = new Set<{ check: (to: URL | undefined) => boolean | Promise<boolean>; warned?: true }>();
    /** Counts the times the guards were asked, and each back or forward, so an answer that comes after either goes unused. */
    let asking = 0;
    /** How many questions to the guards are waiting for an answer, during which no scroll position is saved, as during a navigation. */
    let questions = 0;
    let disposed = false;
    /** Whether the guards let a navigation to `to` go: each is asked in turn, and the first that answers false, or a promise of false, holds it. */
    const allowed = async (to: URL): Promise<boolean> =>
    {
        for (const entry of Array.from(guards))
        {
            if (guards.has(entry) && !(await entry.check(to)))
            {
                return false;
            }
        }
        return true;
    };
    /** Holds the tab closing or reloading, through the browser's own prompt, while a guard answers anything but true: a page cannot wait for a promise as it unloads. Chrome and Edge before 119 show the prompt for `returnValue`, later ones for `preventDefault()`. */
    const onBeforeUnload = (event: BeforeUnloadEvent): void =>
    {
        for (const entry of Array.from(guards))
        {
            let answer: boolean | Promise<boolean>;
            try
            {
                answer = entry.check(undefined);
            }
            catch (error)
            {
                answer = false;
                if (options.onError === undefined)
                {
                    queueMicrotask(() =>
                    {
                        throw error;
                    });
                }
                else
                {
                    options.onError(error, url.get());
                }
            }
            if (typeof answer === "object")
            {
                Promise.resolve(answer).catch(() => undefined);
                if (entry.warned === undefined)
                {
                    entry.warned = true;
                    report(diagnostic("guard_promise_on_unload", "warning"));
                }
            }
            if (answer !== true)
            {
                event.preventDefault();
                event.returnValue = true;
                return;
            }
        }
    };

    /**
     * Runs one navigation: aborts the loader of the one before it, resolves
     * the route and its head before the URL changes, then commits. A failure
     * at any step clears `pending` and ends in an `error` event. A navigation
     * to the path and query shown keeps the page, and so does a `shallow` one
     * to the path shown, which also stays where it is scrolled; the entry
     * either adds carries the page's key, so back and forward to it keep the
     * page too.
     */
    const go = async (target: URL, mode: "push" | "replace" | "pop", restored?: number, first = false, reload = false, moved = 0, shallow = false): Promise<void> =>
    {
        const shown = url.get();
        const keeps = committed && !reload && target.pathname === shown.pathname && (shallow || target.search === shown.search);
        if (guards.size > 0 && !first && !keeps)
        {
            const before = generation;
            const ask = ++asking;
            let agreed: boolean;
            let thrown: { error: unknown } | undefined;
            questions++;
            try
            {
                agreed = await allowed(target);
            }
            catch (error)
            {
                agreed = false;
                thrown = { error };
            }
            finally
            {
                questions--;
            }
            if (ask !== asking || generation !== before)
            {
                return;
            }
            if (!agreed)
            {
                if (mode === "pop" && win !== undefined && position !== shownAt)
                {
                    const distance = position - shownAt;
                    position = shownAt;
                    win.history.go(-distance);
                }
                if (thrown !== undefined)
                {
                    const run = ++generation;
                    controller?.abort();
                    controller = undefined;
                    pending.set(false);
                    options.observe?.({ type: "start", id: run, url: target, mode });
                    options.observe?.({ type: "error", id: run, url: target, mode, error: thrown.error });
                    if (options.onError === undefined)
                    {
                        throw thrown.error;
                    }
                    options.onError(thrown.error, target);
                }
                return;
            }
        }
        const run = ++generation;
        controller?.abort();
        controller = undefined;
        if (keeps)
        {
            pending.set(false);
            options.observe?.({ type: "start", id: run, url: target, mode });
            if (win !== undefined && mode === "push")
            {
                clearTimeout(scrollPause);
                saveScroll();
                position++;
                win.history.pushState({ position, page: pageKey, scroll: win.scrollY }, "", located(target));
            }
            else if (win !== undefined && mode === "replace")
            {
                win.history.replaceState({ ...entryState(), position, page: pageKey }, "", located(target));
            }
            url.set(target);
            shownAt = position;
            scrollTo(target, mode === "pop" && target.hash === "" ? restored : undefined, !shallow);
            options.observe?.({ type: "commit", id: run, url: target, mode, name: current.get()?.name });
            return;
        }
        pending.set(true);
        options.observe?.({ type: "start", id: run, url: target, mode });
        /** Ends the navigation in an `error` event; a failure before the commit, while the page before is still shown, also moves the history back to it. */
        const failed = (error: unknown, beforeCommit = true): void =>
        {
            pending.set(false);
            if (beforeCommit && mode === "pop" && moved !== 0 && win !== undefined)
            {
                position -= moved;
                win.history.go(-moved);
            }
            options.observe?.({ type: "error", id: run, url: target, mode, error });
            settleReady?.reject(error);
            settleReady = undefined;
            if (options.onError === undefined)
            {
                throw error;
            }
            options.onError(error, target);
        };
        let resolved: Resolved;
        let value: Head;
        try
        {
            resolved = await resolve(target);
            value = headOf(resolved.match, resolved.compiled?.route, target, options.head);
        }
        catch (error)
        {
            if (run !== generation)
            {
                options.observe?.({ type: "cancel", id: run, url: target, mode });
                return;
            }
            failed(error);
            return;
        }
        if (run !== generation)
        {
            options.observe?.({ type: "cancel", id: run, url: target, mode });
            return;
        }
        const landed: unknown = mode === "pop" ? win?.history.state?.page : undefined;
        const key = typeof landed === "string" ? landed : nextPageKey();
        try
        {
            if (win !== undefined && mode !== "pop")
            {
                if (mode === "push")
                {
                    clearTimeout(scrollPause);
                    saveScroll();
                    position++;
                    win.history.pushState({ position, page: key }, "", located(target));
                }
                else
                {
                    win.history.replaceState({ ...entryState(), position, page: key }, "", located(target));
                }
            }
        }
        catch (error)
        {
            failed(error);
            return;
        }
        try
        {
            commit(target, resolved, value, restored, first, key);
        }
        catch (error)
        {
            shownAt = position;
            failed(error, false);
            return;
        }
        shownAt = position;
        options.observe?.({ type: "commit", id: run, url: target, mode, name: resolved.match?.name });
    };

    const toUrl = (to: string): URL => new URL(to, win === undefined ? "http://localhost/" : win.location.href);

    const onClick = (event: MouseEvent): void =>
    {
        if (win === undefined || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        {
            return;
        }
        const anchor = (event.target as Element | null)?.closest("a[href]");
        if (!(anchor instanceof HTMLAnchorElement))
        {
            return;
        }
        if (anchor.hasAttribute("download") || (anchor.target !== "" && anchor.target !== "_self") || anchor.relList.contains("external"))
        {
            return;
        }
        const target = new URL(anchor.href, win.location.href);
        if (hash)
        {
            if (target.origin !== win.location.origin || target.pathname !== win.location.pathname || target.search !== win.location.search || !target.hash.startsWith("#/"))
            {
                return;
            }
            event.preventDefault();
            const app = routed(target.href);
            void go(app, app.href === url.get().href ? "replace" : "push");
            return;
        }
        if (target.origin !== win.location.origin || local(target.pathname) === undefined)
        {
            return;
        }
        if (target.pathname === win.location.pathname && target.search === win.location.search && target.hash !== "")
        {
            saveScroll();
            return;
        }
        event.preventDefault();
        void go(target, target.href === win.location.href ? "replace" : "push");
    };

    /**
     * Back and forward, which return to the scroll position the entry saved.
     * Between two entries of the page already shown, which a same-page hash
     * link adds, only the hash changed: the router follows the URL and moves
     * to the hash, or to the entry's position, without loading or rendering
     * the page again. The same holds for an entry of the page shown, by its
     * key, whose query a shallow navigation may have changed.
     */
    const onPopState = (): void =>
    {
        if (win === undefined)
        {
            return;
        }
        clearTimeout(scrollPause);
        asking++;
        const landed: unknown = win.history.state?.position;
        const placed = typeof landed === "number" ? landed : hash ? shownAt + 1 : position;
        if (typeof landed !== "number" && hash)
        {
            win.history.replaceState({ ...entryState(), position: placed }, "");
        }
        const moved = placed - position;
        position += moved;
        if (hash && !win.location.hash.startsWith("#/"))
        {
            const jump = new URL(url.get().href);
            jump.hash = win.location.hash;
            win.history.replaceState({ ...entryState(), page: pageKey }, "", located(jump));
            shownAt = position;
            url.set(jump);
            return;
        }
        const target = routed(win.location.href);
        const restored = savedScroll();
        const shown = url.get();
        const ownEntry = pageKey !== undefined && win.history.state?.page === pageKey;
        if (!pending.get() && target.pathname === shown.pathname && (target.search === shown.search || ownEntry))
        {
            url.set(target);
            shownAt = position;
            scrollTo(target, target.hash === "" ? restored : undefined, false);
            return;
        }
        void go(target, "pop", restored, false, false, moved);
    };

    if (win !== undefined)
    {
        if (options.scroll !== false && "scrollRestoration" in win.history)
        {
            win.history.scrollRestoration = "manual";
        }
        win.document.addEventListener("click", onClick);
        win.addEventListener("popstate", onPopState);
        if (options.scroll !== false)
        {
            win.addEventListener("scroll", onScroll, { passive: true });
        }
    }
    if (win === undefined)
    {
        settleReady?.resolve();
        settleReady = undefined;
    }
    else
    {
        const state: unknown = win.history.state?.position;
        position = typeof state === "number" ? state : 0;
        shownAt = position;
        const start = (): void =>
        {
            if (generation === 0)
            {
                void go(initial, "replace", savedScroll(), true).catch(() => undefined);
            }
        };
        if (deferred)
        {
            queueMicrotask(start);
        }
        else
        {
            start();
        }
    }

    /**
     * The current page as a list of one entry per committed navigation, so
     * each page renders inside its own owner, as a list row does, and the
     * previous page's effects and cleanups end when the route changes.
     */
    let shown = 0;
    const pages = computed(() =>
    {
        const matched = current.get();
        shown++;
        return [{ id: shown, matched, view: matchedView }];
    });
    const outlet = (): unknown => each(pages, (page) => page.id, (page) => untracked(() =>
    {
        const { matched, view } = page.get();
        if (matched === undefined || view === undefined)
        {
            return options.fallback?.(url.get());
        }
        try
        {
            return view({ params: matched.params, data: matched.data, url: matched.url });
        }
        catch (error)
        {
            if (committing === undefined)
            {
                throw error;
            }
            committing.failed = true;
            committing.error = error;
            try
            {
                return options.failed?.(error, matched.url);
            }
            catch (failure)
            {
                committing.error = failure;
                return undefined;
            }
        }
    }));

    return {
        current: current as unknown as ReadableSignal<Match<T> | undefined>,
        url,
        pending,
        head,
        ready,
        href(name, ...args)
        {
            byName ??= new Map(table().map((found) => [found.name, found]));
            const entry = byName.get(name);
            if (entry === undefined)
            {
                throw unknownRoute(name);
            }
            return (hash ? "#" : bare) + build(entry.route.path, (args[0] ?? {}) as Record<string, string>);
        },
        navigate(to, navigation = {})
        {
            let target: URL;
            let elsewhere = false;
            if (hash)
            {
                let absolute: URL | undefined;
                try
                {
                    absolute = new URL(to);
                }
                catch
                {
                    absolute = undefined;
                }
                const page = win === undefined ? undefined : new URL(win.location.href);
                elsewhere = absolute !== undefined && page !== undefined && (absolute.origin !== page.origin || absolute.pathname !== page.pathname || absolute.search !== page.search);
                if (absolute !== undefined)
                {
                    target = elsewhere ? absolute : routed(absolute.href);
                }
                else if (to.startsWith("#") && !to.startsWith("#/"))
                {
                    target = new URL(url.get().href);
                    target.hash = to;
                }
                else
                {
                    const path = to.startsWith("#") ? to.slice(1) : to;
                    target = path.startsWith("/") ? pathUrl(path, url.get()) : new URL(path, url.get().href);
                }
            }
            else
            {
                target = toUrl(within(to));
                elsewhere = win !== undefined && target.origin !== win.location.origin;
            }
            if (win !== undefined && elsewhere)
            {
                if (navigation.replace === true)
                {
                    win.location.replace(target.href);
                }
                else
                {
                    win.location.assign(target.href);
                }
                return Promise.resolve();
            }
            return untracked(() => go(target, navigation.replace === true ? "replace" : "push", undefined, false, navigation.reload === true, 0, navigation.shallow === true));
        },
        guard(check)
        {
            if (disposed)
            {
                return () => undefined;
            }
            const entry = { check };
            guards.add(entry);
            if (guards.size === 1)
            {
                win?.addEventListener("beforeunload", onBeforeUnload);
            }
            const stop = (): void =>
            {
                if (guards.delete(entry) && guards.size === 0)
                {
                    win?.removeEventListener("beforeunload", onBeforeUnload);
                }
            };
            if (hasOwner())
            {
                onDispose(stop);
            }
            return stop;
        },
        matches(path, matching = {})
        {
            const own = hash && path.startsWith("#") ? path.slice(1) : path;
            const full = withoutTrailingSlash(within(own.split(/[?#]/)[0] ?? own));
            return computed(() =>
            {
                const pathname = withoutTrailingSlash(url.get().pathname);
                return pathname === full || (matching.exact !== true && pathname.startsWith(full === "/" ? "/" : full + "/"));
            });
        },
        outlet()
        {
            return outlet() as View;
        },
        dispose()
        {
            disposed = true;
            generation++;
            controller?.abort();
            pending.set(false);
            if (win !== undefined)
            {
                win.document.removeEventListener("click", onClick);
                win.removeEventListener("popstate", onPopState);
                win.removeEventListener("scroll", onScroll);
                win.removeEventListener("beforeunload", onBeforeUnload);
                guards.clear();
                clearTimeout(scrollPause);
            }
        }
    };
}

