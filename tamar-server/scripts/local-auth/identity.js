const { createHash } = require('node:crypto');

const DEVELOPMENT_PERSONAL_NUMBER_PATTERN = /^[A-Za-z0-9]{1,10}$/;
const PERSONAL_NUMBER_PATTERN = DEVELOPMENT_PERSONAL_NUMBER_PATTERN;

const normalizeDevelopmentPersonalNumber = (value) => {
    if (typeof value !== 'string') return null;
    const normalized = value;
    return PERSONAL_NUMBER_PATTERN.test(normalized) && !/[^A-Za-z0-9]/.test(normalized) ? normalized : null;
};

const createDevelopmentSubject = (personalNumber) => {
    const normalized = normalizeDevelopmentPersonalNumber(personalNumber);
    if (!normalized) throw new TypeError('A 1-10 character ASCII alphanumeric development user identifier is required');
    return `local-${createHash('sha256').update(normalized, 'utf8').digest('base64url')}`;
};

module.exports = { DEVELOPMENT_PERSONAL_NUMBER_PATTERN, PERSONAL_NUMBER_PATTERN, createDevelopmentSubject, normalizeDevelopmentPersonalNumber };
