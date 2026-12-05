<!-- Generated from docs/guide/vite.md by npm run skills. Edit the guide, then regenerate. -->

# Vite

[Vite](https://vite.dev) is a separate tool from the wider JavaScript ecosystem, run with Node, that does two jobs for a web project: a development server that serves the source files to the browser while you work and updates the page as you edit, and a production build that bundles and minifies them. Many frameworks are built on it.

> [!NOTE]
> A zerolith project does not need Vite. `zerolith dev` and `zerolith build` in the [command line](command-line.md) do both jobs, and the build runs Rolldown, the bundler Vite itself uses. This guide is for a project that already uses Vite, or that wants a Vite plugin such as Tailwind's.

zerolith runs under Vite without a plugin. The packages are plain ES modules, and Vite's default `development` condition selects the readable build with diagnostic text and the inspector while developing and the lean, minified build for production. The zerolith plugin adds the rest:

| The plugin adds | Where |
| --- | --- |
| Hot replacement that swaps components in place and keeps named signals | The dev server |
| JSX lowered to `html` calls, or `svg` calls for SVG shapes | Both |
| Stylesheets imported with `?scoped`, through Vite's own CSS pipeline, with edits applied in place | Both |
| Warnings for frozen reads and accessibility defects in templates | The dev server |
| The template prepare pass, which drops the scanner from the bundle | `vite build` |
| Checks that the production build of the core was used and that lazy modules stayed apart | `vite build` |

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { zerolith } from "@zerolith/vite";

export default defineConfig({
    plugins: [zerolith()]
});
```

| Option | Default | What it does |
| --- | --- | --- |
| `include` | JavaScript and TypeScript modules | The module ids to rewrite, tested with path separators normalized to `/` |
| `exclude` | Anything under `node_modules` | The ids to leave alone even when `include` matches |
| `jsx` | `true` | Lowers JSX in `.jsx` and `.tsx` files; `false` leaves it to Vite's own transform |
| `hot` | `true`, and `false` under Vitest | Rewrites modules for hot replacement in the dev server; an edit whose new view throws leaves the old view on the page and reports the error, and an old view whose cleanup throws still gives way to the new one, with that error reported too |
| `lint` | `true` | Warns about frozen reads and accessibility defects in templates |
| `prepare` | `true` | Runs the template prepare pass in `vite build` |

> [!IMPORTANT]
> The plugin and `zerolith` are released together and share the `zerolith/internal` entry, so install them at one version. The plugin declares that exact version of `zerolith` as a peer dependency, so npm refuses an installation that mixes versions, and it stops with `package_version_mismatch` if it meets another anyway.

## What an edit does

Vite can only apply an update in place when some module on the way to the entry accepts it; otherwise it reloads the page. The plugin makes every module that exports a component or mounts a root accept its own updates, and keeps the rest of the page consistent in three steps:

1. Every exported function whose name starts with a capital letter is treated as a component. The export becomes a proxy that forwards to the latest version of the function, so modules that imported it, and are not run again, keep calling current code.
2. Calls to `render` and `hydrate` imported from `zerolith` are recorded together with the expression they rendered, so each root can be rendered again.
3. When a module changes, the values of all named signals are saved just before Vite replaces it. The new version runs, its components register again, every recorded root renders again, and the saved values flow into the signals created during that render that carry the same names. Whatever nothing claimed is dropped.

A component module goes in like this:

```js
import { Counter } from "./counter.js";

export function App()
{
    return Counter();
}
```

and comes out like this in development:

```js wide
import * as __zl$ from "@zerolith/vite/runtime"; var App = __zl$.component(import.meta.hot, "App", App$); import { Counter } from "./counter.js";

function App$()
{
    return Counter();
}
export { App };
if (import.meta.hot) { import.meta.hot.dispose(__zl$.save); import.meta.hot.accept(__zl$.accept); }
```

The function declaration keeps its hoisting because the registration runs first and the renamed function is already defined, and no line moves, so stack traces still point at the file you wrote.

## What survives an edit

| State | After an edit |
| --- | --- |
| A named signal, `signal(0, { name: "draft" })`, at module level or in a component | Keeps its value through the render, as it survives a reload under `zerolith dev` |
| Module-level state in a module outside the chain from the edited module to the one that accepted the update | Kept, since Vite runs only that chain again |
| The scroll position, open dev tools, and everything else a reload would discard | Kept |
| An unnamed signal in a component | Created again when the root renders again |
| An unnamed module-level signal in the edited module | Starts over |
| A stylesheet imported with `?scoped` | Its rules change in place; no module runs again, and every element keeps its class |

> [!TIP]
> Give state a name when it should outlive an edit; the name also labels it in the inspector.

## What the plugin leaves alone

- Production builds. The development rewrite applies only to the dev server; `vite build` gets the prepare pass and the output checks described below.
- Server-side transforms, classes, lowercase functions, anonymous default exports, and `render` reached through anything other than the binding imported from `zerolith`. An aliased import such as `import { render as mount }` is followed; a `render` stored in a variable first is not, and neither is a `render` whose view expression awaits, such as `render(await page(), "#app")`.
- Modules under `node_modules`, unless `include` and `exclude` say otherwise.

The plugin also keeps `zerolith` and the packages built on its signals, `@zerolith/router`, `@zerolith/forms`, `@zerolith/client`, `@zerolith/a11y`, `@zerolith/state`, `@zerolith/browser`, `@zerolith/i18n`, and `@zerolith/devtools`, with its own runtime, out of Vite's dependency pre-bundling, so the application and the plugin's runtime share one copy of the framework and the inspector sees every signal.

## Compared with the buildless dev server

`zerolith dev` has no module graph to patch, so it reloads the page on any change and restores named signals afterwards. The plugin does the same restore without the reload. Both read the same `name` option, so an application moves between the two without changing how it keeps state.

## In a production build

### The prepare pass

For `vite build`, the plugin runs the template prepare pass ahead of every other transform:

- Each `html` and `svg` literal is scanned at build time with the same scanner the runtime uses, and the module registers the markup and the part table next to the literal through `prepared`, so the browser parses the static markup once and binds the template without scanning it. A build for the browser leaves the literal's own text out, since the browser builds the template from the markup, so the bundle carries each template's text once; a server build keeps it, as zerolith can stay outside a server bundle with its scanner.
- A template the scanner refuses is a build error at the literal, instead of an exception in the browser.
- A template with no bindings goes one step further: its view is created once at module scope, and every render reuses it.
- The scanner then leaves the bundle: the core's scanner module is replaced by one that reports `template_not_prepared`, which only a template the build never saw would hit.

> [!WARNING]
> `html` must reach the pass as a tag. A module that declares or passes `html` around as a value, or re-exports it from zerolith, fails the build at that line, because a template tagged through it would reach the browser unprepared. Import `html` from zerolith in each module that uses it, and import it statically: a template tagged by `html` from a dynamic `import("zerolith")` is never seen by the pass and reports `template_not_prepared` when it renders. `prepare: false` keeps the scanner and leaves the literals alone.

### Output checks

A module of the development build of a zerolith package, anything under the package's `dist/` folder that is not under `dist/production/`, in `zerolith` or any `@zerolith/*` package published with the split, that reaches a build in production mode fails the build with the package and the module that leaked. It means the `production` export condition did not apply, through a `resolve.conditions` override or an alias; `@zerolith/devtools` is the usual case, since `development` maps it to the inspector and `default` to a no-op. The size of this repository's tasks example, built for production, is measured in CI next to the core's budget, so the built path is held to a number the same way the runtime is.

Every client build also keeps lazy modules apart. A view declared with `lazy()` from `@zerolith/router`, and a locale module of a message index compiled by `zerolith-i18n`, are meant to load as chunks of their own; when another module imports one of them statically as well, the bundler puts it in the importing chunk, so the build fails with `lazy_module_not_split`, naming the module and every static importer. A type-only import, `import type`, is erased before bundling and does not count. Server builds are not checked, since a server bundle has no chunks to keep apart.

## JSX

Ahead of every other transform, the plugin lowers each JSX expression in a `.jsx` or `.tsx` file to the `html` call it stands for: elements become template markup, the `prop:`, `on:`, and `bool:` namespaces become the other binding forms, and a tag that does not start with a lowercase letter, as `<Card>`, `<ui.Card>`, or `<_Row>`, becomes a component call with a `children` prop, as React reads tags. The lowered module keeps its line count, and nothing from JSX reaches the browser. `zerolith/jsx-runtime` exists for the types a `tsconfig` with `"jsxImportSource": "zerolith"` reads, and throws a `jsx_not_lowered` diagnostic if it is ever called. The [templates guide](templates.md) shows the same component in both spellings.

## Development warnings

The runtime cannot tell a frozen read from a deliberate one, and it does not read markup for meaning, so the plugin checks both as the dev server transforms each module and warns in the terminal, with the file, the position, and a link to the diagnostic's page:

| Code | Means |
| --- | --- |
| `template_frozen_read` | A `.get()` read is bound in a template, the mistake the [introduction](introduction.md#the-one-rule-to-learn-first) calls out first; bind the signal, or `computed(() => ...)` |
| `image_without_alt` | An `<img>` in the template's static markup has no `alt` |
| `button_without_name` | A `<button>` has no content and no `aria-label` |
| `frame_without_title` | An `<iframe>` has no `title` |
| `template_component_uncalled` | A component is bound as content without being called, as `${AddItem}`, which fails when the page renders |

The accessibility codes are the same ones `@zerolith/test` reports at run time, and `zerolith doctor` runs the same checks over a project's sources. The plugin reports them as warnings, so the dev server keeps running, and `lint: false` turns them off. A capitalized name a module imports and binds as content is reported only when the project module it comes from exports a function or a class, through re-exports and `export *`, as `zerolith doctor` and `zerolith lint` report it, so an imported constant such as `${APP_NAME}` is not. `zerolith lint`, which every starter's `npm run check` runs, reports them as errors.
