package models

import (
	"go.laravel.com/date"
	"go.laravel.com/model"
)

// TableName keeps the historical "usage_daily" table.
func (UsageDaily) TableName() string { return "usage_daily" }

// UsageDaily is one rollup row per UTC day, fed by the proxy.
type UsageDaily struct {
	model.Model

	Day               date.Date `json:"day" db:"day"`
	Requests          int64     `json:"requests" db:"requests"`
	Tokens            int64     `json:"tokens" db:"tokens"`
	Spend             float64   `json:"spend" db:"spend"`
	LatencySum        int64     `json:"latency_sum" db:"latency_sum"`
	LatencyCount      int64     `json:"latency_count" db:"latency_count"`
	FirstTokenSum     int64     `json:"first_token_sum" db:"first_token_sum"`
	FirstTokenCount   int64     `json:"first_token_count" db:"first_token_count"`
	TokensPerSecSum   float64   `json:"tokens_per_sec_sum" db:"tokens_per_sec_sum"`
	TokensPerSecCount int64     `json:"tokens_per_sec_count" db:"tokens_per_sec_count"`
}
