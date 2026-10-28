const { createHmac } = require('node:crypto');
const AppError = require('../errors/AppError.js');

const invalidPersonalNumber = () => new AppError({
    statusCode: 401,
    code: 'IDENTITY_CLAIMS_INVALID',
    message: 'The verified personal-number claim is invalid'
});

class PersonalNumberService {
    constructor({ signingKey, pattern }) {
        this.signingKey = signingKey;
        this.pattern = pattern;
    }

    normalize(value) {
        if (typeof value !== 'string') throw invalidPersonalNumber();
        const normalized = value.normalize('NFKC').trim();
        if (!normalized || normalized.length > 128 || /[\u0000-\u001F\u007F]/u.test(normalized)) throw invalidPersonalNumber();
        this.pattern.lastIndex = 0;
        if (!this.pattern.test(normalized)) throw invalidPersonalNumber();
        return normalized;
    }

    mask(personalNumber) {
        return typeof personalNumber === 'string' && personalNumber
            ? `***${[...personalNumber].slice(-4).join('')}` : undefined;
    }

    identityRoom(auth) {
        const digest = createHmac('sha256', this.signingKey)
            .update(`${auth.provider}\u0000${auth.subject}`, 'utf8')
            .digest('base64url');
        return `identity:${digest}`;
    }
}

module.exports = PersonalNumberService;
