import React, { useLayoutEffect, useRef } from 'react';
import { isPersonalNumberSearch, normalizePersonalNumberSearch } from '../../utils/personalNumberSearch.js';
import { normalizeContactNumber } from '../../features/inquiries/services/customerContactService.js';

export default function PersonalNumberSearchInput({ value, onValueChange, mixed = false, style, onCompositionStart, onCompositionEnd, onKeyDown, ...props }) {
    const input = useRef(null);
    const composing = useRef(false);
    const selection = useRef(null);
    const history = useRef({ value: value ?? '', range: [0, 0, 'none'], past: [], future: [] });
    const callbacks = useRef(null);
    const rangeOf = node => [node.selectionStart, node.selectionEnd, node.selectionDirection];
    const restoreSelection = () => {
        const range = selection.current;
        if (range && document.activeElement === input.current && !composing.current) {
            input.current.setSelectionRange(...range); selection.current = null;
        }
    };
    const publish = (next, range) => {
        selection.current = range;
        onValueChange(next);
        // Also restore when a replacement normalizes to the existing value and
        // React consequently skips a render (for example replacing s with S).
        queueMicrotask(restoreSelection);
    };
    const change = (node, nativeComposing = false) => {
        const raw = node.value;
        if (composing.current || nativeComposing) { onValueChange(raw); return; }
        const next = mixed ? normalizePersonalNumberSearch(raw, { mixed }) : normalizeContactNumber(raw);
        const current = history.current;
        if (next !== current.value) {
            current.past.push({ value: current.value, range: current.range });
            if (current.past.length > 100) current.past.shift();
            current.future = [];
        }
        current.value = next; current.range = rangeOf(node);
        publish(next, current.range);
    };
    // Assigning a transformed controlled value can invalidate native undo.
    // Keep a history local to this input, including pre-edit selection, and
    // treat an IME composition as one committed edit.
    const travel = undo => {
        if (composing.current) return;
        const current = history.current;
        const from = undo ? current.past : current.future;
        const to = undo ? current.future : current.past;
        const next = from.pop(); if (!next) return;
        to.push({ value: current.value, range: rangeOf(input.current) });
        current.value = next.value; current.range = next.range;
        publish(next.value, next.range);
    };
    callbacks.current = { travel };
    useLayoutEffect(() => {
        const node = input.current;
        const beforeInput = event => {
            if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
                if (event.cancelable) { event.preventDefault(); callbacks.current.travel(event.inputType === 'historyUndo'); }
            } else if (!composing.current) history.current.range = rangeOf(node);
        };
        node.addEventListener('beforeinput', beforeInput);
        return () => node.removeEventListener('beforeinput', beforeInput);
    }, []);
    useLayoutEffect(() => {
        if (!composing.current && history.current.value !== (value ?? '')) {
            history.current = { value: value ?? '', range: rangeOf(input.current), past: [], future: [] };
            selection.current = null;
        }
        restoreSelection();
    });
    const identifier = !mixed || isPersonalNumberSearch(value);
    return <input {...props} ref={input} type="text" dir={identifier ? 'ltr' : 'auto'} value={value ?? ''}
        style={{ ...(identifier ? { textAlign: 'left' } : {}), ...style }}
        onChange={event => change(event.currentTarget, event.nativeEvent.isComposing)}
        onKeyDown={event => {
            onKeyDown?.(event);
            if (event.defaultPrevented || composing.current) return;
            history.current.range = rangeOf(event.currentTarget);
            const key = event.key.toLowerCase();
            if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
                event.preventDefault(); travel(key === 'z' && !event.shiftKey);
            }
        }}
        onCompositionStart={event => { history.current.range = rangeOf(event.currentTarget); composing.current = true; onCompositionStart?.(event); }}
        onCompositionEnd={event => { composing.current = false; change(event.currentTarget); onCompositionEnd?.(event); }} />;
}
