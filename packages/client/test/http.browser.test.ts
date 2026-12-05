import { describe, expect, it } from "vitest";
import { ZerolithError } from "zerolith";
import { type HttpPath, ProblemError, createHttpClient } from "@zerolith/client";

/** The rule a refused path broke, or what was thrown when it was not a refusal. */
function ruleOf(error: unknown): unknown
{
    return error instanceof ZerolithError && error.diagnostic.code === "request_path_invalid" ? error.diagnostic.args?.["reason"] : error;
}

/** The rule `request` refused a path with, or "sent" when it built the request. */
function verdict(build: () => Request): unknown
{
    try
    {
        build();
        return "sent";
    }
    catch (error)
    {
        return ruleOf(error);
    }
}

const slash = String.fromCharCode(0x5c);

/** The refused paths of the Node tests, by the rule each breaks, for any base under which none of the absolute ones lies. */
const refusals: Record<string, string[]> = {
    backslash: [`/${slash}evil.test`, `/a/${slash}..${slash}b`],
    character: ["/a\tb", "/a\nb", "/a\rb", `/a${String.fromCharCode(0)}b`, "/a b", `/a${String.fromCharCode(0x7f)}`, "\t/a", "/a "],
    fragment: ["/x#y", "/x?y#z"],
    authority: ["//evil.test/x", "///x"],
    "dot-segment": ["/a/../b", "/a/./b", "/..", "/%2e", "/a/%2e%2E/b", "/a/.%2e/b", "/a/%2E./b", "https://api.test/v1/../admin"],
    start: ["", "notes", "@evil.test/x", ":8080/x"],
    outside: ["https://evil.test/v1/x", "http://api.test/v1/x", "https://api.test:8443/v1/x", "https://api.test@evil.test/v1/x", "https://user:pw@api.test/v1/x", "evil.test:8080/x", "javascript:alert(1)"]
};

describe("createHttpClient in Chromium", () =>
{
    it("resolves an empty base and a base from the root against the page's origin", () =>
    {
        expect(createHttpClient().request("/notes").url).toBe(`${location.origin}/notes`);
        expect(createHttpClient({ baseUrl: "/api" }).request("/notes").url).toBe(`${location.origin}/api/notes`);
        expect(createHttpClient({ baseUrl: "/api/" }).request(`${location.origin}/api/notes?page=2` as HttpPath).url).toBe(`${location.origin}/api/notes?page=2`);
        expect(ruleOf((() =>
        {
            try
            {
                return createHttpClient({ baseUrl: "/api" }).request(`${location.origin}/admin` as HttpPath);
            }
            catch (error)
            {
                return error;
            }
        })())).toBe("outside");
    });

    it("moves a relative base with the page's base element, as fetch's relative URLs move", () =>
    {
        const element = document.createElement("base");
        element.href = "https://elsewhere.test/app/";
        document.head.prepend(element);
        try
        {
            expect(createHttpClient({ baseUrl: "/api" }).request("/notes").url).toBe(new Request("/api/notes").url);
            expect(createHttpClient({ baseUrl: "/api" }).request("/notes").url).toBe("https://elsewhere.test/api/notes");
            expect(createHttpClient().request("/notes").url).toBe("https://elsewhere.test/notes");
        }
        finally
        {
            element.remove();
        }
        expect(createHttpClient().request("/notes").url).toBe(`${location.origin}/notes`);
    });

    it("refuses every path the Node tests refuse with the same rule, under an absolute base and under the page's", () =>
    {
        for (const baseUrl of ["https://api.test/v1", "", "/api"])
        {
            const http = createHttpClient({ baseUrl });
            for (const [rule, paths] of Object.entries(refusals))
            {
                for (const path of paths)
                {
                    expect(verdict(() => http.request(path as HttpPath)), `${baseUrl} ${JSON.stringify(path)}`).toBe(rule);
                }
            }
        }
    });

    it("sends the paths the Node tests send, under the base", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test/v1" });
        for (const path of ["/", "/notes", "/notes/", "/a.b/c..d", "/a/...", "/.well-known/x", "/x?y=1&z=%20", "/a//b", `/a${String.fromCharCode(0xff0e, 0xff0e)}/b`, "/%2F%2Fevil.test"])
        {
            const url = new URL(http.request(path as HttpPath).url);
            expect(url.origin, path).toBe("https://api.test");
            expect(url.pathname.startsWith("/v1/"), path).toBe(true);
        }
    });

    it("gives a FormData body its multipart type and boundary under a client content type", async () =>
    {
        const http = createHttpClient({ headers: { "content-type": "application/json" } });
        const form = new FormData();
        form.append("title", "Routing");
        const request = http.request("/upload", { method: "post", body: form });
        expect(request.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);
        expect(await request.text()).toContain("name=\"title\"");
    });

    it("keeps a ReadableStream body a stream, which Chromium sends as one", () =>
    {
        const body = new ReadableStream({
            start(controller)
            {
                controller.enqueue(new TextEncoder().encode("chunk"));
                controller.close();
            }
        });
        const request = createHttpClient().request("/upload", { method: "post", body });
        expect(request.headers.get("content-type")).toBeNull();
        expect(request.body).toBeInstanceOf(ReadableStream);
    });

    it("rejects a real fetch of a missing path with a ProblemError for its 404", async () =>
    {
        const failure = await createHttpClient().call("/__zerolith_missing__.json").catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(ProblemError);
        expect((failure as ProblemError).response.status).toBe(404);
        expect((failure as ProblemError).problem.status).toBe(404);
    });

    it("rejects a real fetch whose signal aborts, before or during the call, with the signal's own reason", async () =>
    {
        const http = createHttpClient();
        const before = new Error("stopped before");
        await expect(http.call("/__zerolith_missing__.json", {}, { signal: AbortSignal.abort(before) })).rejects.toBe(before);
        const during = new Error("stopped during");
        const caller = new AbortController();
        const pending = http.call("/__zerolith_missing__.json", {}, { signal: caller.signal });
        caller.abort(during);
        await expect(pending).rejects.toBe(during);
    });
});
