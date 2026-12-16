package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	vault "agentic-vault"
	"agentic-vault/broker"
	"agentic-vault/profile"
	"agentic-vault/syncengine"
)

const usage = `av [--dir DIR] [--passphrase-fd N] [--stdin] COMMAND

  dev                                       Run a disposable local vault for Solus
  init                                      Create a new profile
  vault create NAME                         Create a named vault
  vault list                                List vaults
  secret add VAULT/PATH TYPE                Read one secret privately
  secret list VAULT[/PREFIX]                Show names, types and revisions
  secret rotate VAULT/PATH TYPE REVISION    Replace the given revision
  secret delete VAULT/PATH REVISION         Delete the given revision
  secret move FROM TO REVISION              Move inside a vault, keep the ID
  verify                                    Check signed history
  passwd                                    Change profile passphrase
  backup ARCHIVE KIT                        Save encrypted data and separate key
  restore ARCHIVE KIT                       Recover into a new profile

  vault rekey VAULT                         Rotate local encryption key
  peer code VAULT                           Print a public pairing code
  peer add VAULT CODE [auto|IP:PORT|-]      Pin Iroh peer (default auto)
  peer remove VAULT CODE                    Remove peer and rekey locally
  peer list                                 Show checkpoints and last exchange
  sync                                      Exchange once while serve is stopped
  conflicts VAULT                           Show divergent revisions
  resolve VAULT/PATH REVISION               Choose surviving version or deletion
  serve                                     Unlock local service and periodic sync
  relay MAILBOX CODE1 CODE2                 Run an encrypted mailbox behind HTTPS
  lock                                      Invalidate active sessions
  host allow VAULT HASH                     Grant a trusted host access to saved items
  host revoke VAULT                         Revoke host access
  solus-project NAME PROJECT_ID PROVIDER NAMESPACE
  solus NAME FOLDER PROVIDER [NAMESPACE]    Bind a Solus folder and provider
  client bind NAME NAMESPACE|-              Restrict a fresh client to a subtree
  scope CLIENT PATH[/**] MODE               Set allow, ask, deny or remove
  scopes CLIENT                             Show the binding and scope rules
  client create NAME [FILE]                 Issue a private client capability
  client revoke NAME                        Disable the client
  permit CLIENT [ROUTE] VAULT/PATH URL [MODE]  Allow one GET (scope or ask by default)
  permit CLIENT ROUTE VAULT NAME URL MODE   Authorize a fixed GET
  permit-field CLIENT ROUTE VAULT NAME FIELD URL MODE
  permit-ssh CLIENT ROUTE VAULT/PATH USER@HOST[:PORT] HOST.pub [MODE]
  certificate check VAULT/PATH              Check mTLS client key and certificate
  host items VAULT                          List saved item and field names
  revoke CLIENT ROUTE                       Remove one permission
  approvals                                 Review requests in a trusted terminal
  rules                                     Show rules and approval requests
  decide REQUEST MODE                       Decide use or permission change requests
  audit                                     Show recent local decisions
  list [PREFIX]                             Show permitted operations or owner paths
  http ROUTE|PATH [URL]                     Wait for approval and print the body
  run --secret ROUTE|PATH -- COMMAND        Wait and use an approved adapter
  agent list                                List permitted routes
  agent request ROUTE                       Request approval
  agent http ROUTE                          Perform the configured GET
  run --profile ROUTE -- COMMAND [ARGS...]  Run a job and print JSON
  mcp [-- COMMAND [ARGS...]]                Start the stdio adapter

Adapters support gh api, gh pr list, aws s3 ls, aws sts get-caller-identity,
OpenSSH and Git over SSH. For local shell jobs, read the one-use AV_URL.
Use --client-file PATH or AV_CLIENT_FILE for client commands.
Peer auto uses public Iroh discovery and relays. For private direct sync
use IP:PORT on the dialing peer and - on the listener. Use --listen IP:PORT
and --ttl DURATION before serve. Permission modes are ask, once, always
or a duration up to 24h. Use deny with decide.

Use --stdin for exact secret bytes with add or rotate. The default input
is a hidden terminal prompt. No argument accepts a secret value.
`

var errUsage = errors.New("invalid command, run av --help")

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:], os.Stdout)
	stop()
	if err != nil {
		fmt.Fprintln(os.Stderr, "av:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, out io.Writer) error {
	if len(args) == 1 && args[0] == "--version" {
		_, err := fmt.Fprintf(out, "agentic-vault/2 agent/%d\n", broker.Version)
		return err
	}
	if len(args) == 1 && args[0] == "dev" {
		return developmentVault(ctx, out)
	}
	flags := flag.NewFlagSet("av", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	dir := flags.String("dir", "", "")
	fd := flags.Int("passphrase-fd", -1, "")
	stdin := flags.Bool("stdin", false, "")
	clientFile := flags.String("client-file", "", "")
	listen := flags.String("listen", "", "")
	ttl := flags.Duration("ttl", 15*time.Minute, "")
	err := flags.Parse(args)
	if errors.Is(err, flag.ErrHelp) || err == nil && flags.NArg() == 0 {
		_, err = fmt.Fprint(out, usage)
		return err
	}
	if err != nil || *fd < -1 || (*stdin && *fd == 0) {
		return errUsage
	}
	if *dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		*dir = filepath.Join(base, "agentic-vault-v2")
	}
	cmd := flags.Arg(0)
	if cmd == "relay" {
		if flags.NArg() != 4 || *listen == "" || *fd >= 0 || *clientFile != "" || *stdin {
			return errUsage
		}
		return syncengine.Relay(ctx, *listen, flags.Arg(1), flags.Arg(2), flags.Arg(3))
	}
	ownerList := cmd == "list" && *clientFile == "" && os.Getenv("AV_CLIENT_FILE") == ""
	if cmd == "list" && !ownerList || cmd == "http" || cmd == "agent" || cmd == "run" || cmd == "mcp" {
		if *fd >= 0 || *stdin {
			return errUsage
		}
		if *clientFile == "" {
			*clientFile = os.Getenv("AV_CLIENT_FILE")
		}
		client := broker.Client{Dir: *dir, File: *clientFile}
		if cmd == "http" || cmd == "list" || cmd == "run" && flags.Arg(1) == "--secret" {
			return standalone(ctx, client, flags.Args(), out)
		}
		return agentCommand(ctx, client, flags.Args(), out)
	}
	if *clientFile != "" || cmd != "serve" && *listen != "" {
		return errUsage
	}
	args = flags.Args()[1:]
	if cmd == "certificate" || cmd == "vault" || cmd == "secret" || cmd == "host" || cmd == "client" || cmd == "peer" {
		if len(args) == 0 {
			return errUsage
		}
		cmd += " " + args[0]
		args = args[1:]
	}
	counts := map[string]int{
		"secret move": 3, "list": 1, "client bind": 2, "scope": 3, "scopes": 1, "certificate check": 2, "permit-ssh": 6, "approvals": 0, "host items": 1, "permit-field": 7, "host allow": 2, "host revoke": 1, "solus": 4, "solus-project": 4, "client create": 2, "client revoke": 1, "permit": 6, "revoke": 2, "decide": 2, "rules": 0, "audit": 0,
		"serve": 0, "lock": 0, "vault rekey": 1, "peer code": 1, "peer add": 3, "peer remove": 2, "peer list": 0, "sync": 0, "conflicts": 1, "resolve": 3,
		"init": 0, "vault create": 1, "vault list": 0, "secret add": 3, "secret rotate": 4, "secret delete": 3, "secret list": 1, "verify": 0, "passwd": 0, "backup": 2, "restore": 2}
	if cmd == "solus" && len(args) == 3 {
		args = append(args, "")
	}
	if cmd == "list" && len(args) == 0 {
		cmd = "vault list"
	}
	if cmd == "permit-ssh" && len(args) == 5 {
		args = append(args, "ask")
	}
	if cmd == "peer add" && len(args) == 2 {
		args = append(args, "auto")
	}
	if cmd == "client create" && len(args) == 1 {
		path, err := clientPath(*dir, args[0])
		if err != nil {
			return err
		}
		args = append(args, path)
	}
	if cmd == "permit" && len(args) != 6 {
		args, err = shortPermit(args)
		if err != nil {
			return err
		}
	}
	n, ok := counts[cmd]
	switch cmd {
	case "secret add", "secret rotate", "secret delete", "resolve", "certificate check":
		if len(args) == n-1 {
			name, alias, err := profile.SplitSecret(args[0])
			if err != nil {
				return err
			}
			args = append([]string{name, alias}, args[1:]...)
		}
	}
	if !ok || len(args) != n || (*stdin && cmd != "secret add" && cmd != "secret rotate") {
		return errUsage
	}
	creating := cmd == "init" || cmd == "restore"
	if creating {
		if _, err := os.Lstat(*dir); err == nil {
			return profile.ErrExists
		}
	}
	pass, err := passphrase(*fd, creating)
	if err != nil {
		return err
	}
	defer clear(pass)
	var store *profile.SecretStore
	switch cmd {
	case "init":
		store, err = profile.Create(ctx, *dir, pass)
	case "restore":
		store, err = restore(ctx, *dir, pass, args[0], args[1])
	default:
		store, err = profile.Open(ctx, *dir, pass)
	}
	if err != nil {
		return err
	}
	clear(pass)
	defer store.Lock()
	switch cmd {
	case "init", "restore", "verify":
		if err := store.Verify(ctx); err != nil {
			return err
		}
		_, err = fmt.Fprintln(out, "Profile verified.")
	case "passwd":
		next, err := passphrase(-1, true)
		if err != nil {
			return err
		}
		defer clear(next)
		return store.ChangePassphrase(ctx, next)
	case "vault create":
		_, err = store.CreateVault(ctx, args[0])
	case "vault list":
		list, err := store.Vaults(ctx)
		if err != nil {
			return err
		}
		for _, v := range list {
			if _, err = fmt.Fprintln(out, v.Name); err != nil {
				return err
			}
		}
	case "secret list", "list":
		list, err := store.List(ctx, args[0])
		if err != nil {
			return err
		}
		for _, s := range list {
			if cmd == "list" {
				name, _, _ := strings.Cut(args[0], "/")
				s.Name = name + "/" + s.Name
			}
			if _, err = fmt.Fprintf(out, "%s\t%s\t%s\n", s.Name, s.Type, s.Revision); err != nil {
				return err
			}
		}
	case "secret add", "secret rotate":
		var expected vault.Revision
		if cmd == "secret rotate" {
			expected = vault.Revision(args[3])
			if expected == "" {
				return errUsage
			}
		}
		var data []byte
		if *stdin {
			info, statErr := os.Stdin.Stat()
			if statErr != nil || info.Mode()&os.ModeCharDevice != 0 {
				return errors.New("redirect --stdin from a pipe or file")
			}
			data, err = readBounded(os.Stdin, profile.MaxSecretBytes)
		} else {
			data, err = prompt("Secret", profile.MaxSecretBytes)
		}
		defer clear(data)
		if err != nil {
			return err
		}
		item, err := store.Put(ctx, args[0], args[1], vault.Type(args[2]), data, expected)
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(out, item.Revision)
		return err
	case "secret move":
		item, err := store.Move(ctx, args[0], args[1], vault.Revision(args[2]))
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(out, item.Revision)
		return err
	case "secret delete":
		err = store.Delete(ctx, args[0], args[1], vault.Revision(args[2]))
	case "backup":
		return backup(ctx, store, *dir, args[0], args[1])
	default:
		return ownerCommand(ctx, store, *dir, cmd, args, out, *listen, *ttl)
	}
	return err
}

func readBounded(r io.Reader, max int) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, int64(max+1)))
	if err != nil || len(b) > max || len(b) == 0 {
		clear(b)
		return nil, vault.ErrInvalidValue
	}
	return b, nil
}

func passphrase(fd int, confirm bool) ([]byte, error) {
	if fd >= 0 {
		f := os.NewFile(uintptr(fd), "passphrase")
		if f == nil {
			return nil, errUsage
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil {
			return nil, err
		}
		var reader io.Reader = f
		if info.Mode()&os.ModeSocket != 0 {
			stream, err := net.FileConn(f)
			if err != nil {
				return nil, err
			}
			_, local := stream.(*net.UnixConn)
			defer stream.Close()
			reader = stream
			if !local {
				return nil, errors.New("passphrase socket must be local")
			}
		} else if info.Mode()&os.ModeNamedPipe == 0 && (!info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0) {
			return nil, errors.New("passphrase descriptor must be a private pipe or file")
		}
		data, err := readBounded(reader, 1026)
		if err != nil {
			return nil, err
		}
		defer clear(data)
		text := bytes.TrimSuffix(bytes.TrimSuffix(data, []byte("\n")), []byte("\r"))
		if bytes.ContainsAny(text, "\n\r") {
			return nil, profile.ErrPassphrase
		}
		return bytes.Clone(text), nil
	}
	label := "Passphrase"
	if confirm {
		label = "New passphrase"
	}
	pass, err := prompt(label, 1024)
	if err != nil {
		return nil, err
	}
	if confirm {
		again, err := prompt("Repeat passphrase", 1024)
		defer clear(again)
		if err != nil || !bytes.Equal(pass, again) {
			clear(pass)
			return nil, errors.New("passphrases do not match")
		}
	}
	return pass, nil
}

func writeBackup(path, kitPath string, archive, kit []byte) error {
	var created []*os.File
	complete := false
	defer func() {
		for _, f := range created {
			info, err := f.Stat()
			f.Close()
			if !complete && err == nil {
				if current, e := os.Lstat(f.Name()); e == nil && os.SameFile(current, info) {
					os.Remove(f.Name())
				}
			}
		}
	}()
	for _, name := range []string{path, kitPath} {
		f, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		created = append(created, f)
	}
	for i, data := range [][]byte{archive, kit} {
		if _, err := created[i].Write(data); err != nil {
			return err
		}
		if err := created[i].Sync(); err != nil {
			return err
		}
	}
	complete = true
	return nil
}

func backup(ctx context.Context, s *profile.SecretStore, dir, path, kitPath string) error {
	kitDir, err := filepath.EvalSymlinks(filepath.Dir(kitPath))
	if err != nil {
		return err
	}
	kitDir, err = filepath.Abs(kitDir)
	if err != nil {
		return err
	}
	profileDir, err := os.Stat(dir)
	if err != nil {
		return err
	}
	archiveDir, err := os.Stat(filepath.Dir(path))
	if err != nil {
		return err
	}
	for {
		parent, err := os.Stat(kitDir)
		if err != nil {
			return err
		}
		if os.SameFile(parent, profileDir) || os.SameFile(parent, archiveDir) {
			return errors.New("keep the recovery kit outside the profile and backup directories")
		}
		next := filepath.Dir(kitDir)
		if next == kitDir {
			break
		}
		kitDir = next
	}
	archive, kit, err := s.Backup(ctx)
	if err != nil {
		return err
	}
	defer clear(kit)
	return writeBackup(path, kitPath, archive, kit)
}

func restore(ctx context.Context, dir string, pass []byte, path, kitPath string) (*profile.SecretStore, error) {
	key, err := os.Open(kitPath)
	if err != nil {
		return nil, err
	}
	defer key.Close()
	info, err := key.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, profile.ErrPrivate
	}
	kit, err := readBounded(key, 32)
	if err != nil {
		return nil, err
	}
	defer clear(kit)
	input, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer input.Close()
	archive, err := readBounded(input, profile.MaxBackupBytes)
	if err != nil {
		return nil, err
	}
	return profile.Restore(ctx, dir, pass, archive, kit)
}
