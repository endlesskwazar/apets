// Package upstream talks to a provider outside the proxy: right now just
// GET {baseUrl}/models for the dashboard's model picker.
package upstream

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"go.laravel.com/httpclient"

	"app/capabilities"
	apperr "app/errors"
	"app/models"
)

// Model is one catalog entry as the picker expects it.
type Model struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Context      int64    `json:"context"`
	InputPrice   float64  `json:"inputPrice"`
	OutputPrice  float64  `json:"outputPrice"`
	CachedPrice  float64  `json:"cachedPrice"`
	Capabilities []string `json:"capabilities"`
}

const (
	maxContext = 10_000_000
	maxPrice   = 10_000.0
)

// Fetch lists the provider's models. Errors carry a readable reason.
func Fetch(ctx context.Context, provider models.Provider) ([]Model, error) {
	if provider.APIKey == nil || *provider.APIKey == "" {
		return nil, apperr.New(409, fmt.Sprintf(
			"%s has no API key yet — add one before browsing its models", provider.Name,
		))
	}

	url := strings.TrimRight(provider.BaseURL, "/") + "/models"

	headers := map[string]string{"accept": "application/json"}
	for key, value := range provider.ExtraHeaders.V {
		headers[key] = value
	}
	headers[provider.AuthHeader] = provider.AuthPrefix + *provider.APIKey

	response, err := httpclient.Headers(headers).
		Timeout(20*time.Second).
		ConnectTimeout(8*time.Second).
		Get(ctx, url)
	if err != nil {
		var connection *httpclient.ConnectionError
		if errors.As(err, &connection) && connection.Timeout() {
			return nil, apperr.New(504, fmt.Sprintf("%s did not answer in time (%s)", provider.Name, url))
		}

		return nil, apperr.New(502, fmt.Sprintf("could not reach %s: %v", provider.Name, err))
	}

	if response.Status >= 400 {
		return nil, apperr.New(502, fmt.Sprintf(
			"%s returned %d%s", provider.Name, response.Status, errorDetail(response.Body),
		))
	}

	var payload any
	if err := json.Unmarshal(response.Body, &payload); err != nil {
		return nil, apperr.New(502, fmt.Sprintf("%s did not return JSON from %s", provider.Name, url))
	}

	return ParseCatalog(payload), nil
}

// ParseCatalog normalises whatever a provider calls a model list.
func ParseCatalog(payload any) []Model {
	var raw any
	if object, ok := payload.(map[string]any); ok {
		raw = first(object, "data", "models", "result")
	} else {
		raw = payload
	}

	list, ok := raw.([]any)
	if !ok {
		return []Model{}
	}

	entries := make(map[string]Model, len(list))
	order := make([]string, 0, len(list))
	for _, item := range list {
		entry, ok := parseEntry(item)
		if !ok {
			continue
		}
		if _, seen := entries[entry.ID]; seen {
			continue
		}
		entries[entry.ID] = entry
		order = append(order, entry.ID)
	}

	sort.Slice(order, func(i, j int) bool {
		return strings.ToLower(order[i]) < strings.ToLower(order[j])
	})

	out := make([]Model, 0, len(order))
	for _, id := range order {
		out = append(out, entries[id])
	}

	return out
}

func parseEntry(raw any) (Model, bool) {
	object, ok := raw.(map[string]any)
	if !ok {
		return Model{}, false
	}

	id, ok := first(object, "id", "model", "name").(string)
	if !ok {
		return Model{}, false
	}
	id = strings.TrimSpace(strings.TrimPrefix(id, "models/"))
	if id == "" {
		return Model{}, false
	}

	name, ok := first(object, "display_name", "displayName").(string)
	if !ok || strings.TrimSpace(name) == "" {
		name = id
	}
	if len(name) > 128 {
		name = name[:128]
	}

	inputPrice, outputPrice := prices(object)

	return Model{
		ID:           id,
		Name:         strings.TrimSpace(name),
		Context:      contextWindow(object),
		InputPrice:   inputPrice,
		OutputPrice:  outputPrice,
		CachedPrice:  cachedPrice(object),
		Capabilities: capabilities.Normalise(tags(object)),
	}, true
}

func first(payload map[string]any, keys ...string) any {
	for _, key := range keys {
		value, ok := payload[key]
		if ok && value != nil && value != "" {
			return value
		}
	}

	return nil
}

func nested(payload map[string]any, path string) any {
	var current any = payload
	for _, part := range strings.Split(path, ".") {
		object, ok := current.(map[string]any)
		if !ok {
			return nil
		}
		current = object[part]
	}

	return current
}

func number(value any) (float64, bool) {
	switch typed := value.(type) {
	case bool:
		return 0, false
	case float64:
		return typed, true
	case json.Number:
		parsed, err := typed.Float64()

		return parsed, err == nil
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		if err != nil {
			return 0, false
		}

		return parsed, true
	}

	return 0, false
}

func contextWindow(payload map[string]any) int64 {
	raw := first(payload, "context_length", "context_window", "max_context_length", "max_input_tokens")
	if raw == nil {
		raw = or(
			nested(payload, "top_provider.context_length"),
			nested(payload, "limits.context"),
			nested(payload, "metadata.context_length"),
			nested(payload, "metadata.max_tokens"),
		)
	}

	value, ok := number(raw)
	if !ok || value <= 0 {
		return 0
	}
	if value > maxContext {
		value = maxContext
	}

	return int64(value)
}

func prices(payload map[string]any) (float64, float64) {
	inputPrice := price(payload, false,
		"input_price_per_1m",
		"inputPricePer1m",
		"metadata.pricing.input_tokens",
	)
	outputPrice := price(payload, false,
		"output_price_per_1m",
		"outputPricePer1m",
		"metadata.pricing.output_tokens",
	)
	if inputPrice == 0 {
		inputPrice = price(payload, true, "pricing.prompt", "pricing.input")
	}
	if outputPrice == 0 {
		outputPrice = price(payload, true, "pricing.completion", "pricing.output")
	}

	return inputPrice, outputPrice
}

func cachedPrice(payload map[string]any) float64 {
	value := price(payload, false,
		"cached_input_price_per_1m",
		"cache_read_price_per_1m",
		"metadata.pricing.cache_read_tokens",
		"metadata.pricing.cached_input_tokens",
	)
	if value == 0 {
		value = price(payload, true,
			"pricing.input_cache_read",
			"pricing.cache_read",
			"pricing.cached_input",
		)
	}

	return value
}

// price returns the first usable positive price among paths. A per-token
// price is converted to USD per 1M tokens.
func price(payload map[string]any, perToken bool, paths ...string) float64 {
	for _, path := range paths {
		var raw any
		if strings.Contains(path, ".") {
			raw = nested(payload, path)
		} else {
			raw = payload[path]
		}

		value, ok := number(raw)
		if !ok || value <= 0 {
			continue
		}
		if perToken {
			value *= 1_000_000
		}
		if value > maxPrice {
			value = maxPrice
		}

		return round6(value)
	}

	return 0
}

func tags(payload map[string]any) []string {
	candidates := []any{
		payload["tags"],
		payload["capabilities"],
		payload["supported_parameters"],
		nested(payload, "metadata.tags"),
	}
	for _, candidate := range candidates {
		list, ok := candidate.([]any)
		if !ok {
			continue
		}
		out := make([]string, 0, len(list))
		for _, item := range list {
			if tag, ok := item.(string); ok {
				out = append(out, tag)
			}
		}

		return out
	}

	return nil
}

func errorDetail(body []byte) string {
	var text string
	var payload any
	if json.Unmarshal(body, &payload) == nil {
		if object, ok := payload.(map[string]any); ok {
			if candidate, ok := object["error"].(string); ok {
				text = candidate
			} else if nestedError, ok := object["error"].(map[string]any); ok {
				if message, ok := nestedError["message"].(string); ok {
					text = message
				}
			}
			if strings.TrimSpace(text) == "" {
				if detail, ok := object["detail"].(string); ok {
					text = detail
				}
			}
			if strings.TrimSpace(text) == "" {
				if message, ok := object["message"].(string); ok {
					text = message
				}
			}
		}
	}
	if strings.TrimSpace(text) == "" {
		text = string(body)
	}

	text = strings.Join(strings.Fields(text), " ")
	if text == "" {
		return ""
	}
	if len(text) > 200 {
		text = text[:200]
	}

	return ": " + text
}

func or(values ...any) any {
	for _, value := range values {
		if value != nil {
			return value
		}
	}

	return nil
}

func round6(value float64) float64 {
	return float64(int64(value*1_000_000+0.5)) / 1_000_000
}
