package feature_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"go.laravel.com/laraveltest"

	"app/tests"
)

const completionJSON = `{"id":"chatcmpl-1","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}`

type stubUpstream struct {
	server *httptest.Server
	calls  atomic.Int64
}

type routeRulesBody struct {
	Rules struct {
		TargetContext  map[string]int64 `json:"targetContext"`
		TargetCooldown map[string]int64 `json:"targetCooldown"`
	} `json:"rules"`
}

type modelContextBody struct {
	Context int64 `json:"context"`
}

// newStubUpstream serves a provider whose first argument is the 1-based call
// number, so a test can fail one request and serve the next.
func newStubUpstream(t *testing.T, respond func(call int64, w http.ResponseWriter)) *stubUpstream {
	t.Helper()

	stub := &stubUpstream{}
	stub.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		respond(stub.calls.Add(1), w)
	}))
	t.Cleanup(stub.server.Close)

	return stub
}

func writeJSON(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func createStubProvider(t *testing.T, client *laraveltest.Client, name, baseURL string) string {
	t.Helper()

	return client.PostJSON("/api/providers", map[string]any{
		"name":         name,
		"baseUrl":      baseURL,
		"apiKey":       "sk-test",
		"workspaceIds": []string{"default"},
	}).AssertCreated().JSON[providerBody]().ID
}

func createRoutedModel(t *testing.T, client *laraveltest.Client, providerID, id string, context int64) {
	t.Helper()

	client.PostJSON("/api/models", map[string]any{
		"id":           id,
		"name":         id,
		"providerId":   providerID,
		"context":      context,
		"workspaceIds": []string{"default"},
	}).AssertCreated()
}

func createTestRoute(t *testing.T, client *laraveltest.Client, name string, targets ...string) string {
	t.Helper()

	return createTestRouteWithRules(t, client, name, nil, targets...)
}

func createTestRouteWithRules(t *testing.T, client *laraveltest.Client, name string, rules map[string]any, targets ...string) string {
	t.Helper()

	body := map[string]any{
		"name":            name,
		"workspaceId":     "default",
		"targets":         targets,
		"cooldownSeconds": 60,
	}
	if rules != nil {
		body["rules"] = rules
	}

	return client.PostJSON("/api/routes", body).AssertCreated().JSON[routeBody]().ID
}

func chatRequest(route string) map[string]any {
	return map[string]any{
		"model":    route,
		"messages": []map[string]any{{"role": "user", "content": "hi"}},
	}
}

func TestRouteReturnsLocalBadRequestWhenNoTargetFits(t *testing.T) {
	client := tests.New(t)

	stub := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	providerID := createStubProvider(t, client, "Tiny Provider", stub.server.URL+"/v1")
	createRoutedModel(t, client, providerID, "tiny-model", 100)
	createTestRoute(t, client, "tiny-route", "tiny-model")

	response := client.PostJSON("/v1/chat/completions", map[string]any{
		"model":    "tiny-route",
		"messages": []map[string]any{{"role": "user", "content": strings.Repeat("hello world ", 500)}},
	}).AssertBadRequest()

	if got := stub.calls.Load(); got != 0 {
		t.Fatalf("upstream calls = %d, want 0", got)
	}
	if !strings.Contains(response.Body, "tiny-route") || !strings.Contains(response.Body, "100") {
		t.Fatalf("exhaustion body does not name the route and limit: %s", response.Body)
	}
}

func TestContextOverflowDoesNotCoolDownTheTarget(t *testing.T) {
	client := tests.New(t)

	first := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		if call == 1 {
			writeJSON(w, http.StatusBadRequest,
				`{"error":{"message":"This model's maximum context length is exceeded.","code":"context_length_exceeded"}}`)
			return
		}
		writeJSON(w, http.StatusOK, completionJSON)
	})
	second := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	firstProvider := createStubProvider(t, client, "First Provider", first.server.URL+"/v1")
	secondProvider := createStubProvider(t, client, "Second Provider", second.server.URL+"/v1")
	createRoutedModel(t, client, firstProvider, "first-model", 100000)
	createRoutedModel(t, client, secondProvider, "second-model", 100000)
	createTestRoute(t, client, "overflow-route", "first-model", "second-model")

	client.PostJSON("/v1/chat/completions", chatRequest("overflow-route")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("overflow-route")).AssertOK()

	if got := first.calls.Load(); got != 2 {
		t.Fatalf("first target calls = %d, want 2 (overflow must not cool it down)", got)
	}
	if got := second.calls.Load(); got != 1 {
		t.Fatalf("second target calls = %d, want 1", got)
	}
}

func TestUpstreamContextOverflowAdvancesTheChain(t *testing.T) {
	client := tests.New(t)

	small := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusBadRequest,
			`{"error":{"message":"prompt is too long: 12000 tokens > 8192 maximum","type":"invalid_request_error"}}`)
	})
	large := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	smallProvider := createStubProvider(t, client, "Small Provider", small.server.URL+"/v1")
	largeProvider := createStubProvider(t, client, "Large Provider", large.server.URL+"/v1")
	createRoutedModel(t, client, smallProvider, "small-model", 100000)
	createRoutedModel(t, client, largeProvider, "large-model", 100000)
	createTestRoute(t, client, "escalation-route", "small-model", "large-model")

	response := client.PostJSON("/v1/chat/completions", chatRequest("escalation-route")).AssertOK()
	if !strings.Contains(response.Body, `"ok"`) {
		t.Fatalf("downstream response not served: %s", response.Body)
	}
	if got := small.calls.Load(); got != 1 {
		t.Fatalf("first target calls = %d, want 1", got)
	}
	if got := large.calls.Load(); got != 1 {
		t.Fatalf("second target calls = %d, want 1", got)
	}
}

func TestRateLimitedTargetIsCooledDown(t *testing.T) {
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	limitedProvider := createStubProvider(t, client, "Limited Provider", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Fallback Provider", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "limited-model", 100000)
	createRoutedModel(t, client, fallbackProvider, "fallback-model", 100000)
	createTestRoute(t, client, "limited-route", "limited-model", "fallback-model")

	client.PostJSON("/v1/chat/completions", chatRequest("limited-route")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("limited-route")).AssertOK()

	if got := limited.calls.Load(); got != 1 {
		t.Fatalf("rate-limited target calls = %d, want 1 (cooldown must skip it)", got)
	}
	if got := fallback.calls.Load(); got != 2 {
		t.Fatalf("fallback target calls = %d, want 2", got)
	}
}

func TestPerTargetCooldownOverrideShortensParking(t *testing.T) {
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		if call == 1 {
			writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
			return
		}
		writeJSON(w, http.StatusOK, completionJSON)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	limitedProvider := createStubProvider(t, client, "Short Cooldown Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Short Cooldown Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "short-cooldown-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "short-cooldown-fallback", 100000)
	createTestRouteWithRules(t, client, "short-cooldown-route",
		map[string]any{"targetCooldown": map[string]int64{"short-cooldown-limited": 1}},
		"short-cooldown-limited", "short-cooldown-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("short-cooldown-route")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("short-cooldown-route")).AssertOK()
	if got := limited.calls.Load(); got != 1 {
		t.Fatalf("limited target calls = %d, want 1 while cooling", got)
	}

	time.Sleep(1200 * time.Millisecond)

	client.PostJSON("/v1/chat/completions", chatRequest("short-cooldown-route")).AssertOK()
	if got := limited.calls.Load(); got != 2 {
		t.Fatalf("limited target calls = %d, want 2 after the 1s override expired", got)
	}
}

func TestPerTargetZeroCooldownNeverParks(t *testing.T) {
	client := tests.New(t)

	limited := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusTooManyRequests, `{"error":{"message":"rate limited"}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	limitedProvider := createStubProvider(t, client, "Zero Cooldown Limited", limited.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Zero Cooldown Fallback", fallback.server.URL+"/v1")
	createRoutedModel(t, client, limitedProvider, "zero-cooldown-limited", 100000)
	createRoutedModel(t, client, fallbackProvider, "zero-cooldown-fallback", 100000)
	createTestRouteWithRules(t, client, "zero-cooldown-route",
		map[string]any{"targetCooldown": map[string]int64{"zero-cooldown-limited": 0}},
		"zero-cooldown-limited", "zero-cooldown-fallback")

	client.PostJSON("/v1/chat/completions", chatRequest("zero-cooldown-route")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("zero-cooldown-route")).AssertOK()

	if got := limited.calls.Load(); got != 2 {
		t.Fatalf("limited target calls = %d, want 2 (0 override must not park it)", got)
	}
	if got := fallback.calls.Load(); got != 2 {
		t.Fatalf("fallback target calls = %d, want 2", got)
	}
}

func TestUpstreamNotFoundFailsOverAndCoolsDown(t *testing.T) {
	client := tests.New(t)

	missing := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusNotFound,
			`{"error":{"message":"Provider returned error","code":404}}`)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	missingProvider := createStubProvider(t, client, "Missing Provider", missing.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Fallback Provider", fallback.server.URL+"/v1")
	createRoutedModel(t, client, missingProvider, "missing-model", 100000)
	createRoutedModel(t, client, fallbackProvider, "fallback-model", 100000)
	createTestRoute(t, client, "not-found-route", "missing-model", "fallback-model")

	client.PostJSON("/v1/chat/completions", chatRequest("not-found-route")).AssertOK()
	client.PostJSON("/v1/chat/completions", chatRequest("not-found-route")).AssertOK()

	if got := missing.calls.Load(); got != 1 {
		t.Fatalf("missing target calls = %d, want 1 (404 must cool it down)", got)
	}
	if got := fallback.calls.Load(); got != 2 {
		t.Fatalf("fallback target calls = %d, want 2", got)
	}
}

func TestUnknownModelNotFoundDoesNotCallUpstream(t *testing.T) {
	client := tests.New(t)

	upstream := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	provider := createStubProvider(t, client, "Known Provider", upstream.server.URL+"/v1")
	createRoutedModel(t, client, provider, "known-model", 100000)

	client.PostJSON("/v1/chat/completions", chatRequest("missing-model")).AssertNotFound()

	if got := upstream.calls.Load(); got != 0 {
		t.Fatalf("upstream calls = %d, want 0 for an unknown model", got)
	}
}

func TestSmartRouteExhaustionReturnsOwnedError(t *testing.T) {
	client := tests.New(t)

	first := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		w.Header().Set("X-Provider-Trace", "first-provider-header")
		writeJSON(w, http.StatusTooManyRequests,
			`{"error":{"message":"first-provider-secret-rate-limit"}}`)
	})
	second := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		w.Header().Set("X-Provider-Trace", "second-provider-header")
		writeJSON(w, http.StatusBadGateway,
			`{"error":{"message":"second-provider-secret-payload"}}`)
	})
	firstProvider := createStubProvider(t, client, "Exhausted First", first.server.URL+"/v1")
	secondProvider := createStubProvider(t, client, "Exhausted Second", second.server.URL+"/v1")
	createRoutedModel(t, client, firstProvider, "exhausted-first", 100000)
	createRoutedModel(t, client, secondProvider, "exhausted-second", 100000)
	createTestRoute(t, client, "exhausted-route", "exhausted-first", "exhausted-second")

	response := client.PostJSON("/v1/chat/completions", chatRequest("exhausted-route")).
		AssertServiceUnavailable()
	if !strings.Contains(response.Body, "exhausted-route") ||
		!strings.Contains(response.Body, "no available target") {
		t.Fatalf("exhaustion body = %s", response.Body)
	}
	for _, leaked := range []string{
		"first-provider-secret-rate-limit",
		"second-provider-secret-payload",
		"first-provider-header",
		"second-provider-header",
	} {
		if strings.Contains(response.Body, leaked) {
			t.Fatalf("exhaustion body leaked %q: %s", leaked, response.Body)
		}
	}
	response.AssertHeaderMissing("X-Provider-Trace")
	if first.calls.Load() != 1 || second.calls.Load() != 1 {
		t.Fatalf("upstream calls = %d/%d, want 1/1", first.calls.Load(), second.calls.Load())
	}
}

func TestDirectModelNotFoundReturnsUpstreamResponse(t *testing.T) {
	client := tests.New(t)

	missing := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusNotFound, `{"error":{"message":"model not found"}}`)
	})
	other := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	missingProvider := createStubProvider(t, client, "Direct Missing Provider", missing.server.URL+"/v1")
	otherProvider := createStubProvider(t, client, "Other Provider", other.server.URL+"/v1")
	createRoutedModel(t, client, missingProvider, "direct-missing", 100000)
	createRoutedModel(t, client, otherProvider, "other-model", 100000)

	response := client.PostJSON("/v1/chat/completions", chatRequest("direct-missing")).AssertNotFound()
	if !strings.Contains(response.Body, "model not found") {
		t.Fatalf("direct 404 body = %s", response.Body)
	}
	if got := missing.calls.Load(); got != 1 {
		t.Fatalf("direct target calls = %d, want 1", got)
	}
	if got := other.calls.Load(); got != 0 {
		t.Fatalf("other target calls = %d, want 0 for a direct call", got)
	}
}

func TestRouteTargetCapSkipsModelBelowItsCatalogWindow(t *testing.T) {
	client := tests.New(t)

	capped := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})
	fallback := newStubUpstream(t, func(call int64, w http.ResponseWriter) {
		writeJSON(w, http.StatusOK, completionJSON)
	})

	cappedProvider := createStubProvider(t, client, "Capped Provider", capped.server.URL+"/v1")
	fallbackProvider := createStubProvider(t, client, "Fallback Provider", fallback.server.URL+"/v1")
	createRoutedModel(t, client, cappedProvider, "capped-model", 128000)
	createRoutedModel(t, client, fallbackProvider, "fallback-model", 128000)
	routeID := createTestRouteWithRules(t, client, "capped-route",
		map[string]any{"targetContext": map[string]int64{"capped-model": 8192}},
		"capped-model", "fallback-model")

	response := client.PostJSON("/v1/chat/completions", map[string]any{
		"model":    "capped-route",
		"messages": []map[string]any{{"role": "user", "content": strings.Repeat("hello world ", 6000)}},
	}).AssertOK()

	if !strings.Contains(response.Body, `"ok"`) {
		t.Fatalf("downstream response not served: %s", response.Body)
	}
	if got := capped.calls.Load(); got != 0 {
		t.Fatalf("capped target calls = %d, want 0", got)
	}
	if got := fallback.calls.Load(); got != 1 {
		t.Fatalf("fallback target calls = %d, want 1", got)
	}

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetContext["capped-model"] != 8192 {
		t.Fatalf("stored target cap = %#v, want 8192", stored.Rules.TargetContext)
	}

	model := client.Get("/api/models/capped-model").AssertOK().JSON[modelContextBody]()
	if model.Context != 128000 {
		t.Fatalf("catalog context = %d, want 128000", model.Context)
	}
}

func TestRouteTargetCapSurvivesUpdate(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Patch Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "patch-model", 128000)
	routeID := createTestRoute(t, client, "patch-route", "patch-model")

	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"rules": map[string]any{
			"targetContext": map[string]int64{"patch-model": 7000},
		},
	}).AssertOK()

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetContext["patch-model"] != 7000 {
		t.Fatalf("stored target cap = %#v, want 7000", stored.Rules.TargetContext)
	}
}

func TestRouteRejectsNegativeTargetContext(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Negative Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "negative-model", 128000)

	client.PostJSON("/api/routes", map[string]any{
		"name":        "negative-route",
		"workspaceId": "default",
		"targets":     []string{"negative-model"},
		"rules": map[string]any{
			"targetContext": map[string]int64{"negative-model": -1},
		},
	}).AssertUnprocessable()
}

func TestRouteTargetCooldownOverrideRoundTrip(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Cooldown Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "fast-model", 128000)
	createRoutedModel(t, client, providerID, "off-model", 128000)
	routeID := createTestRouteWithRules(t, client, "cooldown-route",
		map[string]any{"targetCooldown": map[string]int64{
			"fast-model":  15,
			"off-model":   0,
			"stray-model": 30,
		}},
		"fast-model", "off-model")

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetCooldown["fast-model"] != 15 {
		t.Fatalf("stored target cooldown = %#v, want fast-model 15", stored.Rules.TargetCooldown)
	}
	seconds, ok := stored.Rules.TargetCooldown["off-model"]
	if !ok || seconds != 0 {
		t.Fatalf("stored target cooldown = %#v, want off-model 0 retained", stored.Rules.TargetCooldown)
	}
	if _, ok := stored.Rules.TargetCooldown["stray-model"]; ok {
		t.Fatalf("stored target cooldown = %#v, want non-target override dropped", stored.Rules.TargetCooldown)
	}
}

func TestRouteWithoutOverridesSerializesEmptyTargetCooldown(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Empty Cooldown Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "plain-model", 128000)
	routeID := createTestRoute(t, client, "plain-route", "plain-model")

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetCooldown == nil {
		t.Fatal("rules.targetCooldown is missing from the serialized route")
	}
	if len(stored.Rules.TargetCooldown) != 0 {
		t.Fatalf("stored target cooldown = %#v, want empty", stored.Rules.TargetCooldown)
	}
}

func TestRouteTargetCooldownOverrideClearsAndPrunes(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Patch Cooldown Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "first-cooldown", 128000)
	createRoutedModel(t, client, providerID, "second-cooldown", 128000)
	routeID := createTestRouteWithRules(t, client, "patch-cooldown-route",
		map[string]any{"targetCooldown": map[string]int64{"first-cooldown": 15, "second-cooldown": 5}},
		"first-cooldown", "second-cooldown")

	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"targets": []string{"first-cooldown"},
	}).AssertOK()

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetCooldown["first-cooldown"] != 15 {
		t.Fatalf("stored target cooldown = %#v, want first-cooldown 15", stored.Rules.TargetCooldown)
	}
	if _, ok := stored.Rules.TargetCooldown["second-cooldown"]; ok {
		t.Fatalf("stored target cooldown = %#v, want removed target override dropped", stored.Rules.TargetCooldown)
	}

	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"rules": map[string]any{
			"targetContext": map[string]int64{},
		},
	}).AssertOK()

	stored = client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if len(stored.Rules.TargetCooldown) != 0 {
		t.Fatalf("stored target cooldown = %#v, want cleared", stored.Rules.TargetCooldown)
	}
}

func TestRouteTargetCooldownOverrideSurvivesUpdate(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Update Cooldown Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "update-cooldown", 128000)
	routeID := createTestRoute(t, client, "update-cooldown-route", "update-cooldown")

	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"rules": map[string]any{
			"targetCooldown": map[string]int64{"update-cooldown": 15},
		},
	}).AssertOK()

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetCooldown["update-cooldown"] != 15 {
		t.Fatalf("stored target cooldown = %#v, want update-cooldown 15", stored.Rules.TargetCooldown)
	}
}

func TestRouteRejectsInvalidTargetCooldown(t *testing.T) {
	client := tests.New(t)

	providerID := createStubProvider(t, client, "Invalid Cooldown Provider", "https://example.com/v1")
	createRoutedModel(t, client, providerID, "invalid-cooldown", 128000)
	routeID := createTestRouteWithRules(t, client, "invalid-cooldown-route",
		map[string]any{"targetCooldown": map[string]int64{"invalid-cooldown": 15}},
		"invalid-cooldown")

	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"rules": map[string]any{
			"targetCooldown": map[string]int64{"invalid-cooldown": -1},
		},
	}).AssertUnprocessable()
	client.PatchJSON("/api/routes/"+routeID, map[string]any{
		"rules": map[string]any{
			"targetCooldown": map[string]int64{"invalid-cooldown": 86401},
		},
	}).AssertUnprocessable()

	stored := client.Get("/api/routes/" + routeID).AssertOK().JSON[routeRulesBody]()
	if stored.Rules.TargetCooldown["invalid-cooldown"] != 15 {
		t.Fatalf("stored target cooldown = %#v, want original 15 after rejected updates", stored.Rules.TargetCooldown)
	}

	client.PostJSON("/api/routes", map[string]any{
		"name":        "negative-cooldown-route",
		"workspaceId": "default",
		"targets":     []string{"invalid-cooldown"},
		"rules": map[string]any{
			"targetCooldown": map[string]int64{"invalid-cooldown": -1},
		},
	}).AssertUnprocessable()
	client.PostJSON("/api/routes", map[string]any{
		"name":        "too-large-cooldown-route",
		"workspaceId": "default",
		"targets":     []string{"invalid-cooldown"},
		"rules": map[string]any{
			"targetCooldown": map[string]int64{"invalid-cooldown": 86401},
		},
	}).AssertUnprocessable()
}
