import React, { Children, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/common/Icon.jsx';

// Scoped to New Inquiry. Selection still goes through the caller's existing
// change handler, including dependency invalidation and draft persistence.
export default function RoomFieldSelect({ id, value, onChange, disabled, displayValue, children, className = '', name, customOnTouch = false, placeholder: _placeholder, ...aria }) {
    const generatedId = useId();
    const triggerId = id || generatedId;
    const listId = `${triggerId}-options`;
    const trigger = useRef(null);
    const menu = useRef(null);
    const search = useRef({ text: '', at: 0 });
    const [coarsePointer, setCoarsePointer] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
    const native = coarsePointer && !customOnTouch;
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [position, setPosition] = useState(null);
    const options = Children.toArray(children).filter(child => child.type === 'option').map(child => ({
        value: String(child.props.value ?? ''), label: child.props.children, disabled: Boolean(child.props.disabled)
    }));
    const selected = options.findIndex(option => option.value === String(value ?? ''));
    const enabled = options.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0);
    const activeIndex = enabled.includes(active) ? active : (enabled.includes(selected) ? selected : enabled[0]);
    const optionSignature = options.map(option => `${option.value}:${option.disabled}`).join('\u0000');

    useEffect(() => {
        const media = window.matchMedia('(pointer: coarse)');
        const update = () => { setCoarsePointer(media.matches); setOpen(false); };
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);
    useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
    useEffect(() => {
        if (!open || native) return undefined;
        const update = () => {
            const anchor = trigger.current?.getBoundingClientRect();
            if (!anchor) return;
            const edge = 8, gap = 4;
            const below = window.innerHeight - anchor.bottom - edge - gap;
            const above = anchor.top - edge - gap;
            const upwards = below < 240 && above > below;
            const height = Math.max(40, Math.min(288, upwards ? above : below));
            const width = Math.min(anchor.width, window.innerWidth - edge * 2);
            setPosition({ width, maxHeight: height, left: Math.max(edge, Math.min(anchor.right - width, window.innerWidth - width - edge)),
                ...(upwards ? { bottom: window.innerHeight - anchor.top + gap } : { top: anchor.bottom + gap }) });
        };
        const outside = event => {
            if (!trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false);
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(trigger.current);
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
    }, [open, native]);
    useEffect(() => {
        if (open && position) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
    }, [open, activeIndex, optionSignature, listId, Boolean(position)]);

    const show = (index = enabled.includes(selected) ? selected : enabled[0]) => {
        if (disabled || !enabled.length) return;
        search.current = { text: '', at: 0 };
        setActive(index); setPosition(null); setOpen(true);
    };
    const choose = index => {
        if (!options[index] || options[index].disabled) return;
        const target = { value: options[index].value, name, id: triggerId };
        onChange?.({ target, currentTarget: target });
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
    };
    const keyboard = event => {
        if (event.key === 'Tab') { setOpen(false); return; }
        if (event.key === 'Escape') {
            if (open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
            return;
        }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            if (event.key === 'Home') { if (!open) show(enabled[0]); else setActive(enabled[0]); }
            else if (event.key === 'End') { if (!open) show(enabled.at(-1)); else setActive(enabled.at(-1)); }
            else if (!open) show();
            else setActive(enabled[Math.max(0, Math.min(enabled.length - 1, enabled.indexOf(activeIndex) + (event.key === 'ArrowDown' ? 1 : -1)))]);
            return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (open) choose(activeIndex); else show();
            return;
        }
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            const now = event.timeStamp;
            const text = now - search.current.at < 700 ? search.current.text + event.key : event.key;
            search.current = { text, at: now };
            const match = enabled.find(index => String(options[index].label).toLocaleLowerCase().startsWith(text.toLocaleLowerCase()));
            if (match !== undefined) { if (!open) show(match); else setActive(match); search.current = { text, at: now }; }
        }
    };

    if (native) return <select {...aria} id={triggerId} name={name} value={value} onChange={onChange} disabled={disabled}
        title={displayValue} className={`inquiry-input-surface inquiry-room-select inquiry-room-select--native ${className}`}>{children}</select>;

    return <>
        <button {...aria} id={triggerId} ref={trigger} type="button" role="combobox" aria-haspopup="listbox"
            aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open && activeIndex !== undefined ? `${listId}-${activeIndex}` : undefined}
            disabled={disabled} title={displayValue} className={`inquiry-input-surface inquiry-room-select inquiry-room-select--trigger ${className}`}
            onClick={() => open ? setOpen(false) : show()} onKeyDown={keyboard}>
            <span className="inquiry-room-select__label">{displayValue}</span>
            <Icon name="chevronDown" className="inquiry-room-select__chevron" />
        </button>
        {name && <input type="hidden" name={name} value={value ?? ''} disabled={disabled} />}
        {open && createPortal(<div ref={menu} id={listId} role="listbox" dir="rtl" aria-labelledby={triggerId}
            className="inquiry-room-listbox" style={position || { visibility: 'hidden' }}>
            {options.map((option, index) => <div key={`${option.value}-${index}`} id={`${listId}-${index}`} role="option"
                aria-selected={index === selected} aria-disabled={option.disabled || undefined} data-active={index === activeIndex || undefined}
                className="inquiry-room-listbox__option" onPointerDown={event => { if (event.pointerType === 'mouse') event.preventDefault(); }}
                onPointerMove={() => { if (!option.disabled) setActive(index); }} onClick={() => choose(index)}>
                <span>{option.label}</span><span className="inquiry-room-listbox__check" aria-hidden="true">{index === selected ? '✓' : ''}</span>
            </div>)}
        </div>, trigger.current?.closest('dialog[open]') || document.fullscreenElement || document.body)}
    </>;
}
