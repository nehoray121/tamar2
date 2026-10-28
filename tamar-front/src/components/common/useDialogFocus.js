import { useEffect, useRef } from 'react';

const focusableControls = (dialog) => [...dialog.querySelectorAll(
    'button, a[href], input, select, textarea, [tabindex]'
)].filter((node) => !node.matches(':disabled') && node.tabIndex >= 0
    && node.getClientRects().length && !node.closest('[inert], [aria-hidden="true"]'));

// Local to the dialog: a nested dialog or portaled menu handles its own keys first.
export default function useDialogFocus({ dialogRef, open = true, onClose, closeDisabled = false, initialFocusRef }) {
    const latest = useRef({ onClose, closeDisabled });
    latest.current = { onClose, closeDisabled };

    useEffect(() => {
        if (!open || !dialogRef.current) return undefined;
        const dialog = dialogRef.current;
        const previous = document.activeElement;
        (initialFocusRef?.current || focusableControls(dialog)[0] || dialog).focus({ preventScroll: true });
        return () => {
            // Do not take focus away from a successor dialog/view opened by an action.
            if (previous?.isConnected && (dialog.contains(document.activeElement)
                || document.activeElement === document.body)) previous.focus({ preventScroll: true });
        };
    }, [open, dialogRef, initialFocusRef]);

    return (event) => {
        const dialog = dialogRef.current;
        if (!dialog || event.defaultPrevented || event.target.closest('[role="dialog"]') !== dialog
            || event.target.closest('[role="menu"], [role="listbox"]')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!latest.current.closeDisabled) latest.current.onClose?.();
            return;
        }
        if (event.key !== 'Tab') return;
        const items = focusableControls(dialog);
        const first = items[0];
        const last = items.at(-1);
        const active = document.activeElement;
        if (!first) { event.preventDefault(); dialog.focus(); }
        else if (event.shiftKey && (active === first || active === dialog)) {
            event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (active === last || active === dialog)) {
            event.preventDefault(); first.focus();
        }
    };
}
