import React from 'react';
import Icon from '../../../components/common/Icon.jsx';

export default function InquirySendButton({ children, onClick, busy, disabled, ...props }) {
    return (
        <button {...props} type="button" onClick={onClick} disabled={disabled || busy} aria-busy={busy || undefined}
            className="inline-flex h-[38px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-blue-700 bg-blue-700 px-6 text-[13px] font-black leading-none text-white shadow-sm shadow-blue-200 transition enabled:hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50" dir="rtl">
            <Icon name="sendPaperPlane" className="h-4 w-4 shrink-0" />
            {busy ? 'שולח…' : children}
        </button>
    );
}
