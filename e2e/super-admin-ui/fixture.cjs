const id = number => number.toString(16).padStart(24, '0');
const system = { id: id(1), name: 'מערכת בדיקה' };
const environment = { id: id(2), systemId: system.id, name: 'סביבת עבודה ארגונית מרכזית לבדיקת הרשאות מנהלי מערכות ומערכות מידע' };
const sub = { id: id(3), systemId: system.id, environmentId: environment.id, name: 'תתסביבהארגוניתארוכהבמיוחדהכוללתמספרמחלקותותהליכיםתפעוליים'.repeat(4) };
const rooms = Array.from({ length: 12 }, (_, index) => ({
    id: id(10 + index), systemId: system.id, environmentId: environment.id, subEnvironmentId: sub.id,
    name: `חדר תמיכה טכנית ותשתיות מחשוב (Service Desk ${index} / Tier-2) ${'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.repeat(3)}`
}));
const membership = (role, scopeType, scope, scopeLabel, index) => ({
    id: id(100 + index), role, scopeType, scopeId: scope.id, systemId: system.id,
    environmentId: environment.id, subEnvironmentId: scopeType === 'ENVIRONMENT' ? undefined : sub.id,
    roomId: scopeType === 'ROOM' ? scope.id : undefined, scopeLabel, isActive: true
});
const memberships = [membership('ENVIRONMENT_ADMIN', 'ENVIRONMENT', environment, environment.name, 0),
    membership('SYSTEM_ADMIN', 'SUB_ENVIRONMENT', sub, `${environment.name} / ${sub.name}`, 1),
    ...rooms.slice(0, 8).map((room, i) => membership(i === 1 ? 'ROOM_MANAGER' : 'ROOM_USER', 'ROOM', room,
        `${system.name} / ${environment.name} / ${sub.name} / קטגוריה ישנה / ${room.name}`, i + 2)),
    { ...membership('SUPER_ADMIN', 'SYSTEM', system, system.name, 10), environmentId: null, subEnvironmentId: null },
    { ...membership('ROOM_USER', 'ROOM', { id: id(98) }, 'חדר שנמחק', 11) }];
const permissions = { canManageMemberships: true, canEditUserProfile: true, canDeleteUsers: true, fieldLocks: { environment: true, subEnvironment: true } };
const user = { id: id(200), displayName: `משתמש בדיקה ${'LongUser0123'.repeat(16)}`, personalNumberMasked: '***0123', isActive: true, version: 1,
    lastLoginAt: '2026-11-24T06:30:00Z', primaryRole: 'ROOM_USER', primaryScope: memberships[2], memberships, permissions };
const organization = { systems: [system], environments: [environment], subEnvironments: [sub], rooms };
const options = { ...organization, permissions, roles: [
    { key: 'ROOM_USER', label: 'משתמש חדר', scopeType: 'ROOM' },
    { key: 'SYSTEM_ADMIN', label: 'מנהל תת־סביבה', scopeType: 'SUB_ENVIRONMENT' },
    { key: 'ENVIRONMENT_ADMIN', label: 'מנהל סביבה', scopeType: 'ENVIRONMENT' }
] };
const trend = ['2026-11-24', '2026-11-30', '2026-12-15', '2026-12-30', '2027-01-01'].map((label, index) => ({ label, opened: index + 2, closed: index + 1 }));
const analytics = {
    scopeLabel: environment.name,
    organization, users: { kpis: [{ title: 'סה״כ משתמשים', value: 1 }] },
    overview: { trendSubtitle: 'פניות שנפתחו מול נסגרו בטווח שנבחר', trend, trendBounds: { minDate: trend[0].label, maxDate: trend.at(-1).label },
        attention: [{ id: 'issue', title: 'חדר ללא מטפלים', explanation: 'נדרשת בדיקה', entity: sub.name }],
        kpis: Array.from({ length: 6 }, (_, i) => ({ id: i, title: `מדד ${i + 1}`, value: 10 + i })) },
    auditEvents: [
        { id: 'event1', timestamp: '2026-11-24T06:30:00Z', date: '24.11.2026, 6:30', action: 'עדכון', actor: user.displayName, scope: environment.name },
        { id: 'event2', timestamp: '2026-11-30T22:05:00Z', date: '30.11.2026, 22:05', action: 'עדכון' },
        { id: 'event3', timestamp: null, action: 'עדכון' }
    ]
};

async function installFixture(page) {
    const state = { dates: [], searches: [], writes: [], removals: [], errors: [], memberships: structuredClone(memberships), emptyTrend: false, readOnly: false };
    page.on('pageerror', error => state.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') state.errors.push(message.text()); });
    await page.route('**/socket.io/**', route => route.fulfill({ status: 200, body: '1:1' }));
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
        const request = route.request();
        const url = new URL(request.url());
        const query = Object.fromEntries(url.searchParams);
        const record = () => ({ ...user, memberships: state.memberships, permissions: { ...permissions, canManageMemberships: !state.readOnly } });
        let data;
        if (url.pathname === '/api/control-center') {
            state.dates.push(query);
            const points = state.emptyTrend ? [] : trend.filter(point => point.label >= query.dateFrom && point.label <= query.dateTo);
            data = { ...analytics, overview: { ...analytics.overview, trend: points, trendBounds: { minDate: points[0]?.label, maxDate: points.at(-1)?.label } } };
        } else if (url.pathname === '/api/users/options') data = state.readOnly
            ? { ...options, roles: options.roles.slice(0, 1), permissions: { ...permissions, canManageMemberships: false } } : options;
        else if (url.pathname === '/api/users') {
            state.searches.push(query.search || '');
            const items = user.displayName.includes(query.search || '') ? [record()] : [];
            data = { items, pagination: { page: 1, totalPages: 1, totalItems: items.length } };
        } else if (url.pathname === `/api/users/${user.id}`) data = record();
        else if (url.pathname === `/api/users/${user.id}/memberships` && request.method() === 'POST') {
            const body = request.postDataJSON();
            state.writes.push(body);
            const room = rooms.find(item => item.id === body.scope.scopeId);
            if (state.readOnly || !room || body.role !== 'ROOM_USER') throw new Error('Unexpected membership payload');
            state.memberships.push(membership(body.role, body.scope.scopeType, room, room.name, state.memberships.length));
            data = record();
        } else if (url.pathname.startsWith(`/api/users/${user.id}/memberships/`) && request.method() === 'DELETE') {
            const membershipId = url.pathname.split('/').at(-1);
            const selected = state.memberships.find(item => item.id === membershipId);
            if (state.readOnly || !selected || selected.role === 'SUPER_ADMIN') throw new Error('Unexpected removal payload');
            state.removals.push(membershipId);
            state.memberships = state.memberships.filter(item => item.id !== membershipId);
            data = record();
        } else throw new Error(`Unexpected API route ${url.pathname}`);
        await route.fulfill({ json: { success: true, data } });
    });
    return state;
}

module.exports = { installFixture, system, environment, sub, rooms, user, memberships };
