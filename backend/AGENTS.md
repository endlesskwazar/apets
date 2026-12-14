# Laravel for Go Application

This is an API-only Laravel for Go application: a JSON admin API under `/api`
and an OpenAI-compatible proxy at `/v1` and `/{slug}/v1`. There is no Inertia
frontend, sessions, authentication, or Node toolchain here.

## Project Layout

- `bootstrap/app.go` — Application options (`bootstrap.Options()`), routes, middleware, database drivers, migrations, seeders, and the custom JSON error renderer.
- `routes/api.go` — The admin API, mounted under `/api`.
- `routes/proxy.go` — The catch-all proxy route; the handler splits `/v1` from `/{slug}/v1`.
- `handlers/` — One package per resource (`providers`, `models`, `workspaces`, `keys`, `routes`, `usage`, `health`) plus `proxy`.
- `models/` — Database models with explicit `db:"..."` column tags.
- `services/` — Business rules and request input structs (validation lives on `Rules()` methods here).
- `capabilities/` — The canonical capability vocabulary and tag normalisation.
- `serializers/` — Models → camelCase JSON consumed by the dashboard.
- `upstream/` — Reads `{baseUrl}/models` for the model picker.
- `database/migrations/` — The baseline schema, plus the default workspace seed.
- `tests/feature/` — HTTP feature tests using `tests.New(t)`.

## Commands

- Run tests: `go test ./...` (filter by name, e.g. `go test ./tests/feature -run Health`)
- Run app commands: `laravel <command>` (e.g. `laravel route:list`, `laravel migrate`), or `go run . <command>` if the `laravel` CLI is not installed
- Migrate: `go run . migrate --force`
- Live reload: `air -c .air.toml` (compose runs this in the `dev` stage)
- Vet Go: `go vet ./...`
- Format Go: `gofmt -w .`

## Conventions

- Check the installed framework docs first. Never guess Laravel for Go APIs from Laravel PHP or other Go frameworks—use the `writing-laravel-go-apps` skill to locate and read the exact Markdown docs for the installed `go.laravel.com` version.
- Check sibling files before adding new code and match the application's existing patterns.
- Keep handlers lean: validate with `r.Validate[T]()`, call a service, serialize. Business rules belong in `services/`.
- Keep every model field tagged with an explicit `db:"..."` column name.
- Error messages are client-safe and become `{"error": "..."}` through `renderError` in `bootstrap/app.go`. Validation failures return `422` with a `details` array.
- The proxy streams upstream bytes untouched and records accounting in the background; do not buffer SSE responses.
- Write HTTP feature tests for new endpoints instead of throwaway scripts, and do not test framework behavior itself.

## Skills

Load the relevant skill under `.agents/skills/` when working on these areas:

- `writing-laravel-go-apps` — Locating version-matched framework docs, application structure, resource handlers, action functions, and Go style.
- `database-and-models` — Models, queries, relationships, forward-only migrations, schema builder, and factories.
- `validation-and-input` — Typed request bodies (`r.Validate`), query structs (`r.Query`), `validation.For` rules, and custom rules.
- `auth-and-authorization` — Session/request authentication, `models.CurrentUser`, `auth.Ability` policies, and permission checks.
- `queues-and-workflows` — Queued jobs, durable workflows, events, listeners, and scheduled tasks.
- `testing-laravel-go-apps` — Writing feature tests, database/factory/seeder setup, faking subsystems, and testing jobs and scheduled code directly.
- `upgrading-laravel-go` — Upgrading `go.laravel.com` to the latest release and applying applicable changes from the bundled `docs/upgrade.md`.
