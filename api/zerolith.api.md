# zerolith

Every export of `zerolith` with its signature, generated from the source by `npm run api`. The docs build fails while the exports differ from this file, so a change to the public API shows up here in review.

```ts
function batch<T>(fn: () => T): T
function boundary(content: () => Renderable, fallback: Fallback): View
function computed<T>(fn: () => T, options?: SignalOptions<T>): ReadableSignal<T>
function context<T>(initial: T): Context<T>
function css(strings: TemplateStringsArray, ...values: ReadonlyArray<number | Styles>): Styles
function diagnostic(code: DiagnosticCode, severity: DiagnosticSeverity, args?: DiagnosticArgs): Diagnostic
function each<T>(items: ReadableSignal<readonly T[]> | readonly T[], key: KeyOf<T>, row: RowOf<T>): View
function effect(fn: EffectFunction): () => void
function hasOwner(): boolean
function html(strings: TemplateStringsArray, ...values: unknown[]): View
function hydrate(view: Renderable | (() => Renderable), target: MountTarget): HydrateResult
function isProblem(value: unknown): value is Problem
function isTracking(): boolean
function keyed<K>(key: K extends (...args: never[]) => unknown ? "a signal or a value, not a function: pass the computed value" : K, view: () => Renderable): View
function match<V extends string | number>(value: ReadableSignal<V> | V, ...choice: [{ readonly [K in V]: () => Renderable }] | [{ readonly [K in V]?: () => Renderable }, () => Renderable]): View
function onDiagnostic(listener: DiagnosticListener): () => void
function onDispose(fn: () => void): void
function render(view: Renderable | (() => Renderable), target: MountTarget): Root
function report(record: Diagnostic): void
function resource<P, T>(options: ResourceOptions<P, T>): Resource<T>
function scope<T>(fn: () => T): Scope<T>
function signal<T>(initial: T, options?: SignalOptions<T>): Signal<T>
function svg(strings: TemplateStringsArray, ...values: unknown[]): View
function unsafeHtml(markup: string): View
function untracked<T>(fn: () => T): T
function when<C>(condition: C extends (...args: never[]) => unknown ? "a signal or a value, not a function: pass the computed value" : C, then: () => Renderable, otherwise?: () => Renderable): View

class ZerolithError extends Error
{
    constructor(record: Diagnostic)
    readonly diagnostic: Diagnostic
}

interface Context<T>
{
    provide<R>(value: T, fn: () => R): R
    read(): T
}

interface Diagnostic
{
    code: string
    severity: DiagnosticSeverity
    cause: string
    fix: string
    url: string
    args?: DiagnosticArgs
}

interface DiagnosticText
{
    cause: string
    fix: string
}

interface HydrateResult extends Root
{
    readonly mismatches: readonly HydrationMismatch[]
}

interface HydrationMismatch
{
    kind: "text" | "missing" | "extra" | "structure" | "root"
    expected?: string
    found?: string
}

interface LoaderContext<P>
{
    params: P
    abort: AbortSignal
}

interface Problem
{
    type?: string
    title?: string
    status?: number
    detail?: string
    instance?: string
    fields?: FieldErrors
}

interface ReadableSignal<T>
{
    get(): T
}

interface Resource<T> extends ReadableSignal<T | undefined>
{
    readonly status: ReadableSignal<ResourceStatus>
    readonly pending: ReadableSignal<boolean>
    readonly error: ReadableSignal<unknown>
    readonly attempt: ReadableSignal<number>
    get(): T | undefined
    reload(): void
}

interface ResourceOptions<P, T>
{
    params: () => P | undefined
    loader: (context: LoaderContext<P>) => Promise<T>
    timeout?: number
    retry?: number
    backoff?: number
    retryIf?: (error: unknown, attempt: number) => boolean
}

interface Root
{
    readonly container: Element | DocumentFragment
    dispose(): void
}

interface Scope<T>
{
    readonly value: T
    dispose(): void
}

interface Signal<T> extends ReadableSignal<T>
{
    set(value: T): void
}

interface SignalOptions<T>
{
    equals?: Equals<T>
    name?: string
}

interface Styles
{
    readonly scope: string
    readonly text: string
    toString(): string
}

interface View
{
    readonly [VIEW]: true
}

type DiagnosticArgs = Readonly<Record<string, string | number | boolean>>
type DiagnosticCode = "signal_written_inside_computed" | "computed_cycle" | "effect_loop" | "effect_async" | "on_dispose_outside_scope" | "binding_in_tag_position" | "binding_in_comment" | "binding_in_raw_text" | "binding_in_template_element" | "binding_not_single" | "script_in_template" | "template_unclosed_tag" | "html_in_svg_template" | "unsafe_property_binding" | "unsafe_attribute_binding" | "unsafe_url_blocked" | "unrenderable_value" | "each_items_function" | "event_handler_not_function" | "when_condition_function" | "match_value_function" | "keyed_key_function" | "boundary_caught" | "mount_component_uncalled" | "each_key_undefined" | "each_key_duplicate" | "css_value_not_allowed" | "ref_not_assignable" | "hydration_mismatch" | "jsx_not_lowered" | "template_frozen_read" | "template_component_uncalled" | "image_without_alt" | "button_without_name" | "frame_without_title" | "mount_target_missing" | "template_not_prepared" | "lazy_module_not_split" | "package_version_mismatch" | "route_name_unknown" | "route_path_invalid" | "guard_promise_on_unload" | "state_storage_unreadable" | "state_storage_unavailable" | "state_value_not_json" | "state_key_duplicate" | "state_store_assigned" | "state_store_path_missing" | "in_view_options_invalid" | "resource_timed_out" | "request_path_invalid" | "request_timed_out"
type DiagnosticListener = (diagnostic: Diagnostic) => void
type DiagnosticSeverity = "error" | "warning" | "deprecation" | "info"
type EffectFunction = () => void | (() => void)
type Equals<T> = (previous: T, next: T) => boolean
type Fallback = (error: unknown, retry: () => void) => Renderable
type FieldErrors = Readonly<Record<string, readonly string[]>>
type KeyOf<T> = (item: T, index: number) => string | number | bigint | boolean | symbol | object
type MountTarget = Element | DocumentFragment | string
type Renderable = View | string | number | bigint | boolean | null | undefined | Node | ReadableSignal<Renderable> | Iterable<Renderable>
type ResourceStatus = "idle" | "pending" | "resolved" | "error"
type RowOf<T> = (item: ReadableSignal<T>, index: ReadableSignal<number>) => Renderable

const DIAGNOSTIC_URL: string
const diagnosticCatalog: Readonly<Partial<Record<DiagnosticCode, DiagnosticText>>>
const PROBLEM_MEDIA_TYPE: string
```
