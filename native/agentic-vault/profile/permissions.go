package profile

import (
	"context"
	"crypto/rand"
	"database/sql"
	"time"
)

type PermissionChange struct {
	RequestID string `json:"requestId"`
	Mode      string `json:"mode"`
	ExpiresAt int64  `json:"expiresAt"`
}

type Permission struct {
	Route         string            `json:"route"`
	Mode          string            `json:"mode"`
	ExpiresAt     int64             `json:"expiresAt,omitempty"`
	AskEveryTime  bool              `json:"askEveryTime,omitempty"`
	PendingChange *PermissionChange `json:"pendingChange,omitempty"`
}

func (cl *client) canChange(c *catalog, r *Rule, mode string) bool {
	if r == nil || !r.current(c) {
		return false
	}
	policy := cl.restriction(r)
	switch mode {
	case "ask", "revoke":
		return policy != "deny"
	case "15m", "always":
		return policy != "deny" && policy != "ask"
	default:
		return false
	}
}

func (cl *client) pendingChange(c *catalog, r *Rule, now int64) *PermissionChange {
	if r.Change == nil || r.Change.ExpiresAt <= now || !cl.canChange(c, r, r.Change.Mode) {
		return nil
	}
	return r.Change
}

func (r *Rule) effectiveMode(now int64) string {
	if r.Mode == "timed" && r.Expires <= now {
		return "ask"
	}
	return r.Mode
}

func (s *SecretStore) RequestPermission(ctx context.Context, token []byte, route, mode string) (string, error) {
	var id string
	err := s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		name, cl := c.authenticate(token)
		if cl == nil {
			return ErrDenied
		}
		r := cl.Rules[route]
		now := time.Now().Unix()
		if !cl.canChange(c, r, mode) || r.Request != "" && r.Requested+300 > now {
			return ErrDenied
		}
		if change := r.Change; change != nil && change.ExpiresAt > now {
			if change.Mode != mode {
				return ErrDenied
			}
			id = change.RequestID
			return nil
		}
		id = rand.Text()
		r.Change = &PermissionChange{RequestID: id, Mode: mode, ExpiresAt: now + 300}
		c.record(name, route, "requested change to "+mode)
		return nil
	})
	if err != nil {
		return "", err
	}
	return id, nil
}

func (s *SecretStore) CancelPermissionRequest(ctx context.Context, token []byte, id string) error {
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		name, cl := c.authenticate(token)
		if cl == nil || id == "" {
			return ErrDenied
		}
		for route, r := range cl.Rules {
			if change := cl.pendingChange(c, r, time.Now().Unix()); change != nil && change.RequestID == id {
				r.Change = nil
				c.record(name, route, "cancelled change to "+change.Mode)
				return nil
			}
		}
		return ErrDenied
	})
}

func (cl *client) decideChange(c *catalog, name, route string, r *Rule, decision string) error {
	change := cl.pendingChange(c, r, time.Now().Unix())
	if change == nil {
		return ErrDenied
	}
	switch decision {
	case "deny":
		r.Change = nil
		c.record(name, route, "denied change to "+change.Mode)
	case "approve-change":
		if change.Mode == "revoke" {
			delete(cl.Rules, route)
		} else {
			if err := r.allow(change.Mode); err != nil {
				return err
			}
			r.Inherit = false
			r.PermitID = rand.Text()
			r.DecisionID = ""
		}
		c.record(name, route, "approved change to "+change.Mode)
	default:
		return ErrDenied
	}
	return nil
}
