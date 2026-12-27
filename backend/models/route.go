package models

import (
	"time"

	"go.laravel.com/db"
	"go.laravel.com/model"
)

// RouteRules narrows a smart route's chain per request.
type RouteRules struct {
	RequireCapabilities []string `json:"require_capabilities"`
	MinContext          int64    `json:"min_context"`
	// TargetContext caps specific chain targets below their catalog window.
	// Keys are model ids; a missing or zero entry means no cap.
	TargetContext map[string]int64 `json:"target_context"`
	// TargetCooldown overrides the route cooldown per chain target. Keys are
	// model ids; a missing entry inherits the route cooldown and 0 disables
	// cooldown for that target.
	TargetCooldown map[string]int64 `json:"target_cooldown"`
}

// TableName keeps the historical "routes" table rather than "smart_routes".
func (SmartRoute) TableName() string { return "routes" }

// SmartRoute is a named, ordered chain of models that the proxy resolves.
type SmartRoute struct {
	model.Model

	ID              string              `json:"id" db:"id"`
	Name            string              `json:"name" db:"name"`
	WorkspaceID     string              `json:"workspace_id" db:"workspace_id"`
	Enabled         bool                `json:"enabled" db:"enabled"`
	Strategy        string              `json:"strategy" db:"strategy"`
	Targets         db.JSON[[]string]   `json:"targets" db:"targets"`
	Rules           db.JSON[RouteRules] `json:"rules" db:"rules"`
	CooldownSeconds int64               `json:"cooldown_seconds" db:"cooldown_seconds"`
	Requests24h     int64               `json:"requests_24h" db:"requests_24h"`
	CreatedAt       time.Time           `json:"created_at" db:"created_at"`

	Workspace *Workspace `json:"workspace,omitzero" db:"-" model:"belongs_to"`
}
