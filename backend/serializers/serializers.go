// Package serializers converts models into the camelCase JSON the dashboard
// consumes.
package serializers

import (
	"time"

	"app/models"
)

func iso(t time.Time) string {
	return t.UTC().Format(time.RFC3339)
}

func isoPtr(t *time.Time) *string {
	if t == nil {
		return nil
	}
	value := iso(*t)
	return &value
}

// Provider is a provider as the dashboard sees it.
type Provider struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	BaseURL     string `json:"baseUrl"`
	KeyMasked   string `json:"keyMasked"`
	Health      string `json:"health"`
	LatencyMs   int64  `json:"latencyMs"`
	Requests24h int64  `json:"requests24h"`
	Color       string `json:"color"`
}

func ProviderJSON(provider models.Provider) Provider {
	return Provider{
		ID:          provider.ID,
		Name:        provider.Name,
		BaseURL:     provider.BaseURL,
		KeyMasked:   provider.KeyMasked,
		Health:      provider.Health,
		LatencyMs:   provider.LatencyMs,
		Requests24h: provider.Requests24h,
		Color:       provider.Color,
	}
}

// Model is a catalog entry as the dashboard sees it.
type Model struct {
	ID                string   `json:"id"`
	Name              string   `json:"name"`
	ProviderID        string   `json:"providerId"`
	Context           int64    `json:"context"`
	InputPrice        float64  `json:"inputPrice"`
	OutputPrice       float64  `json:"outputPrice"`
	CachedPrice       float64  `json:"cachedPrice"`
	Capabilities      []string `json:"capabilities"`
	Requests24h       int64    `json:"requests24h"`
	RoutedRequests24h int64    `json:"routedRequests24h"`
}

func ModelJSON(model models.Model) Model {
	capabilities := model.Capabilities.V
	if capabilities == nil {
		capabilities = []string{}
	}
	return Model{
		ID:                model.ID,
		Name:              model.Name,
		ProviderID:        model.ProviderID,
		Context:           model.Context,
		InputPrice:        model.InputPrice,
		OutputPrice:       model.OutputPrice,
		CachedPrice:       model.CachedPrice,
		Capabilities:      capabilities,
		Requests24h:       model.Requests24h,
		RoutedRequests24h: model.RoutedRequests24h,
	}
}

// Workspace is a workspace as the dashboard sees it.
type Workspace struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Slug             string   `json:"slug"`
	IsDefault        bool     `json:"isDefault"`
	Enabled          bool     `json:"enabled"`
	Requests24h      int64    `json:"requests24h"`
	SpendMonth       float64  `json:"spendMonth"`
	Budget           float64  `json:"budget"`
	CreatedAt        string   `json:"createdAt"`
	EnabledProviders []string `json:"enabledProviders"`
	EnabledModels    []string `json:"enabledModels"`
}

func WorkspaceJSON(workspace models.Workspace, providerIDs, modelIDs []string) Workspace {
	return Workspace{
		ID:               workspace.ID,
		Name:             workspace.Name,
		Slug:             workspace.Slug,
		IsDefault:        workspace.IsDefault,
		Enabled:          workspace.Enabled,
		Requests24h:      workspace.Requests24h,
		SpendMonth:       workspace.SpendMonth,
		Budget:           workspace.Budget,
		CreatedAt:        iso(workspace.CreatedAt),
		EnabledProviders: providerIDs,
		EnabledModels:    modelIDs,
	}
}

// APIKey is a key as the dashboard sees it. The secret is never included.
type APIKey struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	Name        string  `json:"name"`
	KeyMasked   string  `json:"keyMasked"`
	Requests24h int64   `json:"requests24h"`
	CreatedAt   string  `json:"createdAt"`
	LastUsedAt  *string `json:"lastUsedAt"`
}

func APIKeyJSON(key models.APIKey) APIKey {
	return APIKey{
		ID:          key.ID,
		WorkspaceID: key.WorkspaceID,
		Name:        key.Name,
		KeyMasked:   key.KeyMasked,
		Requests24h: key.Requests24h,
		CreatedAt:   iso(key.CreatedAt),
		LastUsedAt:  isoPtr(key.LastUsedAt),
	}
}

// CreatedAPIKey adds the one-and-only copy of the plaintext secret.
type CreatedAPIKey struct {
	APIKey
	Secret string `json:"secret"`
}

func CreatedAPIKeyJSON(key models.APIKey, secret string) CreatedAPIKey {
	return CreatedAPIKey{APIKey: APIKeyJSON(key), Secret: secret}
}

// RouteRules is the camelCase shape of a route's rules.
type RouteRules struct {
	RequireCapabilities []string         `json:"requireCapabilities"`
	MinContext          int64            `json:"minContext"`
	TargetContext       map[string]int64 `json:"targetContext"`
	TargetCooldown      map[string]int64 `json:"targetCooldown"`
}

// Route is a smart route as the dashboard sees it.
type Route struct {
	ID              string     `json:"id"`
	Name            string     `json:"name"`
	WorkspaceID     string     `json:"workspaceId"`
	Enabled         bool       `json:"enabled"`
	Strategy        string     `json:"strategy"`
	Targets         []string   `json:"targets"`
	Rules           RouteRules `json:"rules"`
	CooldownSeconds int64      `json:"cooldownSeconds"`
	Requests24h     int64      `json:"requests24h"`
}

func RouteJSON(route models.SmartRoute) Route {
	targets := route.Targets.V
	if targets == nil {
		targets = []string{}
	}
	required := route.Rules.V.RequireCapabilities
	if required == nil {
		required = []string{}
	}
	targetContext := route.Rules.V.TargetContext
	if targetContext == nil {
		targetContext = map[string]int64{}
	}
	targetCooldown := route.Rules.V.TargetCooldown
	if targetCooldown == nil {
		targetCooldown = map[string]int64{}
	}
	return Route{
		ID:          route.ID,
		Name:        route.Name,
		WorkspaceID: route.WorkspaceID,
		Enabled:     route.Enabled,
		Strategy:    route.Strategy,
		Targets:     targets,
		Rules: RouteRules{
			RequireCapabilities: required,
			MinContext:          route.Rules.V.MinContext,
			TargetContext:       targetContext,
			TargetCooldown:      targetCooldown,
		},
		CooldownSeconds: route.CooldownSeconds,
		Requests24h:     route.Requests24h,
	}
}

// RouteTargetLive is the last-24-hour outcome count for one route target.
type RouteTargetLive struct {
	Served int64 `json:"served"`
	Errors int64 `json:"errors"`
}

// RouteLive is the runtime and recent-traffic snapshot for one smart route.
type RouteLive struct {
	RouteID        string                     `json:"routeId"`
	Cooldowns      map[string]string          `json:"cooldowns"`
	RoundRobinNext *string                    `json:"roundRobinNext"`
	Targets        map[string]RouteTargetLive `json:"targets"`
	UpdatedAt      string                     `json:"updatedAt"`
}

// RequestLog is one proxied call as the dashboard sees it.
type RequestLog struct {
	ID           string  `json:"id"`
	Time         string  `json:"time"`
	Model        string  `json:"model"`
	ProviderID   string  `json:"providerId"`
	Status       int64   `json:"status"`
	LatencyMs    int64   `json:"latencyMs"`
	FirstTokenMs int64   `json:"firstTokenMs"`
	Tokens       int64   `json:"tokens"`
	TokensPerSec float64 `json:"tokensPerSec"`
	WorkspaceID  string  `json:"workspaceId"`
	RouteID      *string `json:"routeId"`
}

func RequestLogJSON(request models.RequestLog) RequestLog {
	return RequestLog{
		ID:           request.ID,
		Time:         iso(request.CreatedAt),
		Model:        request.ModelID,
		ProviderID:   request.ProviderID,
		Status:       request.Status,
		LatencyMs:    request.LatencyMs,
		FirstTokenMs: request.FirstTokenMs,
		Tokens:       request.Tokens,
		TokensPerSec: round2(request.TokensPerSec),
		WorkspaceID:  request.WorkspaceID,
		RouteID:      request.RouteID,
	}
}

// RouteAttempt is one failed smart-route target attempt as the dashboard sees it.
type RouteAttempt struct {
	ID          string `json:"id"`
	Time        string `json:"time"`
	RouteID     string `json:"routeId"`
	WorkspaceID string `json:"workspaceId"`
	Model       string `json:"model"`
	ProviderID  string `json:"providerId"`
	Status      int64  `json:"status"`
	Error       string `json:"error"`
	LatencyMs   int64  `json:"latencyMs"`
}

func RouteAttemptJSON(attempt models.RouteAttempt) RouteAttempt {
	return RouteAttempt{
		ID:          attempt.ID,
		Time:        iso(attempt.CreatedAt),
		RouteID:     attempt.RouteID,
		WorkspaceID: attempt.WorkspaceID,
		Model:       attempt.ModelID,
		ProviderID:  attempt.ProviderID,
		Status:      attempt.Status,
		Error:       attempt.Error,
		LatencyMs:   attempt.LatencyMs,
	}
}

// UsageSummary is the aggregate block of the usage report.
type UsageSummary struct {
	Requests        int64   `json:"requests"`
	Tokens          int64   `json:"tokens"`
	Spend           float64 `json:"spend"`
	AvgLatencyMs    int64   `json:"avgLatencyMs"`
	AvgFirstTokenMs int64   `json:"avgFirstTokenMs"`
	AvgTokensPerSec float64 `json:"avgTokensPerSec"`
}

// UsageSeries holds one value per day.
type UsageSeries struct {
	Requests     []int64   `json:"requests"`
	Tokens       []int64   `json:"tokens"`
	Spend        []float64 `json:"spend"`
	Latency      []int64   `json:"latency"`
	FirstToken   []int64   `json:"firstToken"`
	TokensPerSec []float64 `json:"tokensPerSec"`
}

// UsageDay is one calendar cell.
type UsageDay struct {
	Date     string `json:"date"`
	Requests int64  `json:"requests"`
}

// UsageTopModel is one of the most used models.
type UsageTopModel struct {
	Model             string `json:"model"`
	Name              string `json:"name"`
	ProviderID        string `json:"providerId"`
	Requests24h       int64  `json:"requests24h"`
	RoutedRequests24h int64  `json:"routedRequests24h"`
}

// UsageReport is the payload of GET /api/usage.
type UsageReport struct {
	Days      int             `json:"days"`
	Summary   UsageSummary    `json:"summary"`
	Series    UsageSeries     `json:"series"`
	Calendar  []UsageDay      `json:"calendar"`
	TopModels []UsageTopModel `json:"topModels"`
}

func round2(value float64) float64 {
	return float64(int64(value*100+0.5)) / 100
}
