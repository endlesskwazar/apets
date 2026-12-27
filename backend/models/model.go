package models

import (
	"time"

	"go.laravel.com/db"
	"go.laravel.com/model"
)

// Model is a catalog entry the gateway can route to.
type Model struct {
	model.Model

	ID                string            `json:"id" db:"id"`
	Name              string            `json:"name" db:"name"`
	ProviderID        string            `json:"provider_id" db:"provider_id"`
	Context           int64             `json:"context" db:"context"`
	InputPrice        float64           `json:"input_price" db:"input_price"`
	OutputPrice       float64           `json:"output_price" db:"output_price"`
	CachedPrice       float64           `json:"cached_price" db:"cached_price"`
	Requests24h       int64             `json:"requests_24h" db:"requests_24h"`
	RoutedRequests24h int64             `json:"routed_requests_24h" db:"routed_requests_24h"`
	Capabilities      db.JSON[[]string] `json:"capabilities" db:"capabilities"`
	CreatedAt         time.Time         `json:"created_at" db:"created_at"`

	Provider   *Provider   `json:"provider,omitzero" db:"-" model:"belongs_to"`
	Workspaces []Workspace `json:"workspaces,omitzero" db:"-" model:"belongs_to_many,table=workspace_models,parent_column=model_id,related_column=workspace_id"`
}
