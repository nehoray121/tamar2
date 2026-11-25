import { isUserIdentifier } from '../../../utils/userIdentifier.js';
import { getSharePointCurrentUser } from './sharePointCurrentUser.js';

const failure = code => Object.assign(new Error(code), { code });
const optionalText = value => typeof value === 'string' && value.trim() ? value.trim() : null;

export function normalizeSharePointProfile(profile) {
    if (profile == null) throw failure('SP_PROFILE_UNAVAILABLE');
    if (typeof profile !== 'object' || Array.isArray(profile)) throw failure('SP_USER_INVALID');
    const personalNumber = Object.hasOwn(profile, 'personalNumber') ? profile.personalNumber : undefined;
    if (personalNumber == null || personalNumber === '') throw failure('SP_PERSONAL_NUMBER_MISSING');
    if (!isUserIdentifier(personalNumber)) throw failure('SP_PERSONAL_NUMBER_INVALID');
    return Object.freeze({ personalNumber, displayName: optionalText(profile.displayName), email: optionalText(profile.email) });
}

export function createSharePointCurrentUserAdapter({ getCurrentUser = getSharePointCurrentUser, timeoutMs = 35000 } = {}) {
    let generation = 0;
    let cancelPending = null;
    let state = Object.freeze({ status: 'idle', profile: null, errorCode: null });

    const clear = () => {
        generation += 1;
        cancelPending?.();
        cancelPending = null;
        state = Object.freeze({ status: 'idle', profile: null, errorCode: null });
    };

    const load = async () => {
        const sequence = ++generation;
        cancelPending?.();
        state = Object.freeze({ status: 'loading', profile: null, errorCode: null });
        let timer;
        try {
            if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw failure('SP_CONFIG_INVALID');
            const deadline = new Promise((_, reject) => {
                cancelPending = () => reject(failure('SP_REQUEST_SUPERSEDED'));
                timer = setTimeout(() => reject(failure('SP_REQUEST_TIMEOUT')), timeoutMs);
            });
            const task = Promise.resolve().then(() => {
                if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
                return getCurrentUser();
            }).catch(() => { throw failure('SP_UNAVAILABLE'); });
            const result = await Promise.race([deadline, task]);
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            const profile = normalizeSharePointProfile(result);
            state = Object.freeze({ status: 'ready', profile, errorCode: null });
            return profile;
        } catch (error) {
            if (sequence !== generation) throw failure('SP_REQUEST_SUPERSEDED');
            state = Object.freeze({ status: 'unavailable', profile: null, errorCode: error.code });
            throw error;
        } finally {
            clearTimeout(timer);
            if (sequence === generation) cancelPending = null;
        }
    };

    return Object.freeze({ load, clear, getState: () => state });
}
