export const ENVIRONMENT_OU_INVALID_MESSAGE = 'יש להזין OU של הסביבה כמחרוזת של 1–10 ספרות בלבד.';
export const ENVIRONMENT_OU_CONFLICT_MESSAGE = 'ה־OU הזה כבר משויך לסביבה אחרת. יש להזין OU אחר.';

// OU is an opaque identifier. Never trim, coerce, pad or truncate its value.
export const isValidEnvironmentOu = value => typeof value === 'string' && /^[0-9]{1,10}(?![\s\S])/.test(value);
export const environmentOuError = (value, { allowMissing = false } = {}) => (
    allowMissing && value === '' || isValidEnvironmentOu(value) ? '' : ENVIRONMENT_OU_INVALID_MESSAGE
);
export const environmentOuRequestMessage = error => (
    error?.code === 'ENVIRONMENT_OU_CONFLICT' ? ENVIRONMENT_OU_CONFLICT_MESSAGE
        : error?.code === 'ENVIRONMENT_OU_INVALID' ? ENVIRONMENT_OU_INVALID_MESSAGE
            : error?.code === 'VERSION_CONFLICT' ? 'ה־OU של הסביבה השתנה בינתיים. יש לטעון מחדש לפני שמירה.'
                : error?.code === 'ENVIRONMENT_OU_FORBIDDEN' ? 'אין הרשאה לערוך את ה־OU של הסביבה הזו.'
            : error?.message || 'שמירת ה־OU נכשלה. יש לנסות שוב.'
);
