import React, { useRef, useState } from 'react';
import './excelButton.css';

export default function ExcelButton({ onClick, busy = false, disabled = false, compact = true, className = '',
    'aria-label': label = 'הורדת הנתונים ל־Excel', ...props }) {
    const lock = useRef(false);
    const [pending, setPending] = useState(false);
    const loading = busy || pending;
    return <button {...props} type="button" className={`tamar-excel-button ${className}`}
        disabled={disabled || loading} aria-busy={loading} aria-label={label}
        onClick={async event => {
            if (lock.current || disabled || busy) return;
            lock.current = true; setPending(true);
            try { await onClick?.(event); } finally { lock.current = false; setPending(false); }
        }}>
        <span className="tamar-excel-button__icon" aria-hidden="true">
            {loading ? <span className="tamar-excel-button__spinner" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                <path d="M14 3h5a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5M14 8h6m-6 4h6m-6 4h6M2 5l12-2v18L2 19z" />
                <path d="m5 9 6 6m0-6-6 6" />
            </svg>}
        </span><span>{compact ? 'Excel' : 'הורדה ל־Excel'}</span>
        {loading && <span className="sr-only" role="status">מכין את קובץ Excel…</span>}
    </button>;
}
