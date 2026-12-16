package profile

import (
	"context"
	"database/sql"

	"golang.org/x/crypto/argon2"
)

func derive(passphrase, salt []byte) []byte {
	return argon2.IDKey(passphrase, salt, 3, 64*1024, 4, 32)
}

func (s *SecretStore) ChangePassphrase(ctx context.Context, next []byte) error {
	if len(next) < 12 || len(next) > 1024 {
		return ErrPassphrase
	}
	salt := randomKey()
	key := derive(next, salt)
	defer clear(key)
	err := s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		replacement := SecretStore{key: key, salt: salt}
		return replacement.save(ctx, tx, c)
	})
	if err != nil {
		return err
	}
	return s.Lock()
}
