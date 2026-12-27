package services

import (
	"go.laravel.com/validation"
	"go.laravel.com/validation/rule"
)

// The request bodies below double as the service contract: handlers validate
// them with r.Validate and hand them straight to the business rules.

type ProviderCreate struct {
	Name         string            `json:"name"`
	BaseURL      string            `json:"baseUrl"`
	APIKey       *string           `json:"apiKey"`
	Color        *string           `json:"color"`
	WorkspaceIDs []string          `json:"workspaceIds"`
	AuthHeader   *string           `json:"authHeader"`
	AuthPrefix   *string           `json:"authPrefix"`
	ExtraHeaders map[string]string `json:"extraHeaders"`
}

func (f *ProviderCreate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(128)),
		rule.Field(&f.BaseURL, rule.Required, rule.Max(512), rule.URLSchemes("http", "https")),
		rule.Field(&f.APIKey, rule.Max(1024)),
		rule.Field(&f.Color, rule.Max(16)),
		rule.Field(&f.AuthHeader, rule.Max(64)),
		rule.Field(&f.AuthPrefix, rule.Max(32)),
	)
}

type ProviderUpdate struct {
	Name         validation.Sometimes[*string]           `json:"name"`
	BaseURL      validation.Sometimes[*string]           `json:"baseUrl"`
	APIKey       validation.Sometimes[*string]           `json:"apiKey"`
	Color        validation.Sometimes[*string]           `json:"color"`
	Health       validation.Sometimes[*string]           `json:"health"`
	AuthHeader   validation.Sometimes[*string]           `json:"authHeader"`
	AuthPrefix   validation.Sometimes[*string]           `json:"authPrefix"`
	ExtraHeaders validation.Sometimes[map[string]string] `json:"extraHeaders"`
}

func (f *ProviderUpdate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Min(1), rule.Max(128)),
		rule.Field(&f.BaseURL, rule.Min(1), rule.Max(512), rule.URLSchemes("http", "https")),
		rule.Field(&f.APIKey, rule.Max(1024)),
		rule.Field(&f.Color, rule.Max(16)),
		rule.Field(&f.Health, rule.In("healthy", "degraded", "down")),
		rule.Field(&f.AuthHeader, rule.Max(64)),
		rule.Field(&f.AuthPrefix, rule.Max(32)),
	)
}

type ModelCreate struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	ProviderID   string   `json:"providerId"`
	Context      int64    `json:"context"`
	InputPrice   float64  `json:"inputPrice"`
	OutputPrice  float64  `json:"outputPrice"`
	CachedPrice  float64  `json:"cachedPrice"`
	Capabilities []string `json:"capabilities"`
	WorkspaceIDs []string `json:"workspaceIds"`
}

func (f *ModelCreate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ID, rule.Required, rule.Max(128), rule.Regex(`^[A-Za-z0-9._:/-]+$`)),
		rule.Field(&f.Name, rule.Required, rule.Max(128)),
		rule.Field(&f.ProviderID, rule.Required, rule.Max(64)),
		rule.Field(&f.Context, rule.Min(0)),
		rule.Field(&f.InputPrice, rule.Min(0)),
		rule.Field(&f.OutputPrice, rule.Min(0)),
		rule.Field(&f.CachedPrice, rule.Min(0)),
	)
}

type ModelUpdate struct {
	ID           validation.Sometimes[*string]  `json:"id"`
	Name         validation.Sometimes[*string]  `json:"name"`
	ProviderID   validation.Sometimes[*string]  `json:"providerId"`
	Context      validation.Sometimes[*int64]   `json:"context"`
	InputPrice   validation.Sometimes[*float64] `json:"inputPrice"`
	OutputPrice  validation.Sometimes[*float64] `json:"outputPrice"`
	CachedPrice  validation.Sometimes[*float64] `json:"cachedPrice"`
	Capabilities validation.Sometimes[[]string] `json:"capabilities"`
}

func (f *ModelUpdate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.ID, rule.Min(1), rule.Max(128), rule.Regex(`^[A-Za-z0-9._:/-]+$`)),
		rule.Field(&f.Name, rule.Min(1), rule.Max(128)),
		rule.Field(&f.ProviderID, rule.Min(1), rule.Max(64)),
		rule.Field(&f.Context, rule.Min(0)),
		rule.Field(&f.InputPrice, rule.Min(0)),
		rule.Field(&f.OutputPrice, rule.Min(0)),
		rule.Field(&f.CachedPrice, rule.Min(0)),
	)
}

type WorkspaceCreate struct {
	Name   string   `json:"name"`
	Slug   *string  `json:"slug"`
	Budget *float64 `json:"budget"`
}

func (f *WorkspaceCreate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(128)),
		rule.Field(&f.Slug, rule.Max(64), rule.Regex(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)),
		rule.Field(&f.Budget, rule.Min(0)),
	)
}

type WorkspaceUpdate struct {
	Name    validation.Sometimes[*string]  `json:"name"`
	Slug    validation.Sometimes[*string]  `json:"slug"`
	Budget  validation.Sometimes[*float64] `json:"budget"`
	Enabled validation.Sometimes[*bool]    `json:"enabled"`
}

func (f *WorkspaceUpdate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Min(1), rule.Max(128)),
		rule.Field(&f.Slug, rule.Min(1), rule.Max(64), rule.Regex(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)),
		rule.Field(&f.Budget, rule.Min(0)),
	)
}

type RouteRulesInput struct {
	RequireCapabilities []string         `json:"requireCapabilities"`
	MinContext          int64            `json:"minContext"`
	TargetContext       map[string]int64 `json:"targetContext"`
	TargetCooldown      map[string]int64 `json:"targetCooldown"`
}

type RouteCreate struct {
	Name            string           `json:"name"`
	WorkspaceID     string           `json:"workspaceId"`
	Targets         []string         `json:"targets"`
	Strategy        *string          `json:"strategy"`
	RuleSet         *RouteRulesInput `json:"rules"`
	CooldownSeconds *int64           `json:"cooldownSeconds"`
	Enabled         *bool            `json:"enabled"`
}

func (f *RouteCreate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(64), rule.Regex(`^[A-Za-z0-9][A-Za-z0-9._:/-]*$`)),
		rule.Field(&f.WorkspaceID, rule.Required, rule.Max(64)),
		rule.Field(&f.Targets, rule.Required, rule.Min(1), rule.Max(10)),
		rule.Field(&f.Strategy, rule.In("failover", "round_robin")),
		rule.Field(&f.CooldownSeconds, rule.Min(0), rule.Max(86400)),
	)
}

type RouteUpdate struct {
	Name            validation.Sometimes[*string]          `json:"name"`
	Targets         validation.Sometimes[*[]string]        `json:"targets"`
	Strategy        validation.Sometimes[*string]          `json:"strategy"`
	RuleSet         validation.Sometimes[*RouteRulesInput] `json:"rules"`
	CooldownSeconds validation.Sometimes[*int64]           `json:"cooldownSeconds"`
	Enabled         validation.Sometimes[*bool]            `json:"enabled"`
}

func (f *RouteUpdate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Min(1), rule.Max(64), rule.Regex(`^[A-Za-z0-9][A-Za-z0-9._:/-]*$`)),
		rule.Field(&f.Targets, rule.Min(1), rule.Max(10)),
		rule.Field(&f.Strategy, rule.In("failover", "round_robin")),
		rule.Field(&f.CooldownSeconds, rule.Min(0), rule.Max(86400)),
	)
}

type KeyCreate struct {
	Name        string `json:"name"`
	WorkspaceID string `json:"workspaceId"`
}

func (f *KeyCreate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Required, rule.Max(64)),
		rule.Field(&f.WorkspaceID, rule.Required, rule.Max(64)),
	)
}

type KeyUpdate struct {
	Name validation.Sometimes[*string] `json:"name"`
}

func (f *KeyUpdate) Rules() validation.Rules {
	return validation.For(f,
		rule.Field(&f.Name, rule.Min(1), rule.Max(64)),
	)
}

type EnabledIn struct {
	Enabled bool `json:"enabled"`
}

func (f *EnabledIn) Rules() validation.Rules {
	return validation.For(f, rule.Field(&f.Enabled, rule.Required))
}
