package api

import (
	"context"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type clientBucket struct {
	tokens     float64
	lastRefill time.Time
	lastSeen   time.Time
}

// IPRateLimiter is a race-safe per-IP token-bucket limiter with periodic eviction
// of inactive clients ([lets_go_further_2025-p3-019], [learning_go_2nd_edition-p5-032]).
type IPRateLimiter struct {
	mu      sync.Mutex
	rate    float64
	burst   float64
	now     func() time.Time
	clients map[string]*clientBucket
}

// NewIPRateLimiter creates a per-IP token bucket limiter.
func NewIPRateLimiter(ratePerSec, burst float64, nowFn func() time.Time) *IPRateLimiter {
	if ratePerSec <= 0 {
		ratePerSec = 10
	}
	if burst < 1 {
		burst = 20
	}
	if nowFn == nil {
		nowFn = time.Now
	}
	return &IPRateLimiter{
		rate:    ratePerSec,
		burst:   burst,
		now:     nowFn,
		clients: make(map[string]*clientBucket),
	}
}

// Allow consumes one token for ip if available.
func (l *IPRateLimiter) Allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	c, ok := l.clients[ip]
	if !ok {
		l.clients[ip] = &clientBucket{
			tokens:     l.burst - 1,
			lastRefill: now,
			lastSeen:   now,
		}
		return true
	}

	elapsed := now.Sub(c.lastRefill).Seconds()
	if elapsed > 0 {
		c.tokens += elapsed * l.rate
		if c.tokens > l.burst {
			c.tokens = l.burst
		}
		c.lastRefill = now
	}
	c.lastSeen = now
	if c.tokens < 1 {
		return false
	}
	c.tokens -= 1
	return true
}

// EvictStale deletes entries idle longer than maxIdle and returns how many were removed.
func (l *IPRateLimiter) EvictStale(maxIdle time.Duration) int {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	removed := 0
	for ip, c := range l.clients {
		if now.Sub(c.lastSeen) > maxIdle {
			delete(l.clients, ip)
			removed++
		}
	}
	return removed
}

// StartEviction runs a tracked background goroutine that periodically evicts stale IPs
// until ctx is cancelled ([lets_go_further_2025-p3-019], [efficient_go-p6-021]).
func (l *IPRateLimiter) StartEviction(ctx context.Context, wg *sync.WaitGroup, interval, maxIdle time.Duration) {
	if interval <= 0 {
		interval = time.Minute
	}
	if maxIdle <= 0 {
		maxIdle = 3 * time.Minute
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				l.EvictStale(maxIdle)
			}
		}
	}()
}

// ExtractClientIP determines the client IP without trusting spoofing via leftmost X-Forwarded-For.
func ExtractClientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := strings.TrimSpace(parts[i])
				if net.ParseIP(candidate) != nil {
					return candidate
				}
			}
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	if r.RemoteAddr != "" {
		return r.RemoteAddr
	}
	return "unknown"
}
