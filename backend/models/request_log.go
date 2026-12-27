package models

import (
	"time"

	"go.laravel.com/model"
)

// RequestLog is one proxied call.
type RequestLog struct {
	model.Model

	ID           string    `json:"id" db:"id"`
	CreatedAt    time.Time `json:"created_at" db:"created_at"`
	ModelID      string    `json:"model" db:"model"`
	ProviderID   string    `json:"provider_id" db:"provider_id"`
	WorkspaceID  string    `json:"workspace_id" db:"workspace_id"`
	RouteID      *string   `json:"route_id" db:"route_id"`
	Status       int64     `json:"status" db:"status"`
	LatencyMs    int64     `json:"latency_ms" db:"latency_ms"`
	FirstTokenMs int64     `json:"first_token_ms" db:"first_token_ms"`
	Tokens       int64     `json:"tokens" db:"tokens"`
	CachedTokens int64     `json:"cached_tokens" db:"cached_tokens"`
	TokensPerSec float64   `json:"tokens_per_sec" db:"tokens_per_sec"`
	Cost         float64   `json:"cost" db:"cost"`
}
