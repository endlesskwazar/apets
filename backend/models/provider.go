package models

import (
	"time"

	"go.laravel.com/db"
	"go.laravel.com/model"
)

// Provider is an upstream OpenAI-compatible API the gateway can forward to.
type Provider struct {
	model.Model

	ID           string                     `json:"id" db:"id"`
	Name         string                     `json:"name" db:"name"`
	BaseURL      string                     `json:"base_url" db:"base_url"`
	APIKey       *string                    `json:"api_key" db:"api_key"`
	KeyMasked    string                     `json:"key_masked" db:"key_masked"`
	Color        string                     `json:"color" db:"color"`
	Health       string                     `json:"health" db:"health"`
	LatencyMs    int64                      `json:"latency_ms" db:"latency_ms"`
	Requests24h  int64                      `json:"requests_24h" db:"requests_24h"`
	AuthHeader   string                     `json:"auth_header" db:"auth_header"`
	AuthPrefix   string                     `json:"auth_prefix" db:"auth_prefix"`
	ExtraHeaders db.JSON[map[string]string] `json:"extra_headers" db:"extra_headers"`
	CreatedAt    time.Time                  `json:"created_at" db:"created_at"`

	Models     []Model     `json:"models,omitzero" db:"-" model:"has_many"`
	Workspaces []Workspace `json:"workspaces,omitzero" db:"-" model:"belongs_to_many,table=workspace_providers,parent_column=provider_id,related_column=workspace_id"`
}
