package usage

import (
	"go.laravel.com/web"

	"app/handlers/query"
	"app/serializers"
	"app/services"
)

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

// Requests answers GET /api/requests?workspaceId=&limit=.
func Requests(r *web.Request) *web.Response {
	limit, err := query.Int(r, "limit", 50, 1, 500)
	if err != nil {
		return web.Fail(err)
	}

	items, err := services.ListRequests(r, r.URL.Query().Get("workspaceId"), limit)
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.RequestLog, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.RequestLogJSON(item))
	}

	return web.JSON(out)
}
