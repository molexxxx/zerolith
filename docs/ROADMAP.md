# Roadmap

Where zerolith stands, what remains before 1.0, and what follows it. There are no dates: items move when they are ready, and anything that changes the public API goes through an RFC first, as [GOVERNANCE.md](../GOVERNANCE.md) describes. A checked item is on `main` and tested; an unchecked item is planned. The [changelog](../CHANGELOG.md) records what each release contains.

## Where it stands

`1.13.0` was published on 2026-11-18, a minor release with a global `zerolith` that hands each command to the project's own copy, less script for each row a list creates, and router and typed client examples on the site. It follows `1.12.0` from 2026-11-17, with `zerolith add` and `zerolith upgrade`, which keep a project's zerolith packages on one version, `npm create zerolith`, and less code in a page that renders without hydrating, `1.11.0` from 2026-11-16, with the failed response for a form's `onFailure`, less script for every row `each` creates, a guide to the unbundled output, and fixes to custom element `children`, stores, and resources, `1.10.0` from 2026-11-13, with a `store` for nested data edited a field at a time, `1.9.0` from the same day, with `context` for values a part of the application shares, an error boundary for any part of a view, and support for Node 22.18 and later, `1.8.0` from 2026-11-12, which moved the oldest supported browsers to the first with `@scope`, with a guide to editing a list a row at a time and to which state holder to use, `1.7.0` from the same day, with the fixes a review of the 1.x releases found, the parsed body on `ProblemError`, and a support policy that names the browsers scoped styles need, `1.6.0` from 2026-11-08, with `zerolith lint` in every new project's check and a tutorial on working with a coding agent, `1.5.0` from 2026-11-07, with a `focus` option for the router, a plain script build, and the last of the fixes the tutorials turned up, `1.4.0`, also from that day, with `children` for custom elements and addresses that carry their hash for an unbundled build's own modules, `1.3.0`, also from that day, with `zerolith build --entry`, shallow navigation, and the framework fixes the new tutorials turned up, and `1.2.0`, also from that day, with a `validate` option for `stored` and the fixes the first tutorial turned up, and `1.1.0` on 2026-11-06, with `@zerolith/state` and `@zerolith/browser`, retry and timeout for `resource`, and the fixes of `1.0.1` from the same day, and `1.0.0` on 2026-11-05, the first stable release after ten alphas since `0.1.0-alpha.1` on 2026-10-29: the core, ten first-party packages, and the command line with prebuilt binaries, which writes a starter or the fullstack example, each with the zerolith skill for coding agents, and develops, bundles, and previews a project with no other build tool. It is on npm under `latest` with provenance, on crates.io, and a [GitHub release](https://github.com/molexxxx/zerolith/releases) with its SBOM. The [docs site](https://zerolith.dev/) is published from the same commit, and redeployed from `main` when only the site changes. Every package's API is frozen at 1.0, the core, templates, and router through [RFC 0003](https://github.com/molexxxx/zerolith/issues/7); a breaking change in any package comes only in a major, and the [support policy](policy/support.md) says how long a line gets fixes.

| Area | State |
| --- | --- |
| Runtime | Frozen at 1.0 through RFC 0003; additions come in minors |
| Performance | Measured on js-framework-benchmark next to seven popular frameworks and hand-written JavaScript, with the results in [benchmarks](../benchmarks/README.md); the keyed entry is in js-framework-benchmark since 2026-11-14, merged at 1.10.0 through [pull request 2146](https://github.com/krausest/js-framework-benchmark/pull/2146) |
| Router, forms, typed client | Frozen at 1.0; real-time data follows as an addition |
| Build path | Template preparation with static hoisting, the split check, and the template lint, in the Vite plugin and the command line alike |
| Command line | Published with prebuilt binaries for six targets; writes a starter or the fullstack example with the zerolith skill, develops, bundles, and previews a project on its own, forwards an API to its backend, which it starts and stops with itself, and serves under a base path |
| Dev tools and testing | Shipped; the browser extension adapter remains |
| Accessibility, i18n, observability | Shipped; the conformance report and the MessageFormat 1 import remain |
| Application utilities | `@zerolith/state` and `@zerolith/browser` and retry and timeout for `resource` since 1.1.0, context and an error boundary since 1.9.0, and a `store` since 1.10.0, and timeouts, fetch settings, retries for a query, and the plain fetch client `createHttpClient` in `@zerolith/client`, an `svg` tag, router guards, a hash mode, `match`, and `keyed`, on main; transitions remain |
| Docs | Published at https://zerolith.dev/ by each release, and run as a single-page application on `@zerolith/router` over prerendered pages: a home page that runs and measures zerolith, five tutorials, a playground, the guides, the reference, and a page per diagnostic, every example run as a test |
| Coding agents | Every new project holds an `AGENTS.md` and the zerolith skill for its version, which `zerolith skill` keeps current; an interface skill, MCP servers, and evals remain |
| Adoption | The first production site, [media.molex.cloud](https://media.molex.cloud/), runs on zerolith, served buildless from an import map with integrity hashes, with its Lighthouse budget checked in CI |
| Project and supply chain | Policies, provenance, GitHub releases, npm and crates.io publishing through trusted publishing alone, and nightly canaries |

## Next

In order:

Work happens on `main`, which releases under `latest`; the `1.x` branch follows `main`, and the stable docs are built from it. What comes next, in this order:

1. Script time per row, creating 10,000 rows, memory, size, and first paint. The [benchmarks](../benchmarks/README.md), measured again with every release, show where the keyed entry stands: paint is equal across entries, and the entry's gap to hand-written JavaScript is script, widest in the operations that create rows. The next pull request to js-framework-benchmark waits until creating 10,000 rows, memory, and first paint have each moved closer to hand-written JavaScript over a few releases.
   - **Creating rows.** A profile found no single cost to remove. A row with no bindings is created as fast as hand-written JavaScript, and the gap is the work each binding does: the click listeners first, then the class binding, then each text binding. Since 1.11.0 a row of `each` is bound as it is created, its text and event handlers written with no part and no instance, and the list keeps no map of its rows. A signal in a row's text position writes its text with an object of three fields, and gets a part only when it shows something other than text.
   - **Creating 10,000 rows.** A run this long pays for each row's objects a second time in garbage collection, so beside the script per row, the work is the objects a row allocates, measured per row and by the collections during the run.
   - **Memory.** Heap snapshots of the benchmark's page at rest, with 1,000 rows, and cleared, beside Solid's and the hand-written page's, put most of what the page holds above Solid's in compiled code: the functions the page has run, which fewer and smaller functions on the paths a page takes would shrink. With rows, the objects a row's live values cost, the Runtime checklist's open item, are level with Solid's and well above hand-written code's. Whole numbers written as text no longer grow V8's cache of number strings, which the page kept after its rows were cleared.
   - **Tried and dropped**, since none measured faster under the benchmark's warm-up or moved its score: reaching each binding's node from the one before it, a walk that reaches each node from the nearest one already found, deciding an attribute's URL check once per template, and skipping the calls a production build makes into the dev tools' empty functions.
   - **Waiting for a major release.** One listener per event type at the root, instead of one per element, is the larger saving. It changes when a handler runs beside the page's own listeners and what `stopPropagation` stops.
   - **Updating rows.** A signal per row label, set in one `batch`, does no work in the list. The templates guide teaches that pattern for a list edited a row at a time, and since 1.10.0 a `store` gives it to nested data without writing the signals by hand. The js-framework-benchmark entry went back to replacing the array after 1.8.0's run: in the benchmark's own score, time with paint, the per-label entry scored no better, faster on that update and slower on select, swap, and remove.
   - **Size.** A page that only calls `render` bundles none of the code that adopts server-rendered markup, which `hydrate` brings in, a list's rows and a branch's content included. A template prepared for the browser carries its markup without the literal's own text. What remains above the smallest entries is the runtime that binds prepared templates in the browser: the parts, the signals behind them, and the keyed list.
   - **First paint**, as the benchmark takes it: a browser started for the measurement loads the page once from the benchmark's server, which compresses every response but the stylesheets with brotli at its slowest setting as it sends it. A page that renders from script paints once its script has arrived and run, so across the benchmark's frameworks the time above hand-written JavaScript follows the size of the script before compression, and the entry's script is larger than Solid's and the hand-written page's. Smaller code is what moves it, and distinct code more than repeated text, which compresses quickly; compiling and running the script before the paint grow with its size too. Chrome's compile hint for a whole file, studied on 2026-11-16, moves the compiling off the main thread. It brought first paint forward on the benchmark's page, whose script waits for a large stylesheet. On the starter, whose script is what the page waits for, the script finished later on a desktop and earlier with the main thread slowed, and on a large script with much unused code it was later in every run. So the build does not write the hint, by default or as an option. A list makes the code for its rows when its first rows arrive, so a page whose lists start empty compiles less before it paints.
2. The rest of the application utilities, as typed packages with one form each, diagnostics, tested docs examples, and skill coverage: transitions for `when` and `each`.
3. Data and rendering: signals the server pushes over Server-Sent Events, WebSocket, the in-process transport for tests, streaming server rendering, islands as a public API, and form-associated custom elements.
4. Tools: the bolder inspector, the MCP server inside `zerolith dev`, the docs MCP, the inspector verified in a packaged Electron build, `zerolith migrate`, the `https://` proxy, and the musl binary.
5. zero-query's retirement behind its gates: the WebRTC decision, the migration guide, then the deprecation and the archives.

Alongside, as they are ready: the per-row work, which changes no signature: the keyed entry in this repository, pinned to `1.13.0`, passes the benchmark's checks, and js-framework-benchmark, which merged the entry on 2026-11-14 at 1.10.0, takes a newer release through a pull request there, by hand, once creating 10,000 rows, memory, and first paint have moved. The [benchmarks](../benchmarks/README.md), measured again with every release, show where the entry stands; its gap to the vanilla entry is nearly all script, in the operations that create rows. A binding now holds its signal and its part without a closure, an owner keeps what it owns without an array, a binding that is its element's only child adds no marker, so a row holds the vanilla entry's nodes, and a row's text and event handlers are written with no part of their own; the memory that remains above it is the objects a row's live values cost, and a change that measures slower is dropped, since speed comes first. `@` event bindings stay listeners on their own elements, with standard event semantics: a build that added no listener at all, the most delegating them to the root could save, measured within noise of one that does. The reviews of the other packages, each through an RFC of its own, starting with `@zerolith/router`'s typed links without the instance, whose module closes an import loop through the route table today, and with `@zerolith/forms` and `@zerolith/client`, which the fullstack example exercises; what a review finds lands as an addition, or through the deprecation cycle toward a major.

## 1.0

1.0.0 shipped on 2026-11-05 with all of these. The [support policy](policy/support.md) says how long the line gets fixes.

- [x] The API of the core, templates, and router is frozen through an RFC: [RFC 0003](https://github.com/molexxxx/zerolith/issues/7), accepted on 2026-11-05 without the seven-day final comment period, which the project lead waived since the project had no users beyond its author yet.
- [x] The docs site is live at a permanent address, https://zerolith.dev/, built with zerolith itself, and every diagnostic code's page resolves there.
- [x] A production site runs on zerolith, served buildless with an import map and integrity hashes, with a Lighthouse budget enforced in CI: [media.molex.cloud](https://media.molex.cloud/), the molexMedia website, since 2026-11-04.
- [x] A keyed entry is submitted to js-framework-benchmark, with the core inside its 10.5 kB compressed budget: [pull request 2146](https://github.com/krausest/js-framework-benchmark/pull/2146), opened 2026-11-04 at `0.1.0-alpha.9`, moved to `0.1.0-alpha.10` the same day, and merged on 2026-11-14 at 1.10.0. The public results show the version pinned in that repository when a round runs, so a release moves the pin there by a pull request.
- [x] Every npm package publishes through trusted publishing with provenance, and the canary channel runs.
- [x] The test suite passes unbundled under a CSP without `unsafe-eval` and bundled with Vite.
- [x] Every docs example is a test, so a broken example fails CI.
- [x] Every public export is documented; the docs build fails on an undocumented one.

## Runtime

- [x] Signals: `signal`, `computed`, `effect`, `batch`, `untracked`, `scope`, and `resource`, on the TC39 vocabulary.
- [x] `html` and `css` tagged templates, keyed `each`, `when`, refs, and scoped styles.
- [x] A multi-way `match(value, cases, otherwise)` and `keyed(key, view)`, on the code `when` uses.
- [x] An `svg` tagged template for what an `<svg>` element holds when a component or a list's row creates it, prepared, linted, server-rendered, and hydrated as `html` is.
- [x] Scoped styles from a stylesheet of their own, `import card from "./card.css?scoped"`, the same value a `css` literal gives, keyed to the file's path so the server and the browser agree on it and an edit replaces the rules in place, in the command line, the Vite plugin, and Vitest.
- [x] Fine-grained rendering with no virtual DOM, under Trusted Types and a strict CSP.
- [x] Server rendering to strings and hydration with mismatch repair and reporting.
- [x] Coded diagnostics with a cause, a fix, and a page per code, with warnings printed to the console in development while no listener takes them.
- [ ] Diagnostics that point and suggest: a `location` with the source position or the page node the diagnostic is about, and a `suggestion` graded by how safely a tool can apply it, added to `Diagnostic` when the first emitter fills them; the fields left the 1.0 surface until then, since no emitter filled them.
- [x] Custom elements with attributes and properties as signals (`zerolith/element`).
- [ ] Custom element `children` followed through every move. An element that moves follows a list in its tag where its view binds `children` whole in one place. Still open: a child that is out of the page as the element moves counts as removed, even when the view's own second binding or a script took it out; nodes a script or a list left in the element when it disconnects become `children` on the next connect; and a view that renders `children` again while connected, or a list that changes while the element is out of the page, loses or strands rows.
- [x] JSX as an alternative spelling of `html`.
- [x] Mounting by element or CSS selector, and with a function that returns the view, called inside the root's owner so components own their cleanups.
- [x] Templates prepared ahead of time by a build tool, with the scanner left out of the bundle.
- [x] Keyed lists that create, append, replace, remove, and clear rows without the general diff, exchange two rows by moving only those two, keep matching rows at both ends without diffing them, update rows that keep their places without a set of keys, render template rows without markers, and create a row's index signal only for a row function that takes one.
- [x] Templates cloned from a copy prepared once in the page's document, with bindings located by path and text bindings filling a text node the copy already holds; a template with a custom element or an element that fetches is imported on each use instead.
- [x] Bindings as reactions of their own that hold their signal and their part, without an effect function and its closure each.
- [x] No marker where a binding is its element's only child, so a row holds the nodes of hand-written DOM code, and owners that keep their children without an array.
- [x] A row of `each` bound as it is created, in the order its values are written: text and event handlers go to their nodes with no part, the row needs no instance and no closure around it, the list keeps no map of its rows, and an update's new keys are checked against the rows it keeps without a set of the kept keys. A row whose view throws is taken out again, with the rows the same update made before it.
- [ ] Fewer objects for a row's live values, for the per-row memory that remains above hand-written DOM code.
- [ ] Streaming server rendering.
- [ ] Islands as a public API: server-rendered pages that hydrate only their interactive parts. The docs search already runs this way.
- [ ] Form-associated custom elements through `ElementInternals`.
- [ ] Attribute checking inside `html` templates through template literal types, as a bounded experiment. JSX checks the `prop:`, `on:`, and `bool:` namespaces and `ref` against the element.

## Router

- [x] A typed route table with lazy views, loaders, head metadata, and scroll restoration.
- [x] A server entry with head rendering and embedded route data that the browser reuses.
- [x] An `observe` hook for navigation start, commit, error, and cancel.
- [x] Head metadata applied as a whole on every commit, with router-level defaults and a head for the fallback.
- [x] A navigation to the URL of the page shown keeps the page.
- [x] `href()` refuses a route name the table does not hold with a coded error.
- [ ] Generated route declarations for large route tables, where inference slows type checking.
- [ ] View-stack routing for desktop applications: history, kept-alive views, and full-screen views.

## Data and forms

- [x] `@zerolith/client`: types and a route table generated from OpenAPI 3.x, checked calls, problems as errors, and a message port transport.
- [x] `@zerolith/forms`: native forms enhanced with `fetch`, RFC 9457 problems with a `fields` map, and Standard Schema validation shared with the server.
- [ ] An in-process transport that calls a handler directly, for tests.
- [ ] Before 2.0 freezes the message port shapes again: whether the port carries HTTP semantics, as it has since 1.0.1, when a HEAD answer lost its body; a tag per transport in each message in place of a counter per module; a `close()` that removes the transport's listener; pending calls rejected when the port closes; one problem reader shared by `@zerolith/client` and `@zerolith/forms`; and one predicate for JSON media types shared by the generator and the client.
- [ ] Signals the server pushes over Server-Sent Events, resuming from `Last-Event-ID` after a reconnect.
- [ ] WebSocket for two-way and binary traffic, and WebTransport behind feature detection.

## Application utilities

The everyday helpers applications otherwise write by hand, each with one form, full types, a diagnostic code where it can fail, examples that run as tests, and coverage in the Agent Skill. They add to the API rather than change it, so they arrive in minor versions after 1.0.

- [x] `@zerolith/state`: a signal kept in storage and in step across tabs, undo and redo for a signal, debounced and throttled signals, and a selector that tells only the rows whose selection changed.
- [x] `@zerolith/browser`: the page as signals, such as online status, visibility, an element's size and whether it is in view, and the window size.
- [x] Retry with backoff and a timeout for `resource`.
- [x] A plain fetch client in `@zerolith/client` for backends without an OpenAPI document: `createHttpClient`, with a base URL it keeps every request under, headers, JSON in and out, problems as errors, and the timeouts and fetch settings it shares with the typed client.
- [ ] Query parameters in `@zerolith/client` written as the document declares them: the route table records each parameter's `style` and `explode`, and a call writes form, form without explode, `spaceDelimited`, `pipeDelimited`, and `deepObject` accordingly, with JSON only for a parameter declared with `content`.
- [x] A `store` in `@zerolith/state` for nested objects and lists edited in place, as `const [board, setBoard] = store({ rows: [] })` with `setBoard("rows", 3, "label", "renamed")`, so one edit wakes only what reads that field. A signal per row field lets an update do no work in the list, and the store gives nested data the same without the signals written by hand. It keeps its costs away from code that does not ask for them: it lives in `@zerolith/state`, so the core's size and hot paths do not change; a field becomes a signal only the first time a binding, an effect, or a `computed` reads it, so a read outside them is one property lookup and creates nothing; each object's wrapper is made on first access and cached, so `board.rows[3] === board.rows[3]`; Maps, Sets, class instances, and frozen objects stay plain values and are never wrapped; and writes go only through the setter, never by assigning to a field, so a change is always visible where it is made. `reconcile(data, key)` merges data the server sends again whole and writes only the fields that changed, and `snapshot` gives a plain copy for code that wants ordinary objects. `each` over `board.rows` keys rows as it does now, and an edit reaches a row through the field's own signal with no list walk. It ships only when no operation of the keyed table written with it measures slower than the array-replacing table beyond noise. Measured on 2026-11-13 in js-framework-benchmark's own runner on a desktop held to one core group, the table written with it scored within noise of the array-replacing table on every operation, so it shipped, and the benchmark entry keeps the array.
- [x] Context: a value provided to every component created inside a function, read with no prop passed through each level, as `const Theme = context("light")`, `Theme.provide("dark", () => Page())`, and `Theme.read()`, so per-request data on the server has a place that is not a module-level signal shared by every request. It lives in the core, beside `scope` and `onDispose`, because what a component creates later, the rows `each` adds, the branches `when` shows, effects, computed values, and the router's pages, must run with the values provided where it was created, and only the core runs them. An application that provides nothing pays one check as each of those is created and runs; one that does records the values for each in a `WeakMap`, and reading walks the values provided around the running code.
- [x] An error boundary: a part of a view that shows a fallback when what it holds throws while rendering or updating, as `` boundary(() => Chart(data), (error, retry) => html`<p>The chart could not be drawn.</p>`) ``, the way the router's `failed` view does for a page and `zerolith/element` does for an element's content. A throw while the content renders, or from a binding, effect, row, or branch it created as that runs, goes to the fallback in place of the code that caused the run, logged with `console.error`, and reported as `boundary_caught`; `retry` renders the content again, and on the server the fallback is rendered. It costs a `try` around its own render, and a record for each binding and effect created inside it, which the core already keeps for context; nothing changes outside a boundary.
- [ ] Enter and leave transitions for `when` and `each` that follow the reduced-motion preference.
- [x] Router guards that can hold a navigation, such as for unsaved changes, and a hash mode for hosts with no fallback to `index.html`: `router.guard(check)` and `createRouter(routes, { hash: true })`.

## Build path

See the [Vite guide](guide/vite.md).

- [x] `@zerolith/vite`: JSX lowering, `?scoped` stylesheets through Vite's own CSS pipeline, hot replacement that keeps named signals, development warnings, and a production check against development modules, with `hot: false` for test runners.
- [x] The template prepare pass in `vite build` and in `zerolith build`, held to one output by a shared fixture.
- [x] A size budget for the core, bundled and as an import map loads its modules, and for a built example, enforced in CI.
- [x] Production builds of every package a page loads, minified one module at a time with a source map to the TypeScript source, and the readable build under the `development` condition.
- [x] Static hoisting of templates with no bindings.
- [x] A check that fails a client build when a lazy route view or a compiled locale is also imported statically, which would merge it into the importing chunk, in `vite build` and in `zerolith build`.
- [x] The Vite plugin, the inspector, and `zerolith build` require the `zerolith` of their own version, which they share `zerolith/internal` with, and stop with `package_version_mismatch` when they meet another.
- [ ] Adapters for Rolldown, esbuild, Rspack, and webpack, each as it is asked for.
- [ ] Module workers in `zerolith build` and its `--unbundled` output: a worker started with `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })` built with its imports, and in the unbundled output given addresses that carry their hash, since an import map does not reach a worker.

## Command line

See the [command line guide](guide/command-line.md).

- [x] `new`, `dev`, `serve`, `build`, `preview`, `skill`, `importmap`, and `doctor`.
- [x] `dev` and `build` serve and write TypeScript and JSX through oxc with no other tool.
- [x] `@zerolith/cli` on npm with prebuilt binaries for Linux, macOS, and Windows on x64 and arm64, and the crate on crates.io.
- [x] `doctor` reports the same template warnings as the Vite plugin.
- [x] `build` bundles with Rolldown and lightningcss compiled in: minified chunks with hashed names, lazy routes and locales split out, one stylesheet lowered for the supported browsers, assets copied under hashed names, a base path, and the same passes as the Vite plugin; `--unbundled` keeps the import map output.
- [x] `dev` resolves packages from `node_modules` with the build's resolver, so a page needs no import map, and serves stylesheets, JSON, and other files imported from code, `PUBLIC_` variables from `.env` files, and the public folder, as `build` does.
- [x] `build --unbundled` serves a module's imports of stylesheets, `?scoped` stylesheets, JSON, assets, `?url`, and `?raw` through small modules written next to the files, as `dev` does.
- [x] `preview` serves a build's output as a static host would.
- [x] `new` writes a starter in the brand style: TSX on the command line by default, asking for the language, Vite, and the inspector, with a browser test, a README on deploying, and the dependencies installed.
- [x] `new --example fullstack` writes the fullstack example as a project of its own, an app with its Node backend, with tests of both and a README on developing with two processes and on deploying. The example is now Harbor, a team's projects and tasks, which shows how a larger application is put together: sessions, shared types and validation, a typed client, live updates, and a lazy route.
- [x] `new` writes the zerolith skill for coding agents into `.agents/skills` and `.claude/skills` for its version, `skill` writes or updates it in any project, and `doctor` reports a copy written for another version.
- [x] `create-zerolith`, the package `npm create zerolith` runs: it runs `zerolith new` from the command line of its own version and holds no template.
- [x] A global `zerolith` hands a command to the project's own copy, as Angular's `ng` does, for every command but `new` and any the project's copy is older than, and `upgrade` with the newer of the two copies.
- [x] `add` lists zerolith packages at the version a project is on, and `upgrade` moves every one it lists to one version together, each through the project's own package manager, with the packages vendored again for a page behind an import map.
- [x] A proxy from `dev`, `serve`, and `preview` to backends, streaming bodies and joining WebSocket connections, a base path for all three and the router, and `zerolith.json` for the settings they share, with a schema.
- [x] `dev`, `serve`, and `preview` start the backend a proxy rule names, as `"run": "npm run api"` beside its target, and stop it with themselves, so one command runs an app and its backend; `--no-backends` leaves it to you.
- [ ] A proxy to `https://` backends.
- [ ] `zerolith migrate`, with codemods between versions.
- [ ] A musl binary for Alpine and other musl distributions.

## Dev tools and testing

- [x] The in-page inspector: every signal, computed value, and effect with its observers and value, the mounted roots, and the diagnostics feed, from any host including `file://`.
- [x] Render and signal tracks in Chrome's Performance panel.
- [x] Chrome DevTools workspace support from `zerolith dev`.
- [x] `@zerolith/test`: mount with cleanup, a view or a function that returns one, settle, hydration mismatches, and accessibility issues.
- [x] Starters whose Vitest config takes the zerolith plugin without hot replacement, so tests read JSX and `?scoped` stylesheets as the app does.
- [ ] A bolder, more useful inspector: a component tree, search and filters, editing a writable signal's value, each signal's sources and dependents, a log of what each update changed and re-ran, an element picker that finds the part of the view behind an element, the router's state, and diagnostics linked to their pages.
- [ ] The same hook served to agents through an MCP server in `zerolith dev`, with the configuration for common agents written by `zerolith new`.
- [ ] A thin browser extension panel over the same hook.
- [ ] The inspector verified in a packaged Electron build.

## Accessibility, i18n, and observability

- [x] `@zerolith/a11y`: focus trap, roving tabindex, inert outside an element, live announcer, focus origin, visually hidden styles, and media query signals.
- [x] Warnings for images without alt text, unnamed buttons, and untitled frames.
- [x] `@zerolith/i18n`: locale negotiation, direction, `Intl` formatters, and MessageFormat 2 catalogs compiled to typed modules.
- [x] `@zerolith/otel`: navigation, hydration, and request spans through `@opentelemetry/api`.
- [ ] An accessibility audit of the rendered page while developing.
- [ ] An import path for existing MessageFormat 1 catalogs.
- [ ] An accessibility conformance report for the first-party packages.

## Docs

- [x] Guides whose examples are tests, a reference generated from the source, and search built with zerolith.
- [x] A Markdown twin of every page, indexed by `llms.txt` and `llms-full.txt`.
- [x] A page for every diagnostic code.
- [x] The site on GitHub Pages at [zerolith.dev](https://zerolith.dev/), deployed by each release from the commit it published, and by hand from `main` when only the site changes.
- [x] Links that work on GitHub and on the site alike: pages link each other by file, the docs build checks every link, and a test checks every relative link in the repository's Markdown.
- [x] A home page that runs a counter and measures its DOM updates, an eleven-step tutorial whose every file is a test, and a playground that runs zerolith in a sandboxed frame and shares code through a link.
- [x] The site as a single-page application on `@zerolith/router`: every page prerendered for a first load and for readers without JavaScript, links that load the next page without a reload, and each page's islands started when it commits and stopped when the reader leaves.
- [x] Code colored by the brand's code tokens, reading `html` and `css` templates and JSX as markup and styles, on the site and in the playground, with each name keeping one color across a page.
- [x] Playground examples that render as finished interface in the brand, with a preview that waits for the brand's fonts.
- [x] Wheel scrolling that glides on a mouse or trackpad and keeps the router's positions and history, with touch, keyboard, and reduced motion left native.
- [x] A domain of the project's own: the site moved to [zerolith.dev](https://zerolith.dev/) on 2026-11-01, and the GitHub Pages address redirects to it page for page, so the diagnostic links of every earlier version keep working.
- [x] Checks that hold the docs to the code: the roadmap names the version the packages carry and the benchmark's pin, every import in a Markdown sample names an export its module has, every command-line flag the docs write exists, every flag is documented under its command, and the text keeps to American spelling, regular dashes, and no horizontal rules.
- [x] A versioned site: the newest stable release at the root and a newer pre-release under `/next/`, each built from its own release, with a switch in the header between them and the root pointing at the diagnostic pages only the pre-release has, so a 2.0 alpha's docs publish without replacing the stable docs.
- [x] An example on the home page and in the playground for each major package, kept current as features land. The playground covers the core with its `store`, `context`, and error boundary, `zerolith/element`, the router, forms, the typed client, state, browser, i18n, and a11y, and the home page's tour has a tab for each of those packages.
- [ ] A versioned API manifest that feeds the agent index and editor tooling.
- [ ] Type-checked code samples on every page.
- [ ] A spell checker and a prose linter in CI, beyond the style rules the docs checks hold the text to.
- [ ] A VS Code extension for templates, generated from the manifest.
- [x] Which to use, in the signals guide, with what each costs on an update: a `signal` for one value, which updates the bindings that read it; a `computed` for a value derived from others, cached and recomputed only when an input changes; a signal of an array with `each` for a list replaced whole, as from a fetch, which costs one key comparison per row and touches nodes only where rows changed; a signal per changing field in each row, set in one `batch`, for a list edited a row at a time, which touches only the edited fields and measured less than half the script of rebuilding the array for 100 of 1,000 rows; a store for nested data edited in place; `selector` for which row is selected, which updates two rows whatever the list's length; and `reconcile` into a store for data the server sends again whole. Beside it, a table from the names other libraries give these ideas, such as memos, stores, and refs, to zerolith's.

## Coding agents

- [x] An `AGENTS.md` in this repository and in every project `zerolith new` writes.
- [x] The zerolith Agent Skill, with every guide and every diagnostic code as a reference, generated from the guides and checked by a test, written into every new project for its version by `zerolith new` and kept current by `zerolith skill`.
- [ ] An interface skill for building accessible, well-made UI with zerolith, its platform guidance regenerated from web platform data at each release so it stays current.
- [ ] An MCP server for the docs.
- [ ] An MCP server inside the dev server that exposes the reactive graph, with a read-only mode.
- [ ] A public eval suite that measures whether the in-repo context helps agents, published with its method. No claim about agent results appears before it.

## Adoption

- [x] The first production site, [media.molex.cloud](https://media.molex.cloud/), moved onto zerolith on 2026-11-04, served buildless.
- [ ] An Electron desktop application adopts zerolith view by view: custom elements inside its existing React tree, the typed client over its IPC bridge, and state bridged to signals.
- [ ] A showcase of applications built with zerolith, and named design partners.
- [x] zero-query, the predecessor, is in maintenance since 2026-11-04: security and correctness fixes only, as its README and its VS Code extension's say.
- [ ] zero-query retires once its three gates hold: this 1.0, the WebRTC decision, and its dependents settled.

## Project and supply chain

- [x] Governance, a security policy, a support policy sized to one maintainer, with 24-month windows once there are two, release and versioning policies, and the RFC process, whose seven-day final comment period applies once there is a second maintainer or an outside contributor.
- [x] A code of conduct, a contributing guide, issue forms, a pull request template, and code owners.
- [x] SHA-pinned workflows, OpenSSF Scorecard, a CycloneDX SBOM, and provenance on every published package.
- [x] A check of the crate's dependencies against the RustSec advisory database in CI, through cargo-deny.
- [x] A check of the npm dependencies against the advisory database and their registry signatures in CI, through `npm audit` and `npm audit signatures`, with Dependabot alerts on. An advisory fails the check unless `.github/audit-exceptions.json` lets it through with the reason it cannot reach a user and a review day, past which it fails again.
- [x] Private vulnerability reporting and secret scanning with push protection.
- [x] One version across every package and the crate, set by a script and checked by a test, and a dry run of the release workflow before each publish.
- [x] GitHub releases created by the release workflow, with the version's changelog section and the SBOM attached.
- [x] Trusted publishing for every npm package since `0.1.0-alpha.4` and for the crate on crates.io, with no registry token stored anywhere.
- [x] Nightly canary releases of every npm package under the `canary` dist-tag, when the code changed since the last.
- [x] CodeQL analysis of the TypeScript, the Rust, and the workflows on every push, which fails the build on any finding.
- [x] A coverage floor in CI for every package but the launchers of the command line and of `create-zerolith`, which are tested as the processes they run as: each package's lines, statements, functions, and branches stay within a point or two items of their coverage on 2026-11-01, and a floor rises when the coverage does.
- [x] Every project `zerolith new` writes, each template on the command line, buildless, and on Vite, and each example, installed from packages packed from the checkout and checked by its own `npm run check` in CI.
- [x] The npm the release workflow publishes with, installed from a lockfile so it is pinned by hash.
- [x] Randomized-input tests, through fast-check and proptest, of the URL rule both renderers share, server rendering read back by the browser's parser, the client generator and the i18n compiler against code a name could inject, and the command line's percent decoding, source positions, and transforms.
- [ ] The OpenSSF Best Practices badge, passing and then silver.
- [ ] A trademark search for the name.

## Community

- [x] The RFC process and contributing guide.
- [ ] A contributor ladder, and a second maintainer with release rights.
- [ ] An adapter contract and a directory for third-party packages.
- [ ] Sponsorship with a line for funding ecosystem work.

## Not planned

- **A required compiler.** The bundler and the command line optimize; plain files always run.
- **WebRTC in the core.** A separate package may follow later.
- **Coupling to a particular backend.** zerolith talks to servers over plain HTTP.
- **Control-flow elements such as `<For>` and `<Show>`.** `each` and `when` stay functions, so JSX and `html` templates share one vocabulary.
- **Plain functions as reactive bindings.** `computed` is the one way to derive a value, cached, and `when` refuses a function as its condition.
- **Assignment to a store's fields.** A store changes only through its setter, so every change is visible where it is made.
- **A portal.** `render` into another element, or a native `<dialog>`, covers what one is for.
