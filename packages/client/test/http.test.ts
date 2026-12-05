import { getEventListeners } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { ZerolithError, scope, signal } from "zerolith";
import { type HttpPath, type Transport, ProblemError, createHttpClient } from "@zerolith/client";

/** A transport that records each request and answers with `respond`. */
function recorder(respond: (request: Request) => Response | Promise<Response> = () => Response.json({ ok: true })): { transport: Transport; requests: Request[] }
{
    const requests: Request[] = [];
    return {
        requests,
        transport: async (request) =>
        {
            requests.push(request);
            return respond(request);
        }
    };
}

/** The rule a refused path broke, read from what the call rejected with, or that value itself when the path was not refused. */
function ruleOf(error: unknown): unknown
{
    return error instanceof ZerolithError && error.diagnostic.code === "request_path_invalid" ? error.diagnostic.args?.["reason"] : error;
}

describe("createHttpClient", () =>
{
    it("joins a path to an absolute base and takes an absolute URL under it", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test/v1/" });
        expect(http.request("/notes").url).toBe("https://api.test/v1/notes");
        expect(http.request("/").url).toBe("https://api.test/v1/");
        expect(http.request("https://api.test/v1").url).toBe("https://api.test/v1");
        expect(http.request("https://api.test/v1/notes?page=2").url).toBe("https://api.test/v1/notes?page=2");
        expect(createHttpClient({ baseUrl: "app://notes" }).request("/x").url).toBe("app://notes/x");
    });

    it("fills placeholders before the query with encoded values, and refuses a missing, empty, or dot value", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        expect(http.request("/files/{name}", { params: { name: "a b/c?d#e" } }).url).toBe("https://api.test/files/a%20b%2Fc%3Fd%23e");
        expect(http.request("/n/{a}/{b}", { params: { a: 1, b: true } }).url).toBe("https://api.test/n/1/true");
        expect(http.request("/x/{v}", { params: { v: "..a" } }).url).toBe("https://api.test/x/..a");
        expect(http.request("/search?q={x}").url).toBe("https://api.test/search?q={x}");
        for (const value of [undefined, null, "", ".", ".."])
        {
            expect(() => http.request("/notes/{id}", { params: { id: value as string } })).toThrow(TypeError);
        }
        for (const name of ["constructor", "toString", "__proto__"])
        {
            expect(() => http.request(`/x/{${name}}` as HttpPath, { params: {} })).toThrow(/needs the path parameter/);
        }
        const bare = Object.create(null) as Record<string, string>;
        bare["id"] = "7";
        expect(http.request("/notes/{id}", { params: bare }).url).toBe("https://api.test/notes/7");
        expect(() => http.request("/x/{v}", { params: { v: String.fromCharCode(0xd800) } })).toThrow(URIError);
    });

    it("refuses each path that could leave the base, naming the rule and never calling the transport", async () =>
    {
        const { transport, requests } = recorder();
        const http = createHttpClient({ baseUrl: "https://api.test/v1", transport });
        const slash = String.fromCharCode(0x5c);
        const cases: Record<string, unknown[]> = {
            type: [undefined, 42, null, {}],
            backslash: [`/${slash}evil.test`, `/a/${slash}..${slash}b`],
            character: ["/a\tb", "/a\nb", "/a\rb", `/a${String.fromCharCode(0)}b`, "/a b", `/a${String.fromCharCode(0x7f)}`, "\t/a", "/a "],
            fragment: ["/x#y", "/x?y#z"],
            authority: ["//evil.test/x", "///x"],
            "dot-segment": ["/a/../b", "/a/./b", "/..", "/%2e", "/a/%2e%2E/b", "/a/.%2e/b", "/a/%2E./b", "https://api.test/v1/../admin"],
            start: ["", "notes", "@evil.test/x", ":8080/x"],
            outside: ["https://evil.test/v1/x", "http://api.test/v1/x", "https://api.test:8443/v1/x", "https://api.test@evil.test/v1/x", "https://user:pw@api.test/v1/x", "https://api.test/v10/x", "evil.test:8080/x", "javascript:alert(1)"]
        };
        for (const [rule, paths] of Object.entries(cases))
        {
            for (const path of paths)
            {
                expect(ruleOf(await http.call(path as HttpPath).catch((error: unknown) => error)), JSON.stringify(path)).toBe(rule);
            }
        }
        expect(ruleOf(await createHttpClient({ baseUrl: "app://notes", transport }).call("app://evil/x").catch((error: unknown) => error))).toBe("outside");
        const filled = await http.call("/%2{a}%2{b}", { params: { a: "e", b: "e" } }).catch((error: unknown) => error);
        expect(ruleOf(filled)).toBe("dot-segment");
        expect((filled as ZerolithError).diagnostic.args).toEqual({ reason: "dot-segment" });
        expect(requests).toHaveLength(0);
    });

    it("sends paths that stay under the base as written", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test/v1" });
        for (const path of ["/", "/notes", "/notes/", "/a.b/c..d", "/a/...", "/.well-known/x", "/x?y=1&z=%20", "/a//b", `/a${String.fromCharCode(0xff0e, 0xff0e)}/b`])
        {
            const url = new URL(http.request(path as HttpPath).url);
            expect(url.origin, path).toBe("https://api.test");
            expect(url.pathname.startsWith("/v1/"), path).toBe(true);
        }
        expect(http.request("/x?a=../b").url).toBe("https://api.test/v1/x?a=../b");
        expect(http.request("/%2F%2Fevil.test").url).toBe("https://api.test/v1/%2F%2Fevil.test");
    });

    it("throws a refusal from request, rejects call and send with it, and fails a query's run with it", async () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        expect(() => http.request("//evil.test/x")).toThrow(ZerolithError);
        await expect(http.call("//evil.test/x")).rejects.toBeInstanceOf(ZerolithError);
        await expect(http.send("//evil.test/x")).rejects.toBeInstanceOf(ZerolithError);
        const notes = http.query("//evil.test/x", () => ({}));
        await vi.waitFor(() => expect(notes.error.get()).toBeInstanceOf(ZerolithError));
    });

    it("checks the base when the client is made and again when it changes", () =>
    {
        for (const baseUrl of ["api", "//cdn.test", "not a url", "https://api.test/v1?key=1", "https://api.test/#x", "https://u:p@api.test", "/a/../b"])
        {
            expect(() => createHttpClient({ baseUrl }), baseUrl).toThrow(TypeError);
        }
        expect(() => createHttpClient({ baseUrl: 42 as unknown as string })).toThrow(/baseUrl must be a string/);
        for (const baseUrl of ["", "/", "/api", "/api/", "https://api.test", "https://api.test/v1/", "app://notes"])
        {
            expect(() => createHttpClient({ baseUrl }), baseUrl).not.toThrow();
        }
        const options = { baseUrl: "https://api.test" };
        const http = createHttpClient(options);
        options.baseUrl = "https://other.test/v2";
        expect(http.request("/x").url).toBe("https://other.test/v2/x");
        options.baseUrl = "//cdn.test";
        expect(() => http.request("/x")).toThrow(TypeError);
    });

    it("waits for a request to resolve a relative base, and asks for an absolute one where there is no page, as in server rendering", () =>
    {
        const http = createHttpClient({ baseUrl: "/api" });
        expect(() => http.request("/notes")).toThrow(/^zerolith\/client: the baseUrl "\/api" is relative/);
        expect(() => createHttpClient()).not.toThrow();
    });

    it("sends a method token uppercased and leaves any other string for the Request to refuse", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        expect(http.request("/x").method).toBe("GET");
        expect(["post", "patch", "propfind", "M-SEARCH"].map((method) => http.request("/x", { method }).method)).toEqual(["POST", "PATCH", "PROPFIND", "M-SEARCH"]);
        expect(http.request("/x", { method: "query", body: { a: 1 } }).method).toBe("QUERY");
        expect(() => http.request("/x", { method: 42 as unknown as string })).toThrow(/a method is a string/);
        expect(() => http.request("/x", { method: `po${String.fromCharCode(0x17f)}t` })).toThrow(TypeError);
        for (const method of ["get\r\nx", "", "connect", "TRACE", "track"])
        {
            expect(() => http.request("/x", { method }), JSON.stringify(method)).toThrow(TypeError);
        }
    });

    it("refuses an input that is not an object of method, params, query, and body", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        for (const key of ["name", "headers", "timeout"])
        {
            expect(() => http.request("/x", { [key]: 1 } as never)).toThrow(new RegExp(`has "${key}"`));
        }
        for (const input of [null, "text", new FormData(), []])
        {
            expect(() => http.request("/x", input as never)).toThrow(/is an object of method, params, query, and body/);
        }
    });

    it("writes the query after any the path holds", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        expect(http.request("/s", { query: { q: "a b", tag: ["x", "y"], page: 2, skip: undefined, none: null, filter: { a: 1 } } }).url).toBe("https://api.test/s?q=a+b&tag=x&tag=y&page=2&filter=%7B%22a%22%3A1%7D");
        expect(http.request("/search?sort=new", { query: { q: "x" } }).url).toBe("https://api.test/search?sort=new&q=x");
        expect(http.request("/search?", { query: { q: "x" } }).url).toBe("https://api.test/search?q=x");
        expect(http.request("/s?a=1&", { query: { q: "x" } }).url).toBe("https://api.test/s?a=1&q=x");
        expect(http.request("/s", { query: {} }).url).toBe("https://api.test/s");
        for (const query of [new URLSearchParams("a=1"), new Map([["a", 1]]), ["a"], new Date()])
        {
            expect(() => http.request("/s", { query: query as never })).toThrow(TypeError);
        }
    });

    it("sends the client's headers under the call's, a JSON body, and asks for JSON or a problem", async () =>
    {
        let made = 0;
        const { transport, requests } = recorder();
        const http = createHttpClient({
            baseUrl: "https://api.test",
            transport,
            headers: () =>
            {
                made++;
                return { authorization: `Bearer ${made}`, "x-app": "notes" };
            }
        });
        await http.call("/notes", { method: "post", body: { title: "a" } }, { headers: { "X-APP": "override" } });
        await http.call("/notes");
        const [first, second] = requests;
        expect([first?.headers.get("authorization"), second?.headers.get("authorization")]).toEqual(["Bearer 1", "Bearer 2"]);
        expect(first?.headers.get("x-app")).toBe("override");
        expect(first?.headers.get("content-type")).toBe("application/json");
        expect(first?.headers.get("accept")).toBe("application/json, application/problem+json");
        expect(await first?.text()).toBe("{\"title\":\"a\"}");
    });

    it("reads a JSON body, rejects outside 2xx with a ProblemError, and hands send's response over unread", async () =>
    {
        const { transport } = recorder((request) => request.url.endsWith("/missing")
            ? new Response(JSON.stringify({ title: "No such note", status: 404 }), { status: 404, headers: { "content-type": "application/problem+json" } })
            : Response.json({ id: 1 }));
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        await expect(http.call<{ id: number }>("/notes/1")).resolves.toEqual({ id: 1 });
        const failure: unknown = await http.call("/missing").catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(ProblemError);
        expect((failure as ProblemError).problem.title).toBe("No such note");
        const response = await http.send("/notes/1");
        expect(response.bodyUsed).toBe(false);
        expect(await response.json()).toEqual({ id: 1 });
        await expect(http.send("/missing")).rejects.toBeInstanceOf(ProblemError);
    });

    it("ends send's timeout when the response arrives, while the caller's signal still ends the body", async () =>
    {
        const { transport, requests } = recorder(() => new Response(new ReadableStream({ start: () => undefined }), { headers: { "content-type": "application/octet-stream" } }));
        const http = createHttpClient({ baseUrl: "https://api.test", timeout: 20, transport });
        const caller = new AbortController();
        await http.send("/download", undefined, { signal: caller.signal });
        await new Promise((resolve) => setTimeout(resolve, 40));
        expect(requests[0]?.signal.aborted).toBe(false);
        const reason = new Error("left the page");
        caller.abort(reason);
        expect(requests[0]?.signal.aborted).toBe(true);
        expect(requests[0]?.signal.reason).toBe(reason);
    });

    it("names a request in its errors by the path without its query, which can carry a token", () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test" });
        expect(() => http.request("/notes?cursor=SECRET", { query: { f: () => undefined } as never })).toThrow(/GET \/notes got a query value/);
        let message = "";
        try
        {
            http.request("/notes?cursor=SECRET", { extra: 1 } as never);
        }
        catch (error)
        {
            message = (error as Error).message;
        }
        expect(message).toContain("a request to /notes has");
        expect(message).not.toContain("SECRET");
    });

    it("resolves a HEAD request with undefined for a JSON or text type and an empty Blob of any other", async () =>
    {
        const http = createHttpClient({
            baseUrl: "https://api.test",
            transport: async (request) => new Response(null, { headers: { "content-type": request.url.endsWith(".png") ? "image/png" : "application/json" } })
        });
        await expect(http.call("/notes", { method: "head" })).resolves.toBeUndefined();
        const image = await http.call<Blob>("/logo.png", { method: "head" });
        expect(image).toBeInstanceOf(Blob);
        expect(image.size).toBe(0);
    });

    it("times out a call with request_timed_out, as the typed client does", async () =>
    {
        const http = createHttpClient({ baseUrl: "https://api.test", timeout: 20, transport: () => new Promise<Response>(() => undefined) });
        const failure: unknown = await http.call("/slow", { method: "post" }).catch((error: unknown) => error);
        expect((failure as ZerolithError).diagnostic.code).toBe("request_timed_out");
        expect((failure as ZerolithError).diagnostic.args).toEqual({ method: "POST", ms: 20 });
    });
});

describe("query options", () =>
{
    it("runs a failed query again as retry and backoff ask, and holds the value once a run succeeds", async () =>
    {
        let runs = 0;
        const http = createHttpClient({
            baseUrl: "https://api.test",
            transport: async (request) =>
            {
                runs++;
                return runs <= 2 ? new Response(null, { status: 503 }) : Response.json({ url: request.url });
            }
        });
        const notes = http.query<{ url: string }>("/notes", () => ({}), { retry: 2, backoff: 1 });
        await vi.waitFor(() => expect(notes.get()?.url).toBe("https://api.test/notes"));
        expect(runs).toBe(3);
        expect(notes.attempt.get()).toBe(3);
    });

    it("stops when retryIf says so, and passes it the error and the run's number", async () =>
    {
        const seen: [unknown, number][] = [];
        const http = createHttpClient({ baseUrl: "https://api.test", transport: async () => new Response(null, { status: 404 }) });
        const notes = http.query("/notes", () => ({}), {
            retry: 5,
            backoff: 1,
            retryIf: (error, attempt) =>
            {
                seen.push([error, attempt]);
                return !(error instanceof ProblemError) || error.response.status >= 500;
            }
        });
        await vi.waitFor(() => expect(notes.error.get()).toBeInstanceOf(ProblemError));
        expect(seen).toHaveLength(1);
        expect(seen[0]?.[1]).toBe(1);
    });

    it("does not run again a query whose request could not be built, or whose caller's signal aborted", async () =>
    {
        let sent = 0;
        let ask = 0;
        const http = createHttpClient({
            baseUrl: "https://api.test",
            transport: async (request) =>
            {
                sent++;
                if (request.signal.aborted)
                {
                    throw request.signal.reason;
                }
                return new Response(null, { status: 503 });
            }
        });
        const refused = http.query("//evil.test/x", () => ({}), { retry: 5, backoff: 1, retryIf: () => ++ask > 0 });
        await vi.waitFor(() => expect(refused.error.get()).toBeInstanceOf(ZerolithError));
        const headless = createHttpClient({
            baseUrl: "https://api.test",
            headers: () =>
            {
                throw new Error("no token");
            }
        });
        const tokenless = headless.query("/notes", () => ({}), { retry: 5, backoff: 1 });
        await vi.waitFor(() => expect((tokenless.error.get() as Error | undefined)?.message).toBe("no token"));
        const caller = new AbortController();
        const reason = new Error("left the page");
        caller.abort(reason);
        const aborted = http.query("/notes", () => ({}), { retry: 5, backoff: 1, signal: caller.signal });
        await vi.waitFor(() => expect(aborted.error.get()).toBe(reason));
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect([refused.attempt.get(), tokenless.attempt.get(), aborted.attempt.get()]).toEqual([1, 1, 1]);
        expect(ask).toBe(0);
        expect(sent).toBeLessThanOrEqual(1);
    });

    it("does not run again a request whose headers function threw a value that is not an object", async () =>
    {
        let asked = 0;
        const http = createHttpClient({
            baseUrl: "https://api.test",
            headers: () =>
            {
                asked++;
                // oxlint-disable-next-line no-throw-literal
                throw "no token";
            }
        });
        const notes = http.query("/notes", () => ({}), { retry: 5, backoff: 1 });
        await vi.waitFor(() => expect(notes.error.get()).toBe("no token"));
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect([notes.attempt.get(), asked]).toEqual([1, 1]);
    });

    it("does not run again a request whose body was a stream, which a request reads once", async () =>
    {
        const { transport, requests } = recorder(() => new Response(null, { status: 503 }));
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        const body = new ReadableStream({
            start(controller)
            {
                controller.enqueue(new TextEncoder().encode("q=1"));
                controller.close();
            }
        });
        const results = http.query("/search", () => ({ method: "post", body }), { retry: 2, backoff: 1 });
        await vi.waitFor(() => expect(results.error.get()).toBeInstanceOf(ProblemError));
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect((results.error.get() as ProblemError).response.status).toBe(503);
        expect(results.attempt.get()).toBe(1);
        expect(requests).toHaveLength(1);
    });

    it("ends a query at once with the reason when its caller's signal aborts while a retry waits, and sends nothing more", async () =>
    {
        const { transport, requests } = recorder(() => new Response(null, { status: 503 }));
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        const caller = new AbortController();
        const notes = http.query("/notes", () => ({}), { retry: 5, backoff: 60_000, signal: caller.signal });
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(1);
        expect(notes.pending.get()).toBe(true);
        const reason = new Error("left the page");
        caller.abort(reason);
        await vi.waitFor(() => expect(notes.error.get()).toBe(reason));
        expect(notes.status.get()).toBe("error");
        expect(notes.attempt.get()).toBe(1);
        expect(requests).toHaveLength(1);
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
    });

    it("stops listening to the caller's signal when the query is disposed while a retry waits", async () =>
    {
        const { transport, requests } = recorder(() => new Response(null, { status: 503 }));
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        const caller = new AbortController();
        const owned = scope(() => http.query("/notes", () => ({}), { retry: 5, backoff: 60_000, signal: caller.signal }));
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(1);
        owned.dispose();
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
        caller.abort();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(requests).toHaveLength(1);
    });

    it("stops listening to the caller's signal when the query goes idle while a retry waits", async () =>
    {
        const { transport, requests } = recorder(() => new Response(null, { status: 503 }));
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        const caller = new AbortController();
        const search = signal<string | undefined>("a");
        const notes = http.query("/notes", () => (search.get() === undefined ? undefined : { query: { q: search.get() } }), { retry: 5, backoff: 60_000, signal: caller.signal });
        await vi.waitFor(() => expect(requests).toHaveLength(1));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(1);
        search.set(undefined);
        expect(notes.status.get()).toBe("idle");
        expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
    });

    it("reads the call options again for every run, as a reload shows", async () =>
    {
        const { transport, requests } = recorder();
        const http = createHttpClient({ baseUrl: "https://api.test", transport });
        const options: { headers: Record<string, string> } = { headers: { authorization: "Bearer a" } };
        const notes = http.query("/notes", () => ({}), options);
        await vi.waitFor(() => expect(notes.status.get()).toBe("resolved"));
        options.headers = { authorization: "Bearer b" };
        notes.reload();
        await vi.waitFor(() => expect(requests).toHaveLength(2));
        expect(requests.map((request) => request.headers.get("authorization"))).toEqual(["Bearer a", "Bearer b"]);
    });

    it("gives each run its own timeout, and runs again one that timed out", async () =>
    {
        let runs = 0;
        const http = createHttpClient({
            baseUrl: "https://api.test",
            transport: async () =>
            {
                runs++;
                return runs === 1 ? new Promise<Response>(() => undefined) : Response.json({ ok: true });
            }
        });
        const notes = http.query<{ ok: boolean }>("/notes", () => ({}), { timeout: 20, retry: 1, backoff: 1 });
        await vi.waitFor(() => expect(notes.get()).toEqual({ ok: true }));
        expect(runs).toBe(2);
    });
});
