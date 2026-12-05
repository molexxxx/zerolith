/**
 * The reactivity core: a push-pull signal graph.
 *
 * State and computed values are sources; computed values and effects are
 * consumers. A write pushes an "outdated" mark through the subscribed part
 * of the graph and queues the effects it reaches; reads pull: a computed
 * value recomputes only when it is read and one of its sources actually
 * changed, so a diamond of dependencies evaluates each node once and an
 * effect runs once per batch with every value it reads already settled.
 *
 * Computed values subscribe to their sources only while something observes
 * them. An unobserved computed value is validated on read against a global
 * version counter, which keeps it correct without keeping it alive in its
 * sources' subscriber lists.
 */
import { internal, isInternal, measureRun, trackFlush, trackNode } from "./devtools.js";
import { ZerolithError, diagnostic, fail, report } from "./diagnostics.js";

const RUNNING = 1;
const NOTIFIED = 2;
const OUTDATED = 4;
const DISPOSED = 8;
const HAS_ERROR = 16;
const TRACKING = 32;
/** Set on effects the dev tools create: what they create while running belongs to the dev tools too, and their runs are not announced. */
const INTERNAL = 64;
/** Set on bindings made inside a boundary: each run makes that boundary the current one again, so a binding the run makes belongs to it too. */
const GUARDED = 128;
/** Set on the effects that follow a signal another signal holds: one whose old content's cleanup throws as it runs again keeps running, as a binding does, so the page shows its new value. */
const KEEPS = 256;
/** Set on a reaction whose last run threw from its own function, not only from a flush of other effects, which a failed first run reads to dispose it. */
const FAILED = 512;

/** The keys of the fields most signals and reactions leave out. Symbols the module keeps, so nothing on Object.prototype can stand in for a field an object does not hold. */
const EQUALS: unique symbol = Symbol();
const CLEANUP: unique symbol = Symbol();

/** Decides whether a new value counts as a change. */
export type Equals<T> = (previous: T, next: T) => boolean;

/** Options accepted by `signal()` and `computed()`. */
export interface SignalOptions<T>
{
    /** Defaults to `Object.is`. */
    equals?: Equals<T>;
    /** A label for the dev tools; `zerolith dev` and the Vite plugin also keep the value of a `signal` with a name across an edit, while a computed value is computed again. */
    name?: string;
}

/** A value that can be read and tracked. */
export interface ReadableSignal<T>
{
    /** Returns the current value and subscribes the running computed value or effect to it. */
    get(): T;
}

/** A value that can be read, tracked, and written. */
export interface Signal<T> extends ReadableSignal<T>
{
    /** Stores a new value and queues the effects that depend on it. Writes are not allowed inside computed functions. */
    set(value: T): void;
}

/** The function run by `effect()`; it may return a cleanup function. */
export type EffectFunction = () => void | (() => void);

/** The result of `scope()`. */
export interface Scope<T>
{
    /** The value the scope function returned. */
    readonly value: T;
    /** Disposes every effect and nested scope created inside, in reverse order of creation. */
    dispose(): void;
}

interface Source
{
    version: number;
    targets: Edge | undefined;
    edge: Edge | undefined;
    subscribe(edge: Edge): void;
    unsubscribe(edge: Edge): void;
    refresh(): boolean;
}

interface Consumer
{
    flags: number;
    sources: Edge | undefined;
    notify(): void;
}

/** Something an owner disposes: an effect, a nested owner, or a cleanup callback. Internal to the runtime packages. */
export interface Disposable
{
    dispose(): void;
}

/** A disposable an owner holds, linked to the child adopted before it, so an owner keeps its children without an array. Internal to the runtime packages. */
export interface Child extends Disposable
{
    previous: Child | undefined;
}

/** What owns children: an owner, or an effect or binding while it runs. Internal to the runtime packages. */
export interface OwnerNode
{
    /** The newest child, which links to the older ones. */
    children: Child | undefined;
}

/**
 * Owns the effects and scopes created while it runs, independent of any
 * running effect, so a part of the UI can outlive the effect that created
 * it and still be disposed as a unit. Internal to the runtime packages.
 */
export interface Owner
{
    /** Runs `fn` untracked with this owner current and returns its result. */
    run<T>(fn: () => T): T;
    /** Disposes everything created under this owner, in reverse order of creation. */
    dispose(): void;
}

/**
 * One dependency between a source and a consumer. Edges form two doubly
 * linked lists: the consumer's sources in read order, and the source's
 * subscribed targets.
 */
interface Edge
{
    source: Source;
    target: Consumer;
    version: number;
    prevSource: Edge | undefined;
    nextSource: Edge | undefined;
    prevTarget: Edge | undefined;
    nextTarget: Edge | undefined;
    rollback: Edge | undefined;
}

let consumer: Consumer | undefined;
let owner: OwnerNode | undefined;
let batchDepth = 0;
let pending: Reaction | undefined;
let rounds = 0;
/** How many computed functions are running, so a write inside one is refused whatever tracking state `untracked` or a nested effect sets. */
let computing = 0;
let globalVersion = 0;

/** A value given to one context by `provide`, and the values provided around that call. */
interface Frame
{
    readonly context: object;
    readonly value: unknown;
    readonly parent: Frame | undefined;
    /** The nearest boundary around the call, which takes what an effect or a binding created inside it throws. */
    readonly guard: ((error: unknown) => void) | undefined;
}

/** The values provided around the code running now. */
let frame: Frame | undefined;
/** The values provided around each effect, computed value, and view when it was created, and around each binding created inside a boundary; made on the first `provide` or boundary, so an application with neither pays one check per creation and run. */
let frames: WeakMap<object, Frame> | undefined;

/** Records the values provided around `target` as it is created, for `recall` to give back each time it runs. Internal to the runtime packages. */
export function remember(target: object): void
{
    if (frame !== undefined)
    {
        (frames as WeakMap<object, Frame>).set(target, frame);
    }
}

/** Makes the values provided around `target` when it was created the current ones, and returns the ones they replace, for `restore`. Internal to the runtime packages. */
export function recall(target: object): unknown
{
    const previous = frame;
    if (frames !== undefined)
    {
        frame = frames.get(target);
    }
    return previous;
}

/** Puts back the provided values `recall` replaced. Internal to the runtime packages. */
export function restore(previous: unknown): void
{
    frame = previous as Frame | undefined;
}

/** Runs `fn` with `handler` as the boundary of the effects and bindings it creates: when one of them throws as it runs, `handler` takes the error in place of the code that caused the run. Internal to the runtime packages. */
export function guard<T>(handler: (error: unknown) => void, fn: () => T): T
{
    frames ??= new WeakMap();
    const previous = frame;
    frame = { context: handler, value: undefined, parent: previous, guard: handler };
    try
    {
        return fn();
    }
    finally
    {
        frame = previous;
    }
}

/** Makes `node` the running consumer and returns the one it replaces. */
function enter(node: Consumer): Consumer | undefined
{
    const previous = consumer;
    consumer = node;
    return previous;
}

/**
 * Makes `node` the current owner, or none, and returns the one it replaces,
 * which the caller puts back, so the runtime creates under an owner with no
 * function around the work. Internal to the runtime packages.
 */
export function own(node: OwnerNode | undefined): OwnerNode | undefined
{
    const previous = owner;
    owner = node;
    return previous;
}

function enqueue(node: Reaction): void
{
    node.next = pending;
    pending = node;
}

function linkTarget(source: Source, edge: Edge): void
{
    if (source.targets !== edge && edge.prevTarget === undefined)
    {
        edge.nextTarget = source.targets;
        if (source.targets !== undefined)
        {
            source.targets.prevTarget = edge;
        }
        source.targets = edge;
    }
}

function unlinkTarget(source: Source, edge: Edge): void
{
    if (source.targets === undefined)
    {
        return;
    }
    const prev = edge.prevTarget;
    const next = edge.nextTarget;
    if (prev !== undefined)
    {
        prev.nextTarget = next;
        edge.prevTarget = undefined;
    }
    if (next !== undefined)
    {
        next.prevTarget = prev;
        edge.nextTarget = undefined;
    }
    if (edge === source.targets)
    {
        source.targets = next;
    }
}

/** Records that the running consumer read `source`; returns the edge when the read is tracked. */
function track(source: Source): Edge | undefined
{
    if (consumer === undefined)
    {
        return undefined;
    }
    let edge = source.edge;
    if (edge === undefined || edge.target !== consumer)
    {
        edge = {
            source,
            target: consumer,
            version: 0,
            prevSource: consumer.sources,
            nextSource: undefined,
            prevTarget: undefined,
            nextTarget: undefined,
            rollback: source.edge
        };
        if (consumer.sources !== undefined)
        {
            consumer.sources.nextSource = edge;
        }
        consumer.sources = edge;
        source.edge = edge;
        if (consumer.flags & TRACKING)
        {
            source.subscribe(edge);
        }
        return edge;
    }
    if (edge.version === -1)
    {
        edge.version = 0;
        if (edge.nextSource !== undefined)
        {
            edge.nextSource.prevSource = edge.prevSource;
            if (edge.prevSource !== undefined)
            {
                edge.prevSource.nextSource = edge.nextSource;
            }
            const tail = consumer.sources;
            edge.prevSource = tail;
            edge.nextSource = undefined;
            if (tail !== undefined)
            {
                tail.nextSource = edge;
            }
            consumer.sources = edge;
        }
        return edge;
    }
    return undefined;
}

/** Marks every existing edge as unused and points `sources` at the tail so reads append in order. */
function prepareSources(target: Consumer): void
{
    for (let edge = target.sources; edge !== undefined; edge = edge.nextSource)
    {
        const current = edge.source.edge;
        if (current !== undefined)
        {
            edge.rollback = current;
        }
        edge.source.edge = edge;
        edge.version = -1;
        if (edge.nextSource === undefined)
        {
            target.sources = edge;
            break;
        }
    }
}

/** Drops the edges a run did not read and points `sources` back at the head. */
function cleanupSources(target: Consumer): void
{
    let edge = target.sources;
    let head: Edge | undefined;
    while (edge !== undefined)
    {
        const prev = edge.prevSource;
        if (edge.version === -1)
        {
            edge.source.unsubscribe(edge);
            if (prev !== undefined)
            {
                prev.nextSource = edge.nextSource;
            }
            if (edge.nextSource !== undefined)
            {
                edge.nextSource.prevSource = prev;
            }
        }
        else
        {
            head = edge;
        }
        edge.source.edge = edge.rollback;
        if (edge.rollback !== undefined)
        {
            edge.rollback = undefined;
        }
        edge = prev;
    }
    target.sources = head;
}

/** True when any source changed since the consumer last read it, checked in read order. */
function stale(target: Consumer): boolean
{
    for (let edge = target.sources; edge !== undefined; edge = edge.nextSource)
    {
        const source = edge.source;
        if (source.version !== edge.version || !source.refresh() || source.version !== edge.version)
        {
            return true;
        }
    }
    return false;
}

/**
 * Runs the effects a batch notified, round after round until none is
 * pending. One effect that throws does not stop the others; the error is
 * thrown once the flush ends, and when several effects threw, an
 * `AggregateError` holds them all, the first one first.
 */
function endBatch(): void
{
    if (batchDepth > 1)
    {
        batchDepth--;
        return;
    }
    const errors: unknown[] = [];
    let ran = 0;
    while (pending !== undefined)
    {
        let node: Reaction | undefined = pending;
        pending = undefined;
        rounds++;
        while (node !== undefined)
        {
            const next: Reaction | undefined = node.next;
            node.next = undefined;
            node.flags &= ~NOTIFIED;
            if (!(node.flags & DISPOSED) && stale(node))
            {
                if (!(node.flags & INTERNAL))
                {
                    ran++;
                }
                try
                {
                    node.run();
                }
                catch (caught)
                {
                    errors.push(caught);
                }
            }
            node = next;
        }
    }
    rounds = 0;
    batchDepth--;
    if (ran > 0)
    {
        trackFlush(ran);
    }
    if (errors.length === 1)
    {
        throw errors[0];
    }
    if (errors.length > 1)
    {
        throw new AggregateError(errors, `zerolith: ${errors.length} effects threw in one update`);
    }
}

function countTargets(source: Source): number
{
    let count = 0;
    for (let edge = source.targets; edge !== undefined; edge = edge.nextTarget)
    {
        count++;
    }
    return count;
}

class State<T> implements Signal<T>, Source
{
    version = 0;
    targets: Edge | undefined = undefined;
    edge: Edge | undefined = undefined;
    private current: T;
    /** The equality given in the options, set only when one was, so a signal that compares with `Object.is` holds no field for it. */
    declare private readonly [EQUALS]: Equals<T> | undefined;

    constructor(value: T, equals: Equals<T> | undefined)
    {
        this.current = value;
        if (equals !== undefined && equals !== null)
        {
            this[EQUALS] = equals;
        }
    }

    get(): T
    {
        const edge = track(this);
        if (edge !== undefined)
        {
            edge.version = this.version;
        }
        return this.current;
    }

    set(value: T): void
    {
        if (computing > 0)
        {
            throw fail("signal_written_inside_computed");
        }
        const equals = this[EQUALS];
        if (equals === undefined ? Object.is(this.current, value) : equals(this.current, value))
        {
            return;
        }
        if (rounds > 100)
        {
            throw fail("effect_loop");
        }
        this.current = value;
        this.version++;
        globalVersion++;
        batchDepth++;
        try
        {
            for (let edge = this.targets; edge !== undefined; edge = edge.nextTarget)
            {
                edge.target.notify();
            }
        }
        finally
        {
            endBatch();
        }
    }

    subscribe(edge: Edge): void
    {
        linkTarget(this, edge);
    }

    unsubscribe(edge: Edge): void
    {
        unlinkTarget(this, edge);
    }

    refresh(): boolean
    {
        return true;
    }

    /** Takes a value saved before a development reload. */
    restore(value: unknown): void
    {
        this.set(value as T);
    }
}

class Computed<T> implements ReadableSignal<T>, Source, Consumer
{
    version = 0;
    targets: Edge | undefined = undefined;
    edge: Edge | undefined = undefined;
    flags = OUTDATED;
    sources: Edge | undefined = undefined;
    private current: unknown = undefined;
    private seen = -1;
    private readonly fn: () => T;
    /** The equality given in the options, set only when one was, so a value that compares with `Object.is` holds no field for it. */
    declare private readonly [EQUALS]: Equals<T> | undefined;

    constructor(fn: () => T, equals: Equals<T> | undefined)
    {
        this.fn = fn;
        if (equals !== undefined && equals !== null)
        {
            this[EQUALS] = equals;
        }
        remember(this);
    }

    get(): T
    {
        if (this.flags & RUNNING)
        {
            throw fail("computed_cycle");
        }
        const edge = track(this);
        this.refresh();
        if (edge !== undefined)
        {
            edge.version = this.version;
        }
        if (this.flags & HAS_ERROR)
        {
            throw this.current;
        }
        return this.current as T;
    }

    /** The last result without computing, for the dev tools: absent before the first run and while the last run threw. */
    cached(): { value?: unknown }
    {
        return this.version === 0 || this.flags & HAS_ERROR ? {} : { value: this.current };
    }

    refresh(): boolean
    {
        this.flags &= ~NOTIFIED;
        if (this.flags & RUNNING)
        {
            return false;
        }
        if ((this.flags & (OUTDATED | TRACKING)) === TRACKING)
        {
            return true;
        }
        this.flags &= ~OUTDATED;
        if (this.seen === globalVersion)
        {
            return true;
        }
        this.seen = globalVersion;
        this.flags |= RUNNING;
        if (this.version > 0 && !stale(this))
        {
            this.flags &= ~RUNNING;
            return true;
        }
        const previous = enter(this);
        const provided = recall(this);
        computing++;
        try
        {
            prepareSources(this);
            const value = this.fn();
            const equals = this[EQUALS];
            if ((this.flags & HAS_ERROR) || this.version === 0 || !(equals === undefined ? Object.is(this.current, value) : equals(this.current as T, value)))
            {
                this.current = value;
                this.flags &= ~HAS_ERROR;
                this.version++;
            }
        }
        catch (error)
        {
            this.current = error;
            this.flags |= HAS_ERROR;
            this.version++;
        }
        computing--;
        consumer = previous;
        restore(provided);
        cleanupSources(this);
        this.flags &= ~RUNNING;
        return true;
    }

    notify(): void
    {
        if (!(this.flags & NOTIFIED))
        {
            this.flags |= OUTDATED | NOTIFIED;
            for (let edge = this.targets; edge !== undefined; edge = edge.nextTarget)
            {
                edge.target.notify();
            }
        }
    }

    subscribe(edge: Edge): void
    {
        if (this.targets === undefined)
        {
            this.flags |= OUTDATED | TRACKING;
            for (let source = this.sources; source !== undefined; source = source.nextSource)
            {
                source.source.subscribe(source);
            }
        }
        linkTarget(this, edge);
    }

    unsubscribe(edge: Edge): void
    {
        if (this.targets !== undefined)
        {
            unlinkTarget(this, edge);
            if (this.targets === undefined)
            {
                this.flags &= ~TRACKING;
                for (let source = this.sources; source !== undefined; source = source.nextSource)
                {
                    source.source.unsubscribe(source);
                }
            }
        }
    }
}

/**
 * What effects and bindings share: each runs again when a source it read
 * changes, owns what it creates while running, and disposes that before
 * its next run and when it is disposed.
 */
abstract class Reaction implements Consumer, OwnerNode, Child
{
    flags = TRACKING;
    sources: Edge | undefined = undefined;
    next: Reaction | undefined = undefined;
    children: Child | undefined = undefined;
    previous: Child | undefined = undefined;
    /** The cleanup the effect's last run returned, set only on an effect whose function returned one, so a binding never holds the field. */
    declare protected [CLEANUP]: (() => void) | undefined;

    constructor()
    {
        if (isInternal())
        {
            this.flags |= INTERNAL;
        }
    }

    /** Does the reaction's work, with it as the consumer and the owner; returns what an effect function returned. */
    protected abstract execute(): unknown;

    /** Lets go of what the work refers to, once the reaction is disposed. */
    protected abstract forget(): void;

    run(): void
    {
        this.flags |= RUNNING;
        this.flags &= ~DISPOSED;
        const kept = this.settle();
        prepareSources(this);
        batchDepth++;
        const previousConsumer = enter(this);
        const previousOwner = own(this);
        let failure: unknown;
        let failed = false;
        try
        {
            if (!(this.flags & DISPOSED))
            {
                const cleanup = this.execute();
                if (cleanup !== undefined)
                {
                    if (typeof cleanup === "function")
                    {
                        this[CLEANUP] = cleanup as () => void;
                    }
                    else if (isThenable(cleanup))
                    {
                        report(diagnostic("effect_async", "warning"));
                    }
                }
            }
        }
        catch (caught)
        {
            failure = caught;
            failed = true;
        }
        consumer = previousConsumer;
        owner = previousOwner;
        cleanupSources(this);
        const threw = failed;
        if (kept !== undefined)
        {
            failure = failed ? viewAndCleanup(failure, kept) : kept.error;
            failed = true;
        }
        if (failed && looped(failure))
        {
            this.flags |= DISPOSED;
        }
        if (this.flags & DISPOSED)
        {
            const released = this.release();
            if (released !== undefined)
            {
                failure = failed ? viewAndCleanup(failure, released) : released.error;
                failed = true;
            }
        }
        if (failed && frames !== undefined)
        {
            const handler = frames.get(this)?.guard;
            if (handler !== undefined)
            {
                try
                {
                    handler(failure);
                    failed = false;
                }
                catch (error)
                {
                    failure = error;
                }
            }
        }
        this.flags = threw && failed ? this.flags | FAILED : this.flags & ~FAILED;
        this.flags &= ~RUNNING;
        finish(failed, failure);
    }

    notify(): void
    {
        if (!(this.flags & NOTIFIED))
        {
            this.flags |= NOTIFIED;
            enqueue(this);
        }
    }

    dispose(): void
    {
        this.flags |= DISPOSED;
        if (!(this.flags & RUNNING))
        {
            this.release();
        }
    }

    /**
     * Disposes nested effects and scopes, then runs the cleanup the last run
     * returned. When one throws as the reaction runs again, the error goes
     * back to the run, which a binding finishes, so its new value shows,
     * and any other reaction skips, disposed; the run then hands the error
     * to the boundary around it or throws it. When one throws as the
     * reaction is disposed, the error is thrown.
     */
    private settle(): Caught
    {
        const children = this.children;
        this.children = undefined;
        const cleanup = this[CLEANUP];
        if (cleanup !== undefined)
        {
            this[CLEANUP] = undefined;
        }
        if (children === undefined && cleanup === undefined)
        {
            return undefined;
        }
        batchDepth++;
        const previous = consumer;
        consumer = undefined;
        let failure: unknown;
        let failed = false;
        if (children !== undefined)
        {
            try
            {
                disposeAll(children);
            }
            catch (caught)
            {
                failure = caught;
                failed = true;
            }
        }
        if (cleanup !== undefined)
        {
            try
            {
                cleanup();
            }
            catch (caught)
            {
                if (!failed)
                {
                    failure = caught;
                    failed = true;
                }
            }
        }
        consumer = previous;
        if (failed && this.flags & RUNNING)
        {
            if (!(this instanceof Binding || this.flags & KEEPS))
            {
                this.flags |= DISPOSED;
            }
            finish(false, undefined);
            return { error: failure };
        }
        finish(failed, failure);
        return undefined;
    }

    /** Lets go of the sources and disposes what the reaction owns; during a run, it returns what a cleanup threw for the run to throw once its batch ends. */
    private release(): Caught
    {
        for (let edge = this.sources; edge !== undefined; edge = edge.nextSource)
        {
            edge.source.unsubscribe(edge);
        }
        this.forget();
        this.sources = undefined;
        return this.settle();
    }
}

class Effect extends Reaction
{
    private fn: EffectFunction | undefined;

    constructor(fn: EffectFunction)
    {
        super();
        this.fn = fn;
        remember(this);
    }

    protected execute(): unknown
    {
        const fn = this.fn;
        if (fn === undefined)
        {
            return undefined;
        }
        const provided = recall(this);
        try
        {
            return this.flags & INTERNAL ? internal(fn) : fn();
        }
        finally
        {
            restore(provided);
        }
    }

    protected forget(): void
    {
        this.fn = undefined;
    }
}

/** Where a binding writes its signal's value: one of the runtime's parts, or the text of a list row's child position. Internal to the runtime packages. */
export interface Sink
{
    /** Takes the value, run as an effect's function runs: with the binding as the consumer and the owner of what taking it creates. */
    receive(value: unknown): void;
}

/**
 * An effect that reads one signal and writes its value to a sink, as the
 * runtime binds a signal to the page. It holds the signal and the sink
 * where an effect would hold a closure over both, so a binding costs one
 * object.
 */
class Binding extends Reaction
{
    private source: ReadableSignal<unknown> | undefined;
    private sink: Sink | undefined;

    constructor(source: ReadableSignal<unknown>, sink: Sink)
    {
        super();
        this.source = source;
        this.sink = sink;
        if (frame?.guard !== undefined)
        {
            (frames as WeakMap<object, Frame>).set(this, frame);
            this.flags |= GUARDED;
        }
    }

    protected execute(): unknown
    {
        const { source, sink } = this;
        if (source === undefined || sink === undefined)
        {
            return undefined;
        }
        if (this.flags & INTERNAL)
        {
            internal(() =>
            {
                sink.receive(source.get());
            });
            return undefined;
        }
        if (this.flags & GUARDED)
        {
            receiveWithin(this, source, sink);
            return undefined;
        }
        sink.receive(source.get());
        return undefined;
    }

    protected forget(): void
    {
        this.source = undefined;
        this.sink = undefined;
    }
}

/** Writes a binding's value with the values provided around the binding when it was made, a boundary's among them, as the current ones, so what writing it makes, as an effect for a signal the value is, has the same boundary. Apart from the binding's own run, which a binding outside every boundary takes without a `try`. */
function receiveWithin(binding: object, source: ReadableSignal<unknown>, sink: Sink): void
{
    const provided = recall(binding);
    try
    {
        sink.receive(source.get());
    }
    finally
    {
        restore(provided);
    }
}

/** Disposes `newest` and every child adopted before it, newest first, and rethrows the first error once all are disposed, so one failing cleanup cannot leave its siblings running. */
function disposeAll(newest: Child): void
{
    let error: unknown;
    let failed = false;
    let child: Child | undefined = newest;
    while (child !== undefined)
    {
        const previous: Child | undefined = child.previous;
        child.previous = undefined;
        try
        {
            child.dispose();
        }
        catch (caught)
        {
            if (!failed)
            {
                error = caught;
                failed = true;
            }
        }
        child = previous;
    }
    if (failed)
    {
        throw error;
    }
}

function adopt(child: Child): void
{
    if (owner !== undefined)
    {
        child.previous = owner.children;
        owner.children = child;
    }
}

/** Creates a writable signal. */
export function signal<T>(initial: T, options?: SignalOptions<T>): Signal<T>
{
    const node = new State(initial, options?.equals);
    trackNode(node, "state", options?.name, inspectSource);
    return node;
}

/** Reads a source's value and observer count for the dev tools without holding the source. */
function inspectSource(node: Source & ReadableSignal<unknown>): { value: unknown; observers: number }
{
    return { value: untracked(() => node.get()), observers: countTargets(node) };
}

/** Reads a computed value's last result for the dev tools without running it, so inspecting never re-enters or changes a computation. */
function inspectComputed<T>(node: Computed<T>): { value?: unknown; observers: number }
{
    return { ...node.cached(), observers: countTargets(node) };
}

function inspectEffect(): { observers: number }
{
    return { observers: 0 };
}

/** Creates a lazily evaluated, memoized value derived from other signals. The function must not write signals. */
export function computed<T>(fn: () => T, options?: SignalOptions<T>): ReadableSignal<T>
{
    const node = new Computed(fn, options?.equals);
    trackNode(node, "computed", options?.name, inspectComputed, fn);
    return node;
}

/**
 * Runs `fn` now and again whenever a signal it read changes. A returned
 * function is called before the next run and on dispose. Returns the
 * dispose function; the effect is also disposed with its enclosing effect
 * or scope.
 */
export function effect(fn: EffectFunction): () => void
{
    const node = startEffect(fn);
    return () =>
    {
        node.dispose();
    };
}

/**
 * Starts an effect as `effect` does and returns the effect itself, which
 * the runtime's own bindings hold instead of a dispose function. With
 * `keeps`, the effect keeps running when its old content's cleanup throws
 * as it runs again, as a binding does. Internal to the runtime packages.
 */
export function startEffect(fn: EffectFunction, keeps?: boolean): Disposable
{
    const node = new Effect(fn);
    if (keeps)
    {
        node.flags |= KEEPS;
    }
    trackNode(node, "effect", undefined, inspectEffect, fn);
    return start(node);
}

/**
 * Binds `source` to `sink` as `startEffect(() => sink.receive(source.get()))`
 * would, writing now and whenever the signal changes, without a closure.
 * Internal to the runtime packages.
 */
export function startBinding(source: ReadableSignal<unknown>, sink: Sink): Disposable
{
    const node = new Binding(source, sink);
    trackNode(node, "effect", undefined, inspectEffect);
    return start(node);
}

/** Runs a new reaction for the first time and gives it to the current owner. */
function start(node: Reaction): Disposable
{
    try
    {
        measureRun("Signals", "effect", node);
    }
    catch (error)
    {
        throw failedStart(node, error);
    }
    adopt(node);
    return node;
}

/** The error to throw for a new reaction whose first run threw `error`. A reaction whose own function threw is disposed, and `error` joined by the error of a cleanup that threw as it went; one whose run only flushed another effect's error is kept and given to the owner. Kept apart from `start`, which runs for every effect and binding, so that one stays small. */
function failedStart(node: Reaction, error: unknown): unknown
{
    if (!(node.flags & FAILED))
    {
        adopt(node);
        return error;
    }
    return viewAndCleanup(error, settleAll([() => node.dispose()]));
}

/** Ends the batch a run, a settling, or `batch` opened, then throws what failed: the function's error, the flush's, or both as one `AggregateError`, so a flush error never hides the function's. */
function finish(failed: boolean, failure: unknown): void
{
    try
    {
        endBatch();
    }
    catch (flushError)
    {
        if (failed)
        {
            throw new AggregateError([failure, flushError], "zerolith: the function threw, and so did an effect its writes triggered", { cause: flushError });
        }
        throw flushError;
    }
    if (failed)
    {
        throw failure;
    }
}

/** What a teardown caught and keeps until it has finished: the first error thrown, as an owner keeps the first its children throw. Internal to the runtime packages. */
export type Caught = { readonly error: unknown } | undefined;

/** Runs every step of a teardown, the next one too when one throws, and returns the first error caught, so a cleanup that throws cannot stop the rest, as `disposeAll` goes on past a child that throws. Internal to the runtime packages. */
export function settleAll(steps: ReadonlyArray<() => void>): Caught
{
    let caught: Caught;
    for (const step of steps)
    {
        try
        {
            step();
        }
        catch (error)
        {
            caught ??= { error };
        }
    }
    return caught;
}

/** Throws what a teardown caught, if anything. Internal to the runtime packages. */
export function rethrow(caught: Caught): void
{
    if (caught !== undefined)
    {
        throw caught.error;
    }
}

/** The errors `viewAndCleanup` made, so a later cleanup's error joins one instead of wrapping it. */
const joined: WeakSet<object> = new WeakSet();

/** What to throw when a view threw and the teardown around it caught `cleanup`: both in one `AggregateError`, the view's error first, as `finish` reports a function and the effects its writes ran. A binding's new value counts as a view. Internal to the runtime packages. */
export function viewAndCleanup(error: unknown, cleanup: Caught): unknown
{
    if (cleanup === undefined)
    {
        return error;
    }
    const errors: unknown[] = error instanceof AggregateError && joined.has(error) ? [...(error.errors as unknown[]), cleanup.error] : [error, cleanup.error];
    const both = new AggregateError(errors, "zerolith: a view threw, and so did a cleanup", { cause: cleanup.error });
    joined.add(both);
    return both;
}

/** The error a view threw, out of the AggregateError `viewAndCleanup` joined it into with a cleanup's; any other error as it is. Internal to the runtime packages. */
export function viewError(error: unknown): unknown
{
    return error instanceof AggregateError && joined.has(error) ? (error.errors as unknown[])[0] : error;
}

/** Whether a run failed with `effect_loop`, alone or as the view's error that `viewAndCleanup` joined with a cleanup's. */
function looped(error: unknown): boolean
{
    const view = viewError(error);
    return view instanceof ZerolithError && view.diagnostic.code === "effect_loop";
}

/** True for a promise or another thenable, which an effect function must not return. */
function isThenable(value: unknown): boolean
{
    return value !== null && typeof value === "object" && typeof (value as { then?: unknown }).then === "function";
}

/** Applies several writes and runs the affected effects once, after `fn` returns. */
export function batch<T>(fn: () => T): T
{
    if (batchDepth > 0)
    {
        return fn();
    }
    batchDepth++;
    let result: T | undefined;
    let failure: unknown;
    let failed = false;
    try
    {
        result = fn();
    }
    catch (caught)
    {
        failure = caught;
        failed = true;
    }
    finish(failed, failure);
    return result as T;
}

/** Runs `fn` without subscribing the running computed value or effect to the signals it reads. */
export function untracked<T>(fn: () => T): T
{
    const previous = consumer;
    consumer = undefined;
    try
    {
        return fn();
    }
    finally
    {
        consumer = previous;
    }
}

/**
 * True while a computed value, an effect, or a binding runs, where reading
 * a signal subscribes it; false in plain code, in a component's setup, and
 * inside `untracked`. A library that makes signals on demand reads it to
 * make one only for a read that would subscribe.
 */
export function isTracking(): boolean
{
    return consumer !== undefined;
}

/**
 * Creates an owner, itself owned by the current effect or scope. A
 * `detached` owner is not: whoever creates it disposes it, as a keyed list
 * does for its rows, so an owner disposed on its own leaves nothing behind
 * in the owner around it.
 */
export function createOwner(detached = false): Owner
{
    const created = new OwnerScope(isInternal());
    if (!detached)
    {
        adopt(created);
    }
    return created;
}

/**
 * An owner as one object, its children and its methods together, so
 * creating one allocates once. Internal to the runtime packages, which
 * extend it for an object that also owns what it creates, as a row of a
 * keyed list does.
 */
export class OwnerScope implements Owner, OwnerNode, Child
{
    children: Child | undefined = undefined;
    previous: Child | undefined = undefined;
    /** Set only on a scope the dev tools made, which runs its functions as theirs, so the scopes an application makes hold no field for it. */
    declare private readonly inside: true | undefined;

    constructor(inside: boolean)
    {
        if (inside)
        {
            this.inside = true;
        }
    }

    run<T>(fn: () => T): T
    {
        const previousOwner = own(this);
        const previousConsumer = consumer;
        consumer = undefined;
        try
        {
            return this.inside ? internal(fn) : fn();
        }
        finally
        {
            owner = previousOwner;
            consumer = previousConsumer;
        }
    }

    dispose(): void
    {
        const children = this.children;
        this.children = undefined;
        if (children !== undefined)
        {
            disposeAll(children);
        }
    }
}

/** Stands in for the dev tools' mark on every scope without one, before anything on Object.prototype could. */
Object.defineProperty(OwnerScope.prototype, "inside", { value: undefined, writable: true });

/**
 * Runs `fn` untracked as the owner of every effect and scope created inside
 * it, so they can be disposed together.
 */
export function scope<T>(fn: () => T): Scope<T>
{
    const handle = createOwner();
    let value: T;
    try
    {
        value = handle.run(fn);
    }
    catch (error)
    {
        throw viewAndCleanup(error, settleAll([() => handle.dispose()]));
    }
    return { value, dispose: () => handle.dispose() };
}

/** A value a part of the application provides to everything created inside it, read with no prop passed through each level. */
export interface Context<T>
{
    /** Runs `fn` with `value` provided, and returns what it returns: the components it calls, and the effects, rows, and branches they create, read `value`, then and whenever they run later. */
    provide<R>(value: T, fn: () => R): R;
    /** The value the nearest `provide` around the running code gives, or the context's initial value when none does. */
    read(): T;
}

/**
 * Creates a context whose `read()` returns `initial` until a `provide`
 * around the running code gives another value. Read it while a component
 * runs, as its props are: an event handler, a timer, or the code after an
 * `await` runs outside the component and reads the initial value.
 */
export function context<T>(initial: T): Context<T>
{
    const created: Context<T> = {
        provide<R>(value: T, fn: () => R): R
        {
            frames ??= new WeakMap();
            const previous = frame;
            frame = { context: created, value, parent: previous, guard: previous?.guard };
            try
            {
                return fn();
            }
            finally
            {
                frame = previous;
            }
        },
        read(): T
        {
            for (let at = frame; at !== undefined; at = at.parent)
            {
                if (at.context === created)
                {
                    return at.value as T;
                }
            }
            return initial;
        }
    };
    return created;
}

/** True for values created by `signal()` or `computed()`. */
export function isSignal(value: unknown): value is ReadableSignal<unknown>
{
    return value instanceof State || value instanceof Computed;
}

/** Registers `fn` to run when the enclosing effect re-runs or is disposed, or when the enclosing scope is disposed. */
export function onDispose(fn: () => void): void
{
    if (owner === undefined)
    {
        throw fail("on_dispose_outside_scope");
    }
    adopt({ dispose: fn, previous: undefined });
}

/** True inside an effect, a scope, or a component's setup, where `onDispose` registers a cleanup; false in plain code, where nothing would run it. */
export function hasOwner(): boolean
{
    return owner !== undefined;
}
