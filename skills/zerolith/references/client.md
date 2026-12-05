<!-- Generated from docs/guide/client.md by npm run skills. Edit the guide, then regenerate. -->

# Typed client

zerolith does not know your server. What it knows is the contract the server publishes, an OpenAPI 3.x document, and `@zerolith/client` builds on that alone:

1. The server publishes its contract, such as `openapi.json`.
2. `zerolith-client` turns the contract into one TypeScript module, `src/api.ts`, with the types and a route table.
3. `createClient` over that module checks every call against the contract: the operation's name, its parameters, its body, and what it returns.

Renaming a field on the server then fails `tsc` on the client, whatever language the server is written in.

## Generate the contract module

```sh
npx zerolith-client openapi.json --out src/api.ts
```

The command writes three things: a type for every schema under `components.schemas`, an `Api` interface with one entry per operation, and a `routes` table with the method and path of each. Without `--out` it prints the module, and `--name` gives the interface another name. A schema whose type name would clash is written under the next free name with a number added, as `Record2`, with a comment that says why, and every reference to it follows: one that another schema takes first, as `note-item` and `note_item` both give `NoteItem`, one named like the interface or `RouteTable`, and one named like a built-in type the module writes, such as `Record` for an object of free keys or `Blob` for a binary response. A schema named like a built-in the module does not write keeps its name. One entry looks like this:

```ts
getNote: {
    method: "get";
    path: "/notes/{id}";
    params: {
        id: string;
    };
    output: Note;
};
```

An operation is named by its `operationId` in camel case, or by its method and path when it has none, so `GET /notes/{id}/tags` becomes `getNotesByIdTags`. Two operations that resolve to the same name fail the generator, which asks for distinct `operationId` values.

> [!NOTE]
> The command reads the document as JSON; convert a YAML document first. The generator is also a function, `generateClient` from `@zerolith/client/generate`, for build scripts.

### How the document maps to types

| In the document | In the generated entry |
| --- | --- |
| Path parameters | `params`, one member per name |
| Query parameters | `query`, optional unless one of them is required; an optional parameter also accepts `undefined`, which is not sent |
| A JSON request body, `application/json` or any `+json` type | `body`, typed by its schema, optional unless the body is required |
| A `multipart/form-data`, URL-encoded, or `text/*` request body | `body` as `FormData`, `URLSearchParams`, or `string` |
| The 2xx responses | `output`: the union of their JSON types, `string` for text, `Blob` for any other type, such as `application/octet-stream`, and `undefined` for a response without content; a HEAD operation gives `undefined` for a JSON or text response too, since a HEAD response carries no content |
| No 2xx response | `output` from the `default` response, or `unknown` |
| `summary`, `description`, and `deprecated` | The entry's doc comment, with `@deprecated` when it applies |
| `allOf`, `oneOf`, `anyOf`, and `$ref` in a schema | An intersection, a union, or the referenced type; keywords beside them that shape a type, such as `properties`, intersect with them |
| `additionalOperations`, OpenAPI 3.2's methods beyond the standard ones | An entry per method, whose `method` is the name in lowercase, such as `copy`; a name that is not an HTTP method name fails the generator, since it would be written into the module |
| Header and cookie parameters, security schemes, and references outside the document | Left out; headers travel through the client's options |
| A `trace` operation, or a `CONNECT`, `TRACE`, or `TRACK` entry under `additionalOperations` | Left out, since `fetch` refuses to send those methods |

> [!IMPORTANT]
> `src/api.ts` is generated. Check it in, so the project builds without running the generator, and regenerate it whenever the contract changes instead of editing it.

## Call operations

```ts
import { createClient } from "@zerolith/client";
import { type Api, routes } from "./notes.api.ts";

const api = createClient<Api>(routes, { baseUrl: "https://notes.example" });

const note = await api.call("getNote", { params: { id: "1" } });
const page = await api.call("listNotes", { query: { q: "rout", limit: 10 } });
```

`call` resolves with the operation's output. Its second argument holds the operation's `params`, `query`, and `body`, exactly as optional as the contract makes them, and it is omitted when the operation takes nothing. The request is built this way:

- The path, with each parameter read from the params object or a prototype it inherits from, never from `Object.prototype`, and encoded; a missing one, or one that is `null` or a function, throws a `TypeError` that names it, and so does a parameter of `.` or `..`, which the URL would otherwise read as a step to another path.
- The query, with an array repeating its key, an object sent as JSON, and `undefined` and `null` left out, inside an array too, whatever `style` and `explode` the document declares for the parameter, which the client does not read yet. A whole query that is iterable, such as a `URLSearchParams`, `FormData`, `Map`, or array, or that is a `Date` or a non-empty string, throws a `TypeError`, since its values would be lost.
- The body as JSON with its content type, unless it is already a `FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer` or typed array, string, or stream, which goes as it is. A `FormData` body leaves out any `content-type` header, so the platform writes its multipart boundary, and a stream body throws a `TypeError` on a platform that would send it as text, such as Firefox and Chrome before 105. So does a body `JSON.stringify` turns into nothing, such as a function.
- An `Accept` header asking for JSON or a problem, unless a header sets one.

A successful response resolves to its JSON, its text, or a `Blob` for any other type, empty when the body is, and to `undefined` for a 204 or a 205, for an empty text body, and for a JSON body that is empty or holds only spaces, tabs, and line breaks. A HEAD response is read without a body on every transport, as `fetch` gives it: `undefined` for JSON or text, and an empty `Blob` otherwise. A failed HEAD call rejects with the problem its status line gives.

## Read failures as problems

A response outside 2xx rejects with a `ProblemError`, so one `catch` handles every failure the server reports:

```ts
import { signal } from "zerolith";
import { ProblemError } from "@zerolith/client";

const notice = signal("");
try
{
    await api.call("getNote", { params: { id: "missing" } });
}
catch (error)
{
    if (!(error instanceof ProblemError))
    {
        throw error;
    }
    notice.set(error.problem.title ?? "Request failed");    // "No such note"
}
```

| Member | Holds |
| --- | --- |
| `problem` | The RFC 9457 document the server sent, with the response's status filled in when it left it out, a standard member of the wrong type left out, and `fields` read as lists of messages, as forms read them; or a problem built from the status line when the body was something else |
| `response` | The `Response` itself |
| `body` | The JSON body as the server sent it, before `problem` was read from it, for a member `problem` leaves out, such as a `fields` of another shape; undefined when the body was not JSON |
| `message` | The problem's title, or `HTTP` and the status |

The same `Problem` type is what forms show and what the core exports, so one error shape runs through the whole application.

A call that runs past its timeout fails differently: it rejects with a `ZerolithError` whose code is `request_timed_out`, since no response came to read a problem from.

## Query with signals

`query` wraps an operation in a resource. The function you pass is tracked: when a signal it reads changes, the operation is called again, the previous request is aborted, and a stale result is dropped. Returning `undefined` keeps the resource idle.

```ts
import { signal } from "zerolith";

const search = signal("rout");
const results = api.query("listNotes", () => ({ query: { q: search.get() } }));
```

`results` is a resource like any other, as the [signals guide](signals.md#async-values) describes: `results.get()` is the latest output, kept while the next request runs, `results.pending` is true while a request is in flight, and `results.error` holds the `ProblemError` of a failed call.

### Run a failed query again

A query takes a call's options, and three more that say when a failed run is tried again. Here a dropped connection, a timeout, or a server error is tried twice more, and a 4xx problem fails at once:

```ts
import { signal } from "zerolith";
import { ProblemError } from "@zerolith/client";

const search = signal("rout");
const input = () => ({ query: { q: search.get() } });
const results = api.query("listNotes", input, {
    timeout: 5000,
    retry: 2,
    backoff: 500,
    retryIf: (error) =>
        !(error instanceof ProblemError) || error.response.status >= 500
});
```

| Query option | What it does |
| --- | --- |
| `retry` | How many more runs follow a failed one: none by default, `Infinity` to keep trying |
| `backoff` | Milliseconds before the first retry, 250 by default, doubling for each retry after it until it reaches 30 seconds |
| `retryIf` | Whether a failure is worth another run, given the error and the run's number; every failure is by default, a 4xx problem included |

How the runs behave:

- Each run is one call with the query's call options. It gets its own timer, the query's `timeout` or the client's, and a run past it fails with `request_timed_out`, which `retryIf` sees like any other failure.
- The call options are read again for each run, and a headers function runs again, so a retry sends a refreshed token.
- A request that could not be built fails once, since another run would fail the same way: a refused path, a missing parameter, or a headers function that throws. So does a request whose body was a stream, which a request reads once, and a run whose `signal` has aborted.
- An abort of the query's `signal` while a retry waits ends the query at once, with the signal's reason as its error, and sends nothing more. `results.attempt` then reads 1, not the number of runs sent.
- `results.pending` stays true through the retries, `results.attempt` counts the runs, and a retry still waiting is dropped when the input changes, on `reload()`, and on disposal.
- A query runs again whatever method it sends, as a search sent with POST may need. A write belongs in `call`, which never runs again on its own, since a write whose response timed out or was lost may have reached the server.
- `retryIf` reads `error.response.status`, the status the server sent, rather than `error.problem.status`, which the body sets.

## Options

| Option | What it does |
| --- | --- |
| `baseUrl` | Prepended to every path. It defaults to the empty string, the page's origin in a browser; pass an absolute URL anywhere else |
| `headers` | Sent with every request, or computed per request when given as a function, which is where a bearer token goes; a `content-type` among them is left out for a `FormData` body, and for a `URLSearchParams` body or a `Blob` with a type, which name their own |
| `transport` | Replaces `fetch`: a function from a `Request` to a promise of a `Response`. A test can answer in process, and an Electron renderer can forward requests over a message port |
| `timeout` | Milliseconds a request may take, until its body is read. Past it, the request's signal aborts and the call rejects with `request_timed_out`, whatever the transport does. There is no limit by default |

Each call also takes options of its own as its last argument:

| Call option | What it does |
| --- | --- |
| `signal` | Aborts the call. In a call with a timeout, the call rejects at once with the signal's reason, whatever the transport does |
| `headers` | Set over the client's, name by name |
| `timeout` | Takes the client's place for this call; `0` gives the call no limit, as a large upload may need, and a value that is not a number or is negative leaves the client's in place |
| `cache`, `credentials`, `integrity`, `keepalive`, `mode`, `priority`, `redirect`, `referrer`, `referrerPolicy` | Go to the call's `Request` as fetch takes them. A message port or a transport that answers in process does not read them |

`request` takes the same arguments as `call` and returns the `Request` a call would send, without sending it or starting a timer.

## Without a contract

A backend that publishes no OpenAPI document gets `createHttpClient`, from the same package. A call names a path under the base URL and its input, and resolves with the body as the type you name, which nothing checks:

```ts
import { createHttpClient } from "@zerolith/client";
import type { Note, NotePage } from "./notes.api.ts";

const http = createHttpClient({
    baseUrl: "https://notes.example",
    timeout: 10_000
});

const note = await http.call<Note>("/notes/{id}", { params: { id: "1" } });
const page = await http.call<NotePage>("/notes", {
    query: { q: "rout", limit: 10 }
});
```

It shares the typed client's options, headers, bodies, problems, and timeouts. Its methods:

| Method | What it does |
| --- | --- |
| `call(path, input, options)` | Sends the request and resolves with the parsed body: JSON, text, a `Blob`, or `undefined` for an empty body; a HEAD request resolves with `undefined` for a JSON or text type and an empty `Blob` of any other |
| `send(path, input, options)` | Resolves with the 2xx `Response` itself, unread, for its headers or a body to stream; a timeout ends when the response arrives, and the call's `signal` still ends the body |
| `request(path, input, options)` | The `Request` a call would send, without sending it |
| `query(path, input, options)` | A resource over a request, sent again when the signals `input` reads change, and after a failure as its `retry`, `backoff`, and `retryIf` say |

```ts
const response = await http.send("/notes/{id}", { params: { id: "1" } });
const type = response.headers.get("content-type");    // "application/json"
```

The input is an object of `method`, `get` when left out and sent uppercased, `params` for the path's `{name}` placeholders, `query`, and `body`. Any other key throws, so data meant for the body never goes out as an empty GET.

### Paths stay under the base

Every URL the client builds stays under its base URL, so its headers, a bearer token among them, go to no other origin or path it builds. A path that could leave fails with `request_path_invalid` before anything is sent, and the error's `reason` names the rule:

| Reason | The path |
| --- | --- |
| `type` | Is not a string |
| `backslash` | Holds a backslash, which the URL parser reads as a slash |
| `character` | Holds a space or a control character; a value with a space belongs in `params`, which encodes it |
| `fragment` | Holds `#` |
| `authority` | Starts with `//`, which names another host |
| `dot-segment` | Has a `.` or `..` segment, in any spelling the parser resolves, such as `%2e` |
| `start` | Neither starts with `/` nor is an absolute URL |
| `outside` | Resolves to another scheme, host, or port, carries credentials, or leaves the base's path |

A next-page link the server sent, an absolute URL under the base, is taken as it is. Another origin takes a client of its own.

Two things stay outside these rules:

- A redirect is fetch's to follow. Browsers that follow the current Fetch Standard drop `Authorization` when a redirect crosses origins, and every other header goes along, so pass `redirect: "error"` to a call whose custom secret header must never follow one.
- A placeholder's value is encoded whole, so `../admin` goes out as `..%2Fadmin`, which the URL parser reads as one segment. A server or a proxy that decodes `%2F` before it routes the request sees a separator, so check values that come from users before they reach `params`.

`baseUrl` is empty, a path from the root such as `/api`, or an absolute URL, without a query, a fragment, or credentials, and anything else throws when the client is made. A relative base resolves against the page when a request is built, so give a client in server rendering an absolute one.

## Over a message port

Where `fetch` cannot reach the server, the same client runs over a message port: an Electron renderer behind `contextBridge`, a worker, or a test. `servePort`, from `@zerolith/client/port`, answers requests where the handler lives; `portTransport` sends them from where the client lives.

```ts
import { createClient } from "@zerolith/client";
import { portTransport, servePort } from "@zerolith/client/port";
import { type Api, routes } from "./notes.api.ts";

const { port1, port2 } = new MessageChannel();

// Where the handler runs, such as the Electron main process:
servePort(port2, (request) =>
{
    const id = new URL(request.url).pathname.split("/").at(-1);
    const note = { id, title: "From main", tags: [], visibility: "private" };
    return Response.json(note);
});

// Where the page runs, with port1 handed over through the preload script:
const api = createClient<Api>(routes, {
    baseUrl: "app://notes",
    transport: portTransport(port1)
});
const note = await api.call("getNote", { params: { id: "7" } });
```

In Electron, the main process creates a `MessageChannelMain`, keeps one port for `servePort`, and posts the other to the renderer, whose preload script forwards it to the page with `window.postMessage`; Electron's `MessagePortMain` and the page's `MessagePort` are both accepted. Problems cross unchanged, except a failed HEAD call's, since the answer to a HEAD request carries no body, a handler that throws answers with a 500 problem, and aborting a call rejects it at once, so the client's error handling is the same on every transport.

`createHttpClient` takes `portTransport` the same way. Give it a base the handler recognizes, such as `app://notes`: a link to another host is refused as `outside` before it reaches the port, and the handler sees fetch's default settings, since a call's settings do not cross.

> [!WARNING]
> Requests and responses cross as plain messages with text bodies. JSON and encoded forms travel; binary uploads do not.
