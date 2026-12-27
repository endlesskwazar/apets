package feature_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/laraveltest"

	"app/models"
	"app/routestate"
	"app/serializers"
	"app/tests"
)

func resetLiveState(t *testing.T) {
	t.Helper()
	routestate.Reset()
	t.Cleanup(routestate.Reset)
}

func createLiveRoute(
	t *testing.T,
	client *laraveltest.Client,
	workspaceID string,
	name string,
	strategy string,
	cooldownSeconds int,
	targets ...string,
) string {
	t.Helper()

	return client.PostJSON("/api/routes", map[string]any{
		"name":            name,
		"workspaceId":     workspaceID,
		"strategy":        strategy,
		"cooldownSeconds": cooldownSeconds,
		"targets":         targets,
	}).AssertCreated().JSON[routeBody]().ID
}

func findLiveRoute(t *testing.T, items []serializers.RouteLive, routeID string) serializers.RouteLive {
	t.Helper()

	for _, item := range items {
		if item.RouteID == routeID {
			return item
		}
	}
	t.Fatalf("route %q missing from live snapshot: %#v", routeID, items)

	return serializers.RouteLive{}
}

func TestRoutedCallRecordsRouteIDOnRequestLog(t *testing.T) {
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Attribution Provider", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "attributed-model", 100000)
	routeID := createTestRoute(t, client, "attribution-route", "attributed-model")

	client.PostJSON("/v1/chat/completions", chatRequest("attribution-route")).AssertOK()

	logs := client.Get("/api/requests?limit=5").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) == 0 {
		t.Fatal("no request logs recorded")
	}
	log := logs[0]
	if log.RouteID == nil || *log.RouteID != routeID {
		t.Fatalf("routeId = %v, want %q", log.RouteID, routeID)
	}
	if log.Model != "attributed-model" {
		t.Fatalf("model = %q, want attributed-model", log.Model)
	}
}

func TestRoutedFinalErrorRecordsRouteIDOnRequestLog(t *testing.T) {
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusBadRequest, `{"error":{"message":"bad request"}}`)
	})
	providerID := createStubProvider(t, client, "Error Provider", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "error-model", 100000)
	routeID := createTestRoute(t, client, "error-route", "error-model")

	response := client.PostJSON("/v1/chat/completions", chatRequest("error-route")).
		AssertServiceUnavailable()
	if !strings.Contains(response.Body, "error-route") ||
		strings.Contains(response.Body, "bad request") {
		t.Fatalf("exhaustion body = %s", response.Body)
	}

	logs := client.Get("/api/requests?limit=5").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) == 0 {
		t.Fatal("no request logs recorded")
	}
	log := logs[0]
	if log.RouteID == nil || *log.RouteID != routeID {
		t.Fatalf("routeId = %v, want %q", log.RouteID, routeID)
	}
	if log.Status != http.StatusServiceUnavailable {
		t.Fatalf("request log status = %d, want 503", log.Status)
	}
}

func TestDirectModelCallLeavesRouteIDUnsetOnRequestLog(t *testing.T) {
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Direct Provider", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "direct-model", 100000)

	client.PostJSON("/v1/chat/completions", chatRequest("direct-model")).AssertOK()

	logs := client.Get("/api/requests?limit=5").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) == 0 {
		t.Fatal("no request logs recorded")
	}
	if logs[0].RouteID != nil {
		t.Fatalf("routeId = %q, want null", *logs[0].RouteID)
	}
}

func TestLiveRouteReportsServedAndFinalErrorCounts(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		if call <= 3 {
			writeJSON(w, http.StatusOK, completionJSON)
			return
		}
		writeJSON(w, http.StatusBadRequest, `{"error":{"message":"bad request"}}`)
	})
	providerID := createStubProvider(t, client, "Counts Provider", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "counts-model", 100000)
	routeID := createLiveRoute(t, client, "default", "counts-route", "failover", 60, "counts-model")

	for range 3 {
		client.PostJSON("/v1/chat/completions", chatRequest("counts-route")).AssertOK()
	}
	for range 2 {
		client.PostJSON("/v1/chat/completions", chatRequest("counts-route")).AssertServiceUnavailable()
	}

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if got := live.Targets["counts-model"]; got.Served != 3 || got.Errors != 2 {
		t.Fatalf("counts = %#v, want served 3 errors 2", got)
	}
	if len(live.Cooldowns) != 0 {
		t.Fatalf("cooldowns = %#v, want none", live.Cooldowns)
	}
	if live.RoundRobinNext != nil {
		t.Fatalf("roundRobinNext = %q, want null for failover", *live.RoundRobinNext)
	}
	if _, err := time.Parse(time.RFC3339, live.UpdatedAt); err != nil {
		t.Fatalf("updatedAt = %q: %v", live.UpdatedAt, err)
	}
}

func TestFailedOverAttemptIsRecordedAsRouteAttempt(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	limitedProvider := createStubProvider(t, client, "Attempt Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Attempt Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "attempt-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "attempt-fallback", 100000)
	routeID := createLiveRoute(t, client, "default", "attempt-route", "failover", 60,
		"attempt-limited", "attempt-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("attempt-route")).AssertOK()

	rows, err := db.Table("route_attempts").
		WhereEq("route_id", routeID).
		Get[models.RouteAttempt](client.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 {
		t.Fatalf("route attempts = %d, want 1: %#v", len(rows), rows)
	}
	attempt := rows[0]
	if attempt.ModelID != "attempt-limited" || attempt.ProviderID != limitedProvider {
		t.Fatalf("attempt target = %q/%q, want attempt-limited/%q",
			attempt.ModelID, attempt.ProviderID, limitedProvider)
	}
	if attempt.Status != http.StatusTooManyRequests || attempt.WorkspaceID != "default" {
		t.Fatalf("attempt = %#v", attempt)
	}
	if !strings.Contains(attempt.Error, "rate limited") {
		t.Fatalf("attempt error = %q, want provider detail", attempt.Error)
	}
}

func TestAllFailedSmartRouteAttemptsAreRecorded(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	first := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"first upstream failed"}}`)
	})
	second := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusBadGateway, `{"error":{"message":"second upstream failed"}}`)
	})
	firstProvider := createStubProvider(t, client, "All Fail First", first.server.URL+"/v1")
	secondProvider := createStubProvider(t, client, "All Fail Second", second.server.URL+"/v1")
	createRoutedModel(t, client, firstProvider, "all-fail-first", 100000)
	createRoutedModel(t, client, secondProvider, "all-fail-second", 100000)
	routeID := createLiveRoute(t, client, "default", "all-fail-route", "failover", 60,
		"all-fail-first", "all-fail-second")

	client.PostJSON("/v1/chat/completions", chatRequest("all-fail-route")).
		AssertServiceUnavailable()

	rows, err := db.Table("route_attempts").
		WhereEq("route_id", routeID).
		Get[models.RouteAttempt](client.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 {
		t.Fatalf("route attempts = %d, want 2: %#v", len(rows), rows)
	}
	byModel := map[string]models.RouteAttempt{}
	for _, row := range rows {
		byModel[row.ModelID] = row
	}
	if got := byModel["all-fail-first"]; got.Status != http.StatusTooManyRequests ||
		!strings.Contains(got.Error, "first upstream failed") {
		t.Fatalf("first attempt = %#v", got)
	}
	if got := byModel["all-fail-second"]; got.Status != http.StatusBadGateway ||
		!strings.Contains(got.Error, "second upstream failed") {
		t.Fatalf("second attempt = %#v", got)
	}

	logs := client.Get("/api/requests?limit=5").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) != 1 {
		t.Fatalf("request logs = %d, want 1: %#v", len(logs), logs)
	}
	if logs[0].Status != http.StatusServiceUnavailable ||
		logs[0].RouteID == nil || *logs[0].RouteID != routeID {
		t.Fatalf("request log = %#v, want 503 for route %q", logs[0], routeID)
	}

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	for _, modelID := range []string{"all-fail-first", "all-fail-second"} {
		if got := live.Targets[modelID]; got.Served != 0 || got.Errors != 1 {
			t.Fatalf("live target %q = %#v, want 0 served and 1 error", modelID, got)
		}
	}
}

func TestTransportFailureRecordsRouteAttempt(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Unreachable Provider", "http://127.0.0.1:1/v1")
	createRoutedModel(t, client, providerID, "unreachable-model", 100000)
	routeID := createLiveRoute(t, client, "default", "unreachable-route", "failover", 60,
		"unreachable-model")

	client.PostJSON("/v1/chat/completions", chatRequest("unreachable-route")).
		AssertServiceUnavailable()

	rows, err := db.Table("route_attempts").
		WhereEq("route_id", routeID).
		Get[models.RouteAttempt](client.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Status != 0 || rows[0].Error == "" {
		t.Fatalf("transport attempt = %#v, want one status-0 attempt with detail", rows)
	}
}

func TestDirectModelFailureDoesNotRecordRouteAttempt(t *testing.T) {
	client := tests.New(t)

	missing := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusNotFound, `{"error":{"message":"model not found"}}`)
	})
	providerID := createStubProvider(t, client, "Direct No Attempt", missing.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "direct-no-attempt", 100000)

	client.PostJSON("/v1/chat/completions", chatRequest("direct-no-attempt")).AssertNotFound()

	rows, err := db.Table("route_attempts").Get[models.RouteAttempt](client.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 0 {
		t.Fatalf("direct failure route attempts = %#v, want none", rows)
	}
}

func TestLiveRouteCountsFailedOverAttempts(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	limitedProvider := createStubProvider(t, client, "Live Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Live Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "live-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "live-fallback", 100000)
	routeID := createLiveRoute(t, client, "default", "live-failover", "failover", 60,
		"live-limited", "live-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("live-failover")).AssertOK()

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if got := live.Targets["live-limited"]; got.Served != 0 || got.Errors != 1 {
		t.Fatalf("failed-over target counts = %#v, want 1 error", got)
	}
	if got := live.Targets["live-fallback"]; got.Served != 1 || got.Errors != 0 {
		t.Fatalf("serving target counts = %#v, want served 1", got)
	}
	if _, ok := live.Cooldowns["live-limited"]; !ok {
		t.Fatalf("cooldowns = %#v, want live-limited", live.Cooldowns)
	}
	if _, ok := live.Cooldowns["live-fallback"]; ok {
		t.Fatalf("cooldowns = %#v, want only live-limited", live.Cooldowns)
	}
}

func TestLiveRouteExcludesDirectModelTraffic(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Live Direct", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "live-direct", 100000)
	routeID := createLiveRoute(t, client, "default", "live-direct-route", "failover", 60, "live-direct")

	client.PostJSON("/v1/chat/completions", chatRequest("live-direct")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("live-direct-route")).AssertOK()

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if got := live.Targets["live-direct"]; got.Served != 1 || got.Errors != 0 {
		t.Fatalf("counts = %#v, want only the routed call (served 1)", got)
	}
}

func TestLiveRouteExcludesOlderTraffic(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Live Old", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "live-old", 100000)
	routeID := createLiveRoute(t, client, "default", "live-old-route", "failover", 60, "live-old")

	client.PostJSON("/v1/chat/completions", chatRequest("live-old-route")).AssertOK()
	logs := client.Get("/api/requests?limit=5").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) == 0 {
		t.Fatal("no request log to age")
	}
	if _, err := db.Table("request_logs").
		WhereEq("id", logs[0].ID).
		Update(client.Context(), db.Values{"created_at": time.Now().UTC().Add(-25 * time.Hour)}); err != nil {
		t.Fatal(err)
	}
	client.PostJSON("/v1/chat/completions", chatRequest("live-old-route")).AssertOK()

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if got := live.Targets["live-old"]; got.Served != 1 || got.Errors != 0 {
		t.Fatalf("counts = %#v, want only recent traffic (served 1)", got)
	}
}

func TestRouteAttemptsEndpointFiltersOrdersAndLimits(t *testing.T) {
	client := tests.New(t)

	now := time.Now().UTC()
	attempts := []db.Values{
		{
			"id": "attempt-a-old", "route_id": "route-a", "workspace_id": "default",
			"model": "model-a", "provider_id": "provider-a", "status": 429,
			"error": `{"error":{"message":"old rate limit"}}`, "latency_ms": 12,
			"created_at": now.Add(-3 * time.Minute),
		},
		{
			"id": "attempt-a-new", "route_id": "route-a", "workspace_id": "default",
			"model": "model-b", "provider_id": "provider-b", "status": 502,
			"error": `{"error":{"message":"new bad gateway"}}`, "latency_ms": 34,
			"created_at": now.Add(-1 * time.Minute),
		},
		{
			"id": "attempt-b", "route_id": "route-b", "workspace_id": "other",
			"model": "model-c", "provider_id": "provider-c", "status": 0,
			"error": "connection refused", "latency_ms": 56,
			"created_at": now.Add(-2 * time.Minute),
		},
	}
	for _, row := range attempts {
		if err := db.Table("route_attempts").Insert(client.Context(), row); err != nil {
			t.Fatal(err)
		}
	}

	defaultItems := client.Get("/api/routes/attempts?workspaceId=default").
		AssertOK().JSON[[]serializers.RouteAttempt]()
	if len(defaultItems) != 2 {
		t.Fatalf("default workspace attempts = %#v, want 2", defaultItems)
	}
	if defaultItems[0].ID != "attempt-a-new" || defaultItems[1].ID != "attempt-a-old" {
		t.Fatalf("attempt order = %#v, want newest first", defaultItems)
	}
	if defaultItems[0].RouteID != "route-a" || defaultItems[0].Model != "model-b" ||
		defaultItems[0].ProviderID != "provider-b" || defaultItems[0].Status != 502 ||
		defaultItems[0].LatencyMs != 34 ||
		!strings.Contains(defaultItems[0].Error, "new bad gateway") {
		t.Fatalf("attempt shape = %#v", defaultItems[0])
	}

	routeItems := client.Get("/api/routes/attempts?routeId=route-a&limit=1").
		AssertOK().JSON[[]serializers.RouteAttempt]()
	if len(routeItems) != 1 || routeItems[0].ID != "attempt-a-new" {
		t.Fatalf("route-filtered limited attempts = %#v", routeItems)
	}

	otherItems := client.Get("/api/routes/attempts?workspaceId=other").
		AssertOK().JSON[[]serializers.RouteAttempt]()
	if len(otherItems) != 1 || otherItems[0].ID != "attempt-b" || otherItems[0].Status != 0 {
		t.Fatalf("other workspace attempts = %#v", otherItems)
	}

	empty := client.Get("/api/routes/attempts?workspaceId=missing").
		AssertOK().JSON[[]serializers.RouteAttempt]()
	if len(empty) != 0 {
		t.Fatalf("missing workspace attempts = %#v, want empty", empty)
	}
}

func TestLiveRouteCooldownExpires(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	limitedProvider := createStubProvider(t, client, "Live Expiry Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Live Expiry Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "expiry-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "expiry-fallback", 100000)
	routeID := createLiveRoute(t, client, "default", "expiry-route", "failover", 1,
		"expiry-limited", "expiry-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("expiry-route")).AssertOK()

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if _, ok := live.Cooldowns["expiry-limited"]; !ok {
		t.Fatalf("cooldowns = %#v, want expiry-limited", live.Cooldowns)
	}

	time.Sleep(1200 * time.Millisecond)

	items = client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live = findLiveRoute(t, items, routeID)
	if _, ok := live.Cooldowns["expiry-limited"]; ok {
		t.Fatalf("cooldowns = %#v, want expiry-limited cleared after expiry", live.Cooldowns)
	}
}

func TestLiveRouteReportsPerTargetCooldownOverride(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	limitedProvider := createStubProvider(t, client, "Override Live Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Override Live Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "override-live-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "override-live-fallback", 100000)
	routeID := createTestRouteWithRules(t, client, "override-live-route",
		map[string]any{"targetCooldown": map[string]int64{"override-live-limited": 15}},
		"override-live-limited", "override-live-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("override-live-route")).AssertOK()

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	expires, ok := live.Cooldowns["override-live-limited"]
	if !ok {
		t.Fatalf("cooldowns = %#v, want override-live-limited", live.Cooldowns)
	}
	until, err := time.Parse(time.RFC3339, expires)
	if err != nil {
		t.Fatalf("cooldown expiry %q is not RFC3339: %v", expires, err)
	}
	remaining := time.Until(until)
	if remaining < 5*time.Second || remaining > 30*time.Second {
		t.Fatalf("cooldown remaining = %v, want about 15s (not the 60s route cooldown)", remaining)
	}
	if _, ok := live.Cooldowns["override-live-fallback"]; ok {
		t.Fatalf("cooldowns = %#v, want only override-live-limited", live.Cooldowns)
	}
}

func TestLiveRouteRoundRobinCursor(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	stubA := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	stubB := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerA := createStubProvider(t, client, "Live RR A", stubA.server.URL+"/v1")
	providerB := createStubProvider(t, client, "Live RR B", stubB.server.URL+"/v1")
	createRoutedModel(t, client, providerA, "rr-a", 100000)
	createRoutedModel(t, client, providerB, "rr-b", 100000)
	routeID := createLiveRoute(t, client, "default", "rr-route", "round_robin", 60, "rr-a", "rr-b")
	failoverID := createLiveRoute(t, client, "default", "rr-failover", "failover", 60, "rr-a", "rr-b")

	items := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live := findLiveRoute(t, items, routeID)
	if live.RoundRobinNext == nil || *live.RoundRobinNext != "rr-a" {
		t.Fatalf("initial roundRobinNext = %v, want rr-a", live.RoundRobinNext)
	}
	failover := findLiveRoute(t, items, failoverID)
	if failover.RoundRobinNext != nil {
		t.Fatalf("failover roundRobinNext = %q, want null", *failover.RoundRobinNext)
	}

	client.PostJSON("/v1/chat/completions", chatRequest("rr-route")).AssertOK()
	items = client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live = findLiveRoute(t, items, routeID)
	if live.RoundRobinNext == nil || *live.RoundRobinNext != "rr-b" {
		t.Fatalf("roundRobinNext after one call = %v, want rr-b", live.RoundRobinNext)
	}

	client.PostJSON("/v1/chat/completions", chatRequest("rr-route")).AssertOK()
	items = client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	live = findLiveRoute(t, items, routeID)
	if live.RoundRobinNext == nil || *live.RoundRobinNext != "rr-a" {
		t.Fatalf("roundRobinNext after two calls = %v, want rr-a", live.RoundRobinNext)
	}
}

func TestLiveRouteEmptyAndWorkspaceFiltering(t *testing.T) {
	resetLiveState(t)
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Live Workspaces", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "live-workspace-model", 100000)

	other := client.PostJSON("/api/workspaces", map[string]any{"name": "Live Other"}).
		AssertCreated().JSON[workspaceBody]()
	empty := client.PostJSON("/api/workspaces", map[string]any{"name": "Live Empty"}).
		AssertCreated().JSON[workspaceBody]()

	defaultRoute := createLiveRoute(t, client, "default", "live-default-route", "failover", 60,
		"live-workspace-model")
	otherRoute := createLiveRoute(t, client, other.ID, "live-other-route", "failover", 60,
		"live-workspace-model")

	defaultItems := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	if len(defaultItems) != 1 || defaultItems[0].RouteID != defaultRoute {
		t.Fatalf("default workspace live = %#v, want only %q", defaultItems, defaultRoute)
	}
	live := defaultItems[0]
	if got := live.Targets["live-workspace-model"]; got.Served != 0 || got.Errors != 0 {
		t.Fatalf("empty route counts = %#v, want zero", got)
	}
	if len(live.Cooldowns) != 0 {
		t.Fatalf("empty route cooldowns = %#v, want none", live.Cooldowns)
	}

	otherItems := client.Get("/api/routes/live?workspaceId=" + other.ID).AssertOK().JSON[[]serializers.RouteLive]()
	if len(otherItems) != 1 || otherItems[0].RouteID != otherRoute {
		t.Fatalf("other workspace live = %#v, want only %q", otherItems, otherRoute)
	}

	allItems := client.Get("/api/routes/live").AssertOK().JSON[[]serializers.RouteLive]()
	if len(allItems) != 2 {
		t.Fatalf("all workspaces live = %#v, want 2 routes", allItems)
	}

	emptyItems := client.Get("/api/routes/live?workspaceId=" + empty.ID).AssertOK().JSON[[]serializers.RouteLive]()
	if len(emptyItems) != 0 {
		t.Fatalf("empty workspace live = %#v, want none", emptyItems)
	}

	client.Delete("/api/routes/" + defaultRoute).AssertNoContent()
	afterDelete := client.Get("/api/routes/live?workspaceId=default").AssertOK().JSON[[]serializers.RouteLive]()
	if len(afterDelete) != 0 {
		t.Fatalf("deleted route still reported: %#v", afterDelete)
	}
}
