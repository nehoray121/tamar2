const messages = Object.freeze({
    USER_PERSONAL_NUMBER_INVALID: 'המספר האישי אינו תואם לפורמט המותר. יש לתקן את השדה ולנסות שוב.',
    USER_ALREADY_EXISTS: 'כבר קיים משתמש עם המספר האישי הזה. לשיוך לחדר, יש לבחור תפקיד בחדר וללחוץ על ״שייך משתמש קיים לחדר״.',
    USER_MANAGEMENT_FORBIDDEN: 'אין לך הרשאה לניהול משתמשים בתחום זה.',
    USER_PROFILE_UPDATE_FORBIDDEN: 'ההרשאה שלך מאפשרת ניהול שיוכים בלבד, ואינה מאפשרת עריכת פרטי החשבון.',
    ROLE_ASSIGNMENT_FORBIDDEN: 'אין לך הרשאה לשייך את התפקיד בתחום שנבחר.',
    MEMBERSHIP_REVOKE_FORBIDDEN: 'אין לך הרשאה להסיר את השיוך הזה.',
    SUPER_ADMIN_ASSIGNMENT_FORBIDDEN: 'שיוך מנהל־על דורש הרשאה מוגנת בתחום המתאים.',
    PROTECTED_ROLE_ASSIGNMENT_REQUIRED: 'ההרשאה המבוקשת דורשת מסלול ניהול מוגן.',
    PROTECTED_ROLE_REVOCATION_REQUIRED: 'הרשאת מנהל־על מוגנת ואינה ניתנת להסרה במסלול זה.',
    PROTECTED_SUPER_ADMIN_DEACTIVATION: 'החשבון מוגן בהרשאת מנהל־על ואינו ניתן להשבתה במסלול זה.',
    USER_DELETE_SELF_FORBIDDEN: 'לא ניתן למחוק את החשבון שאיתו התחברת.',
    USER_DELETE_PROTECTED: 'החשבון מוגן ואינו ניתן למחיקה לצמיתות במסלול זה.',
    USER_DELETE_SCOPE_FORBIDDEN: 'מחיקת חשבון מחייבת הרשאה לכל התחומים והשיוכים שלו. ניתן לנהל בנפרד שיוכים שבסמכותך.',
    USER_DELETE_LAST_ADMIN: 'לא ניתן למחוק את המנהל הפעיל האחרון בתחום. יש להסדיר מנהל אחר לפני מחיקה.',
    USER_DELETE_STALE_CONFIRMATION: 'פרטי החשבון, השיוכים או המשימות השתנו מאז האישור. יש לרענן את פרטי המחיקה ולאשר מחדש.',
    USER_VERSION_CONFLICT: 'פרטי המשתמש השתנו בינתיים. יש לרענן את הנתונים ולבדוק את השינויים לפני שמירה נוספת.',
    PRECONDITION_REQUIRED: 'חסר אישור עדכני לפעולה. יש לרענן את הנתונים ולאשר מחדש.',
    INVALID_VERSION: 'גרסת המשתמש אינה תקינה. יש לרענן את הנתונים לפני ניסיון נוסף.',
    USER_NOT_FOUND: 'המשתמש אינו קיים או אינו זמין בתחום ההרשאה שלך. יש לרענן את הרשימה.',
    ACTIVE_USER_NOT_FOUND: 'המשתמש אינו פעיל או אינו זמין לשיוך. יש לרענן את הנתונים.',
    ACTIVE_MEMBERSHIP_NOT_FOUND: 'השיוך כבר אינו פעיל. יש לרענן את הנתונים.',
    DUPLICATE_ACTIVE_MEMBERSHIP: 'למשתמש כבר יש את התפקיד הזה בתחום שנבחר.',
    USER_DISABLED: 'החשבון המחובר אינו פעיל. יש לפנות למנהל המערכת.',
    ACCOUNT_SESSION_REVOKED: 'הגישה של החשבון המחובר בוטלה. יש להתחבר מחדש; חשבון שנמחק מחייב תהליך הרשאה חדש.',
    USER_NOT_PROVISIONED: 'לחשבון המחובר אין משתמש פעיל במערכת. יש להשלים את תהליך בקשת הגישה.',
    VALIDATION_ERROR: 'יש לתקן את השדות המסומנים ולנסות שוב.',
    IDENTITY_BINDING_CONFLICT: 'זהות המשתמש מתנגשת ברשומה קיימת. יש לפנות למנהל המערכת.'
});

const invalidSessionCodes = new Set([
    'AUTH_TOKEN_UNAVAILABLE', 'AUTHENTICATION_REQUIRED', 'INVALID_ACCESS_TOKEN',
    'ACCESS_TOKEN_EXPIRED', 'LOCAL_SESSION_INVALID', 'IDENTITY_CLAIMS_INVALID', 'ACCOUNT_SESSION_REVOKED'
]);

const fieldMessages = Object.freeze({
    personalNumber: 'יש להזין מספר אישי בפורמט המותר.',
    displayName: 'יש להזין שם מלא תקין (עד 200 תווים).',
    email: 'יש להזין כתובת דואר אלקטרוני תקינה או להשאיר את השדה ריק.',
    role: 'יש לבחור תפקיד המותר לפי הרשאותיך.',
    scope: 'יש לבחור תחום הרשאה תקין.'
});

export class UserManagementApiError extends Error {
    constructor({ message, status = 0, code, requestId = null, fieldErrors = null }) {
        super(message);
        this.name = 'UserManagementApiError';
        Object.assign(this, {
            status, code, requestId, fieldErrors,
            authentication: invalidSessionCodes.has(code),
            authorization: status === 403,
            conflict: status === 409,
            retryable: status === 0 || status >= 500
        });
    }
}

export const toUserManagementApiError = ({ response, body, cause } = {}) => {
    if (cause instanceof UserManagementApiError) return cause;
    const source = body?.error || cause || {};
    const status = response?.status || source.status || 0;
    const code = source.code || (response ? 'USER_REQUEST_FAILED' : 'USER_NETWORK_ERROR');
    const sourceFields = source.fieldErrors || source.details?.fieldErrors;
    const fieldErrors = sourceFields && Object.fromEntries(Object.keys(sourceFields).map((field) => [
        field,
        fieldMessages[field] || fieldMessages[field.split('.')[0]] || 'הערך שהוזן אינו תקין.'
    ]));
    const message = messages[code] || (invalidSessionCodes.has(code)
        ? 'ההתחברות אינה תקפה. יש להתחבר מחדש ולנסות שוב; פרטי הטופס נשמרו.'
        : status === 403 ? 'אין לך הרשאה לבצע פעולה זו על המשתמש או בתחום שנבחר.'
            : status === 401 ? 'הבקשה נדחתה בזמן אימות הפעולה. יש לבדוק את פרטי השגיאה לפני ניסיון נוסף.'
                : status === 409 ? 'הנתונים השתנו או קיימת רשומה מתנגשת. יש לרענן ולבדוק לפני ניסיון נוסף.'
                    : status === 0 ? 'לא ניתן להתחבר לשירות המשתמשים. הנתונים נשמרו בטופס; בדקו את החיבור ונסו שוב.'
                        : status >= 500 ? 'שירות ניהול המשתמשים אינו זמין כרגע. פרטי הטופס נשמרו; נסו שוב.'
                            : 'לא ניתן להשלים את פעולת ניהול המשתמשים. יש לבדוק את הנתונים ולנסות שוב.');
    return new UserManagementApiError({
        message, status, code,
        requestId: source.requestId || response?.headers?.get?.('x-request-id') || null,
        fieldErrors: code === 'USER_ALREADY_EXISTS'
            ? { ...fieldErrors, personalNumber: 'כבר קיים משתמש עם המספר האישי הזה.' }
            : code === 'USER_PERSONAL_NUMBER_INVALID'
                ? { ...fieldErrors, personalNumber: fieldMessages.personalNumber }
                : fieldErrors || null
    });
};
