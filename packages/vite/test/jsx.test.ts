import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { type ModuleParser, lowerJsx } from "@zerolith/vite";

const parse: ModuleParser = (filename, code) => parseSync(filename, code, { sourceType: "module", lang: filename.endsWith(".tsx") ? "tsx" : "jsx" });
const HEAD = "import { html as __zl_html } from \"zerolith\"; ";

function lower(code: string, id = "/src/app.tsx"): string | null
{
    return lowerJsx(code, id, parse)?.code ?? null;
}

describe("the shared lowering fixture", () =>
{
    it("lowers to the committed output the Rust command line is held to, reading tags as React does", async () =>
    {
        const { readFile } = await import("node:fs/promises");
        const folder = new URL("./fixture-lower/", import.meta.url);
        const input = await readFile(new URL("input.tsx", folder), "utf8");
        const output = await readFile(new URL("output.tsx", folder), "utf8");
        expect(lower(input, "/src/input.tsx")).toBe(output);
    });
});

describe("lowerJsx", () =>
{
    it("leaves modules without JSX untouched", () =>
    {
        expect(lower("const a = 1 < 2;\nexport const b = `<p>${a}</p>`;\n")).toBeNull();
        expect(lower("export const x: Array<number> = [];\n")).toBeNull();
    });

    it("turns elements, text, and expressions into one template", () =>
    {
        const out = lower("const view = <main class=\"app\"><h1>Hello {name}</h1><p>plain</p></main>;\n");
        expect(out).toBe(`${HEAD}const view = (__zl_html\`<main class="app"><h1>Hello \${name}</h1><p>plain</p></main>\`);\n`);
    });

    it("closes every self-closing element but the void ones", () =>
    {
        expect(lower("const v = <section><div class=\"spacer\" /><br /><p>x</p></section>;")).toBe(`${HEAD}const v = (__zl_html\`<section><div class="spacer"></div><br><p>x</p></section>\`);`);
        expect(lower("const v = <svg><path d=\"a\" /><path d=\"b\" /></svg>;")).toBe(`${HEAD}const v = (__zl_html\`<svg><path d="a"></path><path d="b"></path></svg>\`);`);
    });

    it("lowers a tree whose outermost elements only SVG has to svg, importing svg only where it is used", () =>
    {
        expect(lower("const Dot = (r) => <circle r={r} />;")).toBe("import { svg as __zl_svg } from \"zerolith\"; const Dot = (r) => (__zl_svg`<circle r=${r}></circle>`);");
        expect(lower("const v = <><rect /><text>a</text>{label}</>;")).toBe("import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<rect></rect><text>a</text>${label}`);");
        expect(lower("const v = <g>{items.map((item) => <circle r={item} />)}</g>;")).toBe("import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<g>${items.map((item) => (__zl_svg`<circle r=${item}></circle>`))}</g>`);");
        expect(lower("const v = <svg><Dot r={1} /><linearGradient id=\"g\" /></svg>;")).toBe(`${HEAD}const v = (__zl_html\`<svg>\${Dot({ r: 1 })}<linearGradient id="g"></linearGradient></svg>\`);`);
        expect(lower("const v = <><Dot r={1} /><circle /></>; const w = <p>{v}</p>;")).toBe("import { html as __zl_html, svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`${Dot({ r: 1 })}<circle></circle>`); const w = (__zl_html`<p>${v}</p>`);");
        expect(lower("const v = <><title>Pin</title><circle r=\"3\" /></>;")).toBe("import { svg as __zl_svg } from \"zerolith\"; const v = (__zl_svg`<title>Pin</title><circle r=\"3\"></circle>`);");
        expect(lower("const v = <a href=\"#x\"><text>a</text></a>;")?.startsWith("import { svg as __zl_svg }")).toBe(true);
        expect(lower("const v = <><><circle /></></>;")?.startsWith("import { svg as __zl_svg }")).toBe(true);
        for (const mixed of ["const v = <><rect /><p /></>;", "const v = <><><p /></><circle /></>;", "const v = <a href=\"#x\"><span>a</span></a>;", "const v = <title>t</title>;", "const v = <><Dot /></>;"])
        {
            expect(lower(mixed)?.startsWith(HEAD), mixed).toBe(true);
        }
    });

    it("lowers a tree its own elements leave open by where it sits, and a component's children together", () =>
    {
        const nested = lower("const v = <svg>{tip && <title>{tip}</title>}</svg>;") ?? "";
        expect(nested).toContain("(__zl_html`<svg>${tip && (__zl_svg`<title>${tip}</title>`)}</svg>`)");
        expect(lower("const v = <Chart><title>Sales</title><rect /></Chart>;")).toContain("Chart({ children: [(__zl_svg`<title>Sales</title>`), (__zl_svg`<rect></rect>`)] })");
        expect(lower("const v = <><svg viewBox=\"0 0 8 8\"><path d=\"M0 0\" /></svg><circle r=\"2\" /></>;")).toContain("(__zl_svg`<svg viewBox=\"0 0 8 8\"><path d=\"M0 0\"></path></svg><circle r=\"2\"></circle>`)");
        expect(lower("const v = <svg><foreignObject>{note && <title>{note}</title>}</foreignObject></svg>;")).toContain("(__zl_html`<title>${note}</title>`)");
        expect(lower("const Link = ({ href, children }) => <a href={href}>{children}</a>;")?.startsWith(HEAD)).toBe(true);
    });

    it("maps the namespaces to the binding forms and keeps static attributes as markup", () =>
    {
        const out = lower("const v = <input id={id} prop:value={name} on:input={handle} bool:disabled={pending} ref={box} attr:title={t} autofocus data-x='1' />;\n");
        expect(out).toContain("<input id=${id} .value=${name} @input=${handle} ?disabled=${pending} ref=${box} title=${t} autofocus data-x='1'>");
    });

    it("calls components with their props and children", () =>
    {
        const out = lower("const v = <Counter start={1} label=\"n\" live>\n    <b>child</b>\n    second\n    {third}\n</Counter>;\n");
        expect(out).toContain("${Counter({ start: 1, label: \"n\", live: true, children: [(__zl_html`<b>child</b>`), \"second\", third] })}");
        expect(lower("const v = <Layout>{content}</Layout>;")).toContain("${Layout({ children: content })}");
        expect(lower("const v = <Nav.Item {...props} active />;")).toContain("${Nav.Item({ ...props, active: true })}");
        expect(lower("const v = <Empty />;")).toContain("${Empty({})}");
    });

    it("lowers fragments, nested JSX inside expressions, and JSX attribute values", () =>
    {
        expect(lower("const v = <><b>a</b> and <i>b</i></>;")).toContain("(__zl_html`<b>a</b> and <i>b</i>`)");
        const nested = lower("const v = <ul>{items.map((item) => <li key={item.id}>{item.name}</li>)}</ul>;");
        expect(nested).toContain("<ul>${items.map((item) => (__zl_html`<li key=${item.id}>${item.name}</li>`))}</ul>");
        expect(lower("const v = <Card title={<b>t</b>} />;")).toContain("Card({ title: (__zl_html`<b>t</b>`) })");
    });

    it("applies JSX whitespace rules and escapes template characters", () =>
    {
        const out = lower("const v = (\n    <p>\n        first line\n        second line\n    </p>\n);\n");
        expect(out).toContain("<p>first line second line</p>");
        expect(lower("const v = <p>{\"a\"} `tick` and ${not}</p>;")).toContain("<p>${\"a\"} \\`tick\\` and $${not}</p>");
        expect(lower("const v = <p>{/* a comment */}x</p>;")).toContain("<p>x</p>");
    });

    it("keeps the module's line count", () =>
    {
        const source = "const v = (\n    <main>\n        <h1>{title}</h1>\n    </main>\n);\nexport const after = 1;\n";
        const out = lower(source) ?? "";
        expect(out.split("\n").length).toBe(source.split("\n").length);
        expect(out.split("\n")[5]).toBe("export const after = 1;");
    });

    it("refuses what a template cannot express", () =>
    {
        expect(() => lower("const v = <div {...props} />;")).toThrow(/spread attributes on <div>/);
        expect(() => lower("const v = <div>{...children}</div>;")).toThrow(/spread children/);
    });

    it("lowers .jsx the same way", () =>
    {
        expect(lower("const v = <p>{x}</p>;", "/src/app.jsx")).toBe(`${HEAD}const v = (__zl_html\`<p>\${x}</p>\`);`);
    });
});
