import React, { useEffect, useRef, useState } from 'react';
import { organizationHierarchyApi } from '../services/organizationHierarchyApi.js';
import { USER_EMAIL_DOMAINS } from '../../users/services/userEmailDefaults.js';

export default function EnvironmentEmailSettings({ environmentId, onSaved }) {
    const [state, setState] = useState({ environmentId: null, status: 'loading' });
    const [revision, setRevision] = useState(0);
    const sequence = useRef(0);
    const pendingSave = useRef(null);
    useEffect(() => {
        const current = ++sequence.current, controller = new AbortController();
        setState({ environmentId, status: 'loading' });
        organizationHierarchyApi.getEmailSettings({ environmentId, signal: controller.signal }).then(({ data }) => {
            if (sequence.current === current) setState({ ...data, environmentId, status: 'ready', draft: data.defaultEmailDomain || '' });
        }).catch((error) => {
            if (sequence.current === current && error.name !== 'AbortError') setState({ environmentId, status: 'error', error: error.message });
        });
        return () => { sequence.current += 1; controller.abort(); };
    }, [environmentId, revision]);
    const save = async (event) => {
        event.preventDefault();
        if (state.environmentId !== environmentId || state.status !== 'ready' || !state.canUpdate || !state.draft || pendingSave.current === sequence.current) return;
        const current = sequence.current;
        pendingSave.current = current;
        setState((value) => ({ ...value, status: 'saving', error: '' }));
        try {
            const { data } = await organizationHierarchyApi.updateEmailSettings({ environmentId, defaultEmailDomain: state.draft, version: state.version });
            if (sequence.current !== current) return;
            setState({ ...data, environmentId, status: 'ready', draft: data.defaultEmailDomain, saved: true });
            onSaved?.(data);
        } catch (error) {
            if (sequence.current === current) setState((value) => ({ ...value, status: 'ready', error: error.message }));
        } finally {
            if (pendingSave.current === current) pendingSave.current = null;
        }
    };
    const current = state.environmentId === environmentId;
    return <form onSubmit={save} aria-label="הגדרות דואר לסביבה" className="shrink-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-3 text-xs text-[var(--color-text-primary)]" dir="rtl">
        <p className="mb-2 font-black">דומיין ברירת מחדל למשתמשים חדשים בסביבה</p>
        {!current || state.status === 'loading' ? <p role="status">טוען הגדרות…</p> : <>
            {state.status !== 'error' && <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1 font-bold">דומיין דואר
                    <select aria-label="דומיין דואר לסביבה" value={state.draft || ''} disabled={!state.canUpdate || state.status === 'saving'} onChange={(event) => setState((value) => ({ ...value, draft: event.target.value, saved: false }))} className="inquiry-input-surface mt-1 h-10 w-full rounded-lg px-2">
                        <option value="">טרם הוגדר — בחרו דומיין</option>
                        {USER_EMAIL_DOMAINS.map((domain) => <option key={domain.value} value={domain.value}>{domain.label}</option>)}
                    </select>
                </label>
                {state.canUpdate && <button type="submit" disabled={state.status === 'saving' || !state.draft} className="h-10 rounded-lg bg-[var(--color-primary)] px-3 font-black text-[var(--color-on-primary)] disabled:opacity-50">{state.status === 'saving' ? 'שומר…' : 'שמירת דומיין'}</button>}
            </div>}
            <p className="mt-2 text-[var(--color-text-muted)]">השינוי חל על יצירת משתמשים חדשים בלבד. כתובות קיימות לא ישתנו.</p>
            {state.saved && <p role="status" className="mt-2">דומיין הסביבה נשמר.</p>}
            {state.error && <div role="alert" className="mt-2">{state.error}<button type="button" onClick={() => setRevision((value) => value + 1)} className="mr-2 underline">טען מחדש</button></div>}
        </>}
    </form>;
}
