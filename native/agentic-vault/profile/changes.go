package profile

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"reflect"
	"unicode/utf8"

	vault "agentic-vault"
)

const maxChangeBytes = (MaxSecretBytes+2)/3*4 + 32768 + gcmOverhead

type change struct {
	Item    Secret
	Deleted bool
	Value   []byte
	Clock   clock
	Origin  string
	Proof   []byte
}

type frame struct {
	VaultID  string
	Sequence int64
	Previous []byte
}

func (f frame) header() []byte {
	b, _ := json.Marshal(f)
	return append([]byte(format+"/change/"), b...)
}

func digest(header, body []byte) []byte {
	h := sha256.New()
	h.Write(header)
	h.Write(body)
	return h.Sum(nil)
}

func appendChange(ctx context.Context, tx *sql.Tx, seed []byte, v *vaultState, edit change) error {
	return writeChange(ctx, tx, seed, v, v.ID, edit)
}

func writeChange(ctx context.Context, tx *sql.Tx, seed []byte, v *vaultState, storageID string, edit change) error {
	if v.Heads == nil {
		v.Heads = make(map[string][]Version)
	}
	if edit.Clock == nil {
		edit.Clock = advance(v.Heads[edit.Item.ID], deviceID(seed), v.Sequence+1)
		edit.sign(seed, v.ID)
	}
	if !validateChange(edit) || len(v.Name)+1+len(edit.Item.Name) > MaxPath {
		return vault.ErrInvalidValue
	}
	heads, added, err := merge(v.Heads[edit.Item.ID], Version{edit.Item, edit.Deleted, edit.Clock, v.Sequence + 1})
	if err != nil || !added {
		return vault.ErrCorrupt
	}
	previous := v.Heads[edit.Item.ID]
	v.Heads[edit.Item.ID] = heads
	header := frame{v.ID, v.Sequence + 1, v.Last}.header()
	data, err := json.Marshal(edit)
	if err != nil {
		return vault.ErrInvalidValue
	}
	defer clear(data)
	sealed, err := seal(v.Key, data, header)
	if err != nil {
		return err
	}
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	signature := ed25519.Sign(key, digest(header, sealed))
	if _, err = tx.ExecContext(ctx, "INSERT INTO changes VALUES (?,?,?,?)", storageID, v.Sequence+1, sealed, signature); err != nil {
		return err
	}
	v.Sequence++
	v.Last = signature
	if storageID == v.ID {
		if len(previous) == 0 {
			v.indexHeads(heads)
		} else {
			v.indexPaths()
		}
	}
	return nil
}

func validValue(kind vault.Type, data []byte) bool {
	return len(data) > 0 && len(data) <= MaxSecretBytes && (kind != "json" || (utf8.Valid(data) && json.Valid(data)))
}

func (s *SecretStore) Put(ctx context.Context, name, alias string, kind vault.Type, value []byte, expected vault.Revision) (Secret, error) {
	var item Secret
	if !ValidPath(name+"/"+alias) || !validName(name) {
		return item, vault.ErrInvalidRef
	}
	if !validName(string(kind)) || kind == hostType {
		return item, vault.ErrInvalidType
	}
	if !validValue(kind, value) {
		return item, vault.ErrInvalidValue
	}
	err := s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		if v.Items[alias].Type == hostType {
			return ErrDenied
		}
		if v.conflicted(alias) {
			return vault.ErrConflict
		}
		current, ok := v.Items[alias]
		if current.Revision != expected {
			return vault.ErrConflict
		}
		if !ok {
			current = Secret{ID: rand.Text(), FieldID: rand.Text(), Name: alias}
		}
		current.Type = kind
		current.Revision = vault.Revision(rand.Text())
		item = current
		if err := verifyLog(ctx, tx, c.DeviceSeed, v, nil); err != nil {
			return err
		}
		return appendChange(ctx, tx, c.DeviceSeed, v, change{Item: item, Value: value})
	})
	if err != nil {
		return Secret{}, err
	}
	return item, nil
}

func (s *SecretStore) Delete(ctx context.Context, name, alias string, expected vault.Revision) error {
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		if v.Items[alias].Type == hostType {
			return ErrDenied
		}
		if v.conflicted(alias) {
			return vault.ErrConflict
		}
		item, ok := v.Items[alias]
		if !ok {
			return vault.ErrNotFound
		}
		if expected == "" || expected != item.Revision {
			return vault.ErrConflict
		}
		item.Revision = vault.Revision(rand.Text())
		if err := verifyLog(ctx, tx, c.DeviceSeed, v, nil); err != nil {
			return err
		}
		return appendChange(ctx, tx, c.DeviceSeed, v, change{Item: item, Deleted: true})
	})
}

func verifyLog(ctx context.Context, tx *sql.Tx, seed []byte, v *vaultState, visit func(int64, change) error) error {
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	pub := key.Public().(ed25519.PublicKey)
	rows, err := tx.QueryContext(ctx, "SELECT seq, CASE WHEN length(body) <= ? THEN body END, CASE WHEN length(signature)=64 THEN signature END FROM changes WHERE vault_id=? ORDER BY seq", maxChangeBytes, v.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var prev []byte
	var count int64
	heads := make(map[string][]Version)
	author := deviceID(seed)
	for rows.Next() {
		var seq int64
		var body, signature []byte
		if err := rows.Scan(&seq, &body, &signature); err != nil {
			return vault.ErrCorrupt
		}
		count++
		header := frame{v.ID, count, prev}.header()
		if seq != count || !ed25519.Verify(pub, digest(header, body), signature) {
			return vault.ErrCorrupt
		}
		raw, err := unseal(v.Key, body, header)
		if err != nil {
			return vault.ErrCorrupt
		}
		var edit change
		err = json.Unmarshal(raw, &edit)
		clear(raw)
		if err != nil {
			return vault.ErrCorrupt
		}
		item := edit.Item
		if edit.Clock == nil {
			edit.Clock = advance(heads[item.ID], author, count)
			edit.sign(seed, v.ID)
		}
		next, added, err := merge(heads[item.ID], Version{item, edit.Deleted, edit.Clock, count})
		if err != nil || !added {
			clear(edit.Value)
			return vault.ErrCorrupt
		}
		heads[item.ID] = next
		if visit != nil {
			if err = visit(count, edit); err != nil {
				clear(edit.Value)
				return err
			}
		}
		clear(edit.Value)
		prev = signature
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if count != v.Sequence || !bytes.Equal(prev, v.Last) {
		return vault.ErrCorrupt
	}
	if !reflect.DeepEqual(v.Heads, heads) {
		return vault.ErrCorrupt
	}
	return nil
}

func (s *SecretStore) Verify(ctx context.Context) error {
	return s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		var expected, actual int64
		for _, v := range c.Vaults {
			expected += v.Sequence
			if err := verifyLog(ctx, tx, c.DeviceSeed, v, nil); err != nil {
				return err
			}
		}
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM changes").Scan(&actual); err != nil {
			return err
		}
		if expected != actual {
			return vault.ErrCorrupt
		}
		return nil
	})
}

func (s *SecretStore) Get(ctx context.Context, name, alias string) (Secret, []byte, error) {
	var item Secret
	var value []byte
	err := s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		if v.conflicted(alias) {
			return vault.ErrConflict
		}
		if _, ok := v.Items[alias]; !ok {
			return vault.ErrNotFound
		}
		return verifyLog(ctx, tx, c.DeviceSeed, v, func(_ int64, edit change) error {
			found, data := edit.Item, edit.Value
			if found.Name == alias && v.Items[alias] == found {
				item = found
				value = bytes.Clone(data)
			}
			return nil
		})
	})
	if err != nil {
		clear(value)
		return Secret{}, nil, err
	}
	return item, value, nil
}
