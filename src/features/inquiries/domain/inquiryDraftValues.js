// Restore only controls that exist in the current form. Stale demo or removed
// definition values must not re-enter form state, resets or future autosaves.
export const restoreInquiryDraftValues = (defaults, saved = {}) => Object.fromEntries(
    Object.entries(defaults).map(([id, value]) => [
        id,
        saved && Object.hasOwn(saved, id) ? saved[id] : value
    ])
);
