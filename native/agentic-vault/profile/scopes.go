package profile

import (
	"context"
	"crypto/rand"
	"database/sql"
	"strings"

	vault "agentic-vault"
)

type ClientPolicy struct {
	Namespace string
	Scopes    map[string]string
}

func (s *SecretStore) Policy(ctx context.Context, name string) (ClientPolicy, error) {
	var policy ClientPolicy
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		cl := c.Clients[name]
		if cl == nil {
			return vault.ErrNotFound
		}
		policy = cl.ClientPolicy
		return nil
	})
	return policy, err
}

func (s *SecretStore) Bind(ctx context.Context, name, root string) error {
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		cl := c.Clients[name]
		if cl == nil {
			return vault.ErrNotFound
		}
		if root != "" && !c.validRoot(root) {
			return vault.ErrInvalidRef
		}
		if cl.Namespace == root {
			return nil
		}
		if len(cl.Rules) > 0 || len(cl.Scopes) > 0 {
			return ErrBound
		}
		cl.Namespace = root
		c.record(name, root, "namespace")
		return nil
	})
}

func (c *catalog) validRoot(root string) bool {
	name, _, _ := strings.Cut(root, "/")
	return ValidPath(root) && c.Vaults[name] != nil
}

func (cl *client) reference(r *Rule) string {
	path := r.Vault + "/" + r.Alias
	if cl.Namespace == "" {
		return path
	}
	ref, ok := strings.CutPrefix(path, cl.Namespace+"/")
	if !ok {
		return ""
	}
	return ref
}

func matches(pattern, path string) bool {
	root, tree := strings.CutSuffix(pattern, "/**")
	if tree {
		return strings.HasPrefix(path, root+"/")
	}
	return path == root
}

func (cl *client) restriction(r *Rule) string {
	if cl.reference(r) == "" {
		return "deny"
	}
	mode := ""
	for pattern, m := range cl.Scopes {
		if !matches(pattern, r.Vault+"/"+r.Alias) {
			continue
		}
		if m == "deny" {
			return "deny"
		}
		if m == "ask" || mode == "" {
			mode = m
		}
	}
	return mode
}

func (cl *client) applyScope(r *Rule) error {
	mode := cl.restriction(r)
	if mode == "deny" || mode == "ask" {
		return r.allow("ask")
	}
	if r.Inherit {
		if mode == "allow" {
			return r.allow("always")
		}
		return r.allow("ask")
	}
	return nil
}

func (s *SecretStore) Scope(ctx context.Context, name, pattern, mode string) error {
	root, recursive := strings.CutSuffix(pattern, "/**")
	if !ValidPath(root) || !recursive && !strings.Contains(root, "/") {
		return vault.ErrInvalidRef
	}
	switch mode {
	case "allow", "ask", "deny", "remove":
	default:
		return ErrDenied
	}
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		cl := c.Clients[name]
		if cl == nil || !c.validRoot(root) || !Within(root, cl.Namespace) {
			return ErrDenied
		}
		if cl.Scopes == nil {
			cl.Scopes = map[string]string{}
		}
		if mode == "remove" {
			if cl.Scopes[pattern] == "" {
				return vault.ErrNotFound
			}
			delete(cl.Scopes, pattern)
		} else {
			cl.Scopes[pattern] = mode
		}
		for _, r := range cl.Rules {
			if !matches(pattern, r.Vault+"/"+r.Alias) {
				continue
			}
			r.Change = nil
			r.PermitID = rand.Text()
			r.DecisionID = ""
			if r.Request != "" || r.Mode == "once" || r.Mode == "timed" {
				if err := r.allow("ask"); err != nil {
					return err
				}
			}
			if err := cl.applyScope(r); err != nil {
				return err
			}
		}
		c.record(name, pattern, mode)
		return nil
	})
}

func (cl *client) lookup(c *catalog, selector string) (string, *Rule) {
	var found string
	for route, r := range cl.Rules {
		if selector != route && selector != cl.reference(r) {
			continue
		}
		if !r.current(c) || cl.restriction(r) == "deny" {
			continue
		}
		if found != "" {
			return "", nil
		}
		found = route
	}
	return found, cl.Rules[found]
}
