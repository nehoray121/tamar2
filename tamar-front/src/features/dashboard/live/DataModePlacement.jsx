import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useSessionStore } from '../../../store/session.store.js';
import LiveBoardHeader from './LiveBoardHeader.jsx';
import { liveBoardCss } from './liveBoardStyles.js';

// Measure the approved header itself, without mounting the live board, fetching
// its data or starting its rotation. Shadow DOM keeps both sets of CSS isolated.
// Text shares the user's root size; geometry uses the live viewport's budget.
const referenceCss = liveBoardCss.replaceAll(':root', ':host') + '#app{width:100%;height:100%}';

const mobileQuery = () => window.matchMedia('(max-width: 900px)');
const subscribeMobile = listener => {
    const media = mobileQuery();
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
};

export default function DataModePlacement(props) {
    const mobile = useSyncExternalStore(subscribeMobile, () => mobileQuery().matches);
    return mobile ? props.children : <AnchoredModePlacement {...props} />;
}

function AnchoredModePlacement({ children, initialPosition }) {
    const host = useRef(null), control = useRef(null);
    const [root, setRoot] = useState(null);
    const [now] = useState(Date.now);
    const room = useSessionStore(state => state.selectedRoom);
    const environment = useSessionStore(state => state.selectedEnvironment);
    const subEnvironment = useSessionStore(state => state.organizationHierarchy.subEnvironments.find(item => item.id === state.selectedRoom?.subEnvironmentId));

    useLayoutEffect(() => {
        setRoot(host.current.shadowRoot || host.current.attachShadow({ mode: 'open' }));
    }, []);

    useLayoutEffect(() => {
        if (!root) return;
        const page = host.current.closest('.dashboard-page-v4b, .dashboard-gate-v4b');
        const viewport = host.current.closest('.tamar-v22-app-viewport');
        if (!page || !viewport) return;
        const measure = () => {
            const bounds = viewport.getBoundingClientRect();
            // Mobile navigation, like the sidebar, disappears in live mode.
            const main = host.current.closest('.tamar-v22-app-main');
            const top = bounds.top + page.getBoundingClientRect().top - main.getBoundingClientRect().top;
            const height = bounds.bottom - top;
            const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize);
            const reflow = height <= 40 * rootFont || bounds.width <= 60 * rootFont;
            const boardWidth = reflow ? bounds.width : Math.min(bounds.width, height * 16 / 9);
            const boardHeight = reflow ? height : Math.min(height, bounds.width * 9 / 16);
            Object.assign(host.current.style, { left: `${bounds.left + (bounds.width - boardWidth) / 2}px`, top: `${top + (height - boardHeight) / 2}px`, width: `${boardWidth}px`, height: `${boardHeight}px` });
            host.current.style.setProperty('--live-width', `${bounds.width}px`);
            host.current.style.setProperty('--live-height', `${height}px`);
            const reference = root.querySelector('.tamar-dashboard-mode-switch');
            if (!reference) return;
            const rect = initialPosition ? { ...initialPosition, y: top + initialPosition.y } : reference.getBoundingClientRect();
            const button = reference.querySelector('button'), metrics = getComputedStyle(button);
            Object.assign(control.current.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, visibility: 'visible' });
            control.current.style.setProperty('--mode-font-size', metrics.fontSize);
            control.current.style.setProperty('--mode-padding', metrics.paddingLeft);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(viewport); observer.observe(page);
        ['.hd', '.lg', '.cl', '.tamar-dashboard-mode-switch'].forEach(selector => observer.observe(root.querySelector(selector)));
        document.fonts?.addEventListener('loadingdone', measure);
        return () => { observer.disconnect(); document.fonts?.removeEventListener('loadingdone', measure); };
    }, [root, initialPosition, room?.name, environment?.name, subEnvironment?.name]);

    return <>
        <span ref={host} className="tamar-mode-layout-reference" aria-hidden="true" inert="">
            {root && createPortal(<>
                <style>{referenceCss}</style>
                <div id="app" dir="rtl" style={{ fontFamily: "'Segoe UI',Tahoma,Geneva,Verdana,sans-serif", fontSize: 'var(--live-body)', letterSpacing: 'normal' }}>
                    <LiveBoardHeader room={{ name: room?.name, path: ['מערכת תמר', environment?.name, subEnvironment?.name].filter(Boolean).join(' · ') }} now={now} modeControl={children} />
                </div>
            </>, root)}
        </span>
        {createPortal(<span ref={control} className="tamar-data-mode-placement">{children}</span>, host.current?.closest('.tamar-v22-app-viewport') || document.body)}
    </>;
}
