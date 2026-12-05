import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ZerolithError } from "zerolith";
import { type HttpPath, createHttpClient } from "@zerolith/client";

/**
 * Randomized paths, values, queries, and links through the plain client. A
 * request it builds stays under its base URL, with the segments the path
 * names and no others, and a request it refuses fails with one of its own
 * errors; a placeholder's value arrives as exactly one encoded segment, a
 * query round-trips, and an absolute link is accepted exactly when it is
 * under the base.
 */

const pieces = [
    "/", "//", "\\", ".", "..", "%2e", "%2E", ".%2e", "%2e.",
    "?", "#", "&", "=", "@", ":", "{id}", "{", "}", "%", "%25", "%2F", "%5C",
    "\t", "\n", "\r", "\0", String.fromCharCode(0x7f), " ",
    String.fromCodePoint(0x3002), String.fromCodePoint(0xff0e), String.fromCodePoint(0xff0f),
    String.fromCodePoint(0x1f600), String.fromCharCode(0xd800), "a", "notes", "evil.test", "constructor", "__proto__"
];

const piece = fc.oneof(fc.constantFrom(...pieces), fc.string({ unit: "binary", maxLength: 4 }));

/** Paths built a segment at a time, so a whole `.`, `..`, or `%2e` segment comes up as often as one inside a name. */
const templates = fc.array(fc.array(piece, { minLength: 0, maxLength: 3 }).map((parts) => parts.join("")), { minLength: 1, maxLength: 5 }).map((segments) => `/${segments.join("/")}`);

const values = fc.oneof(piece, fc.array(piece, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("")), fc.integer(), fc.double(), fc.boolean());

const bases = ["https://api.test", "https://api.test/v1", "https://api.test/v1/", "app://notes", "app://notes/v1"];

/** The path of a base as the client keeps it, without its trailing slash. */
function basePath(base: string): string
{
    const path = new URL(base).pathname;
    return path.endsWith("/") ? path.slice(0, -1) : path;
}

/** What the client throws for a path it refuses or an input it cannot send; anything else is a failure of the property. */
function refusedOrInvalid(error: unknown): boolean
{
    return (error instanceof ZerolithError && error.diagnostic.code === "request_path_invalid") || error instanceof TypeError || error instanceof URIError;
}

/** The URL `request` builds, or the error it throws. */
function attempt(build: () => Request): URL | { error: unknown }
{
    try
    {
        return new URL(build().url);
    }
    catch (error)
    {
        return { error };
    }
}

describe("the plain client's paths, by property", () =>
{
    it("builds only URLs under the base, with the segments the filled path names", () =>
    {
        fc.assert(fc.property(fc.constantFrom(...bases), templates, values, (base, template, value) =>
        {
            const http = createHttpClient({ baseUrl: base });
            const built = attempt(() => http.request(template as HttpPath, { params: { id: value } }));
            if ("error" in built)
            {
                expect(refusedOrInvalid(built.error), String(built.error)).toBe(true);
                return;
            }
            const root = new URL(`${base.endsWith("/") ? base.slice(0, -1) : base}/`);
            expect(built.protocol).toBe(root.protocol);
            expect(built.host).toBe(root.host);
            expect(`${built.pathname}/`.startsWith(root.pathname)).toBe(true);
            expect(built.hash).toBe("");
            const cut = template.indexOf("?");
            const route = cut === -1 ? template : template.slice(0, cut);
            const filled = route.replace(/\{([^{}]+)\}/g, (_match, name: string) => (name === "id" ? encodeURIComponent(String(value)) : `{${name}}`));
            expect(built.pathname.split("/")).toHaveLength(`${basePath(base)}${filled}`.split("/").length);
        }), { numRuns: 1000 });
    });

    it("sends a placeholder's value as exactly one encoded segment, or refuses it", () =>
    {
        fc.assert(fc.property(values, (value) =>
        {
            const http = createHttpClient({ baseUrl: "https://api.test/v1" });
            const built = attempt(() => http.request("/files/{name}", { params: { name: value } }));
            let encoded: string | undefined;
            try
            {
                encoded = encodeURIComponent(String(value));
            }
            catch
            {
                encoded = undefined;
            }
            if (encoded === undefined || encoded === "" || encoded === "." || encoded === "..")
            {
                expect("error" in built).toBe(true);
                return;
            }
            expect("error" in built ? built.error : built.pathname).toBe(`/v1/files/${encoded}`);
        }));
    });

    it("keeps a path's own query and adds every query value after it, as URLSearchParams reads them back", () =>
    {
        const entries = fc.array(fc.tuple(fc.string({ unit: "binary", maxLength: 6 }), fc.string({ unit: "binary", maxLength: 6 })), { maxLength: 5 });
        fc.assert(fc.property(entries, (pairs) =>
        {
            const query: Record<string, string> = Object.create(null) as Record<string, string>;
            for (const [key, value] of pairs)
            {
                query[key] = value;
            }
            const http = createHttpClient({ baseUrl: "https://api.test" });
            const url = new URL(http.request("/notes?fixed=1", { query }).url);
            expect([...url.searchParams]).toEqual([["fixed", "1"], ...Object.entries(query).map(([key, value]) => [key.toWellFormed(), value.toWellFormed()])]);
        }));
    });

    it("accepts an absolute link exactly when it has the base's scheme, host, and port, no credentials, and a path under the base's", () =>
    {
        const links = fc.record({
            scheme: fc.constantFrom("https", "http", "app"),
            host: fc.constantFrom("api.test", "evil.test", "api.test.evil.test", "notes", "notes.evil"),
            port: fc.constantFrom("", ":443", ":80", ":8443"),
            credentials: fc.constantFrom("", "user@", "user:secret@"),
            path: fc.constantFrom("", "/", "/v1", "/v1/", "/v1/notes", "/v10", "/v1x/notes", "/V1", "/notes")
        });
        const defaults: Record<string, string> = { https: ":443", http: ":80" };
        fc.assert(fc.property(fc.constantFrom(...bases), links, (base, link) =>
        {
            const http = createHttpClient({ baseUrl: base });
            const href = `${link.scheme}://${link.credentials}${link.host}${link.port}${link.path}`;
            const built = attempt(() => http.request(href as HttpPath));
            const parsed = new URL(base);
            const scheme = parsed.protocol.slice(0, -1);
            const host = parsed.host;
            const port = link.port === defaults[link.scheme] ? "" : link.port;
            const under = `${link.path === "" ? "/" : link.path}/`.startsWith(`${basePath(base)}/`);
            const accepted = link.scheme === scheme && `${link.host}${port}` === host && link.credentials === "" && under;
            if (accepted)
            {
                expect("error" in built ? built.error : "built").toBe("built");
                return;
            }
            expect("error" in built ? built.error : href).toMatchObject({ diagnostic: { code: "request_path_invalid", args: { reason: "outside" } } });
        }));
    });
});
