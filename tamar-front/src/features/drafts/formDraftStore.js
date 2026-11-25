import { inquiryDraftRepository } from '../inquiries/services/inquiryDraftRepository.js';

export const formDraftKey = context => context.actorId && context.form && context.recordId
    ? 'tamar:form-draft:v1:' + encodeURIComponent(JSON.stringify(context)) : null;

// Reuse the inquiry draft envelope/storage, with a separate namespace and exact
// actor/scope/form identity. Tokens prevent an old save from deleting a newer
// draft written in another tab. This store has no transport or business API.
export function createFormDraftStore(repository = inquiryDraftRepository) {
    return {
        load(context) {
            const key = formDraftKey(context); if (!key) return null;
            const value = repository.loadSync(key)?.payload;
            return value?.format === 1 && JSON.stringify(value.context) === JSON.stringify(context)
                && typeof value.token === 'string' && value.data ? value : null;
        },
        save(context, data) {
            const key = formDraftKey(context); if (!key) return null;
            const value = { format: 1, context, data, token: globalThis.crypto.randomUUID() };
            if (!repository.saveSync(key, value)) throw Error('Local draft storage unavailable');
            return value;
        },
        clear(context, token) {
            const current = this.load(context);
            if (!current || current.token !== token) return false;
            if (!repository.clearSync(formDraftKey(context))) throw Error('Local draft removal unavailable');
            return true;
        }
    };
}
export const formDraftStore = createFormDraftStore();
