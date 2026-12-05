/**
 * The switching directives: one branch rendered for each key the source
 * gives, created when first shown and disposed when another takes its
 * place. `when` keys by truthiness, `match` by the value's text, and
 * `keyed` by the value itself.
 */
import { fail } from "../diagnostics.js";
import { type Owner, type ReadableSignal, createOwner, onDispose, rethrow, settleAll, startEffect, untracked, viewAndCleanup } from "../signals.js";
import { type Adopting, ChildPart, adopting } from "./instance.js";
import { anchorBefore } from "./markers.js";
import { type Controller, Directive, type Renderable, type View, read } from "./view.js";

/** Stands for no branch shown, which no key equals. */
const NONE: unknown = {};

/** The key of `otherwise()` in `match`, which every value no case names shares, so moving between such values keeps it. */
const OTHERWISE: unknown = {};

/** Renders the branch for the key its source gives, and replaces it when the key changes, building the next branch from no content even when it comes from the same template; a change that keeps the key keeps the branch. */
abstract class Switch extends Directive
{
    readonly wrapsBranch: boolean = true;
    protected readonly source: unknown;

    constructor(source: unknown)
    {
        super();
        this.source = source;
    }

    /** The key of the branch for a value of the source. */
    protected abstract key(value: unknown): unknown;

    /** The content of the branch for a key. */
    protected abstract branch(key: unknown): unknown;

    override mount(part: ChildPart, cursor?: ChildNode): Controller
    {
        const end = part.marker();
        const owner = createOwner();
        let inner: ChildPart;
        let shown: unknown = NONE;
        let branch: Owner | undefined;
        owner.run(() =>
        {
            onDispose(() => branch?.dispose());
        });
        const innerEnd = cursor === undefined ? undefined : (adopting as Adopting).branch(cursor, end);
        if (cursor !== undefined && innerEnd !== undefined)
        {
            inner = new ChildPart(innerEnd);
            owner.run(() =>
            {
                const first = this.key(untracked(() => read(this.source)));
                shown = first;
                branch = createOwner(true);
                branch.run(() =>
                {
                    inner.set(this.branch(first), cursor.nextSibling ?? innerEnd);
                });
            });
            (adopting as Adopting).trim(innerEnd, end);
        }
        else
        {
            inner = new ChildPart(anchorBefore(end));
        }
        owner.run(() =>
        {
            startEffect(() =>
            {
                const next = this.key(read(this.source));
                if (Object.is(next, shown))
                {
                    return;
                }
                shown = next;
                owner.run(() =>
                {
                    const cleanup = settleAll([() => branch?.dispose()]);
                    branch = createOwner(true);
                    try
                    {
                        branch.run(() =>
                        {
                            inner.set(undefined);
                            inner.set(this.branch(next));
                        });
                    }
                    catch (error)
                    {
                        const made = branch;
                        branch = undefined;
                        shown = NONE;
                        throw viewAndCleanup(viewAndCleanup(error, cleanup), settleAll([() => made?.dispose(), () => inner.set(undefined)]));
                    }
                    rethrow(cleanup);
                });
            });
        });
        return {
            dispose(): void
            {
                owner.dispose();
                inner.destroy();
            }
        };
    }

    override resolve(): unknown
    {
        return this.branch(this.key(read(this.source)));
    }
}

class Conditional extends Switch
{
    private readonly whenTrue: () => unknown;
    private readonly whenFalse: (() => unknown) | undefined;

    constructor(condition: unknown, whenTrue: () => unknown, whenFalse: (() => unknown) | undefined)
    {
        super(condition);
        this.whenTrue = whenTrue;
        this.whenFalse = whenFalse;
    }

    protected key(value: unknown): unknown
    {
        return Boolean(value);
    }

    protected branch(key: unknown): unknown
    {
        return key === true ? this.whenTrue() : this.whenFalse?.();
    }
}

class Matched extends Switch
{
    private readonly cases: Readonly<Record<string, (() => unknown) | undefined>>;
    private readonly otherwise: (() => unknown) | undefined;

    constructor(value: unknown, cases: Readonly<Record<string, (() => unknown) | undefined>>, otherwise: (() => unknown) | undefined)
    {
        super(value);
        this.cases = cases;
        this.otherwise = otherwise;
    }

    protected key(value: unknown): unknown
    {
        const text = String(value);
        return Object.hasOwn(this.cases, text) && typeof this.cases[text] === "function" ? text : OTHERWISE;
    }

    protected branch(key: unknown): unknown
    {
        return (key === OTHERWISE ? this.otherwise : this.cases[key as string])?.();
    }
}

class Keyed extends Switch
{
    private readonly view: () => unknown;

    constructor(key: unknown, view: () => unknown)
    {
        super(key);
        this.view = view;
    }

    protected key(value: unknown): unknown
    {
        return value;
    }

    protected branch(): unknown
    {
        return this.view();
    }
}

/**
 * Renders `then()` while the condition is truthy and `otherwise()` while
 * it is not. The condition is a signal, such as a computed value, or a
 * plain value; a function fails to compile, and fails at run time with
 * `when_condition_function`, since it would always count as true. Branches
 * are created lazily and disposed when hidden.
 */
export function when<C>(condition: C extends (...args: never[]) => unknown ? "a signal or a value, not a function: pass the computed value" : C, then: () => Renderable, otherwise?: () => Renderable): View
{
    if (typeof condition === "function")
    {
        throw fail("when_condition_function");
    }
    return new Conditional(condition, then, otherwise);
}

/**
 * Renders the case named by the value's text, or `otherwise()` when no
 * case names it, as a switch does. The value is a signal or a plain
 * string or number; a function fails with `match_value_function`. Without
 * `otherwise`, a union of strings has to name a case for each of its
 * members. A case is built when it first shows and disposed when another
 * takes its place, and a change that names the same case keeps it. Only
 * the cases' own properties count, so `"constructor"` never reaches
 * `Object`'s.
 */
export function match<V extends string | number>(value: ReadableSignal<V> | V, ...choice: [cases: { readonly [K in V]: () => Renderable }] | [cases: { readonly [K in V]?: () => Renderable }, otherwise: () => Renderable]): View
{
    if (typeof value === "function")
    {
        throw fail("match_value_function");
    }
    return new Matched(value, choice[0] as Readonly<Record<string, (() => Renderable) | undefined>>, choice[1]);
}

/**
 * Renders `view()` and builds it again, disposing the one before, whenever
 * the key changes, as compared with `Object.is`: a form for each record,
 * or an animation that restarts. The key is a signal or a plain value; a
 * function fails to compile, and fails at run time with
 * `keyed_key_function`.
 */
export function keyed<K>(key: K extends (...args: never[]) => unknown ? "a signal or a value, not a function: pass the computed value" : K, view: () => Renderable): View
{
    if (typeof key === "function")
    {
        throw fail("keyed_key_function");
    }
    return new Keyed(key, view);
}
