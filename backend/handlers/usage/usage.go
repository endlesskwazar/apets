package usage

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/web"

	apperr "app/errors"
	"app/handlers/query"
	"app/serializers"
	"app/services"
)

// RequestListResponse is the paged envelope returned when ?page= is provided.
type RequestListResponse struct {
	Items    []serializers.RequestLog `json:"items"`
	Total    int                      `json:"total"`
	Page     int                      `json:"page"`
	PageSize int                      `json:"pageSize"`
}

func parseOptionalInt(r *web.Request, name string, min, max int) (int, bool, error) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return 0, false, nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return 0, true, apperr.New(400, name+" must be an integer")
	}
	if value < min {
		return 0, true, apperr.New(400, fmt.Sprintf("%s must be >= %d", name, min))
	}
	if max > 0 && value > max {
		return 0, true, apperr.New(400, fmt.Sprintf("%s must be <= %d", name, max))
	}
	return value, true, nil
}

func parseOptionalTime(r *web.Request, name string) (time.Time, error) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return time.Time{}, nil
	}
	t, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return time.Time{}, apperr.New(400, name+" must be an RFC3339 timestamp")
	}
	return t, nil
}

func parseOptionalStatus(r *web.Request) (string, error) {
	raw := r.URL.Query().Get("status")
	if raw == "" {
		return "", nil
	}
	if raw != "success" && raw != "error" {
		return "", apperr.New(400, "status must be one of: success, error")
	}
	return raw, nil
}

// Show answers GET /api/usage?days=30.
func Show(r *web.Request) *web.Response {
	days, err := query.Int(r, "days", 30, 1, 365)
	if err != nil {
		return web.Fail(err)
	}

	report, err := services.UsageReport(r, days)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(report)
}

// Requests answers GET /api/requests?workspaceId=&limit=&page=&pageSize=&model=&providerId=&routeId=&status=&start=&end=&sort=&order=.
func Requests(r *web.Request) *web.Response {
	page, pageProvided, err := parseOptionalInt(r, "page", 1, 0)
	if err != nil {
		return web.Fail(err)
	}

	pageSize, _, err := parseOptionalInt(r, "pageSize", 1, 500)
	if err != nil {
		return web.Fail(err)
	}
	if pageSize == 0 {
		pageSize = 50
	}

	// Legacy contract (no ?page=): a flat array limited by ?limit= (default 50).
	if !pageProvided {
		limit, err := query.Int(r, "limit", 50, 1, 500)
		if err != nil {
			return web.Fail(err)
		}
		pageSize = limit
	}

	statusClass, err := parseOptionalStatus(r)
	if err != nil {
		return web.Fail(err)
	}

	start, err := parseOptionalTime(r, "start")
	if err != nil {
		return web.Fail(err)
	}

	end, err := parseOptionalTime(r, "end")
	if err != nil {
		return web.Fail(err)
	}

	params := services.RequestListParams{
		WorkspaceID: r.URL.Query().Get("workspaceId"),
		Model:       r.URL.Query().Get("model"),
		ProviderID:  r.URL.Query().Get("providerId"),
		RouteID:     r.URL.Query().Get("routeId"),
		StatusClass: statusClass,
		Start:       start,
		End:         end,
		Sort:        r.URL.Query().Get("sort"),
		Order:       strings.ToLower(r.URL.Query().Get("order")),
		Page:        page,
		PageSize:    pageSize,
	}

	result, err := services.ListRequests(r, params)
	if err != nil {
		return web.Fail(err)
	}

	if !pageProvided {
		out := make([]serializers.RequestLog, 0, len(result.Items))
		for _, item := range result.Items {
			out = append(out, serializers.RequestLogJSON(item))
		}
		return web.JSON(out)
	}

	response := RequestListResponse{
		Items:    make([]serializers.RequestLog, 0, len(result.Items)),
		Total:    result.Total,
		Page:     result.Page,
		PageSize: result.PageSize,
	}
	for _, item := range result.Items {
		response.Items = append(response.Items, serializers.RequestLogJSON(item))
	}

	return web.JSON(response)
}