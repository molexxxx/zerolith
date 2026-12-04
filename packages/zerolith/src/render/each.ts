/**
 * The keyed list directive: one row per item, updated in place while its
 * key survives, with the fewest node moves when the order changes.
 */
import { isInternal } from "../devtools.js";
import { fail } from "../diagnostics.js";
import { type Caught, OwnerScope, type ReadableSignal, type Signal, createOwner, onDispose, own, rethrow, settleAll, signal, startEffect, untracked, viewAndCleanup } from "../signals.js";
import { type Prepared, prepare } from "../template.js";
import { type Adopting, ChildPart, Instance, type RowMarkers, adopting } from "./instance.js";
import { type Controller, Directive, type Renderable, TemplateResult, type View, read } from "./view.js";

/** The key function for `each()`. */
export type KeyOf<T> = (item: T, index: number) => string | number | bigint | boolean | symbol | object;

/** The row renderer for `each()`. The item is a signal that updates in place; the index is a signal too, created only when the function declares a second parameter. */
export type RowOf<T> = (item: ReadableSignal<T>, index: ReadableSignal<number>) => Renderable;

/** A row of `each`, which is also the owner of what its view creates, so a row allocates one object for both. */
class Row<T> extends OwnerScope
{
    readonly key: unknown;
    /** The row's first node, which the rows before it are inserted ahead of, set when the row is created. */
    start!: ChildNode;
    /**
     * A row that renders a template with no binding at its top level holds
     * the template's own nodes, with no markers around them; undefined
     * when that template has one node, which `start` alone holds.
     */
    nodes: readonly ChildNode[] | undefined = undefined;
    /** Any other row holds its view in a part between its start marker and the part's anchor. */
    part: ChildPart | undefined = undefined;
    readonly item: Signal<T>;
    /** Undefined when the row function declares no index parameter. */
    readonly index: Signal<number> | undefined;

    constructor(key: unknown, item: Signal<T>, index: Signal<number> | undefined)
    {
        super(isInternal());
        this.key = key;
        this.item = item;
        this.index = index;
    }
}

/** Removes a row's nodes; its owner is disposed by the caller. */
function removeRow(row: Row<unknown>): void
{
    if (row.nodes !== undefined)
    {
        for (const node of row.nodes)
        {
            node.remove();
        }
        return;
    }
    row.part?.destroy();
    row.start.remove();
}

/** Disposes a row whose view threw and, unless it was hydrating the server's nodes, which stay, removes the markers put in the page for it; returns what to throw: the view's error, joined by the cleanup's when that threw too. */
function abandon(row: Row<unknown>, error: unknown, adopted: boolean): unknown
{
    const cleanup = settleAll([() => row.dispose()]);
    if (!adopted && (row.start as ChildNode | undefined) !== undefined)
    {
        removeRow(row);
    }
    return viewAndCleanup(error, cleanup);
}

/** Disposes the rows of `rows` from `from` up to `to` and removes their nodes, going on to the next when a row's cleanup throws, and returns the first error a cleanup threw. The loop runs inside one `try` and starts again after a throw, as in `disposeBackward`. */
function drop(rows: readonly Row<unknown>[], from: number = 0, to: number = rows.length): Caught
{
    let caught: Caught;
    let i = from;
    while (i < to)
    {
        try
        {
            for (; i < to; i++)
            {
                (rows[i] as Row<unknown>).dispose();
                removeRow(rows[i] as Row<unknown>);
            }
        }
        catch (error)
        {
            caught ??= { error };
            removeRow(rows[i] as Row<unknown>);
            i++;
        }
    }
    return caught;
}

/** Disposes each of `rows`, the last first, going on when a row's cleanup throws, and returns the first error a cleanup threw. The loop runs inside one `try` and starts again after a throw, since a `try` around each row's call made clearing a list slower. */
function disposeBackward(rows: readonly Row<unknown>[]): Caught
{
    let caught: Caught;
    let i = rows.length;
    while (i > 0)
    {
        try
        {
            while (i > 0)
            {
                (rows[--i] as Row<unknown>).dispose();
            }
        }
        catch (error)
        {
            caught ??= { error };
        }
    }
    return caught;
}

/** Indices of one longest strictly increasing subsequence of `positions`, ignoring -1 entries. */
function longestIncreasing(positions: readonly number[]): Set<number>
{
    const tails: number[] = [];
    const previous = new Int32Array(positions.length).fill(-1);
    for (let i = 0; i < positions.length; i++)
    {
        const value = positions[i] ?? -1;
        if (value === -1)
        {
            continue;
        }
        let low = 0;
        let high = tails.length;
        while (low < high)
        {
            const middle = (low + high) >> 1;
            const index = tails[middle] ?? 0;
            if ((positions[index] ?? -1) < value)
            {
                low = middle + 1;
            }
            else
            {
                high = middle;
            }
        }
        previous[i] = low > 0 ? (tails[low - 1] ?? -1) : -1;
        tails[low] = i;
    }
    const kept = new Set<number>();
    let cursor = tails.length > 0 ? (tails[tails.length - 1] ?? -1) : -1;
    while (cursor !== -1)
    {
        kept.add(cursor);
        cursor = previous[cursor] ?? -1;
    }
    return kept;
}

/** The node right after a row's last node; the list's end marker follows every row, so there always is one. */
function nodeAfter(row: Row<unknown>): Node
{
    const last = row.part !== undefined ? row.part.marker() : row.nodes === undefined ? row.start : (row.nodes[row.nodes.length - 1] as ChildNode);
    return last.nextSibling as Node;
}

function moveRow(row: Row<unknown>, before: Node): void
{
    const parent = before.parentNode;
    if (parent === null)
    {
        return;
    }
    if (row.part === undefined)
    {
        if (row.nodes === undefined)
        {
            parent.insertBefore(row.start, before);
            return;
        }
        for (const node of row.nodes)
        {
            parent.insertBefore(node, before);
        }
        return;
    }
    let node: ChildNode | null = row.start;
    const end = row.part.marker();
    while (node !== null && node !== end)
    {
        const next: ChildNode | null = node.nextSibling;
        parent.insertBefore(node, before);
        node = next;
    }
    parent.insertBefore(end, before);
}

/** A mounted list's rows and the work of creating them and bringing them in step with a new array. */
interface Rows<T>
{
    /** Brings the rows in step with `list`. */
    reconcile(list: readonly T[]): void;
    /** Takes over the rows the server rendered from `cursor`, one for each item of `list`. */
    adopt(list: readonly T[], cursor: ChildNode): void;
    /** Disposes the rows, the last first, and throws the first error a cleanup threw once every row is disposed. */
    dispose(): void;
    /** Removes the rows' nodes and forgets the rows. */
    remove(): void;
}

/**
 * The rows of the list `directive` shows before `end`. A list makes them
 * when its first rows arrive, so the browser compiles this work then, not
 * while the page first renders a list that has none. Whether the row
 * function declares the index parameter is read once, and the template
 * the last row rendered is kept with its preparation, since a list's rows
 * usually share one.
 */
function rowsOf<T>(directive: Keyed<T>, end: Comment): Rows<T>
{
    let order: Row<T>[] = [];
    const indexed = directive.row.length > 1;
    let template: TemplateStringsArray | undefined;
    let prepared: Prepared | undefined;

    /**
     * Creates a row in `parent` before `before`, which may be a fragment the
     * caller inserts later. A row whose view is a template with no binding
     * at its top level keeps the template's nodes; any other view, and a
     * row hydrated from markers, goes in a part between markers. A row
     * whose view throws is disposed, and the markers put in the page for
     * it are removed; the server's nodes of a row that was being hydrated
     * stay. When the row's cleanup throws too, both errors are thrown.
     */
    const create = (key: unknown, value: T, index: number, parent: Node, before: Node | null, adopt?: RowMarkers): Row<T> =>
    {
        const row = new Row<T>(key, signal(value), indexed ? signal(index) : undefined);
        const outer = own(row);
        try
        {
            const view = directive.row(row.item, row.index as ReadableSignal<number>);
            if (adopt === undefined && view instanceof TemplateResult)
            {
                if (view.strings !== template)
                {
                    prepared = prepare(view.strings);
                    template = view.strings;
                }
                if ((prepared as Prepared).rooted)
                {
                    const made = Instance.create(view.strings, prepared as Prepared, view.values);
                    if (made instanceof Instance)
                    {
                        row.nodes = made.nodes;
                        row.start = (made.nodes as readonly ChildNode[])[0] as ChildNode;
                        parent.insertBefore(made.content as Node, before);
                    }
                    else
                    {
                        row.start = made;
                        parent.insertBefore(made, before);
                    }
                    return row;
                }
            }
            row.start = adopt?.start ?? parent.insertBefore(document.createComment(""), before);
            const rowPart = new ChildPart(adopt?.end ?? parent.insertBefore(document.createComment(""), before));
            row.part = rowPart;
            rowPart.set(view, adopt === undefined ? undefined : adopt.start.nextSibling ?? adopt.end);
        }
        catch (error)
        {
            throw abandon(row, error, adopt !== undefined);
        }
        finally
        {
            own(outer);
        }
        return row;
    };

    /** Whether the list's rows and end are all of `parent`'s children, as in a table body, so they can all go at once. */
    const ownsAll = (parent: ParentNode & Node): boolean => parent.firstChild === order[0]?.start && parent.lastChild === end;

    /** Removes every current row at once from a parent the list holds whole, and returns the first error a row's cleanup threw. */
    const clearAll = (parent: ParentNode & Node): Caught =>
    {
        const caught = disposeBackward(order);
        parent.textContent = "";
        parent.appendChild(end);
        order = [];
        return caught;
    };

    /** Whether the new items between `head` and `tail` are the old rows with only the first and last exchanged. */
    const swapped = (list: readonly T[], old: readonly Row<T>[], head: number, tail: number): boolean =>
    {
        if (directive.key(list[head] as T, head) !== (old[tail - 1] as Row<T>).key || directive.key(list[tail - 1] as T, tail - 1) !== (old[head] as Row<T>).key)
        {
            return false;
        }
        for (let i = head + 1; i < tail - 1; i++)
        {
            if (directive.key(list[i] as T, i) !== (old[i] as Row<T>).key)
            {
                return false;
            }
        }
        return true;
    };

    /** Gives the rows kept at the start and at the end their new values, once the update can no longer fail. */
    const keepEnds = (list: readonly T[], old: readonly Row<T>[], head: number, newTail: number, oldTail: number): void =>
    {
        for (let i = 0; i < head; i++)
        {
            (old[i] as Row<T>).item.set(list[i] as T);
        }
        for (let i = newTail, j = oldTail; i < list.length; i++, j++)
        {
            const row = old[j] as Row<T>;
            row.item.set(list[i] as T);
            row.index?.set(i);
        }
    };

    /**
     * Brings the rows between the ends an update keeps to the new items
     * from `head` to `newTail`. Their keys are checked and the new rows
     * created first, and only then do the rows that stay get their values,
     * so an update whose row view throws leaves every row as it was. A run of new
     * items between rows that stay gets its rows created in place;
     * otherwise the old rows are matched by key, the others created, the
     * ones left out removed, and the fewest moved that bring the rest into
     * order: `middle` holds the rows in their new order, `from` where each
     * was in `old` or -1 for one created now, `runs` the fragment one
     * created now waits in, and `places` where each old row between the
     * kept ends is, by its key. When a row's view throws, or giving the
     * kept rows their values does, the rows created are taken out again. The rows it leaves out all go even
     * when a cleanup throws, and the first such error is thrown once the
     * rows are in order. It stands apart from `reconcile`, which every
     * update runs, so that one holds no `try` and stays short.
     */
    const change = (list: readonly T[], old: readonly Row<T>[], head: number, newTail: number, oldTail: number, parent: ParentNode & Node): void =>
    {
        const fresh = new Array<unknown>(newTail - head);
        const keys = directive.keysOf(list, old, head, newTail, oldTail, fresh);
        if (head === oldTail)
        {
            const before = oldTail < old.length ? (old[oldTail] as Row<T>).start : end;
            const added: Row<T>[] = [];
            try
            {
                for (let i = head; i < newTail; i++)
                {
                    added.push(create(fresh[i - head], list[i] as T, i, parent, before));
                }
                keepEnds(list, old, head, newTail, oldTail);
            }
            catch (error)
            {
                throw viewAndCleanup(error, drop(added));
            }
            order = old.length === 0 ? added : old.slice(0, head).concat(added, old.slice(oldTail));
            return;
        }
        const middle: Row<T>[] = [];
        const from: number[] = [];
        const runs: Array<DocumentFragment | undefined> = [];
        const places = new Map<unknown, number>();
        for (let i = head; i < oldTail; i++)
        {
            places.set((old[i] as Row<T>).key, i);
        }
        let fragment: DocumentFragment | undefined;
        let survivors = head + old.length - oldTail;
        let matched = 0;
        try
        {
            for (let i = head; i < newTail; i++)
            {
                const key = fresh[i - head];
                const place = places.get(key);
                if (place !== undefined)
                {
                    middle.push(old[place] as Row<T>);
                    from.push(place);
                    runs.push(undefined);
                    survivors++;
                    matched++;
                    fragment = undefined;
                }
                else
                {
                    fragment ??= document.createDocumentFragment();
                    middle.push(create(key, list[i] as T, i, fragment, null));
                    from.push(-1);
                    runs.push(fragment);
                }
            }
            keepEnds(list, old, head, newTail, oldTail);
            if (matched > 0)
            {
                for (let at = 0; at < middle.length; at++)
                {
                    if (runs[at] === undefined)
                    {
                        const row = middle[at] as Row<T>;
                        row.item.set(list[head + at] as T);
                        row.index?.set(head + at);
                    }
                }
            }
        }
        catch (error)
        {
            throw viewAndCleanup(error, drop(middle.filter((_, at) => runs[at] !== undefined)));
        }
        if (survivors === 0 && ownsAll(parent))
        {
            const caught = clearAll(parent);
            parent.insertBefore(fragment as DocumentFragment, end);
            order = middle;
            rethrow(caught);
            return;
        }
        const dropped: Row<T>[] = [];
        for (let i = head; i < oldTail; i++)
        {
            const row = old[i] as Row<T>;
            if (!keys.has(row.key))
            {
                dropped.push(row);
            }
        }
        const caught = drop(dropped);
        const kept = longestIncreasing(from);
        let before: Node = oldTail < old.length ? (old[oldTail] as Row<T>).start : end;
        for (let i = middle.length - 1; i >= 0; i--)
        {
            const row = middle[i] as Row<T>;
            const run = runs[i];
            if (run !== undefined)
            {
                if (run.firstChild !== null)
                {
                    parent.insertBefore(run, before);
                }
            }
            else if (!kept.has(i))
            {
                moveRow(row, before);
            }
            before = row.start;
        }
        order = old.slice(0, head).concat(middle, old.slice(oldTail));
        rethrow(caught);
    };

    const reconcile = (list: readonly T[]): void =>
    {
        const parent = end.parentNode;
        if (parent === null)
        {
            return;
        }
        const old = order;
        if (list.length === 0)
        {
            if (old.length > 0)
            {
                if (ownsAll(parent))
                {
                    rethrow(clearAll(parent));
                    return;
                }
                order = [];
                rethrow(drop(old));
            }
            return;
        }
        let head = 0;
        while (head < list.length && head < old.length && directive.key(list[head] as T, head) === (old[head] as Row<T>).key)
        {
            head++;
        }
        let newTail = list.length;
        let oldTail = old.length;
        while (newTail > head && oldTail > head && directive.key(list[newTail - 1] as T, newTail - 1) === (old[oldTail - 1] as Row<T>).key)
        {
            newTail--;
            oldTail--;
        }
        if (head === list.length && head === old.length)
        {
            keepEnds(list, old, head, newTail, oldTail);
            return;
        }
        if (newTail - head > 1 && newTail === oldTail && swapped(list, old, head, newTail))
        {
            keepEnds(list, old, head, newTail, oldTail);
            const first = old[head] as Row<T>;
            const last = old[newTail - 1] as Row<T>;
            for (let i = head + 1; i < newTail - 1; i++)
            {
                (old[i] as Row<T>).item.set(list[i] as T);
            }
            first.item.set(list[newTail - 1] as T);
            first.index?.set(newTail - 1);
            last.item.set(list[head] as T);
            last.index?.set(head);
            const after = nodeAfter(last);
            moveRow(last, first.start);
            moveRow(first, after);
            const next = old.slice();
            next[head] = last;
            next[newTail - 1] = first;
            order = next;
            return;
        }
        if (newTail === head)
        {
            keepEnds(list, old, head, newTail, oldTail);
            order = old.slice(0, head).concat(old.slice(oldTail));
            rethrow(drop(old, head, oldTail));
            return;
        }
        change(list, old, head, newTail, oldTail, parent);
    };

    return {
        reconcile,
        adopt(list: readonly T[], cursor: ChildNode): void
        {
            const keys = new Set<unknown>();
            const adopted = order;
            (adopting as Adopting).rows(cursor, end, list, (value, i) => directive.keyOf(value, i, keys), (key, value, i, markers) =>
            {
                adopted.push(create(key, value, i, end.parentNode as Node, end, markers));
            });
        },
        dispose(): void
        {
            rethrow(disposeBackward(order));
        },
        remove(): void
        {
            for (const row of order)
            {
                removeRow(row);
            }
            order = [];
        }
    };
}

class Keyed<T> extends Directive
{
    readonly wrapsBranch: boolean = false;
    private readonly items: ReadableSignal<readonly T[]> | readonly T[];
    readonly key: KeyOf<T>;
    readonly row: RowOf<T>;

    constructor(items: ReadableSignal<readonly T[]> | readonly T[], key: KeyOf<T>, row: RowOf<T>)
    {
        super();
        this.items = items;
        this.key = key;
        this.row = row;
    }

    keyOf(value: T, index: number, keys: Set<unknown>): unknown
    {
        const key = this.key(value, index);
        if (key === undefined)
        {
            throw fail("each_key_undefined", { index });
        }
        if (keys.has(key))
        {
            throw fail("each_key_duplicate", { key: String(key), index });
        }
        keys.add(key);
        return key;
    }

    /**
     * The keys of the new items from `head` to `newTail`, written to `fresh`
     * and returned as a set, once none is undefined, none repeats, and none
     * is the key of a row kept before `head` or from `oldTail` on. A kept
     * row is looked up among the new keys, which costs less than adding
     * every kept key to the set, so a list pays little for the rows an
     * update leaves alone. Keys that fail are gone through again in order,
     * the kept ones first, so the error names the first item at fault.
     */
    keysOf(list: readonly T[], old: readonly Row<T>[], head: number, newTail: number, oldTail: number, fresh: unknown[]): Set<unknown>
    {
        let keys = new Set<unknown>();
        let valid = true;
        for (let i = head; valid && i < newTail; i++)
        {
            const key = this.key(list[i] as T, i);
            const size = keys.size;
            keys.add(key);
            valid = key !== undefined && keys.size !== size;
            fresh[i - head] = key;
        }
        for (let i = 0; valid && i < head; i++)
        {
            valid = !keys.has((old[i] as Row<T>).key);
        }
        for (let i = oldTail; valid && i < old.length; i++)
        {
            valid = !keys.has((old[i] as Row<T>).key);
        }
        if (!valid)
        {
            keys = new Set<unknown>();
            for (let i = 0; i < head; i++)
            {
                keys.add((old[i] as Row<T>).key);
            }
            for (let i = oldTail; i < old.length; i++)
            {
                keys.add((old[i] as Row<T>).key);
            }
            for (let i = head; i < newTail; i++)
            {
                fresh[i - head] = this.keyOf(list[i] as T, i, keys);
            }
        }
        return keys;
    }

    override mount(part: ChildPart, cursor?: ChildNode): Controller
    {
        const owner = createOwner();
        const end = part.marker();
        let rows: Rows<T> | undefined;
        const made = (): Rows<T> => (rows ??= rowsOf(this, end));
        owner.run(() =>
        {
            onDispose(() => rows?.dispose());
        });
        if (cursor !== undefined)
        {
            owner.run(() =>
            {
                made().adopt(untracked(() => read(this.items)), cursor);
            });
        }
        let initial = cursor !== undefined;
        owner.run(() =>
        {
            startEffect(() =>
            {
                const list = read(this.items);
                if (initial)
                {
                    initial = false;
                    return;
                }
                if (list.length === 0 && rows === undefined)
                {
                    return;
                }
                owner.run(() =>
                {
                    made().reconcile(list);
                });
            });
        });
        return {
            dispose(): void
            {
                owner.dispose();
                rows?.remove();
            }
        };
    }

    override resolve(): unknown
    {
        const list = read(this.items);
        const keys = new Set<unknown>();
        return list.map((value, index) =>
        {
            this.keyOf(value, index, keys);
            return this.row(signal(value), (this.row.length > 1 ? signal(index) : undefined) as ReadableSignal<number>);
        });
    }
}

/**
 * Renders one row per item, keyed, updating rows in place when their key
 * survives and moving the fewest nodes when the order changes. The row
 * function receives the item as a signal and, when it declares a second
 * parameter, the position as a signal.
 */
export function each<T>(items: ReadableSignal<readonly T[]> | readonly T[], key: KeyOf<T>, row: RowOf<T>): View
{
    if (typeof items === "function")
    {
        throw fail("each_items_function");
    }
    return new Keyed(items, key, row);
}
