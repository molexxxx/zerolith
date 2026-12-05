// Executed examples for the templates guide: the same component spelled as JSX.
import { afterEach, describe, expect, it } from "vitest";
import { type View, computed, each, render, signal } from "zerolith";

let host: HTMLElement | undefined;

afterEach(() =>
{
    host?.remove();
});

describe("templates guide: JSX", () =>
{
    it("jsx", () =>
    {
        host = document.createElement("div");
        host.id = "app";
        document.body.append(host);
        // #region jsx
        function Counter({ start, label }: { start: number; label: string }): View
        {
            const count = signal(start, { name: "count" });
            return (
                <button on:click={() => count.set(count.get() + 1)}>
                    {label}: {count}
                </button>
            );
        }

        function App(): View
        {
            const items = signal(["one", "two"]);
            const pending = signal(false);
            return (
                <main class="app">
                    <h1>Hello {computed(() => items.get().length)} items</h1>
                    <input prop:value={signal("typed")} bool:disabled={pending} />
                    <ul>{each(items, (item) => item, (item) => <li>{item}</li>)}</ul>
                    <Counter start={2} label="Clicks" />
                </main>
            );
        }

        render(<App />, "#app");
        // #endregion jsx
        expect(host.querySelector("h1")?.textContent).toBe("Hello 2 items");
        expect(host.querySelector("input")?.value).toBe("typed");
        expect(host.querySelectorAll("li")).toHaveLength(2);
        const button = host.querySelector("button") as HTMLButtonElement;
        expect(button.textContent).toBe("Clicks: 2");
        button.click();
        expect(button.textContent).toBe("Clicks: 3");
    });

    it("jsx-svg", () =>
    {
        host = document.createElement("div");
        host.id = "app";
        document.body.append(host);
        // #region jsx-svg
        function Point({ x, y }: { x: number; y: number }): View
        {
            return <circle cx={x} cy={y} r="2" />;
        }

        render(
            <svg viewBox="0 0 40 40" role="img" aria-label="Points">
                <Point x={10} y={20} />
                <Point x={30} y={12} />
            </svg>,
            "#app"
        );
        // #endregion jsx-svg
        const points = [...host.querySelectorAll("circle")];
        expect(points.map((point) => [point.namespaceURI, point.getAttribute("cx")])).toEqual([["http://www.w3.org/2000/svg", "10"], ["http://www.w3.org/2000/svg", "30"]]);
    });
});
