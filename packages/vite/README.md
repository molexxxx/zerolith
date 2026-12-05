# @zerolith/vite

The Vite plugin for zerolith, for projects that use [Vite](https://vite.dev). A zerolith project does not need Vite: `zerolith dev` and `zerolith build` from `@zerolith/cli` serve and bundle it on their own, with the same passes this plugin runs. zerolith also runs under Vite with no plugin: the packages are plain ES modules, and Vite's default `development` condition selects the diagnostic build and the inspector in development. The plugin adds what a build step makes possible.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { zerolith } from "@zerolith/vite";

export default defineConfig({
    plugins: [zerolith()]
});
```

- **JSX.** `.jsx` and `.tsx` files are lowered to the `html` calls they stand for, and to `svg` calls for SVG shapes, so nothing from JSX reaches the browser. `jsx: false` leaves them to Vite.
- **Scoped stylesheets.** `import card from "./card.css?scoped"` gives the styles a `css` literal gives, from the file as Vite's CSS pipeline processes it, and an edit to the file replaces its rules in place.
- **Hot replacement that understands components.** In development, exported components become stable proxies to their latest version, `render` and `hydrate` roots render again after an edit, and named signals keep their values. `hot: false` leaves it out, as a test runner wants: Vitest takes `zerolith({ hot: false })` for JSX and `?scoped` stylesheets.
- **Warnings at transform time** for a frozen `${signal.get()}` read in a template, a component bound as content without being called, and images, buttons, and frames without an accessible name, each with a diagnostic code. `lint: false` turns them off.
- **Templates prepared at build time.** `vite build` scans every `html` and `svg` literal ahead of time, so the browser binds templates without scanning them and the scanner leaves the bundle, and a template with no bindings is created once at module scope. A module that uses `html` or `svg` other than as a template tag, or re-exports it, fails the build at that line. `prepare: false` keeps the scanner.
- **Build checks.** A client build fails when a view loaded with the router's `lazy()`, or a locale of a compiled message index, is also imported statically, which would merge it into the importing chunk. A build in production mode also fails when the development build of a zerolith package reached the output.

The guide is on the [docs site](https://zerolith.dev/guide/vite/).

Install with `npm install --save-dev @zerolith/vite`, at the version of `zerolith` the project uses, which `npx zerolith add vite` does in a project that has the command line: the two share the `zerolith/internal` entry, and the plugin stops with `package_version_mismatch` on any other version. The API is frozen at 1.0: a breaking change comes only in a major, after a deprecation notice, and the [support policy](https://github.com/molexxxx/zerolith/blob/main/docs/policy/support.md) says how long a line gets fixes.

## Documentation

- The [Vite guide](https://zerolith.dev/guide/vite/) explains it with examples that run as tests.
- The [reference](https://zerolith.dev/reference/zerolith-vite/) lists every export, generated from the source.
- New to zerolith? The [tutorial](https://zerolith.dev/learn/) builds an app step by step, and the [playground](https://zerolith.dev/playground/) runs code in the browser.

## License

Apache-2.0. See `LICENSE`.
