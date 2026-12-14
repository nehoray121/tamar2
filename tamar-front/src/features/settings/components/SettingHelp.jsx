import React, { useEffect, useId, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import PortalMenu from '../../../components/common/PortalMenu.jsx';
import './settingHelp.css';

export default function SettingHelp({ label, children }) {
    const [mode, setMode] = useState(null);
    const anchor = useRef(null);
    const bubble = useRef(null);
    const id = useId();
    const open = mode !== null;

    useEffect(() => {
        if (!open) return undefined;
        const handleOutside = event => {
            if (!anchor.current?.contains(event.target) && !bubble.current?.contains(event.target)) setMode(null);
        };
        const handleEscape = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setMode(null);
            }
        };
        document.addEventListener('pointerdown', handleOutside, true);
        document.addEventListener('keydown', handleEscape, true);
        return () => {
            document.removeEventListener('pointerdown', handleOutside, true);
            document.removeEventListener('keydown', handleEscape, true);
        };
    }, [open]);

    const closeOnLeave = event => {
        const next = event.relatedTarget;
        if (mode === 'hover' && (!(next instanceof Node) || !anchor.current?.contains(next) && !bubble.current?.contains(next))) {
            setMode(null);
        }
    };

    return <>
        <button type="button" ref={anchor} className="tamar-setting-help" aria-label={`מידע על ${label}`}
            aria-expanded={open} aria-controls={open ? id : undefined} aria-describedby={id}
            onPointerEnter={event => { if (event.pointerType === 'mouse') setMode(current => current ?? 'hover'); }}
            onPointerLeave={closeOnLeave}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setMode('focus'); }}
            onBlur={() => setMode(null)}
            onClick={() => setMode(current => current === 'pinned' ? null : 'pinned')}>
            <Icon name="help" />
        </button>
        {open ? <PortalMenu anchorRef={anchor} open offset={0}>
            <span ref={bubble} id={id} role="tooltip" dir="rtl" className="tamar-setting-help-bubble"
                onPointerLeave={closeOnLeave} onMouseDown={event => event.preventDefault()}>{children}</span>
        </PortalMenu> : <span id={id} hidden>{children}</span>}
    </>;
}
