package services

import (
	"context"
	"time"

	"go.laravel.com/db"

	"app/routestate"
	"app/serializers"
)

type routeLiveCount struct {
	RouteID string `db:"route_id"`
	ModelID string `db:"model"`
	Served  int64  `db:"served"`
}

type routeAttemptCount struct {
	RouteID string `db:"route_id"`
	ModelID string `db:"model"`
	Errors  int64  `db:"errors"`
}

// LiveRoutes builds the dashboard's live snapshot for the smart routes in one
// workspace: active in-process cooldowns, the configured round-robin next
// start, last-24h per-target served counts, and failed-attempt error counts.
func LiveRoutes(ctx context.Context, workspaceID string) ([]serializers.RouteLive, error) {
	routes, err := ListRoutes(ctx, workspaceID)
	if err != nil {
		return nil, err
	}

	updatedAt := time.Now().UTC()
	out := make([]serializers.RouteLive, 0, len(routes))
	if len(routes) == 0 {
		return out, nil
	}

	routeIDs := make([]string, 0, len(routes))
	for _, route := range routes {
		routeIDs = append(routeIDs, route.ID)
	}

	cutoff := updatedAt.Add(-24 * time.Hour)
	rows, err := db.Table("request_logs").
		Select("route_id", "model").
		SelectRaw("sum(case when status < 400 then 1 else 0 end) as served").
		WhereNotNull("route_id").
		WhereIn("route_id", routeIDs).
		WhereGe("created_at", cutoff).
		GroupBy("route_id", "model").
		Get[routeLiveCount](ctx)
	if err != nil {
		return nil, err
	}

	counts := make(map[string]map[string]serializers.RouteTargetLive, len(routes))
	for _, row := range rows {
		if counts[row.RouteID] == nil {
			counts[row.RouteID] = map[string]serializers.RouteTargetLive{}
		}
		counts[row.RouteID][row.ModelID] = serializers.RouteTargetLive{
			Served: row.Served,
		}
	}

	attemptRows, err := db.Table("route_attempts").
		Select("route_id", "model").
		SelectRaw("count(*) as errors").
		WhereIn("route_id", routeIDs).
		WhereGe("created_at", cutoff).
		GroupBy("route_id", "model").
		Get[routeAttemptCount](ctx)
	if err != nil {
		return nil, err
	}
	for _, row := range attemptRows {
		if counts[row.RouteID] == nil {
			counts[row.RouteID] = map[string]serializers.RouteTargetLive{}
		}
		live := counts[row.RouteID][row.ModelID]
		live.Errors = row.Errors
		counts[row.RouteID][row.ModelID] = live
	}

	state := routestate.Snapshot()
	for _, route := range routes {
		targets := route.Targets.V
		targetLive := make(map[string]serializers.RouteTargetLive, len(targets))
		for _, modelID := range targets {
			targetLive[modelID] = counts[route.ID][modelID]
		}

		cooldowns := map[string]string{}
		for _, modelID := range targets {
			if until, ok := state.Cooldowns[route.ID][modelID]; ok {
				cooldowns[modelID] = until.UTC().Format(time.RFC3339)
			}
		}

		var roundRobinNext *string
		if route.Strategy == "round_robin" && len(targets) > 0 {
			next := targets[state.RoundRobin[route.ID]%len(targets)]
			roundRobinNext = &next
		}

		out = append(out, serializers.RouteLive{
			RouteID:        route.ID,
			Cooldowns:      cooldowns,
			RoundRobinNext: roundRobinNext,
			Targets:        targetLive,
			UpdatedAt:      updatedAt.Format(time.RFC3339),
		})
	}

	return out, nil
}
