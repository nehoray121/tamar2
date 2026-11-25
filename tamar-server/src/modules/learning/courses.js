const courses = [
    ['intro', 'סיור היכרות', 'מבנה האתר, ניווט ובחירת חדר.', ['welcome', 'navigation', 'directory', 'directory-path']],
    ['creation', 'פתיחת פנייה', 'מילוי הטופס, שדות חובה ופרסום.', ['new', 'fields', 'name', 'phone', 'priority', 'template', 'description', 'room', 'room-field', 'dependent', 'validation', 'publish', 'publish-close']],
    ['finding', 'חיפוש וצפייה בפניות', 'חיפוש, סינון, מיון ופתיחת פרטים.', ['open', 'search', 'filter', 'sort', 'details', 'ticket-info', 'history']],
    ['treatment', 'טיפול בפנייה', 'עריכה, הודעות, שיוך, סגירה והחזרה לפתוחות.', ['edit', 'chat', 'assign', 'tasks', 'close', 'reopen']],
    ['transfers', 'שליחה וקבלה בין חדרים', 'פנייה חדשה, העברת פנייה פתוחה ומעקב אחרי קליטה.', ['send-new', 'move-open', 'received', 'receive-transfer', 'reject-transfer', 'sent']],
    ['intake', 'קבלת בקשות IT‑Zi', 'איתור בקשות, בדיקה, אישור או דחייה.', ['intake', 'intake-review']],
    ['dashboard', 'דשבורד ותצוגת טלוויזיה', 'מדדים, סינון, ייצוא ותצוגה רצה.', ['dashboard', 'dashboard-filter', 'dashboard-export', 'live', 'live-focus', 'live-attention']],
    ['settings', 'הגדרות החדר', 'שדות, חובת מילוי, תצוגה וברירות מחדל.', ['settings', 'required-fields', 'display-settings', 'general-settings']],
    ['sla', 'הגדרות SLA', 'קביעת יעד לסגירה והפעלת מדיניות.', ['sla-field', 'sla-apply']],
    ['organization', 'מבנה ארגוני והרשאות', 'חדרים, תתי־סביבות ותפקידי משתמשים.', ['rooms', 'environment', 'users']],
    ['control', 'מרכז השליטה', 'היקף נתונים, תפעול, בקרה ויומן שינויים.', ['administration', 'admin-operations', 'admin-control', 'admin-audit']],
    ['full', 'הדרכה מלאה', 'מעבר רציף על המסכים והפעולות הזמינים בחדר.']
];

function validCourse(course) {
    return courses.some(([id]) => id === course);
}

function courseSteps(all, course) {
    if (course === 'full') return all;
    const definition = courses.find(([id]) => id === course);
    if (!definition) return [];
    const steps = definition[3].map(id => all.find(step => step.id === id)).filter(Boolean);
    const finish = all.at(-1);
    return steps.length ? [...steps, { ...finish, title: 'סיימתם את ' + (course === 'intro' ? 'סיור ההיכרות' : 'ההדרכה'),
        text: 'אפשר לחזור לעבודה או לפתוח הדרכה נוספת דרך „הדרכה” בתפריט.' }] : [];
}

function courseCatalog(all) {
    return courses.flatMap(([id, title, description]) => {
        const stepCount = courseSteps(all, id).length;
        return stepCount ? [{ id, title, description, stepCount }] : [];
    });
}

module.exports = { validCourse, courseSteps, courseCatalog };
