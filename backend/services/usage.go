package services

import (
	"context"
	"math"
	"time"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
	"app/serializers"
)

func UsageReport(ctx context.Context, days int) (serializers.UsageReport, error) {
	if days < 1 {
		days = 1
	}
	if days > 365 {
		days = 365
	}

	start := date.Of(time.Now().UTC()).AddDays(-(days - 1))

	rows, err := db.Table("usage_daily").
		Where("day", ">=", start).
		OrderBy("day").
		Get[models.UsageDaily](ctx)
	if err != nil {
		return serializers.UsageReport{}, err
	}

	byDay := make(map[string]models.UsageDaily, len(rows))
	for _, row := range rows {
		byDay[row.Day.String()] = row
	}

	series := serializers.UsageSeries{
		Requests:     make([]int64, 0, days),
		Tokens:       make([]int64, 0, days),
		Spend:        make([]float64, 0, days),
		Latency:      make([]int64, 0, days),
		FirstToken:   make([]int64, 0, days),
		TokensPerSec: make([]float64, 0, days),
	}
	calendar := make([]serializers.UsageDay, 0, days)

	var totalRequests, totalTokens int64
	var totalSpend float64
	var latencySum, latencyCount int64
	var firstTokenSum, firstTokenCount int64
	var tokensPerSecSum float64
	var tokensPerSecCount int64

	for offset := 0; offset < days; offset++ {
		day := start.AddDays(offset)
		key := day.String()
		row, ok := byDay[key]

		var requests, tokens int64
		var spend float64
		var averageLatency, averageFirstToken int64
		var averageTokensPerSec float64
		if ok {
			requests = row.Requests
			tokens = row.Tokens
			spend = row.Spend
			if row.LatencyCount > 0 {
				averageLatency = int64(math.Round(float64(row.LatencySum) / float64(row.LatencyCount)))
			}
			if row.FirstTokenCount > 0 {
				averageFirstToken = int64(math.Round(float64(row.FirstTokenSum) / float64(row.FirstTokenCount)))
			}
			if row.TokensPerSecCount > 0 {
				averageTokensPerSec = round2(row.TokensPerSecSum / float64(row.TokensPerSecCount))
			}
		}

		series.Requests = append(series.Requests, requests)
		series.Tokens = append(series.Tokens, tokens)
		series.Spend = append(series.Spend, round6(spend))
		series.Latency = append(series.Latency, averageLatency)
		series.FirstToken = append(series.FirstToken, averageFirstToken)
		series.TokensPerSec = append(series.TokensPerSec, averageTokensPerSec)
		calendar = append(calendar, serializers.UsageDay{Date: key, Requests: requests})

		totalRequests += requests
		totalTokens += tokens
		totalSpend += spend
		if ok {
			latencySum += row.LatencySum
			latencyCount += row.LatencyCount
			firstTokenSum += row.FirstTokenSum
			firstTokenCount += row.FirstTokenCount
			tokensPerSecSum += row.TokensPerSecSum
			tokensPerSecCount += row.TokensPerSecCount
		}
	}

	top, err := model.Query[models.Model]().
		OrderByDesc("requests_24h").
		OrderBy("id").
		Limit(5).
		Get(ctx)
	if err != nil {
		return serializers.UsageReport{}, err
	}

	topModels := make([]serializers.UsageTopModel, 0, len(top))
	for _, item := range top {
		topModels = append(topModels, serializers.UsageTopModel{
			Model:             item.ID,
			Name:              item.Name,
			ProviderID:        item.ProviderID,
			Requests24h:       item.Requests24h,
			RoutedRequests24h: item.RoutedRequests24h,
		})
	}

	summary := serializers.UsageSummary{
		Requests: totalRequests,
		Tokens:   totalTokens,
		Spend:    round6(totalSpend),
	}
	if latencyCount > 0 {
		summary.AvgLatencyMs = int64(math.Round(float64(latencySum) / float64(latencyCount)))
	}
	if firstTokenCount > 0 {
		summary.AvgFirstTokenMs = int64(math.Round(float64(firstTokenSum) / float64(firstTokenCount)))
	}
	if tokensPerSecCount > 0 {
		summary.AvgTokensPerSec = round2(tokensPerSecSum / float64(tokensPerSecCount))
	}

	return serializers.UsageReport{
		Days:      days,
		Summary:   summary,
		Series:    series,
		Calendar:  calendar,
		TopModels: topModels,
	}, nil
}

// RequestListParams filters, sorts and paginates the request log.
// Zero values mean "no filter" for everything except Sort/Order/Page/PageSize,
// which fall back to newest-first, page 1 and 50 per page.
type RequestListParams struct {
	WorkspaceID string
	Model       string
	ProviderID  string
	RouteID     string
	StatusClass string // "success", "error" or "" for all
	Start       time.Time
	End         time.Time
	Sort        string // created_at, model, provider_id, status, latency_ms, first_token_ms, tokens_per_sec, tokens
	Order       string // "asc" or "desc"
	Page        int
	PageSize    int
}

// RequestListResult is one page of request logs plus the total match count.
type RequestListResult struct {
	Items    []models.RequestLog
	Total    int
	Page     int
	PageSize int
}

var requestSortColumns = map[string]bool{
	"created_at":     true,
	"model":          true,
	"provider_id":    true,
	"status":         true,
	"latency_ms":     true,
	"first_token_ms": true,
	"tokens_per_sec": true,
	"tokens":         true,
}

func ListRequests(ctx context.Context, params RequestListParams) (RequestListResult, error) {
	if params.Page < 1 {
		params.Page = 1
	}
	if params.PageSize < 1 {
		params.PageSize = 50
	}
	if params.PageSize > 500 {
		params.PageSize = 500
	}

	base := model.Query[models.RequestLog]()
	if params.WorkspaceID != "" {
		base = base.WhereEq("workspace_id", params.WorkspaceID)
	}
	if params.Model != "" {
		base = base.WhereEq("model", params.Model)
	}
	if params.ProviderID != "" {
		base = base.WhereEq("provider_id", params.ProviderID)
	}
	if params.RouteID != "" {
		base = base.WhereEq("route_id", params.RouteID)
	}
	switch params.StatusClass {
	case "success":
		base = base.Where("status", "<", 400)
	case "error":
		base = base.Where("status", ">=", 400)
	}
	if !params.Start.IsZero() {
		base = base.Where("created_at", ">=", params.Start)
	}
	if !params.End.IsZero() {
		base = base.Where("created_at", "<=", params.End)
	}

	sortColumn := params.Sort
	if !requestSortColumns[sortColumn] {
		sortColumn = "created_at"
	}
	ascending := params.Order == "asc"
	ordered := base
	if ascending {
		ordered = ordered.OrderBy(sortColumn)
	} else {
		ordered = ordered.OrderByDesc(sortColumn)
	}
	if sortColumn != "created_at" {
		ordered = ordered.OrderByDesc("created_at")
	}

	total, err := base.Count(ctx)
	if err != nil {
		return RequestListResult{}, err
	}

	offset := (params.Page - 1) * params.PageSize
	items, err := ordered.Limit(params.PageSize).Offset(offset).Get(ctx)
	if err != nil {
		return RequestListResult{}, err
	}

	return RequestListResult{
		Items:    items,
		Total:    total,
		Page:     params.Page,
		PageSize: params.PageSize,
	}, nil
}

func round2(value float64) float64 {
	return math.Round(value*100) / 100
}

func round6(value float64) float64 {
	return math.Round(value*1_000_000) / 1_000_000
}
