package models

import (
	"time"

	"go.laravel.com/model"
)

// APIKey is a client credential that pins proxy traffic to one workspace.
// Only a SHA-256 of the secret is stored.
type APIKey struct {
	model.Model

	ID          string     `json:"id" db:"id"`
	WorkspaceID string     `json:"workspace_id" db:"workspace_id"`
	Name        string     `json:"name" db:"name"`
	KeyHash     string     `json:"key_hash" db:"key_hash"`
	KeyMasked   string     `json:"key_masked" db:"key_masked"`
	Requests24h int64      `json:"requests_24h" db:"requests_24h"`
	LastUsedAt  *time.Time `json:"last_used_at" db:"last_used_at"`
	CreatedAt   time.Time  `json:"created_at" db:"created_at"`
}
