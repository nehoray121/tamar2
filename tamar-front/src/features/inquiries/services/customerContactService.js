import * as integrations from './customerContactIntegrations.js';
import { isUserIdentifier } from '../../../utils/userIdentifier.js';

const keyboard = { א:'T', ב:'C', ג:'D', ד:'S', ה:'V', ו:'U', ז:'Z', ח:'J', ט:'Y', י:'H', ך:'L', כ:'F', ל:'K', ם:'O', מ:'N', ן:'I', נ:'B', ס:'X', ע:'G', פ:'P', צ:'M', ק:'E', ר:'R', ש:'A' };

// Preserve the existing keyboard conversion on the new inquiry form.
export function normalizeContactNumber(value) {
    if (typeof value !== 'string') return '';
    return [...value.trim()].map(character => keyboard[character] || character).join('');
}

export const canLookupContact = isUserIdentifier;
const aborted = signal => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };
const optionalText = value => typeof value === 'string' ? value : undefined;

export function createCustomerContactService(adapter = integrations) {
    return {
        async lookup(personalNumber, { signal, includePhone = true } = {}) {
            if (!canLookupContact(personalNumber)) return { status: 'idle' };
            aborted(signal);
            const [person, phoneLookup] = await Promise.allSettled([
                Promise.resolve().then(() => { aborted(signal); return adapter.findCustomerByPersonalNumber(personalNumber); }),
                includePhone
                    ? Promise.resolve().then(() => { aborted(signal); return adapter.getPhoneByPersonalNumber(personalNumber); })
                    : null
            ]);
            aborted(signal);
            const profile = person.status === 'fulfilled' ? person.value : undefined;
            const rawPhone = phoneLookup.status === 'fulfilled' ? phoneLookup.value : undefined;
            const displayName = optionalText(profile?.displayName);
            const fullName = optionalText(profile?.FullName);
            const phone = typeof rawPhone === 'string' && rawPhone.trim() ? rawPhone : undefined;
            const status = displayName !== undefined || fullName !== undefined || phone !== undefined ? 'found'
                : profile === null && rawPhone === null ? 'not-found' : 'unavailable';
            return { status, personalNumber, displayName, fullName, phone };
        },
        async rememberPhone(personalNumber, phone, { signal } = {}) {
            if (!isUserIdentifier(personalNumber) || typeof phone !== 'string' || !phone.trim()) throw new Error('Invalid contact values');
            aborted(signal);
            const confirmed = await adapter.savePhone(personalNumber, phone);
            aborted(signal);
            return { saved: confirmed === true };
        }
    };
}

export const customerContactService = createCustomerContactService();
