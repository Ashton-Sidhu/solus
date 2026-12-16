package vault

import (
	"log/slog"
	"strings"
)

// Ref is a stable, case-sensitive name, not a URL to fetch or an access token.
// The proposed v1 grammar is vault:// followed by slash-separated ASCII names.
// Each name uses letters, digits, dots, underscores or hyphens; . and .. are
// forbidden. References are never silently normalized or percent-decoded.
type Ref string

func (r Ref) Validate() error {
	name, ok := strings.CutPrefix(string(r), "vault://")
	if !ok {
		return ErrInvalidRef
	}
	for _, part := range strings.Split(name, "/") {
		if !validName(part) {
			return ErrInvalidRef
		}
	}
	return nil
}

// Type is an application-defined label. The vault attaches no lifecycle behavior
// to labels such as secret, oauth or managed_login. It uses the same ASCII name
// grammar as one reference segment.
type Type string

func (t Type) Validate() error {
	if !validName(string(t)) {
		return ErrInvalidType
	}
	return nil
}

func validName(name string) bool {
	if name == "" || name == "." || name == ".." {
		return false
	}
	for _, c := range name {
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

// Credential is the complete typed value. JSON serialization includes the secret.
// Validate checks the storage envelope only, never provider or OAuth semantics.
type Credential struct {
	Ref   Ref   `json:"ref"`
	Type  Type  `json:"type"`
	Value Value `json:"value"`
}

func (c Credential) Validate() error {
	if err := c.Ref.Validate(); err != nil {
		return err
	}
	if err := c.Type.Validate(); err != nil {
		return err
	}
	if !c.Value.IsSet() {
		return ErrInvalidValue
	}
	return nil
}

// LogValue keeps direct slog logging of a Credential from serializing its value.
func (c Credential) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("ref", string(c.Ref)),
		slog.String("type", string(c.Type)),
		slog.String("value", "[REDACTED]"),
	)
}

// Revision is an opaque storage token, not a timestamp or an OAuth token version.
// Stores issue a new nonempty revision on each write and never reuse a revision
// for a reference, even after deletion and recreation.
type Revision string

// CredentialInfo is safe to list: it contains no Value field.
type CredentialInfo struct {
	Ref      Ref      `json:"ref"`
	Type     Type     `json:"type"`
	Revision Revision `json:"revision"`
}

// Record is a Get result: a credential plus storage consistency metadata.
type Record struct {
	Credential
	Revision Revision `json:"revision"`
}

func (r Record) Info() CredentialInfo {
	return CredentialInfo{Ref: r.Ref, Type: r.Type, Revision: r.Revision}
}

func (r Record) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("ref", string(r.Ref)),
		slog.String("type", string(r.Type)),
		slog.String("revision", string(r.Revision)),
		slog.String("value", "[REDACTED]"),
	)
}
