import { useEffect, useRef, useState } from 'react';

// Reuses the field editor's transition/dialog protocol for settings autosave.
// Normal edits still autosave; a failed attempt never releases a destination.
export function useSettingsAutosaveGuard({ hasUnsavedSettings, retryAutosave, discardAutosave }) {
    const [pending, setPending] = useState(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const destination = useRef(null);
    const busy = useRef(false);
    const latest = useRef(null);
    latest.current = { hasUnsavedSettings, retryAutosave, discardAutosave };
    const request = action => {
        if (destination.current) return;
        if (!latest.current.hasUnsavedSettings()) return action();
        return new Promise(resolve => {
            destination.current = { action, resolve };
            setPending(destination.current); setError('');
        });
    };
    const finish = async choice => {
        if (busy.current || !destination.current) return;
        if (choice === 'keep') {
            destination.current.resolve(false); destination.current = null;
            setPending(null); setError(''); return;
        }
        busy.current = true; setSaving(true); setError('');
        try {
            const succeeded = choice === 'save'
                ? await latest.current.retryAutosave()
                : await latest.current.discardAutosave();
            if (!succeeded) {
                setError('השמירה נכשלה. הטיוטה נשמרה; אפשר לנסות שוב, להמשיך בעריכה או לבטל את השינויים.');
                return;
            }
            const next = destination.current;
            destination.current = null; setPending(null);
            next?.resolve(next.action());
        } catch (failure) {
            setError(failure.message || 'לא ניתן להשלים את הפעולה. הטיוטה נשמרה.');
        } finally { busy.current = false; setSaving(false); }
    };
    useEffect(() => {
        const beforeUnload = event => {
            if (!latest.current.hasUnsavedSettings() && !busy.current) return;
            event.preventDefault(); event.returnValue = '';
        };
        window.addEventListener('beforeunload', beforeUnload);
        return () => {
            window.removeEventListener('beforeunload', beforeUnload);
            destination.current?.resolve(false);
        };
    }, []);
    return { request, finish, pending, saving, error };
}
