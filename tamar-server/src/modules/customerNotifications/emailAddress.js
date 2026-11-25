'use strict';
const { isPersonalNumber } = require('../../shared/auth/PersonalNumberService.js');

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
// Personal numbers are opaque, case-sensitive strings. Trim only recipient input.
function recipientNumber(value) {
    if (typeof value !== 'string') return null;
    const id = value.trim();
    return isPersonalNumber(id) ? id : null;
}
function validateEmailDomain(domain) {
    // Reserve room for the longest personal number in the 254-byte mailbox limit.
    if (typeof domain !== 'string' || !domain.startsWith('@') || !normalizeCustomerEmail('0123456789' + domain)) {
        throw new Error('TAMAR_EMAIL_DOMAIN must be a valid @domain suffix');
    }
    return domain;
}
function recipientEmail(value, domain, pattern) {
    const id = recipientNumber(value);
    return id && domain && (!pattern || pattern.test(id)) ? id + validateEmailDomain(domain) : null;
}
module.exports = { recipientNumber, recipientEmail, validateEmailDomain, normalizeCustomerEmail, isValidCustomerEmail, maskEmail };
