package bootstrap

import (
	"errors"
	"net/http"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/db"
	"go.laravel.com/db/postgres"
	"go.laravel.com/db/sqlite"
	"go.laravel.com/httpclient"
	"go.laravel.com/middleware"
	"go.laravel.com/web"

	"app/database/migrations"
	"app/database/schema"
	"app/database/seeders"
	apperr "app/errors"
	"app/routes"
)

// Options configures the gateway: a stateless JSON API plus the
// OpenAI-compatible proxy, with no sessions or Inertia frontend.
func Options() laravel.Options {
	return laravel.Options{
		Routes: laravel.Routes{
			API:    routes.API,
			Bare:   routes.Proxy,
			Health: "/up",
		},
		Middleware: func(m *laravel.Middleware, cfg *config.Config) {
			m.Replace(middleware.HandleCORS{
				Paths:          []string{"api/*", "v1/*", "*/v1/*"},
				AllowedOrigins: []string{"http://localhost:5173", "http://127.0.0.1:5173"},
			})
		},
		Drivers:    []db.Driver{postgres.Driver, sqlite.Driver},
		Migrations: migrations.All,
		Schema:     schema.Dumps,
		Seeders:    seeders.All,
		Errors: web.Errors{
			Render: renderError,
		},
		HTTP: func(client *httpclient.Client) *httpclient.Client {
			// Completions can take minutes, and the gateway never follows a
			// provider's redirects.
			return client.
				Timeout(600 * time.Second).
				ConnectTimeout(10 * time.Second).
				CheckRedirect(func(*http.Request, []*http.Request) error {
					return http.ErrUseLastResponse
				})
		},
	}
}

// renderError keeps every error on the wire as {"error": "..."}, which is the
// shape the dashboard expects.
func renderError(r *web.Request, err error) *web.Response {
	var input *web.InputError
	if errors.As(err, &input) {
		details := make([]map[string]any, 0, len(input.Fields))
		for _, field := range input.Fields {
			for _, message := range field.Messages {
				details = append(details, map[string]any{
					"loc":  []string{field.Field},
					"msg":  message,
					"type": "value_error",
				})
			}
		}

		return web.JSON(map[string]any{
			"error":   "validation failed",
			"details": details,
		}).WithStatus(http.StatusUnprocessableEntity)
	}

	var api *apperr.APIError
	if errors.As(err, &api) {
		return web.JSON(map[string]any{"error": api.Message}).WithStatus(api.Status)
	}

	return web.JSON(map[string]any{
		"error": web.PublicMessage(r, err),
	}).WithStatus(web.StatusOf(err))
}
