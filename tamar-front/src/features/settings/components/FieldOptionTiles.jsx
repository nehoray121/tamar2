import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from '../../../components/common/Icon.jsx';
import FieldEditorDialog from './FieldEditorDialog.jsx';

// Geometry, rather than array-index arithmetic, handles wrapped RTL rows.
export function pointerInsertion(tiles, x, y) {
    if (!tiles.length) return null;
    const rows = [];
    for (const tile of tiles) {
        let row = rows.find((item) => Math.abs(item.top - tile.rect.top) < 3);
        if (!row) { row = { top: tile.rect.top, bottom: tile.rect.bottom, tiles: [] }; rows.push(row); }
        row.tiles.push(tile); row.bottom = Math.max(row.bottom, tile.rect.bottom);
    }
    const distance = (row) => y < row.top ? row.top - y : y > row.bottom ? y - row.bottom : 0;
    const row = rows.reduce((best, item) => distance(item) < distance(best) ? item : best);
    row.tiles.sort((a, b) => b.rect.right - a.rect.right);
    const before = row.tiles.find((tile) => x >= (tile.rect.left + tile.rect.right) / 2);
    return before ? { index: before.index, key: before.key, before: true }
        : { index: row.tiles.at(-1).index + 1, key: row.tiles.at(-1).key, before: false };
}

export default function FieldOptionTiles({ field, onOperation, onPendingChange, draftState, onDraftStateChange }) {
    const options = field.options || [];
    const keys = useRef(new Map());
    const counter = useRef(0);
    for (const value of options) if (!keys.current.has(value)) keys.current.set(value, `option-${++counter.current}`);
    const [manager, setManager] = useState(false);
    const [query, setQuery] = useState('');
    const [added, setAdded] = useState(draftState?.added || '');
    const [editing, setEditing] = useState(() => draftState?.editing ? { ...draftState.editing, key: keys.current.get(draftState.editing.value) } : null);
    const [error, setError] = useState(draftState?.editing?.invalid ? 'יש לתקן את שם האפשרות לפני שמירה.' : '');
    const [announcement, setAnnouncement] = useState('');
    const [limit, setLimit] = useState(Infinity);
    const [motion, setMotion] = useState(null);
    const drag = useRef(null);
    const keyboard = useRef(null);
    const host = useRef(null);
    const filtered = Boolean(query.trim());
    const visible = options.filter((value) => !manager || value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

    useEffect(() => {
        const cancel = (event) => {
            if (!drag.current && !keyboard.current) return;
            if (event.type === 'keydown' && event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation();
            drag.current = null; keyboard.current = null; setMotion(null);
        };
        window.addEventListener('keydown', cancel, true);
        window.addEventListener('blur', cancel);
        return () => { window.removeEventListener('keydown', cancel, true); window.removeEventListener('blur', cancel); };
    }, []);

    useLayoutEffect(() => {
        const element = host.current;
        if (!element || manager) return;
        const measure = () => {
            const tiles = [...element.children];
            tiles.forEach((tile) => { tile.hidden = false; });
            const tops = [...new Set(tiles.map((tile) => tile.offsetTop))].sort((a, b) => a - b);
            const third = tops[2] ?? Infinity;
            const count = tiles.filter((tile) => tile.offsetTop <= third).length;
            tiles.forEach((tile, index) => { tile.hidden = index >= count; });
            setLimit(count);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, [manager, options]);

    const reportPending = (nextEdit, nextAdded) => {
        onPendingChange?.(Boolean(nextEdit?.invalid || nextAdded.trim()));
        onDraftStateChange?.({ added: nextAdded, editing: nextEdit ? { original: nextEdit.original, value: nextEdit.value, text: nextEdit.text, invalid: nextEdit.invalid } : null });
    };
    const cancelMotion = () => { drag.current = null; keyboard.current = null; setMotion(null); };
    const move = (value, target) => {
        onOperation({ kind: 'move', value, target });
        setAnnouncement(`${value}: מיקום ${target + 1} מתוך ${options.length}`);
    };
    const startEdit = (value) => {
        cancelMotion(); setError('');
        setEditing({ original: value, value, text: value, key: keys.current.get(value), invalid: false });
    };
    const rename = (text) => {
        try {
            const next = text.trim();
            onOperation({ kind: 'rename', value: editing.value, next: text });
            keys.current.set(next, editing.key);
            if (next !== editing.value) keys.current.delete(editing.value);
            const result = { ...editing, value: next, text, invalid: false };
            setEditing(result); setError(''); reportPending(result, added);
        } catch (failure) {
            const result = { ...editing, text, invalid: true };
            setEditing(result); setError(failure.message); reportPending(result, added);
        }
    };
    const finishEdit = (cancel = false) => {
        if (!editing) return;
        if (cancel) {
            try {
                onOperation({ kind: 'rename', value: editing.value, next: editing.original });
                keys.current.set(editing.original, editing.key); keys.current.delete(editing.value === editing.original ? '' : editing.value);
            } catch (failure) { setError(failure.message); return; }
        } else if (editing.invalid) return;
        const key = editing.key;
        setEditing(null); setError(''); reportPending(null, added);
        requestAnimationFrame(() => host.current?.querySelector(`[data-option-key="${key}"] .tfe-option-label`)?.focus());
    };
    const add = () => {
        try { onOperation({ kind: 'add', next: added }); setAdded(''); setError(''); reportPending(editing, ''); }
        catch (failure) { setError(failure.message); }
    };
    const pointerDown = (event, value) => {
        if (filtered || event.button !== 0 || event.target.closest('button, input, textarea') || editing) return;
        drag.current = { value, x: event.clientX, y: event.clientY, active: false, slot: null };
        event.currentTarget.setPointerCapture(event.pointerId);
    };
    const pointerMove = (event) => {
        const state = drag.current;
        if (!state) return;
        if (!state.active && Math.hypot(event.clientX - state.x, event.clientY - state.y) < 6) return;
        state.active = true;
        event.preventDefault();
        const bounds = host.current.getBoundingClientRect();
        const inside = event.clientX >= bounds.left && event.clientX <= bounds.right && event.clientY >= bounds.top && event.clientY <= bounds.bottom;
        const tiles = [...host.current.children].filter((node) => !node.hidden).map((node) => ({ key: node.dataset.optionKey, index: Number(node.dataset.optionIndex), rect: node.getBoundingClientRect() }));
        state.slot = inside ? pointerInsertion(tiles, event.clientX, event.clientY) : null;
        setMotion({ value: state.value, slot: state.slot });
        const scroller = host.current.closest('.tfe-options-manager, .tfe-body');
        const viewport = scroller?.getBoundingClientRect();
        if (viewport && event.clientY > viewport.bottom - 30) scroller.scrollTop += 12;
        else if (viewport && event.clientY < viewport.top + 30) scroller.scrollTop -= 12;
    };
    const pointerUp = (event) => {
        const state = drag.current;
        if (state?.active && state.slot) {
            const from = options.indexOf(state.value);
            move(state.value, state.slot.index > from ? state.slot.index - 1 : state.slot.index);
        }
        cancelMotion();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const onKeyDown = (event, value) => {
        if (event.target.tagName === 'INPUT' || event.target.tagName === 'BUTTON') return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelMotion(); return; }
        if (event.key === 'F2' || event.key === 'Enter' && !keyboard.current) { event.preventDefault(); startEdit(value); return; }
        if (filtered) return;
        if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            if (keyboard.current) { move(value, keyboard.current.target); cancelMotion(); }
            else { keyboard.current = { value, target: options.indexOf(value) }; setMotion({ value, keyboard: true }); setAnnouncement('השתמשו בחצים להזזה, רווח לאישור או Escape לביטול.'); }
        }
        if (keyboard.current && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const current = keyboard.current.target;
            const target = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : current + (['ArrowLeft', 'ArrowDown'].includes(event.key) ? 1 : -1);
            keyboard.current.target = Math.max(0, Math.min(options.length - 1, target));
            const key = keys.current.get(options[keyboard.current.target]);
            setMotion({ value, keyboard: true, slot: { key, before: target <= options.indexOf(value) } });
            setAnnouncement(`מיקום ${keyboard.current.target + 1} מתוך ${options.length}; רווח לאישור`);
        }
    };
    const collection = <>
        <p className="tfe-help" id={`option-help-${field.id}`}>גררו לסידור; לחיצה כפולה או F2 לעריכה. במקלדת: רווח, חצים ורווח לאישור; Escape לביטול.</p>
        <div ref={host} className={`tfe-tiles${motion ? ' tfe-moving' : ''}`} role="list" aria-label="אפשרויות השדה">
            {visible.map((value) => {
                const key = keys.current.get(value); const edit = editing?.key === key;
                const insertion = motion?.slot?.key === key ? (motion.slot.before ? ' tfe-insert-before' : ' tfe-insert-after') : '';
                return <div key={key} role="listitem" data-option-key={key} data-option-index={options.indexOf(value)}
                    hidden={!manager && options.indexOf(value) >= limit}
                    className={`tfe-option${motion?.value === value ? ' tfe-dragging' : ''}${insertion}${filtered ? ' tfe-filtered' : ''}`}
                    onDoubleClick={(event) => { if (!event.target.closest('button, input')) startEdit(value); }}
                    onPointerDown={(event) => pointerDown(event, value)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={cancelMotion}
                    onLostPointerCapture={cancelMotion} onKeyDown={(event) => onKeyDown(event, value)}>
                    {edit ? <input autoFocus aria-label="שם האפשרות" value={editing.text} aria-invalid={editing.invalid}
                        onChange={(event) => rename(event.target.value)} onBlur={() => finishEdit()}
                        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishEdit(event.key === 'Escape'); } }} />
                        : <span role="button" tabIndex={0} className="tfe-option-label" aria-label={`עריכת האפשרות ${value}`} aria-describedby={`option-help-${field.id}`}
                            aria-keyshortcuts="F2 Space">{value}</span>}
                    <button type="button" aria-label={`מחיקת האפשרות ${value}`} onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => { onOperation({ kind: 'delete', value }); if (edit) { setEditing(null); setError(''); reportPending(null, added); } }}><Icon name="close" className="h-3.5 w-3.5" /></button>
                </div>;
            })}
        </div>
        {!visible.length && <p className="tfe-help">אין אפשרויות להצגה.</p>}
        <div className="tfe-add-option"><input className="tfe-input" aria-label="אפשרות חדשה" placeholder="אפשרות חדשה" value={added}
            onChange={(event) => { setAdded(event.target.value); reportPending(editing, event.target.value); }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
            <button type="button" className="tfe-button" onClick={add}>הוספה</button></div>
        {error && <p role="alert" className="tfe-error">{error}</p>}
        <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    </>;
    return <div className="tfe-options">
        {!manager && collection}
        <button type="button" className="tfe-text-button" onClick={() => { cancelMotion(); setQuery(''); setManager(true); }}>ניהול כל האפשרויות ({options.length}){limit < options.length ? ` · עוד ${options.length - limit}` : ''}</button>
        {manager && <FieldEditorDialog title={`ניהול אפשרויות: ${field.name}`} wide onClose={() => { cancelMotion(); setManager(false); setQuery(''); }}>
            <div className="tfe-options-manager">
                <input className="tfe-input" type="search" aria-label="חיפוש אפשרויות" placeholder="חיפוש אפשרויות" value={query} onChange={(event) => { cancelMotion(); setQuery(event.target.value); }} />
                <p className="tfe-help">{visible.length} תוצאות מתוך {options.length}{filtered ? ' · הסידור מושבת בזמן חיפוש' : ''}</p>
                {collection}
            </div>
        </FieldEditorDialog>}
    </div>;
}
