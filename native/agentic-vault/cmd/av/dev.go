package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"time"

	"agentic-vault/broker"
	"agentic-vault/profile"
)

func developmentVault(ctx context.Context, out io.Writer) error {
	base, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(base, "agentic-vault-dev")
	pass := []byte(rand.Text())
	store, err := profile.Create(ctx, dir, pass)
	clear(pass)
	if err != nil {
		return err
	}
	original, err := os.Lstat(dir)
	if err != nil {
		store.Lock()
		return err
	}
	defer func() {
		if current, err := os.Lstat(dir); err == nil && os.SameFile(original, current) {
			os.RemoveAll(dir)
		}
	}()
	defer store.Lock()
	token := rand.Text()
	endpoint := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		switch r.URL.Path {
		case "/status", "/review":
			io.WriteString(w, "Authenticated with the local development vault.")
		case "/echo":
			io.WriteString(w, token)
		default:
			http.NotFound(w, r)
		}
	}))
	defer endpoint.Close()
	roots := x509.NewCertPool()
	roots.AddCert(endpoint.Certificate())
	if _, err := store.CreateVault(ctx, "dev"); err != nil {
		return err
	}
	clientFile := filepath.Join(dir, "solus.client")
	if err := newClient(ctx, store, "solus", clientFile, "dev/solus"); err != nil {
		return err
	}
	if _, err := store.Put(ctx, "dev", "solus/demo/token", "token", []byte(token), ""); err != nil {
		return err
	}
	for _, route := range []string{"status", "review", "echo"} {
		mode := "always"
		if route == "review" {
			mode = "ask"
		}
		rule := profile.Rule{Vault: "dev", Alias: "solus/demo/token", URL: endpoint.URL + "/" + route, Mode: mode}
		if err := store.Permit(ctx, "solus", "demo/"+route, rule); err != nil {
			return err
		}
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan error, 1)
	service := broker.Service{Store: store, Roots: roots}
	go func() { done <- service.Serve(ctx, dir, "", 24*time.Hour) }()
	fmt.Fprintln(out, "Local synthetic vault for up to 24 hours. Press Enter to review requests or type quit to stop.")
	fmt.Fprintf(out, "MCP arguments: --dir %q --client-file %q mcp\n", dir, clientFile)
	input := bufio.NewScanner(os.Stdin)
	for {
		quit := make(chan bool, 1)
		go func() { quit <- !input.Scan() || input.Text() == "quit" }()
		select {
		case stop := <-quit:
			if stop {
				cancel()
				<-done
				return input.Err()
			}
			if err := approvals(ctx, store, out); err != nil {
				fmt.Fprintln(out, err)
			}
		case err := <-done:
			if errors.Is(err, context.Canceled) {
				return nil
			}
			return err
		}
	}
}
