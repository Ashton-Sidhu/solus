package broker

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"agentic-vault/profile"
)

func serveOwner(ctx context.Context, s *profile.SecretStore, dir string, result chan<- error) (*http.Server, error) {
	cert, err := s.HostCertificate(ctx)
	if err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(dir, ".owner-cert-")
	if err != nil {
		return nil, err
	}
	defer os.Remove(f.Name())
	err = pem.Encode(f, &pem.Block{Type: "CERTIFICATE", Bytes: cert.Certificate[len(cert.Certificate)-1]})
	closeErr := f.Close()
	if err != nil {
		return nil, err
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if err = os.Rename(f.Name(), filepath.Join(dir, "owner.crt")); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "owner.sock")
	if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(path); err != nil {
			return nil, err
		}
	}
	socket, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		socket.Close()
		return nil, err
	}
	server := &http.Server{BaseContext: func(net.Listener) context.Context { return ctx }, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 5 * time.Second, MaxHeaderBytes: 8192}
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/v1/items" || r.Host != "vault.local" {
			w.WriteHeader(403)
			return
		}
		token, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		if err != nil || len(token) != 32 {
			w.WriteHeader(403)
			return
		}
		defer clear(token)
		var q profile.HostRequest
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&q) != nil || decoder.Decode(&struct{}{}) != io.EOF {
			w.WriteHeader(400)
			return
		}
		items, err := s.Host(r.Context(), token, r.Header.Get("Vault-Code"), q)
		if err != nil {
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(items)
	})
	listener := tls.NewListener(socket, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13})
	go func() { result <- server.Serve(listener) }()
	return server, nil
}
