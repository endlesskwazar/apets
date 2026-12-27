package proxy

import (
	"context"
	"log"
	"time"

	"go.laravel.com/date"
	"go.laravel.com/db"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
	"app/services"
)

type recordInput struct {
	providerID   string
	workspaceID  string
	modelID      string
	routeID      string
	keyID        string
	status       int
	latencyMs    int
	firstTokenMs int
	promptTokens int
	completion   int
	cachedTokens int
	inputPrice   float64
	outputPrice  float64
	cachedPrice  float64
	tokensPerSec float64
	served       bool
}

// record writes one call to request_logs and rolls it into usage_daily. A
// rejection is logged and counted too, but no provider or model served it.
func record(ctx context.Context, in recordInput) error {
	cached := min(max(in.cachedTokens, 0), in.promptTokens)
	effectiveCached := in.cachedPrice
	if effectiveCached <= 0 {
		effectiveCached = in.inputPrice
	}
	cost := (float64(in.promptTokens-cached)*in.inputPrice +
		float64(cached)*effectiveCached +
		float64(in.completion)*in.outputPrice) / 1_000_000

	tokens := in.promptTokens + in.completion
	firstTokenMs := max(0, in.firstTokenMs)
	tokensPerSec := max(0.0, in.tokensPerSec)
	day := date.Of(time.Now().UTC())

	var routeID *string
	if in.routeID != "" {
		value := truncate(in.routeID, 32)
		routeID = &value
	}

	entry := models.RequestLog{
		ID:           services.NewID(),
		ModelID:      truncate(in.modelID, 128),
		ProviderID:   in.providerID,
		WorkspaceID:  in.workspaceID,
		RouteID:      routeID,
		Status:       int64(in.status),
		LatencyMs:    int64(in.latencyMs),
		FirstTokenMs: int64(firstTokenMs),
		Tokens:       int64(tokens),
		CachedTokens: int64(cached),
		TokensPerSec: tokensPerSec,
		Cost:         cost,
	}

	return db.Transaction(ctx, func(ctx context.Context) error {
		if err := model.Create(ctx, &entry); err != nil {
			return err
		}

		if _, err := db.Table("usage_daily").InsertOrIgnore(ctx, db.Values{
			"day":                  day,
			"requests":             0,
			"tokens":               0,
			"spend":                0.0,
			"latency_sum":          0,
			"latency_count":        0,
			"first_token_sum":      0,
			"first_token_count":    0,
			"tokens_per_sec_sum":   0.0,
			"tokens_per_sec_count": 0,
		}); err != nil {
			return err
		}

		if _, err := db.Table("usage_daily").WhereEq("day", day).Update(ctx, db.Values{
			"requests":             db.Raw("requests + 1"),
			"tokens":               db.Raw("tokens + ?", tokens),
			"spend":                db.Raw("spend + ?", cost),
			"latency_sum":          db.Raw("latency_sum + ?", in.latencyMs),
			"latency_count":        db.Raw("latency_count + 1"),
			"first_token_sum":      db.Raw("first_token_sum + ?", firstTokenMs),
			"first_token_count":    db.Raw("first_token_count + ?", boolInt(firstTokenMs > 0)),
			"tokens_per_sec_sum":   db.Raw("tokens_per_sec_sum + ?", tokensPerSec),
			"tokens_per_sec_count": db.Raw("tokens_per_sec_count + ?", boolInt(tokensPerSec > 0)),
		}); err != nil {
			return err
		}

		if !in.served {
			return nil
		}

		if in.providerID != "" {
			if _, err := db.Table("providers").WhereEq("id", in.providerID).Update(ctx, db.Values{
				"requests_24h": db.Raw("requests_24h + 1"),
			}); err != nil {
				return err
			}
		}

		if in.modelID != "" {
			values := db.Values{"requests_24h": db.Raw("requests_24h + 1")}
			if in.routeID != "" {
				values["routed_requests_24h"] = db.Raw("routed_requests_24h + 1")
			}
			if _, err := db.Table("models").WhereEq("id", in.modelID).Update(ctx, values); err != nil {
				return err
			}
		}

		if in.routeID != "" {
			if _, err := db.Table("routes").WhereEq("id", in.routeID).Update(ctx, db.Values{
				"requests_24h": db.Raw("requests_24h + 1"),
			}); err != nil {
				return err
			}
		}

		if in.keyID != "" {
			if _, err := db.Table("api_keys").WhereEq("id", in.keyID).Update(ctx, db.Values{
				"requests_24h": db.Raw("requests_24h + 1"),
				"last_used_at": time.Now().UTC(),
			}); err != nil {
				return err
			}
		}

		if in.workspaceID != "" {
			if _, err := db.Table("workspaces").WhereEq("id", in.workspaceID).Update(ctx, db.Values{
				"requests_24h": db.Raw("requests_24h + 1"),
				"spend_month":  db.Raw("spend_month + ?", cost),
			}); err != nil {
				return err
			}
		}

		return nil
	})
}

type attemptInput struct {
	routeID     string
	workspaceID string
	modelID     string
	providerID  string
	status      int
	detail      string
	latencyMs   int
}

// recordAttempt persists one failed smart-route attempt. Persistence failures
// are logged and never interrupt failover or the client response.
func recordAttempt(ctx context.Context, in attemptInput) {
	entry := models.RouteAttempt{
		ID:          services.NewID(),
		CreatedAt:   time.Now().UTC(),
		RouteID:     truncate(in.routeID, 32),
		WorkspaceID: in.workspaceID,
		ModelID:     truncate(in.modelID, 128),
		ProviderID:  in.providerID,
		Status:      int64(in.status),
		Error:       truncate(in.detail, 1000),
		LatencyMs:   int64(max(0, in.latencyMs)),
	}
	if err := model.Create(ctx, &entry); err != nil {
		log.Printf("proxy: route %q target %q attempt record failed: %v", in.routeID, in.modelID, err)
	}
}

// reject answers without reaching an upstream, and still logs the call.
func reject(r *web.Request, started time.Time, response *web.Response, in recordInput) *web.Response {
	in.status = response.Status
	in.latencyMs = int(time.Since(started).Milliseconds())
	in.served = false
	r.Background(func(ctx context.Context) error {
		return record(ctx, in)
	})

	return response
}

func boolInt(value bool) int {
	if value {
		return 1
	}

	return 0
}

func truncate(value string, length int) string {
	if len(value) <= length {
		return value
	}

	return value[:length]
}
