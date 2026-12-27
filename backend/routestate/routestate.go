// Package routestate keeps the proxy's per-worker smart-routing runtime state:
// target cooldowns and round-robin cursors. State is intentionally in-process,
// so a restart clears cooldowns and resets cursors.
package routestate

import (
	"sync"
	"time"
)

// State is a point-in-time copy of the active runtime state. Cooldowns is
// keyed by route id, then target model id; RoundRobin is keyed by route id and
// holds the rotation counter used to pick the next starting target.
type State struct {
	Cooldowns  map[string]map[string]time.Time
	RoundRobin map[string]int
}

type store struct {
	mu         sync.Mutex
	cooldowns  map[string]map[string]time.Time
	roundRobin map[string]int
	now        func() time.Time
}

func newStore() *store {
	return &store{
		cooldowns:  map[string]map[string]time.Time{},
		roundRobin: map[string]int{},
		now:        time.Now,
	}
}

var defaultStore = newStore()

// Cooling reports whether a route target is in an active cooldown. Expired
// entries are dropped as they are read.
func Cooling(routeID, modelID string) bool {
	return defaultStore.cooling(routeID, modelID)
}

func (s *store) cooling(routeID, modelID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	targets, ok := s.cooldowns[routeID]
	if !ok {
		return false
	}
	until, ok := targets[modelID]
	if !ok {
		return false
	}
	if !until.After(s.now()) {
		delete(targets, modelID)
		if len(targets) == 0 {
			delete(s.cooldowns, routeID)
		}

		return false
	}

	return true
}

// CoolDown places a target in cooldown for the given number of seconds. A
// non-positive duration is a no-op.
func CoolDown(routeID, modelID string, seconds int64) {
	defaultStore.coolDown(routeID, modelID, seconds)
}

func (s *store) coolDown(routeID, modelID string, seconds int64) {
	if seconds <= 0 {
		return
	}

	s.mu.Lock()
	targets := s.cooldowns[routeID]
	if targets == nil {
		targets = map[string]time.Time{}
		s.cooldowns[routeID] = targets
	}
	targets[modelID] = s.now().Add(time.Duration(seconds) * time.Second)
	s.mu.Unlock()
}

// Clear removes a target's cooldown entry, for example after it serves a call
// again.
func Clear(routeID, modelID string) {
	defaultStore.clear(routeID, modelID)
}

func (s *store) clear(routeID, modelID string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	targets, ok := s.cooldowns[routeID]
	if !ok {
		return
	}
	delete(targets, modelID)
	if len(targets) == 0 {
		delete(s.cooldowns, routeID)
	}
}

// Advance returns the current round-robin offset for a chain of the given
// length and moves the cursor to the next position. A non-positive length is
// treated as offset 0 without advancing the cursor.
func Advance(routeID string, size int) int {
	return defaultStore.advance(routeID, size)
}

func (s *store) advance(routeID string, size int) int {
	if size <= 0 {
		return 0
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	offset := s.roundRobin[routeID] % size
	s.roundRobin[routeID] = offset + 1

	return offset
}

// Snapshot returns active cooldowns (dropping expired entries) and a copy of
// every round-robin counter.
func Snapshot() State {
	return defaultStore.snapshot()
}

func (s *store) snapshot() State {
	s.mu.Lock()
	defer s.mu.Unlock()

	now := s.now()
	cooldowns := make(map[string]map[string]time.Time, len(s.cooldowns))
	for routeID, targets := range s.cooldowns {
		active := make(map[string]time.Time, len(targets))
		for modelID, until := range targets {
			if !until.After(now) {
				continue
			}
			active[modelID] = until
		}
		if len(active) == 0 {
			delete(s.cooldowns, routeID)
			continue
		}
		cooldowns[routeID] = active
	}

	roundRobin := make(map[string]int, len(s.roundRobin))
	for routeID, counter := range s.roundRobin {
		roundRobin[routeID] = counter
	}

	return State{Cooldowns: cooldowns, RoundRobin: roundRobin}
}

// Reset clears all runtime state. Tests use it between cases; it is also safe
// to call at process startup.
func Reset() {
	defaultStore.reset()
}

func (s *store) reset() {
	s.mu.Lock()
	s.cooldowns = map[string]map[string]time.Time{}
	s.roundRobin = map[string]int{}
	s.mu.Unlock()
}
