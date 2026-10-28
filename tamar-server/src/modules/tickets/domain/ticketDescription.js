const { validationError } = require('../../../shared/validation/strictValidation.js');

// Ticket descriptions are long text (including appended templates). Keep the
// existing normalization and size limit, permitting only line breaks among
// control characters. This does not change single-line or identity validation.
const requireTicketDescription = (value) => {
    if (typeof value !== 'string') throw validationError('description must be a string', { description: 'Required string' });
    if (/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/u.test(value)) {
        throw validationError('description is invalid', { description: 'Invalid value' });
    }
    const normalized = value.normalize('NFKC').trim();
    if (!normalized || normalized.length > 20000) throw validationError('description is invalid', { description: 'Invalid value' });
    return normalized;
};

module.exports = { requireTicketDescription };
