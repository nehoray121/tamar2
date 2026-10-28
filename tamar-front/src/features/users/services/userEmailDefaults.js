export const USER_EMAIL_DOMAINS = Object.freeze([
    { value: 'IAF.idf.il', label: 'חיל האוויר · @IAF.idf.il' },
    { value: 'army.idf.il', label: 'חיל היבשה · @army.idf.il' }
]);

export const resolveCreationEmail = ({ personalNumber, defaultDomain, draft = {} }) => {
    if (draft.mode === 'manual') return draft.manual || '';
    const domain = draft.mode === 'default' || !draft.mode ? defaultDomain : draft.mode;
    if (!USER_EMAIL_DOMAINS.some((item) => item.value === domain) || !personalNumber) return '';
    return `${personalNumber}@${domain}`;
};

export const getCreationEmailDraft = (drafts, scopeKey) => drafts[scopeKey] || { mode: 'default', manual: '' };
export const updateCreationEmailDraft = (drafts, scopeKey, updates) => ({
    ...drafts, [scopeKey]: { ...getCreationEmailDraft(drafts, scopeKey), ...updates }
});
