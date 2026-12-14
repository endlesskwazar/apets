package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"
	"go.laravel.com/web"

	"app/handlers/proxy"
)

// Proxy registers the OpenAI-compatible gateway outside /api. The default
// workspace is served at /v1 and named workspaces under /{slug}/v1.
//
// A single catch-all is registered because Go's router refuses two patterns
// that can both match "/v1/v1/...". The handler splits the path itself.
func Proxy(route *routing.Router, cfg *config.Config) {
	// The framework's defaults are web-form guards, not LLM request limits:
	// 1000 JSON members (a 99-tool catalogue is already ~2800) and a 2 MiB
	// body (a 1M-token prompt is ~4 MiB before images). Give the proxy room
	// for long contexts and tool schemas, with a byte cap so a single
	// request can't exhaust the gateway's memory.
	route.Any("/{path...}", proxy.Handle).
		Limits(web.Limits{
			Body:    128 << 20,
			Uploads: 512 << 20,
			Fields:  web.NoLimit,
			Files:   web.NoLimit,
		}).
		Timeout(0)
}
