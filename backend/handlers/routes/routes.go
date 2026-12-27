package routes

import (
	"go.laravel.com/web"

	"app/handlers/query"
	"app/serializers"
	"app/services"
)

func Index(r *web.Request) *web.Response {
	items, err := services.ListRoutes(r, r.URL.Query().Get("workspaceId"))
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.Route, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.RouteJSON(item))
	}

	return web.JSON(out)
}

func Live(r *web.Request) *web.Response {
	items, err := services.LiveRoutes(r, r.URL.Query().Get("workspaceId"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(items)
}

func Attempts(r *web.Request) *web.Response {
	limit, err := query.Int(r, "limit", 50, 1, 500)
	if err != nil {
		return web.Fail(err)
	}

	items, err := services.ListRouteAttempts(
		r,
		r.URL.Query().Get("workspaceId"),
		r.URL.Query().Get("routeId"),
		limit,
	)
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.RouteAttempt, 0, len(items))
	for _, item := range items {
		out = append(out, serializers.RouteAttemptJSON(item))
	}

	return web.JSON(out)
}

func Show(r *web.Request) *web.Response {
	route, err := services.GetRoute(r, r.PathValue("route_id"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.RouteJSON(route))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[services.RouteCreate]()
	if err != nil {
		return web.Fail(err)
	}

	route, err := services.CreateRoute(r, form)
	if err != nil {
		return web.Fail(err)
	}

	return web.Created(serializers.RouteJSON(route))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[services.RouteUpdate]()
	if err != nil {
		return web.Fail(err)
	}

	route, err := services.UpdateRoute(r, r.PathValue("route_id"), form)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(serializers.RouteJSON(route))
}

func Destroy(r *web.Request) *web.Response {
	if err := services.DeleteRoute(r, r.PathValue("route_id")); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}
