package routestate

import (
	"testing"
	"time"
)

func TestCooldownLifecycleAndSnapshot(t *testing.T) {
	now := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	previous := defaultStore.now
	defaultStore.now = func() time.Time { return now }
	t.Cleanup(func() {
		defaultStore.now = previous
		Reset()
	})
	Reset()

	CoolDown("route-a", "model-1", 30)
	if !Cooling("route-a", "model-1") {
		t.Fatal("target should be cooling")
	}
	if Cooling("route-a", "model-2") {
		t.Fatal("unrelated target should not be cooling")
	}

	snapshot := Snapshot()
	until, ok := snapshot.Cooldowns["route-a"]["model-1"]
	if !ok || !until.Equal(now.Add(30*time.Second)) {
		t.Fatalf("cooldown expiry = %v (ok=%v), want %v", until, ok, now.Add(30*time.Second))
	}

	now = now.Add(31 * time.Second)
	if Cooling("route-a", "model-1") {
		t.Fatal("expired cooldown should not be active")
	}
	snapshot = Snapshot()
	if len(snapshot.Cooldowns) != 0 {
		t.Fatalf("expired cooldown still in snapshot: %#v", snapshot.Cooldowns)
	}

	CoolDown("route-a", "model-1", 30)
	Clear("route-a", "model-1")
	if Cooling("route-a", "model-1") {
		t.Fatal("cleared cooldown should not be active")
	}
}

func TestRoundRobinCursorAdvancesAndResets(t *testing.T) {
	Reset()
	t.Cleanup(Reset)

	if got := Advance("route-rr", 3); got != 0 {
		t.Fatalf("first offset = %d, want 0", got)
	}
	if got := Advance("route-rr", 3); got != 1 {
		t.Fatalf("second offset = %d, want 1", got)
	}
	if got := Advance("route-rr", 3); got != 2 {
		t.Fatalf("third offset = %d, want 2", got)
	}
	if got := Advance("route-rr", 3); got != 0 {
		t.Fatalf("fourth offset = %d, want 0", got)
	}
	if got := Snapshot().RoundRobin["route-rr"]; got != 1 {
		t.Fatalf("counter = %d, want 1", got)
	}

	Reset()
	if got := Snapshot().RoundRobin["route-rr"]; got != 0 {
		t.Fatalf("counter after reset = %d, want 0", got)
	}
}
