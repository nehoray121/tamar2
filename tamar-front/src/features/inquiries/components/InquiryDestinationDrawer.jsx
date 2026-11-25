import React, { useId, useRef } from 'react';
import useDialogFocus from '../../../components/common/useDialogFocus.js';
import InquiryDrawerShell from './InquiryDrawerShell.jsx';
import InquiryDestinationFields from './InquiryDestinationFields.jsx';

export default function InquiryDestinationDrawer({ open, onClose, selection }) {
    const dialogRef = useRef(null);
    const titleId = useId();
    const handleKeyDown = useDialogFocus({ dialogRef, open, onClose });
    const { selectedRoom, loading, error } = selection;
    return (
        <InquiryDrawerShell
            panelProps={{
                ref: dialogRef, role: 'dialog', tabIndex: -1, 'aria-modal': open || undefined,
                'aria-labelledby': titleId, onKeyDown: handleKeyDown
            }}
            open={open}
            onClose={onClose}
            title="שליחת פנייה"
            titleId={titleId}
            icon="sendPaperPlane"
            iconClassName="h-4 w-4"
            widthClass="inquiry-destination-drawer w-[360px] max-w-[min(420px,calc(100vw-2.5rem))]"
            bodyClassName="overflow-y-auto"
            footer={
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="inquiry-destination-drawer__confirm" onClick={selection.confirm} disabled={loading || Boolean(error) || !selectedRoom}>
                        אישור בחירת יעד
                    </button>
                    <button type="button" className="inquiry-control min-h-9 rounded-lg px-3 text-sm font-semibold" onClick={onClose}>
                        ביטול
                    </button>
                </div>
            }
        >
            {open && loading && <p role="status" className="inquiry-room-hierarchy">טוען את יעדי השליחה…</p>}
            {open && error && <p role="alert" className="inquiry-room-hierarchy inquiry-room-destination__error">{error}</p>}
            {open && !loading && !error && <InquiryDestinationFields selection={selection} />}
        </InquiryDrawerShell>
    );
}
