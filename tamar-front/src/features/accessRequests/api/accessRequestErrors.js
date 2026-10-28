const messages = Object.freeze({
    ACCESS_REQUEST_DUPLICATE: 'בקשת גישה לאותו תפקיד ותחום כבר קיימת וממתינה לטיפול.',
    ACCESS_REQUEST_NOT_FOUND: 'בקשת הגישה אינה קיימת או אינה זמינה בתחום הרשאתך.',
    ACCESS_REQUEST_NOT_PENDING: 'בקשת הגישה כבר טופלה. יש לרענן את הבקשות לפני פעולה נוספת.',
    VALIDATION_ERROR: 'פרטי בקשת הגישה אינם תקינים. יש לבדוק את השדות ולנסות שוב.'
});

export const toAccessRequestApiError = ({ response, body, cause } = {}) => {
    const source = body?.error || cause || {};
    const status = response?.status || source.status || 0;
    const code = source.code || 'ACCESS_REQUEST_FAILED';
    const message = messages[code]
        || (status === 401 ? 'ההתחברות אינה תקפה. יש להתחבר מחדש לפני שליחת בקשת הגישה.'
            : status === 403 ? 'אין לך הרשאה לבצע פעולה זו בבקשת הגישה או בתחום שנבחר.'
                : status === 409 ? 'מצב בקשת הגישה השתנה. יש לרענן ולבדוק לפני ניסיון נוסף.'
                    : status === 400 || status === 422 ? 'יש לבדוק את פרטי בקשת הגישה ולנסות שוב.'
                        : status >= 500 ? 'שירות בקשות הגישה אינו זמין כרגע. הטיוטה נשמרה; נסו שוב.'
                            : status === 0 ? 'לא ניתן להתחבר לשירות בקשות הגישה. הטיוטה נשמרה; בדקו את החיבור ונסו שוב.'
                                : 'לא ניתן להשלים את הפעולה בבקשת הגישה. יש לנסות שוב.');
    return Object.assign(new Error(message), {
        name: 'AccessRequestApiError', status, code,
        requestId: source.requestId || response?.headers?.get?.('x-request-id') || null,
        authentication: status === 401, authorization: status === 403,
        conflict: status === 409, retryable: status === 0 || status >= 500
    });
};
