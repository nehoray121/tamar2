import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useExpandedDashboardPanel() {
    const [expandedSection, setExpandedSection] = useState(null);
    const trigger = useRef(null);
    const toggleExpandedSection = (section) => {
        if (expandedSection !== section) {
            const buttons = [...document.querySelectorAll('.dashboard-page-v4b button[aria-label="הרחב"]')];
            trigger.current = { element: document.activeElement, index: buttons.indexOf(document.activeElement) };
        }
        setExpandedSection(current => current === section ? null : section);
    };
    useEffect(() => {
        if (!expandedSection) return undefined;
        const close = event => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
                event.preventDefault();
                setExpandedSection(null);
            }
        };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [expandedSection]);
    useLayoutEffect(() => {
        if (expandedSection || !trigger.current) return;
        const { element, index } = trigger.current;
        const target = element?.isConnected ? element : document.querySelectorAll('.dashboard-page-v4b button[aria-label="הרחב"]')[index];
        target?.focus();
        trigger.current = null;
    }, [expandedSection]);
    return { expandedSection, setExpandedSection, fullSectionExpansion: expandedSection === 'barChart' || expandedSection === 'donut', toggleExpandedSection };
}
