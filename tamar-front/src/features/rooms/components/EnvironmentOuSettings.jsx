import React, { useEffect, useRef, useState } from 'react';
import { organizationHierarchyApi } from '../services/organizationHierarchyApi.js';
import { environmentOuError, environmentOuRequestMessage, isValidEnvironmentOu } from '../services/environmentOu.js';

const loadedState = (data, environmentId) => {
    if (data?.environmentId !== environmentId || !Number.isSafeInteger(data.version) || data.version < 0
        || typeof data.canUpdate !== 'boolean' || !(data.ou === null || isValidEnvironmentOu(data.ou))) {
        throw new Error('השרת החזיר נתוני OU לא תקינים. יש לטעון מחדש.');
    }
    return { ...data, status: 'ready', draft: data.ou ?? '' };
};

export default function EnvironmentOuSettings({ environmentId, onSaved }) {
    const [state, setState] = useState({ environmentId: null, status: 'loading' });
    const [revision, setRevision] = useState(0);
    const sequence = useRef(0), pendingSave = useRef(null), saveController = useRef(null);

    useEffect(() => {
        const current = ++sequence.current, controller = new AbortController();
        setState({ environmentId, status: 'loading' });
        organizationHierarchyApi.getEnvironmentOu({ environmentId, signal: controller.signal }).then(({ data }) => {
            if (sequence.current === current) setState(loadedState(data, environmentId));
        }).catch(error => {
            if (sequence.current === current && error.name !== 'AbortError') setState({ environmentId, status: 'error', error: environmentOuRequestMessage(error) });
        });
        return () => { sequence.current += 1; controller.abort(); saveController.current?.abort(); };
    }, [environmentId, revision]);

    const save = async event => {
        event.preventDefault();
        if (state.environmentId !== environmentId || state.status !== 'ready' || !state.canUpdate || pendingSave.current === sequence.current) return;
        // A legacy environment may stay unconfigured. Opening the editor or
        // submitting its unchanged blank value must not assign a replacement OU.
        if (state.draft === (state.ou ?? '')) return;
        const validation = environmentOuError(state.draft);
        if (validation) { setState(value => ({ ...value, error: validation, saved: false })); return; }
        const current = sequence.current, controller = new AbortController();
        pendingSave.current = current; saveController.current = controller;
        setState(value => ({ ...value, status: 'saving', error: '', saved: false }));
        try {
            const { data } = await organizationHierarchyApi.updateEnvironmentOu({ environmentId, ou: state.draft, version: state.version, signal: controller.signal });
            if (sequence.current !== current) return;
            setState({ ...loadedState(data, environmentId), saved: true });
            onSaved?.(data);
        } catch (error) {
            if (sequence.current === current && error.name !== 'AbortError') setState(value => ({ ...value, status: 'ready',
                error: environmentOuRequestMessage(error), ...(error.status === 403 ? { canUpdate: false } : {}) }));
        } finally {
            if (pendingSave.current === current) { pendingSave.current = null; saveController.current = null; }
        }
    };

    const current = state.environmentId === environmentId;
    return <form aria-label="OU של הסביבה" data-testid="environment-ou-settings" onSubmit={save} noValidate dir="rtl"
        className="mb-3 shrink-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-3 text-xs text-[var(--color-text-primary)]">
        {!current || state.status === 'loading' ? <p role="status">טוען OU של הסביבה…</p> : <>
            {state.status !== 'error' && <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1 font-bold">OU של הסביבה
                    <input data-testid="environment-ou-input" aria-label="OU של הסביבה" type="text" inputMode="numeric" dir="ltr"
                        value={state.draft} required={state.ou !== null} disabled={!state.canUpdate || state.status === 'saving'} placeholder="טרם הוגדר"
                        onChange={event => setState(value => ({ ...value, draft: event.target.value, error: '', saved: false }))}
                        className="inquiry-input-surface mt-1 h-10 w-full rounded-lg px-2" />
                </label>
                {state.canUpdate && <button data-testid="environment-ou-save" type="submit" disabled={state.status === 'saving' || state.draft === (state.ou ?? '')}
                    className="h-10 rounded-lg bg-[var(--color-primary)] px-3 font-black text-[var(--color-on-primary)] disabled:opacity-50">{state.status === 'saving' ? 'שומר…' : 'שמירת OU'}</button>}
            </div>}
            {state.status !== 'error' && <p className="mt-2 text-[var(--color-text-muted)]">{state.ou === null ? 'טרם הוגדר OU לסביבה זו. ניתן להוסיף 1–10 ספרות.' : '1–10 ספרות. אפסים מובילים נשמרים כפי שהוזנו.'}</p>}
            {state.saved && <p role="status" className="mt-2">ה־OU נשמר.</p>}
            {state.error && <div role="alert" className="mt-2 text-[var(--color-danger-text)]">{state.error}
                <button type="button" onClick={() => setRevision(value => value + 1)} disabled={state.status === 'saving'} className="mr-2 underline">טעינה מחדש</button>
            </div>}
        </>}
    </form>;
}
