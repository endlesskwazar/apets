package models

import (
	"time"

	"go.laravel.com/model"
)

// Workspace scopes API keys, smart routes and catalog enablement.
type Workspace struct {
	model.Model

	ID          string    `json:"id" db:"id"`
	Name        string    `json:"name" db:"name"`
	Slug        string    `json:"slug" db:"slug"`
	IsDefault   bool      `json:"is_default" db:"is_default"`
	Enabled     bool      `json:"enabled" db:"enabled"`
	Budget      float64   `json:"budget" db:"budget"`
	SpendMonth  float64   `json:"spend_month" db:"spend_month"`
	Requests24h int64     `json:"requests_24h" db:"requests_24h"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`

	Providers []Provider   `json:"providers,omitzero" db:"-" model:"belongs_to_many,table=workspace_providers,parent_column=workspace_id,related_column=provider_id"`
	Models    []Model      `json:"models,omitzero" db:"-" model:"belongs_to_many,table=workspace_models,parent_column=workspace_id,related_column=model_id"`
	Routes    []SmartRoute `json:"routes,omitzero" db:"-" model:"has_many"`
}
