"use client";import { html as __zl_html, svg as __zl_svg } from "zerolith"; 
import { signal } from "zerolith";
import { Card } from "./card.tsx";
import * as ui from "./ui.tsx";

const count = signal(0);
const _Row = (props: { label: string }) => (__zl_html`<li>${props.label}</li>`);
const $slot = () => (__zl_html`<slot name="extra"></slot>`);
const ñandú = () => (__zl_html`<p>bird</p>`);

const Dot = ({ r }: { r: number }) => (__zl_svg`<circle r=${r}></circle>`);
const Marks = () => (
    (__zl_svg`${Dot({ r: 1 })}<rect width="2" height="2"></rect>`


)
);

export function App()
{
    return (
        (__zl_html`<main class="app" @click=${() => count.set(count.get() + 1)} .value=${count} ?hidden=${false}>${Card({ title: "Count", children: count })}${ui.Badge({ tone: "info" })}${_Row({ label: "row" })}${$slot({})}${ñandú({})}<my-element data-id="1"></my-element><input value=${count}><br></main>`










)
    );
}
