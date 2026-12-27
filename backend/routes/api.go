package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/health"
	"app/handlers/keys"
	"app/handlers/models"
	"app/handlers/providers"
	smartroutes "app/handlers/routes"
	"app/handlers/usage"
	"app/handlers/workspaces"
)

// API registers the admin API. Laravel mounts it under /api.
func API(route *routing.Router, cfg *config.Config) {
	route.Get("/health", health.Show)

	route.Get("/providers", providers.Index)
	route.Post("/providers", providers.Store)
	route.Get("/providers/{provider_id}", providers.Show)
	route.Get("/providers/{provider_id}/upstream-models", providers.UpstreamModels)
	route.Patch("/providers/{provider_id}", providers.Update)
	route.Delete("/providers/{provider_id}", providers.Destroy)

	route.Get("/models", models.Index)
	route.Post("/models", models.Store)
	// Model ids may contain slashes (meta-llama/Llama-3-70b).
	route.Get("/models/{model_id...}", models.Show)
	route.Patch("/models/{model_id...}", models.Update)
	route.Delete("/models/{model_id...}", models.Destroy)

	route.Get("/workspaces", workspaces.Index)
	route.Post("/workspaces", workspaces.Store)
	route.Get("/workspaces/{workspace_id}", workspaces.Show)
	route.Patch("/workspaces/{workspace_id}", workspaces.Update)
	route.Delete("/workspaces/{workspace_id}", workspaces.Destroy)

	route.Put("/workspaces/{workspace_id}/providers/{provider_id}", workspaces.EnableProvider)
	route.Delete("/workspaces/{workspace_id}/providers/{provider_id}", workspaces.DisableProvider)
	route.Put("/workspaces/{workspace_id}/providers/{provider_id}/models", workspaces.SetProviderModels)
	route.Put("/workspaces/{workspace_id}/models/{model_id...}", workspaces.EnableModel)
	route.Delete("/workspaces/{workspace_id}/models/{model_id...}", workspaces.DisableModel)

	route.Get("/keys", keys.Index)
	route.Post("/keys", keys.Store)
	route.Get("/keys/{key_id}", keys.Show)
	route.Patch("/keys/{key_id}", keys.Update)
	route.Delete("/keys/{key_id}", keys.Destroy)

	route.Get("/routes", smartroutes.Index)
	route.Post("/routes", smartroutes.Store)
	route.Get("/routes/live", smartroutes.Live)
	route.Get("/routes/attempts", smartroutes.Attempts)
	route.Get("/routes/{route_id}", smartroutes.Show)
	route.Patch("/routes/{route_id}", smartroutes.Update)
	route.Delete("/routes/{route_id}", smartroutes.Destroy)

	route.Get("/requests", usage.Requests)
	route.Get("/usage", usage.Show)
}
