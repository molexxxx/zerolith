import { readFile } from "node:fs/promises";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { type ModuleParser, lintModule, position } from "@zerolith/vite";

const parse: ModuleParser = (filename, code) => parseSync(filename, code, { sourceType: "module", lang: "js" });

function codes(code: string): string[]
{
    return lintModule(code, "/src/app.js", parse).map((finding) => finding.code);
}

describe("lintModule", () =>
{
    it("reports the findings of the shared fixture the command line is held to", async () =>
    {
        const folder = new URL("./fixture-lint/", import.meta.url);
        const input = await readFile(new URL("input.js", folder), "utf8");
        const expected: unknown = JSON.parse(await readFile(new URL("expected.json", folder), "utf8"));
        const found = lintModule(input, "/src/input.js", parse).map((finding) =>
        {
            const { line, column } = position(input, finding.offset);
            return { code: finding.code, line, column, message: finding.message };
        });
        expect(found).toEqual(expected);
    });

    it("flags a .get() read bound in a template and leaves live bindings alone", () =>
    {
        expect(codes("const v = html`<p>${count.get()}</p>`;")).toEqual(["template_frozen_read"]);
        expect(codes("const v = html`<p title=${item.get().name}>${a.b.get()}</p>`;")).toEqual(["template_frozen_read", "template_frozen_read"]);
        expect(codes("const v = html`<p>${count}</p><p>${computed(() => item.get().name)}</p><button @click=${() => count.set(count.get() + 1)}>x</button>`;")).toEqual([]);
        expect(codes("const v = html`<p>${map.get(key)}</p>`;")).toEqual([]);
        expect(codes("const v = other`<p>${count.get()}</p>`;")).toEqual([]);
        expect(codes("const v = __zl_html`<p>${count.get()}</p>`;")).toEqual(["template_frozen_read"]);
    });

    it("reads an svg template in a module without html when svg comes from zerolith, and not another library's svg", () =>
    {
        expect(codes("import { signal, svg } from \"zerolith\";\nconst r = signal(1);\nexport const dot = svg`<circle r=${r.get()}></circle>`;\n")).toEqual(["template_frozen_read"]);
        expect(codes("import { html, svg } from \"zerolith\";\nimport { signal } from \"zerolith\";\nconst r = signal(1);\nexport const v = html`<svg>${svg`<circle r=${r.get()}></circle>`}</svg>`;\n")).toEqual(["template_frozen_read"]);
        expect(codes("import { svg as __zl_svg } from \"zerolith\";\nexport const Dot = (r) => (__zl_svg`<circle r=${r.get()}></circle>`);\n")).toEqual(["template_frozen_read"]);
        expect(codes("import { svg } from \"lit\";\nexport const dot = (r) => svg`<circle r=${r.get()}></circle>`;\n")).toEqual([]);
    });

    it("reports a .get() in a nested html or svg template once, as the command line does", () =>
    {
        const code = [
            "import { html, signal, svg } from \"zerolith\";",
            "const x = signal(1);",
            "export const v = (ok) => html`<ul>${ok ? html`<li>${x.get()}</li>` : \"\"}<svg>${svg`<circle r=${x.get()}></circle>`}</svg></ul>`;",
            ""
        ].join("\n");
        expect(lintModule(code, "/src/app.js", parse).map((finding) => [finding.code, finding.offset])).toEqual([["template_frozen_read", code.indexOf("x.get()")], ["template_frozen_read", code.lastIndexOf("x.get()")]]);
    });

    it("reports a .get() in a nested template once, on its own template", () =>
    {
        expect(codes("const v = html`<ul>${html`<li>${count.get()}</li>`}</ul>`;")).toEqual(["template_frozen_read"]);
    });

    it("flags the static accessibility defects it can see", () =>
    {
        expect(codes("const v = html`<img src=\"a.png\">`;")).toEqual(["image_without_alt"]);
        expect(codes("const v = html`<img src=${src} alt=${text}><img alt=\"\" src=\"b.png\">`;")).toEqual([]);
        expect(codes("const v = html`<button></button><button aria-label=\"Close\"></button><button>${label}</button><button>Go</button>`;")).toEqual(["button_without_name"]);
        expect(codes("const v = html`<iframe src=\"x\"></iframe><iframe title=\"Player\" src=\"y\"></iframe>`;")).toEqual(["frame_without_title"]);
    });

    it("reports offsets in source order and positions them", () =>
    {
        const code = "const a = 1;\nconst v = html`<img src=\"a.png\">\n<p>${count.get()}</p>`;";
        const findings = lintModule(code, "/src/app.js", parse);
        expect(findings.map((finding) => finding.code)).toEqual(["image_without_alt", "template_frozen_read"]);
        expect(position(code, findings[0]?.offset ?? 0)).toEqual({ line: 2, column: 16 });
        expect(position(code, findings[1]?.offset ?? 0)).toEqual({ line: 3, column: 6 });
    });

    it("keeps offsets on lines that end in a carriage return", () =>
    {
        const code = "export const v = html`\r\n<p>\u00e9<img src=\"x\"></p>`;\r\n";
        const findings = lintModule(code, "/src/app.js", parse);
        expect(findings.map((finding) => finding.code)).toEqual(["image_without_alt"]);
        expect(position(code, findings[0]?.offset ?? 0)).toEqual({ line: 2, column: 5 });
    });

    it("yields nothing for modules without templates or that do not parse", () =>
    {
        expect(codes("const a = 1;")).toEqual([]);
        expect(codes("const v = html`<img>`; const (")).toEqual([]);
    });
});
