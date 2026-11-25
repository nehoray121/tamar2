'use strict';
// Owned, isolated regression fixture. The test identity switch models the host
// SharePoint profile; authorization uses the asserted number and real API/DB.
const { startAcceptanceBrowser, request, ok, id } = require('./acceptance-browser-runtime.cjs');
async function startPersonalNumberLab(report = {}) {
    let numbers = {}, environment;
    const names = { anonymous: 'ללא התחברות', unknown: 'זהות ללא חשבון', needs: 'משתמש ללא הרשאה', pending: 'בקשה ממתינה', ordinary: 'משתמש מורשה', revoked: 'בדיקת הסרת הרשאה', manager: 'מנהל חדר', super: 'מנהל־על', emptyAdmin: 'מנהל ללא סביבה', leadingZero: 'מספר עם אפסים מובילים', disabled: 'חשבון מושבת', liveDisabled: 'השבתת חשבון פעיל לבדיקה' };
    const plugin = { name: 'isolated-auth-test-provider',
        configureServer(vite) {
            vite.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url, 'http://fixture.invalid');
                if (!url.pathname.startsWith('/__auth-test/')) return next();
                res.setHeader('Cache-Control', 'no-store');
                if (url.pathname === '/__auth-test/away') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end('<!doctype html><html dir="rtl"><body><h1>עמוד בדיקה מחוץ לתמר</h1></body></html>'); return; }
                const actor = /(?:^|; )tamar-test-actor=([^;]+)/.exec(req.headers.cookie || '')?.[1] || 'anonymous';
                if (url.pathname === '/__auth-test/profile') {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify({ UserName: numbers[actor], USER_ID: 'different-login-' + actor, PreferredName: names[actor], WorkEmail: actor + '@fixture.invalid' })); return;
                }
                if (url.pathname === '/__auth-test/identity' && req.method === 'POST') {
                    const nextActor = url.searchParams.get('actor');
                    if (!Object.hasOwn(names, nextActor)) { res.statusCode = 400; res.end(); return; }
                    res.setHeader('Set-Cookie', `tamar-test-actor=${nextActor}; Path=/; SameSite=Strict; HttpOnly`); res.end('{}'); return;
                }
                res.statusCode = 404; res.end();
            });
        },
        transformIndexHtml() {
            return [{ tag: 'script', attrs: { type: 'module' }, injectTo: 'head-prepend', children: `
                const spTest = window.__TAMAR_SP_TEST__ = { mode: 'ready', overrides: {}, calls: [], held: [], completed: 0 };
                const jsomContext = {
                    load(profile) { this.profile = profile; spTest.calls.push('load'); },
                    get_url: () => 'https://sharepoint-fixture.invalid/',
                    executeQueryAsync(success, failure) {
                        spTest.calls.push('executeQueryAsync');
                        const requested = this.profile;
                        const mode = spTest.mode;
                        const overrides = { ...spTest.overrides };
                        fetch('/__auth-test/profile').then(response => response.json()).then(properties => {
                            requested.properties = { ...properties, ...overrides };
                            if (mode === 'missing') delete requested.properties.UserName;
                            const complete = () => { spTest.completed++; mode === 'failure' ? failure() : success(); };
                            if (mode === 'hold') spTest.held.push(complete);
                            else if (mode !== 'timeout') complete();
                        }).catch(() => failure());
                    }
                };
                const PeopleManager = function () { this.getMyProperties = () => {
                    spTest.calls.push('getMyProperties');
                    return { properties: null, get_userProfileProperties() { spTest.calls.push('get_userProfileProperties'); return this.properties; } };
                }; };
                window.SP = { ClientContext: { get_current: () => { spTest.calls.push('get_current'); return jsomContext; } }, UserProfiles: { PeopleManager },
                    SOD: { executeFunc(_file, _type, complete) { spTest.calls.push('executeFunc:' + _file); setTimeout(() => { window.SP.UserProfiles = { PeopleManager }; complete(); }, 20); } } };
                window.addEventListener('DOMContentLoaded', () => {
                    const box=document.createElement('aside'); box.id='auth-test-provider'; box.style='position:fixed;bottom:0;left:0;z-index:9999;background:#fff;color:#111;border:1px solid #bbb;padding:6px;font:12px Arial;direction:rtl';
                    box.innerHTML='<label>זהות בדיקה מבודדת <select aria-label="זהות בדיקה מבודדת">'+${JSON.stringify(Object.entries(names).map(([k,v])=>`<option value="${k}">${v}</option>`).join(''))}+'</select></label><button type="button">החלפת זהות בדיקה</button><button type="button">יציאה מתמר לבדיקה</button>';
                    box.querySelector('button').onclick=async()=>{await fetch('/__auth-test/identity?actor='+box.querySelector('select').value,{method:'POST'});const {useSessionStore}=await import('/src/store/session.store.js');const restoring=useSessionStore.getState().restoreOrganizationalSession();window.__TAMAR_TEST_SWITCH_STARTED__=(window.__TAMAR_TEST_SWITCH_STARTED__||0)+1;await restoring;};
                    box.querySelectorAll('button')[1].onclick=async()=>{const {useSessionStore}=await import('/src/store/session.store.js');await useSessionStore.getState().logoutOrganizationalSession();};
                    document.body.append(box);
                });
            ` }];
        }
    };
    environment = await startAcceptanceBrowser({ report, browserPlugins: [plugin], authMode: 'personal_number', fixtureOptions: { legacyActorTokens: false } });
    const { runtime, fixture } = environment;
    for (const [name, actor] of Object.entries(fixture.users)) numbers[name] = actor.personalNumber;
    const create = async (name, membership = null, personalNumber = String(89120000 + Object.keys(numbers).length)) => {
        const subject = 'auth-back-' + name;
        const user = await runtime.services.userRepository.create({ externalIdentity: { provider: runtime.config.auth.providerKey, subject }, personalNumber, displayName: names[name], isActive: true });
        if (membership) await runtime.services.membershipRepository.create({ userId: user._id, assignedBy: user._id, isActive: true, ...membership });
        numbers[name] = personalNumber;
        return user;
    };
    const needs = await create('needs'), pending = await create('pending');
    const revoked = await create('revoked', {role:'ROOM_USER',scopeType:'ROOM',scopeId:fixture.rooms[0]._id,roomId:fixture.rooms[0]._id,subEnvironmentId:fixture.subEnvironment._id,environmentId:fixture.environment._id,systemId:fixture.system._id});
    const roomMembership = {role:'ROOM_USER',scopeType:'ROOM',scopeId:fixture.rooms[0]._id,roomId:fixture.rooms[0]._id,subEnvironmentId:fixture.subEnvironment._id,environmentId:fixture.environment._id,systemId:fixture.system._id};
    const leadingZero = await create('leadingZero', roomMembership, '0012345');
    const disabled = await create('disabled', roomMembership);
    const liveDisabled = await create('liveDisabled', roomMembership);
    await require('../../tamar-server/src/modules/users/models/User.js').updateOne({ _id: disabled._id }, { $set: { isActive: false } });
    numbers.unknown = '89129999';
    const emptySystem = await runtime.services.organization.managementService.createSystem({ key: 'AUTHBACKEMPTY', name: 'מערכת בדיקה ללא סביבות' });
    const emptyAdmin = await create('emptyAdmin', { role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: emptySystem._id, systemId: emptySystem._id });
    const pendingRequest = ok(await request(runtime, '/api/access-requests', { personalNumber: numbers.pending, method: 'POST', body: { requestType: 'INITIAL_ACCESS', requestedRole: 'ROOM_USER', requestedScopeType: 'ROOM', requestedScopeId: id(fixture.rooms[0]), systemId: id(fixture.system), environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment), roomId: id(fixture.rooms[0]), reason: 'AUTH-BACK-QA: בקשת בדיקה מבודדת' } }));
    async function browserPage() {
        // Only JSOM profile/test controls are injected. There is no token provider.
        const context = await environment.browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'he-IL' });
        const page = await context.newPage(); await page.goto(environment.origin + '/'); return { page, context };
    }
    return { ...environment, numbers, names, needs, pending, revoked, leadingZero, disabled, liveDisabled, emptyAdmin, emptySystem, pendingRequest, browserPage };
}
module.exports = { startPersonalNumberLab };
