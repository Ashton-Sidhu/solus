//go:build !darwin && !linux

package processlock

import "errors"

var ErrBusy = errors.New("vault: MCP process locking currently requires macOS or Linux")

func Acquire(string) (func(), error) { return nil, ErrBusy }
