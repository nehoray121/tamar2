// Account identifiers are opaque strings; preserve case, Unicode and zeros.
const isUserIdentifier = value => typeof value === 'string' && value.trim().length > 0;

module.exports = { isUserIdentifier };
