package broker

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	vault "agentic-vault"
	"agentic-vault/internal/processlock"
	"agentic-vault/internal/provider"
	"agentic-vault/profile"
	"agentic-vault/syncengine"
	"golang.org/x/crypto/ssh"
)

const maxOutput = 64 << 10
const Version = 1

type Request struct {
	Mode      string             `json:"mode,omitempty"`
	Proof     *provider.SSHProof `json:"proof,omitempty"`
	Version   int                `json:"version"`
	Action    string             `json:"action"`
	Route     string             `json:"route,omitempty"`
	PermitID  string             `json:"permitId,omitempty"`
	RequestID string             `json:"requestId,omitempty"`
}

type Result struct {
	Permissions []profile.Permission `json:"permissions,omitempty"`
	Signature   *ssh.Signature       `json:"signature,omitempty"`
	Version     int                  `json:"version"`
	Status      string               `json:"status"`
	Access      []profile.Access     `json:"access,omitempty"`
	RequestID   string               `json:"requestId,omitempty"`
	Routes      []string             `json:"routes,omitempty"`
	Code        int                  `json:"code,omitempty"`
	Body        string               `json:"body,omitempty"`
	Redacted    bool                 `json:"redacted,omitempty"`
	Truncated   bool                 `json:"truncated,omitempty"`
}

type Service struct {
	Store *profile.SecretStore
	Roots *x509.CertPool
}

func (b Service) call(ctx context.Context, token []byte, q Request) Result {
	if q.Version != Version {
		return Result{Status: "incompatible"}
	}
	deny := Result{Status: "denied"}
	if q.Mode != "" && q.Action != "request_permission" {
		return deny
	}
	if q.Action == "request_permission" {
		if q.Proof != nil || q.PermitID != "" || q.RequestID != "" || !profile.ValidPath(q.Route) {
			return deny
		}
		id, err := b.Store.RequestPermission(ctx, token, q.Route, q.Mode)
		if err != nil {
			return deny
		}
		return Result{Status: "pending", RequestID: id}
	}
	if q.Action == "cancel_permission_request" {
		if q.Proof != nil || q.PermitID != "" || q.Route != "" || b.Store.CancelPermissionRequest(ctx, token, q.RequestID) != nil {
			return deny
		}
		return Result{Status: "ok"}
	}
	if q.Action == "access" || q.Action == "permissions" {
		list, err := b.Store.Access(ctx, token)
		if err != nil {
			return deny
		}
		if q.Action == "permissions" {
			permissions := make([]profile.Permission, len(list))
			for i, a := range list {
				permissions[i] = a.Permission
			}
			return Result{Status: "ok", Permissions: permissions}
		}
		return Result{Status: "ok", Access: list}
	}
	if q.Action == "list" {
		routes, err := b.Store.Routes(ctx, token)
		if err != nil {
			return deny
		}
		return Result{Status: "ok", Routes: routes}
	}
	if q.Action != "request" && q.Action != "http" && q.Action != "pulls" && q.Action != "sign" || (q.Action == "sign") != (q.Proof != nil) {
		return deny
	}
	rule, kind, value, err := b.Store.Authorize(ctx, token, q.Route, q.PermitID, q.RequestID, q.Action)
	defer clear(value)
	if errors.Is(err, profile.ErrPending) {
		if q.PermitID != "" {
			return Result{Status: "pending", RequestID: rule.Request}
		}
		return Result{Status: "pending"}
	}
	if err != nil {
		return deny
	}
	if q.Action == "request" {
		return Result{Status: "approved"}
	}
	if q.Action == "sign" {
		if kind != "ssh" || rule.SSH == nil {
			return deny
		}
		sig, err := rule.SSH.Sign(value, *q.Proof)
		if err != nil {
			return deny
		}
		return Result{Status: "ok", Signature: sig}
	}
	return b.http(ctx, rule.URL, string(kind), value, q.Action == "pulls")
}

func (b Service) http(ctx context.Context, destination, kind string, value []byte, pulls bool) Result {
	deny := Result{Status: "denied"}
	failed := Result{Status: "failed"}
	req, err := http.NewRequestWithContext(ctx, "GET", destination, nil)
	if err != nil || req.URL.Scheme != "https" {
		return deny
	}
	config := &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: b.Roots}
	sensitive := [][]byte{value}
	if pulls && (kind != "github" && kind != "token" || !pullsURL.MatchString(destination)) {
		return deny
	}
	switch kind {
	case "aws":
		keys, err := provider.ReadAWS(value)
		if err != nil || provider.SignAWS(req, keys, time.Now()) != nil {
			return deny
		}
		sensitive = append(sensitive, []byte(keys.AccessKeyID), []byte(keys.SecretAccessKey), []byte(keys.SessionToken), []byte(req.Header.Get("Authorization")))
	case "github", "token":
		if kind == "github" && req.URL.Host != "api.github.com" {
			return deny
		}
		if req.URL.Host == "api.github.com" {
			req.Header.Set("Accept", "application/vnd.github+json")
		}
		if len(value) > 8192 || bytes.IndexFunc(value, func(r rune) bool { return r <= 32 || r >= 127 }) >= 0 {
			return failed
		}
		req.Header.Set("Authorization", "Bearer "+string(value))
	case "mtls":
		pair, err := provider.ClientCertificate(value, time.Now())
		if err != nil {
			return failed
		}
		config.Certificates = []tls.Certificate{pair}
	default:
		return deny
	}
	client := http.Client{Transport: &http.Transport{TLSClientConfig: config, DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32 << 10}, Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return failed
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 && res.StatusCode < 400 {
		return deny
	}
	limit := maxOutput
	if pulls {
		limit = 4 << 20
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, int64(limit+1)))
	defer clear(data)
	if err != nil {
		return failed
	}
	result := Result{Status: "ok", Code: res.StatusCode}
	if len(data) > limit {
		result.Truncated = true
		return result
	}
	if pulls && res.StatusCode == 200 {
		summary, err := summarizePulls(data)
		if err != nil {
			return failed
		}
		defer clear(summary)
		data = summary
		if len(data) > maxOutput {
			result.Truncated = true
			return result
		}
	}
	for _, secret := range sensitive {
		if len(secret) != 0 && (bytes.Contains(data, secret) || bytes.Contains(data, []byte(base64.StdEncoding.EncodeToString(secret)))) {
			result.Redacted = true
			return result
		}
	}
	if !utf8.Valid(data) || bytes.Contains(data, []byte("PRIVATE KEY-----")) {
		result.Redacted = true
		return result
	}
	result.Body = string(data)
	return result
}

func (b Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.URL.Path != "/v1/agent" || r.Host != "vault.local" {
		http.NotFound(w, r)
		return
	}
	raw := r.Header.Get("Authorization")
	if !strings.HasPrefix(raw, "Bearer ") {
		w.WriteHeader(403)
		return
	}
	token, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(raw, "Bearer "))
	defer clear(token)
	if err != nil || len(token) != 32 {
		w.WriteHeader(403)
		return
	}
	var q Request
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 12<<10))
	d.DisallowUnknownFields()
	if d.Decode(&q) != nil || d.Decode(&struct{}{}) != io.EOF {
		w.WriteHeader(400)
		return
	}
	result := b.call(r.Context(), token, q)
	result.Version = Version
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(result)
}

func (b Service) Serve(ctx context.Context, dir, listen string, ttl time.Duration) error {
	release, err := processlock.Acquire(dir)
	if err != nil {
		return err
	}
	defer release()
	path := filepath.Join(dir, "agent.sock")
	if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSocket != 0 {
		if err = os.Remove(path); err != nil {
			return err
		}
	}
	socket, err := net.Listen("unix", path)
	if err != nil {
		return err
	}
	defer socket.Close()
	if err = os.Chmod(path, 0600); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, ttl)
	defer cancel()
	result := make(chan error, 3)
	owner, err := serveOwner(ctx, b.Store, dir, result)
	if err != nil {
		return err
	}
	defer owner.Close()
	server := http.Server{Handler: b, BaseContext: func(net.Listener) context.Context { return ctx }, ReadTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8192}
	go func() { result <- server.Serve(socket) }()
	defer server.Close()
	engine := syncengine.Engine{Store: b.Store}
	engineDone := make(chan struct{})
	go func() {
		defer close(engineDone)
		result <- engine.Run(ctx, listen)
	}()
	defer func() { cancel(); <-engineDone }()
	select {
	case <-ctx.Done():
		return nil
	case err := <-result:
		if errors.Is(err, vault.ErrLocked) || ctx.Err() != nil {
			return nil
		}
		return err
	}

}

type Client struct {
	Dir, File           string
	PermitID, RequestID string
}

func (c Client) Call(ctx context.Context, action, route string) Result {
	return c.send(ctx, Request{Action: action, Route: route})
}

func (c Client) send(ctx context.Context, q Request) Result {
	q.Version = Version
	q.PermitID = c.PermitID
	q.RequestID = c.RequestID
	denied := Result{Version: Version, Status: "denied"}
	info, err := os.Lstat(c.File)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() != 32 {
		return denied
	}
	key, err := os.ReadFile(c.File)
	if err != nil {
		return denied
	}
	defer clear(key)
	raw, _ := json.Marshal(q)
	req, err := http.NewRequestWithContext(ctx, "POST", "http://vault.local/v1/agent", bytes.NewReader(raw))
	if err != nil {
		return denied
	}
	req.Header.Set("Authorization", "Bearer "+base64.RawURLEncoding.EncodeToString(key))
	client := http.Client{Timeout: 25 * time.Second, Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(c.Dir, "agent.sock"))
	}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return Result{Version: Version, Status: "unavailable"}
	}
	defer res.Body.Close()
	var result Result
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 512<<10)).Decode(&result) != nil || result.Version != Version {
		return denied
	}
	return result
}
