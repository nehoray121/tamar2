const AppError = require('../../../shared/errors/AppError.js');

const ENVIRONMENT_OU_PATTERN = '^[0-9]{1,10}$';
const ENVIRONMENT_OU_INDEX = 'uniq_environment_ou';
function requireEnvironmentOu(value) {
    // OU is an identifier, never a number. Do not trim, normalize or coerce it.
    if (typeof value !== 'string' || !/^[0-9]{1,10}$/.test(value) || /[^0-9]/.test(value)) throw new AppError({
        statusCode: 400, code: 'ENVIRONMENT_OU_INVALID',
        message: 'OU must be a string containing 1–10 ASCII digits',
        fieldErrors: { ou: 'יש להזין 1–10 ספרות, ללא רווחים או סימנים. אפסים מובילים נשמרים.' }
    });
    return value;
}
const optionalEnvironmentOu = value => value === undefined ? undefined : requireEnvironmentOu(value);
const isEnvironmentOuDuplicate = error => error?.code === 11000 && (error.keyPattern?.ou === 1 || String(error.message || '').includes(ENVIRONMENT_OU_INDEX));
const environmentOuConflict = cause => new AppError({ statusCode: 409, code: 'ENVIRONMENT_OU_CONFLICT',
    message: 'This OU is already assigned to another environment', fieldErrors: { ou: 'OU זה כבר משויך לסביבה אחרת.' }, cause });

module.exports = { ENVIRONMENT_OU_PATTERN, ENVIRONMENT_OU_INDEX, requireEnvironmentOu, optionalEnvironmentOu, isEnvironmentOuDuplicate, environmentOuConflict };
