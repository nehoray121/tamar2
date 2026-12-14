const AppError = require('../errors/AppError.js');
const { isUserIdentifier } = require('./userIdentifier.js');

const error = (code, message) => new AppError({ statusCode: 401, code, message });
const isPersonalNumberIdentity = auth => auth?.authenticationMode === 'personal_number'
    && auth?.identityAssurance === 'client-asserted' && auth?.provider === 'personal-number';
const isPersonalNumberSnapshot = snapshot => snapshot?.identityAssurance === 'client-asserted'
    && snapshot?.provider === 'personal-number' && isUserIdentifier(snapshot.subject)
    && (snapshot.personalNumber === undefined || snapshot.personalNumber === snapshot.subject);

/** Identifies a requested account. It intentionally provides no proof of who sent the request. */
class PersonalNumberIdentityService {
    constructor({ personalNumberService }) { this.personalNumberService = personalNumberService; }

    fromValue(value) {
        if (value === undefined || value === null) {
            throw error('PERSONAL_NUMBER_REQUIRED', 'A personal-number assertion is required');
        }
        let personalNumber;
        try { personalNumber = this.personalNumberService.normalize(value); }
        catch { throw error('PERSONAL_NUMBER_INVALID', 'A nonempty user-identifier String is required'); }
        return Object.freeze({ authenticationMode: 'personal_number', identityAssurance: 'client-asserted',
            provider: 'personal-number', subject: personalNumber, personalNumber,
            displayName: 'משתמש תמר' });
    }

    fromHttp(request, initialPersonalNumber) {
        const headerNames = ['x-tamar-personal-number', 'x-tamar-personal-number-encoded'];
        const occurrences = (request.rawHeaders || []).filter((_, index, headers) => (
            index % 2 === 0 && headerNames.includes(String(headers[index]).toLowerCase())
        )).length;
        if (occurrences > 1) throw error('PERSONAL_NUMBER_INVALID', 'Duplicate personal-number headers are not accepted');
        const plain = request.headers?.['x-tamar-personal-number'];
        const encoded = request.headers?.['x-tamar-personal-number-encoded'];
        if (encoded !== undefined) {
            // An encoded identifier contains %2C for a comma. A literal comma
            // may come from a proxy that joined duplicate encoded headers.
            if (typeof encoded !== 'string' || encoded.includes(',') || plain !== undefined) {
                throw error('PERSONAL_NUMBER_INVALID', 'Ambiguous personal-number headers');
            }
            let decoded;
            try { decoded = decodeURIComponent(encoded); }
            catch { throw error('PERSONAL_NUMBER_INVALID', 'Invalid user-identifier encoding'); }
            return this.fromValue(decoded);
        }
        return this.fromValue(plain === undefined ? initialPersonalNumber : plain);
    }

    fromSocket(socket) { return this.fromValue(socket.handshake?.auth?.personalNumber); }
}

module.exports = PersonalNumberIdentityService;
module.exports.isPersonalNumberIdentity = isPersonalNumberIdentity;
module.exports.isPersonalNumberSnapshot = isPersonalNumberSnapshot;
