<!-- Generated from docs/guide/routing.md by npm run skills. Edit the guide, then regenerate. -->

# Routing

`@zerolith/router` is the router of a single-page application. Pages are components, the route table maps each path to one, and a layout component places the current page. Parameters come from the path strings, so `router.href("release", { tag })` fails to type-check on a misspelled route or a missing parameter.

The examples on this page are one small application, in the files a project from `zerolith new` keeps under `src/`: the route table, a component per page, the router, and the layout.

## The route table

`src/routes.ts` maps each path to the component that renders it, with an optional loader and the page's title:

```ts
import { defineRoutes, lazy, route } from "@zerolith/router";
import { Home } from "./components/home.tsx";
import {
    ReleasePage, loadRelease, releaseHead
} from "./components/release.tsx";

export const routes = defineRoutes({
    home: route({ path: "/", view: Home, head: { title: "Releases" } }),
    release: route({
        path: "/releases/:tag",
        load: loadRelease,
        view: ReleasePage,
        head: releaseHead
    }),
    settings: route({
        path: "/settings",
        view: lazy(() => import("./components/settings.tsx")
            .then((module) => module.Settings)),
        head: { title: "Settings" }
    })
});
```

Each entry is a `route()` with up to four fields:

| Field | Takes | What it does |
| --- | --- | --- |
| `path` | A pattern, such as `"/releases/:tag"` | Matched against the URL; its parameters become `params` |
| `view` | A function of `{ params, data, url }`, or `lazy(() => import(...))` | Renders the page, once per navigation to the route |
| `load` | An async function of `{ params, url, abort }` | Runs before the URL changes; what it resolves to is the view's `data` |
| `head` | `{ title, description }`, or a function of `{ params, data, url }` that returns it | The document's title and description while the route is shown |

A page component is a view as it is, and a page small enough to write in place can be one, as `view: () => <h1>About</h1>`. A route's `load` and lazy view resolve before the URL changes, and `router.pending` is true meanwhile. A view declared with `lazy()` loads as a chunk of its own the first time a reader opens it, and `zerolith build` and the Vite plugin fail a build that also imports it statically, with `lazy_module_not_split`, instead of quietly bundling it into the page.

> [!TIP]
> Write `load` before `view` in an entry. TypeScript infers the data type from the fields in the order they are written, so the view, and the page component it renders, then see `data` typed.

### Path patterns

| Pattern | Matches | Params |
| --- | --- | --- |
| `/` | The root | `{}` |
| `/settings` | `/settings` and `/settings/`; matching is case-sensitive | `{}` |
| `/releases/:tag` | One segment after `/releases/`, as `/releases/1.0` | `{ tag: "1.0" }` |
| `/files/*path` | Everything after `/files/`, slashes included, as `/files/docs/a.md` | `{ path: "docs/a.md" }` |

Parameter values are decoded from the URL, and `href` encodes them back, a `*rest` value one segment at a time, so its slashes stay slashes. A path whose percent escapes are malformed matches no route and renders the fallback. Routes are tried in the order the table lists them, and the first match wins, so a `*rest` route that would also match a more specific path goes after it.

## Pages are components

`src/components/release.tsx` is the release page. It receives the path's parameters and the loader's data as its props, typed by the route, and keeps its loader and its title beside it:

```tsx
import { type View, computed, signal, when } from "zerolith";
import type { Head, LoadContext, RouteContext } from "@zerolith/router";
import { type Release, findRelease } from "../releases.ts";

type Params = { tag: string };
type Loaded = Release | undefined;
type Props = RouteContext<Params, Loaded>;

/** Loads the release the path names; the page shows once it resolves. */
export function loadRelease({ params }: LoadContext<Params>): Promise<Loaded>
{
    return findRelease(params.tag);
}

/** The page title, from the loaded release. */
export function releaseHead({ data }: Props): Head
{
    return { title: data?.name ?? "Unknown release" };
}

/** One release, with its notes behind a toggle. */
export function ReleasePage({ params, data }: Props): View
{
    if (data === undefined)
    {
        return <h1>No release named {params.tag}</h1>;
    }
    const open = signal(false);
    return (
        <article>
            <h1>{data.name}</h1>
            <button on:click={() => open.set(!open.get())}>
                {computed(() => (open.get() ? "Hide notes" : "Show notes"))}
            </button>
            {when(open, () => <Notes items={data.notes} />)}
        </article>
    );
}

function Notes({ items }: { items: readonly string[] }): View
{
    return <ul>{items.map((item) => <li>{item}</li>)}</ul>;
}
```

A page component receives the route's context as its props:

| Prop | Holds |
| --- | --- |
| `params` | The path's parameters, as strings, typed from the path |
| `data` | What `load` resolved to, typed from the loader, or `undefined` for a route without one |
| `url` | The page's full URL, with its query string and hash |

A loader receives `params` and `url` too, and `abort`, an `AbortSignal` that fires when a newer navigation replaces this one. Pass it to `fetch`, so a request nobody is waiting for stops.

A page composes other components as any component does, as `ReleasePage` does with `Notes`. With html templates instead of JSX, a component is called as the function it is, `${Notes({ items: data.notes })}`; the [templates guide](templates.md) shows both spellings.

Every page renders inside an owner of its own, so its signals, effects, and `onDispose` cleanups end when the reader moves to another route. The settings page starts a clock and leaves stopping it to `onDispose`, and navigates from code when the reader is done:

```tsx
import { type View, onDispose, signal } from "zerolith";
import { router } from "../router.ts";

/** Loaded on its first visit. Its clock stops when the reader leaves. */
export function Settings(): View
{
    const now = (): string => new Date().toLocaleTimeString();
    const time = signal(now());
    const clock = setInterval(() => time.set(now()), 1000);
    onDispose(() => clearInterval(clock));
    const done = (): Promise<void> => router.navigate(router.href("home"));
    return (
        <section>
            <h1>Settings</h1>
            <p>The time is {time}.</p>
            <button on:click={done}>Done</button>
        </section>
    );
}
```

## The layout

`src/router.ts` creates the router over the route table, and its fallback renders when no route matches. It takes the table as a function because the table imports the page components, and a component that builds links imports this module back; a function works whichever of them loads first, such as `routes.ts` in a test. A table given as it is suits a router no component imports, as on a server:

```ts
import { createRouter } from "@zerolith/router";
import { NotFound } from "./components/not-found.tsx";
import { routes } from "./routes.ts";

export const router = createRouter(() => routes, {
    focus: "h1",
    fallback: (url) => NotFound({ path: url.pathname })
});
```

| Option | Default | What it does |
| --- | --- | --- |
| `fallback` | Nothing renders | Renders when no route matches, given the URL |
| `failed` | Nothing renders | Renders in place of a page whose view throws as a navigation shows it, given the error and the URL |
| `head` | None | The title and description every page starts from, as an object or a function of the URL and the matched route's name; see [Head metadata](#head-metadata) |
| `base` | `"/"` | The path the application is served under; see [Under a base path](#under-a-base-path) |
| `hash` | `false` | Routes by the path after the `#`, for a host with no fallback to `index.html`; see [Without a server fallback](#without-a-server-fallback) |
| `onError` | `navigate` rejects | Receives the error and the URL when a loader, a lazy import, or a route's `head` throws, which leaves the page as it was, or when the new page throws as it renders, after the URL changed, which leaves the outlet empty or shows `failed` |
| `scroll` | `true` | `false` leaves scrolling to the application |
| `focus` | None | A selector for the element that takes keyboard focus after each navigation to another page, such as `"h1"`, as the starter sets it, so keyboard and screen reader users stay with the page when the link they pressed goes away. The first match in the document takes it, so a layout with the same element above the outlet needs a selector only the page matches, such as `"main h1"`, and one the browser cannot parse throws from `createRouter`. The scroll position does not move, and an element that cannot take focus gets `tabindex="-1"`. The first page of a load, a shallow navigation, and a URL with a hash leave focus where it is |
| `observe` | None | Receives each navigation's start, commit, error, and cancel; see [Observability](observability.md) |
| `window` | The global window | `null` attaches to none, as on the server |

> [!WARNING]
> These modules import each other in a loop: `router.ts` imports the route table, the table imports the page components, and a component that builds links imports `router.ts` back. The loop is safe while components read `router` inside their functions, which run after every module has loaded, as every component on this page does. A use at a module's top level, such as `const home = router.href("home");` outside any function, runs before the router exists, and the app fails to start with an error such as `Cannot access 'router' before initialization`.

`src/layout.tsx` places the current page, `router.outlet()`, under the navigation, and `router.matches()` tells each link whether its page is the one shown:

```tsx
import { type View, computed } from "zerolith";
import { router } from "./router.ts";

/** A link that marks itself while its page is shown. */
function NavLink({ href, label }: { href: string; label: string }): View
{
    const here = router.matches(href, { exact: true });
    const current = computed(() => (here.get() ? "page" : undefined));
    return <a href={href} aria-current={current}>{label}</a>;
}

/** The frame around every page: the navigation and the current page. */
export function Layout({ content }: { content: View }): View
{
    return (
        <>
            <nav>
                <NavLink href={router.href("home")} label="Releases" />
                <NavLink href={router.href("settings")} label="Settings" />
            </nav>
            <main>{content}</main>
        </>
    );
}
```

`src/main.tsx` waits for the first route and renders the layout:

```tsx
import { render } from "zerolith";
import { Layout } from "./layout.tsx";
import { router } from "./router.ts";

await router.ready;
render(() => <Layout content={router.outlet()} />, "#app");
```

## What the router offers

| Member | What it is |
| --- | --- |
| `outlet()` | The current page as a view, for the layout to place |
| `href(name, params)` | The path of a named route, with the base and the parameters encoded; a misspelled name or a missing parameter fails to type-check, and a name the table does not hold throws `route_name_unknown`, so a JavaScript project cannot ship a link to the home page in its place |
| `navigate(to, { replace, reload, shallow })` | Goes to a path or URL after the route's loader, and resolves once the page has changed; `replace` replaces the history entry instead of adding one, `reload` runs the loader and renders the page again even for the URL shown, as after a form's redirect back to the page, and `shallow` keeps the page shown when the path is its own, whatever the query. A URL on another origin is left to the browser, through `location.assign`, or `location.replace` with `replace` |
| `guard(check)` | Asks `check` before each navigation that would leave the page shown, and holds the navigation while it answers false; see [Holding a navigation](#holding-a-navigation) |
| `matches(path, { exact })` | A signal, true while the URL is at `path` or below it, segment by segment, so `/notes` covers `/notes/7` and not `/notesy`; `exact` requires the path itself |
| `current` | A signal of the current match, with its `name`, `params`, `url`, and `data`, or `undefined` while the fallback shows |
| `url` | A signal of the current URL |
| `pending` | A signal, true while a navigation loads |
| `head` | A signal of the current route's title and description |
| `ready` | A promise that settles once the first navigation, loader included, has committed |
| `dispose()` | Detaches the router from the window |

## Links and navigation

Plain anchors navigate, as the links in the layout and the home page do. One delegated listener handles same-origin links clicked without modifier keys and leaves `download`, `target`, and `rel="external"` links, and any link with a modifier key, to the browser. Code navigates with `router.navigate`, as the settings page does.

Back and forward restore the scroll position, and so does a reload, since the router keeps each position in its history entry's state; a new navigation scrolls to the top or to the hash. The first navigation of a fresh visit leaves the scroll where the browser and the reader put it, since a server-rendered page is readable, and scrollable, before the router starts.

A link to a hash on the page shown is left to the browser, and back and forward between the entries it adds move to the hash without loading the page again. A link, or a `navigate()`, to the URL of the page shown keeps the page as it is, an open `<details>` and the focus included: no loader runs and no view renders, the history entry follows the link, and the page moves to the hash or the top.

A URL whose query differs is another page, and `navigate(url, { reload: true })` loads and renders the page shown again on purpose, as after a form's redirect back to it.

A page that keeps its own state in the query, such as a search the reader types, writes it with `navigate(url, { replace: true, shallow: true })`. A shallow navigation to the page's own path keeps the page, so the field keeps its focus and its text: only the URL and `router.url` change, and the page stays where it is scrolled, unless the URL names a hash. The page reads the query from `router.url`. Back and forward between entries a shallow navigation added keep the page too. `router.current` stays the match the page was built from, and a link or a navigation without `shallow` still loads the page again. Pass `scroll: false` to keep control of scrolling.

A navigation whose loader fails calls `onError` with the error and the URL; without `onError`, `navigate` rejects, and a navigation a link or the history started rejects unobserved, which the browser reports as an unhandled rejection. A back or forward that fails moves the history back to the entry of the page still shown, so the address bar and the page agree.

A page that throws as it renders fails the navigation after the URL changed: the outlet shows nothing at the new URL, under the new page's head, rather than keeping the page before under a URL it does not match. `failed` gives the outlet something to show instead, such as a message and a link home, and receives the error and the URL; the navigation still fails with the error, so `onError` can report it. On the server a view renders inside `renderToString`, outside any navigation, so a throw there reaches its caller. The route's `head` runs before the URL changes, so one that throws fails the navigation the same way and leaves the page as it was. A navigation that a newer one replaces before it commits is canceled rather than failed: its loader's `abort` signal fires as the newer one starts, wherever it goes, and `onError` is not called for it.

## Holding a navigation

A page with work the reader has not saved asks before they leave it. `router.guard(check)` asks `check` before each navigation that would leave the page shown: true lets it go, and false, or a promise of false for a dialog of your own, holds it.

```ts
import { type View, html, signal } from "zerolith";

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
```

What a guard covers:

| Navigation | With a check that answers false |
| --- | --- |
| A link, or `navigate()` | Held; `navigate()` resolves with the page as it was |
| Back or forward | Held, and the browser returns to the entry it left |
| Closing or reloading the tab | Held through the browser's own prompt, while the check, called with no URL, answers anything but true; a check that opens a dialog of its own answers without it then, since the page cannot wait for it, and one that answers with a promise is reported as `guard_promise_on_unload`, once for each guard that is asked |
| To the page's own URL, a hash on it, or a shallow navigation | Not asked, since the page stays |

A guard made while a component runs stops when the component goes, as the editor's does when the page changes, and `guard` returns a function that stops it sooner. A check that throws holds the navigation and gives its error to `onError`. The router listens for the tab closing only while a guard is kept, since that listener keeps some browsers from caching the page for back and forward.

## Under a base path

An application served under a path, such as `/app/`, passes it as `base`; `import.meta.env.BASE_URL` carries the base `zerolith dev`, `zerolith build`, and Vite were given, so one line follows all of them:

```ts
const router = createRouter(() => routes, { base: import.meta.env.BASE_URL });
```

Route paths stay relative to the base: `"/notes/:id"` matches `/app/notes/7`, and `href("note", { id: "7" })` returns `/app/notes/7`. `navigate` and `matches` take a path with the base or without it, so `navigate("/notes/8")` and `navigate("/app/notes/8")` go to the same place. A URL outside the base renders the fallback, and a link outside it is left to the browser, so the rest of the site keeps working around the application. [Building and serving](deploying.md) covers setting the base for the build and the server.

## Without a server fallback

A host that serves `index.html` only at the root, and not at every path, loses the page on a reload at `/notes/7`. With `hash: true` the router keeps the path after the `#`, as `/#/notes/7`, so every address loads `index.html`:

```ts
import { createRouter } from "@zerolith/router";

const router = createRouter(routes, { hash: true });

const link = router.href("note", { id: "8" });   // "#/notes/8"
```

In hash mode:

- `href()` returns `#/notes/7`, and `navigate()` takes a path with the `#` or without it.
- The router follows a link whose address is the page's own with a hash that starts with `/`; a hash such as `#comments` is left to the browser.
- `url` is the URL the hash names, so its `pathname` and `searchParams` read as they do without it.
- `base` is not needed, since the page keeps its own address, and a page opened from a file routes the same way.
- `navigate()` hands an address outside the page, another file on the host included, to the browser.

## Head metadata

`head` sets the document title and description per route, as a static object, as the home route's is, or as a function of the parameters and loaded data, as `releaseHead` is.

The router's own `head` option gives the fields every page starts from, so a site's name and description are written once:

```ts
const router = createRouter(() => routes, {
    head: ({ name }) => ({
        title: name === undefined ? "Not found | Notes" : "Notes",
        description: "A notebook that runs on zerolith."
    }),
    fallback: (url) => NotFound({ url })
});
```

A route's fields go over the defaults field by field, and the fallback shows the defaults; as a function, the option receives the URL and the matched route's name, undefined for the fallback, so the not-found page can have a title of its own. On every commit the document shows the merged head as a whole, so a page never keeps the previous page's values: a field that neither the defaults nor the route gives goes back to what the page loaded with, the `<title>` and `<meta name="description">` written in `index.html`, which makes those the defaults of an application that sets only titles per route.

The same metadata is `router.head`, a signal the server renders with `renderHead` from `@zerolith/router/server` (see [Server rendering](server-rendering.md)). `router.ready` settles once the initial navigation, loader included, has committed; await it before hydrating.
