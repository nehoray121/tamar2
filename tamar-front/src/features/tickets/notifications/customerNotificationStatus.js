const labels = Object.freeze({
    PENDING: 'ממתינה לשליחה', QUEUED: 'ממתינה לשליחה',
    PROCESSING: 'בשליחה', SENDING: 'בשליחה', IN_FLIGHT: 'בשליחה',
    RETRY: 'ממתינה לניסיון נוסף', RETRY_WAIT: 'ממתינה לניסיון נוסף',
    ACCEPTED: 'התקבלה בשרת הדואר',
    FAILED: 'השליחה נכשלה',
    UNKNOWN: 'תוצאת השליחה אינה ידועה', OUTCOME_UNKNOWN: 'תוצאת השליחה אינה ידועה',
    SKIPPED: 'לא נשלחה'
});
const skipped = Object.freeze({
    NO_RECIPIENT: 'לא נשלחה — אין נמען זמין',
    MISSING_RECIPIENT: 'לא נשלחה — פרטי הנמען חסרים או אינם תקינים',
    DELIVERY_DISABLED: 'לא נשלחה — משלוח הדוא״ל מושבת',
    DISABLED: 'לא נשלחה — משלוח הדוא״ל מושבת'
});
export const customerNotificationState = notification => String(notification?.state || '').toUpperCase();
export const customerNotificationLabel = notification => {
    const state = customerNotificationState(notification);
    if (state === 'SKIPPED') return skipped[String(notification?.skipReason || '').toUpperCase()] || labels.SKIPPED;
    return labels[state] || 'מצב השליחה אינו זמין';
};
export const customerNotificationPending = notification => ['QUEUED', 'PENDING', 'PROCESSING', 'SENDING', 'IN_FLIGHT', 'RETRY', 'RETRY_WAIT'].includes(customerNotificationState(notification));
export const customerNotificationCanRetry = notification => customerNotificationState(notification) === 'FAILED' && notification?.canRetry === true;
export const customerNotificationEventLabel = notification => ({
    CLOSED: 'אישור סגירה', TICKET_CLOSED: 'אישור סגירה', UPDATED: 'עדכון פנייה'
})[String(notification?.eventType || '').toUpperCase()] || 'אישור פתיחה';
export const customerNotificationTime = value => {
    const date = value ? new Date(value) : null;
    return date && Number.isFinite(date.getTime())
        ? date.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
        : '';
};
