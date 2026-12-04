/**
 * The boundary directive: its content, or a fallback in the content's
 * place once the content, or anything it created, has thrown.
 */
import { diagnostic, report } from "../diagnostics.js";
import { type Caught, type Owner, batch, createOwner, guard, onDispose, rethrow, settleAll, signal, startEffect, untracked, viewAndCleanup, viewError } from "../signals.js";
import { type Adopting, ChildPart, adopting } from "./instance.js";
import { anchorBefore } from "./markers.js";
import { type Controller, Directive, RawHtml, type Renderable, type View } from "./view.js";

/** What `boundary()` shows in place of its content: given what the content threw, and a function that renders the content again. */
export type Fallback = (error: unknown, retry: () => void) => Renderable;

/**
 * Reports an error a boundary caught as `boundary_caught`, and logs the
 * error itself, with its stack, through `console.error`, in production
 * too, as a handled error rather than a crash: the fallback, which gets
 * the error, is where an application sends it to its error monitoring.
 * A view's error that a cleanup's was joined to is named by the view's.
 */
function reportCaught(error: unknown): void
{
    const view = viewError(error);
    report(diagnostic("boundary_caught", "warning", { message: view instanceof Error ? view.message : String(view) }));
    console.error(error);
}

class Boundary extends Directive
{
    readonly wrapsBranch: boolean = true;
    private readonly content: () => Renderable;
    private readonly fallback: Fallback;

    constructor(content: () => Renderable, fallback: Fallback)
    {
        super();
        this.content = content;
        this.fallback = fallback;
    }

    override mount(part: ChildPart, cursor?: ChildNode): Controller
    {
        const end = part.marker();
        const owner = createOwner();
        const version = signal(0);
        let failed: { error: unknown } | undefined;
        let rendering = false;
        let branch: Owner | undefined;
        let fallen = false;
        let adopt: ChildNode | undefined;
        let inner: ChildPart;
        const innerEnd = cursor === undefined ? undefined : (adopting as Adopting).branch(cursor, end);
        if (cursor !== undefined && innerEnd !== undefined)
        {
            inner = new ChildPart(innerEnd);
            adopt = cursor.nextSibling ?? innerEnd;
            (adopting as Adopting).trim(innerEnd, end);
        }
        else
        {
            inner = new ChildPart(anchorBefore(end));
        }
        const rerun = (): void =>
        {
            version.set(untracked(() => version.get()) + 1);
        };
        const caught = (error: unknown): void =>
        {
            reportCaught(error);
            failed ??= { error: viewError(error) };
            if (!rendering)
            {
                rerun();
            }
        };
        const retry = (): void =>
        {
            failed = undefined;
            rerun();
        };
        /** Disposes the branch shown and starts an empty one in its place, and returns what the old branch's cleanup threw. */
        const renew = (): Caught =>
        {
            const previous = branch;
            branch = createOwner(true);
            return settleAll([() => previous?.dispose()]);
        };
        /**
         * Shows the content, or the fallback once the content has failed. The
         * error a cleanup throws as the old branch goes is the content's when
         * that branch held the content, which this boundary reports as it
         * reports the content's other errors, and the fallback's when it held
         * the fallback, which goes to the code around, as a fallback that
         * throws does, once the new branch shows.
         */
        const show = (): void =>
        {
            const previous = renew();
            let escaped: Caught;
            if (previous !== undefined)
            {
                if (fallen)
                {
                    escaped = previous;
                }
                else
                {
                    reportCaught(previous.error);
                }
            }
            const from = adopt;
            adopt = undefined;
            if (failed === undefined)
            {
                fallen = false;
                const current = branch as Owner;
                rendering = true;
                try
                {
                    batch(() => current.run(() => guard(caught, () => inner.set(this.content(), from))));
                }
                catch (error)
                {
                    reportCaught(error);
                    failed ??= { error: viewError(error) };
                }
                finally
                {
                    rendering = false;
                }
                if (failed === undefined)
                {
                    rethrow(escaped);
                    return;
                }
                const content = renew();
                if (content !== undefined)
                {
                    reportCaught(content.error);
                }
                if (from !== undefined && cursor !== undefined && innerEnd !== undefined)
                {
                    inner.set(undefined);
                    (adopting as Adopting).empty(cursor, innerEnd);
                }
            }
            const { error } = failed;
            fallen = true;
            try
            {
                (branch as Owner).run(() => inner.set(this.fallback(error, retry)));
            }
            catch (thrown)
            {
                throw viewAndCleanup(thrown, escaped);
            }
            rethrow(escaped);
        };
        owner.run(() =>
        {
            onDispose(() => branch?.dispose());
            startEffect(() =>
            {
                version.get();
                untracked(show);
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

    override resolve(render: (value: unknown) => string): unknown
    {
        try
        {
            return new RawHtml(render(this.content()));
        }
        catch (error)
        {
            reportCaught(error);
            return this.fallback(error, () => undefined);
        }
    }
}

/**
 * Shows `content()`, and in its place `fallback(error, retry)` once the
 * content throws as it renders, or once an effect, a binding, a row, or a
 * branch it created throws as it runs; the error reaches the fallback in
 * place of the code that caused the run, is logged with `console.error`,
 * and is reported as `boundary_caught`. `retry` renders the content again. An event handler
 * that throws is not caught: it throws to the browser, as any listener does.
 * On the server, the fallback is rendered when the content throws.
 */
export function boundary(content: () => Renderable, fallback: Fallback): View
{
    return new Boundary(content, fallback);
}
