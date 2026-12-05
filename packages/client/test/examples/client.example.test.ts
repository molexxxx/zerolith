// Executed examples for the client guide.
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Problem, signal } from "zerolith";
import { ProblemError, createClient, createHttpClient } from "@zerolith/client";
import { type OpenApiDocument, generateClient } from "@zerolith/client/generate";
import { type Api, type Note, type NotePage, routes } from "../fixtures/notes.api.ts";

const notes: Note[] = [
    { id: "1", title: "Routing", tags: ["guide"], visibility: "public" },
    { id: "2", title: "Forms", tags: ["guide"], visibility: "public" }
];

function server(request: Request): Response
{
    const url = new URL(request.url);
    if (url.pathname === "/notes")
    {
        const q = url.searchParams.get("q") ?? "";
        return Response.json({ items: notes.filter((note) => note.title.toLowerCase().includes(q.toLowerCase())) });
    }
    const note = notes.find((candidate) => url.pathname === `/notes/${candidate.id}`);
    if (note === undefined)
    {
        const problem: Problem = { title: "No such note", status: 404 };
        return new Response(JSON.stringify(problem), { status: 404, headers: { "content-type": "application/problem+json" } });
    }
    return Response.json(note);
}

afterEach(() =>
{
    vi.unstubAllGlobals();
});

describe("client guide", () =>
{
    it("shows what the generator writes for one operation", async () =>
    {
        const document = JSON.parse(await readFile(new URL("../fixtures/notes.openapi.json", import.meta.url), "utf8")) as OpenApiDocument;
        const generated = generateClient(document);
        const excerpt = `
// #region generated
    getNote: {
        method: "get";
        path: "/notes/{id}";
        params: {
            id: string;
        };
        output: Note;
    };
// #endregion generated
`;
        const lines = excerpt.split("\n");
        expect(generated).toContain(lines.slice(lines.indexOf("// #region generated") + 1, lines.indexOf("// #endregion generated")).join("\n"));
        expect(generated).toContain("getNote: { method: \"get\", path: \"/notes/{id}\" }");
    });

    it("calls operations, reads problems, and queries through signals", async () =>
    {
        vi.stubGlobal("fetch", (request: Request) => Promise.resolve(server(request)));
        // #region client
        const api = createClient<Api>(routes, { baseUrl: "https://notes.example" });

        const note = await api.call("getNote", { params: { id: "1" } });
        const page = await api.call("listNotes", { query: { q: "rout", limit: 10 } });
        // #endregion client
        expect(note.title).toBe("Routing");
        expect(page.items).toHaveLength(1);
        expect(api.request("getNote", { params: { id: "1" } }).url).toBe("https://notes.example/notes/1");
        expect(api.request("listNotes", { query: { q: "rout", limit: 10 } }).url).toBe("https://notes.example/notes?q=rout&limit=10");

        // #region problem
        const notice = signal("");
        try
        {
            await api.call("getNote", { params: { id: "missing" } });
        }
        catch (error)
        {
            if (!(error instanceof ProblemError))
            {
                throw error;
            }
            notice.set(error.problem.title ?? "Request failed");    // "No such note"
        }
        // #endregion problem
        expect(notice.get()).toBe("No such note");
        await expect(api.call("getNote", { params: { id: "missing" } })).rejects.toMatchObject({ problem: { status: 404, title: "No such note" } });

        // #region query
        const search = signal("rout");
        const results = api.query("listNotes", () => ({ query: { q: search.get() } }));
        // #endregion query
        await vi.waitFor(() => expect(results.get()?.items.map((item) => item.title)).toEqual(["Routing"]));
        search.set("form");
        await vi.waitFor(() => expect(results.get()?.items.map((item) => item.title)).toEqual(["Forms"]));
    });

    it("runs a query again after a failure that can pass", async () =>
    {
        let calls = 0;
        vi.stubGlobal("fetch", (request: Request) =>
        {
            calls++;
            return Promise.resolve(calls === 1 ? new Response(null, { status: 503 }) : server(request));
        });
        const api = createClient<Api>(routes, { baseUrl: "https://notes.example" });
        // #region query-retry
        const search = signal("rout");
        const input = () => ({ query: { q: search.get() } });
        const results = api.query("listNotes", input, {
            timeout: 5000,
            retry: 2,
            backoff: 500,
            retryIf: (error) =>
                !(error instanceof ProblemError) || error.response.status >= 500
        });
        // #endregion query-retry
        await vi.waitFor(() => expect(results.get()?.items.map((item) => item.title)).toEqual(["Routing"]), { timeout: 3000 });
        expect(calls).toBe(2);
        expect(results.attempt.get()).toBe(2);
        const missing = api.query("getNote", () => ({ params: { id: "missing" } }), { retry: 2, backoff: 1, retryIf: (error) => !(error instanceof ProblemError) || error.response.status >= 500 });
        await vi.waitFor(() => expect(missing.error.get()).toBeInstanceOf(ProblemError));
        expect(missing.attempt.get()).toBe(1);
    });

    it("calls a backend without a contract", async () =>
    {
        vi.stubGlobal("fetch", (request: Request) => Promise.resolve(server(request)));
        // #region http
        const http = createHttpClient({
            baseUrl: "https://notes.example",
            timeout: 10_000
        });

        const note = await http.call<Note>("/notes/{id}", { params: { id: "1" } });
        const page = await http.call<NotePage>("/notes", {
            query: { q: "rout", limit: 10 }
        });
        // #endregion http
        expect(note).toMatchObject({ id: "1", title: "Routing" });
        expect(page.items.map((item) => item.id)).toEqual(["1"]);

        // #region http-send
        const response = await http.send("/notes/{id}", { params: { id: "1" } });
        const type = response.headers.get("content-type");    // "application/json"
        // #endregion http-send
        expect(type).toContain("application/json");
        expect(response.bodyUsed).toBe(false);
        const refused: unknown = (() =>
        {
            try
            {
                return http.request("//elsewhere.example/notes");
            }
            catch (error)
            {
                return error;
            }
        })();
        expect(refused).toMatchObject({ diagnostic: { code: "request_path_invalid", args: { reason: "authority" } } });
    });
});
