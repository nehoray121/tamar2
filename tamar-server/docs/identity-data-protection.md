# Identity Data Protection

## Personal number

Tamar stores the canonical personal number directly as a MongoDB String. Leading zeros and case are preserved. Numeric claims are rejected; only Strings are accepted. The verified String claim uses the existing Unicode NFKC/trim, control-character, length and configured-pattern validation. Search-input keyboard conversion is separate and never rewrites stored identifiers.

Normal lookup uses exact `personalNumber` equality and the global unique partial index `uniq_user_personal_number`. The field is hidden by default in Mongoose projections and serialization. Authorized user-management responses explicitly expose it; generic auth returns a presentation mask computed from the canonical string. New records do not write a lookup hash or last-four field.

`IDENTITY_SIGNING_KEY` is an operational signing secret for socket rooms (provider + subject only) and deletion confirmations. It is never used to hash or look up a personal number. Assignment confirmation signatures retain their separate signing mechanism. Fresh installation needs no old identity secret. See [the current contract](../../docs/final-plaintext-identity-contract.md) and [explicit local transition commands](../../docs/plaintext-personal-number-migration.md).

## External identity binding

The stable provider key and verified subject are unique together. A verified identity can bind to an existing matching unbound user. If personal-number and provider-subject lookups resolve to different users, or an existing binding disagrees, authentication fails closed.

Raw Access Tokens, full personal numbers, HMAC keys and full claim sets are not logged or broadcast through Socket.IO. Full numbers are returned only through the existing authorized user-management contract.

## Data minimization

The authentication response returns a masked personal number, safe user identity, safe membership scope references and effective access identifiers. Internal assignment, revocation and protected lookup fields are omitted.

An initial pending access request may hold a hidden canonical string until provisioning. Existing-user requests use the canonical User id. Terminal decisions remove the snapshot number. Permanent deletion removes the User string; history retains canonical record ids and does not duplicate the number. New durable session cutoffs are keyed by external identity rather than personal number.
