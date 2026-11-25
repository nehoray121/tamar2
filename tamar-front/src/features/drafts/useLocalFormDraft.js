import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../../store/session.store.js';
import useAppDialog from '../../components/common/useAppDialog.js';
import { formDraftKey, formDraftStore } from './formDraftStore.js';

export default function useLocalFormDraft({ form, recordId = 'form', scope, label, ready = true, validate = () => true, onRestore, alreadySaved = () => false }) {
    const actorId = useSessionStore(state => state.currentUser?.id || '');
    const room = useSessionStore(state => state.selectedRoom);
    const environment = useSessionStore(state => state.selectedEnvironment);
    const sub = useSessionStore(state => state.selectedSubEnvironment);
    const system = useSessionStore(state => state.selectedSystem);
    const identity = entity => String(entity?.backendId || entity?.id || '');
    // Central user management has its own URL-backed scope; an unrelated room
    // left in session memory must not become part of that form's identity.
    const context = { actorId: String(actorId), roomId: scope ? String(scope.roomId || '') : identity(room),
        environmentId: scope ? String(scope.environmentId || '') : identity(environment),
        subEnvironmentId: scope ? String(scope.subEnvironmentId || '') : identity(sub),
        systemId: scope ? String(scope.systemId || '') : identity(system), form, recordId: String(recordId) };
    const key = formDraftKey(context);
    const ask = useAppDialog('restore:' + key);
    const [notice, setNotice] = useState({ key, pending: false, error: '' });
    const currentKey = useRef(key); currentKey.current = key;
    const record = useRef(null), pending = useRef(false), offering = useRef(false);
    const callbacks = useRef(null); callbacks.current = { validate, onRestore, alreadySaved };
    const showError = () => setNotice({ key, pending: pending.current, error: 'לא ניתן לשמור או לנקות את הטיוטה בדפדפן הזה. אין לסגור את המסך לפני שמירה מוצלחת בשרת.' });
    const clear = (token = record.current?.token) => {
        if (!key) return;
        try {
            formDraftStore.clear(context, token);
            if (currentKey.current === key && record.current?.token === token) {
                record.current = null; pending.current = false; setNotice({ key, pending: false, error: '' });
            }
        } catch { if (currentKey.current === key) showError(); }
    };
    const offer = async () => {
        if (!pending.current || offering.current || currentKey.current !== key) return;
        offering.current = true; const candidate = record.current;
        try {
            const choice = await ask({ title: 'נמצאה טיוטה שלא נשמרה', message: `נמצאה טיוטה של ${label} למשתמש ולהקשר הנוכחיים. השחזור יטען אותה לעריכה בלבד, ללא שליחה לשרת.`, confirmLabel: 'שחזור טיוטה', cancelLabel: 'השלכת טיוטה', cancelValue: 'discard' });
            if (currentKey.current !== key || record.current !== candidate) return;
            if (choice === true) {
                pending.current = false; setNotice({ key, pending: false, error: '' });
                callbacks.current.onRestore(candidate.data);
            } else if (choice === 'discard') clear(candidate.token);
        } finally { offering.current = false; }
    };
    useEffect(() => {
        if (!ready || !key) return undefined;
        record.current = formDraftStore.load(context); pending.current = false; offering.current = false;
        const saved = record.current;
        if (saved && callbacks.current.validate(saved.data)) {
            if (callbacks.current.alreadySaved(saved.data)) clear(saved.token);
            else { pending.current = true; setNotice({ key, pending: true, error: '' }); void offer(); }
        } else setNotice({ key, pending: false, error: '' });
        return () => { pending.current = false; };
    }, [key, ready]);
    const write = data => {
        if (currentKey.current !== key || pending.current || !ready) return false;
        if (!key) return true; // No anonymous/shared fallback storage.
        try { record.current = formDraftStore.save(context, data); setNotice({ key, pending: false, error: '' }); }
        catch { showError(); }
        return true; // Storage failure never blocks normal in-memory editing.
    };
    return { key, write, clear, token: () => record.current?.token, blocked: notice.key === key && notice.pending,
        error: notice.key === key ? notice.error : '', offer };
}
