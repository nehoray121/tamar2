import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';

export default function TicketNumberCopyButton({ number, displayValue }) {
    const [feedback, setFeedback] = useState(null);
    const requestVersion = useRef(0);
    const currentNumber = useRef(number);
    const pendingNumber = useRef(null);
    currentNumber.current = number;
    const available = typeof number === 'string' && number.trim().length > 0;
    const currentFeedback = feedback?.number === number ? feedback : null;
    const pending = currentFeedback?.phase === 'pending';

    useEffect(() => {
        setFeedback(null);
        pendingNumber.current = null;
        return () => { requestVersion.current += 1; };
    }, [number]);

    const copyNumber = async () => {
        if (!available || pendingNumber.current === number) return;
        const copiedNumber = number;
        const version = ++requestVersion.current;
        pendingNumber.current = copiedNumber;
        setFeedback({ number: copiedNumber, phase: 'pending' });
        try {
            if (typeof navigator.clipboard?.writeText !== 'function') {
                throw new Error('Clipboard writing is unavailable');
            }
            await navigator.clipboard.writeText(copiedNumber);
            if (version === requestVersion.current && currentNumber.current === copiedNumber) {
                setFeedback({ number: copiedNumber, phase: 'success' });
            }
        } catch {
            if (version === requestVersion.current && currentNumber.current === copiedNumber) {
                setFeedback({ number: copiedNumber, phase: 'error' });
            }
        } finally {
            if (version === requestVersion.current) pendingNumber.current = null;
        }
    };

    return <div className="flex min-w-0 flex-col items-start gap-1">
        <button type="button" onClick={copyNumber} disabled={!available} aria-disabled={!available || pending}
            aria-label={available ? 'העתקת מספר פנייה ' + number : 'העתקת מספר פנייה — המספר עדיין לא זמין'}
            aria-busy={pending}
            className="inquiry-control inline-flex min-h-7 items-center gap-2 rounded-md px-3 text-[12px] font-black disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]">
            <Icon name="copy" className="h-3.5 w-3.5 text-[var(--color-primary)]" />
            <span className="inquiry-muted-text">מספר פנייה:</span>
            <span className="inquiry-primary-text">{displayValue}</span>
        </button>
        <span role="status" aria-live="polite" aria-atomic="true"
            className={'text-[11px] font-bold ' + (currentFeedback?.phase === 'error' ? 'text-[var(--color-danger-text)]' : 'inquiry-secondary-text')}>
            {currentFeedback?.phase === 'pending' ? 'מעתיק את מספר הפנייה…'
                : currentFeedback?.phase === 'success' ? 'מספר הפנייה הועתק'
                    : currentFeedback?.phase === 'error' ? 'לא ניתן להעתיק את מספר הפנייה. יש לבדוק את הרשאת ההעתקה בדפדפן ולנסות שוב.' : ''}
        </span>
    </div>;
}
