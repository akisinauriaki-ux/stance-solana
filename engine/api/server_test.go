package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"stance-engine/pmamm"
)

type fakeFetcher struct {
	fail atomic.Bool
}

func (f *fakeFetcher) FetchSlot(_ context.Context) (uint64, error) {
	if f.fail.Load() {
		return 0, errors.New("rpc 429")
	}
	return 530209999, nil
}

func (f *fakeFetcher) FetchPythPriceV2(_ context.Context, acct string) (*pmamm.PythPrice, error) {
	if f.fail.Load() {
		return nil, errors.New("rpc 429")
	}
	if acct == pmamm.PythBtcUsdAccount {
		return &pmamm.PythPrice{PriceE6: 48_450_000_000, PublishTime: 1796635000}, nil
	}
	return &pmamm.PythPrice{PriceE6: 62_800_000, PublishTime: 1796635000}, nil
}

func (f *fakeFetcher) FetchLiveSnapshot(_ context.Context, mKey, pKey string) (*pmamm.LiveSnapshot, error) {
	if f.fail.Load() {
		return nil, errors.New("rpc 429")
	}
	return &pmamm.LiveSnapshot{
		MarketPubkey:       mKey,
		PoolPubkey:         pKey,
		MarketID:           42,
		Title:              "Live Mock pm-AMM Market",
		ResolutionTime:     1798780858,
		EffectiveLiquidity: 500.0,
		ProbYesE6:          640_000,
		FetchedAtUnix:      1796635000,
	}, nil
}

func newTestLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestPollerRefreshDegradationAndCircuitBreaker(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	curTime := time.Unix(1796635000, 0)
	clock := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return curTime
	}
	advance := func(d time.Duration) {
		mu.Lock()
		curTime = curTime.Add(d)
		mu.Unlock()
	}

	ff := &fakeFetcher{}
	poller := NewPoller(ff, DefaultTargets(), 15*time.Second, clock)

	if err := poller.PollOnce(t.Context()); err != nil {
		t.Fatalf("PollOnce expected success, got %v", err)
	}
	snap := poller.Snapshot()
	if snap.Stale || snap.Slot != 530209999 || snap.SolUsdE6 != 62_800_000 || len(snap.Markets) != 2 {
		t.Fatalf("unexpected fresh snapshot: %+v", snap)
	}
	if !snap.Markets[0].LiveFromRPC || snap.Markets[0].ProbYesE6 != 640_000 {
		t.Fatalf("expected live pm-AMM market feed, got %+v", snap.Markets[0])
	}

	// Simulate 3 consecutive upstream 429 outages -> circuit opens, cached data still served safely.
	ff.fail.Store(true)
	for i := 0; i < 3; i++ {
		_ = poller.PollOnce(t.Context())
	}
	degraded := poller.Snapshot()
	if !degraded.CircuitOpen || !degraded.Stale || degraded.ConsecutiveErrors != 3 {
		t.Fatalf("expected open circuit + stale cache, got %+v", degraded)
	}
	if degraded.Slot != 530209999 {
		t.Fatalf("expected cached slot preserved while degraded, got %d", degraded.Slot)
	}

	// After cooldown elapses and upstream recovers, circuit closes cleanly.
	advance(40 * time.Second)
	ff.fail.Store(false)
	if err := poller.PollOnce(t.Context()); err != nil {
		t.Fatalf("expected recovery poll to succeed, got %v", err)
	}
	recovered := poller.Snapshot()
	if recovered.CircuitOpen || recovered.Stale || recovered.ConsecutiveErrors != 0 {
		t.Fatalf("expected recovered snapshot, got %+v", recovered)
	}
}

func TestServerRoutesQuoteValidationAndRateLimit(t *testing.T) {
	t.Parallel()
	ff := &fakeFetcher{}
	poller := NewPoller(ff, DefaultTargets(), 15*time.Second, time.Now)
	if err := poller.PollOnce(t.Context()); err != nil {
		t.Fatalf("initial poll failed: %v", err)
	}
	limiter := NewIPRateLimiter(1, 5, time.Now)
	srv := NewServer(poller, limiter, ServerConfig{CORSOrigin: "*", Logger: newTestLogger()})
	handler := srv.Routes()

	// 1. GET /healthz & security headers
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	req.RemoteAddr = "198.51.100.10:1234"
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("healthz status=%d body=%s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("expected X-Content-Type-Options=nosniff, got %q", got)
	}
	httpSrv := NewHTTPServer(":0", handler)
	if httpSrv.ReadHeaderTimeout <= 0 || httpSrv.ReadTimeout <= 0 || httpSrv.WriteTimeout <= 0 || httpSrv.IdleTimeout <= 0 {
		t.Fatalf("expected all HTTP server timeouts configured, got %+v", httpSrv)
	}

	// 2. GET /api/v1/snapshot & /api/v1/markets
	for _, path := range []string{"/api/v1/snapshot", "/api/v1/markets"} {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodGet, path, nil)
		req.RemoteAddr = "198.51.100.11:1234"
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s status=%d", path, rec.Code)
		}
	}

	// 3. POST /api/v1/quote valid payload
	body := `{"spotE6":62800000,"probYesE6":640000,"depositE6":300000000,"leverageBps":50000,"primaryPoolE6":2400000000,"counterpartyPoolE6":2900000000}`
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/quote", strings.NewReader(body))
	req.RemoteAddr = "198.51.100.12:1234"
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("quote status=%d body=%s", rec.Code, rec.Body.String())
	}
	var qr quoteResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &qr); err != nil {
		t.Fatalf("decode quote response: %v", err)
	}
	if qr.RumorCrash == nil || !qr.RumorCrash.StandardPerpLiquidated || qr.RumorCrash.StanceLiquidated {
		t.Fatalf("unexpected rumor crash result: %+v", qr.RumorCrash)
	}

	// 4. POST /api/v1/quote oversized (> 64 KiB) rejected with 413.
	huge := bytes.Repeat([]byte("a"), 70*1024)
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/quote", bytes.NewReader(huge))
	req.RemoteAddr = "198.51.100.13:1234"
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized body, got %d", rec.Code)
	}

	// 4b. Adversarial MaxUint64 spotE6 rejected cleanly with 422 (no uint64 wrap).
	overflowBody := `{"spotE6":18446744073709551615,"probYesE6":500000,"primaryPoolE6":18446744073709551615,"counterpartyPoolE6":18446744073709551615}`
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/quote", strings.NewReader(overflowBody))
	req.RemoteAddr = "198.51.100.14:1234"
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 on MaxUint64 overflow payload, got %d body=%s", rec.Code, rec.Body.String())
	}

	// 5. /healthz is exempt from per-IP rate limiting while /api/v1/* enforces 429 after burst.
	for i := 0; i < 10; i++ {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodGet, "/healthz", nil)
		req.RemoteAddr = "203.0.113.99:9000"
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected /healthz exempt from rate limit on call %d, got %d", i, rec.Code)
		}
	}
	hit429 := false
	for i := 0; i < 8; i++ {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodGet, "/api/v1/snapshot", nil)
		req.RemoteAddr = "203.0.113.99:9000"
		handler.ServeHTTP(rec, req)
		if rec.Code == http.StatusTooManyRequests {
			hit429 = true
			break
		}
	}
	if !hit429 {
		t.Fatalf("expected 429 Too Many Requests after burst on /api/v1/snapshot")
	}
}

func TestRateLimiterEvictionAndPanicRecovery(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	now := time.Unix(1796635000, 0)
	clock := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	limiter := NewIPRateLimiter(5, 5, clock)
	limiter.SetMaxClients(3)
	if !limiter.Allow("192.0.2.1") {
		t.Fatal("first request should be allowed")
	}
	mu.Lock()
	now = now.Add(time.Second)
	mu.Unlock()
	_ = limiter.Allow("192.0.2.2")
	mu.Lock()
	now = now.Add(time.Second)
	mu.Unlock()
	_ = limiter.Allow("192.0.2.3")
	mu.Lock()
	now = now.Add(time.Second)
	mu.Unlock()
	// 4th distinct IP must evict the oldest client (192.0.2.1) so map stays bounded at maxClients=3.
	_ = limiter.Allow("192.0.2.4")
	if got := limiter.ClientCount(); got != 3 {
		t.Fatalf("expected bounded client count 3, got %d", got)
	}
	mu.Lock()
	now = now.Add(5 * time.Minute)
	mu.Unlock()
	if evicted := limiter.EvictStale(3 * time.Minute); evicted != 3 {
		t.Fatalf("expected 3 evicted clients, got %d", evicted)
	}

	// TrustProxy uses rightmost valid X-Forwarded-For IP.
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	req.RemoteAddr = "10.0.0.1:443"
	req.Header.Set("X-Forwarded-For", "1.1.1.1, 198.51.100.77")
	if got := ExtractClientIP(req, true); got != "198.51.100.77" {
		t.Fatalf("expected rightmost XFF IP 198.51.100.77, got %s", got)
	}
	if got := ExtractClientIP(req, false); got != "10.0.0.1" {
		t.Fatalf("expected RemoteAddr 10.0.0.1 when trustProxy=false, got %s", got)
	}

	// Panic recovery middleware returns 500 JSON cleanly.
	srv := NewServer(NewPoller(&fakeFetcher{}, nil, time.Second, time.Now), nil, ServerConfig{Logger: newTestLogger()})
	h := srv.recoverPanicMiddleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 after panic recovery, got %d", rec.Code)
	}
}

func TestBackgroundGoroutinesDrainCleanly(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	poller := NewPoller(&fakeFetcher{}, DefaultTargets(), 20*time.Millisecond, time.Now)
	limiter := NewIPRateLimiter(10, 10, time.Now)

	var wg sync.WaitGroup
	poller.Start(ctx, &wg)
	limiter.StartEviction(ctx, &wg, 20*time.Millisecond, time.Minute)

	time.Sleep(50 * time.Millisecond)
	cancel()

	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("background goroutines failed to drain on context cancel")
	}
}
