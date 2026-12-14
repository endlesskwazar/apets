package migrations

import (
	"context"
	"time"

	"go.laravel.com/db"
	"go.laravel.com/schema"
)

func createGatewayTables(ctx context.Context) error {
	// Adopting a database created by an earlier version of this application:
	// its schema is this baseline, so leave the tables and rows alone.
	exists, err := schema.HasTable(ctx, "providers")
	if err != nil {
		return err
	}
	if exists {
		return nil
	}

	if err := createProviders(ctx); err != nil {
		return err
	}
	if err := createModels(ctx); err != nil {
		return err
	}
	if err := createWorkspaces(ctx); err != nil {
		return err
	}
	if err := createWorkspaceProviders(ctx); err != nil {
		return err
	}
	if err := createWorkspaceModels(ctx); err != nil {
		return err
	}
	if err := createRoutes(ctx); err != nil {
		return err
	}
	if err := createAPIKeys(ctx); err != nil {
		return err
	}
	if err := createRequestLogs(ctx); err != nil {
		return err
	}
	if err := createUsageDaily(ctx); err != nil {
		return err
	}
	return createDefaultWorkspace(ctx)
}

// createDefaultWorkspace seeds the workspace the proxy serves at the root.
// It is part of the baseline so every environment (and every test database)
// has it without a separate bootstrap step.
func createDefaultWorkspace(ctx context.Context) error {
	return db.Table("workspaces").Insert(ctx, db.Values{
		"id":           "default",
		"name":         "Default",
		"slug":         "",
		"is_default":   true,
		"enabled":      true,
		"budget":       0.0,
		"spend_month":  0.0,
		"requests_24h": 0,
		"created_at":   time.Now().UTC(),
	})
}

func createProviders(ctx context.Context) error {
	return schema.Create(ctx, "providers", func(table *schema.Blueprint) {
		table.String("id").Length(64).Primary()
		table.String("name").Length(128)
		table.String("base_url").Length(512)
		table.String("api_key").Length(1024).Nullable()
		table.String("key_masked").Length(64)
		table.String("color").Length(16)
		table.String("health").Length(16)
		table.Integer("latency_ms")
		table.Integer("requests_24h")
		table.String("auth_header").Length(64)
		table.String("auth_prefix").Length(32)
		table.JSON("extra_headers")
		table.Timestamp("created_at")
	})
}

func createModels(ctx context.Context) error {
	return schema.Create(ctx, "models", func(table *schema.Blueprint) {
		table.String("id").Length(128).Primary()
		table.String("name").Length(128)
		table.String("provider_id").Length(64)
		table.Integer("context")
		table.Float("input_price")
		table.Float("output_price")
		table.Float("cached_price")
		table.Integer("requests_24h")
		table.Integer("routed_requests_24h")
		table.JSON("capabilities")
		table.Timestamp("created_at")

		table.Index("provider_id")
		table.Foreign("provider_id").References("providers", "id").CascadeOnDelete()
	})
}

func createWorkspaces(ctx context.Context) error {
	return schema.Create(ctx, "workspaces", func(table *schema.Blueprint) {
		table.String("id").Length(64).Primary()
		table.String("name").Length(128)
		table.String("slug").Length(64).Unique()
		table.Boolean("is_default")
		table.Boolean("enabled")
		table.Float("budget")
		table.Float("spend_month")
		table.Integer("requests_24h")
		table.Timestamp("created_at")
	})
}

func createWorkspaceProviders(ctx context.Context) error {
	return schema.Create(ctx, "workspace_providers", func(table *schema.Blueprint) {
		table.String("workspace_id").Length(64)
		table.String("provider_id").Length(64)
		table.Primary("workspace_id", "provider_id")

		table.Foreign("workspace_id").References("workspaces", "id").CascadeOnDelete()
		table.Foreign("provider_id").References("providers", "id").CascadeOnDelete()
	})
}

func createWorkspaceModels(ctx context.Context) error {
	return schema.Create(ctx, "workspace_models", func(table *schema.Blueprint) {
		table.String("workspace_id").Length(64)
		table.String("model_id").Length(128)
		table.Primary("workspace_id", "model_id")

		table.Foreign("workspace_id").References("workspaces", "id").CascadeOnDelete()
		table.Foreign("model_id").References("models", "id").CascadeOnDelete()
	})
}

func createRoutes(ctx context.Context) error {
	return schema.Create(ctx, "routes", func(table *schema.Blueprint) {
		table.String("id").Length(32).Primary()
		table.String("name").Length(64)
		table.String("workspace_id").Length(64)
		table.Boolean("enabled")
		table.String("strategy").Length(16)
		table.JSON("targets")
		table.JSON("rules")
		table.Integer("cooldown_seconds")
		table.Integer("requests_24h")
		table.Timestamp("created_at")

		table.Index("workspace_id")
		table.Unique("workspace_id", "name")
		table.Foreign("workspace_id").References("workspaces", "id").CascadeOnDelete()
	})
}

func createAPIKeys(ctx context.Context) error {
	return schema.Create(ctx, "api_keys", func(table *schema.Blueprint) {
		table.String("id").Length(32).Primary()
		table.String("workspace_id").Length(64)
		table.String("name").Length(64)
		table.String("key_hash").Length(64).Unique()
		table.String("key_masked").Length(64)
		table.Integer("requests_24h")
		table.Timestamp("last_used_at").Nullable()
		table.Timestamp("created_at")

		table.Index("workspace_id")
		table.Foreign("workspace_id").References("workspaces", "id").CascadeOnDelete()
	})
}

func createRequestLogs(ctx context.Context) error {
	return schema.Create(ctx, "request_logs", func(table *schema.Blueprint) {
		table.String("id").Length(32).Primary()
		table.Timestamp("created_at")
		table.String("model").Length(128)
		table.String("provider_id").Length(64)
		table.String("workspace_id").Length(64)
		table.Integer("status")
		table.Integer("latency_ms")
		table.Integer("first_token_ms")
		table.Integer("tokens")
		table.Integer("cached_tokens")
		table.Float("tokens_per_sec")
		table.Float("cost")

		table.Index("created_at")
		table.Index("model")
		table.Index("provider_id")
		table.Index("workspace_id")
	})
}

func createUsageDaily(ctx context.Context) error {
	return schema.Create(ctx, "usage_daily", func(table *schema.Blueprint) {
		table.Date("day").Primary()
		table.Integer("requests")
		table.Integer("tokens")
		table.Float("spend")
		table.Integer("latency_sum")
		table.Integer("latency_count")
		table.Integer("first_token_sum")
		table.Integer("first_token_count")
		table.Float("tokens_per_sec_sum")
		table.Integer("tokens_per_sec_count")
	})
}
