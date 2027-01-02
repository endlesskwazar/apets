package feature_test

import (
	"fmt"
	"testing"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/laraveltest"

	"app/serializers"
	"app/tests"
)

// RequestListResponse matches the paged envelope returned by the API.
type RequestListResponse struct {
	Items    []serializers.RequestLog `json:"items"`
	Total    int                      `json:"total"`
	Page     int                      `json:"page"`
	PageSize int                      `json:"pageSize"`
}

var seedSeq int

func seedRequest(t *testing.T, client *laraveltest.Client, values db.Values) {
	t.Helper()
	seedSeq++
	values["id"] = fmt.Sprintf("seed-req-%d", seedSeq)
	if _, ok := values["created_at"]; !ok {
		values["created_at"] = time.Now().UTC().Add(-time.Duration(seedSeq) * time.Millisecond)
	}
	if _, ok := values["workspace_id"]; !ok {
		values["workspace_id"] = "default"
	}
	if _, ok := values["route_id"]; !ok {
		values["route_id"] = nil
	}
	if _, ok := values["cached_tokens"]; !ok {
		values["cached_tokens"] = 0
	}
	if _, ok := values["cost"]; !ok {
		values["cost"] = 0.001
	}
	if _, ok := values["first_token_ms"]; !ok {
		lat := int64(0)
		if l, ok := values["latency_ms"].(int64); ok {
			lat = l / 2
		}
		values["first_token_ms"] = lat
	}
	if err := db.Table("request_logs").Insert(client.Context(), values); err != nil {
		t.Fatal(err)
	}
}

func TestRequestsPagination(t *testing.T) {
	client := tests.New(t)

	// Seed 5 request logs with increasing latency so pages differ.
	for i := 0; i < 5; i++ {
		seedRequest(t, client, db.Values{
			"model":          fmt.Sprintf("model-%d", i),
			"provider_id":    "provider-a",
			"status":         200,
			"latency_ms":     int64(100 + i*100),
			"first_token_ms": int64(50 + i*50),
			"tokens":         int64(10 * (i + 1)),
			"tokens_per_sec": 50.0,
		})
	}

	// First page of 2
	res := client.Get("/api/requests?page=1&pageSize=2").AssertOK().JSON[RequestListResponse]()
	if res.Total != 5 {
		t.Fatalf("total: want 5, got %d", res.Total)
	}
	if len(res.Items) != 2 {
		t.Fatalf("page 1: want 2 items, got %d", len(res.Items))
	}
	if res.Page != 1 || res.PageSize != 2 {
		t.Fatalf("page: want 1/2, got %d/%d", res.Page, res.PageSize)
	}

	// Third page holds the single remaining item.
	res = client.Get("/api/requests?page=3&pageSize=2").AssertOK().JSON[RequestListResponse]()
	if res.Total != 5 || len(res.Items) != 1 {
		t.Fatalf("page 3: want 1 of 5, got %d of %d", len(res.Items), res.Total)
	}

	// A page beyond the last is empty, not an error.
	res = client.Get("/api/requests?page=4&pageSize=2").AssertOK().JSON[RequestListResponse]()
	if res.Total != 5 || len(res.Items) != 0 {
		t.Fatalf("page 4: want 0 of 5, got %d of %d", len(res.Items), res.Total)
	}
}

func TestRequestsFiltering(t *testing.T) {
	client := tests.New(t)

	seedRequest(t, client, db.Values{"model": "model-x", "provider_id": "provider-a", "status": 200, "latency_ms": 100, "tokens": 10, "tokens_per_sec": 50})
	seedRequest(t, client, db.Values{"model": "model-x", "provider_id": "provider-b", "status": 200, "latency_ms": 200, "tokens": 20, "tokens_per_sec": 50})
	seedRequest(t, client, db.Values{"model": "model-y", "provider_id": "provider-a", "status": 200, "latency_ms": 300, "tokens": 30, "tokens_per_sec": 50})
	seedRequest(t, client, db.Values{"model": "model-y", "provider_id": "provider-b", "status": 400, "latency_ms": 400, "tokens": 40, "tokens_per_sec": 50})

	// Filter by model.
	res := client.Get("/api/requests?page=1&pageSize=50&model=model-x").AssertOK().JSON[RequestListResponse]()
	if res.Total != 2 {
		t.Fatalf("model filter: want 2 total, got %d", res.Total)
	}
	for _, item := range res.Items {
		if item.Model != "model-x" {
			t.Errorf("model filter: got model %q, want model-x", item.Model)
		}
	}

	// Filter by provider.
	res = client.Get("/api/requests?page=1&pageSize=50&providerId=provider-a").AssertOK().JSON[RequestListResponse]()
	if res.Total != 2 {
		t.Fatalf("provider filter: want 2 total, got %d", res.Total)
	}

	// Filter by status=success: only 200s.
	res = client.Get("/api/requests?page=1&pageSize=50&status=success").AssertOK().JSON[RequestListResponse]()
	if res.Total != 3 {
		t.Fatalf("success filter: want 3 total, got %d", res.Total)
	}
	for _, item := range res.Items {
		if item.Status >= 400 {
			t.Errorf("success filter: got error status %d", item.Status)
		}
	}

	// Filter by status=error: only 400s.
	res = client.Get("/api/requests?page=1&pageSize=50&status=error").AssertOK().JSON[RequestListResponse]()
	if res.Total != 1 || res.Items[0].Status < 400 {
		t.Fatalf("error filter: total %d, first status %d", res.Total, res.Items[0].Status)
	}

	// Filter by time range covering everything.
	start := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)
	end := time.Now().UTC().Add(time.Hour).Format(time.RFC3339)
	res = client.Get("/api/requests?page=1&pageSize=50&start="+start+"&end="+end).
		AssertOK().JSON[RequestListResponse]()
	if res.Total != 4 {
		t.Fatalf("time range: want 4 total, got %d", res.Total)
	}

	// Filter by time range in the past: nothing.
	past := time.Now().UTC().Add(-48 * time.Hour).Format(time.RFC3339)
	res = client.Get("/api/requests?page=1&pageSize=50&start="+past+"&end="+past).
		AssertOK().JSON[RequestListResponse]()
	if res.Total != 0 || len(res.Items) != 0 {
		t.Fatalf("past range: want 0, got %d (%d items)", res.Total, len(res.Items))
	}
}

func TestRequestsSorting(t *testing.T) {
	client := tests.New(t)

	seedRequest(t, client, db.Values{"model": "model-a", "provider_id": "p", "status": 200, "latency_ms": 50, "tokens": 10, "tokens_per_sec": 50})
	seedRequest(t, client, db.Values{"model": "model-b", "provider_id": "p", "status": 200, "latency_ms": 200, "tokens": 30, "tokens_per_sec": 50})
	seedRequest(t, client, db.Values{"model": "model-c", "provider_id": "p", "status": 200, "latency_ms": 100, "tokens": 20, "tokens_per_sec": 50})

	// Sort by latency ascending.
	res := client.Get("/api/requests?page=1&pageSize=50&sort=latency_ms&order=asc").AssertOK().JSON[RequestListResponse]()
	if res.Items[0].LatencyMs != 50 || res.Items[2].LatencyMs != 200 {
		t.Errorf("latency asc: got %d, %d, %d", res.Items[0].LatencyMs, res.Items[1].LatencyMs, res.Items[2].LatencyMs)
	}

	// Sort by latency descending.
	res = client.Get("/api/requests?page=1&pageSize=50&sort=latency_ms&order=desc").AssertOK().JSON[RequestListResponse]()
	if res.Items[0].LatencyMs != 200 || res.Items[2].LatencyMs != 50 {
		t.Errorf("latency desc: got %d, %d, %d", res.Items[0].LatencyMs, res.Items[1].LatencyMs, res.Items[2].LatencyMs)
	}

	// Newest first is the default.
	res = client.Get("/api/requests?page=1&pageSize=50").AssertOK().JSON[RequestListResponse]()
	if res.Items[0].Model != "model-a" || res.Items[2].Model != "model-c" {
		t.Errorf("default order: got %s, %s, %s", res.Items[0].Model, res.Items[1].Model, res.Items[2].Model)
	}

	// Oldest first.
	res = client.Get("/api/requests?page=1&pageSize=50&order=asc").AssertOK().JSON[RequestListResponse]()
	if res.Items[0].Model != "model-c" || res.Items[2].Model != "model-a" {
		t.Errorf("asc order: got %s, %s, %s", res.Items[0].Model, res.Items[1].Model, res.Items[2].Model)
	}
}

func TestRequestsLegacyContract(t *testing.T) {
	client := tests.New(t)

	for i := 0; i < 5; i++ {
		seedRequest(t, client, db.Values{
			"model":          "legacy-model",
			"provider_id":    "p",
			"status":         200,
			"latency_ms":     100,
			"tokens":         int64(10 * (i + 1)),
			"tokens_per_sec": 50,
		})
	}

	// A call without ?page= returns the flat array limited by ?limit=.
	logs := client.Get("/api/requests?limit=3").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) != 3 {
		t.Fatalf("legacy limit=3: want 3 items, got %d", len(logs))
	}

	// The default limit returns all 5.
	logs = client.Get("/api/requests").AssertOK().JSON[[]serializers.RequestLog]()
	if len(logs) != 5 {
		t.Fatalf("legacy default: want 5 items, got %d", len(logs))
	}

	// An over-large limit is still rejected, as before.
	if got := client.Get("/api/requests?limit=501").Status; got != 400 {
		t.Errorf("legacy limit=501: want 400, got %d", got)
	}
}

func TestRequestsInvalidParameters(t *testing.T) {
	client := tests.New(t)

	for name, query := range map[string]string{
		"page=0":            "/api/requests?page=0",
		"pageSize=0":        "/api/requests?page=1&pageSize=0",
		"pageSize=1000":     "/api/requests?page=1&pageSize=1000",
		"status=invalid":    "/api/requests?page=1&status=invalid",
		"start=not-a-time":  "/api/requests?page=1&start=not-a-timestamp",
		"end=not-a-time":    "/api/requests?page=1&end=not-a-timestamp",
		"page=not-a-number": "/api/requests?page=abc",
	} {
		if got := client.Get(query).Status; got != 400 {
			t.Errorf("%s: want 400, got %d", name, got)
		}
	}

	// An unknown sort column is clamped to the default, not rejected.
	if got := client.Get("/api/requests?page=1&sort=invalid_column").Status; got != 200 {
		t.Errorf("sort=invalid_column: want 200 (clamped), got %d", got)
	}
}