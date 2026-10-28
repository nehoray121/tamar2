import { useState } from 'react';
import { getCreationEmailDraft, resolveCreationEmail, updateCreationEmailDraft } from '../services/userEmailDefaults.js';

export const useUserCreationEmail = ({ scopeKey, personalNumber, defaultDomain }) => {
    const [drafts, setDrafts] = useState({});
    const draft = getCreationEmailDraft(drafts, scopeKey);
    const change = (updates) => setDrafts((current) => updateCreationEmailDraft(current, scopeKey, updates));
    return {
        email: resolveCreationEmail({ personalNumber, defaultDomain, draft }),
        mode: draft.mode,
        setMode: (mode) => change({ mode }),
        setManual: (manual) => change({ mode: 'manual', manual })
    };
};
