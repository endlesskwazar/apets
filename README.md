# apets

Laravel for Go backend and a Vite + React + TanStack frontend, both
hot-reloading inside Podman.

The backend is a gateway control plane: workspaces, a shared provider/model
catalog, workspace-scoped API keys and smart routes, request logs and usage,
persisted through Laravel's query builder and models. PostgreSQL is the
default; the same code runs on SQLite by changing one environment variable.
The frontend reads and mutates that API (Vite proxies `/api` to the Go server)
and ships with a dark and a light theme and three interchangeable accent
colors.

```
compose.yaml
backend/           Laravel for Go (go.laravel.com) → net/http
  main.go            laravel.Run(bootstrap.Options())
  bootstrap/app.go   routes, middleware, drivers, migrations, error rendering
  routes/api.go      admin API under /api
  routes/proxy.go    catch-all OpenAI-compatible proxy
  handlers/          one package per resource + the proxy
  models/            struct models with explicit column tags
  services/          business rules (enablement, cascades, renames, usage)
  capabilities/      one vocabulary for what a model can do
  serializers/       models → camelCase JSON consumed by the frontend
  upstream/          reads {baseUrl}/models for the model picker
  database/          baseline migration + (empty) seeders
  tests/feature/     HTTP feature tests
frontend/          Vite dev server → React + TanStack Router/Query
  src/routes/        file-based routes (routeTree.gen.ts is generated)
  src/components/    icons + shared UI (cards, charts, modals, pills)
  src/theme/         design tokens, ThemeProvider, appearance menu
  src/api.ts         typed fetch client for every /api endpoint
  src/mock.ts        wire types shared with the backend serializers
  src/access.ts      pure helpers for catalog ↔ workspace enablement
  src/capabilities.ts capability labels/order (mirrors the backend)
  src/pi.ts          generates the Pi models.json provider for a workspace
  src/store.tsx      API-backed state: loads on mount, refreshes after each mutation
  src/styles.css     layout + component styles (consumes the theme tokens)
```

Compose also runs **PostgreSQL 19** (`postgres:19-alpine`) on a named volume.

## Run

```bash
cp .env.example .env      # optional: APP_KEY, postgres credentials
podman compose up --build
```

- frontend → <http://localhost:5173>
- backend  → <http://localhost:8000/api/health>
- postgres → `127.0.0.1:5432` (user/password/db `apets` by default)

All published ports are bound to `127.0.0.1`, so nothing is reachable from the
LAN — not even if your firewall is wide open. To expose a port on purpose,
change it to `0.0.0.0:5173:5173` (or a specific interface IP).

Inside the containers the servers still bind `0.0.0.0`; that is required for
Podman's port forward to reach them, and it is not reachable from outside.

`podman compose` needs a provider. If it errors, install one:

```bash
pipx install podman-compose      # or: dnf install podman-compose
podman compose up --build        # or: podman-compose up --build
```

## Database

```bash
podman exec -it apets-postgres psql -U apets -d apets   # inside the container
psql postgresql://apets:apets@127.0.0.1:5432/apets       # from the host
```

Credentials come from `.env` (`POSTGRES_USER`, `POSTGRES_PASSWORD`,
`POSTGRES_DB`); the defaults in `compose.yaml` are `apets`/`apets`/`apets`.
From another container on the compose network the host is `postgres:5432` —
that is what the backend's `DATABASE_URL` uses.

### Models and schema

Laravel for Go models are plain structs with explicit `db:"..."` tags, so the
column names stay stable across drivers. `DATABASE_URL` selects the driver:

```
postgres://user:pass@host/db
sqlite:storage/database.sqlite
```

Tables (all dialect-neutral — strings, ints, floats, booleans, dates, JSON):

| Table | What |
|---|---|
| `providers` | upstream name, base URL, secret, auth header/prefix, extra headers, health, counters |
| `models` | catalog id, display name, `provider_id`, context window, in/out prices, counters (total requests and the routed share) |
| `workspaces` | name, routing slug (`""` for the default), on/off switch, budget, spend, counters |
| `api_keys` | workspace-scoped client key: sha256 of the secret, mask, last use, counter |
| `workspace_providers` / `workspace_models` | which catalog entries each workspace exposes directly |
| `routes` | workspace-scoped name → ordered model chain, rules and cooldown |
| `request_logs` | one row per proxied call: status, latency, TTFT, tokens, tok/s, cost, nullable `route_id` when a smart route resolved it |
| `usage_daily` | per-day rollup the usage endpoints read |

The workspace invariants from `src/store.tsx` are enforced by `services/`:
`enabledModels` is always a subset of the enabled providers' models; enabling a
provider enables its models, disabling it removes them; deleting a model
removes it everywhere and prunes it from route chains; renaming a model id
repoints workspace enablement and route targets in the same transaction.

### Migrations

`database/migrations/0001_01_01_000000_create_gateway_tables.go` creates every
table and seeds the `default` workspace. Laravel records applied migrations in
its own `migrations` table; the baseline detects a pre-existing schema
(`providers` present) and leaves it alone, so an older database can be adopted.
`0002_01_01_000000_add_route_id_to_request_logs.go` adds the nullable
`request_logs.route_id` column and its `(route_id, created_at)` index;
pre-existing rows stay valid with a null route id.

The production entrypoint runs `./apets migrate --force` before serving, and
the dev entrypoint runs `go run . migrate --force` before starting `air`; both
retry while Postgres starts. Locally:

```bash
export PATH="$HOME/.local/go/bin:$PATH"
cd backend

# SQLite
DATABASE_URL=sqlite:storage/database.sqlite go run . migrate --force
DATABASE_URL=sqlite:storage/database.sqlite go run .

# or the compose Postgres
DATABASE_URL=postgres://apets:apets@127.0.0.1:5432/apets go run . migrate --force
```

After changing a model or adding a table, add a migration in
`database/migrations/` and append it to `migrations.All`.

Provider secrets live in `providers.api_key` as plain text (the API only ever
returns a mask). Encrypt that column at rest before running this anywhere real.
Workspace API keys are different: only a SHA-256 of the secret is stored, so a
database leak cannot be replayed against the proxy. They are still bearer
credentials in transit — terminate TLS in front of the gateway.

### SQLite instead of PostgreSQL

SQLite is the local default and what the feature tests use:

```bash
DATABASE_URL=sqlite:storage/database.sqlite go run .
```

Foreign keys are enabled on every SQLite connection by the driver; without it
`ON DELETE CASCADE` is a no-op and the two backends would behave differently.

### Empty start

The database starts with no catalog. Providers, models, routes, workspace keys
and any extra workspaces are created by the user through the API; a provider
with no key returns 503 from the proxy until one is added. The only row
inserted by the baseline migration is the `default` workspace, which serves
the root `/v1` prefix and is the fallback when neither a URL prefix, workspace
key nor `x-apets-workspace` is present. The API refuses to delete it.

### Data survival

Data lives in the `apets_pgdata` named volume. Restarting is always safe —
nothing is lost by:

```bash
podman restart apets-postgres
podman compose restart postgres
podman compose stop postgres && podman compose start postgres
podman compose down && podman compose up -d        # no -v
podman compose up --build postgres                 # recreate / rebuild
```

Only deleting the volume loses data:

```bash
podman compose down -v                             # -v removes volumes
podman volume rm apets_pgdata
podman volume prune
podman system reset
```

- The volume mounts at `/var/lib/postgresql`, **not** `/var/lib/postgresql/data`:
  since PostgreSQL 18 the image keeps `PGDATA` at
  `/var/lib/postgresql/<major>/docker`. Mounting `.../data` puts the real files
  outside the volume, so they *are* lost on every recreate — that path is the
  one thing here that would bite on a restart.
- `stop_grace_period: 60s` lets postgres finish a clean shutdown on
  `stop`/`down` instead of being SIGKILLed at the 10s default.
- Changing `POSTGRES_*` has no effect on an initialized volume — the entrypoint
  only uses them on first start. Wipe the volume to apply new credentials.

To back up by hand (`-Fc` is restorable with `pg_restore`):

```bash
podman exec apets-postgres pg_dump -U apets -d apets -Fc > apets-$(date +%F).dump
```

## Hot reload

| What | How |
|---|---|
| `backend/**/*.go` | bind-mounted to `/app`; `air` rebuilds and restarts on change |
| `frontend/src/**` | bind-mounted to `/app`; Vite HMR over the websocket on :5173 |
| `go.mod` / `go.sum` | `air` rebuilds; new modules download into the `go_mod_cache` volume |
| `package.json` | rebuild: `podman compose up --build frontend` |

The backend container runs `air` against the bind-mounted source, with named
volumes for the Go module and build caches, so only the first build is slow.
For a lighter loop you can also run `air` (or `go run .`) on the host against
the compose Postgres. Tests run on an in-memory SQLite database: `go test ./...`.

If HMR misses changes on an unusual storage driver, set
`CHOKIDAR_USEPOLLING=1` on the frontend service.

## Endpoints

JSON in, JSON out. Field names are camelCase on the wire (`baseUrl`,
`workspaceIds`, `enabledModels`) to match the frontend types; storage stays
snake_case. Errors look like `{"error": "..."}`; validation failures add a
`details` array and return 422.

| Method | Path | What |
|---|---|---|
| GET | `/api/health` | liveness + which database is in use |
| GET/POST | `/api/providers` | list / add a provider (optionally enabling it in workspaces) |
| GET/PATCH/DELETE | `/api/providers/{id}` | read / edit / remove (removes its models too) |
| GET | `/api/providers/{id}/upstream-models` | what the provider reports at `{baseUrl}/models`, for the picker |
| GET/POST | `/api/models` | list / add a model (context, prices, capabilities) |
| GET/PATCH/DELETE | `/api/models/{id}` | read / edit (renaming the id repoints everything) / remove |
| GET/POST | `/api/workspaces` | list / create |
| GET/PATCH/DELETE | `/api/workspaces/{id}` | read / edit / remove (the default is protected) |
| PUT/DELETE | `/api/workspaces/{id}/providers/{providerId}` | enable / disable a provider (its models follow) |
| PUT/DELETE | `/api/workspaces/{id}/models/{modelId}` | enable / disable one model |
| PUT | `/api/workspaces/{id}/providers/{providerId}/models` | body `{"enabled": true}` — all of that provider's models |
| GET | `/api/keys?workspaceId=` | list keys (masks only, never the secret) |
| POST | `/api/keys` | create a key for a workspace — the only response carrying the secret |
| GET/PATCH/DELETE | `/api/keys/{id}` | read / rename / revoke a key |
| GET/POST | `/api/routes?workspaceId=` | list / create a smart route (names are unique per workspace) |
| GET | `/api/routes/live?workspaceId=` | per-route runtime state and last-24h per-target counts |
| GET | `/api/routes/attempts?workspaceId=&routeId=&limit=` | recent failed smart-route provider attempts |
| GET/PATCH/DELETE | `/api/routes/{id}` | read / edit / remove |
| GET | `/api/requests?workspaceId=&limit=` | recent proxied calls (including nullable `routeId`) |
| GET | `/api/usage?days=30` | summary, daily series, calendar, top models |
| any | `/v1/{path}` | streaming pass-through for the default workspace |
| any | `/{slug}/v1/{path}` | streaming pass-through for a named workspace |

```bash
curl -s localhost:8000/api/providers | jq
curl -s localhost:8000/api/usage?days=7 | jq .summary

curl -s -X PUT localhost:8000/api/workspaces/default/providers/groq | jq .enabledModels

# What the provider itself serves, so you never have to guess model ids:
curl -s localhost:8000/api/providers/deepinfra/upstream-models | jq '.models[:3]'

curl -s localhost:8000/api/models -H 'content-type: application/json' -d '{
  "id": "my-model", "name": "My Model", "providerId": "openai",
  "context": 128000, "inputPrice": 1, "outputPrice": 2,
  "capabilities": ["chat", "tools", "vision"],
  "workspaceIds": ["default"]
}' | jq
```

`upstream-models` reads `{baseUrl}/models` with the stored key and never
writes to the catalog: it returns `{"providerId", "count", "models"}`, where
each entry carries whatever metadata the provider volunteered (`name`,
`context`, `inputPrice`, `outputPrice` — per 1M tokens, converted from
OpenRouter-style per-token strings — and `capabilities`, normalised from the
provider's own tags). OpenAI-style `{"data": [...]}`, bare
lists and Gemini's `models/` prefix are all understood; unknown entries are
skipped. A provider without a key returns 409, and an upstream failure returns
502 with its message.

The proxy is an OpenAI-compatible base URL, not a provider path. The default
workspace is served at `/v1`, every other workspace at `/{slug}/v1`, and the
request body's `model` picks the target. A catalog model id resolves to its
provider (and key) from the database, so a provider added through the API is
immediately routable; a model id that matches a smart route name resolves to
that route's chain. There is no provider in the path, so an unknown model id
is a `404`.

Workspace selection follows the URL. A workspace API key may also select its
workspace, but a key used under another workspace's prefix is a `403`; without
a key, `x-apets-workspace: <id-or-slug>` is honoured, falling back to the
default workspace. `GET /v1/models` lists the catalog entries and routes the
workspace can use.

Workspace enablement is enforced at the proxy, not only in the UI. A
workspace switched off (`PATCH /api/workspaces/{id}` with `{"enabled":
false}`) refuses every call with `403` before anything else is considered. For
an enabled workspace, a direct call to a catalog model is a `403` when the
workspace has not enabled the model's provider or the model itself. Enablement
only controls what is exposed *directly* (by model id and in `/v1/models`);
smart-route targets may be any catalog model, so switching a model off does
not break a route that uses it. A route whose targets have vanished from the
catalog or whose providers have no key still returns `400` with the reason.
Every call is recorded in `request_logs` and rolled into `usage_daily`
(status, latency, tokens, spend, time to first token and tokens per second).
The model that actually answered gets the request counter, whether it was
called directly or picked as a smart-route target; `models.routed_requests_24h`
keeps the routed share so the UI can show a model's usage and mark the part
that came through smart routing.
Token usage is read from non-streaming JSON responses and from the final
`usage` block of SSE responses; the SSE bytes themselves are still passed
through untouched, and streamed calls ask for usage with
`stream_options.include_usage` when the client did not set it. A provider with
no key returns 503 instead of calling upstream.

Streamed accounting is written by a task detached from the request. Clients
that close the connection the moment they see the last chunk (`[DONE]`) cancel
the streaming response, and anything awaited in its `finally` never runs — so
the row is scheduled first, not awaited. Without that, a hang-up on the final
chunk silently dropped the call from `request_logs`, which is how streamed
calls to some providers went unrecorded while `curl` calls were logged.

```bash
# default workspace
curl -N http://localhost:8000/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"gpt-4o-mini","stream":true,"messages":[{"role":"user","content":"hi"}]}'

# named workspace
curl -N http://localhost:8000/prod/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}'
```

### Workspace keys

A key is a client credential for the proxy, scoped to exactly one workspace.
It selects that workspace on un-prefixed calls, and must agree with the URL
prefix on `/{slug}/v1/...` calls, so a key handed to one team cannot route
another team's models or spend another team's budget. Keys are optional: the
URL prefix and header fallback stay for local use and for existing clients.

```bash
# Create one. The `secret` in this response is the only copy that ever exists.
curl -s -X POST localhost:8000/api/keys -H 'content-type: application/json' \
  -d '{"name":"Production app","workspaceId":"prod"}' | jq
# { "id": "…", "workspaceId": "prod", "name": "Production app",
#   "keyMasked": "apk_1a2b…9z8y", "requests24h": 0,
#   "createdAt": "…", "lastUsedAt": null,
#   "secret": "apk_1a2b…" }

curl -s localhost:8000/api/keys?workspaceId=prod | jq   # masks only, never the secret
curl -s -X DELETE localhost:8000/api/keys/<id>          # revoke = delete the hash
```

Clients present the key in either header; both are consumed by the proxy and
never forwarded upstream:

```bash
curl -N http://localhost:8000/prod/v1/chat/completions \
  -H 'authorization: Bearer apk_1a2b…' \
  -H 'content-type: application/json' \
  -d '{"model":"fast","messages":[{"role":"user","content":"hi"}]}'

# equivalent, for clients whose Authorization header is already taken:
curl … -H 'x-apets-key: apk_1a2b…'
```

| Situation | Result |
|---|---|
| key resolves | the call is routed in that key's workspace; `lastUsedAt` and the key's counter are updated |
| unknown or revoked key | `401` — never a silent fallback to the default workspace |
| key + a different URL prefix or `x-apets-workspace` | `403` — the key wins, but the contradiction is an error |
| no key | the URL prefix, then `x-apets-workspace`, then the default workspace |

`Authorization: Bearer <token>` is only treated as a gateway key when the
token starts with `apk_`, so a client's own upstream-style bearer is ignored
rather than rejected. Revoking deletes the row, so the secret stops resolving
on the next request; there is no grace period and no rotation endpoint —
create a second key, move clients over, then revoke the first.

These keys gate the proxy, not the admin API under `/api/*`. The control plane
is still unauthenticated: put it behind your own access control before
exposing it beyond localhost.

### Smart routing

A route is a named chain of models. Clients keep sending one name as `model`;
the proxy resolves it inside the request's workspace and rewrites the body to
whichever target it picks.

```bash
curl -s -X POST localhost:8000/api/routes -H 'content-type: application/json' -d '{
  "name": "fast", "workspaceId": "default",
  "targets": ["qwen-3-8b", "claude-sonnet-4-6"],
  "strategy": "failover",
  "rules": {
    "requireCapabilities": ["tools"],
    "targetContext": {"qwen-3-8b": 8192},
    "targetCooldown": {"qwen-3-8b": 15}
  },
  "cooldownSeconds": 60
}' | jq
```

| Field | Meaning |
|---|---|
| `name` | what clients send as `model`; unique per workspace |
| `targets` | ordered model ids, at most 10; the first that answers wins |
| `strategy` | `failover` (always start at the top) or `round_robin` (rotate the start) |
| `rules.requireCapabilities` | every target must have all of these capabilities |
| `rules.minContext` | targets whose effective window is smaller are skipped |
| `rules.targetContext` | per-target caps keyed by model id; the effective window is the smaller of this and the catalog context |
| `rules.targetCooldown` | optional per-target cooldown overrides in seconds, keyed by model id; a missing entry inherits `cooldownSeconds`, `0` disables cooldown for that target, and overrides for non-targets are dropped |
| `cooldownSeconds` | after an availability failure (5xx, 404, 408, 409, 425, 429, transport error) the target is parked this long unless it has a `rules.targetCooldown` override; a context-overflow rejection never parks it |

Resolution order: the body's `model` is matched against route names first, then
against the catalog. A route name is local to its workspace, so
`POST /v1/chat/completions` with `{"model":"fast"}` can mean different chains in
different workspaces. A route with no usable target returns 400 with a reason;
an id in neither place is a 404. Route targets need not be enabled in the
workspace: enablement hides a model from direct calls, while the route name is
its own access path.

Before calling a target, the proxy estimates the request's token footprint —
message content, a per-message chat-template overhead, the serialized tool
schemas and the reserved output (`max_tokens` or `max_completion_tokens`) — and
skips targets whose effective context window is smaller. The estimate uses the
`cl100k_base` tokenizer, the smallest vocabulary in the current cluster, so it
errs high for models with larger vocabularies: a borderline request may escalate
to a bigger model, but a request that cannot fit is never sent to a small one. A
target whose effective window is `0` is treated as unknown and stays eligible,
so a catalog row that never reported a window is not a routing outage.

`models.context` is the model's stated window and the default limit. A route can
cap a specific target with `rules.targetContext`, keyed by model id. The
effective window is the smaller known value, so a free-tier key that allows only
8k is configured on the route while the catalog keeps advertising the model's
128k. A cap never raises the catalog window, and a target with no entry uses the
catalog value.

When every target in the chain is too small, the proxy answers `400` locally,
naming the estimate and the largest effective context window in the chain,
without contacting a provider. If the estimate said a target fits but its
upstream still rejects the prompt for length, the proxy advances to the next
target. When no target serves the request — whether from rate limits, upstream
errors, transport failures, or length rejections — the proxy answers `503` with
`{"error": "route '<name>' has no available target"}`. Provider status, headers,
and response bodies are never forwarded to clients for smart routes. Direct
catalog-model calls remain a pass-through and still return the provider's
response.

Cooldowns and the round-robin cursor live in the worker process, so a restart
forgets them; that is deliberate — they only exist to stop hammering a model
that just failed. Only availability failures cool a target down. A context
overflow says the request was wrong for that target, not that the target is
unhealthy, so it stays eligible for the next request. Each target's effective
cooldown is its `rules.targetCooldown` entry when present, otherwise the
route's `cooldownSeconds`; a `0` override never parks that target.

Proxied request logs carry a nullable `routeId`: it is set when a smart route
resolved the call (including an exhausted route or a route-local rejection) and
stays `null` for direct model calls and rows written before the column existed.
An exhausted route records one final request row with the apets `503` status.
Every failed target attempt behind a smart route is recorded separately in
`route_attempts` with its route, workspace, target model, provider, upstream
status (`0` for transport failures), bounded error detail, latency, and time, so
failed-over provider errors remain observable without inflating request or usage
counts.

`GET /api/routes/live?workspaceId=` returns the dashboard's live snapshot as an
array of per-route objects:

| Field | Meaning |
|---|---|
| `routeId` | smart route id |
| `cooldowns` | target model id → RFC3339 expiry for targets currently cooling; empty when none |
| `roundRobinNext` | target model id that starts the next rotation for `round_robin` routes; `null` for `failover` routes |
| `targets` | target model id → `{served, errors}` for the last 24 hours, zero-filled for every configured target |
| `updatedAt` | RFC3339 time the snapshot was built |

The counts cover the last 24 hours. `served` comes from final `request_logs`
rows attributed to the route with a status below 400, so a request that fails
over from one target to another counts once on the serving target. `errors`
counts failed target attempts from `route_attempts`, including attempts that
were failed over from, so every provider failure behind the route is visible.
Direct model traffic and rows older than 24 hours are excluded. Cooldowns and
the round-robin cursor are read from the backend worker's in-process state, so
a restart clears them and resets the cursor while the persisted 24-hour counts
remain.

`GET /api/routes/attempts?workspaceId=&routeId=&limit=` returns recent failed
smart-route attempts newest first. Each entry carries `id`, `time`, `routeId`,
`workspaceId`, `model`, `providerId`, `status` (`0` for transport failures),
`error` (bounded provider detail), and `latencyMs`. The `workspaceId` and
`routeId` filters are optional, and `limit` defaults to 50 (maximum 500).

The frontend reaches the backend through Vite's `/api` proxy, so the browser
only ever talks to :5173 and CORS is a non-issue in dev.

### Tests

```bash
cd backend
go test ./...
```

The feature tests in `backend/tests/feature` run against an in-memory SQLite
database and cover the CRUD paths, workspace enablement rules, model renaming,
cascades, validation errors, key handling, usage shapes and the proxy. The data
layer stays dialect-neutral, so the same code runs on PostgreSQL and SQLite.

## Front-end dashboard

Routes: `/` overview, `/usage`, `/providers`, `/models`, `/routes`,
`/routes/new`, `/routes/{id}`, `/workspaces`. `src/store.tsx` loads the catalog,
workspaces, keys, routes, live route snapshot, request log and the 30/365-day
usage reports from the API on mount; every mutation calls the API and then
refreshes, so the UI always reflects the database.
Failures surface as an error toast, and an unreachable API shows a retry
banner. `src/api.ts` is the only module that talks HTTP; `src/mock.ts` is now
just the wire types. ISO timestamps (`createdAt`, request `time`) are formatted
in `src/lib.ts`. The workspace switcher filters the recent-request table
client-side; usage reports are gateway-wide.

Catalog vs workspace model (mirrored in the types in `src/mock.ts`):

- **Global catalog** — `Provider` and `Model` have no `enabled` flag. They are
  added on `/providers` and `/models`, and adding either can enable it in one
  or more workspaces right away.
- **Adding models** — *Add model* has two modes. **Single model** types an id
  and metadata by hand; **Browse provider** calls
  `/api/providers/{id}/upstream-models`, filters the answer as you type and
  lets you tick several at once, then creates them with the metadata the
  provider reported and the workspace enablement you chose. Ids already in the
  catalog are marked and cannot be picked twice.
- **What a model costs and does** — each picker row shows the context window,
  the price per 1M input/output tokens and capability chips, as far as the
  provider reports them (DeepInfra returns all three; OpenAI-compatible
  providers that only return ids show just the id). The same chips appear in
  the catalog table, and the add/edit form lets you toggle them. The
  vocabulary is fixed and mirrored on both sides: `chat`, `tools`, `vision`,
  `reasoning`, `json`, `embedding`, `image`, `video`, `audio`, `ocr`.
- **Editing models** — the pencil on `/models` opens the same form used to add
  one, editing global metadata (id, display name, provider, context, prices).
  Renaming the id rewrites `Workspace.enabledModels` and every route chain
  using it; moving the model to another provider enables that provider in
  workspaces where the model is already on. Remove is two-step and cascades:
  the model leaves every workspace and every route chain. Providers are add-only in
  the UI (the API also supports edit and delete).
- **Workspace switch** — every workspace card has an `Enabled`/`Disabled`
  toggle (`Workspace.enabled`, default on) that replaces the old
  “Use workspace” button. Disabling keeps keys, routes and access settings but
  the proxy answers `403` for calls routed there; the dashboard can still
  inspect it.
- **Per-workspace enablement** — `Workspace.enabledProviders` and
  `Workspace.enabledModels` hold catalog ids. `enabledModels` is always a
  subset of the enabled providers' models. Toggling a provider on enables all
  of its models; the access dialog can then switch individual models off
  (“all or some”), or turn all of them back on at once. The proxy enforces
  this for direct calls (`403` for a disabled provider or model), so the
  dialog is the access boundary for model ids — smart routes can still target
  anything in the catalog. `src/access.ts` has the
  helpers (`workspacesWithProvider`, `workspacesRoutingModel`, …) used by the
  tables.
- **Smart routes are local** — `SmartRoute.workspaceId` is required, route
  names only need to be unique inside a workspace, and the route builder offers
  every catalog model: a workspace can route to a model it has not enabled,
  it just cannot call that model directly. Targets that are not enabled are
  marked *route-only*. The `/routes` filter follows the workspace scope.
- **Visual route builder** — `/routes/new` and `/routes/{id}` open a
  canvas-first full-page React Flow builder: the route node sits on the left
  and its ordered targets fan out on the right. The global rail stays under
  the operator's control and is never auto-collapsed by the builder, the route
  title is editable inline beside the Routing breadcrumb, and the workspace
  appears as a badge next to it (new routes can choose a workspace; existing
  routes cannot move). Route settings (strategy, capability rules, minimum context, cooldown)
  live in a compact strip above the canvas, with helper copy in `?` tooltips.
  Open the searchable model picker from the canvas *Add target* button, the
  `+` control on the route node, or Cmd/Ctrl+K; it filters by provider,
  excludes existing targets, marks route-only models, ignores duplicates and
  enforces the 10-target cap. Drag target nodes up or down to reorder priority,
  or use the inspector / node arrows as an accessible fallback. Selecting a
  target opens a floating inspector drawer with its metadata, effective
  context, route-only and excluded-by-rules notes, context cap input (`7k`,
  `1m` or blank for the catalog window), move/remove controls, and recent
  provider errors; selecting the route node shows a compact summary. The
  builder route node summarizes strategy, cooldown, and target count, while
  target cards show 24h traffic once and omit the muted slug when it matches
  the title. Saving calls the same route API and returns to `/routes`. Invalid
  names, duplicate names, invalid context caps or cooldowns, empty or
  over-limit chains block saving with a visible reason.
- **Live routing overlay** — route list items, builder nodes/edges and the
  Models topology read `routeLive` from the store (refreshed with the normal
  5-second visible-tab polling). Each target shows its last-24h served and
  final-error counts (zero counts are shown rather than hiding the target) and
  an active cooldown countdown; a round-robin route shows its next starting
  target, while failover routes show no cursor. In the route builder, per-target
  traffic counts appear once on the target card and are not repeated on the
  route node or priority edge; the Models topology keeps its per-target edge
  counts and aggregate model counts. Countdowns tick from a shared local
  1-second clock and disappear when they reach zero without waiting for a
  reload. Disabled routes stay visible but muted. If a live refresh fails, the
  store keeps the last successful snapshot; route CRUD keeps working.
- **Model topology** — `/models` has a `Table | Topology` toggle stored in the
  URL search params (`?view=topology`), so the choice survives reloads. The
  topology is workspace-scoped with its own workspace selector (defaulting to
  the current global workspace scope or the default workspace). It shows the
  selected workspace's routes on the left and provider-grouped model nodes on
  the right, with one shared node per model and numbered priority edges. The
  search box and provider chips filter both routes and models; selecting a node
  highlights its connections and dims the rest. Double-click a route node (or
  use its *Open* button) to edit it in the builder; double-click a model node
  (or use *Edit model*) to open the model edit dialog.
- **Keys are local too** — *Keys* on a workspace card opens its credentials.
  The secret is shown once in the dialog (with copy and the exact
  `Authorization` header); after closing it only the mask, creation date, last
  use and request count are visible. Revoke is two-step. The key list is
  loaded with the rest of the store, so the workspace cards can show a count.
- **Pi agent config** — *Pi config* on a workspace card (the default card has
  one too) generates a `models.json` provider from the workspace's enabled
  chat models and its enabled smart routes. Routes appear as ordinary model
  entries named after the route (that name is what clients send as `model`);
  their `contextWindow`, `reasoning`/vision and cost come from the targets,
  using the tightest capability and context across the chain and the most
  expensive target's price, so the local estimate is never optimistic. Routes
  with no resolvable target are left out. Nothing is written to disk: the
  dialog shows the JSON with a
  copy button, and the user merges it into `~/.pi/agent/models.json`. The
  provider uses `openai-completions` and `apiKey: "$APETS_API_KEY"` (the
  variable must exist — Pi hides a provider whose key does not resolve). Its
  provider-level `baseUrl` is the OpenAI-style workspace URL: `{gateway}/v1`
  for the default workspace, `{gateway}/{slug}/v1` for the others. Any
  non-`apk_` placeholder works locally because the URL prefix already selects
  the workspace. Models need no per-model URL; the gateway routes by the
  body's `model`.
  Catalog metadata maps onto Pi's fields: `context` → `contextWindow`, prices →
  `cost.input`/`output`/`cacheRead`, and the `reasoning`/`vision` capabilities
  → `reasoning` and `input`. Pi normally infers wire differences (thinking
  format, max-tokens field) from the URL it talks to; through the gateway that
  URL is the gateway, so the generator derives those `compat` fields from the
  upstream's `base_url` instead and writes them per model.
  Pi pins a model as `provider/model`, so the provider id
  (`apets`, `apets-{slug}`) is part of every session's identity — renaming a
  workspace slug renames the provider and invalidates sessions already pinned
  to it.
  Embedding and media-generation entries are skipped. The gateway URL is
  editable and defaults to `VITE_GATEWAY_URL`, `:8000` when served from the
  Vite dev server, or the page origin.

The access dialog on `/workspaces` is the single place that flips catalog
entries on/off for a workspace; `/providers` and `/models` only show where each
entry is enabled.

Routing model reflected in the UI: the default workspace is served at the root
(`/v1/…`), named workspaces under their slug (`/{slug}/v1/…`).

## Theming

Colors live in exactly one place: `src/theme/tokens.ts`. `buildTheme(mode,
accent)` derives a flat map of CSS custom properties from two mode palettes
(`MODES`), the functional status palette (`STATUS`) and the accent family
(`ACCENTS`). `ThemeProvider` writes those properties onto `<html>` and sets
`data-theme` / `data-accent`; `styles.css` only ever references the tokens.

```
ThemeProvider (preference: system | light | dark, accent)
  └─ buildTheme(mode, accent)
       ├─ cssVars   → document.documentElement.style.setProperty(...)
       └─ colors    → useTheme().colors for SVG/canvas charts
```

- **Add an accent** — append one entry to `ACCENTS` (base, hi, text and three
gradient stops per mode) and to `ACCENT_ORDER`. Soft fills, borders, glows,
heatmap steps and button gradients are derived automatically.
- **Add a token** — add it to the mode palette (or derive it in
`accentScale`) and expose it in `buildTheme`'s `cssVars`; then use
`var(--your-token)` in CSS. Unused/dangling tokens are easy to spot because
nothing else hard-codes colors.
- **In components** — prefer CSS classes. When a value must reach an SVG
attribute or inline style (charts, provider dots, calendar legend), read it
from `useTheme().colors` so it re-renders on theme change.
- **Persistence** — the choice is stored in `localStorage` under
`apets:appearance`; `initTheme()` applies it in `main.tsx` before the first
paint to avoid a flash. `prefers-color-scheme` is followed when the preference
is `system`.
- **Contrast** — functional colors are constant across accents and tuned per
mode for WCAG AA; accent text tokens (`--accent-text`, `--success-text`, …)
are the ones to use on tinted fills.

The appearance popover lives at the bottom of the rail (sliders icon).

## Notes

- Container names are pinned in `compose.yaml` (`apets-backend`,
  `apets-frontend`, `apets-postgres`), so you can use them directly instead of
  the generated `apets_backend_1` form:

  ```bash
  podman logs -f apets-backend
  podman exec -it apets-frontend sh
  podman exec -it apets-postgres psql -U apets -d apets
  ```

  The trade-off: fixed names mean no `--scale`, and a second checkout of this
  project cannot run at the same time. Drop `container_name` if you need either.

- The Go server keeps one shared `httpclient` per process, with a 600s
  timeout and no redirect following. Cooldowns and the round-robin cursor are
  also per process, so running several instances gives each its own routing
  memory.
- `routeTree.gen.ts` is generated by the TanStack Router plugin on first
  `npm run dev`. `npm run typecheck` fails until it exists once.
- Prod: compose builds the `dev` target. Build the final image with
  `podman build -t apets-backend ./backend` (the last stage is `runtime`), run
  several instances behind a reverse proxy, and run `./apets migrate --force`
  as a separate deploy step rather than on every boot.
