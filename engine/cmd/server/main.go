package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"stance-engine/api"
	"stance-engine/pmamm"
)

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	var (
		addr         = flag.String("addr", envOr("STANCE_ADDR", ":8080"), "HTTP listen address")
		rpcURL       = flag.String("rpc", envOr("SOLANA_RPC_URL", "https://api.devnet.solana.com"), "Solana Devnet RPC URL")
		pollInterval = flag.Duration("poll", 15*time.Second, "Background Devnet poll interval")
		corsOrigin   = flag.String("cors", envOr("STANCE_CORS_ORIGIN", "*"), "CORS Access-Control-Allow-Origin")
		trustProxy   = flag.Bool("trust-proxy", os.Getenv("STANCE_TRUST_PROXY") == "1", "Trust rightmost X-Forwarded-For IP")
		ratePerSec   = flag.Float64("rate", 10.0, "Per-IP token refill rate per second")
		rateBurst    = flag.Float64("burst", 25.0, "Per-IP token burst capacity")
	)
	flag.Parse()

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	rpcClient := pmamm.NewClient(*rpcURL)
	poller := api.NewPoller(rpcClient, api.DefaultTargets(), *pollInterval, time.Now)
	limiter := api.NewIPRateLimiter(*ratePerSec, *rateBurst, time.Now)

	var wg sync.WaitGroup
	poller.Start(ctx, &wg)
	limiter.StartEviction(ctx, &wg, time.Minute, 3*time.Minute)

	app := api.NewServer(poller, limiter, api.ServerConfig{
		CORSOrigin: *corsOrigin,
		TrustProxy: *trustProxy,
		Logger:     logger,
	})
	httpSrv := api.NewHTTPServer(*addr, app.Routes())

	errCh := make(chan error, 1)
	go func() {
		logger.Info("stance devnet api starting", "addr", *addr, "rpc", *rpcURL, "poll", pollInterval.String())
		if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutdown signal received; draining connections and background workers")
	case err := <-errCh:
		if err != nil {
			logger.Error("http server exited unexpectedly", "error", err)
		}
	}

	stop()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpSrv.Shutdown(shutdownCtx); err != nil {
		logger.Error("graceful shutdown error", "error", err)
	}
	wg.Wait()
	logger.Info("stance devnet api stopped cleanly")
}
