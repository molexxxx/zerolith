/**
 * @zerolith/client: a typed HTTP client over a neutral contract. The route
 * table and the types come from `@zerolith/client/generate`, which reads an
 * OpenAPI document; the client itself knows nothing about the server beyond
 * its paths. Failures are RFC 9457 problems, thrown as `ProblemError`.
 */
import { PROBLEM_MEDIA_TYPE, type Problem, type Resource, ZerolithError, diagnostic, isProblem, resource } from "zerolith";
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
    /** A resource over an operation: it calls again when the signals read by `input` change, and is idle while `input` returns undefined. */
    query<K extends keyof A>(name: K, input: () => Input<A[K]> | undefined, options?: CallOptions): Resource<Output<A[K]>>;
    /** The `Request` a call would send, for tests and custom transports. */
    request<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Request;
}

interface LooseInput
{
    params?: Record<string, string | number | boolean>;
    query?: Record<string, unknown>;
    body?: unknown;
}

/** The longest delay a timer holds; browsers and Node fire a longer one at once. */
const LONGEST_TIMER = 2_147_483_647;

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

/** The query string of `query`, from `?`, or nothing when it has no pair; a query that is a non-empty string, an iterable, or a `Date` throws a `TypeError` that names `route`, since its values would be lost, and any other value is read by its own keys, as `Object.entries` reads them. A value with no text form, as a function, a symbol, or an object whose `toJSON` returns nothing, throws a `TypeError` that names its key, where it would go as the text `undefined` or a function's source. */
function searchOf(route: { method: Method; path: string }, query: unknown): string
{
    if (query === undefined || query === null)
    {
        return "";
    }
    if (typeof query === "string" ? query !== "" : typeof query === "object" && (typeof (query as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function" || query instanceof Date))
    {
        throw new TypeError(`zerolith/client: ${route.method.toUpperCase()} ${route.path} takes its query as an object of names and values, not ${kindOf(query)}`);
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
                throw new TypeError(`zerolith/client: ${route.method.toUpperCase()} ${route.path} got a query value for "${key}" that has no text form, as a function, a symbol, or an object whose toJSON returns nothing; send a string, a number, a boolean, or a value JSON can hold`);
            }
            search.append(key, text);
        }
    }
    const encoded = search.toString();
    return encoded === "" ? "" : `?${encoded}`;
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

function buildRequest(route: { method: Method; path: string }, input: LooseInput, options: CallOptions, client: ClientOptions, signal: AbortSignal | undefined): Request
{
    const path = route.path.replace(/\{([^{}]+)\}/g, (_match, name: string) =>
    {
        const params: object | null | undefined = input.params;
        const value = params === undefined || params === null ? undefined : lookup(params, name);
        if (value === undefined || value === null)
        {
            throw new TypeError(`zerolith/client: ${route.method.toUpperCase()} ${route.path} needs the path parameter "${name}"`);
        }
        const segment = encodeURIComponent(String(value));
        if (segment === "" || segment === "." || segment === "..")
        {
            throw new TypeError(`zerolith/client: ${route.method.toUpperCase()} ${route.path} got "${segment}" for the path parameter "${name}", which would move the request to another path`);
        }
        return segment;
    });
    const base = (client.baseUrl ?? "").replace(/\/$/, "");
    const headers = new Headers(typeof client.headers === "function" ? client.headers() : client.headers);
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    if (!headers.has("accept"))
    {
        headers.set("accept", `application/json, ${PROBLEM_MEDIA_TYPE}`);
    }
    const init: RequestInit = { method: route.method.toUpperCase(), headers };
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
    if (input.body !== undefined)
    {
        if (isRawBody(input.body))
        {
            init.body = input.body;
            const ownType = input.body instanceof URLSearchParams || (input.body instanceof Blob && input.body.type !== "");
            if (input.body instanceof FormData || (ownType && !new Headers(options.headers).has("content-type")))
            {
                headers.delete("content-type");
            }
            if (input.body instanceof ReadableStream)
            {
                if (!streamsBodies())
                {
                    throw new TypeError(`zerolith/client: ${route.method.toUpperCase()} ${route.path} has a ReadableStream body, which this platform cannot send as a stream; send a Blob or an ArrayBuffer`);
                }
                (init as RequestInit & { duplex: "half" }).duplex = "half";
            }
        }
        else
        {
            const text = JSON.stringify(input.body) as string | undefined;
            if (text === undefined)
            {
                throw new TypeError(`zerolith/client: the body of ${route.method.toUpperCase()} ${route.path} does not serialize as JSON, as a function or a symbol does not; send a value JSON can hold`);
            }
            init.body = text;
            if (!headers.has("content-type"))
            {
                headers.set("content-type", "application/json");
            }
        }
    }
    return new Request(`${base}${path}${searchOf(route, input.query)}`, init);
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

async function settle(response: Response, method: string): Promise<unknown>
{
    if (response.ok)
    {
        return readBody(response, method);
    }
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
    throw new ProblemError(problem ?? { status: response.status, title: response.statusText === "" ? `HTTP ${response.status}` : response.statusText }, response, body);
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
        return buildRequest(route, input ?? {}, callOptions ?? {}, options, signal);
    };
    const call = async (name: keyof A, input: LooseInput | undefined, callOptions: CallOptions = {}): Promise<unknown> =>
    {
        const ms = limitOf(callOptions.timeout, options.timeout);
        if (ms === undefined)
        {
            const sent = request(name, input, callOptions);
            return settle(await transport(sent), sent.method);
        }
        const own = new AbortController();
        const sent = request(name, input, callOptions, own.signal);
        const caller = callOptions.signal;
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
        const timer = setTimeout(() => stop(new ZerolithError(diagnostic("request_timed_out", "error", { method: sent.method, ms }))), ms);
        const read = transport(sent).then((response) =>
        {
            if (own.signal.aborted)
            {
                release(response);
                return stopped;
            }
            return settle(response, sent.method);
        });
        try
        {
            return await Promise.race([stopped, read]);
        }
        finally
        {
            clearTimeout(timer);
            caller?.removeEventListener("abort", follow);
        }
    };
    return {
        call<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Promise<Output<A[K]>>
        {
            return call(name, args[0] as LooseInput | undefined, args[1]) as Promise<Output<A[K]>>;
        },
        query<K extends keyof A>(name: K, input: () => Input<A[K]> | undefined, callOptions: CallOptions = {}): Resource<Output<A[K]>>
        {
            return resource<Input<A[K]>, Output<A[K]>>({
                params: input,
                loader: ({ params, abort }) => withSignals(abort, callOptions.signal, (signal) => call(name, params as LooseInput, { ...callOptions, signal }) as Promise<Output<A[K]>>)
            });
        },
        request<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Request
        {
            return request(name, args[0] as LooseInput | undefined, args[1]);
        }
    };
}
