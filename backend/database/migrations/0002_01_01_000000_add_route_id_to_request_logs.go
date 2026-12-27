package migrations

import (
	"context"

	"go.laravel.com/schema"
)

func addRouteIDToRequestLogs(ctx context.Context) error {
	return schema.Alter(ctx, "request_logs", func(table *schema.Blueprint) {
		table.String("route_id").Length(32).Nullable()

		table.Index("route_id", "created_at")
	})
}
