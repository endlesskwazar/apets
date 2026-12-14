// Package query parses the handful of integer query parameters the API
// accepts, with messages the dashboard can show verbatim.
package query

import (
	"fmt"
	"strconv"

	"go.laravel.com/web"

	apperr "app/errors"
)

func Int(r *web.Request, name string, fallback, minimum int, maximum int) (int, error) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return fallback, nil
	}

	value, err := strconv.Atoi(raw)
	if err != nil {
		return 0, apperr.New(400, name+" must be an integer")
	}
	if value < minimum {
		return 0, apperr.New(400, fmt.Sprintf("%s must be >= %d", name, minimum))
	}
	if maximum > 0 && value > maximum {
		return 0, apperr.New(400, fmt.Sprintf("%s must be <= %d", name, maximum))
	}

	return value, nil
}
