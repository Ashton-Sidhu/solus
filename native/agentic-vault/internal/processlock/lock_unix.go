//go:build darwin || linux

// Package processlock coordinates local MCP adapter workflows across processes.
package processlock

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

var ErrBusy = errors.New("vault: another credential workflow is active")

func Acquire(dir string) (func(), error) {
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return nil, ErrBusy
	}
	path := filepath.Join(dir, "mcp.lock")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, ErrBusy
	}
	info, err = f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		_ = f.Close()
		return nil, ErrBusy
	}
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		_ = f.Close()
		return nil, ErrBusy
	}
	return func() { _ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN); _ = f.Close() }, nil
}
