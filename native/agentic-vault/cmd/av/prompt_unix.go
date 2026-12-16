//go:build darwin || linux

package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"unicode/utf8"

	"golang.org/x/term"
)

func prompt(label string, limit int) (result []byte, err error) {
	tty, err := os.OpenFile("/dev/tty", os.O_RDWR, 0)
	if err != nil {
		return nil, errors.New("terminal unavailable, use --passphrase-fd and --stdin for private input")
	}
	defer tty.Close()
	fd := int(tty.Fd())
	before, err := term.MakeRaw(fd)
	if err != nil {
		return nil, err
	}
	defer func() {
		flushErr := discardInput(fd)
		restoreErr := term.Restore(fd, before)
		fmt.Fprintln(tty)
		if flushErr != nil || restoreErr != nil {
			clear(result)
			result = nil
			err = errors.Join(err, flushErr, restoreErr)
		}
	}()
	if err := discardInput(fd); err != nil {
		return nil, err
	}
	if _, err := fmt.Fprintf(tty, "%s: ", label); err != nil {
		return nil, err
	}
	data := make([]byte, 0, min(limit, 4096))
	defer func() { clear(data[:cap(data)]) }()
	var b [1]byte
	for {
		if _, err = tty.Read(b[:]); err != nil {
			return nil, err
		}
		switch b[0] {
		case '\r', '\n':
			return bytes.Clone(data), nil
		case 3, 4, 26:
			return nil, context.Canceled
		case 8, 127:
			_, size := utf8.DecodeLastRune(data)
			data = data[:len(data)-size]
		case 21:
			data = data[:0]
		default:
			if len(data) >= limit {
				return nil, errors.New("input too long")
			}
			data = append(data, b[0])
		}
	}
}
