// The production build replaces this module with an empty catalog; codes
// and URLs remain.
import type { DiagnosticCode, DiagnosticText } from "./diagnostics.js";

/**
 * The message text for every diagnostic code. The documentation pages for
 * the codes are generated from this table, so an entry here is the single
 * source of truth for both the message and the docs. Production builds
 * ship an empty catalog, so look entries up with `?.`.
 */
export const diagnosticCatalog: Readonly<Partial<Record<DiagnosticCode, DiagnosticText>>> = {
    signal_written_inside_computed:
    {
        cause: "A signal was written while a computed value was being evaluated.",
        fix: "Move the write into an effect or an event handler; computed functions must be pure."
    },
    computed_cycle:
    {
        cause: "A computed value read itself, directly or through other computed values.",
        fix: "Break the cycle, for example by reading the previous value inside untracked()."
    },
    effect_loop:
    {
        cause: "Effects kept re-triggering each other for more than 100 rounds in one batch; the effect that was writing is disposed.",
        fix: "Find the effect that writes a signal it also reads and make the write conditional."
    },
    effect_async:
    {
        cause: "An effect function returned a promise, so the signals it reads after its first await are not tracked and the promise is not a cleanup.",
        fix: "Keep the effect function synchronous: start the asynchronous work inside it and return the function that stops it."
    },
    on_dispose_outside_scope:
    {
        cause: "onDispose() was called with no enclosing effect or scope to attach to.",
        fix: "Call onDispose() inside an effect, a scope(), or a component."
    },
    binding_in_tag_position:
    {
        cause: "An expression appears where a tag or attribute name is expected.",
        fix: "Bind values only as element content or inside an attribute value; tag and attribute names must be static."
    },
    binding_in_comment:
    {
        cause: "An expression appears inside an HTML comment.",
        fix: "Remove the expression from the comment; comments are static."
    },
    binding_in_raw_text:
    {
        cause: "An expression appears inside an element whose content is raw text.",
        fix: "Set the content of style, textarea, and title elements through a .textContent or .value property binding instead."
    },
    binding_in_template_element:
    {
        cause: "A binding sits inside a <template> element, whose content the browser does not render, so the client could not bind it while the server would render it.",
        fix: "Move the binding out of the <template> element, or build that content with html when it is needed."
    },
    binding_not_single:
    {
        cause: "A boolean attribute, property, or event binding has more than one expression or extra text.",
        fix: "Bind exactly one expression with nothing around it, for example ?disabled=${flag}."
    },
    script_in_template:
    {
        cause: "A template contains a script element.",
        fix: "Keep scripts in modules; templates describe markup only."
    },
    template_unclosed_tag:
    {
        cause: "A template ends inside a tag, attribute, or comment.",
        fix: "Close the tag or comment inside the same template literal."
    },
    html_in_svg_template:
    {
        cause: "An svg template holds an HTML element outside a <foreignObject>, such as a <div>, <span>, or <p>, where the browser ends the SVG content, so that element and the markup after it would leave the template.",
        fix: "Put the HTML in a <foreignObject>, render it from an html template outside the <svg> element, or draw it with an SVG element, such as <text> for a label."
    },
    unsafe_property_binding:
    {
        cause: "A property binding targets a property that parses its value as HTML.",
        fix: "Bind child content with ${} instead; for trusted markup use the raw HTML API explicitly."
    },
    unsafe_attribute_binding:
    {
        cause: "An attribute binding targets an attribute that runs script or parses HTML.",
        fix: "Use an @event binding for handlers and child content for markup."
    },
    unsafe_url_blocked:
    {
        cause: "A URL attribute or property received a value with a scheme that can run script, and the attribute was removed.",
        fix: "Pass http, https, mailto, tel, or a relative URL; a data URL is allowed only for a PNG, GIF, JPEG, WebP, AVIF, BMP, or icon image, since an SVG can carry script."
    },
    unrenderable_value:
    {
        cause: "A value of a type the renderer cannot display was bound as content.",
        fix: "Bind a string, number, signal, template, node, or iterable; call component functions rather than passing them."
    },
    event_handler_not_function:
    {
        cause: "An @event binding received something other than a function or an object with handleEvent.",
        fix: "Pass a function, for example @click=${() => count.set(count.get() + 1)}."
    },
    mount_component_uncalled:
    {
        cause: "render(), hydrate(), or renderToString() received a component that takes props, passed instead of called, so it would run without them.",
        fix: "Pass a function that calls the component, for example render(() => Counter({ start: 1 }), \"#app\")."
    },
    each_items_function:
    {
        cause: "each() received a function as its items. It reads a signal or an array, so a function would render no rows.",
        fix: "Pass a signal or a computed value, for example each(computed(() => items.get().filter(open)), (item) => item.id, Row)."
    },
    boundary_caught:
    {
        cause: "A boundary's content threw as it rendered, or an effect, binding, row, or branch inside it threw as it ran, and the boundary shows its fallback in the content's place.",
        fix: "Fix the error, which the boundary also logs with console.error, stack and all, in production too; until then the boundary keeps the rest of the page running, and its fallback's retry renders the content again."
    },
    when_condition_function:
    {
        cause: "when() received a function as its condition. A function is always truthy, so the first branch would always show.",
        fix: "Pass a signal or a computed value, for example when(computed(() => items.get().length === 0), Empty)."
    },
    match_value_function:
    {
        cause: "match() received a function as its value. A function never changes, so one case would show for good.",
        fix: "Pass a signal or a computed value, for example match(computed(() => order.get().status), { draft: Draft, sent: Sent })."
    },
    keyed_key_function:
    {
        cause: "keyed() received a function as its key. A function never changes, so the view would never be built again.",
        fix: "Pass a signal or a computed value, for example keyed(computed(() => note.get().id), () => Editor())."
    },
    each_key_undefined:
    {
        cause: "The key function passed to each() returned undefined for an item.",
        fix: "Return a stable string or number per item, such as its id."
    },
    each_key_duplicate:
    {
        cause: "Two items in an each() list produced the same key.",
        fix: "Return a key that is unique within the list; duplicates make rows indistinguishable."
    },
    css_value_not_allowed:
    {
        cause: "A css literal received a value that is not a number or another css result.",
        fix: "Interpolate only numbers and css results; put dynamic values in custom properties set through a style binding."
    },
    ref_not_assignable:
    {
        cause: "A ref binding received something other than a writable signal or a function.",
        fix: "Pass a signal created with signal<Element | undefined>(undefined) or a callback that receives the element."
    },
    hydration_mismatch:
    {
        cause: "The server-rendered markup did not match the view, and the differing part was rendered again on the client.",
        fix: "Render the same view with the same data on the server and the client; check the mismatches returned by hydrate()."
    },
    lazy_module_not_split:
    {
        cause: "A module meant to load as a chunk of its own, a view declared with lazy() from @zerolith/router or a locale of a message index compiled by zerolith-i18n, is also imported statically, so the bundler put it in the importing chunk.",
        fix: "Remove the static import, or import only its types with import type. Declare the view without lazy() if it should load with the page."
    },
    package_version_mismatch:
    {
        cause: "A package released together with zerolith, such as @zerolith/vite, @zerolith/devtools, or the command line, met a zerolith of another version. They share the zerolith/internal entry, which can change with every version, so each requires the zerolith of its own version.",
        fix: "When the command line reports it, build with the copy the project installs, npx zerolith build or npm run build. Otherwise give zerolith and every @zerolith package the project uses the same version and install again, which zerolith upgrade does for every one package.json lists; the message names both versions, and npm ls zerolith shows what is installed and what requires it."
    },
    route_name_unknown:
    {
        cause: "href() of @zerolith/router was called with a name the route table does not hold, so there is no path to build.",
        fix: "Use a name the table passed to createRouter declares; the message names the one given, and TypeScript rejects it in a typed project."
    },
    route_path_invalid:
    {
        cause: "A route's path names a parameter the matcher cannot read as written: a *rest segment that is not the last, a second *rest, a parameter with no name, or a modifier such as ? after a name.",
        fix: "Write the path with static segments, :name parameters, and at most one *rest at the end; the message names the route and its path."
    },
    guard_promise_on_unload:
    {
        cause: "A router guard answered the tab closing with a promise. The browser cannot wait for one as the page unloads, so the router holds the tab through the browser's prompt, even where the promise would have let it go.",
        fix: "Answer true or false right away when the guard is called with no URL, as it is when the tab closes, and keep the awaited dialog for navigations: (to) => to === undefined ? !dirty.get() : !dirty.get() || ask()."
    },
    template_not_prepared:
    {
        cause: "A template reached the runtime that the build's prepare pass never saw, in a bundle built without the scanner.",
        fix: "Build every module that uses html through @zerolith/vite, or pass prepare: false to the plugin to keep the scanner in the bundle."
    },
    mount_target_missing:
    {
        cause: "render or hydrate received a selector that matches no element in the document.",
        fix: "Check the selector, and mount once the element exists: a module script runs after the document is parsed, so an element earlier in the page is already there."
    },
    jsx_not_lowered:
    {
        cause: "A JSX expression reached the runtime, which means the lowering in @zerolith/vite did not run for this file.",
        fix: "Add zerolith() to the Vite plugins and keep JSX in .jsx or .tsx files; without a build step write html templates instead."
    },
    template_component_uncalled:
    {
        cause: "A function named like a component is bound as a template's content without being called, as ${AddItem}, which the renderer cannot display; `zerolith lint` and the Vite plugin report it before the code runs, since the type checker cannot tell it from an event handler.",
        fix: "Call it, as ${AddItem()}, or write <AddItem /> in JSX."
    },
    template_frozen_read:
    {
        cause: "A .get() read is bound in a template, so the value was read once when the template was created and never updates; `zerolith lint` and the Vite plugin report it before the code runs, since the runtime cannot tell a frozen read from a deliberate one.",
        fix: "Bind the signal itself, or computed(() => ...) for a derived value; call .get() only inside computed, effect, resource.params, and event handlers."
    },
    image_without_alt:
    {
        cause: "An <img> in a template has no alt attribute, so assistive technology has nothing to read for it.",
        fix: "Add alt text that says what the image conveys, or alt=\"\" when it is decorative."
    },
    button_without_name:
    {
        cause: "A <button> has no content and no aria-label, so it has no accessible name.",
        fix: "Put text inside the button, or add aria-label; an icon alone needs the label."
    },
    frame_without_title:
    {
        cause: "An <iframe> has no title attribute, so what it embeds is not announced.",
        fix: "Add a title that names the embedded content."
    },
    state_storage_unreadable:
    {
        cause: "The value kept in storage under the key does not parse as JSON, or the stored signal's validate option refuses it, so the signal takes its initial value.",
        fix: "Clear the key, or write it as JSON that validate accepts; a value written by other code under the same key is read as this signal's."
    },
    state_storage_unavailable:
    {
        cause: "The page has no storage of that kind, or refused the write, so the stored signal keeps its value in memory alone.",
        fix: "On the server, read the signal's initial value and let the browser take over; in a browser that refuses storage, such as a private window with it off, the signal still works for the page."
    },
    state_value_not_json:
    {
        cause: "The stored signal's value does not serialize as JSON, so it is kept in memory alone and storage still holds the value before it.",
        fix: "Keep JSON values in a stored signal: objects, arrays, strings, numbers, booleans, and null; convert a BigInt or a cyclic object first."
    },
    state_store_assigned:
    {
        cause: "A field of a store, or of an object or array inside it, was assigned, deleted, or defined directly, which a store refuses so every change is made through its setter.",
        fix: "Call the store's setter with the path and the value, for example setBoard(\"rows\", 3, \"label\", \"renamed\")."
    },
    state_store_path_missing:
    {
        cause: "A store's setter was given a path through a value that is not an object or an array, so the field to change does not exist.",
        fix: "Set the object or array at that point of the path first, or shorten the path to a field that holds one."
    },
    state_key_duplicate:
    {
        cause: "A second stored signal was created for the key while the first is live; each writes its own value and neither hears the other, since the storage event tells other tabs alone.",
        fix: "Create a stored signal once per key, at module level or in the app's root, and share it; one created inside a component goes with the component, so create the next after that one is disposed."
    },
    in_view_options_invalid:
    {
        cause: "inView was given a threshold outside 0 to 1, or a root margin the browser refuses, so no IntersectionObserver can be made from them.",
        fix: "Give threshold as a fraction of the element that must show, 0 for any part to 1 for all of it, and rootMargin in pixels or percent as CSS writes them, such as \"200px\" or \"0px 0px 25% 0px\"."
    },
    resource_timed_out:
    {
        cause: "A run of the resource's loader did not settle within the timeout, so its abort signal fired and the run failed.",
        fix: "Pass the loader's abort signal to fetch so the request itself stops, raise the timeout for a slow backend, or add retry so a run that fails now and then is tried again."
    },
    request_path_invalid:
    {
        cause: "A client from createHttpClient was given a path it does not send: not a string, neither a path from the base URL's root nor an absolute URL, holding a backslash, a space or control character, a fragment, or a dot segment, or resolving outside the client's base URL, any of which could take the request and its headers away from the base.",
        fix: "Write the path from the base URL's root with placeholders, such as /notes/{id}, and pass the values in params and query, which the client encodes; the reason argument names the rule the path broke, and another origin takes a client of its own."
    },
    request_timed_out:
    {
        cause: "A request through @zerolith/client did not finish within its timeout, the call's or the client's, so the client aborted its signal and the call failed.",
        fix: "Raise timeout for an endpoint that is slow by nature, pass timeout: 0 to a call that may run long, such as a large upload, or give a query a retry so a request that times out now and then is sent again."
    }
};
