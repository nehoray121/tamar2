export const INQUIRY_DRAFT_SCHEMA_VERSION = 1;

const canUseStorage = () => typeof window !== 'undefined' && Boolean(window.localStorage);

export const buildInquiryDraftKey = ({ userId, environmentId, subEnvironmentId, roomId }) => (
    `tamar:new-inquiry-draft:${userId || 'anonymous'}:${environmentId || 'none'}:${subEnvironmentId || 'none'}:${roomId || 'none'}`
);

const normalizeDraft = (value) => {
    if (!value || value.schemaVersion !== INQUIRY_DRAFT_SCHEMA_VERSION || !value.payload) return null;
    return value;
};

export const inquiryDraftRepository = {
    async load(key) {
        return this.loadSync(key);
    },

    loadSync(key) {
        try {
            if (!canUseStorage()) return null;
            const parsed = JSON.parse(window.localStorage.getItem(key) || 'null');
            return normalizeDraft(parsed);
        } catch {
            return null;
        }
    },

    async save(key, payload, updatedAt = Date.now()) {
        this.saveSync(key, payload, updatedAt);
    },

    saveSync(key, payload, updatedAt = Date.now()) {
        if (!canUseStorage()) return false;
        let current = null;
        try { current = normalizeDraft(JSON.parse(window.localStorage.getItem(key) || 'null')); } catch { /* Replace malformed drafts. */ }
        if (current?.updatedAt && current.updatedAt > updatedAt) return false;

        window.localStorage.setItem(key, JSON.stringify({
            schemaVersion: INQUIRY_DRAFT_SCHEMA_VERSION,
            updatedAt,
            payload
        }));
        return true;
    },

    async clear(key) {
        return this.clearSync(key);
    },

    clearSync(key) {
        if (!canUseStorage()) return false;
        window.localStorage.removeItem(key);
        return true;
    }
};
