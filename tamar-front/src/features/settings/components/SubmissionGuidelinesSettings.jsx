import React, { useRef, useState } from 'react';
import useAppDialog from '../../../components/common/useAppDialog.js';
import SubmissionGuidelinesDialog from '../../inquiries/components/SubmissionGuidelinesDialog.jsx';
import { guidelineKinds, guidelinesTitle } from '../../inquiries/domain/submissionGuidelines.js';
import { inquirySystemControls } from '../../inquiries/domain/inquirySystemControls.js';
import { isNewInquiryVisibleField } from '../../inquiries/domain/inquiryFormFields.js';
import { legacyInquiryFields } from '../constants/settingsDefaults.js';

const empty = { enabled: false, title: guidelinesTitle, description: '', items: [] };
const button = 'inquiry-control min-h-9 rounded-lg px-3 text-sm font-semibold disabled:opacity-50';
const input = 'inquiry-input-surface w-full rounded-lg px-3 py-2 text-sm';

export default function SubmissionGuidelinesSettings({ configured, fields, roomId, commit, disabled }) {
    const [base, setBase] = useState(null);
    const [draft, setDraft] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [preview, setPreview] = useState(false);
    const dragged = useRef(null);
    const ask = useAppDialog(roomId);
    const validFields = [...Object.values(inquirySystemControls), legacyInquiryFields.find(field => field.id === 'treatment'),
        ...fields.filter(field => field.type !== 'link' && isNewInquiryVisibleField(field))];
    const fieldNames = new Map(validFields.map(field => [field.id, field.name]));
    const dirty = draft && JSON.stringify(draft) !== JSON.stringify(base || empty);
    const missing = draft?.items.some(item => item.kind === 'automatic' && item.active && !fieldNames.has(item.fieldId));
    const invalid = draft?.items.some(item => !item.text.trim() || item.kind === 'automatic' && !item.fieldId) || draft?.enabled && missing;
    const active = draft?.items.filter(item => item.active) || [];

    const patch = changes => { setDraft(current => ({ ...current, ...changes })); setError(''); };
    const patchItem = (id, changes) => patch({ items: draft.items.map(item => item.id === id ? { ...item, ...changes } : item) });
    const move = (id, to) => {
        const items = [...draft.items];
        const from = items.findIndex(item => item.id === id);
        if (from < 0 || to < 0 || to >= items.length || from === to) return;
        items.splice(to, 0, ...items.splice(from, 1));
        patch({ items });
    };
    const cancel = async () => {
        if (dirty && !await ask({ title: 'ביטול עריכת ההנחיות', message: 'לסגור את העורך ולבטל את השינויים?', confirmLabel: 'ביטול השינויים' })) return;
        setDraft(null);
    };
    const save = async () => {
        setSaving(true);
        setError('');
        try {
            await commit('submissionGuidelines', base, draft);
            setDraft(null);
            setSaved(true);
        } catch (failure) { setError(failure.message); }
        finally { setSaving(false); }
    };

    return <div className="space-y-3 p-4">
        {!draft ? <>
            <button type="button" className={button} disabled={disabled} onClick={() => {
                setBase(configured); setDraft(configured || empty); setError(''); setSaved(false);
            }}>עריכת הנחיות</button>
            {saved && <p role="status" className="inquiry-primary-text">ההנחיות נשמרו.</p>}
            {configured?.enabled && configured.items.some(item => item.active && item.kind === 'automatic' && !fieldNames.has(item.fieldId))
                && <p role="alert" className="text-[var(--color-danger-text)]">בדיקה פעילה מפנה לשדה שאינו זמין. יש לעדכן את ההנחיות כדי לאפשר שליחה לחדר.</p>}
        </> : <fieldset className="min-w-0 space-y-3" disabled={saving || disabled}>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={draft.enabled} onChange={event => patch({ enabled: event.target.checked })} />הפעלת הנחיות בחדר</label>
            <label className="block text-sm">כותרת החלונית<input className={input} maxLength={140} value={draft.title} onChange={event => patch({ title: event.target.value })} /></label>
            <label className="block text-sm">הסבר כללי<textarea className={input} rows={2} maxLength={4000} value={draft.description} onChange={event => patch({ description: event.target.value })} /></label>
            <ol className="space-y-2">
                {draft.items.map((item, index) => <li key={item.id} className="space-y-2 rounded-xl border border-[var(--color-border)] p-3"
                    onDragOver={event => { if (dragged.current) event.preventDefault(); }} onDrop={event => {
                        if (!dragged.current) return;
                        event.preventDefault(); move(dragged.current, index); dragged.current = null;
                    }}>
                    <div className="flex flex-wrap items-center gap-2">
                        <button type="button" className={`${button} cursor-grab`} draggable aria-label={`גרירת הנחיה ${index + 1}`}
                            onDragStart={event => { dragged.current = item.id; event.dataTransfer.setData('text/plain', item.id); event.dataTransfer.effectAllowed = 'move'; }}
                            onDragEnd={() => { dragged.current = null; }}>גרירה</button>
                        <button type="button" className={button} disabled={index === 0} onClick={() => move(item.id, index - 1)} aria-label={`העלאת הנחיה ${index + 1}`}>↑</button>
                        <button type="button" className={button} disabled={index === draft.items.length - 1} onClick={() => move(item.id, index + 1)} aria-label={`הורדת הנחיה ${index + 1}`}>↓</button>
                        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={item.active} onChange={event => patchItem(item.id, { active: event.target.checked })} />פעילה</label>
                        <button type="button" className={button} onClick={() => patch({ items: draft.items.filter(row => row.id !== item.id) })}>מחיקת הנחיה</button>
                    </div>
                    <label className="block text-sm">סוג הנחיה<select className={input} value={item.kind} onChange={event => patchItem(item.id, { kind: event.target.value })}>
                        {Object.entries(guidelineKinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select></label>
                    <label className="block text-sm">טקסט ההנחיה<textarea className={input} maxLength={4000} rows={2} value={item.text} onChange={event => patchItem(item.id, { text: event.target.value })} /></label>
                    {item.kind === 'automatic' && <div className="grid gap-2 sm:grid-cols-2">
                        <label className="text-sm">שדה בטופס<select className={input} value={item.fieldId || ''} onChange={event => patchItem(item.id, { fieldId: event.target.value, check: item.check || 'nonempty' })}>
                            <option value="">בחירת שדה</option>
                            {item.fieldId && !fieldNames.has(item.fieldId) && <option value={item.fieldId}>שדה שאינו זמין</option>}
                            {[...fieldNames].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                        </select></label>
                        <label className="text-sm">סוג בדיקה<select aria-label="סוג בדיקה" className={input} value={item.check || 'nonempty'} onChange={event => patchItem(item.id, { check: event.target.value })}>
                            <option value="exists">השדה קיים בטופס</option><option value="nonempty">השדה אינו ריק</option>
                        </select></label>
                    </div>}
                </li>)}
            </ol>
            {missing && <p role="alert" className="text-[var(--color-danger-text)]">יש לבחור שדה זמין או להשהות את הבדיקה לפני הפעלת ההנחיות.</p>}
            {error && <p role="alert" className="text-[var(--color-danger-text)]">{error}</p>}
            <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={draft.items.length >= 1000} onClick={() => patch({ items: [...draft.items, {
                    id: globalThis.crypto.randomUUID(), active: true, kind: 'information', text: ''
                }] })}>הוספת הנחיה</button>
                <button type="button" className={button} disabled={!active.length} onClick={() => setPreview(true)}>תצוגה מקדימה</button>
                <button type="button" className={button} disabled={!dirty || invalid} onClick={save}>שמירת הנחיות</button>
                <button type="button" className={button} onClick={cancel}>ביטול</button>
            </div>
        </fieldset>}
        {preview && draft && <SubmissionGuidelinesDialog guidelines={{ ...draft, items: active }} onBack={() => setPreview(false)} />}
    </div>;
}
