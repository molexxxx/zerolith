// What when(), match(), and keyed() accept and refuse; `tsc` is the test, so a line marked ts-expect-error must fail to compile and every other line must pass.
import { type View, computed, html, keyed, match, signal, when } from "zerolith";

/** Conditions when() accepts: a signal, a computed value, and plain values. */
export function accepted(): View[]
{
    const items = signal<string[]>([]);
    const empty = computed(() => items.get().length === 0);
    return [
        when(empty, () => html`<p>Nothing yet</p>`),
        when(signal(1), () => html`<p>One</p>`, () => html`<p>None</p>`),
        when(true, () => html`<p>Always</p>`),
        when(items.get().length, () => html`<p>Some</p>`),
        when(undefined, () => html`<p>Never</p>`)
    ];
}

/** A function as the condition, which would always count as true. */
export function refused(): View[]
{
    const items = signal<string[]>([]);
    return [
        // @ts-expect-error a function is not a condition; pass the computed value
        when(() => items.get().length === 0, () => html`<p>Nothing yet</p>`)
    ];
}

/** Values match() accepts: every case of a union named, a partial set with otherwise, a plain string, and numbers. */
export function matched(): View[]
{
    const status = signal<"draft" | "sent">("draft");
    const step = signal<1 | 2>(1);
    const text: string = "a";
    return [
        match(status, { draft: () => html`<p>Draft</p>`, sent: () => html`<p>Sent</p>` }),
        match(status, { draft: () => html`<p>Draft</p>` }, () => html`<p>Other</p>`),
        match(text, { a: () => html`<p>A</p>` }),
        match(step, { 1: () => html`<p>One</p>`, 2: () => html`<p>Two</p>` }),
        keyed(status, () => html`<p>Keyed</p>`),
        keyed(1, () => html`<p>Plain</p>`)
    ];
}

/** What match() and keyed() refuse: a union with a case left out and no otherwise, a case the union does not hold, and a function. */
export function unmatched(): View[]
{
    const status = signal<"draft" | "sent">("draft");
    return [
        // @ts-expect-error sent has no case and there is no otherwise
        match(status, { draft: () => html`<p>Draft</p>` }),
        // @ts-expect-error gone is not a status
        match(status, { draft: () => html`<p>Draft</p>`, sent: () => html`<p>Sent</p>`, gone: () => html`<p>Gone</p>` }),
        // @ts-expect-error a function is not a value; pass the computed value
        match(() => status.get(), { draft: () => html`<p>Draft</p>`, sent: () => html`<p>Sent</p>` }),
        // @ts-expect-error a function is not a key; pass the computed value
        keyed(() => status.get(), () => html`<p>Keyed</p>`)
    ];
}
