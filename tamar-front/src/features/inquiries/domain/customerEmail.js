export const CUSTOMER_EMAIL_LABEL = 'דוא״ל הלקוח (אופציונלי)';
export const CUSTOMER_EMAIL_INVALID = 'יש להזין כתובת דוא״ל תקינה אחת של הלקוח, ללא שם נמען או נמענים נוספים.';
export const CUSTOMER_EMAIL_MISSING = 'ללא כתובת דוא״ל, הפנייה תישמר כרגיל ואישור ללקוח לא יישלח.';

// Keep this single-recipient contract aligned with the server emailAddress.js.
// Internal single-label DNS domains are valid; no organization suffix is assumed.
export function normalizeCustomerEmail(value) {
    if (value === undefined || value === '') return '';
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return null;
    const email = value.replace(/^ +| +$/g, '');
    if (!email) return '';
    if (email.length > 254 || !/^[\x21-\x7e]+$/.test(email)) return null;
    const parts = email.split('@');
    if (parts.length !== 2) return null;
    const [local, domain] = parts;
    if (!local || local.length > 64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) return null;
    if (!domain || domain.length > 253 || !domain.split('.').every(label => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))) return null;
    return email;
}

export function customerEmailError(value) {
    return normalizeCustomerEmail(value) === null ? CUSTOMER_EMAIL_INVALID : '';
}
