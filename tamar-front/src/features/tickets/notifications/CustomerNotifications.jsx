import React, { useEffect, useState } from 'react';
import { ticketsApi } from '../api/ticketsApi.js';
import { customerNotificationCanRetry, customerNotificationEventLabel, customerNotificationLabel, customerNotificationPending, customerNotificationState, customerNotificationTime } from './customerNotificationStatus.js';

export function CustomerNotificationsView({ notifications = [], status = 'ready', error = '', retrying = '', onRetry, onRefresh }) {
    return (
        <section data-testid="customer-notifications" aria-label="עדכוני דוא״ל ללקוח" className="inquiry-panel rounded-xl p-3" dir="rtl">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-black inquiry-primary-text">עדכוני דוא״ל ללקוח</h3>
                <button type="button" onClick={onRefresh} disabled={status === 'loading' || Boolean(retrying)} className="inquiry-control rounded-lg px-2 py-1 text-[11px] font-bold">רענון מצב</button>
            </div>
            <p className="mt-1 text-[11px] inquiry-muted-text">מצב הפנייה נפרד ממצב הדוא״ל. קבלה בשרת הדואר אינה אישור למסירה לתיבת הלקוח או לקריאה.</p>
            {status === 'loading' && <p role="status" className="mt-2 text-[12px] inquiry-muted-text">טוען מצב הודעות…</p>}
            {error && <p role="alert" className="mt-2 text-[12px] text-red-600 dark:text-red-300">{error}</p>}
            {status === 'ready' && !notifications.length && <p className="mt-2 text-[12px] inquiry-muted-text">אין הודעות דוא״ל מתועדות לפנייה זו.</p>}
            <ul className="mt-2 space-y-2" aria-live="polite">
                {notifications.map(notification => (
                    <li key={notification.id} data-notification-id={notification.id} data-notification-state={notification.state} className="border-t border-[var(--color-border)] pt-2 text-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold inquiry-primary-text">{customerNotificationEventLabel(notification)} · {customerNotificationLabel(notification)}</span>
                            <span className="text-[11px] inquiry-muted-text">{customerNotificationTime(notification.eventAt || notification.occurredAt)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] inquiry-muted-text">
                            {notification.recipientMasked && <bdi dir="ltr">{notification.recipientMasked}</bdi>}
                            <span>ניסיונות שליחה: {Number(notification.attemptCount) || 0}</span>
                            {notification.acceptedAt && <span>התקבלה בשרת: {customerNotificationTime(notification.acceptedAt)}</span>}
                            {notification.nextAttemptAt && customerNotificationState(notification) === 'RETRY'
                                && <span>ניסיון נוסף החל מ־{customerNotificationTime(notification.nextAttemptAt)}</span>}
                            {customerNotificationCanRetry(notification) && <button type="button" disabled={Boolean(retrying)} onClick={() => onRetry?.(notification.id)} className="inquiry-control rounded-lg px-2 py-1 font-bold">{retrying === notification.id ? 'מעדכן…' : 'ניסיון נוסף'}</button>}
                        </div>
                        {['UNKNOWN', 'OUTCOME_UNKNOWN'].includes(customerNotificationState(notification)) && <p className="mt-1 text-[11px] inquiry-muted-text">ייתכן שההודעה התקבלה בשרת. נדרשת בדיקה לפני שליחה נוספת.</p>}
                    </li>
                ))}
            </ul>
        </section>
    );
}

export default function CustomerNotifications({ ticketId, ticketVersion }) {
    const [notifications, setNotifications] = useState([]);
    const [status, setStatus] = useState('loading');
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [retrying, setRetrying] = useState('');

    useEffect(() => {
        if (!ticketId) return undefined;
        const controller = new AbortController();
        setStatus('loading');
        setError('');
        ticketsApi.customerNotifications(ticketId, { signal: controller.signal }).then(response => {
            if (controller.signal.aborted) return;
            setNotifications(response.data?.notifications || []);
            setStatus('ready');
        }).catch(loadError => {
            if (controller.signal.aborted || loadError?.name === 'AbortError') return;
            setNotifications([]);
            setError('לא ניתן לטעון את מצב הודעות הדוא״ל. ניתן לנסות לרענן.');
            setStatus('error');
        });
        return () => controller.abort();
    }, [ticketId, ticketVersion, revision]);

    useEffect(() => {
        if (status !== 'ready' || !notifications.some(customerNotificationPending)) return undefined;
        const timer = window.setTimeout(() => setRevision(value => value + 1), 3000);
        return () => window.clearTimeout(timer);
    }, [notifications, status]);

    const retry = async notificationId => {
        if (retrying || !notifications.some(item => item.id === notificationId && customerNotificationCanRetry(item))) return;
        setRetrying(notificationId);
        setError('');
        try {
            await ticketsApi.retryCustomerNotification(ticketId, notificationId);
            setRevision(value => value + 1);
        } catch {
            setError('לא ניתן לבקש ניסיון נוסף להודעה זו. רעננו את מצב ההודעות ונסו שוב.');
        } finally {
            setRetrying('');
        }
    };

    return <CustomerNotificationsView notifications={notifications} status={status} error={error} retrying={retrying} onRetry={retry} onRefresh={() => setRevision(value => value + 1)} />;
}
