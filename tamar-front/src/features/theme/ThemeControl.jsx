import React, { useEffect, useRef, useState } from 'react';
import Icon from '../../components/common/Icon.jsx';
import { useTheme } from './ThemeContext.jsx';

const options = [
    { value: 'light', label: 'בהיר', icon: 'sun' },
    { value: 'dark', label: 'כהה', icon: 'moon' },
    { value: 'system', label: 'לפי המערכת', icon: 'monitor' }
];

const ThemeControl = () => {
    const { preference, resolvedTheme, setPreference, toggleTheme } = useTheme();
    const [open, setOpen] = useState(false);
    const wrapperRef = useRef(null);
    const triggerRef = useRef(null);
    const menuRef = useRef(null);
    const isDark = resolvedTheme === 'dark';

    const closeMenu = () => {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
    };
    const handleMenuKeyDown = (event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
            if (event.key === 'Escape') event.preventDefault();
            event.stopPropagation();
            closeMenu();
            return;
        }
        const items = [...menuRef.current.querySelectorAll('[role="menuitemradio"]')];
        const index = items.indexOf(document.activeElement);
        let next;
        if (event.key === 'ArrowDown') next = (index + 1) % items.length;
        else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        if (next !== undefined) { event.preventDefault(); items[next]?.focus(); }
    };

    useEffect(() => {
        if (!open) return undefined;

        menuRef.current?.querySelector('[aria-checked="true"]')?.focus();

        const handlePointerDown = (event) => {
            if (!wrapperRef.current?.contains(event.target)) setOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
        };
    }, [open]);

    return (
        <div ref={wrapperRef} className="theme-control" dir="rtl">
            <div className="theme-control__buttons">
                <button
                    type="button"
                    onClick={toggleTheme}
                    className="theme-control__toggle"
                    aria-label={isDark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'}
                    title={isDark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'}
                >
                    <Icon name={isDark ? 'sun' : 'moon'} className="h-4 w-4" />
                </button>
                <button
                    ref={triggerRef}
                    type="button"
                    onClick={() => setOpen((value) => !value)}
                    onKeyDown={(event) => {
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                            event.preventDefault(); setOpen(true);
                        } else if (event.key === 'Escape' && open) {
                            event.preventDefault(); event.stopPropagation(); closeMenu();
                        }
                    }}
                    className="theme-control__menu-button"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    aria-label="בחירת ערכת נושא"
                    title="בחירת ערכת נושא"
                >
                    <Icon name="chevronDown" className={`h-3 w-3 transition ${open ? 'rotate-180' : ''}`} />
                </button>
            </div>

            {open && (
                <div ref={menuRef} className="theme-control__menu" role="menu" onKeyDown={handleMenuKeyDown} onBlur={(event) => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)
                        && event.relatedTarget !== triggerRef.current) setOpen(false);
                }}>
                    {options.map((option) => {
                        const selected = preference === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                role="menuitemradio"
                                aria-checked={selected}
                                className={`theme-control__option ${selected ? 'theme-control__option--selected' : ''}`}
                                onClick={() => {
                                    setPreference(option.value);
                                    closeMenu();
                                }}
                            >
                                <Icon name={option.icon} className="h-4 w-4" />
                                <span>{option.label}</span>
                                {selected && <Icon name="check" className="mr-auto h-4 w-4" />}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default ThemeControl;
