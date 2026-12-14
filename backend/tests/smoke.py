"""End-to-end smoke test for the HTTP API.

Runs against a live backend with an empty catalog, and mutates data
(everything it creates is named ``Test ...`` and removed again). No
dependencies beyond the standard library:

    BASE=http://localhost:8000 python backend/tests/smoke.py

Works the same against PostgreSQL and SQLite, which is the point: the same
models and queries back both.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("BASE", "http://localhost:8000").rstrip("/")


def call(
    method: str,
    path: str,
    body: dict | None = None,
    expect: int | None = None,
    headers: dict[str, str] | None = None,
):
    data = None if body is None else json.dumps(body).encode()
    request_headers = dict(headers or {})
    if data:
        request_headers.setdefault("content-type", "application/json")
    request = urllib.request.Request(
        BASE + path, data=data, method=method, headers=request_headers
    )
    try:
        with urllib.request.urlopen(request) as response:
            status, payload = response.status, response.read()
    except urllib.error.HTTPError as exc:
        status, payload = exc.code, exc.read()

    try:
        parsed = json.loads(payload) if payload else None
    except json.JSONDecodeError:
        raise SystemExit(f"FAIL {method} {path}: non-JSON {status}: {payload[:300]!r}")

    if expect is not None and status != expect:
        raise SystemExit(f"FAIL {method} {path}: expected {expect}, got {status}: {parsed}")
    return status, parsed


def check(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"FAIL {message}")


def cleanup() -> None:
    _, providers = call("GET", "/api/providers")
    for provider in providers:
        if provider["name"] in {"Test Provider", "Test Other", "Test Keyless"}:
            call("DELETE", f"/api/providers/{provider['id']}")
    _, routes = call("GET", "/api/routes")
    for route in routes:
        if route["name"] == "test-route":
            call("DELETE", f"/api/routes/{route['id']}")
    _, workspaces = call("GET", "/api/workspaces")
    for workspace in workspaces:
        if workspace["slug"] == "qa-team":
            call("DELETE", "/api/workspaces/qa-team")


def main() -> None:
    cleanup()

    _, health = call("GET", "/api/health")
    check(health["ok"] is True, f"health: {health}")
    print(f"health: {health['database']}")

    # --- provider + workspace enablement --------------------------------- #
    # Only the default workspace is bootstrapped, so create a second one to
    # exercise per-workspace enablement.
    _, second = call("POST", "/api/workspaces", {"name": "QA Team", "budget": 25}, 201)
    second_id = second["slug"]
    check(second_id == "qa-team", f"slug: {second_id}")
    check(second.get("enabled") is True, f"workspace switch: {second}")

    _, provider = call(
        "POST",
        "/api/providers",
        {
            "name": "Test Provider",
            "baseUrl": "http://127.0.0.1:9/v1",
            "apiKey": "sk-test-123456789",
            "workspaceIds": ["default", second_id],
        },
        201,
    )
    pid = provider["id"]
    check(provider["keyMasked"].endswith("6789"), f"key mask: {provider}")

    _, workspace = call("GET", "/api/workspaces/default")
    check(pid in workspace["enabledProviders"], "provider not enabled in default")
    _, workspace = call("GET", f"/api/workspaces/{second_id}")
    check(pid in workspace["enabledProviders"], "provider not enabled in qa-team")

    # --- model + smart route --------------------------------------------- #
    _, created = call(
        "POST",
        "/api/models",
        {
            "id": "test-model",
            "name": "Test Model",
            "providerId": pid,
            "context": 8000,
            "inputPrice": 1,
            "outputPrice": 2,
            "capabilities": ["chat", "tools", "vision"],
            "workspaceIds": ["default"],
        },
        201,
    )
    check(
        created["capabilities"] == ["chat", "tools", "vision"],
        f"capabilities: {created}",
    )
    call(
        "POST",
        "/api/models",
        {"id": "test-model", "name": "x", "providerId": pid},
        409,
    )

    # The OpenAI-style model list only exposes what the workspace enables for
    # direct use; routes are resolved separately.
    _, models = call("GET", "/v1/models")
    check(
        "test-model" in {entry["id"] for entry in models["data"]},
        f"model list: {models}",
    )
    _, single = call("GET", "/v1/models/test-model")
    check(single["id"] == "test-model", f"model read: {single}")

    _, route = call(
        "POST",
        "/api/routes",
        {"name": "test-route", "workspaceId": "default", "targets": ["test-model"]},
        201,
    )
    route_id = route["id"]
    check(route["targets"] == ["test-model"], f"route targets: {route}")
    check(route["strategy"] == "failover", f"route strategy: {route}")
    check(
        route["rules"] == {"requireCapabilities": [], "minContext": 0},
        f"route rules: {route}",
    )
    call(
        "POST",
        "/api/routes",
        {"name": "test-route", "workspaceId": "default", "targets": ["test-model"]},
        409,
    )

    # --- workspace access only gates direct calls ------------------------ #
    # Disabling a model hides it from direct requests and from /v1/models, but
    # a smart route is its own access path and may still target it.
    call("DELETE", "/api/workspaces/default/models/test-model", None, 200)
    call(
        "POST",
        "/v1/chat/completions",
        {"model": "test-model"},
        expect=403,
    )
    call("GET", "/v1/models/test-model", None, 404)
    # The route still plans its target instead of returning 400 "no usable
    # target"; the provider points at a closed local port, so the upstream
    # attempt fails with 502.
    call(
        "POST",
        "/v1/chat/completions",
        {"model": "test-route"},
        expect=502,
    )
    call("PUT", "/api/workspaces/default/models/test-model", None, 200)

    # Named workspaces are the same OpenAI URL with their slug in front.
    call("DELETE", f"/api/workspaces/{second_id}/providers/{pid}", None, 200)
    call(
        "POST",
        f"/{second_id}/v1/chat/completions",
        {"model": "test-model"},
        expect=403,
    )
    call("PUT", f"/api/workspaces/{second_id}/providers/{pid}", None, 200)

    # A workspace switch stops every call routed to it, before catalog access
    # is even considered, and turning it back on restores the old answers.
    call("PATCH", f"/api/workspaces/{second_id}", {"enabled": False}, 200)
    call(
        "POST",
        f"/{second_id}/v1/chat/completions",
        {"model": "test-model"},
        expect=403,
    )
    call("GET", "/does-not-exist/v1/models", None, 404)
    _, workspace = call("PATCH", f"/api/workspaces/{second_id}", {"enabled": True}, 200)
    check(workspace["enabled"] is True, f"workspace not re-enabled: {workspace}")

    # Capabilities are validated and replaceable, including clearing them.
    call(
        "POST",
        "/api/models",
        {"id": "bad-caps", "name": "x", "providerId": pid, "capabilities": ["telepathy"]},
        422,
    )
    _, cleared = call("PATCH", "/api/models/test-model", {"capabilities": []})
    check(cleared["capabilities"] == [], f"capabilities not cleared: {cleared}")
    _, reset = call(
        "PATCH", "/api/models/test-model", {"capabilities": ["reasoning"]}
    )
    check(reset["capabilities"] == ["reasoning"], f"capabilities not reset: {reset}")

    # --- rename repoints enablement and route chains --------------------- #
    _, renamed = call("PATCH", "/api/models/test-model", {"id": "test-model-v2"})
    check(renamed["id"] == "test-model-v2", f"rename: {renamed}")
    _, moved = call("GET", f"/api/routes/{route_id}")
    check(moved["targets"] == ["test-model-v2"], f"route target not repointed: {moved}")
    _, workspace = call("GET", "/api/workspaces/default")
    check("test-model-v2" in workspace["enabledModels"], "workspace not repointed")
    check("test-model" not in workspace["enabledModels"], "old model still enabled")

    # --- moving a model enables its new provider ------------------------- #
    _, other = call(
        "POST", "/api/providers", {"name": "Test Other", "baseUrl": "https://other.example/v1"}
    )
    call("PATCH", "/api/models/test-model-v2", {"providerId": other["id"]}, 200)
    _, workspace = call("GET", "/api/workspaces/default")
    check(other["id"] in workspace["enabledProviders"], "new provider not enabled")

    # --- per-workspace toggles ------------------------------------------- #
    _, workspace = call("DELETE", f"/api/workspaces/default/providers/{other['id']}")
    check(other["id"] not in workspace["enabledProviders"], "provider not disabled")
    check("test-model-v2" not in workspace["enabledModels"], "models not disabled")

    _, workspace = call("PUT", f"/api/workspaces/default/providers/{other['id']}")
    check("test-model-v2" in workspace["enabledModels"], "models not re-enabled")

    _, workspace = call(
        "PUT",
        f"/api/workspaces/default/providers/{other['id']}/models",
        {"enabled": False},
    )
    check("test-model-v2" not in workspace["enabledModels"], "bulk off failed")
    _, workspace = call(
        "PUT",
        f"/api/workspaces/default/providers/{other['id']}/models",
        {"enabled": True},
    )
    check("test-model-v2" in workspace["enabledModels"], "bulk on failed")

    _, workspace = call("DELETE", "/api/workspaces/default/models/test-model-v2")
    check("test-model-v2" not in workspace["enabledModels"], "model off failed")
    _, workspace = call("PUT", "/api/workspaces/default/models/test-model-v2")
    check("test-model-v2" in workspace["enabledModels"], "model on failed")

    # --- workspace keys -------------------------------------------------- #
    _, key = call(
        "POST",
        "/api/keys",
        {"name": "Test Key", "workspaceId": second_id},
        201,
    )
    secret = key["secret"]
    check(secret.startswith("apk_"), f"key secret: {key}")
    check(key["workspaceId"] == second_id, f"key workspace: {key}")
    check(secret not in json.dumps(key["keyMasked"]), f"mask leaks secret: {key}")
    check("keyHash" not in key, f"hash on the wire: {key}")
    key_id = key["id"]

    _, listed = call("GET", f"/api/keys?workspaceId={second_id}")
    check(len(listed) == 1 and listed[0]["id"] == key_id, f"key list: {listed}")
    check("secret" not in listed[0], f"list leaks secret: {listed}")
    _, fetched = call("GET", f"/api/keys/{key_id}")
    check(fetched["keyMasked"] == key["keyMasked"], f"key read: {fetched}")
    _, renamed_key = call("PATCH", f"/api/keys/{key_id}", {"name": "Renamed Key"})
    check(renamed_key["name"] == "Renamed Key", f"key rename: {renamed_key}")

    # An unknown key is rejected instead of silently using the default
    # workspace, and a key plus a conflicting workspace header is a 403.
    call(
        "POST",
        "/v1/chat/completions",
        {"model": "x"},
        expect=401,
        headers={"authorization": "Bearer apk_not-a-real-key"},
    )
    call(
        "POST",
        f"/{second_id}/v1/chat/completions",
        {"model": "x"},
        expect=403,
        headers={"x-apets-key": secret, "x-apets-workspace": "default"},
    )
    # A valid key gets past authentication, so the unknown model is the only
    # thing left to complain about.
    call(
        "POST",
        f"/{second_id}/v1/chat/completions",
        {"model": "x"},
        expect=404,
        headers={"x-apets-key": secret},
    )
    # Without a prefix the key still selects its own workspace, so the root
    # URL is not treated as the default workspace for keyed calls.
    call(
        "POST",
        "/v1/chat/completions",
        {"model": "x"},
        expect=404,
        headers={"x-apets-key": secret},
    )

    call("DELETE", f"/api/keys/{key_id}", None, 204)
    call("GET", f"/api/keys/{key_id}", None, 404)
    call(
        "POST",
        f"/{second_id}/v1/chat/completions",
        {"model": "x"},
        expect=401,
        headers={"x-apets-key": secret},
    )

    # --- cascades -------------------------------------------------------- #
    call("DELETE", "/api/models/test-model-v2", None, 204)
    call("GET", f"/api/routes/{route_id}", None, 404)

    call("DELETE", f"/api/providers/{other['id']}", None, 204)
    call("GET", f"/api/providers/{other['id']}", None, 404)

    # --- workspace CRUD -------------------------------------------------- #
    call("POST", "/api/workspaces", {"name": "QA Team"}, 409)
    call("PATCH", f"/api/workspaces/{second_id}", {"name": "QA"}, 200)
    call("DELETE", "/api/workspaces/default", None, 409)
    # A key dies with its workspace, not just on revoke.
    call(
        "POST",
        "/api/keys",
        {"name": "Doomed", "workspaceId": second_id},
        201,
    )
    call("DELETE", f"/api/workspaces/{second_id}", None, 204)
    _, orphaned = call("GET", f"/api/keys?workspaceId={second_id}")
    check(orphaned == [], f"keys outlived their workspace: {orphaned}")

    # --- upstream model discovery --------------------------------------- #
    # A live provider cannot be reached from CI, so only the local guards:
    call("GET", "/api/providers/does-not-exist/upstream-models", None, 404)
    _, keyless = call(
        "POST",
        "/api/providers",
        {"name": "Test Keyless", "baseUrl": "https://example.com/v1"},
        201,
    )
    _, body = call(
        "GET", f"/api/providers/{keyless['id']}/upstream-models", None, 409
    )
    check("API key" in body["error"], f"keyless catalog: {body}")
    call("DELETE", f"/api/providers/{keyless['id']}", None, 204)

    # --- validation and errors ------------------------------------------ #
    call("POST", "/api/providers", {"name": "", "baseUrl": "https://x"}, 422)
    call("POST", "/api/providers", {"name": "x", "baseUrl": "ftp://x"}, 422)
    call(
        "POST",
        "/api/routes",
        {"name": "x", "workspaceId": "default", "targets": ["does-not-exist"]},
        422,
    )
    call("POST", "/api/routes", {"name": "x", "workspaceId": "default", "targets": []}, 422)
    call("GET", "/api/routes/does-not-exist", None, 404)
    call("GET", "/api/providers/does-not-exist", None, 404)
    call("GET", "/api/usage?days=abc", None, 400)

    # --- reads ----------------------------------------------------------- #
    _, usage = call("GET", "/api/usage?days=30")
    check(isinstance(usage["summary"]["requests"], int), "usage summary shape")
    check(isinstance(usage["summary"]["avgFirstTokenMs"], int), "usage ttft shape")
    check(
        isinstance(usage["summary"]["avgTokensPerSec"], (int, float)),
        "usage throughput shape",
    )
    check(len(usage["series"]["requests"]) == 30, "usage series length")
    check(len(usage["series"]["firstToken"]) == 30, "usage ttft series")
    check(len(usage["series"]["tokensPerSec"]) == 30, "usage throughput series")
    _, requests = call("GET", "/api/requests?limit=3")
    check(isinstance(requests, list) and len(requests) <= 3, "request log shape")
    if requests:
        check("firstTokenMs" in requests[0], "request ttft shape")
        check("tokensPerSec" in requests[0], "request throughput shape")

    call("DELETE", f"/api/providers/{pid}", None, 204)
    print(f"ALL CHECKS PASSED against {BASE} ({health['database']})")


if __name__ == "__main__":
    sys.exit(main())
