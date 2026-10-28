import React, { useId } from 'react';
import { CUSTOMER_EMAIL_LABEL, CUSTOMER_EMAIL_MISSING, customerEmailError } from '../domain/customerEmail.js';

export default function CustomerEmailField({ value = '', onChange, readOnly = false, hideLabel = false, preview = false }) {
    const inputId = useId();
    const error = customerEmailError(value);
    const help = error || (!String(value).trim() ? CUSTOMER_EMAIL_MISSING : 'אישורי פתיחה וסגירה יישלחו לכתובת זו כאשר משלוח הדוא״ל פעיל.');
    return (
        <div className="min-w-0" data-inquiry-field-content="customerEmail">
            {!hideLabel && <label htmlFor={inputId} className="mb-1 block text-right text-[12px] font-black inquiry-primary-text">{CUSTOMER_EMAIL_LABEL}</label>}
            <input
                id={inputId} type="email" inputMode="email" dir="ltr" autoComplete="off" spellCheck={false}
                aria-label={CUSTOMER_EMAIL_LABEL} aria-describedby={`${inputId}-help`} aria-invalid={Boolean(error)}
                value={value} onChange={event => onChange?.(event.target.value)} readOnly={readOnly}
                tabIndex={preview ? -1 : undefined} maxLength={254} placeholder="customer@example.test"
                className="inquiry-input-surface h-[34px] w-full rounded-lg px-3 text-left text-[12px] font-semibold outline-none focus:border-blue-500"
            />
            <p id={`${inputId}-help`} className={`mt-1 text-[11px] leading-4 ${error ? 'text-red-600 dark:text-red-300' : 'inquiry-muted-text'}`}>{help}</p>
        </div>
    );
}
