package broker

import (
	"bytes"
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"

	"agentic-vault/internal/provider"
	"agentic-vault/profile"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

type jobAgent struct {
	ctx     context.Context
	client  Client
	route   string
	target  provider.SSHRoute
	binding []byte
	signed  bool
	used    *atomic.Bool
}

func (a *jobAgent) List() ([]*agent.Key, error) {
	return []*agent.Key{{Format: ssh.KeyAlgoED25519, Blob: a.target.PublicKey}}, nil
}

func (a *jobAgent) Extension(kind string, data []byte) ([]byte, error) {
	if kind != "session-bind@openssh.com" || a.binding != nil {
		return nil, agent.ErrExtensionUnsupported
	}
	if _, err := a.target.VerifyBinding(data); err != nil {
		return nil, profile.ErrDenied
	}
	a.binding = bytes.Clone(data)
	return nil, nil
}

func (a *jobAgent) SignWithFlags(key ssh.PublicKey, data []byte, flags agent.SignatureFlags) (*ssh.Signature, error) {
	if flags != 0 || a.binding == nil || a.signed || !bytes.Equal(key.Marshal(), a.target.PublicKey) {
		return nil, profile.ErrDenied
	}
	a.signed = true
	res := a.client.send(a.ctx, Request{Action: "sign", Route: a.route, Proof: &provider.SSHProof{Binding: a.binding, Data: data}})
	if res.Status != "ok" || res.Signature == nil {
		return nil, profile.ErrDenied
	}
	a.used.Store(true)
	return res.Signature, nil
}

func (*jobAgent) Sign(ssh.PublicKey, []byte) (*ssh.Signature, error) { return nil, profile.ErrDenied }
func (*jobAgent) Signers() ([]ssh.Signer, error)                     { return nil, profile.ErrDenied }
func (*jobAgent) Add(agent.AddedKey) error                           { return profile.ErrDenied }
func (*jobAgent) Remove(ssh.PublicKey) error                         { return profile.ErrDenied }
func (*jobAgent) RemoveAll() error                                   { return profile.ErrDenied }
func (*jobAgent) Lock([]byte) error                                  { return profile.ErrDenied }
func (*jobAgent) Unlock([]byte) error                                { return profile.ErrDenied }

func (c Client) sshJob(ctx context.Context, route string, target provider.SSHRoute, args []string) Job {
	failed := Job{Version: Version, Status: "failed", ExitCode: -1}
	dir, err := os.MkdirTemp("/tmp", "av-ssh-")
	if err != nil {
		return failed
	}
	defer os.RemoveAll(dir)
	host, err := ssh.ParsePublicKey(target.HostKey)
	if err != nil {
		return failed
	}
	name := target.Host
	if target.Port != "22" {
		name = "[" + target.Host + "]:" + target.Port
	}
	known := filepath.Join(dir, "known_hosts")
	if err := os.WriteFile(known, append([]byte(name+" "), ssh.MarshalAuthorizedKey(host)...), 0600); err != nil {
		return failed
	}
	socket := filepath.Join(dir, "agent")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return failed
	}
	ctx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	var used atomic.Bool
	go func() {
		defer close(done)
		for !used.Load() {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			stop := context.AfterFunc(ctx, func() { conn.Close() })
			agent.ServeAgent(&jobAgent{ctx: ctx, client: c, route: route, target: target, used: &used}, conn)
			stop()
			conn.Close()
		}
	}()
	defer func() { cancel(); listener.Close(); <-done }()
	sshArgs := []string{"/usr/bin/ssh", "-F", "/dev/null", "-oBatchMode=yes", "-oForwardAgent=no", "-oClearAllForwardings=yes", "-oIdentitiesOnly=no", "-oIdentityFile=none", "-oPreferredAuthentications=publickey", "-oStrictHostKeyChecking=yes", "-oGlobalKnownHostsFile=/dev/null", "-oUserKnownHostsFile=" + known, "-oUpdateHostKeys=no", "-oConnectTimeout=10", "-p", target.Port, "-l", target.User}
	env := []string{"SSH_AUTH_SOCK=" + socket}
	if filepath.Base(args[0]) == "git" {
		env = append(env, "GIT_SSH_VARIANT=ssh", "GIT_SSH_COMMAND="+strings.Join(sshArgs, " "), "GIT_ALLOW_PROTOCOL=ssh", "GIT_TERMINAL_PROMPT=0")
	} else {
		args = append(sshArgs, append([]string{"--", target.Host}, args[2:]...)...)
	}
	job := runChild(ctx, args, env)
	job.BrokerUsed = used.Load()
	if !job.BrokerUsed && job.Status == "ok" {
		job.Status = "denied"
		job.ExitCode = -1
		job.Stdout = ""
	}
	return job
}
