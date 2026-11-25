export const isUserIdentifier = value => typeof value === 'string' && value.trim().length > 0;

// Keep identifiers that survive HTTP unchanged on the original header.
// Commas are excluded because intermediaries can combine duplicate fields.
const canSendUnencoded = value => /^[\x21-\x2B\x2D-\x7E]+$/u.test(value);

export const userIdentifierHeaders = value => canSendUnencoded(value)
    ? { 'X-Tamar-Personal-Number': value }
    : { 'X-Tamar-Personal-Number-Encoded': encodeURIComponent(value) };
