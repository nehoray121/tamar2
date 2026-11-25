import React, { useEffect, useMemo, useRef, useState } from 'react';
import { itziApi } from '../../itzi/api/itziApi.js';
import IntakeReviewDialog from '../../itzi/components/IntakeReviewDialog.jsx';
import { subscribeItziRealtime } from '../../tickets/boards/realtime/boardSocket.js';

const readinessLabels = { NOT_CONFIGURED: 'לא הוגדר', UNCONFIGURED: 'לא הוגדר', NEEDS_CONFIGURATION: 'לא הוגדר', PREPARING: 'הכנה מתבצעת', READY: 'מוכן', ERROR: 'נדרש תיקון', NEEDS_REPAIR: 'נדרש תיקון' };
const previewFields = [
    ['itzi.device.hostname', 'מחשב התקלה — IT‑Zi'],
    ['itzi.device.os', 'מערכת הפעלה — IT‑Zi'],
    ['itzi.device.appVersion', 'גרסת IT‑Zi'],
    ['itzi.diagnostics.summary', 'סיכום אבחון — IT‑Zi']
].map(([sourceKey, name]) => ({ sourceKey, name }));
const selectClass = 'inquiry-input-surface mt-1 h-10 w-full min-w-0 rounded-lg px-2 text-sm';
const buttonClass = 'min-h-9 rounded-lg border border-[var(--color-border-strong)] px-3 py-2 font-bold disabled:cursor-not-allowed disabled:opacity-50';

export default function ItziEnvironmentSettings({ environmentId, organization, onSaved }) {
    const [state, setState] = useState({ status: 'loading', environmentId });
    const [revision, setRevision] = useState(0);
    const [liveRevision, setLiveRevision] = useState(0);
    const [page, setPage] = useState(1);
    const [queue, setQueue] = useState({ status: 'loading', items: [] });
    const [selectedIntakeId, setSelectedIntakeId] = useState(null);
    const [mapping, setMapping] = useState({ status: 'idle', fields: [] });
    const [draftBindings, setDraftBindings] = useState({});
    const sequence = useRef(0);
    const saveLock = useRef(false);
    const currentEnvironment = useRef(environmentId);
    currentEnvironment.current = environmentId;

    useEffect(() => {
        const current = ++sequence.current;
        const controller = new AbortController();
        setState({ status: 'loading', environmentId });
        itziApi.getConfig({ environmentId, signal: controller.signal }).then(({ data }) => {
            if (current !== sequence.current) return;
            setState({ status: 'ready', environmentId, config: data, draftSub: data.subEnvironmentId || '', draftRoom: data.roomId || '', error: '' });
        }).catch(error => {
            if (error.name !== 'AbortError' && current === sequence.current) setState({ status: 'error', environmentId, error: error.message });
        });
        return () => { sequence.current += 1; controller.abort(); };
    }, [environmentId, revision]);

    useEffect(() => {
        const controller = new AbortController();
        setDraftBindings({});
        if (!state.draftRoom) { setMapping({ status: 'idle', fields: [] }); return () => controller.abort(); }
        setMapping({ status: 'loading', fields: [] });
        itziApi.getFieldMappings({ environmentId, roomId: state.draftRoom, signal: controller.signal }).then(({ data }) => {
            if (controller.signal.aborted) return;
            setMapping({ ...data, status: 'ready' });
            setDraftBindings(data.bindings || {});
        }).catch(error => {
            if (!controller.signal.aborted) setMapping({ status: 'error', fields: [], error: error.message });
        });
        return () => controller.abort();
    }, [environmentId, state.draftRoom, revision]);

    useEffect(() => { setPage(1); setSelectedIntakeId(null); }, [environmentId]);
    useEffect(() => {
        const controller = new AbortController();
        let active = true;
        setQueue({ status: 'loading', items: [] });
        itziApi.getUnresolved({ environmentId, query: { page, limit: 10 }, signal: controller.signal }).then(({ data }) => {
            if (active) setQueue({ status: 'ready', items: data.items, pagination: data.pagination });
        }).catch(error => {
            if (active && error.name !== 'AbortError') setQueue({ status: 'error', items: [], error: error.message });
        });
        return () => { active = false; controller.abort(); };
    }, [environmentId, page, revision, liveRevision]);

    useEffect(() => {
        let active = true;
        let controller;
        const refresh = async () => {
            if (saveLock.current) return;
            controller?.abort();
            controller = new AbortController();
            const signal = controller.signal;
            setLiveRevision(value => value + 1);
            try {
                const { data } = await itziApi.getConfig({ environmentId, signal });
                if (!active || signal.aborted) return;
                setState(previous => {
                    if (previous.environmentId !== environmentId || previous.status !== 'ready') return previous;
                    if (previous.config.version !== data.version) return { ...previous, saved: false,
                        config: { ...previous.config, pendingCount: data.pendingCount, unresolvedCount: data.unresolvedCount },
                        error: 'הגדרת הקליטה השתנתה. הבחירה שלך נשמרה בטופס; יש לטעון הגדרה עדכנית לפני שמירה.' };
                    return { ...previous, config: data };
                });
            } catch (error) {
                if (!active || signal.aborted) return;
                setState(previous => previous.environmentId !== environmentId ? previous :
                    [401, 403, 404].includes(error.status)
                        ? { status: 'error', environmentId, error: error.message }
                        : { ...previous, error: `רענון ההגדרה נכשל: ${error.message}` });
            }
        };
        const unsubscribe = subscribeItziRealtime({ environmentId, onInvalidate: refresh });
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, 30000);
        return () => { active = false; controller?.abort(); clearInterval(timer); unsubscribe(); };
    }, [environmentId]);

    const subEnvironments = useMemo(() => (organization?.subEnvironments || []).filter(item =>
        String(item.environmentId || item.envId) === String(environmentId) && item.isActive !== false && !item.archivedAt), [organization, environmentId]);
    const rooms = useMemo(() => (organization?.rooms || []).filter(item =>
        String(item.subEnvironmentId) === String(state.draftSub) && item.isActive !== false && !item.archivedAt), [organization, state.draftSub]);
    const config = state.config;
    const editable = state.status === 'ready' && config?.canConfigure !== false;
    const validDestination = subEnvironments.some(item => String(item.id) === state.draftSub) && rooms.some(item => String(item.id) === state.draftRoom);
    const dirty = (state.draftSub || '') !== (config?.subEnvironmentId || '') || (state.draftRoom || '') !== (config?.roomId || '')
        || previewFields.some(field => (draftBindings[field.sourceKey] || '') !== (config?.bindings?.[field.sourceKey] || ''));
    const reload = () => setRevision(value => value + 1);
    const save = async (remove = false) => {
        if (!editable || saveLock.current || (!remove && (!validDestination || mapping.status !== 'ready'))) return;
        saveLock.current = true;
        const current = sequence.current;
        setState(value => ({ ...value, status: 'saving', error: '', saved: false }));
        try {
            const { data } = await itziApi.saveConfig({ environmentId, input: {
                subEnvironmentId: remove ? null : state.draftSub,
                roomId: remove ? null : state.draftRoom,
                expectedVersion: config.version,
                ...(!remove ? { bindings: draftBindings } : {})
            } });
            if (current !== sequence.current || currentEnvironment.current !== environmentId) return;
            setState({ status: 'ready', environmentId, config: data, draftSub: data.subEnvironmentId || '', draftRoom: data.roomId || '', saved: true, error: '' });
            setDraftBindings(data.bindings || {});
            setPage(1);
            setQueue({ status: 'ready', items: [], pagination: { page: 1, totalPages: 1, totalItems: data.unresolvedCount || 0 } });
            window.dispatchEvent(new CustomEvent('tamar:itzi-invalidated', { detail: { environmentId } }));
            // Refresh the unresolved queue as well as the server-confirmed config.
            try {
                const result = await itziApi.getUnresolved({ environmentId, query: { page: 1, limit: 10 } });
                if (current === sequence.current) setQueue({ status: 'ready', ...result.data });
            } catch (error) {
                if (current === sequence.current) setQueue({ status: 'error', items: [], error: `היעד נשמר, אך רענון התור נכשל: ${error.message}` });
            }
            onSaved?.(data);
        } catch (error) {
            if (current === sequence.current) setState(value => ({ ...value, status: 'ready', saved: false, error: error.code?.includes('CONFLICT')
                ? 'ההגדרה השתנתה בזמן העריכה. הבחירה שלך נשמרה בטופס; יש לטעון מחדש לפני שמירה.' : error.message }));
        } finally { saveLock.current = false; }
    };

    return <section aria-label="אינטגרציית IT-Zi" data-testid="itzi-environment-settings" className="my-3 min-w-0 shrink-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-3 text-xs text-[var(--color-text-primary)]" dir="rtl">
        <h3 className="text-base font-black">אינטגרציית IT‑Zi</h3>
        {state.status === 'loading' ? <p role="status" className="mt-3">טוען הגדרות קליטה…</p> : state.status === 'error' ? <div role="alert" className="mt-3">{state.error}<button type="button" onClick={reload} className="mr-2 underline">נסה שוב</button></div> : <>
            <div className="mt-2 flex flex-wrap items-center gap-2"><span>שם הסביבה: <strong className="select-all">{config.environmentName}</strong></span><span className="rounded-md bg-[var(--color-primary-soft)] px-2 py-1 font-bold" role="status">{readinessLabels[config.readiness] || 'נדרש בירור מצב'}</span></div>
            <p className="mt-2 leading-5 text-[var(--color-text-secondary)]">בחרו יעד ומפו את נתוני IT‑Zi לשדות קיימים בחדר. הבקשות הממתינות יעברו ליעד רק לאחר השלמת המיפוי.</p>
            <form onSubmit={event => { event.preventDefault(); void save(false); }} className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="min-w-0 font-bold">תת־סביבת קליטה<select aria-label="תת־סביבת קליטה IT-Zi" className={selectClass} value={state.draftSub} disabled={!editable} onChange={event => setState(value => ({ ...value, draftSub: event.target.value, draftRoom: '', saved: false }))}>
                    <option value="">בחרו תת־סביבה</option>{subEnvironments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                <label className="min-w-0 font-bold">חדר קליטה<select aria-label="חדר קליטה IT-Zi" className={selectClass} value={state.draftRoom} disabled={!editable || !state.draftSub} onChange={event => setState(value => ({ ...value, draftRoom: event.target.value, saved: false }))}>
                    <option value="">בחרו חדר</option>{rooms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select></label>
                {state.draftRoom && <fieldset className="grid gap-2 sm:col-span-2 sm:grid-cols-2" disabled={!editable}>
                    <legend className="mb-2 font-bold">מיפוי לשדות קיימים</legend>
                    {mapping.status === 'loading' && <p role="status">טוען שדות חדר…</p>}
                    {mapping.status === 'error' && <p role="alert">{mapping.error}</p>}
                    {mapping.fields.map(field => <label key={field.sourceKey} className="min-w-0">{field.name}
                        <select aria-label={`מיפוי ${field.sourceKey}`} className={selectClass} value={draftBindings[field.sourceKey] || ''} onChange={event => {
                            const fieldId = event.target.value;
                            setDraftBindings(previous => { const next = { ...previous }; if (fieldId) next[field.sourceKey] = fieldId; else delete next[field.sourceKey]; return next; });
                            setState(previous => ({ ...previous, saved: false }));
                        }}><option value="">בחרו שדה קיים</option>{field.options.map(option => <option key={option.fieldId} value={option.fieldId}
                            disabled={Object.entries(draftBindings).some(([source, target]) => source !== field.sourceKey && target === option.fieldId)}>{option.name}</option>)}</select>
                        {!draftBindings[field.sourceKey] && <span className="block mt-1" role="note">{field.options.length ? 'חסר מיפוי לשדה קיים.' : `אין שדה מתאים: נדרש ${field.type === 'longtext' ? 'טקסט חופשי' : 'טקסט קצר'} רשות, זמין בטופס ובפרטים, בקיבולת של לפחות ${field.maxLength} תווים.`}</span>}
                    </label>)}
                </fieldset>}

                <p className="sm:col-span-2" role="note">{config.pendingCount || 0} בקשות ממתינות יעברו ליעד שנבחר. בקשות שאושרו או נדחו נשארות בהיסטוריה.</p>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                    <button type="submit" disabled={!editable || !validDestination || mapping.status !== 'ready' || (!dirty && config.readiness === 'READY')} className={`${buttonClass} bg-[var(--color-primary)] text-[var(--color-on-primary)]`}>{state.status === 'saving' ? 'שומר ומעדכן בקשות…' : 'שמירת יעד קליטה'}</button>
                    <button type="button" disabled={!editable || !config.roomId} onClick={() => void save(true)} className={buttonClass}>הסרת יעד והחזרת הממתינות לתור ניהולי</button>
                </div>
            </form>
            {state.saved && <p role="status" className="mt-3 font-bold">{config.readiness === 'READY' ? 'הגדרת הקליטה נשמרה והבקשות הממתינות עודכנו.' : 'היעד נשמר. הבקשות ממתינות להשלמת המיפוי ואינן מוכנות לאישור.'}</p>}
            {state.error && <div role="alert" className="mt-3 text-red-600 dark:text-red-300">{state.error}<button type="button" onClick={reload} className="mr-2 underline">טען הגדרה עדכנית</button></div>}
            <details className="mt-3 rounded-lg bg-[var(--color-surface-muted)] p-2">
                <summary className="cursor-pointer font-bold">מצב המיפוי השמור · תבנית {config.fieldTemplateVersion || 1}</summary>
                <ul className="mt-2 space-y-1">{(config.mappingIssues || []).map(issue => <li key={issue.sourceKey}><span dir="ltr">{issue.sourceKey}</span>: {issue.problem}</li>)}</ul>
                <p className="mt-2 text-[var(--color-text-muted)]">פרטי הלקוח, התיאור והדחיפות ממשיכים להשתמש בשדות החובה של תמר. השמירה אינה יוצרת שדות או מקטעים, ושדות IT‑Zi קיימים נשמרים.</p>
            </details>
            {config.changedAt && <p className="mt-2 text-[var(--color-text-muted)]">עודכן: {new Date(config.changedAt).toLocaleString('he-IL')}{config.changedBy ? ` · מבצע: ${typeof config.changedBy === 'object' ? config.changedBy.displayName || config.changedBy.id : config.changedBy}` : ''} · גרסה {config.version}</p>}
        </>}
        <section aria-label="ממתינות להגדרת יעד" className="mt-4 border-t border-[var(--color-border)] pt-3">
            <h4 className="font-black">ממתינות להגדרת יעד ({queue.pagination?.totalItems ?? config?.unresolvedCount ?? '…'})</h4>
            {queue.status === 'loading' ? <p role="status" className="mt-2">טוען בקשות…</p> : queue.status === 'error' ? <div role="alert" className="mt-2">{queue.error}<button type="button" onClick={reload} className="mr-2 underline">נסה שוב</button></div> : <>
                {!queue.items.length && <p className="mt-2 text-[var(--color-text-muted)]">אין בקשות הממתינות להגדרת יעד.</p>}
                <ul className="mt-2 space-y-2">{queue.items.map(entry => {
                    const item = entry.intake || entry;
                    return <li key={item.id || item.intakeRequestId}><button type="button" onClick={() => setSelectedIntakeId(item.id || item.intakeRequestId)} className="w-full rounded-lg border border-[var(--color-border)] p-2 text-right hover:bg-[var(--color-primary-soft)]"><span className="block break-words font-bold">{item.rawPayload?.subject || item.subject || 'בקשת IT‑Zi'}</span><span className="block break-all text-[var(--color-text-muted)]">{item.externalRequestId}</span><span>{new Date(item.receivedAt).toLocaleString('he-IL')}</span></button></li>;
                })}</ul>
                {(queue.pagination?.totalPages || 0) > 1 && <nav aria-label="עימוד בקשות ללא יעד" className="mt-2 flex items-center justify-between gap-2"><button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)} className={buttonClass}>הקודם</button><span>{page} / {queue.pagination.totalPages}</span><button type="button" disabled={page >= queue.pagination.totalPages} onClick={() => setPage(value => value + 1)} className={buttonClass}>הבא</button></nav>}
            </>}
        </section>
        {selectedIntakeId && <IntakeReviewDialog intakeId={selectedIntakeId} onClose={() => setSelectedIntakeId(null)} onChanged={reload} />}
    </section>;
}
