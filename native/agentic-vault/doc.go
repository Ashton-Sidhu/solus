// Package vault defines the storage contract for typed credential values.
//
// It does not collect private input, interpret credential types, or implement
// OAuth. Applications acquire and refresh credentials, then store their values.
// Package sqlitestore provides encrypted SQLite persistence for this contract.
package vault
