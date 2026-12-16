package vault

import "context"

// PutOptions describes a storage condition, not a permission or approval.
// The zero value creates or replaces unconditionally.
type PutOptions struct {
	// CreateOnly fails with ErrConflict if the reference already exists.
	CreateOnly bool
	// ExpectedRevision requires an existing record with this exact revision.
	// A missing/deleted record or mismatch returns ErrConflict. Empty disables
	// this condition. It cannot be combined with CreateOnly.
	ExpectedRevision Revision
}

func (o PutOptions) Validate() error {
	if o.CreateOnly && o.ExpectedRevision != "" {
		return ErrInvalidOptions
	}
	return nil
}

// Store is the four-operation contract to be implemented by the Go vault core.
// This declaration does not provide persistence, encryption or authentication.
// HTTP authentication belongs at the service entry point before these calls.
//
// Implementations must validate inputs, honor context cancellation, be safe for
// concurrent calls, and atomically check conditions and commit writes. A condition
// failure changes nothing. Put copies the input value; Get returns an independent
// value. Successful writes are persisted encrypted before Put reports success.
//
// No operation interprets Type, checks token expiry or calls an OAuth provider.
type Store interface {
	// Put creates or replaces the whole credential and returns metadata only.
	Put(ctx context.Context, credential Credential, options PutOptions) (CredentialInfo, error)
	// Get returns the complete stored value, or ErrNotFound. It has no refresh
	// side effect. This result must not be exposed directly to an agent.
	Get(ctx context.Context, ref Ref) (Record, error)
	// List returns metadata sorted lexically by reference. Empty stores return
	// an empty slice. Pagination is deferred until a real caller requires it.
	List(ctx context.Context) ([]CredentialInfo, error)
	// Delete removes a reference, or returns ErrNotFound. It does not revoke
	// tokens at a provider. A subsequent conditional Put cannot recreate it.
	Delete(ctx context.Context, ref Ref) error
}
