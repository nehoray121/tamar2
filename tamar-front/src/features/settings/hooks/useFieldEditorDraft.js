import { useEffect, useRef, useState } from 'react';
import { createDraftSession, editOption, hasFieldDraftChanges, prepareFieldDraftSave } from '../services/fieldEditorDraft.js';
import { registerSettingsNavigationGuard } from '../services/settingsNavigationGuard.js';
import useLocalFormDraft from '../../drafts/useLocalFormDraft.js';

export function useFieldEditorDraft({ settings, roomId, commit, beforeRequest, ready = true }) {
    const [session, setSession] = useState(null);
    const [pending, setPending] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [inputPending, setInputPending] = useState(false);
    const [validationError, setValidationError] = useState('');
    const lock = useRef(false);
    const sessionRef = useRef(null);
    const pendingRef = useRef(null);
    const finishing = useRef(false);
    const current = useRef(null);
    const latestSettings = useRef(settings);
    latestSettings.current = settings;
    const dirty = inputPending || Boolean(validationError) || hasFieldDraftChanges(session);
    const field = session?.value.fields.find((item) => item.id === session.id) || null;
    // Publish synchronously as well as rendering. Deferred destinations and
    // repeated clicks must see the session acknowledged by the last action.
    const replaceSession = next => { sessionRef.current = next; setSession(next); };
    const recovery = useLocalFormDraft({ form: 'settings-field-editor', label: 'עורך השדות', ready,
        validate: data => Boolean(data?.id && ['create', 'edit'].includes(data.mode) && Array.isArray(data.base?.fields) && Array.isArray(data.value?.fields) && Array.isArray(data.initialFields)),
        onRestore: data => {
            replaceSession(data);
            setInputPending(Boolean(data.ui?.options?.added?.trim() || data.ui?.options?.editing?.invalid));
            setValidationError(data.ui?.dependent && !data.value.fields.find(item => item.id === data.id)?.parentId ? 'יש לבחור שדה משפיע או לבחור באפשרויות קבועות.' : '');
            setError(''); setSaved(false);
        }
    });
    const editSession = next => { if (recovery.write(next)) replaceSession(next); };
    const activeContext = useRef(recovery.key); activeContext.current = recovery.key;
    const setUi = patch => {
        const state = sessionRef.current;
        if (state && !lock.current) editSession({ ...state, ui: { ...state.ui, ...patch } });
    };
    const open = (nextField, isNew = false) => {
        if (recovery.blocked) { void recovery.offer(); return; }
        replaceSession(createDraftSession(latestSettings.current, nextField, isNew));
        setError(''); setSaved(false); setInputPending(false); setValidationError('');
    };
    const change = (nextField) => {
        if (lock.current) return;
        const state = sessionRef.current;
        editSession({ ...state, value: { ...state.value, fields: state.value.fields.map((item) => item.id === nextField.id ? nextField : item) } });
        setError(''); setSaved(false);
    };
    const option = (operation) => {
        if (lock.current) throw new Error('יש להמתין לסיום השמירה.');
        // Validate before entering the state updater so errors remain actionable.
        const state = sessionRef.current;
        const fields = editOption(state.value.fields, state.id, operation);
        editSession({ ...state, value: { ...state.value, fields } });
        setError(''); setSaved(false);
    };
    const save = async () => {
        if (lock.current || recovery.blocked) return false;
        let state = sessionRef.current;
        if (!state) return true;
        if (state.mode !== 'create' && !inputPending && !validationError && !hasFieldDraftChanges(state)) { recovery.clear(); return true; }
        if (inputPending || validationError) { setError(validationError || 'יש לסיים את עריכת האפשרות או להוסיף/לנקות את האפשרות החדשה לפני שמירה.'); return false; }
        lock.current = true; setSaving(true); setError('');
        const savingContext = recovery.key;
        try {
            if (state.mode === 'create' && !state.creationId) {
                state = { ...state, creationId: `field-${state.templateType}-${globalThis.crypto.randomUUID()}` };
                editSession(state);
            }
            const draftToken = recovery.token();
            const prepared = prepareFieldDraftSave(state, state.creationId);
            const result = await commit(prepared.base, prepared.value, prepared.id);
            const persisted = result.fields.find(item => item.id === prepared.id);
            if (!persisted) throw new Error('השדה לא נמצא בתשובת השמירה. הטיוטה נשמרה.');
            recovery.clear(draftToken);
            if (activeContext.current !== savingContext) return true;
            latestSettings.current = result;
            // Only an acknowledged creation clears the entire draft. Unmounting
            // the keyed editor also clears its option/dependency/preview state.
            if (state.mode === 'create') {
                replaceSession(null);
                setInputPending(false); setValidationError(''); setSaved(false);
            } else {
                replaceSession(createDraftSession(result, persisted));
                setSaved(true);
            }
            return true;
        } catch (failure) {
            if (activeContext.current !== savingContext) return false;
            if (failure.latestSettings) latestSettings.current = failure.latestSettings.settings;
            setError(failure.code === 'SETTINGS_VERSION_CONFLICT'
                ? 'ההגדרות השתנו בזמן השמירה. הטיוטה נשמרה; אפשר לנסות שוב.'
                : failure.message || 'השמירה נכשלה. הטיוטה נשמרה; אפשר לנסות שוב.');
            return false;
        } finally { if (activeContext.current === savingContext) { lock.current = false; setSaving(false); } }
    };
    const requestField = (action) => {
        if (recovery.blocked) { void recovery.offer(); return false; }
        // A second transition must not replace the first pending destination.
        if (pendingRef.current || finishing.current) return;
        if (!inputPending && !validationError && !hasFieldDraftChanges(sessionRef.current) && !lock.current) return action();
        return new Promise((resolve) => {
            pendingRef.current = { action, resolve };
            setPending(pendingRef.current);
        });
    };
    const request = action => beforeRequest ? beforeRequest(() => current.current.requestField(action)) : requestField(action);
    const finish = async (choice) => {
        if (lock.current || finishing.current || !pendingRef.current) return;
        finishing.current = true;
        try {
            if (choice === 'save' && !await save()) return;
            const destination = pendingRef.current;
            pendingRef.current = null; setPending(null);
            if (choice === 'keep') { destination.resolve(false); return; }
            if (choice === 'discard') recovery.clear();
            const fresh = latestSettings.current;
            const persisted = fresh.fields.find(item => item.id === sessionRef.current?.id);
            replaceSession(persisted ? createDraftSession(fresh, persisted) : null);
            setError(''); setSaved(false); setInputPending(false); setValidationError('');
            destination.resolve(destination.action());
        } finally { finishing.current = false; }
    };
    current.current = { request, requestField, dirty, pending };
    useEffect(() => registerSettingsNavigationGuard((action) => current.current.request(action)), []);

    useEffect(() => {
        lock.current = false; setSaving(false);
        replaceSession(null); pendingRef.current?.resolve(false); pendingRef.current = null;
        setPending(null); setError(''); setSaved(false); setInputPending(false); setValidationError('');
    }, [roomId, recovery.key]);
    // Realtime refreshes can update an untouched editor, never a dirty draft.
    useEffect(() => {
        const state = sessionRef.current;
        // A save response may arrive in the same render as a new destination.
        // Refresh only the current persisted session, never a clean create draft.
        if (!state || state.mode === 'create' || dirty || lock.current) return;
        const persisted = settings.fields.find(item => item.id === state.id);
        replaceSession(persisted ? createDraftSession(settings, persisted) : null);
    }, [settings]);
    return { field, fields: session?.value.fields || settings.fields, open, change, option, save, request, finish, recovery, ui: session?.ui, setUi,
        mode: session?.mode || null, templateType: session?.templateType || null,
        selectedExistingFieldId: session?.mode === 'edit' ? session.id : null,
        canSave: Boolean(field && (session.mode === 'create' || dirty)),
        dirty, saving, error: error || validationError, saved, pending, setInputPending, setValidationError,
        clear: () => { recovery.clear(); replaceSession(null); setInputPending(false); setValidationError(''); setError(''); setSaved(false); } };
}
