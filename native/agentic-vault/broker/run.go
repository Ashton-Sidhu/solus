package broker

import (
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"time"

	"agentic-vault/profile"
)

type Job struct {
	BrokerUsed bool   `json:"-"`
	Version    int    `json:"version"`
	Status     string `json:"status"`
	ExitCode   int    `json:"exitCode"`
	Stdout     string `json:"stdout"`
	Stderr     string `json:"stderr"`
	Elapsed    int64  `json:"elapsedMs"`
	Truncated  bool   `json:"truncated"`
	Redacted   bool   `json:"redacted"`
}

type capture struct {
	data      bytes.Buffer
	truncated bool
}

func (c *capture) Write(p []byte) (int, error) {
	n := min(maxOutput-c.data.Len(), len(p))
	c.data.Write(p[:n])
	if n < len(p) {
		c.truncated = true
	}
	return len(p), nil
}

func (c Client) Run(ctx context.Context, route string, args []string) (job Job) {
	start := time.Now()
	job = Job{Version: Version, Status: "failed", ExitCode: -1}
	defer func() { job.Elapsed = time.Since(start).Milliseconds() }()
	if len(args) == 0 {
		return job
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	var selected profile.Access
	access := c.Call(ctx, "access", "")
	if access.Status != "ok" {
		job.Status = access.Status
		return job
	}
	for _, a := range access.Access {
		if (a.Route == route || a.Secret == route) && (c.PermitID == "" || a.PermitID == c.PermitID) && CommandAdapter(a, args) != "" {
			if selected.Route != "" {
				job.Status = "denied"
				return job
			}
			selected = a
		}
	}
	op := CommandAdapter(selected, args)
	if selected.PermitID == "" || op == "" {
		job.Status = "denied"
		return job
	}
	route = selected.Route
	c.PermitID = selected.PermitID
	permission := c.Call(ctx, "request", route)
	if permission.Status != "approved" {
		job.Status = permission.Status
		return job
	}
	switch op {
	case "ssh", "git":
		return c.sshJob(ctx, route, *selected.SSH, args)
	case "url":
	default:
		return c.providerJob(ctx, route, op)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return job
	}
	path := "/" + rand.Text()
	var used, authorized, redacted, truncated, failed atomic.Bool
	server := &http.Server{ReadTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, MaxHeaderBytes: 4096, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.RequestURI != path || r.Host != listener.Addr().String() || !used.CompareAndSwap(false, true) {
			w.WriteHeader(403)
			return
		}
		result := c.Call(ctx, "http", route)
		if result.Status != "ok" {
			failed.Store(true)
			w.WriteHeader(403)
			return
		}
		authorized.Store(true)
		redacted.Store(result.Redacted)
		truncated.Store(result.Truncated)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(result.Code)
		io.WriteString(w, result.Body)
	})}
	go server.Serve(listener)
	defer server.Close()
	job = runChild(ctx, args, []string{"NO_PROXY=127.0.0.1", "no_proxy=127.0.0.1", "AV_URL=http://" + listener.Addr().String() + path})
	job.BrokerUsed = authorized.Load()
	job.Truncated = job.Truncated || truncated.Load()
	job.Redacted = redacted.Load() || strings.Contains(job.Stdout, path) || strings.Contains(job.Stderr, path)
	job.Stdout = strings.ReplaceAll(job.Stdout, path, "/[redacted]")
	job.Stderr = strings.ReplaceAll(job.Stderr, path, "/[redacted]")
	if failed.Load() {
		job.Status = "denied"
	} else if !job.BrokerUsed && job.Status == "ok" {
		job.Status = "failed"
		job.Stdout = ""
		job.Stderr = "Command exited without using AV_URL. No vault authentication occurred.\n"
	}
	return job
}

func runChild(ctx context.Context, args, env []string) Job {
	job := Job{Version: Version, Status: "failed", ExitCode: -1}
	cmd := exec.CommandContext(ctx, args[0], args[1:]...)
	for _, name := range []string{"PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "TERM"} {
		if value, ok := os.LookupEnv(name); ok {
			cmd.Env = append(cmd.Env, name+"="+value)
		}
	}
	cmd.Env = append(cmd.Env, env...)
	var stdout, stderr capture
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.WaitDelay = time.Second
	configureChild(cmd)
	if cmd.Start() != nil {
		return job
	}
	err := cmd.Wait()
	stopChild(cmd)
	cancelJob := ctx.Err()
	job.ExitCode = cmd.ProcessState.ExitCode()
	job.Truncated = stdout.truncated || stderr.truncated
	job.Stdout = stdout.data.String()
	job.Stderr = stderr.data.String()
	switch {
	case cancelJob == context.DeadlineExceeded:
		job.Status = "timeout"
	case cancelJob != nil:
		job.Status = "cancelled"
	case err == nil:
		job.Status = "ok"
	}
	return job
}
