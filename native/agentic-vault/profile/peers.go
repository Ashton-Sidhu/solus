package profile

import (
	"context"
	"crypto/ecdh"
	"crypto/ed25519"
	"crypto/hkdf"
	"crypto/hpke"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	vault "agentic-vault"
)

const MaxPacket = 10 << 20
const wire = "agentic-vault/pair/2"

var ErrPeer = errors.New("unpaired device or invalid exchange")
var encode = base64.RawURLEncoding

type Peer struct {
	Address, Endpoint   string
	Received, Confirmed int64
	Updated             int64
}

type Pair struct {
	Peer
	Vault, Local, Remote string
	Sequence             int64
}

type payload struct {
	After, Through, Ack int64
	Changes             []change
}

type Packet struct {
	Through, Ack    int64
	From, To        string
	Body, Signature []byte
}

func deviceID(seed []byte) string {
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	return encode.EncodeToString(key[32:])
}

func exchangeKey(seed []byte) *ecdh.PrivateKey {
	raw, err := hkdf.Key(sha256.New, seed, nil, wire+"/x25519", 32)
	if err != nil {
		panic(err)
	}
	defer clear(raw)
	key, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		panic(err)
	}
	return key
}

func ticket(c *catalog, v *vaultState) string {
	return identity(c.DeviceSeed, v.ID)
}

func identity(seed []byte, id string) string {
	return deviceID(seed) + "." + encode.EncodeToString(exchangeKey(seed).PublicKey().Bytes()) + "." + id
}

func (edit change) commitment() []byte {
	edit.Proof = nil
	data, _ := json.Marshal(edit)
	defer clear(data)
	return digest([]byte(wire+"/edit/"), data)
}

func (edit *change) sign(seed []byte, id string) {
	edit.Origin = identity(seed, id)
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	edit.Proof = ed25519.Sign(key, edit.commitment())
}

func parseTicket(code string) (ed25519.PublicKey, *ecdh.PublicKey, error) {
	parts := strings.Split(code, ".")
	if len(parts) != 3 || !validName(parts[2]) || len(parts[2]) < 26 || len(parts[2]) > 52 {
		return nil, nil, ErrPeer
	}
	signing, e := encode.DecodeString(parts[0])
	if e != nil || len(signing) != 32 || encode.EncodeToString(signing) != parts[0] {
		return nil, nil, ErrPeer
	}
	raw, e := encode.DecodeString(parts[1])
	if e != nil || len(raw) != 32 || encode.EncodeToString(raw) != parts[1] {
		return nil, nil, ErrPeer
	}
	key, e := ecdh.X25519().NewPublicKey(raw)
	if e != nil {
		return nil, nil, ErrPeer
	}
	return signing, key, nil
}

func transportKey(seed []byte) []byte {
	key, err := hkdf.Key(sha256.New, seed, nil, "agentic-vault/iroh/1", ed25519.SeedSize)
	if err != nil {
		panic(err)
	}
	return key
}

func (s *SecretStore) TransportKey(ctx context.Context) ([]byte, error) {
	var key []byte
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		key = transportKey(c.DeviceSeed)
		return nil
	})
	return key, err
}

func SplitCode(code string) (string, string, error) {
	record, endpoint, found := strings.Cut(code, ":")
	_, _, err := parseTicket(record)
	raw, e := hex.DecodeString(endpoint)
	if err != nil || !found || e != nil || len(raw) != 32 || hex.EncodeToString(raw) != endpoint {
		return "", "", ErrPeer
	}
	return record, endpoint, nil
}

func (s *SecretStore) Ticket(ctx context.Context, name string) (string, error) {
	var code string
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		seed := transportKey(c.DeviceSeed)
		defer clear(seed)
		key := ed25519.NewKeyFromSeed(seed)
		defer clear(key)
		code = ticket(c, v) + ":" + hex.EncodeToString(key[32:])
		return nil
	})
	return code, err
}

func (s *SecretStore) Pair(ctx context.Context, name, code, address string) error {
	code, endpoint, err := SplitCode(code)
	if err != nil {
		return err
	}
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil {
			return vault.ErrNotFound
		}
		if strings.HasPrefix(code, deviceID(c.DeviceSeed)+".") {
			return ErrPeer
		}
		if v.Peers == nil {
			v.Peers = map[string]*Peer{}
		}
		if v.Peers[code] != nil {
			if v.Peers[code].Endpoint != "" && v.Peers[code].Endpoint != endpoint {
				return ErrPeer
			}
			v.Peers[code].Endpoint = endpoint
			v.Peers[code].Address = address
			return nil
		}
		if len(v.Peers) >= 64 {
			return ErrPeer
		}
		v.Peers[code] = &Peer{Address: address, Endpoint: endpoint}
		return verifyLog(ctx, tx, c.DeviceSeed, v, nil)
	})
}

func (s *SecretStore) RemovePeer(ctx context.Context, name, code string) error {
	record, endpoint, err := SplitCode(code)
	if err != nil {
		if _, _, e := parseTicket(code); e != nil {
			return ErrPeer
		}
	} else {
		code = record
	}
	return s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil || v.Peers[code] == nil || v.Peers[code].Endpoint != endpoint {
			return ErrPeer
		}
		delete(v.Peers, code)
		return rotateKey(ctx, tx, c, v)
	})
}

func (s *SecretStore) Pairs(ctx context.Context) ([]Pair, error) {
	var result []Pair
	err := s.transaction(ctx, false, func(_ *sql.Tx, c *catalog) error {
		for _, v := range c.Vaults {
			for code, p := range v.Peers {
				result = append(result, Pair{*p, v.Name, ticket(c, v), code, v.Sequence})
			}
		}
		return nil
	})
	return result, err
}

func (p Packet) header() []byte {
	return []byte(wire + "/" + p.From + "/" + p.To + "/" + strconv.FormatInt(p.Through, 10) + "/" + strconv.FormatInt(p.Ack, 10))
}

func (s *SecretStore) Pack(ctx context.Context, name, remote string) (Packet, error) {
	var packet Packet
	err := s.transaction(ctx, false, func(tx *sql.Tx, c *catalog) error {
		v := c.Vaults[name]
		if v == nil || v.Peers[remote] == nil {
			return ErrPeer
		}
		peer := v.Peers[remote]
		_, recipient, err := parseTicket(remote)
		if err != nil {
			return err
		}
		packet.From = ticket(c, v)
		packet.To = remote
		batch := payload{After: peer.Confirmed, Through: v.Sequence, Ack: peer.Received}
		defer func() {
			for _, edit := range batch.Changes {
				clear(edit.Value)
			}
		}()
		total := 0
		err = verifyLog(ctx, tx, c.DeviceSeed, v, func(seq int64, edit change) error {
			if seq <= batch.After || seq > batch.Through {
				return nil
			}
			for _, h := range v.Heads[edit.Item.ID] {
				if h.Sequence != seq {
					continue
				}
				if total+len(edit.Value) > MaxSecretBytes || len(batch.Changes) >= 64 {
					batch.Through = seq - 1
					return nil
				}
				total += len(edit.Value)
				edit.Value = append([]byte(nil), edit.Value...)
				batch.Changes = append(batch.Changes, edit)
			}
			return nil
		})
		if err != nil {
			return err
		}
		packet.Through, packet.Ack = batch.Through, batch.Ack
		raw, err := json.Marshal(batch)
		if err != nil {
			return err
		}
		defer clear(raw)
		pub, err := hpke.NewDHKEMPublicKey(recipient)
		if err != nil {
			return ErrPeer
		}
		packet.Body, err = hpke.Seal(pub, hpke.HKDFSHA256(), hpke.AES256GCM(), packet.header(), raw)
		if err != nil || len(packet.Body) > MaxPacket {
			return ErrPeer
		}
		key := ed25519.NewKeyFromSeed(c.DeviceSeed)
		defer clear(key)
		packet.Signature = ed25519.Sign(key, digest(packet.header(), packet.Body))
		return nil
	})
	return packet, err
}

func validateChange(edit change) bool {
	item := edit.Item
	if !ValidPath(item.Name) || !validName(item.ID) || !validName(item.FieldID) || !validName(string(item.Revision)) || !validName(string(item.Type)) {
		return false
	}
	if len(edit.Clock) == 0 || len(edit.Clock) > 128 {
		return false
	}
	for id, n := range edit.Clock {
		if len(id) != 43 || !validName(id) || n < 1 || n >= 1<<60 {
			return false
		}
	}
	if edit.Deleted {
		return len(edit.Value) == 0
	}
	return validValue(item.Type, edit.Value)
}

func (p Packet) Verify() bool {
	if len(p.Body) > MaxPacket || len(p.From) > 140 || len(p.To) > 140 || p.Ack < 0 || p.Through < 0 {
		return false
	}
	pub, _, err := parseTicket(p.From)
	return err == nil && ed25519.Verify(pub, digest(p.header(), p.Body), p.Signature)
}

func (s *SecretStore) Receive(ctx context.Context, p Packet, endpoint string) (string, error) {
	if !p.Verify() {
		return "", ErrPeer
	}
	var err error
	var name string
	err = s.transaction(ctx, true, func(tx *sql.Tx, c *catalog) error {
		var v *vaultState
		for _, candidate := range c.Vaults {
			if candidate.Peers[p.From] != nil && candidate.Peers[p.From].Endpoint == endpoint && ticket(c, candidate) == p.To {
				v = candidate
				break
			}
		}
		if v == nil {
			return ErrPeer
		}
		name = v.Name
		peer := v.Peers[p.From]
		key, err := hpke.NewDHKEMPrivateKey(exchangeKey(c.DeviceSeed))
		if err != nil {
			return ErrPeer
		}
		raw, err := hpke.Open(key, hpke.HKDFSHA256(), hpke.AES256GCM(), p.header(), p.Body)
		if err != nil {
			return ErrPeer
		}
		defer clear(raw)
		var batch payload
		defer func() {
			for _, edit := range batch.Changes {
				clear(edit.Value)
			}
		}()
		if json.Unmarshal(raw, &batch) != nil || len(batch.Changes) > 64 || batch.After < 0 || batch.After > peer.Received || batch.Through < batch.After || batch.Ack < 0 || batch.Ack > v.Sequence {
			return ErrPeer
		}
		if batch.Through != p.Through || batch.Ack != p.Ack || batch.Through < peer.Received || batch.Ack < peer.Confirmed {
			return ErrPeer
		}
		if batch.Through > peer.Received {
			if err = verifyLog(ctx, tx, c.DeviceSeed, v, nil); err != nil {
				return err
			}
			for _, edit := range batch.Changes {
				author, _, authErr := parseTicket(edit.Origin)
				if authErr != nil || !validateChange(edit) || edit.Clock[encode.EncodeToString(author)] == 0 || !ed25519.Verify(author, edit.commitment(), edit.Proof) {
					return ErrPeer
				}
				heads := v.Heads[edit.Item.ID]
				_, added, err := merge(heads, Version{edit.Item, edit.Deleted, edit.Clock, 0})
				if err != nil {
					return err
				}
				if !added {
					continue
				}
				if v.Peers[edit.Origin] == nil {
					return ErrPeer
				}
				if err = appendChange(ctx, tx, c.DeviceSeed, v, edit); err != nil {
					return err
				}
			}
		}
		peer.Received = batch.Through
		peer.Confirmed = max(peer.Confirmed, batch.Ack)
		peer.Updated = time.Now().Unix()
		return nil
	})
	return name, err
}
