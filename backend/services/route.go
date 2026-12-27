package services

import (
	"context"
	"fmt"
	"maps"
	"sort"
	"strings"

	"go.laravel.com/db"
	"go.laravel.com/model"

	apperr "app/errors"
	"app/models"
)

func GetRoute(ctx context.Context, id string) (models.SmartRoute, error) {
	route, err := model.Find[models.SmartRoute](ctx, id)
	if err != nil {
		if isNotFound(err) {
			return models.SmartRoute{}, unknown("route", id)
		}

		return models.SmartRoute{}, err
	}

	return route, nil
}

func ListRoutes(ctx context.Context, workspaceID string) ([]models.SmartRoute, error) {
	query := model.Query[models.SmartRoute]().
		OrderBy("workspace_id").
		OrderBy("name")
	if workspaceID != "" {
		query = query.WhereEq("workspace_id", workspaceID)
	}

	return query.Get(ctx)
}

func CreateRoute(ctx context.Context, in RouteCreate) (models.SmartRoute, error) {
	exists, err := model.Query[models.Workspace]().WhereEq("id", in.WorkspaceID).Exists(ctx)
	if err != nil {
		return models.SmartRoute{}, err
	}
	if !exists {
		return models.SmartRoute{}, apperr.New(422, fmt.Sprintf("unknown workspace %q", in.WorkspaceID))
	}

	targets, err := requireModels(ctx, in.Targets)
	if err != nil {
		return models.SmartRoute{}, err
	}
	if err := routeNameFree(ctx, in.WorkspaceID, in.Name, ""); err != nil {
		return models.SmartRoute{}, err
	}

	rules, err := normaliseRules(in.RuleSet)
	if err != nil {
		return models.SmartRoute{}, err
	}
	rules = pruneTargetCooldown(rules, targets)

	route := models.SmartRoute{
		ID:              NewID(),
		Name:            in.Name,
		WorkspaceID:     in.WorkspaceID,
		Enabled:         true,
		Strategy:        "failover",
		Targets:         db.NewJSON(targets),
		Rules:           db.NewJSON(rules),
		CooldownSeconds: 60,
	}
	if in.Strategy != nil {
		route.Strategy = *in.Strategy
	}
	if in.CooldownSeconds != nil {
		route.CooldownSeconds = *in.CooldownSeconds
	}
	if in.Enabled != nil {
		route.Enabled = *in.Enabled
	}

	if err := model.Create(ctx, &route); err != nil {
		return models.SmartRoute{}, err
	}

	return route, nil
}

func UpdateRoute(ctx context.Context, id string, in RouteUpdate) (models.SmartRoute, error) {
	route, err := GetRoute(ctx, id)
	if err != nil {
		return models.SmartRoute{}, err
	}

	values := db.Values{}
	if name, ok := in.Name.Get(); ok && name != nil && *name != route.Name {
		if err := routeNameFree(ctx, route.WorkspaceID, *name, route.ID); err != nil {
			return models.SmartRoute{}, err
		}
		values["name"] = *name
	}
	resultingTargets := route.Targets.V
	if targets, ok := in.Targets.Get(); ok && targets != nil {
		validated, err := requireModels(ctx, *targets)
		if err != nil {
			return models.SmartRoute{}, err
		}
		values["targets"] = db.NewJSON(validated)
		resultingTargets = validated
	}
	if strategy, ok := in.Strategy.Get(); ok && strategy != nil {
		values["strategy"] = *strategy
	}
	if rules, ok := in.RuleSet.Get(); ok && rules != nil {
		validated, err := normaliseRules(rules)
		if err != nil {
			return models.SmartRoute{}, err
		}
		values["rules"] = db.NewJSON(pruneTargetCooldown(validated, resultingTargets))
	} else if _, targetsChanged := in.Targets.Get(); targetsChanged {
		pruned := pruneTargetCooldown(route.Rules.V, resultingTargets)
		if !maps.Equal(pruned.TargetCooldown, route.Rules.V.TargetCooldown) {
			values["rules"] = db.NewJSON(pruned)
		}
	}
	if cooldown, ok := in.CooldownSeconds.Get(); ok && cooldown != nil {
		values["cooldown_seconds"] = *cooldown
	}
	if enabled, ok := in.Enabled.Get(); ok && enabled != nil {
		values["enabled"] = *enabled
	}

	if err := model.Update(ctx, &route, values); err != nil {
		return models.SmartRoute{}, err
	}

	return route, nil
}

func DeleteRoute(ctx context.Context, id string) error {
	route, err := GetRoute(ctx, id)
	if err != nil {
		return err
	}

	return model.Delete(ctx, &route)
}

func routeNameFree(ctx context.Context, workspaceID, name, excludeID string) error {
	query := model.Query[models.SmartRoute]().
		WhereEq("workspace_id", workspaceID).
		WhereEq("name", name)
	if excludeID != "" {
		query = query.WhereNe("id", excludeID)
	}

	exists, err := query.Exists(ctx)
	if err != nil {
		return err
	}
	if exists {
		return apperr.New(409, fmt.Sprintf("route %q already exists in that workspace", name))
	}

	return nil
}

// requireModels validates a target chain: known models, no duplicates, order
// kept.
func requireModels(ctx context.Context, ids []string) ([]string, error) {
	ordered := dedupe(ids)
	if len(ordered) == 0 {
		return ordered, nil
	}

	found, err := db.Table("models").WhereIn("id", ordered).Pluck[string](ctx, "id")
	if err != nil {
		return nil, err
	}

	present := make(map[string]struct{}, len(found))
	for _, id := range found {
		present[id] = struct{}{}
	}

	missing := make([]string, 0)
	for _, id := range ordered {
		if _, ok := present[id]; !ok {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)

		return nil, apperr.New(422, "unknown model(s): "+strings.Join(missing, ", "))
	}

	return ordered, nil
}

func normaliseRules(in *RouteRulesInput) (models.RouteRules, error) {
	rules := models.RouteRules{
		RequireCapabilities: []string{},
		TargetContext:       map[string]int64{},
		TargetCooldown:      map[string]int64{},
	}
	if in == nil {
		return rules, nil
	}
	if in.MinContext < 0 {
		return models.RouteRules{}, apperr.New(422, "minContext must be >= 0")
	}

	caps, err := normaliseCapabilities(in.RequireCapabilities)
	if err != nil {
		return models.RouteRules{}, err
	}
	rules.RequireCapabilities = caps
	rules.MinContext = in.MinContext

	for id, limit := range in.TargetContext {
		if limit < 0 {
			return models.RouteRules{}, apperr.New(422,
				fmt.Sprintf("targetContext for %q must be >= 0", id))
		}
		if limit > 0 {
			rules.TargetContext[id] = limit
		}
	}

	for id, seconds := range in.TargetCooldown {
		if seconds < 0 {
			return models.RouteRules{}, apperr.New(422,
				fmt.Sprintf("targetCooldown for %q must be >= 0", id))
		}
		if seconds > 86400 {
			return models.RouteRules{}, apperr.New(422,
				fmt.Sprintf("targetCooldown for %q must be <= 86400", id))
		}
		rules.TargetCooldown[id] = seconds
	}

	return rules, nil
}

// pruneTargetCooldown drops overrides for models that are not in the route's
// resulting target chain.
func pruneTargetCooldown(rules models.RouteRules, targets []string) models.RouteRules {
	if len(rules.TargetCooldown) == 0 {
		rules.TargetCooldown = map[string]int64{}
		return rules
	}
	allowed := make(map[string]struct{}, len(targets))
	for _, id := range targets {
		allowed[id] = struct{}{}
	}
	kept := make(map[string]int64, len(rules.TargetCooldown))
	for id, seconds := range rules.TargetCooldown {
		if _, ok := allowed[id]; ok {
			kept[id] = seconds
		}
	}
	rules.TargetCooldown = kept

	return rules
}
