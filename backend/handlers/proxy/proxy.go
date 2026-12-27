// Package proxy implements the OpenAI-compatible pass-through. The default
// workspace is served at /v1 and every other workspace under /{slug}/v1.
package proxy

import (
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"go.laravel.com/httpclient"
	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
	"app/routestate"
)

var hopByHop = map[string]struct{}{
	"connection":          {},
	"keep-alive":          {},
	"proxy-authenticate":  {},
	"proxy-authorization": {},
	"te":                  {},
	"trailer":             {},
	"transfer-encoding":   {},
	"upgrade":             {},
	"host":                {},
	"content-length":      {},
}

var retryableStatus = map[int]struct{}{
	404: {},
	408: {},
	409: {},
	425: {},
	429: {},
}

func Handle(r *web.Request) *web.Response {
	slug, path, ok := splitProxyPath(r.PathValue("path"))
	if !ok {
		return errorJSON(404, "Not Found")
	}

	body, err := io.ReadAll(r.Body)
	if err != nil {
		body = nil
	}

	started := time.Now()
	request := parseRequestBody(body)
	requested := request.model()
	// One tokenization pass serves target selection and the usage fallback for
	// streamed calls whose upstream omits usage.
	promptTokens, outputTokens := request.tokens()

	workspace, key, denied, err := authenticate(r, r, slug)
	if err != nil {
		return web.Fail(err)
	}
	if denied != nil {
		return reject(r, started, denied, recordInput{modelID: requested})
	}

	workspaceID := "default"
	if workspace != nil {
		workspaceID = workspace.ID
	}
	keyID := ""
	if key != nil {
		keyID = key.ID
	}

	// The workspace switch comes first: a disabled workspace serves nothing.
	if workspace != nil && !workspace.Enabled {
		return reject(r, started, errorJSON(403, "workspace "+quote(workspace.ID)+" is disabled"), recordInput{
			workspaceID: workspace.ID,
			modelID:     requested,
			keyID:       keyID,
		})
	}

	// OpenAI clients discover models before they send a completion.
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		if path == "models" {
			return listModels(r, workspace)
		}
		if strings.HasPrefix(path, "models/") {
			return getModel(r, workspace, strings.TrimPrefix(path, "models/"))
		}
	}

	var enabledProviders, enabledModels map[string]struct{}
	if workspace != nil {
		enabledProviders = make(map[string]struct{}, len(workspace.Providers))
		for _, provider := range workspace.Providers {
			enabledProviders[provider.ID] = struct{}{}
		}
		enabledModels = make(map[string]struct{}, len(workspace.Models))
		for _, item := range workspace.Models {
			enabledModels[item.ID] = struct{}{}
		}
	}

	route, err := resolveRoute(r, workspaceID, requested)
	if err != nil {
		return web.Fail(err)
	}

	var attempts []attempt
	var routeID string
	var routeName string
	var cooldownSeconds int64
	var largestContext int64
	var allTooSmall bool

	if route != nil {
		routeID = route.ID
		catalog, err := modelsByID(r, route.Targets.V)
		if err != nil {
			return web.Fail(err)
		}
		attempts, largestContext, allTooSmall = plan(*route, catalog, promptTokens+outputTokens)
		if len(attempts) == 0 {
			if allTooSmall {
				return reject(r, started, errorJSON(400, fmt.Sprintf(
					"request is about %d tokens but the largest target in route %q holds %d",
					promptTokens+outputTokens, route.Name, largestContext)), recordInput{
					workspaceID: workspaceID,
					modelID:     route.Name,
					routeID:     routeID,
					keyID:       keyID,
				})
			}
			return reject(r, started, errorJSON(400,
				"route "+quote(route.Name)+" has no usable target (rules, missing models or missing provider keys)"), recordInput{
				workspaceID: workspaceID,
				modelID:     route.Name,
				routeID:     routeID,
				keyID:       keyID,
			})
		}
		routeName = route.Name
		cooldownSeconds = route.CooldownSeconds
	} else {
		if requested == "" {
			return reject(r, started, errorJSON(400, "request body has no model"), recordInput{
				workspaceID: workspaceID,
				keyID:       keyID,
			})
		}

		item, err := modelWithProvider(r, requested)
		if err != nil {
			return web.Fail(err)
		}
		if item == nil {
			return reject(r, started, errorJSON(404, "unknown model "+quote(requested)), recordInput{
				workspaceID: workspaceID,
				modelID:     requested,
				keyID:       keyID,
			})
		}

		provider := item.Provider
		if provider == nil {
			return reject(r, started, errorJSON(503, "provider for model "+quote(item.ID)+" is unavailable"), recordInput{
				workspaceID: workspaceID,
				modelID:     item.ID,
				keyID:       keyID,
			})
		}
		if enabledProviders != nil {
			if _, ok := enabledProviders[provider.ID]; !ok {
				return reject(r, started, errorJSON(403,
					"provider "+quote(provider.ID)+" is not enabled in workspace "+quote(workspaceID)), recordInput{
					workspaceID: workspaceID,
					modelID:     item.ID,
					providerID:  provider.ID,
					keyID:       keyID,
				})
			}
		}
		if enabledModels != nil {
			if _, ok := enabledModels[item.ID]; !ok {
				return reject(r, started, errorJSON(403,
					"model "+quote(item.ID)+" is not enabled in workspace "+quote(workspaceID)), recordInput{
					workspaceID: workspaceID,
					modelID:     item.ID,
					providerID:  provider.ID,
					keyID:       keyID,
				})
			}
		}
		if provider.APIKey == nil || *provider.APIKey == "" {
			return reject(r, started, errorJSON(503,
				"provider "+quote(provider.ID)+" has no API key configured"), recordInput{
				workspaceID: workspaceID,
				modelID:     item.ID,
				providerID:  provider.ID,
				keyID:       keyID,
			})
		}

		attempts = []attempt{{
			modelID:     item.ID,
			provider:    *provider,
			inputPrice:  item.InputPrice,
			outputPrice: item.OutputPrice,
			cachedPrice: item.CachedPrice,
		}}
	}

	var lastError *web.Response

	for index, candidate := range attempts {
		headers := upstreamHeaders(r, candidate.provider)
		upstreamURL := strings.TrimRight(candidate.provider.BaseURL, "/") + "/" + path
		if r.URL.RawQuery != "" {
			upstreamURL += "?" + r.URL.RawQuery
		}

		modelID := ""
		if routeID != "" {
			modelID = candidate.modelID
		}
		payload := request.upstream(body, modelID)

		client := httpclient.Headers(headers)
		if len(payload) > 0 {
			client = client.Body(payload, r.Header.Get("content-type"))
		}

		attemptStarted := time.Now()
		upstream, err := client.Stream(r, r.Method, upstreamURL)
		if err != nil {
			log.Printf("proxy: route %q target %q transport error: %v", routeName, candidate.modelID, err)
			if routeID != "" {
				recordAttempt(r, attemptInput{
					routeID:     routeID,
					workspaceID: workspaceID,
					modelID:     candidate.modelID,
					providerID:  candidate.provider.ID,
					status:      0,
					detail:      err.Error(),
					latencyMs:   int(time.Since(attemptStarted).Milliseconds()),
				})
				routestate.CoolDown(routeID, candidate.modelID, cooldownSeconds)
			}
			lastError = errorJSON(502, err.Error())
			continue
		}

		if upstream.StatusCode >= 400 {
			raw, _ := io.ReadAll(upstream.Body)
			upstream.Body.Close()

			// An oversized request says nothing about the target's health, so it
			// never parks the target; it only moves the chain along.
			overflow := contextOverflow(upstream.StatusCode, raw)
			log.Printf("proxy: route %q target %q rejected %d overflow=%v: %s",
				routeName, candidate.modelID, upstream.StatusCode, overflow, truncate(string(raw), 200))
			if routeID != "" {
				recordAttempt(r, attemptInput{
					routeID:     routeID,
					workspaceID: workspaceID,
					modelID:     candidate.modelID,
					providerID:  candidate.provider.ID,
					status:      upstream.StatusCode,
					detail:      string(raw),
					latencyMs:   int(time.Since(attemptStarted).Milliseconds()),
				})
				if retryable(upstream.StatusCode) {
					routestate.CoolDown(routeID, candidate.modelID, cooldownSeconds)
				}
			}
			lastError = &web.Response{
				Status: upstream.StatusCode,
				Header: forwardHeaders(upstream.Header),
				Body:   raw,
			}
			if (!overflow && !retryable(upstream.StatusCode)) || index == len(attempts)-1 {
				response := lastError
				if routeID != "" {
					response = errorJSON(503, fmt.Sprintf("route %s has no available target", quote(routeName)))
				}
				_ = record(r, recordInput{
					providerID:  candidate.provider.ID,
					workspaceID: workspaceID,
					modelID:     candidate.modelID,
					routeID:     routeID,
					keyID:       keyID,
					status:      response.Status,
					latencyMs:   int(time.Since(started).Milliseconds()),
					inputPrice:  candidate.inputPrice,
					outputPrice: candidate.outputPrice,
					cachedPrice: candidate.cachedPrice,
					served:      true,
				})

				return response
			}

			continue
		}

		if routeID != "" {
			routestate.Clear(routeID, candidate.modelID)
		}

		contentType := upstream.Header.Get("Content-Type")
		if strings.Contains(strings.ToLower(contentType), "text/event-stream") {
			usage := newStreamUsage(started)

			response := web.Stream(func(w io.Writer) error {
				defer func() {
					latencyMs := int(time.Since(started).Milliseconds())
					in := recordInput{
						providerID:   candidate.provider.ID,
						workspaceID:  workspaceID,
						modelID:      candidate.modelID,
						routeID:      routeID,
						keyID:        keyID,
						status:       upstream.StatusCode,
						latencyMs:    latencyMs,
						promptTokens: usage.prompt,
						completion:   usage.tokens(),
						cachedTokens: usage.cached,
						inputPrice:   candidate.inputPrice,
						outputPrice:  candidate.outputPrice,
						cachedPrice:  candidate.cachedPrice,
						firstTokenMs: usage.firstTokenMs(),
						tokensPerSec: usage.tokensPerSec(latencyMs),
						served:       true,
					}
					if in.promptTokens == 0 {
						in.promptTokens = promptTokens
					}
					// Schedule before closing: a client hang-up on the last
					// chunk still records the call.
					r.Background(func(ctx context.Context) error {
						return record(ctx, in)
					})
					upstream.Body.Close()
				}()

				buffer := make([]byte, 32*1024)
				for {
					read, readErr := upstream.Body.Read(buffer)
					if read > 0 {
						usage.feed(buffer[:read])
						if _, writeErr := w.Write(buffer[:read]); writeErr != nil {
							return writeErr
						}
					}
					if readErr == io.EOF {
						return nil
					}
					if readErr != nil {
						return readErr
					}
				}
			}).WithStatus(upstream.StatusCode)

			copyHeaders(response, upstream.Header)

			return response
		}

		raw, _ := io.ReadAll(upstream.Body)
		upstream.Body.Close()

		prompt, completion, cached := tokenUsage(raw, contentType)
		latencyMs := int(time.Since(started).Milliseconds())
		rate := 0.0
		if completion > 0 && latencyMs > 0 {
			rate = float64(completion) * 1000 / float64(latencyMs)
		}

		_ = record(r, recordInput{
			providerID:   candidate.provider.ID,
			workspaceID:  workspaceID,
			modelID:      candidate.modelID,
			routeID:      routeID,
			keyID:        keyID,
			status:       upstream.StatusCode,
			latencyMs:    latencyMs,
			promptTokens: prompt,
			completion:   completion,
			cachedTokens: cached,
			inputPrice:   candidate.inputPrice,
			outputPrice:  candidate.outputPrice,
			cachedPrice:  candidate.cachedPrice,
			tokensPerSec: rate,
			served:       true,
		})

		return &web.Response{
			Status: upstream.StatusCode,
			Header: forwardHeaders(upstream.Header),
			Body:   raw,
		}
	}

	last := attempts[len(attempts)-1]
	finalStatus := 502
	if routeID != "" {
		finalStatus = 503
	}
	_ = record(r, recordInput{
		providerID:  last.provider.ID,
		workspaceID: workspaceID,
		modelID:     last.modelID,
		routeID:     routeID,
		keyID:       keyID,
		status:      finalStatus,
		latencyMs:   int(time.Since(started).Milliseconds()),
		inputPrice:  last.inputPrice,
		outputPrice: last.outputPrice,
		cachedPrice: last.cachedPrice,
		served:      true,
	})

	if routeID != "" {
		return errorJSON(503, fmt.Sprintf("route %s has no available target", quote(routeName)))
	}
	if lastError != nil {
		return lastError
	}

	return errorJSON(502, "no upstream could be reached")
}

func upstreamHeaders(r *web.Request, provider models.Provider) map[string]string {
	headers := make(map[string]string, 3+len(provider.ExtraHeaders.V))
	for _, name := range []string{"content-type", "accept"} {
		if value := r.Header.Get(name); value != "" {
			headers[name] = value
		}
	}
	for key, value := range provider.ExtraHeaders.V {
		headers[key] = value
	}
	if provider.APIKey != nil && *provider.APIKey != "" {
		headers[provider.AuthHeader] = provider.AuthPrefix + *provider.APIKey
	}

	return headers
}

func forwardHeaders(source http.Header) http.Header {
	headers := make(http.Header, len(source))
	for key, values := range source {
		if _, skip := hopByHop[strings.ToLower(key)]; skip {
			continue
		}
		headers[key] = append([]string(nil), values...)
	}

	return headers
}

func copyHeaders(response *web.Response, source http.Header) {
	if response.Header == nil {
		response.Header = make(http.Header, len(source))
	}
	for key, values := range source {
		if _, skip := hopByHop[strings.ToLower(key)]; skip {
			continue
		}
		response.Header[key] = append([]string(nil), values...)
	}
}

func retryable(status int) bool {
	if status >= 500 {
		return true
	}
	_, ok := retryableStatus[status]

	return ok
}

// contextOverflow reports whether an upstream rejection is about the request
// exceeding the target's context window. The markers are deliberately narrow:
// only an oversized request should advance the chain, never a malformed one.
func contextOverflow(status int, body []byte) bool {
	switch status {
	case 400, 413, 422:
	default:
		return false
	}

	message := strings.ToLower(string(body))
	for _, marker := range []string{
		"context_length_exceeded",
		"context length",
		"context window",
		"maximum context",
		"prompt is too long",
		"too many tokens",
		"reduce the length of the messages",
		"input is too long",
		"exceeds the maximum",
		"token limit",
	} {
		if strings.Contains(message, marker) {
			return true
		}
	}

	return false
}

func resolveRoute(ctx context.Context, workspaceID, name string) (*models.SmartRoute, error) {
	if name == "" {
		return nil, nil
	}

	route, err := model.Query[models.SmartRoute]().
		WhereEq("workspace_id", workspaceID).
		WhereEq("enabled", true).
		WhereEq("name", name).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &route, nil
}

func modelWithProvider(ctx context.Context, id string) (*models.Model, error) {
	item, err := model.Query[models.Model]().
		With("provider").
		WhereEq("id", id).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &item, nil
}

func modelsByID(ctx context.Context, ids []string) (map[string]models.Model, error) {
	catalog := make(map[string]models.Model, len(ids))
	if len(ids) == 0 {
		return catalog, nil
	}

	items, err := model.Query[models.Model]().
		With("provider").
		WhereIn("id", ids).
		Get(ctx)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		catalog[item.ID] = item
	}

	return catalog, nil
}

func listModels(r *web.Request, workspace *models.Workspace) *web.Response {
	var items []models.Model
	if workspace == nil {
		found, err := model.Query[models.Model]().OrderBy("id").Get(r)
		if err != nil {
			return web.Fail(err)
		}
		items = found
	} else {
		items = append(items, workspace.Models...)
		sort.Slice(items, func(i, j int) bool { return items[i].ID < items[j].ID })
	}

	data := make([]map[string]any, 0, len(items))
	for _, item := range items {
		data = append(data, modelObject(item.ID, item.CreatedAt, item.ProviderID))
	}

	if workspace != nil {
		routes := append([]models.SmartRoute(nil), workspace.Routes...)
		sort.Slice(routes, func(i, j int) bool { return routes[i].Name < routes[j].Name })
		for _, route := range routes {
			if route.Enabled {
				data = append(data, modelObject(route.Name, route.CreatedAt, "route"))
			}
		}
	}

	return web.JSON(map[string]any{"object": "list", "data": data})
}

func getModel(r *web.Request, workspace *models.Workspace, modelID string) *web.Response {
	item, err := modelWithProvider(r, modelID)
	if err != nil {
		return web.Fail(err)
	}

	if item != nil && (workspace == nil || containsModel(workspace.Models, item.ID)) {
		return web.JSON(modelObject(item.ID, item.CreatedAt, item.ProviderID))
	}

	if workspace != nil {
		route, err := resolveRoute(r, workspace.ID, modelID)
		if err != nil {
			return web.Fail(err)
		}
		if route != nil {
			return web.JSON(modelObject(route.Name, route.CreatedAt, "route"))
		}
	}

	return errorJSON(404, "unknown model "+quote(modelID))
}

func containsModel(items []models.Model, id string) bool {
	for _, item := range items {
		if item.ID == id {
			return true
		}
	}

	return false
}

// splitProxyPath separates the default workspace's /v1/... path from a named
// workspace's /{slug}/v1/... path.
func splitProxyPath(raw string) (slug, path string, ok bool) {
	raw = strings.Trim(strings.TrimSpace(raw), "/")

	if raw == "" || raw == "v1" {
		return "", "", false
	}
	if strings.HasPrefix(raw, "v1/") {
		return "", strings.TrimPrefix(raw, "v1/"), true
	}

	first, rest, found := strings.Cut(raw, "/")
	if !found || !strings.HasPrefix(rest, "v1/") {
		return "", "", false
	}

	return first, strings.TrimPrefix(rest, "v1/"), true
}

func modelObject(id string, created time.Time, owner string) map[string]any {
	epoch := int64(0)
	if !created.IsZero() {
		epoch = created.Unix()
	}

	return map[string]any{
		"id":       id,
		"object":   "model",
		"created":  epoch,
		"owned_by": owner,
	}
}
