export function inquiryShortcutAction(event, { active, pending, overlayOpen, withinWorkflow, editable }) {
    if (!active || pending || overlayOpen || !withinWorkflow || event.defaultPrevented
        || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.metaKey) return null;
    if (event.ctrlKey && event.key === 'Enter') return 'publish';
    if (event.ctrlKey && event.key.toLowerCase() === 's') return 'publishAndClose';
    // A slash typed into any text control remains ordinary text.
    if (!event.ctrlKey && !event.shiftKey && event.key === '/' && !editable) return 'templates';
    return null;
}

export function registerInquiryShortcuts(target, readContext, handlers) {
    const listener = (event) => {
        const action = inquiryShortcutAction(event, readContext(event));
        if (!action) return;
        event.preventDefault();
        handlers[action]();
    };
    target.addEventListener('keydown', listener);
    return () => target.removeEventListener('keydown', listener);
}
