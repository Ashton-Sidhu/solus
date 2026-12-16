package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"

	vault "agentic-vault"
	"agentic-vault/broker"
	"agentic-vault/internal/processlock"
	"agentic-vault/profile"
	"agentic-vault/syncengine"
)

func agentCommand(ctx context.Context, c broker.Client, args []string, out io.Writer) error {
	if c.File == "" {
		return errUsage
	}
	switch args[0] {
	case "mcp":
		if len(args) == 1 {
			return c.MCP(ctx, nil)
		}
		if len(args) >= 3 && args[1] == "--" {
			return c.MCP(ctx, args[2:])
		}
	case "run":
		if len(args) >= 5 && args[1] == "--profile" && args[3] == "--" {
			return json.NewEncoder(out).Encode(c.Run(ctx, args[2], args[4:]))
		}
	case "agent":
		if len(args) == 2 && args[1] == "list" {
			return json.NewEncoder(out).Encode(c.Call(ctx, "list", ""))
		}
		if len(args) == 3 && (args[1] == "http" || args[1] == "request") {
			return json.NewEncoder(out).Encode(c.Call(ctx, args[1], args[2]))
		}
	}
	return errUsage
}

func newClient(ctx context.Context, s *profile.SecretStore, name, path, root string) error {
	token := make([]byte, 32)
	rand.Read(token)
	defer clear(token)
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err = f.Write(token); err == nil {
		err = f.Sync()
	}
	if err == nil {
		err = s.Client(ctx, name, token, root)
	}
	if err != nil {
		if info, e := f.Stat(); e == nil {
			if current, e := os.Lstat(path); e == nil && os.SameFile(current, info) {
				os.Remove(path)
			}
		}
	}
	return err
}

func ownerCommand(ctx context.Context, s *profile.SecretStore, dir, cmd string, args []string, out io.Writer, listen string, ttl time.Duration) error {
	enc := json.NewEncoder(out)
	switch cmd {
	case "serve":
		if ttl < time.Second || ttl > 24*time.Hour {
			return errUsage
		}
		return broker.Service{Store: s}.Serve(ctx, dir, listen, ttl)
	case "lock":
		return s.EndSessions(ctx)
	case "host allow":
		return s.BindHost(ctx, args[0], args[1])
	case "host revoke":
		return s.BindHost(ctx, args[0], "")
	case "solus", "solus-project":
		if args[1] == "" || args[2] == "" {
			return errUsage
		}
		subject := "project\x00" + args[1]
		if cmd == "solus" {
			folder, err := filepath.Abs(args[1])
			if err != nil {
				return err
			}
			folder, err = filepath.EvalSymlinks(folder)
			if err != nil {
				return err
			}
			info, err := os.Stat(folder)
			if err != nil || !info.IsDir() {
				return errUsage
			}
			subject = folder
		} else if args[3] == "" {
			return errUsage
		}
		clients := filepath.Join(dir, "clients")
		if err := privateClientDir(dir); err != nil {
			return err
		}
		key := sha256.Sum256([]byte(subject + "\x00" + args[2]))
		return newClient(ctx, s, args[0], filepath.Join(clients, fmt.Sprintf("%x", key)), args[3])
	case "client create":
		if err := privateClientDir(dir); err != nil {
			return err
		}
		if err := newClient(ctx, s, args[0], args[1], ""); err != nil {
			return err
		}
		_, err := fmt.Fprintln(out, args[1])
		return err
	case "approvals":
		return approvals(ctx, s, out)
	case "client bind":
		if args[1] == "-" {
			args[1] = ""
		}
		return s.Bind(ctx, args[0], args[1])
	case "scope":
		return s.Scope(ctx, args[0], args[1], args[2])
	case "scopes":
		policy, err := s.Policy(ctx, args[0])
		if err != nil {
			return err
		}
		return enc.Encode(policy)
	case "client revoke":
		return s.Client(ctx, args[0], nil, "")
	case "host items":
		items, err := s.HostItems(ctx, args[0])
		if err != nil {
			return err
		}
		return enc.Encode(items)
	case "permit-ssh":
		return permitSSH(ctx, s, args)
	case "certificate check":
		return checkCertificate(ctx, s, args, out)
	case "permit-field":
		return s.Permit(ctx, args[0], args[1], profile.Rule{Vault: args[2], Alias: args[3], Field: args[4], URL: args[5], Mode: args[6]})
	case "permit":
		return s.Permit(ctx, args[0], args[1], profile.Rule{Vault: args[2], Alias: args[3], URL: args[4], Mode: args[5]})
	case "revoke":
		return s.Permit(ctx, args[0], args[1], profile.Rule{Mode: "revoke"})
	case "decide":
		return s.Decide(ctx, args[0], args[1])
	case "rules", "audit":
		rules, events, err := s.Activity(ctx)
		if err != nil {
			return err
		}
		if cmd == "audit" {
			return enc.Encode(events)
		}
		return enc.Encode(rules)
	case "vault rekey":
		return s.RotateKey(ctx, args[0])
	case "peer code":
		code, err := s.Ticket(ctx, args[0])
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(out, code)
		return err
	case "peer add":
		if !syncengine.Validate(args[2]) {
			return errUsage
		}
		return s.Pair(ctx, args[0], args[1], args[2])
	case "peer remove":
		return s.RemovePeer(ctx, args[0], args[1])
	case "peer list":
		pairs, err := s.Pairs(ctx)
		if err != nil {
			return err
		}
		for i := range pairs {
			if pairs[i].Endpoint != "" {
				pairs[i].Remote += ":" + pairs[i].Endpoint
			}
		}
		return enc.Encode(pairs)
	case "sync":
		release, err := processlock.Acquire(dir)
		if err != nil {
			return fmt.Errorf("sync needs exclusive access, serve already syncs automatically: %w", err)
		}
		defer release()
		return (syncengine.Engine{Store: s, OnError: func(name string) { fmt.Fprintln(os.Stderr, "Pending vault", name) }}).Once(ctx)
	case "conflicts":
		versions, err := s.Conflicts(ctx, args[0])
		if err != nil {
			return err
		}
		return enc.Encode(versions)
	case "resolve":
		return s.Resolve(ctx, args[0], args[1], vault.Revision(args[2]))
	}
	return errUsage
}
