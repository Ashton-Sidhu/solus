package provider

import (
	"bytes"
	"crypto/rand"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/crypto/ssh"
)

type SSHRoute struct {
	User      string
	Host      string
	Port      string
	HostKey   []byte
	PublicKey []byte
}

type SSHProof struct {
	Binding []byte
	Data    []byte
}

var userPattern = regexp.MustCompile(`^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$`)
var hostPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$`)

func NewSSHRoute(destination string, hostKey []byte) (*SSHRoute, error) {
	u, err := url.Parse(destination)
	if err != nil || u.Scheme != "ssh" || u.User == nil || !userPattern.MatchString(u.User.Username()) || !hostPattern.MatchString(u.Hostname()) && net.ParseIP(u.Hostname()) == nil {
		return nil, ErrInvalid
	}
	port := u.Port()
	if port == "" {
		port = "22"
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 || strconv.Itoa(n) != port || destination != "ssh://"+u.User.Username()+"@"+u.Host {
		return nil, ErrInvalid
	}
	key, err := ssh.ParsePublicKey(hostKey)
	if err != nil || key.Type() != ssh.KeyAlgoED25519 && key.Type() != ssh.KeyAlgoECDSA256 && key.Type() != ssh.KeyAlgoRSA {
		return nil, ErrInvalid
	}
	return &SSHRoute{User: u.User.Username(), Host: u.Hostname(), Port: port, HostKey: key.Marshal()}, nil
}

func (r SSHRoute) Fingerprint() string {
	key, err := ssh.ParsePublicKey(r.HostKey)
	if err != nil {
		return ""
	}
	return ssh.FingerprintSHA256(key)
}

func SSHSigner(value []byte) (ssh.Signer, error) {
	signer, err := ssh.ParsePrivateKey(value)
	if err != nil || signer.PublicKey().Type() != ssh.KeyAlgoED25519 {
		return nil, ErrInvalid
	}
	return signer, nil
}

func (r SSHRoute) VerifyBinding(binding []byte) ([]byte, error) {
	var b struct {
		Key, Session, Signature []byte
		Forwarded               bool
	}
	if len(binding) > 4096 || ssh.Unmarshal(binding, &b) != nil || b.Forwarded || !bytes.Equal(b.Key, r.HostKey) || len(b.Session) < 32 || len(b.Session) > 64 {
		return nil, ErrInvalid
	}
	host, err := ssh.ParsePublicKey(b.Key)
	var sig ssh.Signature
	if err != nil || ssh.Unmarshal(b.Signature, &sig) != nil || len(sig.Rest) != 0 || sig.Format == ssh.KeyAlgoRSA || host.Verify(b.Session, &sig) != nil {
		return nil, ErrInvalid
	}
	return b.Session, nil
}

func (r SSHRoute) Sign(value []byte, p SSHProof) (*ssh.Signature, error) {
	sid, err := r.VerifyBinding(p.Binding)
	if err != nil {
		return nil, err
	}
	signer, err := SSHSigner(value)
	if err != nil || !bytes.Equal(signer.PublicKey().Marshal(), r.PublicKey) {
		return nil, ErrInvalid
	}
	for _, method := range []string{"publickey", "publickey-hostbound-v00@openssh.com"} {
		packet := ssh.Marshal(struct {
			Session               []byte
			Message               byte
			User, Service, Method string
			Signed                bool
			Algorithm             string
			Key                   []byte
		}{
			sid, 50, r.User, "ssh-connection", method, true, ssh.KeyAlgoED25519, r.PublicKey,
		})
		if strings.HasPrefix(method, "publickey-hostbound") {
			packet = append(packet, ssh.Marshal(struct{ Key []byte }{r.HostKey})...)
		}
		if bytes.Equal(packet, p.Data) {
			return signer.Sign(rand.Reader, packet)
		}
	}
	return nil, ErrInvalid
}
