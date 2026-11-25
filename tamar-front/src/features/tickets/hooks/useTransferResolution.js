import { useRef, useState } from 'react';
import useAppDialog from '../../../components/common/useAppDialog.js';
import { notifyError, notifySuccess } from '../../notifications/notificationBus.js';
import { ticketsApi } from '../api/ticketsApi.js';
import { publishLocalTransferResolution } from '../boards/realtime/localTransferResolution.js';
import { cancellationReasonError } from '../domain/transferReason.js';

export function useTransferResolution(scope) {
    const askDialog = useAppDialog(scope);
    const pending = useRef(new Set());
    const [busyIds, setBusyIds] = useState(() => new Set());
    const [receipts, setReceipts] = useState(() => new Map());

    const resolve = async (ticket, action, { fromRow = false, onResolved } = {}) => {
        const { transferId, ticketVersion } = ticket;
        if (!transferId || pending.current.has(transferId)) return;
        pending.current.add(transferId);
        setBusyIds(new Set(pending.current));

        const accepting = action === 'accept';
        const perform = async (reason) => {
            const { data } = accepting
                ? await ticketsApi.acceptTransfer(transferId, ticketVersion)
                : await ticketsApi.cancelTransfer(transferId, ticketVersion, reason);

            setReceipts(current => new Map(current).set(transferId, data));
            publishLocalTransferResolution(action, data.transfer);
            onResolved?.(data.ticket);
            notifySuccess(accepting ? 'הפנייה התקבלה ועברה לפניות הפתוחות.'
                : 'ההעברה בוטלה והפנייה הוחזרה לחדר המקור.');
        };
        const reportError = (error) => {
            notifyError(error?.message || 'לא ניתן להשלים את פעולת ההעברה. נסו שוב.');
            if (error?.status === 409) publishLocalTransferResolution(action, ticket.transfer);
        };

        try {
            if (accepting) {
                await perform();
            } else {
                await askDialog({
                    kind: 'input',
                    title: fromRow ? 'דחיית פנייה' : 'ביטול העברה',
                    message: fromRow ? 'יש להזין סיבה לדחיית הפנייה. הפנייה תוחזר לחדר המקור.' : 'יש להזין סיבה לביטול ההעברה.',
                    label: fromRow ? 'סיבת הדחייה' : 'סיבת הביטול',
                    confirmLabel: fromRow ? 'אישור הדחייה' : 'אישור הביטול',
                    cancelLabel: 'חזרה',
                    busyLabel: fromRow ? 'דוחה פנייה…' : 'מבטל העברה…',
                    danger: fromRow,
                    maxLength: 5000,
                    validate: cancellationReasonError,
                    onConfirm: async reason => {
                        try {
                            await perform(reason);
                        } catch (error) {
                            // The dialog keeps the reason and displays the failure inline.
                            if (error?.status === 409) publishLocalTransferResolution(action, ticket.transfer);
                            throw error;
                        }
                    }
                });
            }
        } catch (error) {
            reportError(error);
        } finally {
            pending.current.delete(transferId);
            setBusyIds(new Set(pending.current));
        }
    };

    return { busyIds, receipts, resolve };
}
