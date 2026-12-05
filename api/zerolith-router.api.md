# @zerolith/router

Every export of `@zerolith/router` with its signature, generated from the source by `npm run api`. The docs build fails while the exports differ from this file, so a change to the public API shows up here in review.

```ts
function createRouter<const T extends RouteTable>(routes: T | (() => T), options?: RouterOptions): Router<T>
function defineRoutes<T extends RouteTable>(routes: T): T
function lazy<Params, Data>(loader: () => Promise<RouteView<Params, Data>>): LazyView<Params, Data>
function route<const Path extends string, Data = undefined>(definition: RouteDefinition<Path, Data>): RouteDefinition<Path, Data>

interface AnyRoute
{
    readonly path: string
    readonly view: unknown
    readonly load?: unknown
    readonly head?: unknown
}

interface EmbeddedRouteState
{
    readonly name: string
    readonly href: string
    readonly data: unknown
}

interface Head
{
    title?: string
    description?: string
}

interface HeadContext
{
    url: URL
    name: string | undefined
}

interface LazyView<Params, Data>
{
    readonly lazy: () => Promise<RouteView<Params, Data>>
}

interface LoadContext<Params>
{
    params: Params
    url: URL
    abort: AbortSignal
}

interface NavigationEvent
{
    readonly type: "start" | "commit" | "error" | "cancel"
    readonly id: number
    readonly url: URL
    readonly mode: "push" | "replace" | "pop"
    readonly name?: string | undefined
    readonly error?: unknown
}

interface RouteContext<Params, Data>
{
    params: Params
    data: Data
    url: URL
}

interface RouteDefinition<Path extends string = string, Data = undefined>
{
    path: Path
    view: RouteView<ParamsOf<Path>, Data> | LazyView<ParamsOf<Path>, Data>
    load?: (context: LoadContext<ParamsOf<Path>>) => Promise<Data>
    head?: Head | ((context: RouteContext<ParamsOf<Path>, Data>) => Head)
}

interface Router<T extends RouteTable>
{
    readonly current: ReadableSignal<Match<T> | undefined>
    readonly url: ReadableSignal<URL>
    readonly pending: ReadableSignal<boolean>
    readonly head: ReadableSignal<Head>
    readonly ready: Promise<void>
    href<N extends keyof T & string>(name: N, ...args: HrefArgs<T[N]["path"]>): string
    navigate(to: string, options?: { replace?: boolean; reload?: boolean; shallow?: boolean }): Promise<void>
    guard(check: (to: URL | undefined) => boolean | Promise<boolean>): () => void
    matches(path: string, options?: { exact?: boolean }): ReadableSignal<boolean>
    outlet(): View
    dispose(): void
}

interface RouterOptions
{
    fallback?: (url: URL) => Renderable
    focus?: string
    failed?: (error: unknown, url: URL) => Renderable
    head?: Head | ((context: HeadContext) => Head)
    onError?: (error: unknown, url: URL) => void
    scroll?: boolean
    window?: Window | null
    observe?: (event: NavigationEvent) => void
    base?: string
    hash?: boolean
}

type DataOf<R> = R extends RouteDefinition<infer _Path, infer Data> ? Data : unknown
type HrefArgs<Path extends string> = Record<string, never> extends ParamsOf<Path> ? [] : [ParamsOf<Path>]
type Match<T extends RouteTable = RouteTable> = T extends RouteTable ? { [N in keyof T]: { readonly name: N & string; readonly params: RouteParams<T[N]>; readonly url: URL; readonly data: DataOf<T[N]> } }[keyof T] : never
type ParamsOf<Path extends string> = Path extends `${infer Head}/${infer Rest}` ? ParamsOf<Head> & ParamsOf<Rest> : Path extends `:${infer Name}` ? { [K in Name]: string } : Path extends `*${infer Name}` ? { [K in Name]: string } : {}
type RouteParams<R> = R extends RouteDefinition<infer Path, infer _Data> ? (string extends Path ? Readonly<Record<string, string>> : ParamsOf<Path>) : Readonly<Record<string, string>>
type RouteTable = Readonly<Record<string, AnyRoute>>
type RouteView<Params, Data> = (context: RouteContext<Params, Data>) => Renderable

const ROUTE_STATE_SELECTOR: string
```
