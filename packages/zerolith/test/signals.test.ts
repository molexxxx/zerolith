import { describe, expect, it, vi } from "vitest";
import { type EffectFunction, ZerolithError, batch, computed, context, effect, hasOwner, isTracking, onDiagnostic, onDispose, scope, signal, untracked } from "zerolith";
import { diagnostic as buildRecord } from "../src/diagnostics.ts";
import { jsx } from "../src/jsx-runtime.ts";

/** An effect function written `async`, which TypeScript refuses and JavaScript cannot. */
const asyncEffect = (fn: () => Promise<void>): EffectFunction => fn as unknown as EffectFunction;

function codeOf(fn: () => unknown): string | undefined
{
    try
    {
        fn();
    }
    catch (error)
    {
        if (error instanceof ZerolithError)
        {
            return error.diagnostic.code;
        }
        throw error;
    }
    return undefined;
}

describe("signal", () =>
{
    it("stores and returns a value", () =>
    {
        const count = signal(1);
        expect(count.get()).toBe(1);
        count.set(2);
        expect(count.get()).toBe(2);
    });

    it("ignores writes of an equal value", () =>
    {
        const count = signal(1);
        const runs = vi.fn(() => { count.get(); });
        effect(runs);
        count.set(1);
        expect(runs).toHaveBeenCalledTimes(1);
    });

    it("uses Object.is by default and a custom equals when given", () =>
    {
        const nan = signal(Number.NaN);
        const runs = vi.fn(() => { nan.get(); });
        effect(runs);
        nan.set(Number.NaN);
        expect(runs).toHaveBeenCalledTimes(1);

        const point = signal({ x: 1 }, { equals: (a, b) => a.x === b.x });
        const pointRuns = vi.fn(() => { point.get(); });
        effect(pointRuns);
        point.set({ x: 1 });
        expect(pointRuns).toHaveBeenCalledTimes(1);
        point.set({ x: 2 });
        expect(pointRuns).toHaveBeenCalledTimes(2);
    });
});

describe("computed", () =>
{
    it("refuses a write inside its function whatever tracking the write runs under", () =>
    {
        const a = signal(1);
        const direct = computed(() => a.set(2));
        expect(codeOf(() => direct.get())).toBe("signal_written_inside_computed");
        const hidden = computed(() => untracked(() => a.set(3)));
        expect(codeOf(() => hidden.get())).toBe("signal_written_inside_computed");
        const through = computed(() =>
        {
            effect(() => a.set(4));
        });
        expect(codeOf(() => through.get())).toBe("signal_written_inside_computed");
        expect(a.get()).toBe(1);
        const reads = computed(() => untracked(() => a.get()) + 1);
        expect(reads.get()).toBe(2);
    });

    it("takes an equality option as signals do", () =>
    {
        const a = signal(1);
        const parity = computed(() => a.get() % 2, { equals: (previous, next) => previous === next });
        const seen = vi.fn(() =>
        {
            parity.get();
        });
        effect(seen);
        a.set(3);
        expect(seen).toHaveBeenCalledTimes(1);
        a.set(4);
        expect(seen).toHaveBeenCalledTimes(2);
    });

    it("is lazy and memoized", () =>
    {
        const a = signal(1);
        const fn = vi.fn(() => a.get() * 2);
        const double = computed(fn);
        expect(fn).not.toHaveBeenCalled();
        expect(double.get()).toBe(2);
        expect(double.get()).toBe(2);
        expect(fn).toHaveBeenCalledTimes(1);
        a.set(5);
        expect(fn).toHaveBeenCalledTimes(1);
        expect(double.get()).toBe(10);
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it("does not recompute when an unrelated signal changes", () =>
    {
        const a = signal(1);
        const b = signal(1);
        const fn = vi.fn(() => { a.get(); });
        const value = computed(fn);
        value.get();
        b.set(2);
        value.get();
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it("tracks dependencies dynamically", () =>
    {
        const useA = signal(true);
        const a = signal("a");
        const b = signal("b");
        const fn = vi.fn(() => (useA.get() ? a.get() : b.get()));
        const value = computed(fn);
        expect(value.get()).toBe("a");
        b.set("b2");
        expect(value.get()).toBe("a");
        expect(fn).toHaveBeenCalledTimes(1);
        useA.set(false);
        expect(value.get()).toBe("b2");
        a.set("a2");
        expect(value.get()).toBe("b2");
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it("stops propagating when its own value does not change", () =>
    {
        const n = signal(1);
        const parity = computed(() => n.get() % 2);
        const runs = vi.fn(() => { parity.get(); });
        effect(runs);
        n.set(3);
        expect(runs).toHaveBeenCalledTimes(1);
        n.set(4);
        expect(runs).toHaveBeenCalledTimes(2);
    });

    it("evaluates a diamond once per change with no glitch", () =>
    {
        const a = signal(1);
        const left = vi.fn(() => a.get() + 1);
        const right = vi.fn(() => a.get() * 10);
        const l = computed(left);
        const r = computed(right);
        const seen: number[][] = [];
        effect(() =>
        {
            seen.push([l.get(), r.get()]);
        });
        a.set(2);
        expect(seen).toEqual([[2, 10], [3, 20]]);
        expect(left).toHaveBeenCalledTimes(2);
        expect(right).toHaveBeenCalledTimes(2);
    });

    it("throws on a cycle with a coded error", () =>
    {
        const cyclic: { get(): number } = computed((): number => cyclic.get() + 1);
        expect(codeOf(() => cyclic.get())).toBe("computed_cycle");
    });

    it("rejects writes made inside its function", () =>
    {
        const a = signal(1);
        const bad = computed(() =>
        {
            a.set(2);
            return 0;
        });
        expect(codeOf(() => bad.get())).toBe("signal_written_inside_computed");
        expect(a.get()).toBe(1);
    });

    it("rethrows errors until a dependency changes", () =>
    {
        const a = signal(0);
        const fn = vi.fn(() =>
        {
            if (a.get() === 0)
            {
                throw new Error("zero");
            }
            return a.get();
        });
        const value = computed(fn);
        expect(() => value.get()).toThrow("zero");
        expect(() => value.get()).toThrow("zero");
        expect(fn).toHaveBeenCalledTimes(1);
        a.set(1);
        expect(value.get()).toBe(1);
    });

    it("unsubscribes from its sources when its last observer is disposed", () =>
    {
        const a = signal(1);
        const fn = vi.fn(() => a.get() * 2);
        const double = computed(fn);
        const dispose = effect(() =>
        {
            double.get();
        });
        expect(fn).toHaveBeenCalledTimes(1);
        a.set(2);
        expect(fn).toHaveBeenCalledTimes(2);
        dispose();
        a.set(3);
        expect(fn).toHaveBeenCalledTimes(2);
        expect(double.get()).toBe(6);
        expect(fn).toHaveBeenCalledTimes(3);
    });
});

describe("effect", () =>
{
    it("runs immediately and again on each change", () =>
    {
        const a = signal(1);
        const seen: number[] = [];
        effect(() =>
        {
            seen.push(a.get());
        });
        a.set(2);
        a.set(3);
        expect(seen).toEqual([1, 2, 3]);
    });

    it("runs its cleanup before the next run and on dispose", () =>
    {
        const a = signal(1);
        const log: string[] = [];
        const dispose = effect(() =>
        {
            const value = a.get();
            log.push(`run ${value}`);
            return () =>
            {
                log.push(`cleanup ${value}`);
            };
        });
        a.set(2);
        dispose();
        expect(log).toEqual(["run 1", "cleanup 1", "run 2", "cleanup 2"]);
    });

    it("stops after dispose", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() => { a.get(); });
        const dispose = effect(runs);
        dispose();
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
    });

    it("disposes nested effects when it re-runs", () =>
    {
        const outer = signal(1);
        const inner = signal(1);
        const innerRuns = vi.fn(() => { inner.get(); });
        effect(() =>
        {
            outer.get();
            effect(innerRuns);
        });
        expect(innerRuns).toHaveBeenCalledTimes(1);
        outer.set(2);
        expect(innerRuns).toHaveBeenCalledTimes(2);
        inner.set(2);
        expect(innerRuns).toHaveBeenCalledTimes(3);
    });

    it("does not track reads made inside untracked()", () =>
    {
        const a = signal(1);
        const b = signal(1);
        const runs = vi.fn(() =>
        {
            a.get();
            untracked(() => b.get());
        });
        effect(runs);
        b.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(2);
    });

    it("may write signals it does not read", () =>
    {
        const source = signal(1);
        const mirror = signal(0);
        effect(() =>
        {
            mirror.set(source.get() * 10);
        });
        expect(mirror.get()).toBe(10);
        source.set(2);
        expect(mirror.get()).toBe(20);
    });

    it("rethrows an error from the first run and disposes itself", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() =>
        {
            a.get();
            throw new Error("boom");
        });
        expect(() => effect(runs)).toThrow("boom");
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
    });

    it("keeps running other effects when one throws, then rethrows", () =>
    {
        const a = signal(1);
        const good = vi.fn(() => { a.get(); });
        effect(() =>
        {
            if (a.get() > 1)
            {
                throw new Error("later");
            }
        });
        effect(good);
        expect(() => a.set(2)).toThrow("later");
        expect(good).toHaveBeenCalledTimes(2);
    });

    it("detects an unbounded loop with a coded error and disposes the effect", () =>
    {
        const a = signal(0);
        const runs = vi.fn(() =>
        {
            a.set(a.get() + 1);
        });
        expect(codeOf(() => effect(runs))).toBe("effect_loop");
        const calls = runs.mock.calls.length;
        a.set(-1);
        expect(runs).toHaveBeenCalledTimes(calls);
    });

    it("disposes an effect that starts looping on a later run", () =>
    {
        const a = signal(0);
        const loop = signal(false);
        const runs = vi.fn(() =>
        {
            if (loop.get())
            {
                a.set(a.get() + 1);
            }
        });
        effect(runs);
        expect(codeOf(() => loop.set(true))).toBe("effect_loop");
        const calls = runs.mock.calls.length;
        a.set(-1);
        loop.set(false);
        expect(runs).toHaveBeenCalledTimes(calls);
    });

    it("keeps a new effect whose first run only made another effect throw", () =>
    {
        const a = signal(0);
        effect(() =>
        {
            if (a.get() === 1)
            {
                throw new Error("other");
            }
        });
        const runs = vi.fn(() =>
        {
            a.set(1);
        });
        expect(() => effect(runs)).toThrow("other");
        expect(runs).toHaveBeenCalledTimes(1);
        a.set(2);
        a.set(3);
        expect(runs).toHaveBeenCalledTimes(1);
        const kept = signal(0);
        const follows = vi.fn(() =>
        {
            kept.get();
            if (untracked(() => a.get()) === 1)
            {
                return;
            }
            a.set(1);
        });
        expect(() => effect(follows)).toThrow("other");
        expect(follows).toHaveBeenCalledTimes(1);
        kept.set(1);
        expect(follows).toHaveBeenCalledTimes(2);
    });

    it("throws both errors when its own function and a triggered effect throw", () =>
    {
        const a = signal(0);
        effect(() =>
        {
            if (a.get() === 1)
            {
                throw new Error("other");
            }
        });
        let caught: unknown;
        try
        {
            effect(() =>
            {
                a.set(1);
                throw new Error("own");
            });
        }
        catch (error)
        {
            caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors.map((error) => (error as Error).message)).toEqual(["own", "other"]);
    });

    it("warns when the effect function returns a promise", () =>
    {
        const seen: string[] = [];
        const stop = onDiagnostic((record) => seen.push(record.code));
        const a = signal(0);
        effect(asyncEffect(async () =>
        {
            a.get();
        }));
        stop();
        expect(seen).toEqual(["effect_async"]);
    });
});

describe("batch", () =>
{
    it("throws the function's error, with the flush's beside it when an effect throws too", () =>
    {
        const a = signal(0);
        effect(() =>
        {
            if (a.get() === 1)
            {
                throw new Error("effect error");
            }
        });
        expect(() =>
            batch(() =>
            {
                throw new Error("caller error");
            })).toThrow("caller error");
        let caught: unknown;
        try
        {
            batch(() =>
            {
                a.set(1);
                throw new Error("caller error");
            });
        }
        catch (error)
        {
            caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors.map((error) => (error as Error).message)).toEqual(["caller error", "effect error"]);
    });

    it("coalesces writes into one effect run", () =>
    {
        const a = signal(1);
        const b = signal(1);
        const runs = vi.fn(() =>
        {
            a.get();
            b.get();
        });
        effect(runs);
        batch(() =>
        {
            a.set(2);
            b.set(2);
            expect(runs).toHaveBeenCalledTimes(1);
        });
        expect(runs).toHaveBeenCalledTimes(2);
    });

    it("returns the function's value and nests", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() => { a.get(); });
        effect(runs);
        const result = batch(() => batch(() =>
        {
            a.set(2);
            a.set(3);
            return "done";
        }));
        expect(result).toBe("done");
        expect(runs).toHaveBeenCalledTimes(2);
    });

    it("reads inside a batch see the latest value", () =>
    {
        const a = signal(1);
        const double = computed(() => a.get() * 2);
        batch(() =>
        {
            a.set(5);
            expect(double.get()).toBe(10);
        });
    });
});

describe("scope", () =>
{
    it("disposes the effects created inside it", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() => { a.get(); });
        const handle = scope(() =>
        {
            effect(runs);
            return "value";
        });
        expect(handle.value).toBe("value");
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(2);
        handle.dispose();
        a.set(3);
        expect(runs).toHaveBeenCalledTimes(2);
    });

    it("runs onDispose callbacks in reverse order and nests under effects", () =>
    {
        const log: string[] = [];
        const trigger = signal(0);
        effect(() =>
        {
            trigger.get();
            scope(() =>
            {
                onDispose(() => log.push("first"));
                onDispose(() => log.push("second"));
            });
        });
        trigger.set(1);
        expect(log).toEqual(["second", "first"]);
    });

    it("rejects onDispose outside any owner", () =>
    {
        expect(codeOf(() => onDispose(() => undefined))).toBe("on_dispose_outside_scope");
    });

    it("tells whether an owner is current, so a package ties a cleanup to one when there is one", () =>
    {
        expect(hasOwner()).toBe(false);
        const handle = scope(() => hasOwner());
        expect(handle.value).toBe(true);
        handle.dispose();
        let inside = false;
        const stop = effect(() =>
        {
            inside = hasOwner();
        });
        expect(inside).toBe(true);
        stop();
        expect(computed(() => hasOwner()).get()).toBe(false);
    });

    it("disposes every child when a cleanup throws, then rethrows that error", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() => { a.get(); });
        const handle = scope(() =>
        {
            effect(runs);
            onDispose(() => { throw new Error("cleanup failed"); });
        });
        expect(() => handle.dispose()).toThrow("cleanup failed");
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
    });

    it("stops an effect's children and runs its cleanup when a child's cleanup throws on a rerun", () =>
    {
        const trigger = signal(0);
        const inner = signal(0);
        const innerRuns = vi.fn(() => { inner.get(); });
        let cleanups = 0;
        const handle = scope(() =>
        {
            effect(() =>
            {
                if (trigger.get() === 0)
                {
                    effect(innerRuns);
                    onDispose(() => { throw new Error("child cleanup failed"); });
                }
                return () => { cleanups++; };
            });
        });
        expect(() => trigger.set(1)).toThrow("child cleanup failed");
        inner.set(1);
        expect(innerRuns).toHaveBeenCalledTimes(1);
        expect(cleanups).toBe(1);
        handle.dispose();
    });

    it("disposes an effect whose own cleanup throws as it runs again, and throws the error to the code that wrote the signal", () =>
    {
        const trigger = signal(0);
        const runs = vi.fn(() =>
        {
            trigger.get();
            return () => { throw new Error("cleanup failed"); };
        });
        const handle = scope(() =>
        {
            effect(runs);
        });
        expect(() => trigger.set(1)).toThrow("cleanup failed");
        trigger.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
        expect(() => handle.dispose()).not.toThrow();
    });

    it("throws a scope function's error and its cleanup's together, the function's first, when both throw", () =>
    {
        let caught: unknown;
        try
        {
            scope(() =>
            {
                onDispose(() => { throw new Error("cleanup"); });
                throw new Error("function");
            });
        }
        catch (error)
        {
            caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors.map((error) => (error as Error).message)).toEqual(["function", "cleanup"]);
    });

    it("throws an effect's first-run error and the cleanup error of what that run created together, the effect's first", () =>
    {
        const a = signal(0);
        const childRuns = vi.fn(() => { a.get(); });
        let caught: unknown;
        try
        {
            effect(() =>
            {
                effect(childRuns);
                onDispose(() => { throw new Error("cleanup"); });
                throw new Error("first run");
            });
        }
        catch (error)
        {
            caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors.map((error) => (error as Error).message)).toEqual(["first run", "cleanup"]);
        a.set(1);
        expect(childRuns).toHaveBeenCalledTimes(1);
    });

    it("keeps later writes flowing when an effect disposes itself as it runs and a cleanup throws as it goes", () =>
    {
        const x = signal(0);
        const y = signal(0);
        const seen: number[] = [];
        const stop = effect(() =>
        {
            if (x.get() > 0)
            {
                onDispose(() => { throw new Error("cleanup"); });
                stop();
            }
        });
        const other = effect(() => { seen.push(y.get()); });
        expect(() => x.set(1)).toThrow("cleanup");
        y.set(1);
        expect(seen).toEqual([0, 1]);
        other();
    });

    it("does not run an effect again that its own cleanup disposed", () =>
    {
        const trigger = signal(0);
        let runs = 0;
        let stop: (() => void) | undefined;
        const handle = scope(() =>
        {
            stop = effect(() =>
            {
                trigger.get();
                runs++;
                return () => stop?.();
            });
        });
        trigger.set(1);
        expect(runs).toBe(1);
        trigger.set(2);
        expect(runs).toBe(1);
        handle.dispose();
    });

    it("throws every error of one update, the first alone or all in an AggregateError", () =>
    {
        const trigger = signal(0);
        const handle = scope(() =>
        {
            effect(() =>
            {
                if (trigger.get() > 0)
                {
                    throw new Error("first");
                }
            });
            effect(() =>
            {
                if (trigger.get() > 1)
                {
                    throw new Error("second");
                }
            });
        });
        expect(() => trigger.set(1)).toThrow("first");
        let thrown: unknown;
        try
        {
            trigger.set(2);
        }
        catch (error)
        {
            thrown = error;
        }
        expect(thrown).toBeInstanceOf(AggregateError);
        expect((thrown as AggregateError).errors.map((error: Error) => error.message).toSorted()).toEqual(["first", "second"]);
        handle.dispose();
    });

    it("disposes what was created before a throwing scope function", () =>
    {
        const a = signal(1);
        const runs = vi.fn(() => { a.get(); });
        expect(() => scope(() =>
        {
            effect(runs);
            throw new Error("setup failed");
        })).toThrow("setup failed");
        a.set(2);
        expect(runs).toHaveBeenCalledTimes(1);
    });
});

describe("isTracking", () =>
{
    it("is true in a computed value and an effect, and false in plain code, a scope, and untracked", () =>
    {
        const seen: boolean[] = [isTracking()];
        const value = computed(() => isTracking());
        seen.push(value.get());
        const stop = effect(() =>
        {
            seen.push(isTracking(), untracked(() => isTracking()));
        });
        scope(() => seen.push(isTracking()));
        expect(seen).toEqual([false, true, true, false, false]);
        stop();
    });
});

describe("context", () =>
{
    it("reads the initial value outside every provide, and the nearest provided value inside", () =>
    {
        const theme = context("light");
        const size = context(1);
        const seen: unknown[] = [theme.read()];
        theme.provide("dark", () =>
        {
            seen.push(theme.read(), size.read());
            size.provide(2, () =>
            {
                seen.push(theme.read(), size.read());
                theme.provide("contrast", () => seen.push(theme.read(), size.read()));
                seen.push(theme.read());
            });
        });
        seen.push(theme.read(), size.read());
        expect(seen).toEqual(["light", "dark", 1, "dark", 2, "contrast", 2, "dark", "light", 1]);
    });

    it("returns what the function returns, and gives the value back when it throws", () =>
    {
        const theme = context("light");
        expect(theme.provide("dark", () => 42)).toBe(42);
        expect(() => theme.provide("dark", () =>
        {
            throw new Error("inside");
        })).toThrow("inside");
        expect(theme.read()).toBe("light");
    });

    it("gives an effect the value provided where it was created each time it runs, wherever the change comes from", () =>
    {
        const theme = context("light");
        const count = signal(0);
        const seen: string[] = [];
        const stop = theme.provide("dark", () => effect(() =>
        {
            count.get();
            seen.push(theme.read());
        }));
        count.set(1);
        theme.provide("contrast", () => count.set(2));
        expect(seen).toEqual(["dark", "dark", "dark"]);
        stop();
    });

    it("gives an effect created outside every provide the initial value, even when a write inside one runs it", () =>
    {
        const theme = context("light");
        const count = signal(0);
        const seen: string[] = [];
        theme.provide("dark", () => undefined);
        const stop = effect(() =>
        {
            count.get();
            seen.push(theme.read());
        });
        theme.provide("dark", () => count.set(1));
        expect(seen).toEqual(["light", "light"]);
        stop();
    });

    it("gives a computed value the value provided where it was created, whoever reads it", () =>
    {
        const theme = context("light");
        const count = signal(0);
        const label = theme.provide("dark", () => computed(() => `${theme.read()} ${count.get()}`));
        expect(label.get()).toBe("dark 0");
        count.set(1);
        expect(theme.provide("contrast", () => label.get())).toBe("dark 1");
    });

    it("keeps one context's values apart from another's", () =>
    {
        const first = context("a");
        const second = context("a");
        expect(first.provide("b", () => second.read())).toBe("a");
    });
});

describe("diagnostics", () =>
{
    it("carries a stable code, cause, fix, and URL", () =>
    {
        try
        {
            onDispose(() => undefined);
        }
        catch (error)
        {
            expect(error).toBeInstanceOf(ZerolithError);
            const { diagnostic } = error as ZerolithError;
            expect(diagnostic.code).toBe("on_dispose_outside_scope");
            expect(diagnostic.severity).toBe("error");
            expect(diagnostic.cause).toMatch(/onDispose/);
            expect(diagnostic.fix.length).toBeGreaterThan(0);
            expect(diagnostic.url).toBe("https://zerolith.dev/e/on_dispose_outside_scope/");
            expect((error as Error).message).toContain("on_dispose_outside_scope");
            return;
        }
        throw new Error("expected a ZerolithError");
    });

    it("builds the page address, with a query only for arguments it has", () =>
    {
        let thrown: ZerolithError | undefined;
        try
        {
            jsx();
        }
        catch (error)
        {
            thrown = error as ZerolithError;
        }
        expect(thrown?.diagnostic.url).toBe("https://zerolith.dev/e/jsx_not_lowered/");
        expect(thrown?.diagnostic.args).toBeUndefined();
        const empty = buildRecord("jsx_not_lowered", "warning", {});
        expect(empty.url).toBe("https://zerolith.dev/e/jsx_not_lowered/");
        expect(empty.args).toBeUndefined();
        expect(buildRecord("jsx_not_lowered", "warning", { at: "x" }).url).toBe("https://zerolith.dev/e/jsx_not_lowered/?at=x");
    });

    it("stops delivering to a listener that was stopped", () =>
    {
        const seen: string[] = [];
        const stop = onDiagnostic((record) => seen.push(record.code));
        const a = signal(0);
        effect(asyncEffect(async () =>
        {
            a.get();
        }));
        expect(seen).toEqual(["effect_async"]);
        stop();
        a.set(1);
        expect(seen).toEqual(["effect_async"]);
    });
});

describe("the fields a signal, a reaction, or a scope leaves out", () =>
{
    it("takes an equals of null, as plain JavaScript can pass, as the default", () =>
    {
        const value = signal<number>(0, { equals: null as unknown as (a: number, b: number) => boolean });
        const doubled = computed(() => value.get() * 2, { equals: null as unknown as (a: number, b: number) => boolean });
        const seen: number[] = [];
        const stop = effect(() =>
        {
            seen.push(doubled.get());
        });
        value.set(1);
        value.set(1);
        value.set(2);
        expect(seen).toEqual([0, 2, 4]);
        stop();
    });

    it("reads nothing a polluted Object.prototype holds under those fields' names", () =>
    {
        const polluted = Object.prototype as Record<string, unknown>;
        polluted["equals"] = (): boolean => true;
        polluted["cleanup"] = (): void =>
        {
            throw new Error("polluted cleanup");
        };
        polluted["inside"] = true;
        try
        {
            const value = signal(0);
            const doubled = computed(() => value.get() * 2);
            const seen: number[] = [];
            const handle = scope(() =>
            {
                effect(() =>
                {
                    seen.push(doubled.get());
                });
            });
            value.set(1);
            expect(seen).toEqual([0, 2]);
            handle.dispose();
        }
        finally
        {
            delete polluted["equals"];
            delete polluted["cleanup"];
            delete polluted["inside"];
        }
    });

    it("runs an effect's cleanup once when its next run returns none", () =>
    {
        const value = signal(0);
        const calls: string[] = [];
        const stop = effect(() =>
        {
            if (value.get() === 0)
            {
                return () =>
                {
                    calls.push("cleanup");
                };
            }
            return undefined;
        });
        value.set(1);
        value.set(2);
        stop();
        expect(calls).toEqual(["cleanup"]);
    });
});
