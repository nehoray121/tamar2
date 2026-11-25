export const guideControls = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [contenteditable="true"]';

export function isTourSpace(event) {
    return (event.key === ' ' || event.code === 'Space')
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing
        && !event.target?.isContentEditable
        && !event.target?.closest?.('input, textarea, select, [role="textbox"], [role="combobox"]');
}
