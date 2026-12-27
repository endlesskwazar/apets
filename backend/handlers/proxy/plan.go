package proxy

import (
	"app/models"
	"app/routestate"
)

type attempt struct {
	modelID         string
	provider        models.Provider
	inputPrice      float64
	outputPrice     float64
	cachedPrice     float64
	cooldownSeconds int64
}

// plan returns the ordered targets after rules, round-robin, cooldowns and
// prompt fit. footprint is the estimated prompt plus reserved output tokens.
// largestContext and allTooSmall describe a chain that was emptied by the fit
// check, so the caller can explain the exhaustion. Workspace enablement is
// deliberately not consulted: a route is its own access path.
func plan(route models.SmartRoute, catalog map[string]models.Model, footprint int) (attempts []attempt, largestContext int64, allTooSmall bool) {
	chain := make([]models.Model, 0, len(route.Targets.V))
	for _, id := range route.Targets.V {
		if item, ok := catalog[id]; ok {
			chain = append(chain, item)
		}
	}

	rules := route.Rules.V
	limits := rules.TargetContext
	if len(rules.RequireCapabilities) > 0 || rules.MinContext > 0 {
		filtered := make([]models.Model, 0, len(chain))
		for _, item := range chain {
			if effectiveContext(item, limits) < rules.MinContext {
				continue
			}
			if !hasCapabilities(item, rules.RequireCapabilities) {
				continue
			}
			filtered = append(filtered, item)
		}
		chain = filtered
	}

	// A target without a key cannot serve anything; leave it out of the plan.
	usable := make([]models.Model, 0, len(chain))
	for _, item := range chain {
		if item.Provider != nil && item.Provider.APIKey != nil && *item.Provider.APIKey != "" {
			usable = append(usable, item)
		}
	}
	chain = usable
	if len(chain) == 0 {
		return nil, 0, false
	}

	// A context of 0 means the catalog never learned the window; keeping such a
	// target is safer than turning a missing field into a routing outage.
	fits := make([]models.Model, 0, len(chain))
	skippedForFit := false
	for _, item := range chain {
		window := effectiveContext(item, limits)
		if window > largestContext {
			largestContext = window
		}
		if footprint > 0 && window > 0 && int64(footprint) > window {
			skippedForFit = true
			continue
		}
		fits = append(fits, item)
	}
	if len(fits) == 0 && skippedForFit {
		return nil, largestContext, true
	}
	chain = fits

	if route.Strategy == "round_robin" && len(chain) > 1 {
		offset := routestate.Advance(route.ID, len(chain))

		chain = append(chain[offset:], chain[:offset]...)
	}

	fresh := make([]models.Model, 0, len(chain))
	for _, item := range chain {
		if !routestate.Cooling(route.ID, item.ID) {
			fresh = append(fresh, item)
		}
	}
	ordered := fresh
	// Everything cooling means the failures are older than the traffic; try
	// the chain anyway rather than failing outright.
	if len(ordered) == 0 {
		ordered = chain
	}

	attempts = make([]attempt, 0, len(ordered))
	for _, item := range ordered {
		cooldownSeconds := route.CooldownSeconds
		if override, ok := rules.TargetCooldown[item.ID]; ok {
			cooldownSeconds = override
		}
		attempts = append(attempts, attempt{
			modelID:         item.ID,
			provider:        *item.Provider,
			inputPrice:      item.InputPrice,
			outputPrice:     item.OutputPrice,
			cachedPrice:     item.CachedPrice,
			cooldownSeconds: cooldownSeconds,
		})
	}

	return attempts, largestContext, false
}

// effectiveContext is the smaller known value of the catalog window and the
// route's cap for that target. A cap narrows a target; it never raises it.
func effectiveContext(item models.Model, limits map[string]int64) int64 {
	limit, capped := limits[item.ID]
	if !capped || limit <= 0 {
		return item.Context
	}
	if item.Context <= 0 || limit < item.Context {
		return limit
	}

	return item.Context
}

func hasCapabilities(item models.Model, required []string) bool {
	if len(required) == 0 {
		return true
	}

	present := make(map[string]struct{}, len(item.Capabilities.V))
	for _, capability := range item.Capabilities.V {
		present[capability] = struct{}{}
	}
	for _, capability := range required {
		if _, ok := present[capability]; !ok {
			return false
		}
	}

	return true
}
