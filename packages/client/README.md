# @zerolith/client

A typed HTTP client over a neutral contract. `zerolith-client` reads an OpenAPI 3.x document and writes one TypeScript module: a type per component schema, an `Api` interface with one entry per operation, and the `routes` table the client runs on. `createClient` takes that table and checks every call against it: the operation name, its path and query parameters, its body, and what it resolves to. A backend that publishes no OpenAPI document gets `createHttpClient`, which calls paths under a base URL it never leaves, with the same headers, bodies, problems, and timeouts.

```
npx zerolith-client openapi.json --out src/api.ts
```

```ts
import { createClient } from "@zerolith/client";
import { type Api, routes } from "./api.ts";

const api = createClient<Api>(routes, { baseUrl: "/api" });
const note = await api.call("getNote", { params: { id } });
const notes = api.query("listNotes", () => ({ query: { q: search.get() } }));
```

A response outside 2xx rejects with a `ProblemError` carrying the RFC 9457 problem the server sent, with members of the wrong type left out, or one built from the status line. `query` wraps an operation in a resource that calls again when the signals it reads change. A custom `transport` answers requests in process, for tests or an Electron bridge, and the client never assumes which server produced the document.

The guide is on the [docs site](https://zerolith.dev/guide/client/).

Install with `npm install @zerolith/client`, or with `npx zerolith add client` in a project that has the command line, which lists it at the version of `zerolith` the project is on. The API is frozen at 1.0: a breaking change comes only in a major, after a deprecation notice, and the [support policy](https://github.com/molexxxx/zerolith/blob/main/docs/policy/support.md) says how long a line gets fixes.

## Documentation

- The [typed client guide](https://zerolith.dev/guide/client/) explains it with examples that run as tests.
- The [reference](https://zerolith.dev/reference/zerolith-client/) lists every export, generated from the source.
- New to zerolith? The [tutorial](https://zerolith.dev/learn/) builds an app step by step, and the [playground](https://zerolith.dev/playground/) runs code in the browser.

## License

Apache-2.0. See `LICENSE`.
