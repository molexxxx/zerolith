<h1>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/github/readme-header-dark.svg">
  <img alt="zerolith: a web framework built on signals" src="brand/github/readme-header-light.svg">
</picture>
</h1>

<p>
  <a href="https://www.npmjs.com/package/zerolith"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-npm-zerolith.svg" alt="npm"></a>
  <a href="https://crates.io/crates/zerolith"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-crates-zerolith.svg" alt="crates.io"></a>
  <a href="https://github.com/molexxxx/zerolith/actions/workflows/ci.yml"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-ci-zerolith.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-license-zerolith.svg" alt="license"></a>
  <a href="https://zerolith.dev/"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-docs-zerolith.svg" alt="docs"></a>
  <a href="https://github.com/molexxxx/zerolith/commits/main"><img src="https://raw.githubusercontent.com/molexxxx/molexxxx/main/.github/badges/zerolith-last-commit-zerolith.svg" alt="last commit"></a>
</p>

Routing, forms, rendering, and i18n, with clear patterns for you and your agent.

> **1.0.** Every package's API is frozen at 1.0, the core, templates, and router through [RFC 0003](https://github.com/molexxxx/zerolith/issues/7): a breaking change in any package comes only in a major, after the deprecation notice the [versioning policy](docs/policy/versioning.md) describes, and the [support policy](docs/policy/support.md) says how long a line gets fixes. Watch the repository or join the [discussions](https://github.com/molexxxx/zerolith/discussions) to follow along.

zerolith is a standalone frontend framework: fine-grained signals, HTML templates that need no compiler, a typed router, server rendering with hydration, and a command line that develops and builds the application on its own. It talks to any backend over plain HTTP.

```ts
import { computed, html, render, signal } from "zerolith";

function Counter({ start = 0 }: { start?: number })
{
    const count = signal(start);
    const doubled = computed(() => count.get() * 2);
    return html`
        <p>Count: ${count}, doubled: ${doubled}</p>
        <button @click=${() => count.set(count.get() + 1)}>Add one</button>`;
}

render(Counter({ start: 1 }), "#app");
```

Bind the signal, not its value: `${count}` stays live, while `${count.get()}` reads once.

## Getting started

Node 22.18 or newer is required. Write a starter application and run it; nothing has to be installed first:

```sh
npm create zerolith my-app
cd my-app
npm run dev
```

`pnpm create zerolith`, `yarn create zerolith`, and `bun create zerolith` do the same.

The command runs `zerolith new`, which asks a few questions. Enter takes the default, a flag answers a question on the command line, and `--yes` takes every default without asking:

| Choice | Default | Other choices |
| --- | --- | --- |
| Starting point | The starter | `--example fullstack` for an app with its own Node backend |
| Language | TSX | `--template ts`, `--template jsx`, or `--template js` |
| Dev server and build | The zerolith command line | `--vite` for Vite with `@zerolith/vite` |
| Production output | One minified bundle | `--buildless` for the modules behind an import map |
| Inspector | Included | `--no-devtools` |
| Skill for coding agents | Included | `--no-skill` |
| Dependencies | Installed | `--no-install` |

With npm, flags go after `--`, since npm takes a flag for itself otherwise:

```sh
npm create zerolith my-app -- --template ts --yes
```

In the project:

| Command | What it does |
| --- | --- |
| `npm run dev` | Serves the app at the address it prints and reloads it as you edit |
| `npm run build` | Bundles and minifies it into `dist/`, static files for any host or backend |
| `npm run preview` | Serves `dist/` the way a host will, to check the build |
| `npx zerolith add forms` | Adds a zerolith package at the version the project is on |
| `npx zerolith upgrade` | Moves every zerolith package to the newest release together |

The project lists the command line, `@zerolith/cli`, itself, so the npm scripts and `npx zerolith` run the copy that matches its packages, which is also what CI should use. Installed globally with `npm install --global @zerolith/cli`, `zerolith` works anywhere, and inside a project it hands each command to the project's copy. The starter's README covers deploying, environment variables, and when Vite is worth adding, and the [command line guide](docs/guide/command-line.md) has every command and option.

To add zerolith to an existing project, install `@zerolith/cli` as a development dependency and run `npx zerolith add` with the packages you need, as in `npx zerolith add router forms`: it lists `zerolith` and each of them at one version. To work against a backend, the [building and serving guide](docs/guide/deploying.md) covers the dev server's proxy, a base path, and serving the build from a static host, a web server, or the backend itself.

Every night that the code changed, every package is also published under the `canary` tag, built from the main branch: `npx @zerolith/cli@canary new my-app` starts a project on it.

## Why zerolith

- **Clear patterns, coded diagnostics.** Each concept has one documented form, and every runtime error carries a stable code, its cause, and the fix, with a page per code. See [diagnostics](docs/guide/diagnostics.md).
- **Buildless or bundled, same files.** Plain JavaScript and `html` templates run from an import map with no build step, and `zerolith build` bundles the same files into minified, hashed chunks with the Rust command line alone. See the [command line guide](docs/guide/command-line.md).
- **Docs that cannot drift.** Every example in the guides is application code that runs as a test in CI, and the API reference is generated from the source.
- **Ready for coding agents.** `zerolith new` writes an `AGENTS.md` and the zerolith skill, with every guide as a reference, into each project, for the version it installs, so there is nothing to set up; `npx zerolith skill` updates the skill after an upgrade. See [coding agents](docs/guide/agents.md).
- **Dev tools wherever it runs.** The inspector is a plain module, so it works under any dev server, a static server, electron-vite, or `file://`, with no browser extension. See [dev tools](docs/guide/dev-tools.md).

## What works today

Everything below runs and is tested in this repository, and is published under `latest` except what the [changelog](CHANGELOG.md) lists under Unreleased, which ships with the next release.

| Area | Package | What it does |
| --- | --- | --- |
| Core | `zerolith` | Signals, `html` and `css` templates with keyed lists and conditions, scoped styles in a literal or a stylesheet imported with `?scoped`, rendering, hydration, server rendering, custom elements, JSX types, coded diagnostics |
| Routing | `@zerolith/router` | A typed route table, plain anchors, route data, head tags, a base path, and server rendering with embedded route state |
| Forms | `@zerolith/forms` | Native forms enhanced with fetch, pending state, Standard Schema validation, and field errors as RFC 9457 problem details |
| Data | `@zerolith/client` | Types and a route table generated from OpenAPI 3.x, checked calls, a plain client for a backend without one, problems for failures, and a MessagePort transport |
| i18n | `@zerolith/i18n` | Locale negotiation, direction, formatters, and MessageFormat 2 catalogs compiled to typed per-locale modules |
| Accessibility | `@zerolith/a11y` | Focus trap, roving tabindex, live announcer, focus origin, visually hidden text, and preference signals |
| State | `@zerolith/state` | A signal kept in storage and across tabs, undo and redo, debounced and throttled signals, and a selector for rows |
| Browser | `@zerolith/browser` | The page as signals: online, visible, the window's size, an element's size, and whether it is in view |
| Testing | `@zerolith/test` | `mount`, `cleanup`, `settle`, and hydration and accessibility checks |
| Dev tools | `@zerolith/devtools` | The in-page inspector, named signals, and Performance panel tracks |
| Observability | `@zerolith/otel` | OpenTelemetry spans for navigation, hydration, and requests |
| Command line | `@zerolith/cli` | The Rust command line with prebuilt binaries: `new`, `dev` with packages resolved from `node_modules`, a proxy to backends, and a base path, `build`, which bundles and minifies with templates prepared ahead of time, or writes one module as a single script for other sites' pages, `preview`, `skill`, which writes the zerolith skill for coding agents, `importmap` with integrity hashes, and `doctor`, with shared settings in `zerolith.json` |
| Vite | `@zerolith/vite` | For projects on Vite: JSX lowering, `?scoped` stylesheets, hot replacement that keeps named state, transform-time warnings, templates prepared at build time, and a production build check; Vitest uses it for JSX and `?scoped` stylesheets in tests |

Three example applications show it end to end: [notes](examples/notes), plain JavaScript on `zerolith dev` and `zerolith build`; [tasks](examples/tasks), TypeScript with a backend API, a typed client, and compiled messages, developed on Vite and bundled by `zerolith build`; and [fullstack](examples/fullstack), Harbor, a team's projects and tasks under `/app/` with a Node backend that shares its types and validation with the app, signs members in with a session cookie, streams activity live, and serves the build in production.

## Where it's going

The first production site, [media.molex.cloud](https://media.molex.cloud/), runs on zerolith served buildless, and the js-framework-benchmark entry is submitted and measured next to seven popular frameworks in [benchmarks](benchmarks/README.md); what remains before 1.0 is the frozen API for the core, templates, and router, under review in [an RFC](https://github.com/molexxxx/zerolith/issues/7). After 1.0 come the application utilities, signals kept in storage, undo, sensors, retry, and transitions among them, signals the server can push, richer dev tools with an MCP server for agents, and an editor extension. The [roadmap](docs/ROADMAP.md) has the full picture.

## Documentation

- The [docs site](https://zerolith.dev/), rebuilt with every release: [tutorials](https://zerolith.dev/learn/) that each build an app step by step, the guides, a [playground](https://zerolith.dev/playground/) that runs zerolith in the browser, the API reference generated from the source, and a page for every diagnostic code.
- [Guides](docs/guide/index.md), from [application structure](docs/guide/structure.md) and [building and serving](docs/guide/deploying.md) to [testing](docs/guide/testing.md). `npm run docs` builds them into a site with the generated reference.
- The [roadmap](docs/ROADMAP.md), the [changelog](CHANGELOG.md), and the [releases](https://github.com/molexxxx/zerolith/releases) with their SBOMs.
- [Support window and channels](docs/policy/support.md), [releases](docs/policy/releases.md), and [versioning](docs/policy/versioning.md).
- [Brand](brand/README.md): the mark, colors, type, and icons.

## Working on zerolith

To run the examples from a clone or to change zerolith itself, follow [CONTRIBUTING.md](CONTRIBUTING.md): it sets up the packages and the command line, lists the commands that run each example, and lists the checks CI runs. The [notes](examples/notes/README.md) and [tasks](examples/tasks/README.md) READMEs walk through developing, building, and previewing each one.

## Community

- Questions and ideas go to [GitHub Discussions](https://github.com/molexxxx/zerolith/discussions); see [SUPPORT.md](SUPPORT.md).
- Bugs go to [issues](https://github.com/molexxxx/zerolith/issues/new/choose). Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.
- Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Changes to the public API start as an RFC under [GOVERNANCE.md](GOVERNANCE.md).
- Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

[Apache-2.0](LICENSE).
