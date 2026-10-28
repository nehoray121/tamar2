const conflictCodes = new Set(['BOARD_STATE_VERSION_CONFLICT', 'BOARD_CATEGORY_VERSION_CONFLICT']);

export class BoardApiError extends Error {
    constructor({ message, status = 0, code = 'BOARD_REQUEST_FAILED', requestId = null, fieldErrors = null } = {}) {
        super(message || 'בקשת הלוח נכשלה');
        this.name = 'BoardApiError';
        this.status = status;
        this.code = code;
        this.requestId = requestId;
        this.fieldErrors = fieldErrors;
        this.conflict = status === 409 || conflictCodes.has(code);
        this.authorization = status === 401 || status === 403;
        this.retryable = status === 0 || status >= 500 || code === 'API_INVALID_RESPONSE';
    }
}

const safeMessages = Object.freeze({
    NOT_FOUND: 'נתיב השירות אינו זמין בשרת. יש לנסות שוב לאחר בדיקת חיבור השרת.',
    API_INVALID_RESPONSE: 'השרת החזיר תשובה לא תקינה. הנתונים לא נטענו; נסו שוב.',
    BOARD_NETWORK_ERROR: 'לא ניתן להתחבר לשרת. בדקו את החיבור ונסו שוב.',
    ITZI_DISABLED: 'הקליטה החיצונית מ־IT‑Zi כבויה. ניהול יעד הקליטה זמין בנפרד.',
    ITZI_CONFIGURATION_FORBIDDEN: 'אין הרשאת מנהל־על לניהול אינטגרציית IT‑Zi בסביבה זו.',
    ITZI_REVIEW_FORBIDDEN: 'אין הרשאת ניהול לבדיקת בקשות IT‑Zi בחדר זה.',
    ITZI_DESTINATION_CHANGED: 'הבקשה הועברה ליעד קליטה אחר. יש לרענן את הרשימה.',
    ITZI_CATEGORY_NOT_FOUND: 'הקטגוריה אינה זמינה בחדר הקליטה הזה.',
    ITZI_CATEGORY_EXISTS: 'כבר קיימת קטגוריה פעילה בשם זה בחדר הקליטה.',
    ITZI_INTAKE_UNAVAILABLE: 'בקשת הקליטה אינה זמינה כרגע. נסו שוב.',
    INVALID_ITZI_DESTINATION: 'יש לבחור תת־סביבה וחדר תקינים ולשמור את שניהם יחד.',
    INVALID_ITZI_FIELD: 'יש לבדוק את השדות המסומנים ולהשלים ערכים תקינים.',
    ITZI_DRAFT_REQUIRED: 'חסרה טיוטת הבדיקה. יש לטעון את הבקשה מחדש.',
    ENVIRONMENT_NOT_FOUND: 'הסביבה המבוקשת אינה זמינה. יש לרענן את רשימת הסביבות.',
    ENVIRONMENT_OU_INVALID: 'יש להזין OU של הסביבה כמחרוזת של 1–10 ספרות בלבד.',
    ENVIRONMENT_OU_CONFLICT: 'ה־OU הזה כבר משויך לסביבה אחרת. יש להזין OU אחר.',
    ENVIRONMENT_OU_FORBIDDEN: 'אין הרשאה לערוך את ה־OU של הסביבה הזו.',
    SUB_ENVIRONMENT_NOT_FOUND: 'תת־הסביבה המבוקשת אינה זמינה. יש לרענן את הבחירה.',
    ROOM_NOT_FOUND: 'החדר המבוקש אינו זמין. יש לרענן את רשימת החדרים.',
    ITZI_VERSION_CONFLICT: 'הבקשה או יעד הקליטה השתנו. יש לרענן ולבדוק את הגרסה העדכנית.',
    ITZI_VERSION_REQUIRED: 'חסרה גרסת הבקשה. יש לרענן לפני שמירה.',
    ITZI_FINAL_STATE: 'הבקשה כבר אושרה או נדחתה. יש לרענן את הרשימה.',
    ITZI_NEEDS_CONFIGURATION: 'יש להגדיר חדר קליטה לפני אישור הבקשה.',
    ITZI_INTAKE_NOT_FOUND: 'הבקשה אינה זמינה בהרשאות הנוכחיות.',
    ITZI_MANAGER_REQUIRED: 'נדרשת הרשאת ניהול בחדר הקליטה.',
    ITZI_SUPER_ADMIN_REQUIRED: 'רק מנהל־על מורשה יכול לשנות את יעד הקליטה.',
    ASSIGNMENT_RECOMMENDATION_STALE: 'ההמלצה השתנתה. הפנייה לא נוצרה. יש ללחוץ על פרסום ולקבל המלצה ואישור חדשים.',
    ASSIGNMENT_RECOMMENDATION_DISABLED: 'המלצת השיוך אינה פעילה בחדר. ניתן לחזור לטיוטה או לפרסם ללא שיוך.',
    ASSIGNMENT_RECOMMENDATION_FORBIDDEN: 'אין הרשאת ניהול ושיוך בחדר זה.',
    TICKET_CREATION_RETRY_MISMATCH: 'מזהה הפרסום שייך לתוכן קודם. בדקו את הפנייה הקודמת לפני פרסום חדש.',
    BOARD_STATE_VERSION_CONFLICT: 'הפנייה עודכנה בינתיים על ידי משתמש אחר. הנתונים רועננו וניתן לנסות שוב.',
    BOARD_CATEGORY_VERSION_CONFLICT: 'הקטגוריה עודכנה בינתיים על ידי משתמש אחר. הנתונים רועננו וניתן לנסות שוב.',
    PRECONDITION_REQUIRED: 'גרסת הפריט חסרה. הנתונים ירועננו לפני ניסיון נוסף.',
    BOARD_ITEM_NOT_FOUND: 'הפנייה אינה זמינה עוד בלוח זה.',
    BOARD_ITEM_NOT_ELIGIBLE: 'הפנייה הועברה או שינתה מצב ואינה שייכת עוד ללוח זה.',
    BOARD_CATEGORY_NOT_FOUND: 'הקטגוריה אינה זמינה בלוח זה.',
    BOARD_CATEGORY_ARCHIVED: 'הקטגוריה הועברה לארכיון ואינה זמינה לשיוך חדש.',
    BOARD_CATEGORY_SCOPE_MISMATCH: 'הקטגוריה שייכת לחדר או ללוח אחר.',
    BOARD_CATEGORY_DUPLICATE: 'כבר קיימת קטגוריה בשם זה בלוח הנוכחי.',
    BOARD_ACCESS_FORBIDDEN: 'אין הרשאה לצפות בלוח זה או לשנות אותו.',
    BOARD_SCOPE_INACTIVE: 'החדר או ההיררכיה אינם פעילים כעת.',
    AUTH_TOKEN_UNAVAILABLE: 'לא נמצא Access Token ארגוני פעיל. יש להתחבר מחדש למערכת.'
});

export const toBoardApiError = ({ response, body, cause } = {}) => {
    if (cause instanceof BoardApiError) return cause;
    const error = body?.error || {};
    const code = error.code || (response ? 'BOARD_REQUEST_FAILED' : 'BOARD_NETWORK_ERROR');
    const message = safeMessages[code]
        || (response?.status === 401 ? 'ההתחברות אינה תקפה. יש להתחבר מחדש.'
            : response?.status === 403 ? 'אין הרשאה לבצע את הפעולה.'
            : response?.status === 404 ? 'הפריט המבוקש אינו זמין.'
            : response?.status === 429 ? 'נשלחו בקשות רבות מדי. יש להמתין ולנסות שוב.'
            : response?.status >= 500 ? 'שירות הלוחות אינו זמין כרגע. נסו שוב.' : 'לא ניתן להשלים את הפעולה בלוח.');
    return new BoardApiError({
        message,
        status: response?.status || 0,
        code,
        requestId: error.requestId || response?.headers?.get?.('x-request-id') || null,
        fieldErrors: error.fieldErrors || error.details?.fieldErrors || null
    });
};
