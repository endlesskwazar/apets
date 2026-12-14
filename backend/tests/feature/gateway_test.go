package feature_test

import (
	"fmt"
	"strings"
	"testing"

	"app/serializers"
	"app/tests"
)

type providerBody struct {
	ID        string `json:"id"`
	KeyMasked string `json:"keyMasked"`
}

type modelBody struct {
	ID           string   `json:"id"`
	ProviderID   string   `json:"providerId"`
	Capabilities []string `json:"capabilities"`
}

type workspaceBody struct {
	ID               string   `json:"id"`
	Slug             string   `json:"slug"`
	EnabledProviders []string `json:"enabledProviders"`
	EnabledModels    []string `json:"enabledModels"`
}

type routeBody struct {
	ID      string   `json:"id"`
	Targets []string `json:"targets"`
}

type keyBody struct {
	ID        string `json:"id"`
	Secret    string `json:"secret"`
	KeyMasked string `json:"keyMasked"`
}

func TestHealthReportsTheDatabase(t *testing.T) {
	response := tests.New(t).Get("/api/health").AssertOK()

	body := response.JSON[map[string]any]()
	if body["ok"] != true {
		t.Fatalf("health: %#v", body)
	}
	if body["database"] != "sqlite" && body["database"] != "postgres" {
		t.Fatalf("unexpected dialect: %#v", body["database"])
	}
}

func TestProviderModelAndRouteLifecycle(t *testing.T) {
	client := tests.New(t)

	workspace := client.PostJSON("/api/workspaces", map[string]any{
		"name":   "QA Team",
		"budget": 25,
	}).AssertCreated().JSON[workspaceBody]()
	if workspace.Slug != "qa-team" {
		t.Fatalf("slug: %q", workspace.Slug)
	}

	provider := client.PostJSON("/api/providers", map[string]any{
		"name":         "Test Provider",
		"baseUrl":      "http://127.0.0.1:9/v1",
		"apiKey":       "sk-test-123456789",
		"workspaceIds": []string{"default", workspace.ID},
	}).AssertCreated().JSON[providerBody]()
	if !strings.HasSuffix(provider.KeyMasked, "6789") {
		t.Fatalf("key mask: %q", provider.KeyMasked)
	}

	enabled := client.Get("/api/workspaces/default").AssertOK().JSON[workspaceBody]()
	if !contains(enabled.EnabledProviders, provider.ID) {
		t.Fatalf("provider not enabled: %#v", enabled)
	}

	model := client.PostJSON("/api/models", map[string]any{
		"id":           "test-model",
		"name":         "Test Model",
		"providerId":   provider.ID,
		"context":      8000,
		"inputPrice":   1,
		"outputPrice":  2,
		"capabilities": []string{"chat", "tools", "vision"},
		"workspaceIds": []string{"default"},
	}).AssertCreated().JSON[modelBody]()
	if len(model.Capabilities) != 3 {
		t.Fatalf("capabilities: %#v", model.Capabilities)
	}

	client.PostJSON("/api/models", map[string]any{
		"id": "test-model", "name": "duplicate", "providerId": provider.ID,
	}).AssertConflict()

	route := client.PostJSON("/api/routes", map[string]any{
		"name":        "test-route",
		"workspaceId": "default",
		"targets":     []string{"test-model"},
	}).AssertCreated().JSON[routeBody]()
	if len(route.Targets) != 1 || route.Targets[0] != "test-model" {
		t.Fatalf("targets: %#v", route.Targets)
	}

	// Disabling a model hides it from direct calls but leaves routes alone.
	client.Delete("/api/workspaces/default/models/test-model").AssertOK()
	client.PostJSON("/v1/chat/completions", map[string]string{"model": "test-model"}).
		AssertForbidden()
	client.Get("/v1/models/test-model").AssertNotFound()
	client.Put("/api/workspaces/default/models/test-model", nil).AssertOK()
}

func TestRenamingAModelRepointsEnablementAndRoutes(t *testing.T) {
	client := tests.New(t)

	provider := client.PostJSON("/api/providers", map[string]any{
		"name": "Rename Provider", "baseUrl": "https://example.com/v1",
	}).AssertCreated().JSON[providerBody]()

	client.PostJSON("/api/models", map[string]any{
		"id": "before", "name": "Before", "providerId": provider.ID,
		"workspaceIds": []string{"default"},
	}).AssertCreated()

	route := client.PostJSON("/api/routes", map[string]any{
		"name": "rename-route", "workspaceId": "default", "targets": []string{"before"},
	}).AssertCreated().JSON[routeBody]()

	client.PatchJSON("/api/models/before", map[string]any{"id": "after"}).
		AssertOK()

	moved := client.Get("/api/routes/" + route.ID).AssertOK().JSON[routeBody]()
	if len(moved.Targets) != 1 || moved.Targets[0] != "after" {
		t.Fatalf("route target not repointed: %#v", moved.Targets)
	}

	workspace := client.Get("/api/workspaces/default").AssertOK().JSON[workspaceBody]()
	if !contains(workspace.EnabledModels, "after") || contains(workspace.EnabledModels, "before") {
		t.Fatalf("workspace not repointed: %#v", workspace.EnabledModels)
	}
}

func TestWorkspaceKeysAreHashedAndPinTheirWorkspace(t *testing.T) {
	client := tests.New(t)

	workspace := client.PostJSON("/api/workspaces", map[string]any{"name": "Key Team"}).
		AssertCreated().JSON[workspaceBody]()

	key := client.PostJSON("/api/keys", map[string]any{
		"name": "Test Key", "workspaceId": workspace.ID,
	}).AssertCreated().JSON[keyBody]()

	if !strings.HasPrefix(key.Secret, "apk_") {
		t.Fatalf("secret: %q", key.Secret)
	}
	if strings.Contains(key.KeyMasked, key.Secret) {
		t.Fatalf("mask leaks secret: %#v", key)
	}

	listed := client.Get("/api/keys?workspaceId=" + workspace.ID).
		AssertOK().JSON[[]map[string]any]()
	if len(listed) != 1 {
		t.Fatalf("keys: %#v", listed)
	}
	if _, leaked := listed[0]["secret"]; leaked {
		t.Fatalf("list leaks secret: %#v", listed[0])
	}

	client.WithHeader("x-apets-key", key.Secret).
		PostJSON("/v1/chat/completions", map[string]string{"model": "unknown"}).
		AssertNotFound()

	client.Delete("/api/keys/" + key.ID).AssertNoContent()
	client.Get("/api/keys/" + key.ID).AssertNotFound()

	client.WithHeader("x-apets-key", key.Secret).
		PostJSON("/v1/chat/completions", map[string]string{"model": "unknown"}).
		AssertUnauthorized()
}

func TestModelIdsMayContainSlashes(t *testing.T) {
	client := tests.New(t)

	provider := client.PostJSON("/api/providers", map[string]any{
		"name": "Slash Provider", "baseUrl": "https://example.com/v1",
	}).AssertCreated().JSON[providerBody]()

	client.PostJSON("/api/models", map[string]any{
		"id": "meta-llama/Llama-3-70b", "name": "Llama", "providerId": provider.ID,
		"workspaceIds": []string{"default"},
	}).AssertCreated()

	client.Get("/api/models/meta-llama/Llama-3-70b").AssertOK()
	client.PatchJSON("/api/models/meta-llama/Llama-3-70b", map[string]any{"name": "Llama 3"}).
		AssertOK()
	client.Get("/v1/models/meta-llama/Llama-3-70b").AssertOK()
	client.Delete("/api/models/meta-llama/Llama-3-70b").AssertNoContent()
}

func TestDeletingAModelPrunesItsRouteAndProviderCascades(t *testing.T) {
	client := tests.New(t)

	provider := client.PostJSON("/api/providers", map[string]any{
		"name": "Cascade Provider", "baseUrl": "https://example.com/v1",
	}).AssertCreated().JSON[providerBody]()

	client.PostJSON("/api/models", map[string]any{
		"id": "cascade-model", "name": "Cascade", "providerId": provider.ID,
	}).AssertCreated()

	route := client.PostJSON("/api/routes", map[string]any{
		"name": "cascade-route", "workspaceId": "default", "targets": []string{"cascade-model"},
	}).AssertCreated().JSON[routeBody]()

	client.Delete("/api/models/cascade-model").AssertNoContent()
	client.Get("/api/routes/" + route.ID).AssertNotFound()

	client.Delete("/api/providers/" + provider.ID).AssertNoContent()
	client.Get("/api/providers/" + provider.ID).AssertNotFound()
}

func TestUsageAndRequestReadsHaveTheDashboardShapes(t *testing.T) {
	client := tests.New(t)

	report := client.Get("/api/usage?days=7").AssertOK().JSON[serializers.UsageReport]()
	if report.Days != 7 {
		t.Fatalf("days: %d", report.Days)
	}
	if len(report.Series.Requests) != 7 || len(report.Series.FirstToken) != 7 || len(report.Series.TokensPerSec) != 7 {
		t.Fatalf("series lengths: %#v", report.Series)
	}
	if len(report.Calendar) != 7 {
		t.Fatalf("calendar: %d", len(report.Calendar))
	}

	requests := client.Get("/api/requests?limit=3").AssertOK().JSON[[]serializers.RequestLog]()
	if len(requests) > 3 {
		t.Fatalf("requests: %d", len(requests))
	}
}

func TestValidationAndQueryErrorsUseTheExpectedContract(t *testing.T) {
	client := tests.New(t)

	client.PostJSON("/api/providers", map[string]any{
		"name": "", "baseUrl": "https://x",
	}).AssertUnprocessable()

	client.PostJSON("/api/providers", map[string]any{
		"name": "x", "baseUrl": "ftp://x",
	}).AssertUnprocessable()

	client.PostJSON("/api/models", map[string]any{
		"id": "bad-caps", "name": "x", "providerId": "missing", "capabilities": []string{"telepathy"},
	}).AssertUnprocessable()

	client.Get("/api/usage?days=abc").AssertBadRequest()

	client.Delete("/api/workspaces/default").AssertConflict()
}

// TestProxyAcceptsRequestsBeyondTheFrameworkFormLimits guards the gateway
// against the framework's web-form defaults: 1000 JSON members (a 99-tool
// catalogue is already ~2800) and a 2 MiB body (a 1M-token prompt is ~4 MiB).
// An unknown model proves the body was read and routed (404) instead of being
// rejected by a limit (413).
func TestProxyAcceptsRequestsBeyondTheFrameworkFormLimits(t *testing.T) {
	client := tests.New(t)

	tools := make([]map[string]any, 99)
	for i := range tools {
		properties := make(map[string]any, 8)
		for j := range 8 {
			properties[fmt.Sprintf("p%d", j)] = map[string]any{"type": "string"}
		}
		tools[i] = map[string]any{
			"type": "function",
			"function": map[string]any{
				"name":       fmt.Sprintf("tool_%d", i),
				"parameters": map[string]any{"type": "object", "properties": properties},
			},
		}
	}

	client.PostJSON("/v1/chat/completions", map[string]any{
		"model":    "missing",
		"messages": []map[string]any{{"role": "user", "content": "hi"}},
		"tools":    tools,
	}).AssertNotFound()

	client.PostJSON("/v1/chat/completions", map[string]any{
		"model":    "missing",
		"messages": []map[string]any{{"role": "user", "content": strings.Repeat("x", 3<<20)}},
	}).AssertNotFound()
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}

	return false
}
