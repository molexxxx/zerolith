import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { scan } from "zerolith/internal";
import { type ModuleParser, PrepareError, prepareModule, zerolith } from "@zerolith/vite";

const parse: ModuleParser = (filename, code) => parseSync(filename, code, { sourceType: "module", lang: filename.endsWith(".ts") ? "ts" : "js" });

function prepare(code: string, id = "/src/app.js"): string | null
{
    return prepareModule(code, id, parse, scan)?.code ?? null;
}

function offsetOf(code: string, id = "/src/app.js"): number
{
    try
    {
        prepareModule(code, id, parse, scan);
    }
    catch (error)
    {
        if (error instanceof PrepareError)
        {
            return error.offset;
        }
        throw error;
    }
    return -1;
}

describe("TypeScript declarations that hold templates", () =>
{
    it("prepares a template in a namespace, an enum initializer, and a parameter property's default", () =>
    {
        const code = prepare("import { html } from \"zerolith\";\nnamespace Views { export const v = html`<p>${1}</p>`; }\nenum Labels { A = String(html`<b>${2}</b>`).length }\nclass Panel { constructor(public view = html`<i>${3}</i>`) {} }\nexport { Views, Labels, Panel };\n", "/src/app.ts") ?? "";
        expect(code.match(/__zl_t\d/g)?.length).toBeGreaterThanOrEqual(3);
        expect(code).not.toContain("html`");
    });
});

describe("prepareModule", () =>
{
    it("leaves a module alone that imports no html from zerolith", () =>
    {
        expect(prepare("export const x = html`<p></p>`;\n")).toBeNull();
        expect(prepare("import { html } from \"other\";\nexport const x = html`<p></p>`;\n")).toBeNull();
        expect(prepare("import { render } from \"zerolith\";\nrender(1, \"#app\");\n")).toBeNull();
    });

    it("hoists the scan next to the literal and calls html with it", () =>
    {
        const out = prepare("import { html } from \"zerolith\";\nexport const view = (cls, name) => html`<p class=\"${cls}\">${name}</p>`;\n");
        expect(out).toMatch(/^import \{ prepared as __zl_prepared \} from "zerolith\/internal";import \{ html \} from "zerolith";\n/);
        expect(out).toContain("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\",\"\",\"\"], \"<p zl$0><!--zl$--></p>\", [[1,\"class\",[\"\",\"\"]],[0,\"\",[]]]);");
        expect(out).toContain("export const view = (cls, name) => html(__zl_t0, cls, name);");
    });

    it("keeps the literal's strings for a server build, whose zerolith can keep its scanner", () =>
    {
        const out = prepareModule("import { html } from \"zerolith\";\nexport const view = (cls, name) => html`<p class=\"${cls}\">${name}</p>`;\n", "/src/app.js", parse, scan, true)?.code ?? "";
        expect(out).toContain("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"<p class=\\\"\",\"\\\">\",\"</p>\"], \"<p zl$0><!--zl$--></p>\", ");
    });

    it("keeps the line count and lowers nested templates", () =>
    {
        const code = "import { html } from \"zerolith\";\n\nexport const list = (items) => html`\n    <ul>\n        ${items.map((item) => html`<li>${item}</li>`)}\n    </ul>\n`;\n";
        const out = prepare(code);
        expect(out?.split("\n").length).toBe(code.split("\n").length);
        expect(out).toContain("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\",\"\"], \"\\n    <ul>\\n        <!--zl$-->\\n    </ul>\\n\", [[0,\"\",[]]]);");
        expect(out).toContain("const __zl_t1 = /*#__PURE__*/__zl_prepared([\"\",\"\"], \"<li><!--zl$--></li>\", [[0,\"\",[]]]);");
        expect(out).toContain("html(__zl_t0,\n\n items.map((item) => html(__zl_t1, item))\n\n)");
    });

    it("follows an alias and a namespace import", () =>
    {
        const aliased = prepare("import { html as h } from \"zerolith\";\nexport const v = h`<p></p>`;\n");
        expect(aliased).toContain("const __zl_v0 = /*#__PURE__*/h(__zl_t0);");
        expect(aliased).toContain("export const v = (__zl_v0);");
        const namespaced = prepare("import * as z from \"zerolith\";\nexport const v = z.html`<p></p>`;\n");
        expect(namespaced).toContain("const __zl_v0 = /*#__PURE__*/z.html(__zl_t0);");
        expect(namespaced).toContain("export const v = (__zl_v0);");
    });

    it("hoists before the first statement so top-level renders see the templates", () =>
    {
        const out = prepare("import { html, render } from \"zerolith\";\nrender(html`<p></p>`, \"#app\");\n");
        expect(out?.split("\n")[1]).toBe("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\"], \"<p></p>\", []);const __zl_v0 = /*#__PURE__*/html(__zl_t0);render((__zl_v0), \"#app\");");
    });

    it("creates a template with no bindings once, at module scope, keeping the line count", () =>
    {
        const code = "import { html } from \"zerolith\";\nexport const icon = () => html`\n    <svg aria-hidden=\"true\"></svg>\n`;\nexport const row = (label) => html`<li>${label}</li>`;\n";
        const out = prepare(code);
        expect(out?.split("\n").length).toBe(code.split("\n").length);
        expect(out).toContain("const __zl_v0 = /*#__PURE__*/html(__zl_t0);const __zl_t1 = ");
        expect(out).toContain("export const icon = () => (__zl_v0\n\n);");
        expect(out).toContain("export const row = (label) => html(__zl_t1, label);");
        expect(out).not.toContain("__zl_v1");
    });

    it("refuses html declared or used other than as a tag", () =>
    {
        const value = "import { html } from \"zerolith\";\nconst tag = html;\n";
        expect(offsetOf(value)).toBe(value.indexOf("html;"));
        const shadow = "import { html } from \"zerolith\";\nexport function f(html) { return html`<p></p>`; }\n";
        expect(offsetOf(shadow)).toBe(shadow.indexOf("html)"));
        const member = "import * as z from \"zerolith\";\nconst tag = z.html;\n";
        expect(offsetOf(member)).toBe(member.indexOf("z.html;"));
    });

    it("allows the name html as a property key and in a type", () =>
    {
        expect(prepare("import { html } from \"zerolith\";\nexport const o = { html: 1 };\nexport const p = o.html;\n")).toBeNull();
        expect(prepare("import { html } from \"zerolith\";\nlet x: typeof html;\nexport const v = html`<p></p>`;\n", "/src/app.ts")).toContain("html(__zl_t0)");
    });

    it("prepares svg templates as it prepares html ones, through an alias and a namespace import", () =>
    {
        const named = prepare("import { svg } from \"zerolith\";\nexport const dot = (r) => svg`<circle r=${r}></circle>`;\n");
        expect(named).toContain("const __zl_t0 = /*#__PURE__*/__zl_prepared([\"\",\"\"], \"<circle zl$0></circle>\", [[1,\"r\",[\"\",\"\"]]]);");
        expect(named).toContain("export const dot = (r) => svg(__zl_t0, r);");
        expect(prepare("import { svg as s } from \"zerolith\";\nexport const v = s`<g></g>`;\n")).toContain("const __zl_v0 = /*#__PURE__*/s(__zl_t0);");
        expect(prepare("import * as z from \"zerolith\";\nexport const v = z.svg`<g></g>`;\n")).toContain("const __zl_v0 = /*#__PURE__*/z.svg(__zl_t0);");
    });

    it("refuses svg declared, used, or re-exported other than as a tag, naming svg", () =>
    {
        const value = "import { svg } from \"zerolith\";\nconst tag = svg;\n";
        expect(() => prepare(value)).toThrow(/^zerolith: svg from zerolith is declared or used here/);
        expect(offsetOf(value)).toBe(value.indexOf("svg;"));
        const member = "import * as z from \"zerolith\";\nconst tag = z.svg;\n";
        expect(() => prepare(member)).toThrow(/^zerolith: svg from zerolith is used here/);
        expect(() => prepare("export { svg } from \"zerolith\";\n")).toThrow(/^zerolith: svg from zerolith is re-exported here,/);
        expect(() => prepare("export { render, svg as tag } from \"zerolith\";\n")).toThrow(/^zerolith: svg from zerolith is re-exported here,/);
    });

    it("refuses re-exports of html, which would leave the templates tagged through them unprepared", () =>
    {
        for (const code of ["export * from \"zerolith\";\n", "export * as z from \"zerolith\";\n", "export { html } from \"zerolith\";\n", "export { html as tag, render } from \"zerolith\";\n"])
        {
            expect(() => prepare(code)).toThrow(/re-exported here/);
            expect(offsetOf(code)).toBe(0);
        }
        expect(prepare("export { render } from \"zerolith\";\n")).toBeNull();
        expect(prepare("export * from \"./local.js\";\nimport { html } from \"zerolith\";\nexport const v = html`<p></p>`;\n")).toContain("html(__zl_t0)");
    });

    it("reports a template the scanner refuses at the literal", () =>
    {
        const code = "import { html } from \"zerolith\";\nexport const v = (x) => html`<p ${x}></p>`;\n";
        expect(() => prepare(code)).toThrow(/binding_in_tag_position/);
        expect(offsetOf(code)).toBe(code.indexOf("html`"));
    });
});

describe("the shared fixture", () =>
{
    it("lowers to the committed output the Rust command line is held to", async () =>
    {
        const { readFile } = await import("node:fs/promises");
        const folder = new URL("./fixture-prepare/", import.meta.url);
        const input = await readFile(new URL("input.js", folder), "utf8");
        const output = await readFile(new URL("output.js", folder), "utf8");
        expect(prepare(input, "/src/input.js")).toBe(output);
    });

    it("lowers the TypeScript input, with its declarations, overloads, labels, aliases, and directive, to the committed output", async () =>
    {
        const { readFile } = await import("node:fs/promises");
        const folder = new URL("./fixture-prepare/", import.meta.url);
        const input = await readFile(new URL("input.ts", folder), "utf8");
        const output = await readFile(new URL("output.ts", folder), "utf8");
        expect(prepare(input, "/src/input.ts")).toBe(output);
    });

    it("refuses a lone surrogate, which the Rust pass cannot carry, with its own reason", () =>
    {
        expect(() => prepare("import { html } from \"zerolith\";\nexport const v = html`\\uD800`;\n")).toThrow(/holds a lone surrogate/);
    });
});

describe("the plugin's prepare pass", () =>
{
    type Handler = (code: string, id: string, meta?: { ssr?: boolean }) => { code: string } | null;
    const handler = (): Handler =>
    {
        const plugin = zerolith().find((candidate) => candidate.name === "zerolith:prepare");
        if (plugin === undefined)
        {
            throw new Error("the plugin has no prepare pass");
        }
        return (plugin.transform as { handler: Handler }).handler;
    };
    const source = "import { html } from \"zerolith\";\nexport const view = (name) => html`<p>${name}</p>`;\n";

    it("empties a template's strings in a build for the browser, where the stand-in replaces the scanner", () =>
    {
        expect(handler()(source, "/src/app.js")?.code).toContain("__zl_prepared([\"\",\"\"], ");
    });

    it("keeps a template's strings in a server build", () =>
    {
        expect(handler()(source, "/src/app.js", { ssr: true })?.code).toContain("__zl_prepared([\"<p>\",\"</p>\"], ");
    });
});
