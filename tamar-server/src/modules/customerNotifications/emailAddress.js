'use strict';

// One practical ASCII mailbox, including organization-internal single-label domains.
// Deliberately excludes display names, quoted local parts, lists and control characters.
function normalizeCustomerEmail(value) {
    if (value === undefined || value === '') return '';
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
    const address = value.replace(/^ +| +$/g, '');
    if (!address) return '';
    if (address.length > 254 || !/^[\x21-\x7e]+$/.test(address)) return null;
    const parts = address.split('@');
    if (parts.length !== 2) return null;
    const [local, domain] = parts;
    if (!local || local.length > 64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) return null;
    if (!domain || domain.length > 253 || !domain.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))) return null;
    return address;
}
const isValidCustomerEmail = value => normalizeCustomerEmail(value) !== null;
const maskEmail = value => {
    const address = normalizeCustomerEmail(value);
    if (!address) return null;
    const [local, domain] = address.split('@');
    return `${local[0]}***@${domain[0]}***`;
};
module.exports = { normalizeCustomerEmail, isValidCustomerEmail, maskEmail };
