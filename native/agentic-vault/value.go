package vault

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"unicode/utf8"
)

// Value is one opaque JSON value. Strings, objects, arrays, numbers, booleans and
// null are supported. Its zero value is unset and cannot be stored or marshaled.
//
// Formatting and direct slog logging redact the value. JSON serialization and
// JSON explicitly reveal it: those paths are for trusted consuming code, not logs.
// Copying Value is safe; its bytes are immutable except when the variable itself
// is assigned to or unmarshaled into. It does not promise memory zeroization.
type Value struct {
	raw json.RawMessage
}

// NewValue validates and copies one UTF-8 JSON value without interpreting it.
// It preserves the supplied representation, including whitespace and numbers.
func NewValue(raw []byte) (Value, error) {
	if !utf8.Valid(raw) || !json.Valid(raw) {
		return Value{}, ErrInvalidValue
	}
	return Value{raw: bytes.Clone(raw)}, nil
}

// NewStringValue encodes a UTF-8 string as a JSON value.
func NewStringValue(value string) (Value, error) {
	if !utf8.ValidString(value) {
		return Value{}, ErrInvalidValue
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return Value{}, ErrInvalidValue
	}
	return Value{raw: raw}, nil
}

// IsSet distinguishes an unset value from any valid JSON, including null.
func (v Value) IsSet() bool { return len(v.raw) != 0 }

// JSON explicitly reveals a copy of the stored JSON to trusted code.
func (v Value) JSON() ([]byte, error) {
	if !v.IsSet() {
		return nil, ErrInvalidValue
	}
	return bytes.Clone(v.raw), nil
}

// MarshalJSON reveals the value for serialization. Never log its output.
func (v Value) MarshalJSON() ([]byte, error) { return v.JSON() }

// UnmarshalJSON changes the receiver only after validation succeeds.
func (v *Value) UnmarshalJSON(raw []byte) error {
	if v == nil {
		return ErrInvalidValue
	}
	next, err := NewValue(raw)
	if err != nil {
		return err
	}
	*v = next
	return nil
}

// Format redacts all fmt verbs, including detailed and hexadecimal formatting.
func (v Value) Format(state fmt.State, verb rune) {
	_, _ = io.WriteString(state, "[REDACTED]")
}

// LogValue redacts direct structured logging through log/slog.
func (v Value) LogValue() slog.Value { return slog.StringValue("[REDACTED]") }
