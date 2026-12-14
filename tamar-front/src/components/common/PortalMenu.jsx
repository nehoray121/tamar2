import React, { useLayoutEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';

const initialStyle = { position: 'fixed', top: 0, left: 0, zIndex: 9999 };

const PortalMenu = ({ anchorRef, open, onClose, offset = 8, children }) => {
    const menuRef = useRef(null);
    const [style, setStyle] = useState(initialStyle);

    useLayoutEffect(() => {
        if (!open || !anchorRef.current) return undefined;

        const closeAndRestoreFocus = () => {
            onClose();
            window.setTimeout(() => anchorRef.current?.focus(), 0);
        };

        const updatePosition = () => {
            if (!anchorRef.current || !menuRef.current) return;
            const anchorRect = anchorRef.current.getBoundingClientRect();
            const menuRect = menuRef.current.getBoundingClientRect();

            let top = anchorRect.bottom + offset;
            let left = anchorRect.right - menuRect.width;

            if (top + menuRect.height > window.innerHeight - 16 && anchorRect.top - menuRect.height - offset > 16) {
                top = anchorRect.top - menuRect.height - offset;
            }

            // If neither side fits, keep the menu inside the viewport gutter.
            left = Math.max(16, Math.min(left, window.innerWidth - menuRect.width - 16));
            top = Math.max(16, Math.min(top, window.innerHeight - menuRect.height - 16));

            setStyle({
                ...initialStyle,
                top: `${top}px`,
                left: `${left}px`
            });
        };

        updatePosition();

        const handleEscape = (event) => {
            if (event.key === 'Escape') {
                closeAndRestoreFocus();
            }
        };

        const handleClickOutside = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target) && anchorRef.current && !anchorRef.current.contains(event.target)) {
                closeAndRestoreFocus();
            }
        };

        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);
        if (onClose) {
            document.addEventListener('keydown', handleEscape);
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
            document.removeEventListener('keydown', handleEscape);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [open, anchorRef, onClose, offset]);

    if (!open) return null;

    return createPortal(
        <div ref={menuRef} style={style} onClick={(event) => event.stopPropagation()}>
            {children}
        </div>,
        document.body
    );
};

export default PortalMenu;
