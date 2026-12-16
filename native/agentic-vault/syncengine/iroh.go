package syncengine

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"agentic-vault/profile"
)

const inbound = 1 << 63

type replyFrame struct {
	peer   string
	packet []byte
}

type transport struct {
	input   io.WriteCloser
	writes  sync.Mutex
	mu      sync.Mutex
	next    uint64
	pending map[uint64]chan replyFrame
	done    chan struct{}
	cancel  context.CancelFunc
}

func (e Engine) connect(ctx context.Context, mode, listen string) (*transport, error) {
	seed, err := e.Store.TransportKey(ctx)
	defer clear(seed)
	if err != nil {
		return nil, err
	}
	binary, err := os.Executable()
	if err != nil {
		return nil, err
	}
	path := filepath.Join(filepath.Dir(binary), "av-iroh")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0022 != 0 {
		return nil, errors.New("install av-iroh beside av in a trusted directory (run make)")
	}
	args := []string{mode}
	if listen != "" {
		args = append(args, listen)
	}
	ctx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = []string{}
	input, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		input.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}
	timer := time.AfterFunc(10*time.Second, cancel)
	var peer [32]byte
	_, err = input.Write(seed)
	if err == nil {
		_, err = io.ReadFull(output, peer[:])
	}
	key := ed25519.NewKeyFromSeed(seed)
	defer clear(key)
	if !timer.Stop() || err != nil || !bytes.Equal(peer[:], key[32:]) {
		cancel()
		cmd.Wait()
		return nil, errors.New("Iroh endpoint failed to start, check the UDP bind address and av-iroh version")
	}
	t := &transport{input: input, cancel: cancel, done: make(chan struct{}), pending: make(map[uint64]chan replyFrame)}
	go func() {
		t.read(ctx, output, e.Store)
		cancel()
		cmd.Wait()
		close(t.done)
	}()
	return t, nil
}

func (t *transport) close() {
	if t != nil {
		t.cancel()
		<-t.done
	}
}

func (t *transport) write(id uint64, peer []byte, addr string, data []byte) error {
	if len(peer) != 32 || len(addr) > 255 || len(data) > maxWire {
		return ErrDelivery
	}
	header := binary.BigEndian.AppendUint64(nil, id)
	header = append(header, peer...)
	header = append(header, byte(len(addr)))
	header = append(header, addr...)
	header = binary.BigEndian.AppendUint32(header, uint32(len(data)))
	t.writes.Lock()
	defer t.writes.Unlock()
	if _, err := t.input.Write(header); err != nil {
		return err
	}
	_, err := t.input.Write(data)
	return err
}

func (t *transport) read(ctx context.Context, output io.Reader, store *profile.SecretStore) {
	var header [44]byte
	for {
		if _, err := io.ReadFull(output, header[:]); err != nil {
			return
		}
		id := binary.BigEndian.Uint64(header[:])
		peer := bytes.Clone(header[8:40])
		size := binary.BigEndian.Uint32(header[40:])
		if size > maxWire {
			return
		}
		data := make([]byte, size)
		if _, err := io.ReadFull(output, data); err != nil {
			return
		}
		if id >= inbound {
			var response []byte
			var packet profile.Packet
			err := json.Unmarshal(data, &packet)
			if err == nil {
				name, err := store.Receive(ctx, packet, hex.EncodeToString(peer))
				if err == nil {
					reply, err := store.Pack(ctx, name, packet.From)
					if err == nil {
						response, _ = json.Marshal(reply)
					}
				}
			}
			if t.write(id, peer, "", response) != nil {
				return
			}
			continue
		}
		t.mu.Lock()
		ch := t.pending[id]
		t.mu.Unlock()
		if ch != nil {
			ch <- replyFrame{hex.EncodeToString(peer), data}
		}
	}
}

func (t *transport) exchange(ctx context.Context, pair profile.Pair, p profile.Packet) (profile.Packet, error) {
	var packet profile.Packet
	peer, err := hex.DecodeString(pair.Endpoint)
	if err != nil || t == nil {
		return packet, ErrDelivery
	}
	data, err := json.Marshal(p)
	if err != nil {
		return packet, err
	}
	addr := pair.Address
	if addr == "auto" {
		addr = ""
	}
	ch := make(chan replyFrame, 1)
	t.mu.Lock()
	t.next++
	id := t.next
	t.pending[id] = ch
	t.mu.Unlock()
	defer func() { t.mu.Lock(); delete(t.pending, id); t.mu.Unlock() }()
	if err := t.write(id, peer, addr, data); err != nil {
		return packet, err
	}
	timer := time.NewTimer(30 * time.Second)
	defer timer.Stop()
	select {
	case reply := <-ch:
		if reply.peer != pair.Endpoint || json.Unmarshal(reply.packet, &packet) != nil {
			return profile.Packet{}, ErrDelivery
		}
		return packet, nil
	case <-ctx.Done():
		return packet, ctx.Err()
	case <-t.done:
		return packet, ErrDelivery
	case <-timer.C:
		return packet, ErrDelivery
	}
}
