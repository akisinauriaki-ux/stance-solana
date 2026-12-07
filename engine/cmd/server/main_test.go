package main

import "testing"

func TestEnvOr(t *testing.T) {
	t.Setenv("STANCE_TEST_KEY", "custom-val")
	if got := envOr("STANCE_TEST_KEY", "fallback"); got != "custom-val" {
		t.Fatalf("expected custom-val, got %q", got)
	}
	if got := envOr("STANCE_UNSET_KEY_XYZ", "fallback"); got != "fallback" {
		t.Fatalf("expected fallback, got %q", got)
	}
}
