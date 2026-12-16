package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"text/tabwriter"
	"time"

	vault "agentic-vault"
	"agentic-vault/broker"
	"agentic-vault/internal/provider"
	"agentic-vault/profile"
	"golang.org/x/crypto/ssh"
)

func clientPath(dir, name string) (string, error) {
	if len(name) > 128 || vault.Type(name).Validate() != nil {
		return "", errUsage
	}
	return filepath.Join(dir, "clients", "cli-"+name), nil
}

func privateClientDir(dir string) error {
	path := filepath.Join(dir, "clients")
	if err := os.Mkdir(path, 0700); err != nil && !os.IsExist(err) {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return profile.ErrPrivate
	}
	return nil
}

func approvals(ctx context.Context, s *profile.SecretStore, out io.Writer) error {
	requests, _, err := s.Activity(ctx)
	if err != nil {
		return err
	}
	count := 0
	var tty *os.File
	for _, r := range requests {
		if r.Change == nil && (r.Request == "" || r.Requested+300 <= time.Now().Unix()) {
			continue
		}
		if tty == nil {
			tty, err = os.OpenFile("/dev/tty", os.O_WRONLY, 0)
			if err != nil {
				return errors.New("approval requires a trusted terminal")
			}
			defer tty.Close()
		}
		count++
		operation := fmt.Sprintf("GET %q", r.URL)
		if r.SSH != nil {
			operation = fmt.Sprintf("SSH account %q at host key %s\nAllows any command this remote account can run.", r.URL, r.SSH.Fingerprint())
		}
		if r.Change != nil {
			effect := map[string]string{
				"ask":    "Require approval before the next use.",
				"15m":    "Allow repeated use for 15 minutes starting now.",
				"always": "Allow repeated use without an expiry date.",
				"revoke": "Remove this route from the client.",
			}[r.Change.Mode]
			if _, err = fmt.Fprintf(tty, "\nPermission change for client %s on %s/%s (route %s)\nField %q  Revision %s\n%s\nCurrent mode %s. Requested mode %s.\n%s\n", r.Client, r.Vault, r.Alias, r.Route, r.Field, r.Revision, operation, r.Mode, r.Change.Mode, effect); err != nil {
				return err
			}
			choice, err := prompt("Apply this change? (y/n)", 1)
			if err != nil {
				return err
			}
			decision := map[string]string{"y": "approve-change", "n": "deny"}[string(choice)]
			if decision == "" {
				return errors.New("invalid choice, no decision recorded")
			}
			if err := s.Decide(ctx, r.Change.RequestID, decision); err != nil {
				return err
			}
			fmt.Fprintln(tty, "Decision recorded.", decision)
			continue
		}
		choices := "[1] Once  [2] 15 minutes  [3] Always  [4] Deny"
		if r.AskEveryTime {
			choices = "[1] Once  [4] Deny (namespace requires approval every time)"
		}
		if _, err = fmt.Fprintf(tty, "\nClient %s requests %s/%s (route %s)\nField %q  Revision %s\n%s\n%s\n", r.Client, r.Vault, r.Alias, r.Route, r.Field, r.Revision, operation, choices); err != nil {
			return err
		}
		choice, err := prompt("Decision (1-4)", 1)
		if err != nil {
			return err
		}
		mode := map[string]string{"1": "once", "2": "15m", "3": "always", "4": "deny"}[string(choice)]
		if mode == "" {
			return errors.New("invalid choice, no decision recorded")
		}
		if err := s.Decide(ctx, r.Request, mode); err != nil {
			return err
		}
		fmt.Fprintln(tty, "Decision recorded.", mode)
	}
	if count == 0 {
		fmt.Fprintln(out, "No pending requests.")
	}
	return nil
}

func standalone(ctx context.Context, c broker.Client, args []string, out io.Writer) error {
	if c.File == "" {
		return errors.New("set AV_CLIENT_FILE or use --client-file PATH")
	}
	var selector, url string
	switch args[0] {
	case "list":
		if len(args) > 2 {
			return errUsage
		}
		if len(args) == 2 {
			selector = args[1]
			if !profile.ValidPath(selector) {
				return vault.ErrInvalidRef
			}
		}
	case "http":
		if len(args) < 2 || len(args) > 3 {
			return errUsage
		}
		selector = args[1]
		if len(args) == 3 {
			url = args[2]
			if url == "" {
				return errUsage
			}
		}
	case "run":
		if len(args) < 5 || args[1] != "--secret" || args[3] != "--" {
			return errUsage
		}
		selector = args[2]
	default:
		return errUsage
	}
	result := c.Call(ctx, "access", "")
	if result.Status != "ok" {
		return fmt.Errorf("vault %s, check av serve and the client file", result.Status)
	}
	if args[0] == "list" {
		table := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
		fmt.Fprintln(table, "ROUTE\tSECRET\tACCESS\tOPERATION")
		for _, a := range result.Access {
			if !profile.Within(a.Secret, selector) {
				continue
			}
			verb := "GET"
			if a.SSH != nil {
				verb = "SSH login"
			}
			fmt.Fprintf(table, "%s\t%s\t%s\t%s %q\n", a.Route, a.Secret, a.Mode, verb, a.URL)
		}
		return table.Flush()
	}
	route := ""
	for _, a := range result.Access {
		if (selector != a.Route && selector != a.Secret) || url != "" && url != a.URL {
			continue
		}
		if args[0] == "http" && a.SSH != nil || args[0] == "run" && broker.CommandAdapter(a, args[4:]) == "" {
			continue
		}
		if route != "" {
			return errors.New("multiple matching operations, use the route name")
		}
		route = a.Route
		c.PermitID = a.PermitID
	}
	if route == "" || c.PermitID == "" {
		return errors.New("no matching permission or unsupported command, check av list and av --help")
	}
	decision := c.Call(ctx, "request", route)
	if decision.Status == "pending" && decision.RequestID != "" {
		fmt.Fprintln(os.Stderr, "Waiting for approval. Run av approvals in the owner's terminal.")
		c.RequestID = decision.RequestID
		timer := time.NewTimer(5 * time.Minute)
		defer timer.Stop()
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for decision.Status == "pending" {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-timer.C:
				return errors.New("approval expired")
			case <-ticker.C:
				decision = c.Call(ctx, "request", route)
			}
		}
	}
	if decision.Status != "approved" {
		return fmt.Errorf("access %s", decision.Status)
	}
	if args[0] == "run" {
		job := c.Run(ctx, route, args[4:])
		if job.Redacted || job.Truncated {
			return errors.New("job output withheld or truncated")
		}
		fmt.Fprint(os.Stderr, job.Stderr)
		if _, err := io.WriteString(out, job.Stdout); err != nil {
			return err
		}
		if job.Status != "ok" {
			return fmt.Errorf("job %s (exit %d)", job.Status, job.ExitCode)
		}
		return nil
	}
	res := c.Call(ctx, "http", route)
	if res.Status != "ok" {
		return fmt.Errorf("request %s", res.Status)
	}
	if res.Redacted || res.Truncated {
		return errors.New("response withheld or truncated")
	}
	if res.Code < 200 || res.Code >= 300 {
		return fmt.Errorf("HTTP %d", res.Code)
	}
	_, err := io.WriteString(out, res.Body)
	return err
}

func shortPermit(args []string) ([]string, error) {
	if len(args) < 3 || len(args) > 5 {
		return nil, errUsage
	}
	name := args[0]
	args = args[1:]
	route := ""
	if len(args) >= 3 && !strings.HasPrefix(args[1], "https://") {
		route = args[0]
		args = args[1:]
	}
	if len(args) < 2 || len(args) > 3 {
		return nil, errUsage
	}
	vaultName, alias, err := profile.SplitSecret(args[0])
	if err != nil {
		return nil, err
	}
	mode := "scope"
	if len(args) == 3 {
		mode = args[2]
	}
	return []string{name, route, vaultName, alias, args[1], mode}, nil
}

func permitSSH(ctx context.Context, s *profile.SecretStore, args []string) error {
	name, alias, err := profile.SplitSecret(args[2])
	if err != nil {
		return err
	}
	f, err := os.Open(args[4])
	if err != nil {
		return err
	}
	defer f.Close()
	content, err := readBounded(f, 16<<10)
	if err != nil {
		return err
	}
	key, _, options, rest, err := ssh.ParseAuthorizedKey(content)
	if err != nil || len(options) != 0 || len(bytes.TrimSpace(rest)) != 0 {
		return provider.ErrInvalid
	}
	return s.Permit(ctx, args[0], args[1], profile.Rule{Vault: name, Alias: alias, URL: "ssh://" + args[3], SSH: &provider.SSHRoute{HostKey: key.Marshal()}, Mode: args[5]})
}

func checkCertificate(ctx context.Context, s *profile.SecretStore, args []string, out io.Writer) error {
	item, data, err := s.Get(ctx, args[0], args[1])
	defer clear(data)
	if err != nil {
		return err
	}
	if item.Type != "mtls" {
		return provider.ErrInvalid
	}
	pair, err := provider.ClientCertificate(data, time.Now())
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(out, "Client certificate and key match.\nSHA256 %x\nValid from %s until %s\n", sha256.Sum256(pair.Leaf.Raw), pair.Leaf.NotBefore.UTC().Format(time.RFC3339), pair.Leaf.NotAfter.UTC().Format(time.RFC3339))
	return err
}
