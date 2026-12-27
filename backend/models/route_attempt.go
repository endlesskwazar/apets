package models

import (
	"time"

	"go.laravel.com/model"
)

// RouteAttempt is one failed upstream target attempt behind a smart route.
type RouteAttempt struct {
	model.Model

	ID          string    `json:"id" db:"id"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
	RouteID     string    `json:"route_id" db:"route_id"`
	WorkspaceID string    `json:"workspace_id" db:"workspace_id"`
	ModelID     string    `json:"model" db:"model"`
	ProviderID  string    `json:"provider_id" db:"provider_id"`
	Status      int64     `json:"status" db:"status"`
	Error       string    `json:"error" db:"error"`
	LatencyMs   int64     `json:"latency_ms" db:"latency_ms"`
}
