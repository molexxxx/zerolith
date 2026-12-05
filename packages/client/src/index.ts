/**
 * @zerolith/client: a typed HTTP client over a neutral contract. The route
 * table and the types come from `@zerolith/client/generate`, which reads an
 * OpenAPI document; the client itself knows nothing about the server beyond
 * its paths. Failures are RFC 9457 problems, thrown as `ProblemError`.
 */
import { PROBLEM_MEDIA_TYPE, type Problem, type Resource, type ResourceOptions, ZerolithError, diagnostic, hasOwner, isProblem, onDispose, resource } from "zerolith";
import { release } from "./release.js";

/**
 * The HTTP method of an operation, in lowercase: one OpenAPI names, `query`
 * being the HTTP QUERY method, or any other method token, as an OpenAPI 3.2
 * `additionalOperations` entry such as `copy` gives.
 */
export type Method = "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "query" | (string & {});

/** One operation as the generated `Api` interface describes it. */
export interface Operation
{
    /** The HTTP method in lowercase, such as `get`; the request sends it uppercased. */
    readonly method: Method;
    /** The path template, such as `/notes/{id}`, whose placeholders the client fills from `params` with URI-encoded values. */
    readonly path: string;
    /** Path parameters, by the name inside the braces. */
    readonly params?: Record<string, string | number | boolean>;
    /** Query parameters; arrays repeat the key, objects are JSON. */
    readonly query?: Record<string, unknown>;
    /** The request body; JSON unless it is a `FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer`, `ReadableStream`, or string, which are sent as they are. */
    readonly body?: unknown;
    /** What a successful call resolves to. */
    readonly output: unknown;
}

/** What a generated `Api` interface satisfies: every member is an operation. */
export type Contract<A> = { readonly [K in keyof A]: Operation };

/** The runtime half of a contract: the method and path of every operation. */
export type RouteTable<A extends Contract<A>> = { readonly [K in keyof A]: { readonly method: A[K]["method"]; readonly path: A[K]["path"] } };

/** What a call takes: the operation's `params`, `query`, and `body`, as optional as the contract makes them. */
export type Input<Op extends Operation> = Omit<Op, "method" | "path" | "output">;

/** What a call resolves to. */
export type Output<Op extends Operation> = Op["output"];

/** Per-call options. The fetch settings act where fetch sends the request; a message port or a transport that answers in process does not read them. */
export interface CallOptions
{
    /** Becomes the request's `signal`, so aborting it rejects the call under `fetch` or `portTransport`, and under any transport when the call has a timeout, at once and with its reason; `query` joins it with the resource's own signal, keeping the reason of whichever aborts. */
    signal?: AbortSignal;
    /** Headers for this call, set over the client's `headers` so that a name in both takes this value; a `content-type` is left out for a `FormData` body, whose boundary the platform writes. */
    headers?: HeadersInit;
    /** Milliseconds this call may take, in place of the client's `timeout`; 0 gives it no limit, and a value that is not a number or is negative leaves the client's in place. `request` sends nothing, so it starts no timer. */
    timeout?: number;
    /** How the request uses the HTTP cache, as fetch takes it. */
    cache?: RequestCache;
    /** Whether cookies and HTTP authentication go with the request, as fetch takes it; same-origin unless set. */
    credentials?: RequestCredentials;
    /** Subresource integrity metadata the response body must match, as fetch takes it. */
    integrity?: string;
    /** Lets the request outlive the page, as fetch takes it, for a report sent while the page unloads. */
    keepalive?: boolean;
    /** Which origins the request may reach, as fetch takes it; no-cors gives an opaque response, which the client reports as a problem with status 0. */
    mode?: RequestMode;
    /** How the browser ranks the request among others, as fetch takes it. */
    priority?: "high" | "low" | "auto";
    /** How a redirect is handled, as fetch takes it: error fails the call on one, which keeps a custom secret header from following it, and manual gives an opaque redirect, which the client reports as a problem with status 0. */
    redirect?: RequestRedirect;
    /** The request's referrer, as fetch takes it; the empty string sends none. */
    referrer?: string;
    /** The referrer policy, as fetch takes it, such as no-referrer. */
    referrerPolicy?: ReferrerPolicy;
}

/** Options for `query` on either client: the options of the call each run makes, and when a failed run is tried again, as `resource` takes them. Each run has its own timeout, the call's or the client's, and fails with `request_timed_out` past it. */
export interface QueryOptions extends CallOptions
{
    /** How many more runs follow a failed one: none by default, `Infinity` to keep trying. A request that could not be built, a headers function that throws included, one whose body was a stream, or one whose caller's signal has aborted, is not sent again, and an abort while a retry waits ends the query with the signal's reason. */
    retry?: number;
    /** Milliseconds before the first retry, 250 by default, doubling for each retry after it until it reaches 30 seconds. */
    backoff?: number;
    /** Whether a failure is worth another run, given what the run rejected with and its number; every failure is by default, a `ProblemError` for a 404 included. */
    retryIf?: (error: unknown, attempt: number) => boolean;
}

type InputArgs<Op extends Operation> = Record<never, never> extends Input<Op> ? [input?: Input<Op>, options?: CallOptions] : [input: Input<Op>, options?: CallOptions];

/** Sends a request. The default is `fetch`; a test or an Electron bridge can answer in process. */
export type Transport = (request: Request) => Promise<Response>;

/** Options for `createClient`. */
export interface ClientOptions
{
    /** Prepended to every path. Defaults to "", the page's origin in a browser; pass an absolute URL elsewhere. */
    baseUrl?: string;
    /** Sends every request the client builds and resolves with the response. Defaults to the global `fetch`, looked up on each call. */
    transport?: Transport;
    /** Headers sent with every request, or a function returning them, for values such as a bearer token; a `content-type` among them is left out for a `FormData` body, whose boundary the platform writes, and for a `URLSearchParams` body or a `Blob` with a type, which name their own. */
    headers?: HeadersInit | (() => HeadersInit);
    /** Milliseconds a request may take before its signal aborts and the call rejects with `request_timed_out`, until its body is read. No limit by default, nor for a value that is not positive or that a timer cannot hold, about 24.8 days; a call's own `timeout` takes its place. */
    timeout?: number;
}

/** Thrown for a response outside 2xx, carrying the problem the server sent or one built from the status line. */
export class ProblemError extends Error
{
    /** The problem the server sent, with `status` filled from the response when the body omits it, a standard member of the wrong type left out (RFC 9457, section 3.1), and `fields` read as lists of messages; a body that is not a JSON problem, or the response to a HEAD request, which carries no content, yields `status` and a `title` from the status line. */
    readonly problem: Problem;
    /** The response outside 2xx, for its status and headers; its body has already been read when the content type is JSON and the request was not HEAD, and `body` holds what it parsed to. */
    readonly response: Response;
    /** The response's JSON body as the server sent it, before `problem` was read from it, so a member `problem` leaves out, such as a `fields` of another shape or an API's own error list, stays reachable; undefined when the body is not JSON, does not parse, or the request was HEAD. */
    readonly body: unknown;

    /** Wraps `problem`, the `response` it came from, and the parsed `body`; the message is the problem's `title`, or `HTTP <status>` when it has none. */
    constructor(problem: Problem, response: Response, body?: unknown)
    {
        super(problem.title ?? `HTTP ${response.status}`);
        this.name = "ProblemError";
        this.problem = problem;
        this.response = response;
        this.body = body;
    }
}

/** The client for one contract. */
export interface Client<A extends Contract<A>>
{
    /** Calls an operation and resolves with its output, or rejects with a `ProblemError` for a response outside 2xx. */
    call<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Promise<Output<A[K]>>;
    /** A resource over an operation: it calls again when the signals read by `input` change, is idle while `input` returns undefined, and runs again after a failure as `options` says. */
    query<K extends keyof A>(name: K, input: () => Input<A[K]> | undefined, options?: QueryOptions): Resource<Output<A[K]>>;
    /** The `Request` a call would send, for tests and custom transports. */
    request<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Request;
}

/** A path for a client from `createHttpClient`: one that starts with a single slash and follows `baseUrl`, such as `/notes/{id}`, or an absolute URL under `baseUrl`, such as a next-page link the server sent. */
export type HttpPath = `/${string}` | `${string}://${string}`;

/** What a request through `createHttpClient`'s client names besides its path. */
export interface HttpInput
{
    /** The method, `get` when left out, in any case: a method token is sent uppercased, so `patch` sends PATCH, and fetch refuses CONNECT, TRACE, and TRACK. */
    method?: Method;
    /** Values for the `{name}` placeholders in the path before its query, each URI-encoded; a missing, empty, `.`, or `..` value throws a TypeError naming it. */
    params?: Record<string, string | number | boolean>;
    /** Query parameters, after any the path holds: an array repeats its key, an object goes as JSON, and undefined and null are left out. */
    query?: Record<string, unknown>;
    /** The body: a string, FormData, URLSearchParams, Blob, ArrayBuffer, typed array, DataView, or ReadableStream goes as it is, any other value as JSON, and undefined sends none. */
    body?: unknown;
}

/** A client for a backend without an OpenAPI document; each method takes a path under the base URL, the input, and the call's options. */
export interface HttpClient
{
    /** Sends a request and resolves with its body as `T`, which nothing checks: parsed JSON, text, a Blob, or undefined for an empty JSON or text body; a HEAD request resolves with undefined for a JSON or text type and an empty Blob of any other; rejects with a `ProblemError` for a status outside 2xx. */
    call<T = unknown>(path: HttpPath, input?: HttpInput, options?: CallOptions): Promise<T>;
    /** A resource over a request: sent again when the signals `input` reads change, idle while it returns undefined, and run again after a failure as `options` says. */
    query<T = unknown>(path: HttpPath, input: () => HttpInput | undefined, options?: QueryOptions): Resource<T>;
    /** The `Request` a call would send, as the transport receives it, with the call's signal and no timeout; it throws for a path or an input the client refuses. */
    request(path: HttpPath, input?: HttpInput, options?: CallOptions): Request;
    /** Sends a request and resolves with the 2xx `Response` itself, unread, for its status, its headers, or a body to stream; rejects with a `ProblemError` otherwise. The timeout ends when the response arrives, and the call's signal still ends the body. */
    send(path: HttpPath, input?: HttpInput, options?: CallOptions): Promise<Response>;
}

interface LooseInput
{
    params?: Record<string, string | number | boolean>;
    query?: Record<string, unknown>;
    body?: unknown;
}

/** The longest delay a timer holds; browsers and Node fire a longer one at once. */
const LONGEST_TIMER = 2_147_483_647;

/** A method token: RFC 9110, section 9.1, with tokens as section 5.6.2 defines them. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** A single-dot or double-dot URL path segment in every spelling the URL Standard resolves. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** The fetch settings a call passes to its `Request` as they are. */
const SETTINGS = ["cache", "credentials", "integrity", "keepalive", "mode", "priority", "redirect", "referrer", "referrerPolicy"] as const;

/** The timeout a request runs under: the call's over the client's unless the call's is not a number or is negative, so a value read from an unset setting never lifts the client's limit; then none for 0 and for a value that is not positive or that a timer cannot hold, as `resource` reads its own. */
function limitOf(call: number | undefined, client: number | undefined): number | undefined
{
    const ms = call !== undefined && call >= 0 ? call : client;
    return ms !== undefined && ms > 0 && ms <= LONGEST_TIMER ? ms : undefined;
}

/** What an aborted signal rejects with: its reason, or an `AbortError` where the browser keeps none, as Chrome before 98 does. */
function reasonOf(signal: AbortSignal): unknown
{
    return signal.reason ?? new DOMException("The request was aborted", "AbortError");
}

function isRawBody(body: unknown): body is BodyInit
{
    return typeof body === "string" || body instanceof FormData || body instanceof URLSearchParams || body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body) || body instanceof ReadableStream;
}

/** The `Object.prototype.toString` tag of a value, such as `URLSearchParams` or `Array`, for an error message. */
function kindOf(value: unknown): string
{
    return Object.prototype.toString.call(value).slice(8, -1);
}

/** The query string of `query`, without its `?`, or the empty string when it has no pair; a query that is a non-empty string, an iterable, or a `Date` throws a `TypeError` that names the request by `label`, since its values would be lost, and any other value is read by its own keys, as `Object.entries` reads them. A value with no text form, as a function, a symbol, or an object whose `toJSON` returns nothing, throws a `TypeError` that names its key, where it would go as the text `undefined` or a function's source. */
function searchOf(label: string, query: unknown): string
{
    if (query === undefined || query === null)
    {
        return "";
    }
    if (typeof query === "string" ? query !== "" : typeof query === "object" && (typeof (query as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function" || query instanceof Date))
    {
        throw new TypeError(`zerolith/client: ${label} takes its query as an object of names and values, not ${kindOf(query)}`);
    }
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
    {
        if (value === undefined || value === null)
        {
            continue;
        }
        for (const item of Array.isArray(value) ? value : [value])
        {
            if (item === undefined || item === null)
            {
                continue;
            }
            const text = typeof item === "object" ? JSON.stringify(item) as string | undefined : typeof item === "function" || typeof item === "symbol" ? undefined : String(item);
            if (text === undefined)
            {
                throw new TypeError(`zerolith/client: ${label} got a query value for "${key}" that has no text form, as a function, a symbol, or an object whose toJSON returns nothing; send a string, a number, a boolean, or a value JSON can hold`);
            }
            search.append(key, text);
        }
    }
    return search.toString();
}

/** Whether this platform keeps a `ReadableStream` body as a stream: one that cannot turns it into the text "[object ReadableStream]" and labels it `text/plain`, as the streaming-requests guide for Chrome describes, or refuses it. */
function streamsBodies(): boolean
{
    try
    {
        const init: RequestInit & { duplex: "half" } = { method: "POST", body: new ReadableStream(), duplex: "half" };
        return !new Request("https://zerolith.invalid/", init).headers.has("content-type");
    }
    catch
    {
        return false;
    }
}

/** The value `key` names on `target`, read as a property is, except that a name `Object.prototype` defines counts only where `target` or a prototype before `Object.prototype` defines it too, and a function counts as missing; so a getter on a class and a proxy's `get` trap are read, while `toString`, `constructor`, or a method is never taken for a parameter or an operation. */
function lookup(target: object, key: PropertyKey): unknown
{
    let found = !Object.prototype.hasOwnProperty.call(Object.prototype, key);
    for (let current: object | null = target; !found && current !== null && current !== Object.prototype; current = Object.getPrototypeOf(current) as object | null)
    {
        found = Object.prototype.hasOwnProperty.call(current, key);
    }
    if (!found)
    {
        return undefined;
    }
    const value: unknown = (target as Record<PropertyKey, unknown>)[key];
    return typeof value === "function" ? undefined : value;
}

/** Fills each `{name}` in `template` with its URI-encoded value, read from `params` as `lookup` reads it; a missing value, and one that encodes to nothing, `.`, or `..`, which would move the request to another path, throw a `TypeError` naming the request by `label`. */
function fill(label: string, template: string, params: object | null | undefined): string
{
    if (!template.includes("{"))
    {
        return template;
    }
    return template.replace(/\{([^{}]+)\}/g, (_match, name: string) =>
    {
        const value = params === undefined || params === null ? undefined : lookup(params, name);
        if (value === undefined || value === null)
        {
            throw new TypeError(`zerolith/client: ${label} needs the path parameter "${name}"`);
        }
        const segment = encodeURIComponent(String(value));
        if (segment === "" || segment === "." || segment === "..")
        {
            throw new TypeError(`zerolith/client: ${label} got "${segment}" for the path parameter "${name}", which would move the request to another path`);
        }
        return segment;
    });
}

/** The `Request` for a method, a URL, and a body: the client's headers under the call's, `accept` asking for JSON or a problem unless a header sets it, the body as the body rules send it, the call's fetch settings, and `signal`. A body the platform cannot send as given throws a `TypeError` naming the request by `label`. */
function assemble(label: string, method: string, url: string, body: unknown, options: CallOptions, client: ClientOptions, signal: AbortSignal | undefined): Request
{
    const headers = new Headers(typeof client.headers === "function" ? client.headers() : client.headers);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    if (!headers.has("accept"))
    {
        headers.set("accept", `application/json, ${PROBLEM_MEDIA_TYPE}`);
    }
    const init: RequestInit = { method, headers };
    if (signal !== undefined)
    {
        init.signal = signal;
    }
    for (const setting of SETTINGS)
    {
        if (options[setting] !== undefined)
        {
            (init as Record<string, unknown>)[setting] = options[setting];
        }
    }
    if (body !== undefined)
    {
        if (isRawBody(body))
        {
            init.body = body;
            const ownType = body instanceof URLSearchParams || (body instanceof Blob && body.type !== "");
            if (body instanceof FormData || (ownType && !new Headers(options.headers).has("content-type")))
            {
                headers.delete("content-type");
            }
            if (body instanceof ReadableStream)
            {
                if (!streamsBodies())
                {
                    throw new TypeError(`zerolith/client: ${label} has a ReadableStream body, which this platform cannot send as a stream; send a Blob or an ArrayBuffer`);
                }
                (init as RequestInit & { duplex: "half" }).duplex = "half";
            }
        }
        else
        {
            const text = JSON.stringify(body) as string | undefined;
            if (text === undefined)
            {
                throw new TypeError(`zerolith/client: the body of ${label} does not serialize as JSON, as a function or a symbol does not; send a value JSON can hold`);
            }
            init.body = text;
            if (!headers.has("content-type"))
            {
                headers.set("content-type", "application/json");
            }
        }
    }
    return new Request(url, init);
}

/** A successful response's body: JSON parsed, or `undefined` when it is empty or holds only the whitespace JSON allows; text for `text/*` or no type, or `undefined` when it is empty; a `Blob` for any other type, such as an image; and `undefined` for a 204 or a 205. A HEAD response is read without its body, since RFC 9110, section 9.3.2, gives it none: `undefined` for JSON or text, and an empty `Blob` of its type, as a GET's would carry it, otherwise. A stand-in for a `Response` with `json()` and no `text()` is read with `json()`. */
async function readBody(response: Response, method: string): Promise<unknown>
{
    if (method === "HEAD")
    {
        release(response);
    }
    if (response.status === 204 || response.status === 205)
    {
        return undefined;
    }
    const header = response.headers.get("content-type") ?? "";
    const type = header.toLowerCase();
    if (method === "HEAD")
    {
        return type.includes("json") || type === "" || type.startsWith("text/") ? undefined : new Response(null, { headers: { "content-type": header } }).blob();
    }
    if (type.includes("json"))
    {
        if (typeof response.text !== "function")
        {
            return response.json();
        }
        const text = await response.text();
        return /^[\t\n\r ]*$/.test(text) ? undefined : JSON.parse(text);
    }
    if (type === "" || type.startsWith("text/"))
    {
        const text = await response.text();
        return text === "" ? undefined : text;
    }
    return response.blob();
}

/** Calls `run` with a signal that aborts when either `own` or `caller` does, with that signal's reason. It stops listening to `caller` once the call settles and follows `own` until that aborts, so the request's signal lives as long as the resource's request, as it does without a caller's signal. */
async function withSignals<T>(own: AbortSignal, caller: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T>
{
    if (caller === undefined)
    {
        return run(own);
    }
    const combined = new AbortController();
    const fromCaller = (): void => combined.abort(caller.reason);
    if (caller.aborted)
    {
        fromCaller();
    }
    own.addEventListener("abort", () => combined.abort(own.reason), { once: true });
    caller.addEventListener("abort", fromCaller);
    try
    {
        return await run(combined.signal);
    }
    finally
    {
        caller.removeEventListener("abort", fromCaller);
    }
}

/** The members RFC 9457 defines and the types section 3.1 gives them. */
const MEMBERS: Readonly<Record<string, "string" | "number">> = { type: "string", title: "string", status: "number", detail: "string", instance: "string" };

/** The messages of a problem's `fields`, as `@zerolith/forms` reads them: a lone message becomes a list of one, a list keeps its strings, and any other value is left out. The result is a plain object, as `JSON.parse` gives one, with a field named `__proto__` kept as a field. */
function messagesOf(fields: Readonly<Record<string, unknown>>): Record<string, readonly string[]>
{
    const messages: [string, readonly string[]][] = [];
    for (const [field, value] of Object.entries(fields))
    {
        if (typeof value === "string")
        {
            messages.push([field, [value]]);
        }
        else if (Array.isArray(value))
        {
            const kept = value.filter((message): message is string => typeof message === "string");
            if (kept.length > 0)
            {
                messages.push([field, kept]);
            }
        }
    }
    return Object.fromEntries(messages);
}

/** `body` with every standard member of the wrong type left out, as RFC 9457, section 3.1, requires, `fields` read as lists of messages or left out when it is not an object, extension members kept, and `status` filled from the response when missing. */
function standard(body: Problem, status: number): Problem
{
    const problem: Record<string, unknown> = { ...body };
    for (const key of Object.keys(MEMBERS))
    {
        if (Object.prototype.hasOwnProperty.call(problem, key) && typeof problem[key] !== MEMBERS[key])
        {
            delete problem[key];
        }
    }
    if (Object.prototype.hasOwnProperty.call(problem, "fields"))
    {
        const fields = problem["fields"];
        if (fields === null || typeof fields !== "object" || Array.isArray(fields))
        {
            delete problem["fields"];
        }
        else
        {
            problem["fields"] = messagesOf(fields as Readonly<Record<string, unknown>>);
        }
    }
    if (problem["status"] === undefined)
    {
        problem["status"] = status;
    }
    return problem as Problem;
}

/** The `ProblemError` for a response outside 2xx: the problem it carries, read from its JSON body, or one built from the status line. */
async function failure(response: Response, method: string): Promise<ProblemError>
{
    let problem: Problem | undefined;
    let body: unknown;
    if (method === "HEAD")
    {
        release(response);
    }
    else if ((response.headers.get("content-type") ?? "").toLowerCase().includes("json"))
    {
        body = await response.json().catch(() => undefined);
        if (isProblem(body))
        {
            problem = standard(body, response.status);
        }
    }
    return new ProblemError(problem ?? { status: response.status, title: response.statusText === "" ? `HTTP ${response.status}` : response.statusText }, response, body);
}

/** What `call` and `query` make of a response: its body, or a `ProblemError` outside 2xx. */
async function settle(response: Response, method: string): Promise<unknown>
{
    if (response.ok)
    {
        return readBody(response, method);
    }
    throw await failure(response, method);
}

/** What `send` makes of a response: the response itself, unread, or a `ProblemError` outside 2xx. */
async function accepted(response: Response, method: string): Promise<Response>
{
    if (response.ok)
    {
        return response;
    }
    throw await failure(response, method);
}

/**
 * Sends the request `build` makes and settles with what `read` makes of the
 * response. Without a timeout the request carries the caller's signal and
 * the transport decides what an abort does, as in 1.0. With one, the call
 * rejects the moment the timer or the caller's signal fires, with its
 * reason, whatever the transport does; it rejects before it aborts, so the
 * reason is this one even where fetch rejects with an `AbortError` of its
 * own, and a response that arrives after is released unread. `streamed`
 * keeps the caller's signal tied to a response `send` hands over unread.
 */
async function exchange<T>(transport: Transport, call: CallOptions, fallback: number | undefined, build: (signal: AbortSignal | undefined) => Request, read: (response: Response, method: string) => Promise<T>, streamed: boolean): Promise<T>
{
    const ms = limitOf(call.timeout, fallback);
    const caller = call.signal;
    if (ms === undefined)
    {
        const request = build(caller);
        return read(await transport(request), request.method);
    }
    const own = new AbortController();
    const joined = caller !== undefined && streamed && typeof AbortSignal.any === "function" ? AbortSignal.any([caller, own.signal]) : undefined;
    const request = build(joined ?? own.signal);
    if (caller?.aborted === true)
    {
        throw reasonOf(caller);
    }
    let stop!: (reason: unknown) => void;
    const stopped = new Promise<never>((_resolve, reject) =>
    {
        stop = (reason: unknown): void =>
        {
            reject(reason);
            own.abort(reason);
        };
    });
    const follow = (): void =>
    {
        if (caller !== undefined)
        {
            stop(reasonOf(caller));
        }
    };
    caller?.addEventListener("abort", follow, { once: true });
    const timer = setTimeout(() => stop(new ZerolithError(diagnostic("request_timed_out", "error", { method: request.method, ms }))), ms);
    const answered = transport(request).then((response) =>
    {
        if (own.signal.aborted)
        {
            release(response);
            return stopped;
        }
        return read(response, request.method);
    });
    let kept = false;
    try
    {
        const result = await Promise.race([stopped, answered]);
        kept = streamed && caller !== undefined && joined === undefined;
        return result;
    }
    finally
    {
        clearTimeout(timer);
        if (!kept)
        {
            caller?.removeEventListener("abort", follow);
        }
    }
}

/** Whether an input's body is a stream, which a request reads once. */
function streamBody(input: unknown): boolean
{
    return typeof ReadableStream === "function" && typeof input === "object" && input !== null && (input as { body?: unknown }).body instanceof ReadableStream;
}

/**
 * A resource whose every run is one call with the call options in `options`,
 * read again for each run, and run again after a failure as its `retry`,
 * `backoff`, and `retryIf` say, except a failure another run cannot change:
 * a request that could not be built, a body that was a stream, or a caller's
 * signal that aborted. `run` passes the request it built through `sent`. An
 * abort of the failed run's signal while a retry waits ends the query with
 * its reason, sending nothing more; the query going idle ends the wait.
 */
function queried<P, T>(input: () => P | undefined, options: QueryOptions, run: (params: P, call: CallOptions, sent: (request: Request) => Request) => Promise<T>): Resource<T>
{
    let built = false;
    let once = false;
    let caller: AbortSignal | undefined;
    let retrying = false;
    let waiting: AbortSignal | undefined;
    const sent = (request: Request): Request =>
    {
        built = true;
        return request;
    };
    const end = (): void =>
    {
        waiting = undefined;
        made.reload();
    };
    const unwait = (): void =>
    {
        waiting?.removeEventListener("abort", end);
        waiting = undefined;
    };
    const patience: ResourceOptions<P, T> = {
        params: () =>
        {
            let next: P | undefined;
            try
            {
                next = input();
            }
            finally
            {
                if (next === undefined)
                {
                    unwait();
                    retrying = false;
                }
            }
            return next;
        },
        loader: ({ params, abort }) =>
        {
            unwait();
            const again = retrying;
            retrying = false;
            built = false;
            once = streamBody(params);
            caller = options.signal;
            if (again && caller?.aborted === true)
            {
                return Promise.reject(reasonOf(caller));
            }
            return withSignals(abort, caller, (signal) => run(params, { ...options, signal }, sent));
        },
        retryIf: (error, attempt) =>
        {
            if (!built || once || caller?.aborted === true || (options.retryIf !== undefined && !options.retryIf(error, attempt)))
            {
                return false;
            }
            retrying = true;
            if (caller !== undefined)
            {
                waiting = caller;
                caller.addEventListener("abort", end, { once: true });
            }
            return true;
        }
    };
    if (options.retry !== undefined)
    {
        patience.retry = options.retry;
    }
    if (options.backoff !== undefined)
    {
        patience.backoff = options.backoff;
    }
    const made = resource(patience);
    if (hasOwner())
    {
        onDispose(unwait);
    }
    return made;
}

/**
 * Creates a client for a generated route table. `routes` and the `Api`
 * type parameter come from the same generated module, so an operation
 * name, its parameters, its body, and its output are checked together.
 */
export function createClient<A extends Contract<A>>(routes: RouteTable<A>, options: ClientOptions = {}): Client<A>
{
    const transport: Transport = options.transport ?? ((request) => fetch(request));
    const request = (name: keyof A, input: LooseInput | undefined, callOptions: CallOptions | undefined, signal: AbortSignal | undefined = callOptions?.signal): Request =>
    {
        const route = lookup(routes, name) as { method: Method; path: string } | undefined;
        if (route === undefined)
        {
            throw new TypeError(`zerolith/client: unknown operation "${String(name)}"`);
        }
        const method = route.method.toUpperCase();
        const label = `${method} ${route.path}`;
        const path = fill(label, route.path, input?.params);
        const search = searchOf(label, input?.query);
        const url = `${(options.baseUrl ?? "").replace(/\/$/, "")}${path}${search === "" ? "" : `?${search}`}`;
        return assemble(label, method, url, input?.body, callOptions ?? {}, options, signal);
    };
    const call = (name: keyof A, input: LooseInput | undefined, callOptions: CallOptions = {}): Promise<unknown> =>
        exchange(transport, callOptions, options.timeout, (signal) => request(name, input, callOptions, signal), settle, false);
    return {
        call<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Promise<Output<A[K]>>
        {
            return call(name, args[0] as LooseInput | undefined, args[1]) as Promise<Output<A[K]>>;
        },
        query<K extends keyof A>(name: K, input: () => Input<A[K]> | undefined, queryOptions: QueryOptions = {}): Resource<Output<A[K]>>
        {
            return queried<Input<A[K]>, Output<A[K]>>(input, queryOptions, (params, callOptions, sent) => exchange(transport, callOptions, options.timeout, (signal) => sent(request(name, params as LooseInput, callOptions, signal)), settle, false) as Promise<Output<A[K]>>);
        },
        request<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Request
        {
            return request(name, args[0] as LooseInput | undefined, args[1]);
        }
    };
}

/** A plain client's base as checked: the value it came from, the string paths are joined to, and the parsed root of an absolute one. */
interface Base
{
    readonly source: string;
    readonly base: string;
    readonly root: URL | undefined;
}

/** The `request_path_invalid` error for a reason; it names the rule and never the path, which can carry an identifier or a token. */
function refused(reason: string): ZerolithError
{
    return new ZerolithError(diagnostic("request_path_invalid", "error", { reason }));
}

/** Why the plain client does not send a filled path, by the rules the URL parser cannot read as written, or undefined when none applies; `start` and `outside` need the parse and are checked after it. */
function refusal(path: string): string | undefined
{
    for (let index = 0; index < path.length; index++)
    {
        const code = path.charCodeAt(index);
        if (code === 0x5c)
        {
            return "backslash";
        }
        if (code <= 0x20 || code === 0x7f)
        {
            return "character";
        }
        if (code === 0x23)
        {
            return "fragment";
        }
    }
    if (path.startsWith("//"))
    {
        return "authority";
    }
    const end = path.indexOf("?");
    const route = end === -1 ? path : path.slice(0, end);
    if ((route.includes(".") || route.includes("%")) && route.split("/").some((segment) => DOT_SEGMENT.test(segment)))
    {
        return "dot-segment";
    }
    return undefined;
}

/** Checks `baseUrl` as the plain client takes it: empty, a path from the root such as `/api`, or an absolute URL without a query, a fragment, or credentials; one trailing slash is dropped. */
function checkBase(baseUrl: unknown): Base
{
    const source = baseUrl ?? "";
    if (typeof source !== "string")
    {
        throw new TypeError(`zerolith/client: baseUrl must be a string, not ${kindOf(source)}`);
    }
    const invalid = (): TypeError => new TypeError(`zerolith/client: baseUrl must be empty, a path from the root such as /api, or an absolute URL such as https://api.example/v1, without a query or a fragment; got "${source}"`);
    const base = source.endsWith("/") ? source.slice(0, -1) : source;
    if (source.includes("?") || refusal(base) !== undefined)
    {
        throw invalid();
    }
    if (base === "" || base.startsWith("/"))
    {
        return { source, base, root: undefined };
    }
    let root: URL;
    try
    {
        root = new URL(`${base}/`);
    }
    catch
    {
        throw invalid();
    }
    if (root.username !== "" || root.password !== "")
    {
        throw invalid();
    }
    return { source, base, root };
}

/** The URL a base resolves to: an absolute base's own, or a relative one's against the page or the worker, as fetch resolves a request; with no page, as in server rendering, a TypeError that asks for an absolute base. */
function rootOf(checked: Base): URL
{
    if (checked.root !== undefined)
    {
        return checked.root;
    }
    try
    {
        return new URL(new Request(`${checked.base}/`).url);
    }
    catch
    {
        throw new TypeError(`zerolith/client: the baseUrl "${checked.source}" is relative, and there is no page to resolve it against, as in server rendering; give the client an absolute baseUrl, such as the backend's own address`);
    }
}

/** The URL of a plain client's request: the path with its placeholders filled before its query, checked, joined to the base or read as an absolute URL under it, and `query` after any query it holds. */
function locate(label: string, path: string, input: HttpInput, checked: Base): string
{
    const cut = path.indexOf("?");
    const filled = cut === -1 ? fill(label, path, input.params) : fill(label, path.slice(0, cut), input.params) + path.slice(cut);
    const reason = refusal(filled);
    if (reason !== undefined)
    {
        throw refused(reason);
    }
    const root = rootOf(checked);
    let target: URL;
    if (filled.startsWith("/"))
    {
        target = new URL(checked.base + filled, root);
    }
    else
    {
        try
        {
            target = new URL(filled);
        }
        catch
        {
            throw refused("start");
        }
    }
    if (target.protocol !== root.protocol || target.host !== root.host || target.username !== "" || target.password !== "" || !`${target.pathname}/`.startsWith(root.pathname))
    {
        throw refused("outside");
    }
    const search = searchOf(label, input.query);
    if (search !== "")
    {
        const existing = target.search.slice(1);
        target.search = existing === "" ? search : existing.endsWith("&") ? existing + search : `${existing}&${search}`;
    }
    return target.href;
}

/** The input of a plain client's request, refused with a TypeError unless it is an object of `method`, `params`, `query`, and `body`, so data meant for the body cannot be sent as an empty GET. */
function inputOf(shown: string, input: unknown): HttpInput
{
    if (input === undefined)
    {
        return {};
    }
    if (kindOf(input) !== "Object")
    {
        throw new TypeError(`zerolith/client: the input of a request to ${shown} is an object of method, params, query, and body, not ${kindOf(input)}`);
    }
    for (const key of Object.keys(input as object))
    {
        if (key !== "method" && key !== "params" && key !== "query" && key !== "body")
        {
            throw new TypeError(`zerolith/client: the input of a request to ${shown} has "${key}", which is not method, params, query, or body; data goes in body or query, and signal, headers, timeout, and fetch's settings go in the options after the input`);
        }
    }
    return input as HttpInput;
}

/** The method a plain client sends: GET when none is given, a method token uppercased, and any other string as it is, for the Request to refuse. */
function methodOf(method: unknown): string
{
    if (method === undefined)
    {
        return "GET";
    }
    if (typeof method !== "string")
    {
        throw new TypeError(`zerolith/client: a method is a string, such as "post", not ${kindOf(method)}`);
    }
    return TOKEN.test(method) ? method.toUpperCase() : method;
}

/**
 * Creates a client for a backend without an OpenAPI document. A request
 * names its path under `baseUrl`, whose `{name}` placeholders are filled
 * from `params`, and a path that could leave `baseUrl` fails with
 * `request_path_invalid`, so every URL the client builds stays under the
 * base. A redirect is fetch's to follow, with every header but
 * `Authorization` when it crosses origins; `redirect: "error"` keeps a
 * secret header from following one. Bodies, responses, problems, timeouts,
 * and the transport work as they do for `createClient`.
 */
export function createHttpClient(options: ClientOptions = {}): HttpClient
{
    const transport: Transport = options.transport ?? ((request) => fetch(request));
    let checked = checkBase(options.baseUrl);
    const build = (path: unknown, input: unknown, callOptions: CallOptions, signal: AbortSignal | undefined): Request =>
    {
        if (typeof path !== "string")
        {
            throw refused("type");
        }
        if ((options.baseUrl ?? "") !== checked.source)
        {
            checked = checkBase(options.baseUrl);
        }
        const cut = path.indexOf("?");
        const shown = cut === -1 ? path : path.slice(0, cut);
        const loose = inputOf(shown, input);
        const method = methodOf(loose.method);
        const label = `${method} ${shown}`;
        return assemble(label, method, locate(label, path, loose, checked), loose.body, callOptions, options, signal);
    };
    const call = <T>(path: HttpPath, input: HttpInput | undefined, callOptions: CallOptions): Promise<T> =>
        exchange(transport, callOptions, options.timeout, (signal) => build(path, input, callOptions, signal), settle, false) as Promise<T>;
    return {
        call<T = unknown>(path: HttpPath, input?: HttpInput, callOptions: CallOptions = {}): Promise<T>
        {
            return call<T>(path, input, callOptions);
        },
        query<T = unknown>(path: HttpPath, input: () => HttpInput | undefined, queryOptions: QueryOptions = {}): Resource<T>
        {
            return queried<HttpInput, T>(input, queryOptions, (params, callOptions, sent) => exchange(transport, callOptions, options.timeout, (signal) => sent(build(path, params, callOptions, signal)), settle, false) as Promise<T>);
        },
        request(path: HttpPath, input?: HttpInput, callOptions: CallOptions = {}): Request
        {
            return build(path, input, callOptions, callOptions.signal);
        },
        send(path: HttpPath, input?: HttpInput, callOptions: CallOptions = {}): Promise<Response>
        {
            return exchange(transport, callOptions, options.timeout, (signal) => build(path, input, callOptions, signal), accepted, true);
        }
    };
}
