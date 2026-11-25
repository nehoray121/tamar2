import React, { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';
import useDialogFocus from './useDialogFocus.js';
import { finishAppDialog, getDialogSnapshot, subscribeDialogs } from './dialogRequests.js';

function AppDialog({ request }) {
    const { options } = request;
    const [value, setValue] = useState(options.initialValue || '');
    const [fieldError, setFieldError] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const sending = useRef(false), active = useRef(true), dialogRef = useRef(null), layerRef = useRef(null), inputRef = useRef(null), backRef = useRef(null);
    const titleId = useId(), descriptionId = useId(), errorId = useId();
    const dismiss = () => { if (!sending.current) finishAppDialog(request); };
    const secondary = () => { if (!sending.current) finishAppDialog(request, options.cancelValue ?? null); };
    const keyboard = useDialogFocus({ dialogRef, onClose: dismiss, closeDisabled: busy, initialFocusRef: options.kind === 'input' ? inputRef : backRef });
    useLayoutEffect(() => {
        active.current = true;
        const previous = document.activeElement, layer = layerRef.current;
        const backgrounds = [...layer.parentElement.children].filter(node => node !== layer);
        const states = backgrounds.map(node => [node, node.inert]);
        // Keep the existing backdrop when stacked above another Tamar dialog.
        if (document.querySelector('[role="dialog"]:not([data-app-dialog])')) {
            layer.style.background = 'transparent';
            layer.style.backdropFilter = 'none';
        }
        (inputRef.current || backRef.current)?.focus({ preventScroll: true });
        backgrounds.forEach(node => { node.inert = true; });
        return () => {
            active.current = false;
            states.forEach(([node, inert]) => { node.inert = inert; });
            if (previous?.isConnected) previous.focus?.({ preventScroll: true });
        };
    }, []);
    const submit = async event => {
        event.preventDefault();
        if (sending.current) return;
        const normalized = options.kind === 'input' ? value.trim() : true;
        const validation = options.validate?.(normalized);
        if (validation) { setFieldError(validation); inputRef.current?.focus(); return; }
        sending.current = true; setBusy(true); setError(''); setFieldError('');
        try {
            await options.onConfirm?.(normalized);
            if (active.current) finishAppDialog(request, normalized);
        } catch (failure) {
            if (active.current) setError(failure?.message || options.errorMessage || 'לא ניתן להשלים את הפעולה. אפשר לנסות שוב.');
        } finally {
            sending.current = false;
            if (active.current) setBusy(false);
        }
    };
    return createPortal(<div ref={layerRef} className="inquiry-backdrop fixed inset-0 z-[300] flex items-center justify-center p-4" dir="rtl" onMouseDown={dismiss}>
        <form ref={dialogRef} data-app-dialog data-testid="app-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} aria-busy={busy} tabIndex={-1} onSubmit={submit} onKeyDown={keyboard} onMouseDown={event => event.stopPropagation()} className="inquiry-overlay-panel max-h-[calc(100dvh-32px)] w-full max-w-md overflow-y-auto rounded-2xl p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id={titleId} className="text-lg font-black inquiry-primary-text">{options.title}</h2>
                <button type="button" aria-label={`סגירת ${options.title}`} disabled={busy} onClick={dismiss} className="inquiry-control flex h-8 w-8 items-center justify-center rounded-lg p-0 inquiry-muted-text disabled:opacity-50"><Icon name="close" className="h-4 w-4" /></button>
            </div>
            <p id={descriptionId} className="mb-4 text-sm leading-6 inquiry-secondary-text">{options.message}</p>
            {options.kind === 'input' && <label className="block text-sm font-black inquiry-primary-text">{options.label}
                <textarea ref={inputRef} rows={4} value={value} disabled={busy} maxLength={options.maxLength} aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? errorId : undefined} onChange={event => { setValue(event.target.value); setFieldError(''); }} className="inquiry-input-surface mt-2 w-full resize-y rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500" />
            </label>}
            {fieldError && <p id={errorId} role="alert" className="mt-2 text-sm font-bold text-red-700 dark:text-red-300">{fieldError}</p>}
            {error && <p role="alert" className="mt-3 rounded-xl border border-red-400/25 bg-red-500/10 p-3 text-sm font-bold text-red-700 dark:text-red-300">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
                <button ref={backRef} type="button" onClick={secondary} disabled={busy} className="inquiry-control rounded-xl px-4 py-2 text-sm font-black disabled:opacity-50">{options.cancelLabel || 'חזרה'}</button>
                <button type="submit" disabled={busy} className={`rounded-xl px-4 py-2 text-sm font-black text-white disabled:opacity-50 ${options.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}>{busy ? (options.busyLabel || 'מבצע…') : (options.confirmLabel || 'אישור')}</button>
            </div>
        </form>
    </div>, document.fullscreenElement || document.body);
}

export default function AppDialogViewport() {
    const request = useSyncExternalStore(subscribeDialogs, getDialogSnapshot, () => null);
    return request ? <AppDialog key={request.id} request={request} /> : null;
}
