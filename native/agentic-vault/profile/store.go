package profile

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	vault "agentic-vault"
	_ "modernc.org/sqlite"
)

const (
	format          = "agentic-vault/local/1"
	catalogFormat   = format + "/argon2id-v19-m65536-t3-p4/namespaces-v2"
	MaxSecretBytes  = 4 << 20
	maxCatalogBytes = 16 << 20
	gcmOverhead     = 12 + 16
)

var (
	ErrExists     = errors.New("profile already exists, choose a new directory")
	ErrPrivate    = errors.New("profile requires a private directory and regular database file")
	ErrPassphrase = errors.New("use a passphrase of 12 to 1024 bytes")
)

type Vault struct {
	ID   string
	Name string
}

type Secret struct {
	ID       string
	FieldID  string
	Name     string
	Type     vault.Type
	Revision vault.Revision
}

type vaultState struct {
	HostHash []byte
	Vault
	Key       []byte
	Last      []byte
	Sequence  int64
	Items     map[string]Secret `json:"-"`
	conflicts map[string]bool
	Heads     map[string][]Version
	Peers     map[string]*Peer
}

type catalog struct {
	Generation string
	Clients    map[string]*client
	Events     []Event
	DeviceSeed []byte
	Vaults     map[string]*vaultState
}

func (c *catalog) clearKeys() {
	clear(c.DeviceSeed)
	for _, v := range c.Vaults {
		clear(v.Key)
	}
}

type SecretStore struct {
	generation *string
	mu         sync.Mutex
	db         *sql.DB
	key        []byte
	salt       []byte
}

func (*SecretStore) Format(state fmt.State, verb rune) {
	_, _ = io.WriteString(state, "[locked content]")
}

func randomKey() []byte {
	k := make([]byte, 32)
	rand.Read(k)
	return k
}

func seal(key, plain, aad []byte) ([]byte, error) {
	a, err := cipherFor(key)
	if err != nil {
		return nil, err
	}
	return a.Seal(nil, nil, plain, aad), nil
}

func cipherFor(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, vault.ErrCorrupt
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, vault.ErrCorrupt
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func unseal(key, data, aad []byte) ([]byte, error) {
	a, err := cipherFor(key)
	if err != nil || len(data) < a.Overhead() {
		return nil, vault.ErrCorrupt
	}
	v, err := a.Open(nil, nil, data, aad)
	if err != nil {
		return nil, vault.ErrCorrupt
	}
	return v, nil
}

func Create(ctx context.Context, dir string, passphrase []byte) (*SecretStore, error) {
	return initialize(ctx, dir, passphrase, nil)
}

func initialize(ctx context.Context, dir string, passphrase []byte, restore func(*sql.Tx, *catalog) error) (*SecretStore, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(passphrase) < 12 || len(passphrase) > 1024 {
		return nil, ErrPassphrase
	}
	if dir == "" {
		return nil, ErrPrivate
	}
	if err := os.MkdirAll(filepath.Dir(dir), 0700); err != nil {
		return nil, ErrPrivate
	}
	if err := os.Mkdir(dir, 0700); err != nil {
		if errors.Is(err, os.ErrExist) {
			return nil, ErrExists
		}
		return nil, ErrPrivate
	}
	f, err := os.OpenFile(filepath.Join(dir, "profile.db"), os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil || f.Close() != nil {
		return nil, ErrPrivate
	}
	db, err := database(dir)
	if err != nil {
		return nil, err
	}
	s := &SecretStore{db: db, salt: randomKey()}
	s.key = derive(passphrase, s.salt)
	ok := false
	defer func() {
		if !ok {
			s.Lock()
		}
	}()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(ctx, `CREATE TABLE profile (
   id INTEGER PRIMARY KEY CHECK(id=1), format TEXT NOT NULL,
   salt BLOB NOT NULL, contents BLOB NOT NULL
 ) STRICT;
 CREATE TABLE changes (
   vault_id TEXT NOT NULL, seq INTEGER NOT NULL, body BLOB NOT NULL,
   signature BLOB NOT NULL, PRIMARY KEY(vault_id,seq)
 ) STRICT;`)
	if err != nil {
		return nil, err
	}
	c := &catalog{DeviceSeed: randomKey(), Vaults: make(map[string]*vaultState)}
	defer c.clearKeys()
	if restore != nil {
		if err := restore(tx, c); err != nil {
			return nil, err
		}
	}
	if err := s.save(ctx, tx, c); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	ok = true
	return s, nil
}

func database(dir string) (*sql.DB, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, ErrPrivate
	}
	path := filepath.Join(abs, "profile.db")
	d, err := os.Lstat(abs)
	if err != nil || !d.IsDir() || d.Mode().Perm()&0077 != 0 {
		return nil, ErrPrivate
	}
	f, err := os.Lstat(path)
	if err != nil || !f.Mode().IsRegular() || f.Mode().Perm()&0077 != 0 {
		return nil, ErrPrivate
	}
	u := url.URL{Scheme: "file", Path: path}
	u.RawQuery = url.Values{"mode": {"rw"}, "_txlock": {"immediate"}, "_pragma": {"busy_timeout(5000)", "synchronous(FULL)", "trusted_schema(OFF)", "temp_store(MEMORY)"}}.Encode()
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, vault.ErrUnavailable
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func Open(ctx context.Context, dir string, passphrase []byte) (*SecretStore, error) {
	if len(passphrase) > 1024 || len(passphrase) == 0 {
		return nil, vault.ErrLocked
	}
	db, err := database(dir)
	if err != nil {
		return nil, err
	}
	s := &SecretStore{db: db}
	var storedFormat string
	err = db.QueryRowContext(ctx, "SELECT format, salt FROM profile WHERE id=1 AND length(format)<=128 AND length(salt)=32").Scan(&storedFormat, &s.salt)
	if err != nil || len(s.salt) != 32 {
		db.Close()
		return nil, vault.ErrCorrupt
	}
	if storedFormat != catalogFormat {
		db.Close()
		if storedFormat == format {
			return nil, errors.New("older PBKDF2 profile, use the previous av to back up and restore with this version into a new directory")
		}
		return nil, errors.New("unsupported profile format, use the previous av to back up and restore into a new directory")
	}
	s.key = derive(passphrase, s.salt)
	if err = s.transaction(ctx, false, func(_ *sql.Tx, _ *catalog) error { return nil }); err != nil {
		s.Lock()
		return nil, err
	}
	return s, nil
}

func (s *SecretStore) Lock() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	clear(s.key)
	s.key = nil
	return s.db.Close()
}

func (s *SecretStore) save(ctx context.Context, tx *sql.Tx, c *catalog) error {
	b, err := json.Marshal(c)
	if err != nil {
		return vault.ErrCorrupt
	}
	defer clear(b)
	if len(b) > maxCatalogBytes {
		return vault.ErrInvalidValue
	}
	sealed, err := seal(s.key, b, []byte(catalogFormat))
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT OR REPLACE INTO profile VALUES (1,?,?,?)", catalogFormat, s.salt, sealed)
	return err
}

func (s *SecretStore) transaction(ctx context.Context, write bool, f func(*sql.Tx, *catalog) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.key == nil {
		return vault.ErrLocked
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var contents []byte
	if err := tx.QueryRowContext(ctx, "SELECT contents FROM profile WHERE id=1 AND format=? AND salt=? AND length(contents)<=?", catalogFormat, s.salt, maxCatalogBytes+gcmOverhead).Scan(&contents); err != nil {
		return vault.ErrCorrupt
	}
	raw, err := unseal(s.key, contents, []byte(catalogFormat))
	if err != nil {
		return vault.ErrLocked
	}
	defer clear(raw)
	var c catalog
	if json.Unmarshal(raw, &c) != nil || len(c.DeviceSeed) != ed25519.SeedSize || c.Vaults == nil {
		return vault.ErrCorrupt
	}
	defer c.clearKeys()
	for _, v := range c.Vaults {
		v.indexPaths()
	}
	if s.generation == nil {
		generation := c.Generation
		s.generation = &generation
	} else if *s.generation != c.Generation {
		return vault.ErrLocked
	}
	if err = f(tx, &c); err != nil {
		return err
	}
	if write {
		if err = s.save(ctx, tx, &c); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func validName(name string) bool { return len(name) <= 128 && vault.Type(name).Validate() == nil }

func newVault(name string) *vaultState {
	return &vaultState{Vault: Vault{ID: rand.Text(), Name: name}, Key: randomKey(), Items: make(map[string]Secret), Heads: make(map[string][]Version), conflicts: make(map[string]bool)}
}

func (s *SecretStore) CreateVault(ctx context.Context, name string) (Vault, error) {
	var created Vault
	if !validName(name) {
		return created, vault.ErrInvalidRef
	}
	err := s.transaction(ctx, true, func(_ *sql.Tx, c *catalog) error {
		if c.Vaults[name] != nil {
			return vault.ErrConflict
		}
		v := newVault(name)
		c.Vaults[name] = v
		created = v.Vault
		return nil
	})
	return created, err
}

func (s *SecretStore) Vaults(ctx context.Context) ([]Vault, error) {
	var result []Vault
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		for _, v := range c.Vaults {
			result = append(result, v.Vault)
		}
		return nil
	})
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, err
}

func (s *SecretStore) List(ctx context.Context, path string) ([]Secret, error) {
	if !ValidPath(path) {
		return nil, vault.ErrInvalidRef
	}
	name, prefix, _ := strings.Cut(path, "/")
	var result []Secret
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		for _, item := range v.Items {
			if !Within(item.Name, prefix) {
				continue
			}
			result = append(result, item)
		}
		return nil
	})
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, err
}
