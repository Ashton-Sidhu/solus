package vault

import "errors"

// Errors never include a submitted value. Implementations may wrap these errors
// with safe context; callers should use errors.Is rather than compare messages.
var (
	ErrInvalidRef     = errors.New("vault: invalid reference")
	ErrInvalidType    = errors.New("vault: invalid type")
	ErrInvalidValue   = errors.New("vault: invalid value")
	ErrInvalidOptions = errors.New("vault: incompatible write options")
	ErrUnauthorized   = errors.New("vault: caller is not authenticated")
	ErrNotFound       = errors.New("vault: credential not found")
	ErrConflict       = errors.New("vault: write condition not satisfied")
	ErrLocked         = errors.New("vault: encryption key unavailable")
	ErrUnavailable    = errors.New("vault: storage unavailable")
	ErrCorrupt        = errors.New("vault: stored data failed integrity validation")
)
