package profile

import (
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"strings"
	"time"

	vault "agentic-vault"
)

const hostType vault.Type = "solus-item"

type Field struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type HostItem struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Source    string         `json:"source"`
	Fields    []Field        `json:"fields,omitempty"`
	Names     []string       `json:"fieldNames,omitempty"`
	CreatedAt int64          `json:"createdAt"`
	UpdatedAt int64          `json:"updatedAt"`
	Revision  vault.Revision `json:"revision"`
}

type HostRequest struct {
	Action   string         `json:"action"`
	ID       string         `json:"id"`
	Revision vault.Revision `json:"revision"`
	Items    []HostItem     `json:"items"`
}

func (s *SecretStore) HostCertificate(ctx context.Context) (tls.Certificate, error) {
	var cert tls.Certificate
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		key := ed25519.NewKeyFromSeed(c.DeviceSeed)
		defer clear(key)
		now := time.Now()
		root := &x509.Certificate{
			SerialNumber: big.NewInt(now.UnixNano()), Subject: pkix.Name{CommonName: "Vault owner CA"},
			NotBefore: now.Add(-time.Minute), NotAfter: now.Add(25 * time.Hour),
			IsCA: true, BasicConstraintsValid: true, MaxPathLenZero: true, KeyUsage: x509.KeyUsageCertSign,
		}
		authority, err := x509.CreateCertificate(rand.Reader, root, root, key.Public(), key)
		if err != nil {
			return err
		}
		leaf, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return err
		}
		spec := &x509.Certificate{SerialNumber: big.NewInt(now.UnixNano() + 1), Subject: pkix.Name{CommonName: "vault.local"}, DNSNames: []string{"vault.local"}, NotBefore: now.Add(-time.Minute), NotAfter: now.Add(25 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
		der, err := x509.CreateCertificate(rand.Reader, spec, root, leaf.Public(), key)
		if err != nil {
			return err
		}
		cert = tls.Certificate{Certificate: [][]byte{der, authority}, PrivateKey: leaf}
		return nil
	})
	return cert, err
}

func (s *SecretStore) BindHost(ctx context.Context, name, hash string) error {
	var key []byte
	if hash != "" {
		decoded, err := hex.DecodeString(hash)
		if err != nil || len(decoded) != 32 {
			return ErrDenied
		}
		key = decoded
	}
	return s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		for _, other := range c.Vaults {
			if other != v && key != nil && subtle.ConstantTimeCompare(key, other.HostHash) == 1 {
				return ErrDenied
			}
		}
		v.HostHash = key
		c.record("solus", name, "host binding changed")
		return nil
	})
}

func (s *SecretStore) Host(ctx context.Context, token []byte, code string, q HostRequest) ([]HostItem, error) {
	result := []HostItem{}
	hash := sha256.Sum256(token)
	write := q.Action == "save" || q.Action == "delete"
	err := s.transaction(ctx, write, func(tx *sql.Tx, c *catalog) error {
		var v *vaultState
		for _, candidate := range c.Vaults {
			if subtle.ConstantTimeCompare(hash[:], candidate.HostHash) == 1 && ticket(c, candidate) == code {
				v = candidate
				break
			}
		}
		if v == nil || len(token) != 32 {
			return ErrDenied
		}
		for alias := range v.conflicts {
			if strings.HasPrefix(alias, "solus-") && !strings.Contains(alias, "/") {
				return vault.ErrConflict
			}
		}
		if !write {
			if q.Action != "read" && q.Action != "list" {
				return ErrDenied
			}
			var err error
			result, err = readItems(ctx, tx, c, v, q)
			return err
		}
		if err := verifyLog(ctx, tx, c.DeviceSeed, v, nil); err != nil {
			return err
		}
		switch q.Action {

		case "delete":
			current := v.Items["solus-"+q.ID]
			if current.Type != hostType || current.Revision != q.Revision {
				return vault.ErrConflict
			}
			current.Revision = vault.Revision(rand.Text())
			return appendChange(ctx, tx, c.DeviceSeed, v, change{Item: current, Deleted: true})
		case "save":
			if len(q.Items) == 0 || len(q.Items) > 100 {
				return ErrDenied
			}
			for _, item := range q.Items {
				if !validName(item.ID) || len(item.ID) > 64 || len(item.Fields) < 1 || len(item.Fields) > 32 || len(item.Name) == 0 || len(item.Name) > 400 {
					return ErrDenied
				}
				alias := "solus-" + item.ID
				existing, found := v.Items[alias]
				if item.Revision != existing.Revision || found && existing.Type != hostType {
					return vault.ErrConflict
				}
				if !found {
					existing = Secret{ID: rand.Text(), FieldID: rand.Text(), Name: alias, Type: hostType}
				}
				existing.Revision = vault.Revision(rand.Text())
				item.Revision = ""
				item.Names = nil
				value, err := json.Marshal(item)
				if err != nil || len(value) > MaxSecretBytes {
					return vault.ErrInvalidValue
				}
				err = appendChange(ctx, tx, c.DeviceSeed, v, change{Item: existing, Value: value})
				clear(value)
				if err != nil {
					return err
				}
			}
		default:
			return ErrDenied
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func readItems(ctx context.Context, tx *sql.Tx, c *catalog, v *vaultState, q HostRequest) ([]HostItem, error) {
	result := []HostItem{}
	var size int
	err := verifyLog(ctx, tx, c.DeviceSeed, v, func(_ int64, edit change) error {
		if edit.Item.Type != hostType || edit.Item != v.Items[edit.Item.Name] {
			return nil
		}
		if q.Action == "read" && edit.Item.Name != "solus-"+q.ID {
			return nil
		}
		var item HostItem
		if json.Unmarshal(edit.Value, &item) != nil || "solus-"+item.ID != edit.Item.Name {
			return vault.ErrCorrupt
		}
		item.Revision = edit.Item.Revision
		if q.Action == "read" {
			if q.Revision != item.Revision {
				return vault.ErrConflict
			}
		} else {
			item.Names = nil
			for _, field := range item.Fields {
				item.Names = append(item.Names, field.Name)
			}
			item.Fields = nil
		}
		size += len(item.Name) + len(item.Fields)*32768 + len(item.Names)*256 + 512
		if size > MaxBackupBytes {
			return vault.ErrInvalidValue
		}
		result = append(result, item)
		return nil
	})

	if err != nil {
		return nil, err
	}
	if q.Action == "read" && len(result) != 1 {
		return nil, vault.ErrNotFound
	}
	return result, nil
}

func (s *SecretStore) HostItems(ctx context.Context, name string) ([]HostItem, error) {
	var items []HostItem
	err := s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		var err error
		items, err = readItems(ctx, tx, c, v, HostRequest{Action: "list"})
		return err
	})
	return items, err
}
