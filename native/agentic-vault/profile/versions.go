package profile

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"maps"
	"sort"

	vault "agentic-vault"
)

type clock map[string]int64
type Version struct {
	Item     Secret
	Deleted  bool
	Clock    clock
	Sequence int64
}

func covers(a, b clock) bool {
	for id, n := range b {
		if a[id] < n {
			return false
		}
	}
	return true
}

func advance(previous []Version, author string, seq int64) clock {
	result := clock{}
	for _, v := range previous {
		for k, n := range v.Clock {
			result[k] = max(result[k], n)
		}
	}
	result[author] = max(result[author]+1, seq)
	return result
}

func merge(heads []Version, next Version) ([]Version, bool, error) {
	result := make([]Version, 0, len(heads)+1)
	for _, h := range heads {
		if covers(h.Clock, next.Clock) {
			if maps.Equal(h.Clock, next.Clock) && (h.Item != next.Item || h.Deleted != next.Deleted) {
				return nil, false, vault.ErrCorrupt
			}
			return heads, false, nil
		}
		if h.Item.Revision == next.Item.Revision {
			return nil, false, vault.ErrCorrupt
		}
		if !covers(next.Clock, h.Clock) {
			result = append(result, h)
		}
	}
	return append(result, next), true, nil
}

func (v *vaultState) indexHeads(heads []Version) {
	for _, h := range heads {
		alias := h.Item.Name
		if len(heads) == 1 && h.Deleted {
			continue
		}
		if len(heads) > 1 || v.Items[alias].ID != "" || v.conflicts[alias] {
			v.conflicts[alias] = true
			delete(v.Items, alias)
		} else {
			v.Items[alias] = h.Item
		}
	}
}

func (v *vaultState) indexPaths() {
	v.Items = make(map[string]Secret, len(v.Heads))
	v.conflicts = make(map[string]bool)
	for _, heads := range v.Heads {
		v.indexHeads(heads)
	}
}

func (v *vaultState) conflicted(alias string) bool { return v.conflicts[alias] }

func (s *SecretStore) Conflicts(ctx context.Context, name string) ([]Version, error) {
	result := []Version{}
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		for _, heads := range v.Heads {
			if len(heads) > 1 || len(heads) == 1 && !heads[0].Deleted && v.conflicted(heads[0].Item.Name) {
				result = append(result, heads...)
			}
		}
		return nil
	})
	sort.Slice(result, func(i, j int) bool { return result[i].Sequence < result[j].Sequence })
	return result, err
}

func (s *SecretStore) Resolve(ctx context.Context, name, alias string, revision vault.Revision) error {
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		if !v.conflicted(alias) {
			return vault.ErrConflict
		}
		var chosen change
		var others []Secret
		var selected Version
		for _, heads := range v.Heads {
			for _, h := range heads {
				if h.Item.Name == alias && h.Item.Revision == revision && (len(heads) > 1 || !h.Deleted) {
					selected = h
				}
			}
		}
		if selected.Sequence == 0 {
			return vault.ErrConflict
		}
		if len(v.Heads[selected.Item.ID]) == 1 {
			for id, heads := range v.Heads {
				if id == selected.Item.ID {
					continue
				}
				for _, h := range heads {
					if h.Item.Name != alias {
						continue
					}
					if len(heads) > 1 {
						return vault.ErrConflict
					}
					if !h.Deleted {
						others = append(others, h.Item)
					}
				}
			}
		}
		err := verifyLog(ctx, tx, c.DeviceSeed, v, func(seq int64, edit change) error {
			if seq == selected.Sequence {
				chosen = change{Item: edit.Item, Deleted: edit.Deleted, Value: bytes.Clone(edit.Value)}
			}
			return nil
		})
		defer clear(chosen.Value)
		if err != nil {
			return err
		}
		for _, item := range others {
			item.Revision = vault.Revision(rand.Text())
			if err := appendChange(ctx, tx, c.DeviceSeed, v, change{Item: item, Deleted: true}); err != nil {
				return err
			}
		}
		chosen.Item.Revision = vault.Revision(rand.Text())
		return appendChange(ctx, tx, c.DeviceSeed, v, chosen)
	})
}

func rotateKey(ctx context.Context, tx *sql.Tx, c *catalog, v *vaultState) error {
	fresh := newVault(v.Name)
	fresh.ID = v.ID
	staging := rand.Text()
	defer clear(fresh.Key)
	err := verifyLog(ctx, tx, c.DeviceSeed, v, func(_ int64, edit change) error {
		return writeChange(ctx, tx, c.DeviceSeed, fresh, staging, edit)
	})
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM changes WHERE vault_id=?", v.ID); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "UPDATE changes SET vault_id=? WHERE vault_id=?", v.ID, staging); err != nil {
		return err
	}
	clear(v.Key)
	v.Key = bytes.Clone(fresh.Key)
	v.Last = fresh.Last
	v.Heads = fresh.Heads
	return nil
}

func (s *SecretStore) RotateKey(ctx context.Context, name string) error {
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		return rotateKey(ctx, tx, c, v)
	})
}
