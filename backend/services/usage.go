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

func ListRequests(ctx context.Context, workspaceID string, limit int) ([]models.RequestLog, error) {
	query := model.Query[models.RequestLog]().OrderByDesc("created_at").Limit(limit)
	if workspaceID != "" {
		query = query.WhereEq("workspace_id", workspaceID)
	}

	return query.Get(ctx)
}

func round2(value float64) float64 {
	return math.Round(value*100) / 100
}

func round6(value float64) float64 {
	return math.Round(value*1_000_000) / 1_000_000
}
