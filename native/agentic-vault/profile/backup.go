package profile

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"

	vault "agentic-vault"
)

const MaxBackupBytes = 64 << 20

type snapshot struct {
	Vault
	Secrets []entry
}

type entry struct {
	Secret
	Data []byte
}

func wipe(snapshots []snapshot) {
	for _, v := range snapshots {
		for _, e := range v.Secrets {
			clear(e.Data)
		}
	}
}

func (s *SecretStore) Backup(ctx context.Context) (archive, kit []byte, err error) {
	var snapshots []snapshot
	defer func() { wipe(snapshots) }()
	size := 0
	err = s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		for _, v := range c.Vaults {
			if len(v.conflicts) > 0 {
				return vault.ErrConflict
			}
			snapshots = append(snapshots, snapshot{Vault: v.Vault})
			current := &snapshots[len(snapshots)-1]
			err := verifyLog(ctx, tx, c.DeviceSeed, v, func(_ int64, edit change) error {
				item, data := edit.Item, edit.Value
				if v.Items[item.Name] != item {
					return nil
				}
				size += len(data)
				if size > MaxBackupBytes*3/4 {
					return vault.ErrInvalidValue
				}
				current.Secrets = append(current.Secrets, entry{Secret: item, Data: bytes.Clone(data)})
				return nil
			})
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	plain, err := json.Marshal(snapshots)
	if err != nil {
		return nil, nil, vault.ErrCorrupt
	}
	defer clear(plain)
	if len(plain)+gcmOverhead > MaxBackupBytes {
		return nil, nil, vault.ErrInvalidValue
	}
	kit = randomKey()
	archive, err = seal(kit, plain, []byte(format+"/backup"))
	return archive, kit, err
}

func Restore(ctx context.Context, dir string, passphrase, archive, kit []byte) (*SecretStore, error) {
	if len(archive) > MaxBackupBytes {
		return nil, vault.ErrInvalidValue
	}
	plain, err := unseal(kit, archive, []byte(format+"/backup"))
	if err != nil {
		return nil, vault.ErrCorrupt
	}
	defer clear(plain)
	var snapshots []snapshot
	if json.Unmarshal(plain, &snapshots) != nil {
		return nil, vault.ErrCorrupt
	}
	defer wipe(snapshots)
	return initialize(ctx, dir, passphrase, func(tx *sql.Tx, c *catalog) error {
		for _, snap := range snapshots {
			if !validName(snap.Name) || !validName(snap.ID) || c.Vaults[snap.Name] != nil {
				return vault.ErrCorrupt
			}
			v := newVault(snap.Name)
			v.ID = snap.ID
			c.Vaults[v.Name] = v
			for _, e := range snap.Secrets {
				if !ValidPath(v.Name+"/"+e.Name) || len(v.Heads[e.ID]) != 0 || !validName(e.ID) || !validName(e.FieldID) || !validName(string(e.Type)) || !validName(string(e.Revision)) || !validValue(e.Type, e.Data) {
					return vault.ErrCorrupt
				}
				if _, exists := v.Items[e.Name]; exists {
					return vault.ErrCorrupt
				}
				if err := appendChange(ctx, tx, c.DeviceSeed, v, change{Item: e.Secret, Value: e.Data}); err != nil {
					return err
				}
			}
		}
		return nil
	})
}
