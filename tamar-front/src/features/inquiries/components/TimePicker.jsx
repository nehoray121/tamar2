import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/common/Icon.jsx';

const choices = [Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
    Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))];
const labels = ['שעות', 'דקות'];

export default function TimePicker({ id, label, value, onChange, readOnly = false, required = false, preview = false }) {
    const popupId = useId();
    const anchor = useRef(null);
    const popup = useRef(null);
    const columns = useRef([]);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState(null);
    const [draft, setDraft] = useState(['00', '00']);
    const [active, setActive] = useState(0);

    const close = (restore = false) => {
        setOpen(false);
        if (restore) anchor.current?.focus({ preventScroll: true });
    };
    useLayoutEffect(() => {
        if (!open) return undefined;
        const update = () => {
            const rect = anchor.current?.getBoundingClientRect();
            if (!rect) return;
            const width = Math.min(rect.width, window.innerWidth - 16);
            const below = window.innerHeight - rect.bottom - 12;
            const above = rect.top - 12;
            const flip = below < 240 && above > below;
            setPosition({ width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
                maxHeight: Math.max(40, Math.min(300, flip ? above : below)),
                ...(flip ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) });
        };
        const outside = event => {
            if (!anchor.current?.contains(event.target) && !popup.current?.contains(event.target)) setOpen(false);
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(anchor.current);
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('focusin', outside);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('focusin', outside);
        };
    }, [open]);
    const positioned = Boolean(position);
    useLayoutEffect(() => {
        if (!open || !positioned) return;
        const column = columns.current[active];
        column.focus({ preventScroll: true });
        const selected = column.children[Number(draft[active])];
        if (selected.offsetTop < column.scrollTop || selected.offsetTop + selected.offsetHeight > column.scrollTop + column.clientHeight) {
            column.scrollTop = selected.offsetTop;
        }
    }, [open, positioned, active, draft]);

    const show = () => {
        setDraft(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? value.split(':') : ['00', '00']);
        setActive(0);
        setPosition(null);
        setOpen(true);
    };
    const select = (column, next) => {
        setActive(column);
        setDraft(current => current.map((part, index) => index === column ? next : part));
    };
    const save = next => { onChange?.(next); close(true); };

    if (readOnly) return <div className="inquiry-input-surface tamar-time-trigger" dir="rtl"><Icon name="clock" /><bdi>{value || '—'}</bdi></div>;
    return <>
        <button type="button" id={id} ref={anchor} className="inquiry-input-surface tamar-time-trigger" dir="rtl"
            aria-label={`${label}${required ? ' (חובה)' : ''} · ${value || 'בחרו שעה'}`} aria-haspopup="dialog" aria-expanded={open}
            aria-controls={open ? popupId : undefined} tabIndex={preview ? -1 : undefined}
            onClick={() => open ? close() : show()} onKeyDown={event => {
                if (event.key === 'ArrowDown' && !open) { event.preventDefault(); show(); }
            }}><Icon name="clock" /><bdi>{value || '--:--'}</bdi></button>
        {open && createPortal(<div ref={popup} id={popupId} className="tamar-time-picker" dir="rtl" role="dialog" aria-label={`בחירת שעה עבור ${label}`}
            style={position || { visibility: 'hidden' }} onKeyDown={event => {
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
            }}>
            <div className="tamar-time-columns" dir="ltr">
                {choices.map((options, index) => <div key={labels[index]} className="tamar-time-column">
                    <span>{labels[index]}</span>
                    <div role="listbox" tabIndex={0} aria-label={labels[index]} aria-activedescendant={`${popupId}-${index}-${draft[index]}`}
                        ref={element => { columns.current[index] = element; }} onKeyDown={event => {
                            const current = Number(draft[index]);
                            const next = { ArrowUp: current - 1, ArrowDown: current + 1, Home: 0, End: options.length - 1 }[event.key];
                            if (next !== undefined) { event.preventDefault(); select(index, options[(next + options.length) % options.length]); }
                            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setActive(event.key === 'ArrowLeft' ? 0 : 1); }
                            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (index === 0) setActive(1); else save(draft.join(':')); }
                        }}>
                        {options.map(option => <div key={option} role="option" id={`${popupId}-${index}-${option}`} aria-selected={option === draft[index]}
                            onPointerDown={event => { if (event.pointerType === 'mouse') event.preventDefault(); }} onClick={() => select(index, option)}>{option}</div>)}
                    </div>
                </div>)}
            </div>
            <div className="tamar-time-actions">
                <button type="button" className="inquiry-control" onClick={() => save(draft.join(':'))}>אישור</button>
                {value && <button type="button" className="inquiry-control" onClick={() => save('')}>ניקוי</button>}
            </div>
        </div>, anchor.current?.closest('dialog[open]') || document.fullscreenElement || document.body)}
    </>;
}
