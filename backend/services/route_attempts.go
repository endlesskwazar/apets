package services

import (
	"context"

	"go.laravel.com/model"

	"app/models"
)

// ListRouteAttempts returns recent failed smart-route attempts newest first.
func ListRouteAttempts(ctx context.Context, workspaceID, routeID string, limit int) ([]models.RouteAttempt, error) {
	query := model.Query[models.RouteAttempt]().
		OrderByDesc("created_at").
		Limit(limit)
	if workspaceID != "" {
		query = query.WhereEq("workspace_id", workspaceID)
	}
	if routeID != "" {
		query = query.WhereEq("route_id", routeID)
	}

	return query.Get(ctx)
}
