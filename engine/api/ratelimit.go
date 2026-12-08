package api

import (
	"context"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const defaultMaxClients = 4096

type clientBucket struct {
	tokens     float64
	lastRefill time.Time
	lastSeen   time.Time
}

// IPRateLimiter is a race-safe per-IP token-bucket limiter with periodic eviction
// of inactive clients and a bounded client map cap ([lets_go_further_2025-p3-019],
// [learning_go_2nd_edition-p5-032]).
type IPRateLimiter struct {
	mu         sync.Mutex
	rate       float64
	burst      float64
	maxClients int
	now        func() time.Time
	clients    map[string]*clientBucket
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
		rate:       ratePerSec,
		burst:      burst,
		maxClients: defaultMaxClients,
		now:        nowFn,
		clients:    make(map[string]*clientBucket),
	}
}

// SetMaxClients overrides the bounded client-map cap (<= 0 falls back to defaultMaxClients).
func (l *IPRateLimiter) SetMaxClients(maxClients int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if maxClients <= 0 {
		maxClients = defaultMaxClients
	}
	l.maxClients = maxClients
	for len(l.clients) > l.maxClients {
		l.evictOldestLocked()
	}
}

// ClientCount returns the number of currently tracked client IP buckets.
func (l *IPRateLimiter) ClientCount() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.clients)
}

// Allow consumes one token for ip if available.
func (l *IPRateLimiter) Allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	c, ok := l.clients[ip]
	if !ok {
		if l.maxClients > 0 && len(l.clients) >= l.maxClients {
			l.evictOldestLocked()
		}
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

func (l *IPRateLimiter) evictOldestLocked() {
	var oldestIP string
	var oldestSeen time.Time
	first := true
	for ip, c := range l.clients {
		if first || c.lastSeen.Before(oldestSeen) || (c.lastSeen.Equal(oldestSeen) && ip < oldestIP) {
			oldestIP = ip
			oldestSeen = c.lastSeen
			first = false
		}
	}
	if !first {
		delete(l.clients, oldestIP)
	}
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
