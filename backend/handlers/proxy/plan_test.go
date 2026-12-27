package proxy

import (
	"testing"

	"go.laravel.com/db"

	"app/models"
	"app/routestate"
)

func resetRoutingState() {
	routestate.Reset()
}

func routedModel(id string, context int64) models.Model {
	key := "sk-test"

	return models.Model{
		ID:       id,
		Context:  context,
		Provider: &models.Provider{ID: "provider-" + id, APIKey: &key},
	}
}

func routedRoute(id string, targets ...string) models.SmartRoute {
	return models.SmartRoute{
		ID:      id,
		Name:    id,
		Targets: db.NewJSON(targets),
	}
}

func cappedRoute(id string, limits map[string]int64, targets ...string) models.SmartRoute {
	route := routedRoute(id, targets...)
	route.Rules = db.NewJSON(models.RouteRules{TargetContext: limits})

	return route
}

func attemptModels(attempts []attempt) []string {
	out := make([]string, 0, len(attempts))
	for _, item := range attempts {
		out = append(out, item.modelID)
	}

	return out
}

func TestPlanSkipsTargetsTooSmallForTheRequest(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{
		"small": routedModel("small", 8192),
		"large": routedModel("large", 32768),
	}
	route := routedRoute("fit-route", "small", "large")

	attempts, _, allTooSmall := plan(route, catalog, 12000)
	if allTooSmall {
		t.Fatal("chain reported exhausted while large target fits")
	}
	if got := attemptModels(attempts); len(got) != 1 || got[0] != "large" {
		t.Fatalf("12000 tokens planned %v, want [large]", got)
	}

	attempts, _, _ = plan(route, catalog, 2000)
	if got := attemptModels(attempts); len(got) != 2 || got[0] != "small" {
		t.Fatalf("2000 tokens planned %v, want [small large]", got)
	}
}

func TestPlanKeepsTargetsWithUnknownContext(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{"unknown": routedModel("unknown", 0)}

	attempts, _, allTooSmall := plan(routedRoute("unknown-route", "unknown"), catalog, 1_000_000)
	if allTooSmall {
		t.Fatal("target with unknown context treated as too small")
	}
	if got := attemptModels(attempts); len(got) != 1 || got[0] != "unknown" {
		t.Fatalf("planned %v, want [unknown]", got)
	}
}

func TestPlanReportsExhaustionWithLargestContext(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{
		"a": routedModel("a", 4096),
		"b": routedModel("b", 8192),
	}

	attempts, largest, allTooSmall := plan(routedRoute("tiny-route", "a", "b"), catalog, 200000)
	if len(attempts) != 0 || !allTooSmall {
		t.Fatalf("attempts = %v, allTooSmall = %v, want none and true", attemptModels(attempts), allTooSmall)
	}
	if largest != 8192 {
		t.Fatalf("largest context = %d, want 8192", largest)
	}
}

func TestPlanFiltersForFitAndCooldownTogether(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{
		"small":   routedModel("small", 4096),
		"cooling": routedModel("cooling", 32768),
		"healthy": routedModel("healthy", 32768),
	}
	route := routedRoute("mixed-route", "small", "cooling", "healthy")
	routestate.CoolDown(route.ID, "cooling", 60)

	attempts, _, _ := plan(route, catalog, 12000)
	if got := attemptModels(attempts); len(got) != 1 || got[0] != "healthy" {
		t.Fatalf("planned %v, want [healthy]", got)
	}
}

func TestPlanAppliesRouteTargetCap(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{
		"big":   routedModel("big", 128000),
		"other": routedModel("other", 128000),
	}
	route := cappedRoute("cap-route", map[string]int64{"big": 8192}, "big", "other")

	attempts, _, allTooSmall := plan(route, catalog, 12000)
	if allTooSmall {
		t.Fatal("chain reported exhausted while the uncapped target fits")
	}
	if got := attemptModels(attempts); len(got) != 1 || got[0] != "other" {
		t.Fatalf("planned %v, want [other]", got)
	}
}

func TestPlanResolvesPerTargetCooldown(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{
		"short":    routedModel("short", 128000),
		"disabled": routedModel("disabled", 128000),
		"default":  routedModel("default", 128000),
	}
	route := routedRoute("cooldown-plan-route", "short", "disabled", "default")
	route.CooldownSeconds = 60
	route.Rules = db.NewJSON(models.RouteRules{TargetCooldown: map[string]int64{
		"short":    15,
		"disabled": 0,
	}})

	attempts, _, _ := plan(route, catalog, 1000)
	got := map[string]int64{}
	for _, item := range attempts {
		got[item.modelID] = item.cooldownSeconds
	}
	if got["short"] != 15 {
		t.Fatalf("short target cooldown = %d, want 15", got["short"])
	}
	disabled, ok := got["disabled"]
	if !ok || disabled != 0 {
		t.Fatalf("disabled target cooldown = %d (present=%v), want 0", disabled, ok)
	}
	if got["default"] != 60 {
		t.Fatalf("default target cooldown = %d, want 60", got["default"])
	}
}

func TestPlanCapCannotRaiseCatalogWindow(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{"small": routedModel("small", 8192)}
	route := cappedRoute("raise-route", map[string]int64{"small": 128000}, "small")

	attempts, largest, allTooSmall := plan(route, catalog, 12000)
	if !allTooSmall || len(attempts) != 0 {
		t.Fatalf("attempts = %v, allTooSmall = %v, want none and true", attemptModels(attempts), allTooSmall)
	}
	if largest != 8192 {
		t.Fatalf("largest context = %d, want 8192", largest)
	}
}

func TestPlanCapAppliesToUnknownCatalogWindow(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{"unknown": routedModel("unknown", 0)}
	route := cappedRoute("unknown-cap-route", map[string]int64{"unknown": 8192}, "unknown")

	attempts, largest, allTooSmall := plan(route, catalog, 12000)
	if !allTooSmall || len(attempts) != 0 {
		t.Fatalf("attempts = %v, allTooSmall = %v, want none and true", attemptModels(attempts), allTooSmall)
	}
	if largest != 8192 {
		t.Fatalf("largest context = %d, want 8192", largest)
	}
}

func TestPlanMinContextUsesEffectiveWindow(t *testing.T) {
	resetRoutingState()

	catalog := map[string]models.Model{"big": routedModel("big", 128000)}
	route := cappedRoute("min-route", map[string]int64{"big": 8192}, "big")
	route.Rules.V.MinContext = 16000

	attempts, _, allTooSmall := plan(route, catalog, 1000)
	if allTooSmall || len(attempts) != 0 {
		t.Fatalf("attempts = %v, allTooSmall = %v, want none and false", attemptModels(attempts), allTooSmall)
	}
}
