# @zerolith/client

Every export of `@zerolith/client` with its signature, generated from the source by `npm run api`. The docs build fails while the exports differ from this file, so a change to the public API shows up here in review.

```ts
function createClient<A extends Contract<A>>(routes: RouteTable<A>, options?: ClientOptions): Client<A>
function createHttpClient(options?: ClientOptions): HttpClient

class ProblemError extends Error
{
    constructor(problem: Problem, response: Response, body?: unknown)
    readonly problem: Problem
    readonly response: Response
    readonly body: unknown
}

interface CallOptions
{
    signal?: AbortSignal
    headers?: HeadersInit
    timeout?: number
    cache?: RequestCache
    credentials?: RequestCredentials
    integrity?: string
    keepalive?: boolean
    mode?: RequestMode
    priority?: "high" | "low" | "auto"
    redirect?: RequestRedirect
    referrer?: string
    referrerPolicy?: ReferrerPolicy
}

interface Client<A extends Contract<A>>
{
    call<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Promise<Output<A[K]>>
    query<K extends keyof A>(name: K, input: () => Input<A[K]> | undefined, options?: QueryOptions): Resource<Output<A[K]>>
    request<K extends keyof A>(name: K, ...args: InputArgs<A[K]>): Request
}

interface ClientOptions
{
    baseUrl?: string
    transport?: Transport
    headers?: HeadersInit | (() => HeadersInit)
    timeout?: number
}

interface HttpClient
{
    call<T = unknown>(path: HttpPath, input?: HttpInput, options?: CallOptions): Promise<T>
    query<T = unknown>(path: HttpPath, input: () => HttpInput | undefined, options?: QueryOptions): Resource<T>
    request(path: HttpPath, input?: HttpInput, options?: CallOptions): Request
    send(path: HttpPath, input?: HttpInput, options?: CallOptions): Promise<Response>
}

interface HttpInput
{
    method?: Method
    params?: Record<string, string | number | boolean>
    query?: Record<string, unknown>
    body?: unknown
}

interface Operation
{
    readonly method: Method
    readonly path: string
    readonly params?: Record<string, string | number | boolean>
    readonly query?: Record<string, unknown>
    readonly body?: unknown
    readonly output: unknown
}

interface QueryOptions extends CallOptions
{
    retry?: number
    backoff?: number
    retryIf?: (error: unknown, attempt: number) => boolean
}

type Contract<A> = { readonly [K in keyof A]: Operation }
type HttpPath = `/${string}` | `${string}://${string}`
type Input<Op extends Operation> = Omit<Op, "method" | "path" | "output">
type Method = "get" | "put" | "post" | "delete" | "options" | "head" | "patch" | "query" | (string & {})
type Output<Op extends Operation> = Op["output"]
type RouteTable<A extends Contract<A>> = { readonly [K in keyof A]: { readonly method: A[K]["method"]; readonly path: A[K]["path"] } }
type Transport = (request: Request) => Promise<Response>
```
