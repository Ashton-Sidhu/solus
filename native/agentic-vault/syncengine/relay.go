package syncengine

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	"agentic-vault/internal/processlock"
	"agentic-vault/profile"
)

func relayHandler(dir, first, second string) http.Handler {
	var mu sync.Mutex
	limit := make(chan struct{}, 4)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/v1/mailbox" {
			http.NotFound(w, r)
			return
		}
		select {
		case limit <- struct{}{}:
			defer func() { <-limit }()
		default:
			w.WriteHeader(429)
			return
		}
		p, err := decode(r.Body)
		if err != nil || !(p.From == first && p.To == second || p.From == second && p.To == first) || !p.Verify() {
			w.WriteHeader(403)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		f, err := os.Open(mailbox(dir, p.From, p.To))
		if err == nil {
			prior, err := decode(f)
			f.Close()
			if err != nil || !prior.Verify() || prior.From != p.From || prior.To != p.To || prior.Through > p.Through || prior.Ack > p.Ack {
				w.WriteHeader(409)
				return
			}
		} else if !os.IsNotExist(err) {
			w.WriteHeader(500)
			return
		}
		reply, err := exchangeFiles(dir, p)
		w.Header().Set("Cache-Control", "no-store")
		if os.IsNotExist(err) {
			w.WriteHeader(202)
			return
		}
		if err != nil {
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(reply)
	})
}

func Relay(ctx context.Context, address, dir, first, second string) error {
	first, _, a := profile.SplitCode(first)
	second, _, b := profile.SplitCode(second)
	host, _, err := net.SplitHostPort(address)
	if err != nil || !net.ParseIP(host).IsLoopback() || a != nil || b != nil || first == second {
		return errors.New("use a loopback IP behind HTTPS and two distinct pairing codes")
	}
	release, err := processlock.Acquire(dir)
	if err != nil {
		return err
	}
	defer release()
	server := http.Server{Addr: address, Handler: relayHandler(dir, first, second), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 25 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8192}
	stop := context.AfterFunc(ctx, func() { server.Close() })
	defer stop()
	err = server.ListenAndServe()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
