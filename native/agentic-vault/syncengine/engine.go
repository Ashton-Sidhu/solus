package syncengine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"agentic-vault/profile"
)

const maxWire = 14 << 20

var ErrDelivery = errors.New("peer unavailable or exchange rejected")

type Engine struct {
	Store   *profile.SecretStore
	OnError func(string)
}

func Validate(address string) bool {
	if isDirect(address) {
		return true
	}
	u, err := url.Parse(address)
	if err != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	if u.Scheme == "file" {
		return u.Host == "" && filepath.IsAbs(u.Path)
	}
	return u.Scheme == "https" && u.Hostname() != "" && u.Path == "/v1/mailbox"
}

func decode(r io.Reader) (profile.Packet, error) {
	var packet profile.Packet
	raw, err := io.ReadAll(io.LimitReader(r, maxWire+1))
	if err != nil || len(raw) > maxWire || json.Unmarshal(raw, &packet) != nil {
		return packet, ErrDelivery
	}
	return packet, nil
}

func isDirect(address string) bool {
	if address == "auto" || address == "-" {
		return true
	}
	addr, err := netip.ParseAddrPort(address)
	return err == nil && addr.Port() != 0 && !addr.Addr().IsUnspecified() && !addr.Addr().IsMulticast() && addr.Addr().Zone() == ""
}

func networkMode(peers []profile.Pair) (string, error) {
	mode := ""
	for _, p := range peers {
		if !Validate(p.Address) || isDirect(p.Address) && p.Endpoint == "" {
			return "", errors.New("old peer address, exchange new peer codes and run peer add again")
		}
		if p.Address == "auto" {
			mode = "auto"
		} else if isDirect(p.Address) && mode == "" {
			mode = "direct"
		}
	}
	return mode, nil
}

func mailbox(dir, from, to string) string {
	return filepath.Join(dir, fmt.Sprintf("%x.avsync", sha256.Sum256([]byte(from+"/"+to))))
}

func exchangeFiles(dir string, p profile.Packet) (profile.Packet, error) {
	f, err := os.CreateTemp(dir, ".sending-")
	if err != nil {
		return profile.Packet{}, err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(p)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil || os.Rename(f.Name(), mailbox(dir, p.From, p.To)) != nil {
		return profile.Packet{}, ErrDelivery
	}
	inbox, err := os.Open(mailbox(dir, p.To, p.From))
	if err != nil {
		return profile.Packet{}, err
	}
	defer inbox.Close()
	info, err := inbox.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return profile.Packet{}, ErrDelivery
	}
	return decode(inbox)
}

func exchangeMailbox(ctx context.Context, address string, p profile.Packet) (profile.Packet, error) {
	if !Validate(address) || isDirect(address) {
		return profile.Packet{}, ErrDelivery
	}
	u, _ := url.Parse(address)
	if u.Scheme == "file" {
		return exchangeFiles(u.Path, p)
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return profile.Packet{}, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", address, bytes.NewReader(raw))
	if err != nil {
		return profile.Packet{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 25 * time.Second, Transport: &http.Transport{DisableKeepAlives: true, DisableCompression: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return profile.Packet{}, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return profile.Packet{}, ErrDelivery
	}
	return decode(res.Body)
}

func (e Engine) sync(ctx context.Context, pair profile.Pair, transport *transport) error {
	direct := isDirect(pair.Address)
	for range 64 {
		packet, err := e.Store.Pack(ctx, pair.Vault, pair.Remote)
		if err != nil {
			return err
		}
		var reply profile.Packet
		if direct {
			reply, err = transport.exchange(ctx, pair, packet)
		} else {
			reply, err = exchangeMailbox(ctx, pair.Address, packet)
		}
		if err != nil || reply.From != pair.Remote || reply.To != pair.Local {
			return ErrDelivery
		}
		if _, err = e.Store.Receive(ctx, reply, pair.Endpoint); err != nil {
			return err
		}
		if !direct {
			return nil
		}
		if reply.Ack < packet.Through {
			return ErrDelivery
		}
		if packet.Through >= pair.Sequence && reply.Through <= packet.Ack {
			return nil
		}
	}
	return ErrDelivery
}

func (e Engine) Once(ctx context.Context) error {
	peers, err := e.Store.Pairs(ctx)
	if err != nil {
		return err
	}
	mode, err := networkMode(peers)
	if err != nil {
		return err
	}
	var link *transport
	if mode != "" {
		link, err = e.connect(ctx, mode, "")
		if err != nil {
			return err
		}
		defer link.close()
	}
	var wg sync.WaitGroup
	jobs := make(chan struct{}, 4)
	failures := make(chan string, len(peers))
	for _, pair := range peers {
		if pair.Address == "-" {
			continue
		}
		wg.Go(func() {
			select {
			case jobs <- struct{}{}:
				defer func() { <-jobs }()
			case <-ctx.Done():
				return
			}
			if e.sync(ctx, pair, link) != nil {
				failures <- pair.Vault
			}
		})
	}
	wg.Wait()
	close(failures)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	for name := range failures {
		err = ErrDelivery
		if e.OnError != nil {
			e.OnError(name)
		}
	}
	return err
}

func (e Engine) Run(ctx context.Context, addr string) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var link *transport
	var mode string
	var stopped <-chan struct{}
	defer func() { link.close() }()
	if addr != "" {
		if _, err := netip.ParseAddrPort(addr); err != nil {
			return errors.New("use an IP:port for the Iroh UDP listener")
		}
	}
	type progress struct {
		last    time.Time
		seq     int64
		running bool
	}
	state := map[string]*progress{}
	completed := make(chan *progress, 4)
	timer := time.NewTimer(0)
	defer timer.Stop()
	active := 0
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-stopped:
			return errors.New("Iroh transport stopped")
		case p := <-completed:
			p.running = false
			active--
		case now := <-timer.C:
			pairs, err := e.Store.Pairs(ctx)
			if err != nil {
				return err
			}
			wanted, err := networkMode(pairs)
			if err != nil {
				return err
			}
			if wanted != mode {
				link.close()
				stopped = nil
				link = nil
				if wanted != "" {
					link, err = e.connect(ctx, wanted, addr)
					if err != nil {
						return err
					}
					stopped = link.done
				}
				mode = wanted
				state = map[string]*progress{}
			}
			next := map[string]*progress{}
			for _, pair := range pairs {
				if pair.Address == "-" {
					continue
				}
				id := pair.Local + "/" + pair.Remote
				p := state[id]
				if p == nil {
					p = &progress{}
				}
				next[id] = p
				if active >= 4 || p.running || p.seq == pair.Sequence && now.Sub(p.last) < 15*time.Second {
					continue
				}
				p.last = now
				p.seq = pair.Sequence
				p.running = true
				active++
				current := link
				go func() {
					if e.sync(ctx, pair, current) != nil && e.OnError != nil {
						e.OnError(pair.Vault)
					}
					completed <- p
				}()
			}
			state = next
			timer.Reset(time.Second)
		}
	}
}
