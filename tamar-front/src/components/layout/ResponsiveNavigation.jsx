import React, { useEffect, useRef, useState } from 'react';
import Sidebar from './Sidebar.jsx';
import './responsiveNavigation.css';

export default function ResponsiveNavigation(props) {
    const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 900px)').matches);
    const dialog = useRef(null);
    useEffect(() => {
        const media = window.matchMedia('(max-width: 900px)');
        const update = () => setNarrow(media.matches);
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);
    if (!narrow) return <Sidebar {...props} />;
    const close = () => dialog.current?.close();
    return <>
        <div className="tamar-mobile-navigation-bar">
            <button type="button" data-learning-anchor="mobile-navigation" onClick={() => dialog.current?.showModal()} aria-haspopup="dialog">פתיחת תפריט ניווט</button>
        </div>
        <dialog ref={dialog} className="tamar-mobile-navigation-dialog" aria-label="תפריט ניווט" dir="rtl" onClick={event => { if (event.target === event.currentTarget) close(); }}>
            <button type="button" className="tamar-mobile-navigation-close" onClick={close} autoFocus>סגירת תפריט</button>
            <Sidebar {...props} onNavigate={view => { close(); props.onNavigate(view); }} onReturnToEnvironment={() => { close(); props.onReturnToEnvironment?.(); }} />
        </dialog>
    </>;
}
