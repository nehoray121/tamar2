import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import PortalMenu from '../../../components/common/PortalMenu.jsx';

export default function TableColumnMenu({ anchorRef, fields, atLimit, onAdd }) {
    const [open, setOpen] = useState(false);
    const menuRef = useRef(null);
    const firstFocus = useRef('first');
    const menuId = useId();

    useLayoutEffect(() => {
        if (!open) return;
        const items = menuRef.current?.querySelectorAll('[role="menuitem"]');
        const target = firstFocus.current === 'last' ? items?.[items.length - 1] : items?.[0];
        (target || menuRef.current)?.focus({ preventScroll: true });
        if (menuRef.current) menuRef.current.scrollTop = firstFocus.current === 'last' ? menuRef.current.scrollHeight : 0;
    }, [open]);

    const handleMenuKey = (event) => {
        if (event.key === 'Tab') {
            // Continue from the persistent opener in the normal page tab order.
            setOpen(false);
            anchorRef.current?.focus();
            return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
        if (!items.length) return;
        const current = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus({ preventScroll: true });
        items[next].scrollIntoView({ block: 'nearest' });
    };

    return <>
        <button
            ref={anchorRef}
            type="button"
            className="tamar-table-column-trigger"
            disabled={atLimit}
            title={atLimit ? 'נבחרו 6 עמודות. הסירו עמודה כדי להוסיף אחרת.' : 'בחירת שדה להוספה לשורת הפנייה'}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={() => { firstFocus.current = 'first'; setOpen(value => !value); }}
            onKeyDown={(event) => {
                if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                event.preventDefault();
                firstFocus.current = event.key === 'ArrowUp' ? 'last' : 'first';
                setOpen(true);
            }}
        >
            הוסף עמודה
            <Icon name="plus" className="h-4 w-4" />
        </button>
        {open && <PortalMenu anchorRef={anchorRef} open={open} onClose={() => setOpen(false)}>
            <div ref={menuRef} id={menuId} dir="rtl" role="menu" aria-label="שדות זמינים להוספה" tabIndex={-1} className="tamar-table-column-menu" onKeyDown={handleMenuKey}>
                {fields.length ? fields.map(field => <button
                    key={field.id}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => { setOpen(false); onAdd(field.id); }}
                >{field.name}</button>) : <p role="status">אין שדות זמינים להוספה. אפשר ליצור שדות נוספים בהגדרות הפנייה.</p>}
            </div>
        </PortalMenu>}
    </>;
}
