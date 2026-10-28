// Synthetic, in-memory only. Never imports a server or database module.
export function makeExportFixture({ size = 72, categoryCount = 6, overlap = true } = {}) {
    const labels = Array.from({ length: categoryCount }, (_, i) => i === 0 ? 'שירות ותמיכה במערכות Information Systems – פניות מורכבות' : `קטגוריה סינתטית ${String(i + 1).padStart(2, '0')}`);
    const priorities = [
        { key: 'CRITICAL', label: 'קריטית', rawLabel: 'גבוהה-1', color: '#EF4444' },
        { key: 'HIGH', label: 'גבוהה', rawLabel: 'גבוהה-1', color: '#F97316' },
        { key: 'MEDIUM', label: 'בינונית', rawLabel: 'בינונית-2', color: '#3B82F6' },
        { key: 'LOW', label: 'נמוכה', rawLabel: 'נמוכה-3', color: '#10B981' }
    ];
    const rows = Array.from({ length: size }, (_, i) => {
        const date = new Date(Date.UTC(2025, i % 18, 10 + i % 12, 21, 35, 20));
        const priority = priorities[i % priorities.length];
        return {
            id: `00${String(i + 1).padStart(6, '0')}`, ticketId: `synthetic-${i}`, date: date.toISOString().slice(0, 10), createdAt: date.toISOString(),
            closedAt: i % 3 === 0 ? new Date(date.getTime() + 3600000 * 28).toISOString() : null,
            status: i % 3 === 0 ? 'closed' : 'open', requester: i === 0 ? '=HYPERLINK("https://invalid.example","literal")' : `פונה סינתטי ${i + 1}`, phone: i % 7 === 0 ? '' : '0500123456',
            assignee: i % 5 === 0 ? 'לא משויך' : 'ישראל Test', priority: priority.rawLabel, priorityKey: priority.key, priorityLevel: i % 4, chartColor: priority.color,
            location: i % 6 === 0 ? undefined : 'תל אביב', subject: ['=1+1', '+SUM(A1)', '-123', '@literal', 'נושא עברי ארוך עם English ומידע מלא ללא קיצור '.repeat(4)][i % 5],
            description: i === 0 ? 'תיאור מלא בעברית וב־English, עם כל שלבי הטיפול וללא קיצור.\n'.repeat(34) : `תיאור מלא לפנייה ${i + 1} — Hebrew / English`,
            priorityLabel: priority.label, currentRoomId:'aaaaaaaaaaaaaaaaaaaaaaaa',
            sla: { dueAt:'2026-10-15T05:00:00Z',status:i%4===0?'breached':'within',breachedAt:i%4===0?'2026-10-13T05:00:00Z':null },
            // Deliberately outside the allowlist; must never enter the export.
            personalNumber: 'PRIVATE-SECRET', hiddenField: 'DO-NOT-EXPORT',
            tags: categoryCount ? [...new Set([labels[i % categoryCount], ...(overlap && i % 3 === 0 ? [labels[(i + 1) % categoryCount]] : [])])] : []
        };
    });
    const fields = [
        {id:'priority',name:'דחיפות',type:'select',options:priorities.map(p=>p.label)},
        {id:'customerId',name:'מספר לקוח',type:'text'}, {id:'customerName',name:'שם הלקוח',type:'text'},
        {id:'phone',name:'טלפון ליצירת קשר',type:'phone'}, {id:'customerEmail',name:'דוא״ל הלקוח',type:'text'},
        {id:'category',name:'סוג שירות',type:'select',options:['תקשורת','יישומים','קטגוריה ללא פניות']},
        {id:'subCategory',name:'סוג בדיקה',type:'select',parentId:'category',options:['בדיקה','מעקב'],dependencyMap:{'תקשורת':['בדיקה','מעקב'],'יישומים':['בדיקה','מעקב']}},
        {id:'tags',name:'תחום שירות',type:'multiselect',options:[...labels,'קטגוריה ללא פניות']},
        {id:'notes',name:'הערות מקצועיות',type:'longtext'}, {id:'plannedDate',name:'מועד מתוכנן',type:'date'},
        {id:'amount',name:'כמות רכיבים',type:'number'}
    ];
    rows.forEach((row,i)=>{row.exportValues={customerId:`000${i+1}`,customerName:row.requester,phone:row.phone,customerEmail:i%3?`synthetic${i}@example.invalid`:'',category:i%2?'יישומים':'תקשורת',subCategory:i%3?'מעקב':'בדיקה',tags:row.tags,notes:'טקסט מותאם\n=ערך מילולי',plannedDate:'2026-10-20',amount:i%5,hiddenField:'DO-NOT-EXPORT'};});
    const exportSchema={version:1,rooms:[{id:'aaaaaaaaaaaaaaaaaaaaaaaa',environment:'סביבה סינתטית',subEnvironment:'תת־סביבה סינתטית',room:'חדר סינתטי',fields}]};
    const aggregate = (selected, filters = {}) => {
        const periodKey = item => filters.grouping === 'daily' ? item.date : filters.grouping === 'weekly' ? `${item.date.slice(0, 4)}-W${Math.ceil(Number(item.date.slice(8)) / 7) + Number(item.date.slice(5, 7)) * 4}` : item.date.slice(0, 7);
        const group = selector => {
            const result = new Map();
            selected.forEach(item => selector(item).forEach(label => {
                const current = result.get(label) || { label, sortKey: label, total: 0, items: [] };
                current.items.push(item); current.total++; result.set(label, current);
            }));
            return [...result.values()];
        };
        return {
            exportSchema, evaluatedAt: '2026-10-14T10:00:00Z', metrics: { total: selected.length, open: selected.filter(i => i.status === 'open').length, closed: selected.filter(i => i.status === 'closed').length },
            trend: group(item => [periodKey(item)]), categoryTrend: group(item => item.tags.length ? item.tags : ['ללא ערך']),
            priorityData: priorities.map(priority => ({ ...priority, value: selected.filter(item => item.priorityKey === priority.key).length })),
            inquiries: selected.slice(0, 250), workload: [], attention: [], attentionTotal: 0
        };
    };
    const payload = aggregate(rows);
    return { rows, labels, aggregate, payload };
}

export function fixtureSnapshotInput(options = {}) {
    const fixture = makeExportFixture(options);
    const type = options.type || 'doughnut';
    const groups = type === 'doughnut' || type === 'pie' ? fixture.payload.categoryTrend : fixture.payload.trend;
    return {
        source: { type, title: type === 'column' ? 'פניות לפי תקופה' : 'התפלגות פניות', groupingLabel: type === 'column' ? 'חודשי' : 'תחום שירות' },
        groups, inquiries: fixture.rows, metrics: fixture.payload.metrics, exportSchema:fixture.payload.exportSchema,periodGroups:fixture.payload.trend,
        filters: { dateFrom: '2025-01-01', dateTo: '2026-10-14', grouping: 'monthly', category: type === 'column' ? 'period' : 'tags', sortOrder: 'desc', slaStatus: 'all' },
        scope: { environment: 'סביבה סינתטית', room: 'חדר בדיקות' }, evaluatedAt: fixture.payload.evaluatedAt, exportedAt: '2026-10-14T10:00:00Z'
    };
}
