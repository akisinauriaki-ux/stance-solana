package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"stance-engine/pricing"
)

const (
	maxQuoteBodyBytes = 64 << 10 // 64 KiB strict POST body cap
	handlerTimeout    = 8 * time.Second
)

// ServerConfig configures the hardened Stance REST API.
type ServerConfig struct {
	CORSOrigin string
	TrustProxy bool
	Logger     *slog.Logger
}

// Server serves cached Devnet pm-AMM/Pyth snapshots and exact BigInt/uint64 pricing quotes.
type Server struct {
	poller  *Poller
	limiter *IPRateLimiter
	cfg     ServerConfig
}

// NewServer creates a Server wired to a Poller and per-IP rate limiter.
func NewServer(poller *Poller, limiter *IPRateLimiter, cfg ServerConfig) *Server {
	if cfg.CORSOrigin == "" {
		cfg.CORSOrigin = "*"
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	return &Server{
		poller:  poller,
		limiter: limiter,
		cfg:     cfg,
	}
}

// NewHTTPServer builds an *http.Server configured against Slowloris attacks while letting
// per-route TimeoutHandler control request deadlines ([100_go_mistakes_and_how_to_avoid_them-p5-019],
// [network_programming_with_go-p4-016]).
func NewHTTPServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      12 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
}

// Routes returns the fully wrapped HTTP handler (recover -> CORS -> rate limit -> timeout -> mux).
func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealthz)
	mux.HandleFunc("GET /api/v1/snapshot", s.handleSnapshot)
	mux.HandleFunc("GET /api/v1/markets", s.handleMarkets)
	mux.HandleFunc("POST /api/v1/quote", s.handleQuote)

	var h http.Handler = mux
	h = http.TimeoutHandler(h, handlerTimeout, `{"error":"request timed out"}`)
	if s.limiter != nil {
		h = s.rateLimitMiddleware(h)
	}
	h = s.corsMiddleware(h)
	h = s.recoverPanicMiddleware(h)
	return h
}

func (s *Server) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	snap := s.poller.Snapshot()
	status := "ok"
	if snap.CircuitOpen {
		status = "degraded_circuit_open"
	} else if snap.Stale {
		status = "degraded_stale_cache"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":            status,
		"stanceProgramId":   snap.StanceProgramID,
		"pmAmmProgramId":    snap.PmAmmProgramID,
		"slot":              snap.Slot,
		"stale":             snap.Stale,
		"circuitOpen":       snap.CircuitOpen,
		"consecutiveErrors": snap.ConsecutiveErrors,
		"updatedAtUnix":     snap.UpdatedAtUnix,
	})
}

func (s *Server) handleSnapshot(w http.ResponseWriter, _ *http.Request) {
	snap := s.poller.Snapshot()
	w.Header().Set("Cache-Control", "public, max-age=5")
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleMarkets(w http.ResponseWriter, _ *http.Request) {
	snap := s.poller.Snapshot()
	w.Header().Set("Cache-Control", "public, max-age=5")
	writeJSON(w, http.StatusOK, map[string]any{
		"slot":          snap.Slot,
		"stale":         snap.Stale,
		"updatedAtUnix": snap.UpdatedAtUnix,
		"markets":       snap.Markets,
	})
}

type quoteRequest struct {
	SpotE6             uint64 `json:"spotE6"`
	ProbYesE6          uint64 `json:"probYesE6"`
	DepositE6          uint64 `json:"depositE6"`
	LeverageBps        uint64 `json:"leverageBps"`
	MmrBps             uint64 `json:"mmrBps"`
	RumorDropBps       uint64 `json:"rumorDropBps"`
	PrimaryPoolE6      uint64 `json:"primaryPoolE6"`
	CounterpartyPoolE6 uint64 `json:"counterpartyPoolE6"`
}

type quoteResponse struct {
	Tiers      [3]pricing.TierQuote          `json:"tiers"`
	CrowdTilt  pricing.CrowdTilt             `json:"crowdTilt"`
	RumorCrash *pricing.RumorCrashComparison `json:"rumorCrash,omitempty"`
}

func (s *Server) handleQuote(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxQuoteBodyBytes)
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request body exceeds 64 KiB limit"})
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "failed to read request body"})
		return
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()

	var req quoteRequest
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON payload"})
		return
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body must contain a single JSON object"})
		return
	}

	tiers, err := pricing.ComputeThreeTierStrikes(req.SpotE6, req.ProbYesE6, pricing.DefaultTierMoveE6)
	if err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": err.Error()})
		return
	}

	resp := quoteResponse{
		Tiers:     tiers,
		CrowdTilt: pricing.ComputeCrowdTilt(req.PrimaryPoolE6, req.CounterpartyPoolE6),
	}

	if req.DepositE6 > 0 && req.LeverageBps > 0 {
		mmr := req.MmrBps
		if mmr == 0 {
			mmr = 400
		}
		drop := req.RumorDropBps
		if drop == 0 {
			drop = 1600
		}
		crash, err := pricing.SimulatePreNewsRumorCrash(req.DepositE6, req.LeverageBps, mmr, drop)
		if err != nil {
			writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": err.Error()})
			return
		}
		resp.RumorCrash = &crash
	}

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleRecoveredPanic(w http.ResponseWriter, r *http.Request, rec any) {
	if rec == nil {
		return
	}
	s.cfg.Logger.Error("recovered http handler panic", "path", r.URL.Path, "panic", rec)
	w.Header().Set("Connection", "close")
	writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal server error"})
}

func (s *Server) serveRecover(next http.Handler, w http.ResponseWriter, r *http.Request) {
	defer func() { s.handleRecoveredPanic(w, r, recover()) }()
	next.ServeHTTP(w, r)
}

func (s *Server) recoverPanicMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.serveRecover(next, w, r)
	})
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Access-Control-Allow-Origin", s.cfg.CORSOrigin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Vary", "Origin")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) rateLimitMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			next.ServeHTTP(w, r)
			return
		}
		ip := ExtractClientIP(r, s.cfg.TrustProxy)
		if !s.limiter.Allow(ip) {
			w.Header().Set("Retry-After", "1")
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate limit exceeded"})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	raw, err := json.Marshal(payload)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"marshal failure"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}
