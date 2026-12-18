# Adding a connector

A connector exposes one department app to SAPP Copilot. The hub serves it at `/mcp/<id>`; adding one never changes
`apps/hub` or `packages/`.

## Rules a connector follows

- **No business rules or permissions in the hub.** The department app decides what a user may see or do. The connector
  passes the caller's email (`context.identity.email`) to the app and turns the app's answer into a tool result.
- **The caller's identity comes from `context.identity`, never from a tool argument.** A tool never takes an email or a
  user id as input: the model fills tool arguments and could name someone else.
- **Errors meant for the user are `HubError`s** (`NO_PERMISSION`, `NOT_FOUND`, `INVALID_INPUT`, `UPSTREAM_FAILED`,
  `OVERLOADED`). Any other error is shown as a generic message and its text is dropped. A `HubError` message reaches
  the user as written: never pass an upstream error's text into it (`new HubError('UPSTREAM_FAILED', err.message)`), and
  never put a tool argument into a zod `.refine()` message or a custom `describe` text the model echoes.
- **Return only what the question needs.** Everything a tool returns reaches the model provider. Leave out personal data
  (phone numbers, emails, CV content) unless the department has agreed to share it.
- **Tool names are lower case letters, digits and underscores, and start with the connector id**: `<id>_<verb>`, with hyphens in the id written as underscores
  (`talenthub_list_jobs`), so names stay unique when a client loads several connectors.

## Steps

1. Copy `connectors/example` to `connectors/<id>`. The id is lower case letters, digits and hyphens, 2 to 40 characters.
2. In `connectors/<id>/package.json`, set `"name": "@sapp-mcp-hub/connector-<id>"`.
3. In `connectors/<id>/src/index.ts`, set `id`, `title`, `description` and write the tools with `defineTool`: a zod
   `inputSchema`, a `description` the model reads to decide when to call it, `readOnly: true` for read tools, and a
   `handler(args, context)` that returns `{ text, data? }`.
4. If the connector needs settings (an address, a credential), give it `configure(env)`: read the variables there,
   and throw a message naming the missing or invalid ones, never their values. The hub calls it at start only when the
   connector is enabled, and refuses to start if it throws. `connectors/talenthub` shows the pattern.
5. Register it in `connectors/registry`: add `"@sapp-mcp-hub/connector-<id>": "workspace:*"` to its `package.json`
   dependencies and the connector to the `connectors` list in `src/index.ts`.
6. Run `pnpm install`, then `pnpm typecheck && pnpm lint && pnpm test`. The registry test fails on a duplicate id or a
   tool name without the connector prefix.
7. Write tests next to the connector (`connectors/<id>/test/`) against a fake of the department app: what each tool
   returns, and what it does when the app refuses or fails.
8. Add a `README.md` to the connector: its tools, the app it calls, the environment variables it needs, and the contact
   on the department side.

## Adding a card (MCP App)

A card is an HTML page a client that supports MCP Apps shows with a tool's result. Put it in
`connectors/<id>/cards/<name>/`: a `card.html` holding the line `<!-- card-script -->` once, and a `main.ts` that
connects with `App` from `@modelcontextprotocol/ext-apps` and draws each result it receives. `pnpm cards` bundles
both into `connectors/<id>/src/cards/<name>.generated.ts` (not committed); `pnpm typecheck`, `test` and `build` run
it first. List the card in the connector's `cards` as `ui://<id>/<name>.html` and set `card` on the tools that use it.
The page must load nothing from the network and must show values from the result as text. `connectors/talenthub`
shows the pattern.

## Trying it

```bash
cp deploy/.env.example deploy/.env    # set HUB_SHARED_KEY
pnpm dev                              # or: docker compose -f deploy/compose.yaml up --build
npx @modelcontextprotocol/inspector   # Streamable HTTP, URL http://localhost:8080/mcp/<id>,
                                      # headers X-Hub-Key and X-User-Email
```

`HUB_CONNECTORS=<id>` serves only that connector; an id that is not registered stops the hub at start.
