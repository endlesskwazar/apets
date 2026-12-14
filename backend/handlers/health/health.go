package health

import (
	"go.laravel.com/db"
	"go.laravel.com/web"
)

// Show answers GET /api/health with the database dialect, or 503 when the
// connection is unusable.
func Show(r *web.Request) *web.Response {
	connection := db.From(r)

	var one int
	if err := connection.QueryRowContext(r, "SELECT 1").Scan(&one); err != nil {
		return web.JSON(map[string]any{
			"ok":       false,
			"database": connection.Dialect().String(),
			"error":    err.Error(),
		}).WithStatus(503)
	}

	return web.JSON(map[string]any{
		"ok":       true,
		"database": connection.Dialect().String(),
	})
}
