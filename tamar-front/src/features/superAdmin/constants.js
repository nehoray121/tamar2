export const SUPER_ADMIN_TABS = [
    { id: 'overview', path: 'overview', label: 'סקירה כללית', icon: 'dashboard' },
    { id: 'customers', label: 'לקוחות והיסטוריה', icon: 'users' },
    { id: 'presence', label: 'נוכחות ופעילות', icon: 'users' },
    { id: 'operations', path: 'operations', label: 'ביצועים ותפעול', icon: 'trendUp' },
    { id: 'incidents', label: 'תקלות ומגמות', icon: 'alertTriangle' },
    { id: 'reports', label: 'דוחות מפקדים', icon: 'fileText' },
    { id: 'organization', path: 'organization', label: 'מבנה ארגוני', icon: 'layers' },
    { id: 'users', path: 'users', label: 'משתמשים והרשאות', icon: 'users' },
    { id: 'control', path: 'control', label: 'בקרת מערכת', icon: 'shield' },
    { id: 'audit', path: 'audit', label: 'יומן שינויים', icon: 'history' }
];

export const DEFAULT_SUPER_ADMIN_TAB = 'overview';
