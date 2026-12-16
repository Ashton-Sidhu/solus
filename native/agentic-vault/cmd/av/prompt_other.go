//go:build !darwin && !linux

package main

import "errors"

func prompt(string, int) ([]byte, error) {
	return nil, errors.New("hidden input requires macOS or Linux")
}
