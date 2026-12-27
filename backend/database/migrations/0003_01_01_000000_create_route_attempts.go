package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func createRouteAttempts(ctx context.Context) error {
	return schema.Create(ctx, "route_attempts", func(table *schema.Blueprint) {
		table.String("id").Length(32).Primary()
		table.String("route_id").Length(32)
		table.String("workspace_id").Length(64)
		table.String("model").Length(128)
		table.String("provider_id").Length(64)
		table.Integer("status")
		table.String("error").Length(1000)
		table.Integer("latency_ms")
		table.Timestamp("created_at")

		table.Index("route_id", "created_at")
		table.Index("workspace_id", "created_at")
	})
}
