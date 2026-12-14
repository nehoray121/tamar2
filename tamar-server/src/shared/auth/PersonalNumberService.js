const { createHmac } = require('node:crypto');
const AppError = require('../errors/AppError.js');

const invalidPersonalNumber = () => new AppError({
    statusCode: 401,
    code: 'IDENTITY_CLAIMS_INVALID',
    message: 'The verified personal-number claim is invalid'
});

const { isUserIdentifier: isPersonalNumber } = require('./userIdentifier.js');

class PersonalNumberService {
    constructor({ signingKey, pattern }) {
        this.signingKey = signingKey;
        this.pattern = pattern;
    }

    normalize(value) {
        // Identity values are opaque, case-sensitive strings. Do not trim,
        // normalize Unicode, cast numbers, or truncate the provider's value.
        if (!isPersonalNumber(value)) throw invalidPersonalNumber();
        return value;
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

    sessionAccountKey(personalNumber) {
        return createHmac('sha256', this.signingKey)
            .update('tamar-verified-personal-number\0')
            .update(personalNumber, 'utf8')
            .digest('base64url');
    }
}

module.exports = PersonalNumberService;
module.exports.isPersonalNumber = isPersonalNumber;
