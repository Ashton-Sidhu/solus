package profile

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"time"

	vault "agentic-vault"
	"agentic-vault/internal/provider"
)

var ErrDenied = errors.New("access denied")
var ErrBound = errors.New("revoke this client’s routes and remove its scopes before changing its namespace")
var ErrPending = errors.New("owner approval required")

type client struct {
	ClientPolicy
	Hash  [32]byte
	Rules map[string]*Rule
}

type Rule struct {
	Change               *PermissionChange `json:",omitempty"`
	Inherit              bool
	Vault, Alias, URL    string
	SSH                  *provider.SSHRoute
	Field                string
	Sequence             int64
	Revision             vault.Revision
	Mode                 string
	Expires              int64
	PermitID, DecisionID string
	Request              string
	Requested            int64
}

type Event struct {
	Time                  int64
	Client, Route, Action string
}

type Pending struct {
	AskEveryTime  bool
	Client, Route string
	Rule
}

func (c *catalog) record(client, route, action string) {
	c.Events = append(c.Events, Event{time.Now().Unix(), client, route, action})
	if len(c.Events) > 256 {
		c.Events = c.Events[len(c.Events)-256:]
	}
}

func (s *SecretStore) Client(ctx context.Context, name string, token []byte, root string) error {
	if !validName(name) {
		return vault.ErrInvalidRef
	}
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		if c.Clients == nil {
			c.Clients = map[string]*client{}
		}
		if token == nil {
			if c.Clients[name] == nil {
				return vault.ErrNotFound
			}
			delete(c.Clients, name)
			c.record(name, "", "revoked")
			return nil
		}
		if len(token) != 32 || c.Clients[name] != nil {
			return vault.ErrConflict
		}
		if root != "" && !c.validRoot(root) {
			return vault.ErrInvalidRef
		}
		c.Clients[name] = &client{ClientPolicy: ClientPolicy{Namespace: root}, Hash: sha256.Sum256(token), Rules: map[string]*Rule{}}
		c.record(name, "", "created")
		return nil
	})
}

func (r *Rule) allow(mode string) error {
	r.Change = nil
	r.Mode = mode
	r.Expires = 0
	r.Request = ""
	r.Requested = 0
	switch mode {
	case "once", "always", "ask":
		return nil
	default:
		d, err := time.ParseDuration(mode)
		if err != nil || d < time.Second || d > 24*time.Hour {
			return ErrDenied
		}
		r.Mode = "timed"
		r.Expires = time.Now().Add(d).Unix()
		return nil
	}
}

func (r Rule) credential(edit change) (vault.Type, []byte, error) {
	if edit.Item.Type == hostType {
		var item HostItem
		if r.Field == "" || json.Unmarshal(edit.Value, &item) != nil || "solus-"+item.ID != r.Alias {
			return "", nil, ErrDenied
		}
		var found string
		for _, f := range item.Fields {
			if f.Name != r.Field {
				continue
			}
			if found != "" || f.Value == "" {
				return "", nil, ErrDenied
			}
			found = f.Value
		}
		if found == "" {
			return "", nil, ErrDenied
		}
		return "token", []byte(found), nil
	}
	if r.Field != "" || (edit.Item.Type == "ssh") != (r.SSH != nil) {
		return "", nil, ErrDenied
	}
	return edit.Item.Type, bytes.Clone(edit.Value), nil
}

func (s *SecretStore) Permit(ctx context.Context, name, route string, rule Rule) error {
	if route != "" && !ValidPath(route) || route == "" && rule.Mode == "revoke" {
		return ErrDenied
	}
	if rule.Mode != "revoke" {
		if rule.SSH != nil {
			target, err := provider.NewSSHRoute(rule.URL, rule.SSH.HostKey)
			if err != nil {
				return err
			}
			rule.SSH = target
		}
		if rule.Mode == "scope" {
			rule.Inherit = true
			rule.Mode = "ask"
		}
		if err := rule.allow(rule.Mode); err != nil {
			return err
		}
	}
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		cl := c.Clients[name]
		if cl == nil {
			return ErrDenied
		}
		if rule.Mode == "revoke" {
			delete(cl.Rules, route)
			c.record(name, route, "revoked")
			return nil
		}
		ref := cl.reference(&rule)
		if ref == "" || !ValidPath(ref) {
			return ErrDenied
		}
		if route == "" {
			route = ref
			if cl.Namespace == "" && validName(rule.Alias) {
				route = rule.Alias
			}
			if old := cl.Rules[route]; old != nil && (old.Vault != rule.Vault || old.Alias != rule.Alias || old.URL != rule.URL) {
				return vault.ErrConflict
			}
		}
		for key, r := range cl.Rules {
			if key != route && (cl.reference(r) == route || key == ref) {
				return vault.ErrConflict
			}
		}
		if err := cl.applyScope(&rule); err != nil {
			return err
		}
		v := c.Vaults[rule.Vault]
		if v == nil || v.conflicted(rule.Alias) {
			return ErrDenied
		}
		item := v.Items[rule.Alias]
		if item.Revision == "" {
			return ErrDenied
		}
		err := verifyLog(ctx, tx, c.DeviceSeed, v, func(seq int64, edit change) error {
			if edit.Item != item {
				return nil
			}
			kind, data, err := rule.credential(edit)
			defer clear(data)
			if err != nil {
				return err
			}
			rule.Sequence = seq
			if rule.SSH != nil {
				if kind != "ssh" {
					return ErrDenied
				}
				signer, err := provider.SSHSigner(data)
				if err != nil {
					return err
				}
				rule.SSH.PublicKey = signer.PublicKey().Marshal()
				return nil
			}
			return provider.ValidateHTTP(string(kind), rule.URL, data)
		})
		if err != nil || rule.Sequence == 0 {
			return ErrDenied
		}
		rule.PermitID = rand.Text()
		rule.Revision = item.Revision
		cl.Rules[route] = &rule
		c.record(name, route, rule.Mode)
		return nil
	})
}

func (s *SecretStore) Activity(ctx context.Context) ([]Pending, []Event, error) {
	var pending []Pending
	var events []Event
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		events = c.Events
		now := time.Now().Unix()
		for name, cl := range c.Clients {
			for route, r := range cl.Rules {
				copy := *r
				copy.Change = cl.pendingChange(c, r, now)
				copy.Mode = r.effectiveMode(now)
				if !r.current(c) || cl.restriction(r) == "deny" {
					copy.Request = ""
				}
				pending = append(pending, Pending{Client: name, Route: route, Rule: copy, AskEveryTime: cl.restriction(r) == "ask"})
			}
		}
		return nil
	})
	return pending, events, err
}

func (s *SecretStore) Decide(ctx context.Context, id, mode string) error {
	if id == "" {
		return ErrDenied
	}
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		for name, cl := range c.Clients {
			for route, r := range cl.Rules {
				if r.Change != nil && r.Change.RequestID == id {
					return cl.decideChange(c, name, route, r, mode)
				}
				if r.Request != id {
					continue
				}
				if r.Requested+300 <= time.Now().Unix() || !r.current(c) {
					return ErrDenied
				}
				policy := cl.restriction(r)
				if policy == "deny" || policy == "ask" && mode != "once" && mode != "deny" {
					return ErrDenied
				}
				r.DecisionID = id
				if mode == "deny" {
					r.Request = ""
					r.Requested = 0
				} else if err := r.allow(mode); err != nil {
					return err
				}
				c.record(name, route, mode)
				return nil
			}
		}
		return ErrDenied
	})
}

func (r *Rule) current(c *catalog) bool {
	v := c.Vaults[r.Vault]
	if v == nil {
		return false
	}
	item := v.Items[r.Alias]
	return item.ID != "" && item.Revision == r.Revision && len(v.Heads[item.ID]) == 1 && v.Heads[item.ID][0].Sequence == r.Sequence
}

func (c *catalog) authenticate(token []byte) (string, *client) {
	hash := sha256.Sum256(token)
	for name, cl := range c.Clients {
		if subtle.ConstantTimeCompare(cl.Hash[:], hash[:]) == 1 {
			return name, cl
		}
	}
	return "", nil
}

func (s *SecretStore) Routes(ctx context.Context, token []byte) ([]string, error) {
	names := []string{}
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		_, cl := c.authenticate(token)
		if cl == nil {
			return ErrDenied
		}
		for route, r := range cl.Rules {
			if r.current(c) && cl.restriction(r) != "deny" {
				names = append(names, route)
			}
		}
		sort.Strings(names)
		return nil
	})
	return names, err
}

type Access struct {
	Permission
	Kind     string             `json:"kind"`
	SSH      *provider.SSHRoute `json:"ssh,omitempty"`
	Secret   string             `json:"secret"`
	URL      string             `json:"url"`
	PermitID string             `json:"permitId"`
}

func (s *SecretStore) Access(ctx context.Context, token []byte) ([]Access, error) {
	var list []Access
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		_, cl := c.authenticate(token)
		if cl == nil {
			return ErrDenied
		}
		for route, r := range cl.Rules {
			if !r.current(c) || r.PermitID == "" || cl.restriction(r) == "deny" {
				continue
			}
			now := time.Now().Unix()
			permission := Permission{
				Route: route, Mode: r.effectiveMode(now),
				AskEveryTime:  cl.restriction(r) == "ask",
				PendingChange: cl.pendingChange(c, r, now),
			}
			if permission.Mode == "timed" {
				permission.ExpiresAt = r.Expires
			}
			kind := c.Vaults[r.Vault].Items[r.Alias].Type
			if r.Field != "" {
				kind = "token"
			}
			list = append(list, Access{Kind: string(kind), SSH: r.SSH, Permission: permission, Secret: cl.reference(r), URL: r.URL, PermitID: r.PermitID})
		}
		sort.Slice(list, func(i, j int) bool { return list[i].Route < list[j].Route })
		return nil
	})
	return list, err
}

func (s *SecretStore) Authorize(ctx context.Context, token []byte, route, permitID, requestID, action string) (Rule, vault.Type, []byte, error) {
	var rule Rule
	var kind vault.Type
	var value []byte
	var decision error
	requestOnly := action == "request"
	checking := requestID != "" && requestOnly
	err := s.transaction(ctx, !checking, func(tx *sql.Tx, c *catalog) error {
		name, cl := c.authenticate(token)
		if cl == nil {
			return ErrDenied
		}
		route, r := cl.lookup(c, route)
		if r == nil || permitID != "" && r.PermitID != permitID {
			return ErrDenied
		}
		if !requestOnly && ((r.SSH != nil) != (action == "sign") || action == "sign" && permitID == "") {
			return ErrDenied
		}
		now := time.Now().Unix()
		if r.effectiveMode(now) == "ask" {
			if r.Change != nil && r.Change.ExpiresAt > now {
				return ErrDenied
			}
			if requestID != "" && (requestID != r.Request || r.Requested+300 <= now) {
				return ErrDenied
			}
			if requestOnly && (r.Request == "" || r.Requested+300 <= now) {
				r.Request = rand.Text()
				r.Requested = now
				c.record(name, route, "requested")
			}
			rule.Request = r.Request
			decision = ErrPending
			return nil
		}
		if requestID != "" && r.DecisionID != requestID {
			return ErrDenied
		}
		if r.Mode != "once" && r.Mode != "timed" && r.Mode != "always" {
			return ErrDenied
		}
		if requestOnly {
			return nil
		}
		v := c.Vaults[r.Vault]
		err := verifyLog(ctx, tx, c.DeviceSeed, v, func(seq int64, edit change) error {
			if seq != r.Sequence || edit.Item != v.Items[r.Alias] {
				return nil
			}
			var err error
			kind, value, err = r.credential(edit)
			return err
		})
		if err != nil {
			return err
		}
		if len(value) == 0 {
			return ErrDenied
		}
		rule = *r
		if r.Mode == "once" {
			r.Change = nil
			r.Mode = "ask"
			r.DecisionID = ""
		}
		c.record(name, route, "redeemed")
		return nil
	})
	if err != nil {
		clear(value)
		return Rule{}, "", nil, err
	}
	return rule, kind, value, decision
}

func (s *SecretStore) EndSessions(ctx context.Context) error {
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		c.Generation = rand.Text()
		return nil
	})
}
