/**
 * The Vite plugin: the JSX lowering ahead of every other transform,
 * stylesheets imported with `?scoped`, hot module replacement for zerolith
 * applications in development, and the template prepare pass and the
 * checks on build output.
 */
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { type Plugin, parseSync, perEnvironmentState } from "vite";
import { DIAGNOSTIC_URL } from "zerolith";
import { scan } from "zerolith/internal";
import { JsxError, type JsxOutput, lowerJsx } from "./jsx.js";
import type { AstNode } from "./ast.js";
import { type ModuleReader, namesAFunction } from "./exports.js";
import { lintModule, position } from "./lint.js";
import { PrepareError, prepareModule } from "./prepare.js";
import { type SplitImport, splitImports } from "./split.js";
import { type ModuleParser, transformModule } from "./transform.js";
import { checkCoreVersion } from "./version.js";

export type { AstNode, Edit, IdentityMap } from "./ast.js";
export type { JsxOutput } from "./jsx.js";
export { JsxError, lowerJsx } from "./jsx.js";
export type { Finding, LintCode } from "./lint.js";
export { lintModule, position } from "./lint.js";
export type { PrepareOutput, ScannedPart, TemplateScanner } from "./prepare.js";
export { PREPARED_BINDING, PrepareError, TEMPLATE_BINDING, VIEW_BINDING, prepareModule } from "./prepare.js";
export type { SplitImport } from "./split.js";
export { MESSAGES_HEADER, splitImports } from "./split.js";
export type { ModuleParser, ParsedModule, TransformOutput } from "./transform.js";
export { transformModule } from "./transform.js";

/** Options for `zerolith()`. */
export interface ZerolithPluginOptions
{
    /** Module ids to rewrite, tested with path separators normalized to `/`. Defaults to JavaScript and TypeScript modules. */
    include?: RegExp;
    /** Module ids to leave alone even when `include` matches. Defaults to anything under `node_modules`. */
    exclude?: RegExp;
    /** Lowers JSX in `.jsx` and `.tsx` files to `html` calls, and to `svg` calls for SVG shapes. Defaults to true. */
    jsx?: boolean;
    /** Rewrites modules in development so an edited component is replaced in place. Defaults to true, and to false under Vitest, where nothing is edited in place. */
    hot?: boolean;
    /** Warns in the terminal about a `.get()` read bound in a template and about static accessibility defects. Defaults to true. */
    lint?: boolean;
    /** In `vite build`, scans every `html` and `svg` literal ahead of time and drops the scanner from the bundle. Defaults to true. */
    prepare?: boolean;
}

const DEFAULT_INCLUDE = /\.[cm]?[jt]sx?$/;
const DEFAULT_EXCLUDE = /\/node_modules\//;
const JSX_FILES = /\.[jt]sx$/;
/** The core module that imports the scanner; the prepare pass points it at the stand-in that reports an unprepared template. */
const SCANNER_IMPORTER = /[\\/]zerolith[\\/]dist[\\/](?:production[\\/])?template\.js$/;

/** The suffix that imports a stylesheet's rules scoped to a component, as in `import card from "./card.css?scoped"`. */
const SCOPED = "?scoped";
/** The module a stylesheet imported with `?scoped` becomes is this prefix, the file, and `.js`, an ending that keeps Vite's CSS plugins away from it. */
const SCOPED_MODULE = "\0zerolith-scoped:";

/** Packages served as they are so the application and the plugin's runtime share one copy of each. */
const UNOPTIMIZED: readonly string[] = ["zerolith", "zerolith/ssr", "zerolith/element", "zerolith/jsx-runtime", "zerolith/internal", "@zerolith/router", "@zerolith/forms", "@zerolith/client", "@zerolith/a11y", "@zerolith/state", "@zerolith/browser", "@zerolith/i18n", "@zerolith/devtools", "@zerolith/vite/runtime"];

/**
 * The zerolith package a module belongs to, `zerolith` or `@zerolith/<name>` as its own `package.json` names it, so a
 * workspace package linked under another folder name counts, when the module is in the package's development build:
 * under its `dist/` folder but not under `dist/production/`, which the package has, so a package published without the
 * split, or any other package, is never reported. `names` caches the answer by package folder for one build.
 */
function developmentModuleOf(id: string, names: Map<string, string | undefined>): string | undefined
{
    const normalized = id.replace(/\\/g, "/");
    const at = normalized.lastIndexOf("/dist/");
    if (at === -1 || normalized.startsWith("production/", at + "/dist/".length))
    {
        return undefined;
    }
    const folder = normalized.slice(0, at);
    const cached = names.get(folder);
    if (cached !== undefined || names.has(folder))
    {
        return cached;
    }
    let name: string | undefined;
    if (existsSync(resolve(folder, "dist", "production")))
    {
        try
        {
            const manifest = JSON.parse(readFileSync(resolve(folder, "package.json"), "utf8")) as { name?: unknown };
            name = typeof manifest.name === "string" && (manifest.name === "zerolith" || manifest.name.startsWith("@zerolith/")) ? manifest.name : undefined;
        }
        catch
        {
            name = undefined;
        }
    }
    names.set(folder, name);
    return name;
}

const parse: ModuleParser = (filename, code) => parseSync(filename, code, { sourceType: "module", lang: "js" });

/** The modules the component lint follows an import into: what Vite resolves the specifier to, when that is a file of the project rather than a package's or a virtual module. */
function readerOf(context: { resolve: (source: string, importer?: string) => Promise<{ id: string; external?: boolean | "absolute" | "relative" } | null> }): ModuleReader
{
    return {
        resolve: async (specifier, importer) =>
        {
            const found = await context.resolve(specifier, importer);
            const file = found?.id.replace(/[?#].*$/, "");
            if (found === null || file === undefined || (found.external !== undefined && found.external !== false) || file.startsWith("\0") || file.includes("/node_modules/") || !existsSync(file))
            {
                return undefined;
            }
            return file;
        },
        read: (id) => readFile(id, "utf8").catch(() => undefined),
        parse: (id, code, lang) =>
        {
            const parsed = parseSync(id, code, { sourceType: "module", lang });
            return parsed.errors.length > 0 ? undefined : parsed.program.body as AstNode[];
        }
    };
}

/** Parses a JSX file as the extension says, so the lowering sees the tree before any other transform. */
const parseJsx: ModuleParser = (filename, code) => parseSync(filename, code, { sourceType: "module", lang: filename.endsWith(".tsx") ? "tsx" : "jsx" });

/** Parses a module as its extension says, for the passes that run before Vite's own transform. */
function parseFor(id: string): ModuleParser
{
    let lang: "js" | "jsx" | "ts" | "tsx" = "js";
    if (id.endsWith(".tsx"))
    {
        lang = "tsx";
    }
    else if (/\.[cm]?ts$/.test(id))
    {
        lang = "ts";
    }
    else if (id.endsWith(".jsx"))
    {
        lang = "jsx";
    }
    return (filename, code) => parseSync(filename, code, { sourceType: "module", lang });
}

/** A module id as messages show it: relative to the project root, with forward slashes. */
function shown(root: string, id: string): string
{
    return relative(root, id).replaceAll("\\", "/");
}

/** Lowers one file's JSX, turning a refusal into a Vite error with its position. */
function lower(code: string, id: string): JsxOutput | null
{
    return lowerJsx(code, id, parseJsx);
}

/**
 * The first `@import` of a remote stylesheet in `file` or in the local
 * stylesheets it imports, as written, or undefined. A scoped stylesheet
 * cannot load one, so the plugin refuses it as the command line does.
 */
function remoteImport(file: string, seen: Set<string>): string | undefined
{
    if (seen.has(file) || !existsSync(file))
    {
        return undefined;
    }
    seen.add(file);
    const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/@import\s+(?:url\(\s*(["']?)([^"')]*)\1\s*\)|(["'])([^"']*)\3)[^;]*;?/gi))
    {
        const url = match[2] ?? match[4] ?? "";
        if (url.includes("://") || url.startsWith("//") || url.startsWith("data:") || url.startsWith("#"))
        {
            return match[0].trim();
        }
        const found = remoteImport(resolve(dirname(file), url.split(/[?#]/)[0] ?? url), seen);
        if (found !== undefined)
        {
            return found;
        }
    }
    return undefined;
}

/**
 * Creates the plugins. Ahead of every other transform, JSX in `.jsx` and
 * `.tsx` files is lowered to the `html` calls it stands for, or `svg` calls
 * for SVG shapes. A stylesheet
 * imported with `?scoped` becomes a module that hands its rules, as Vite's
 * `?inline` import processes them, to zerolith's `styleFile`, which scopes
 * them as it scopes a `css` literal's; the module accepts its own update,
 * so an edited stylesheet replaces its rules in place. In
 * development each module is rewritten so exported functions with
 * capitalized names become stable proxies, `render` and `hydrate` calls
 * are recorded with the expression they rendered, and a changed module
 * accepts its own update: named signals are saved before the module is
 * replaced, every root renders again, and the saved values flow back into
 * signals created with the same names. The zerolith packages are kept out
 * of dependency pre-bundling. In `vite build` every `html` and `svg` literal is
 * scanned ahead of time and the scanner leaves the bundle. A client build
 * fails when a view loaded with the router's `lazy()`, or a locale module
 * of a compiled message index, is also imported statically, which would
 * put it in the importing chunk, and a build in production mode fails if
 * a module of the development build of the core reached the output, which
 * means the `production` export condition did not apply. Creating the
 * plugin fails with `package_version_mismatch` when the installed zerolith
 * is not the version the plugin was released with.
 */

export function zerolith(options: ZerolithPluginOptions = {}): Plugin[]
{
    checkCoreVersion();
    const include = options.include ?? DEFAULT_INCLUDE;
    const exclude = options.exclude ?? DEFAULT_EXCLUDE;
    let production = false;
    const splitsOf = perEnvironmentState(() => new Map<string, { importer: string; kind: SplitImport["kind"] }>());
    const plugins: Plugin[] = [];
    if (options.jsx !== false)
    {
        plugins.push({
            name: "zerolith:jsx",
            enforce: "pre",
            transform: {
                filter: { id: { include: JSX_FILES, exclude } },
                handler(code, id)
                {
                    if (id.startsWith("\0"))
                    {
                        return null;
                    }
                    try
                    {
                        return lower(code, id);
                    }
                    catch (error)
                    {
                        if (error instanceof JsxError)
                        {
                            const { line, column } = position(code, error.offset);
                            this.error({ message: error.message, pos: error.offset, loc: { file: id, line, column } });
                        }
                        throw error;
                    }
                }
            }
        });
    }
    let projectRoot = process.cwd();
    plugins.push({
        name: "zerolith:scoped",
        enforce: "pre",
        configResolved(config)
        {
            projectRoot = config.root;
        },
        async resolveId(source, importer)
        {
            if (!source.endsWith(SCOPED))
            {
                return null;
            }
            const resolved = await this.resolve(source.slice(0, -SCOPED.length), importer, { skipSelf: true });
            if (resolved === null || resolved.external === true)
            {
                return null;
            }
            if (!resolved.id.endsWith(".css"))
            {
                this.error(`zerolith: ${source} names ${shown(projectRoot, resolved.id)}, and ?scoped applies to a stylesheet, a .css file.`);
            }
            return SCOPED_MODULE + resolved.id + ".js";
        },
        load(id)
        {
            if (!id.startsWith(SCOPED_MODULE))
            {
                return null;
            }
            const file = id.slice(SCOPED_MODULE.length, -".js".length);
            const remote = remoteImport(file, new Set());
            if (remote !== undefined)
            {
                this.error(`zerolith: ${shown(projectRoot, file)}: ${remote} imports a remote stylesheet, which a scoped stylesheet cannot load; link it from index.html or import it from a global stylesheet`);
            }
            return [
                `import { styleFile } from "zerolith/internal";`,
                `import rules from ${JSON.stringify(file + "?inline")};`,
                `export default styleFile(${JSON.stringify(shown(projectRoot, file))}, rules);`,
                `if (import.meta.hot)`,
                `{`,
                `    import.meta.hot.accept();`,
                `}`,
                ``
            ].join("\n");
        }
    });
    if (options.prepare !== false)
    {
        plugins.push({
            name: "zerolith:prepare",
            enforce: "pre",
            apply: "build",
            resolveId(source, importer)
            {
                if (source === "./scan.js" && importer !== undefined && SCANNER_IMPORTER.test(importer))
                {
                    return importer.replace(/template\.js$/, "scan.unprepared.js");
                }
                return null;
            },
            transform: {
                filter: { id: { include: DEFAULT_INCLUDE } },
                handler(code, id, meta)
                {
                    if (id.startsWith("\0") || !code.includes("zerolith"))
                    {
                        return null;
                    }
                    try
                    {
                        return prepareModule(code, id, parseFor(id), scan, meta?.ssr === true);
                    }
                    catch (error)
                    {
                        if (error instanceof PrepareError)
                        {
                            const { line, column } = position(code, error.offset);
                            this.error({ message: error.message, pos: error.offset, loc: { file: id, line, column } });
                        }
                        throw error;
                    }
                }
            }
        });
    }
    plugins.push({
        name: "zerolith:split",
        enforce: "pre",
        apply: "build",
        buildStart()
        {
            splitsOf(this).clear();
        },
        transform: {
            filter: { id: { include, exclude } },
            async handler(code, id)
            {
                if (id.startsWith("\0") || this.environment.config.consumer !== "client")
                {
                    return null;
                }
                const found = splitImports(code, id, parseFor(id));
                const targets = await Promise.all(found.map((split) => this.resolve(split.specifier, id)));
                const splits = splitsOf(this);
                for (const [index, split] of found.entries())
                {
                    const target = targets[index];
                    if (target !== null && target !== undefined && !target.external)
                    {
                        splits.set(target.id, { importer: id, kind: split.kind });
                    }
                }
                return null;
            }
        }
    });
    plugins.push({
        name: "zerolith",
        apply: "serve",
        enforce: "post",
        config()
        {
            return { optimizeDeps: { exclude: [...UNOPTIMIZED] } };
        },
        transform: {
            filter: { id: { include, exclude } },
            async handler(code, id, meta)
            {
                if (meta?.ssr === true || id.startsWith("\0"))
                {
                    return null;
                }
                if (options.lint !== false)
                {
                    const findings = lintModule(code, id, parse);
                    const body = findings.some((finding) => finding.code === "template_component_uncalled") ? parse(id, code).program.body as AstNode[] : [];
                    const reader = readerOf(this);
                    const kept = await Promise.all(findings.map((finding) => finding.code !== "template_component_uncalled" || namesAFunction(reader, id, code, body, finding.offset)));
                    for (const finding of findings.filter((_finding, index) => kept[index]))
                    {
                        const { line, column } = position(code, finding.offset);
                        this.warn({ message: `${finding.code}: ${finding.message} ${DIAGNOSTIC_URL}${finding.code}`, pos: finding.offset, loc: { file: id, line, column } });
                    }
                }
                return (options.hot ?? process.env["VITEST"] === undefined) ? transformModule(code, id, parse) : null;
            }
        }
    });
    plugins.push({
        name: "zerolith:build",
        apply: "build",
        configResolved(config)
        {
            production = config.mode === "production";
        },
        generateBundle(_options, bundle)
        {
            const { consumer, root } = this.environment.config;
            if (consumer === "client")
            {
                const merged: string[] = [];
                for (const [id, split] of splitsOf(this))
                {
                    const importers = this.getModuleInfo(id)?.importers ?? [];
                    if (importers.length > 0)
                    {
                        const what = split.kind === "route" ? "a route view loaded with lazy()" : "a locale of a compiled message index";
                        merged.push(`${shown(root, id)} is ${what} in ${shown(root, split.importer)} but is also imported statically by ${importers.map((importer) => shown(root, importer)).join(" and ")}`);
                    }
                }
                if (merged.length > 0)
                {
                    this.error(`zerolith: lazy_module_not_split: ${merged.join("; ")}. The bundler puts such a module in the importing chunk instead of a chunk of its own; import only its types with import type, or remove the static import. ${DIAGNOSTIC_URL}lazy_module_not_split`);
                }
            }
            if (!production)
            {
                return;
            }
            const names = new Map<string, string | undefined>();
            for (const output of Object.values(bundle))
            {
                if (output.type !== "chunk")
                {
                    continue;
                }
                for (const leaked of Object.keys(output.modules))
                {
                    const name = developmentModuleOf(leaked, names);
                    if (name !== undefined)
                    {
                        this.error(`zerolith: the development build of ${name} reached the production output through ${leaked}. The "production" export condition did not apply; check resolve.conditions and any alias that points at ${name}/dist/.`);
                    }
                }
            }
        }
    });
    return plugins;
}
