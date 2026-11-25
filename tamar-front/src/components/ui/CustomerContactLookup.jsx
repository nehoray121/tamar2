import React, { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../../store/session.store.js';
import { canLookupContact, customerContactService } from '../../features/inquiries/services/customerContactService.js';

export default function CustomerContactLookup({ personalNumber, name, phone, onName, onPhone, enabled = true }) {
    const actorId = useSessionStore(state => state.currentUser?.id);
    const current = useRef(null);
    const previous = current.current;
    current.current = { personalNumber, name, phone, onName, onPhone, actorId,
        nameRevision: (previous?.nameRevision ?? 0) + Number(previous?.name !== name),
        phoneRevision: (previous?.phoneRevision ?? 0) + Number(previous?.phone !== phone) };
    const autofilled = useRef({});
    const nameOnly = !onPhone;
    const [result, setResult] = useState(null);
    useEffect(() => {
        setResult(null);
        for (const [field, apply] of [['name', current.current.onName], ['phone', current.current.onPhone]]) {
            const previous = autofilled.current[field];
            if (!previous || (previous.personalNumber === personalNumber && previous.actorId === actorId)) continue;
            delete autofilled.current[field];
            if (current.current[field] === previous.value) apply?.('');
        }
        if (!enabled || !actorId || !canLookupContact(personalNumber)) return;
        const controller = new AbortController();
        let deadline;
        const timer = setTimeout(async () => {
            const captured = current.current;
            const update = contact => setResult({ ...contact, personalNumber, actorId });
            update({ status: 'loading' });
            deadline = setTimeout(() => {
                if (controller.signal.aborted) return;
                controller.abort();
                update({ status: 'unavailable' });
            }, 10000);
            try {
                const contact = await customerContactService.lookup(personalNumber, { signal: controller.signal, includePhone: !nameOnly });
                const live = current.current;
                if (controller.signal.aborted || live.personalNumber !== personalNumber || live.actorId !== actorId) return;
                update(contact);
                // An operator may edit while the external service is responding.
                const foundName = contact.displayName;
                if (foundName?.trim() && !live.name && live.nameRevision === captured.nameRevision && live.onName) {
                    autofilled.current.name = { personalNumber, actorId, value: foundName };
                    live.onName(foundName);
                }
                if (contact.phone !== undefined && !live.phone && live.phoneRevision === captured.phoneRevision && live.onPhone) {
                    autofilled.current.phone = { personalNumber, actorId, value: contact.phone };
                    live.onPhone(contact.phone);
                }
            } catch (error) { if (!controller.signal.aborted) update({ status: 'unavailable' }); }
            finally { clearTimeout(deadline); }
        }, 300);
        return () => { clearTimeout(timer); clearTimeout(deadline); controller.abort(); };
    }, [personalNumber, actorId, enabled, nameOnly]);
    if (!enabled || !result || result.personalNumber !== personalNumber || result.actorId !== actorId) return null;
    const message = result.status === 'found' ? result.fullName ?? result.displayName
        : { loading: 'מחפש פרטים…', unavailable: 'חיפוש פרטים אינו זמין כרגע. אפשר למלא ידנית.', 'not-found': 'לא נמצאו פרטים. אפשר למלא ידנית.' }[result.status];
    if (!message) return null;
    return <span className="mt-1 block text-xs text-[var(--color-text-muted)]" role="status" data-testid="customer-contact-result">
        {message}
    </span>;
}
