import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../../../components/ui/DesignPrimitives.jsx';

export default function FieldEditorDialog({ title, onClose, children, footer, busy = false, wide = false }) {
    const host = useRef(null);
    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        const previous = document.activeElement;
        const root = document.getElementById('root');
        const wasInert = root?.inert;
        if (root) root.inert = true;
        const focusable = () => [...host.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter((node) => node.getClientRects().length);
        (focusable()[0] || host.current).focus();
        const keyboard = (event) => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current?.(); }
            if (event.key !== 'Tab') return;
            const items = focusable();
            const first = items[0]; const last = items.at(-1);
            if (!items.length) { event.preventDefault(); return; }
            if (event.shiftKey && (document.activeElement === first || !host.current.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || !host.current.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
        };
        const node = host.current;
        node.addEventListener('keydown', keyboard);
        return () => {
            node.removeEventListener('keydown', keyboard);
            if (root) root.inert = wasInert;
            if (previous?.isConnected) previous.focus();
        };
    }, []);
    return createPortal(<div ref={host} tabIndex={-1} className="tamar-field-editor-dialog">
        <Modal title={title} aria-label={title} aria-busy={busy} size={wide ? 'lg' : 'md'}
            onClose={busy ? undefined : onClose} closeOnScrim={!busy} footer={footer}>
            {children}
        </Modal>
    </div>, document.body);
}

export function UnsavedFieldDialog({ editor, message = 'לשמור את השינויים בשדה לפני המעבר?' }) {
    if (!editor.pending) return null;
    return <FieldEditorDialog title="יש שינויים שלא נשמרו" busy={editor.saving} onClose={() => editor.finish('keep')}
        footer={<div className="tfe-dialog-actions">
            <button className="tfe-button tfe-primary" disabled={editor.saving} onClick={() => editor.finish('save')}>שמירה והמשך</button>
            <button className="tfe-button" disabled={editor.saving} onClick={() => editor.finish('discard')}>ביטול השינויים והמשך</button>
            <button className="tfe-button" disabled={editor.saving} onClick={() => editor.finish('keep')}>המשך עריכה</button>
        </div>}>
        <p>{message}</p>
        {editor.error && <p role="alert" className="tfe-error">{editor.error}</p>}
    </FieldEditorDialog>;
}
