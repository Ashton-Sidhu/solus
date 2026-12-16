//go:build !darwin && !linux

package broker

import "os/exec"

func configureChild(cmd *exec.Cmd) {}
func stopChild(cmd *exec.Cmd)      {}
