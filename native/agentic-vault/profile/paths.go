package profile

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"strings"

	vault "agentic-vault"
)

const MaxPath = 2048

func ValidPath(path string) bool {
	if len(path) > MaxPath {
		return false
	}
	for part := range strings.SplitSeq(path, "/") {
		if !validName(part) {
			return false
		}
	}
	return true
}

func SplitSecret(path string) (string, string, error) {
	name, alias, ok := strings.Cut(path, "/")
	if !ok || !ValidPath(path) {
		return "", "", vault.ErrInvalidRef
	}
	return name, alias, nil
}

func Within(path, root string) bool {
	return root == "" || path == root || strings.HasPrefix(path, root+"/")
}

func (s *SecretStore) Move(ctx context.Context, source, destination string, expected vault.Revision) (Secret, error) {
	var moved Secret
	name, from, err := SplitSecret(source)
	if err != nil {
		return Secret{}, err
	}
	target, to, err := SplitSecret(destination)
	if err != nil || target != name || from == to || expected == "" {
		return Secret{}, vault.ErrInvalidRef
	}
	err = s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		item := v.Items[from]
		if v.conflicted(from) || v.conflicted(to) || item.Revision != expected || v.Items[to].ID != "" {
			return vault.ErrConflict
		}
		if item.Type == hostType {
			return ErrDenied
		}
		var data []byte
		err := verifyLog(ctx, tx, c.DeviceSeed, v, func(seq int64, edit change) error {
			if seq == v.Heads[item.ID][0].Sequence {
				data = bytes.Clone(edit.Value)
			}
			return nil
		})
		defer clear(data)
		if err != nil {
			return err
		}
		item.Name = to
		item.Revision = vault.Revision(rand.Text())
		moved = item
		return appendChange(ctx, tx, c.DeviceSeed, v, change{Item: item, Value: data})
	})
	if err != nil {
		return Secret{}, err
	}
	return moved, nil
}
