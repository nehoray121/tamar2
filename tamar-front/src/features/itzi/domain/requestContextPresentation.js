export const requesterStatusLabel = status => ({ VERIFIED: 'זהות הפונה מאומתת ומשויכת', REVOKED: 'שיוך הפונה בוטל', UNVERIFIED: 'זהות הפונה טרם אומתה' }[status] || 'זהות הפונה טרם אומתה');
export const deviceRelationshipLabel = value => ({ SAME_DEVICE: 'הבקשה נשלחה ממחשב התקלה', OTHER_DEVICE: 'הבקשה נשלחה ממחשב אחר', UNKNOWN: 'הקשר בין המחשבים לא נמסר' }[value] || 'הקשר בין המחשבים לא נמסר');
export const diagnosticsSourceLabel = value => ({ AFFECTED_DEVICE: 'לפי דיווח הלקוח, האבחון מתייחס למחשב התקלה', NOT_COLLECTED: 'לא נאסף אבחון של מחשב התקלה' }[value] || 'מקור האבחון לא צוין בבקשה הישנה');
export const requesterBindingVersions = context => ({ expectedVersion: context.intakeVersion, ...(context.ticketVersion == null ? {} : { expectedTicketVersion: context.ticketVersion }) });
export const requesterBindingError = error => error?.status === 409
    ? 'הבקשה או השיוך השתנו. יש לרענן ולבדוק את המצב לפני פעולה חדשה; הפעולה לא תישלח שוב אוטומטית.'
    : [401, 403, 404].includes(error?.status) ? 'לא ניתן לבצע את השיוך בהרשאות או בהוכחת הזהות שסופקו.'
        : error?.status === 503 ? 'אימות הזהות אינו זמין כעת. לא נוצר שיוך מאומת.' : 'לא ניתן להשלים את השיוך. יש לבדוק את המצב לפני ניסיון נוסף.';
