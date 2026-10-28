const fs = require('node:fs'), path = require('node:path');
const { test, expect, audit, runtime, login, api, shot, inspect, record, enterRoom, navigate } = require('./helpers.cjs');
test('[AUTH-03] logout and switch to foreign room user clears previous authorized UI and data', async ({ page }) => {
    await login(page, '990000001'); await enterRoom(page); const before = (await api(page, '/api/auth/me')).data;
    await navigate(page, 'פניות פתוחות'); await expect(page.getByRole('heading', { name: 'פניות פתוחות - Room A', exact: true })).toBeVisible();
    const out = page.waitForResponse(r => new URL(r.url()).pathname === '/session/logout');
    await page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click(); expect((await out).ok()).toBe(true);
    await expect(page.locator('input[name="local-development-personal-number"]')).toBeVisible();
    await login(page, '990000002'); await enterRoom(page, 'Room B'); await navigate(page, 'פניות פתוחות');
    await expect(page.getByRole('heading', { name: 'פניות פתוחות - Room B', exact: true })).toBeVisible();
    const after = (await api(page, '/api/auth/me')).data; expect(after.user.id).not.toBe(before.user.id);
    const denied = await api(page, `/api/rooms/${runtime.roomId}/boards/OPEN/items`); expect(denied.status).toBe(403);
    await expect(page.getByTestId('board-item-row')).toHaveCount(0); record('AUTH-03', { beforeUser: before.user.id, afterUser: after.user.id, denied, previousRoomRowsAbsent: true }); await shot(page, 'AUTH-03-room-B');
});
test('[AUTH-04] supported persistent local session reload refreshes real tokens and keeps identity and room', async ({ page }) => {
    await login(page, '990000001'); await enterRoom(page); const before = (await api(page, '/api/auth/me')).data;
    const refreshes = []; page.on('response', response => { if(new URL(response.url()).pathname === '/session/refresh')refreshes.push(response.status()); });
    await page.reload(); await expect(page.getByRole('heading', { name: 'דשבורד', exact: true })).toBeVisible();
    const after = (await api(page, '/api/auth/me')).data; expect(after.user.id).toBe(before.user.id); expect(refreshes.length).toBeGreaterThan(0); expect(refreshes.every(s => s === 200)).toBe(true);
    record('AUTH-04', { identityUnchanged: true, sessionRefreshStatuses: refreshes, expiryLimitation: 'Actual token-expiry wait not yet exercised; provider refreshes on every request by contract' });
});
test('[AUTH-05] no-token HTTP and socket access to synthetic protected data is denied', async ({ page, request }) => {
    const rows = [];
    for (const url of ['/api/auth/me', `/api/settings/rooms/${runtime.roomId}`, `/api/rooms/${runtime.roomId}/boards/OPEN/items`, '/api/users', '/api/dashboard']) {
        const response = await request.get(runtime.origin + url); rows.push({ url, status: response.status() }); expect(response.status()).toBe(401);
    }
    const { io } = require('../../scripts/frontend-dependencies.cjs')('socket.io-client'); const error = await new Promise(resolve => {
        const socket = io('http://127.0.0.1:38225', { transports: ['websocket'], reconnection: false, timeout: 4000 });
        socket.on('connect', () => { socket.close(); resolve('UNEXPECTED_CONNECTION'); }); socket.on('connect_error', e => {socket.close();resolve(e.message);});
    }); expect(error).not.toBe('UNEXPECTED_CONNECTION'); record('AUTH-05', { rows, unauthenticatedSocketError: error, evidenceType: 'REAL_UNAUTHENTICATED_HTTP_SOCKET' });
});
test('[USER-05] five role UI and real same/foreign-room authorization matrix', async ({ browser }) => {
    const env = require(path.join(audit.output, 'assertions/USER-01.json')); const rows=[];
    for(const [role,number] of [['ROOM_USER','990000001'],['ROOM_MANAGER','990000003'],['SYSTEM_ADMIN','990000004'],['ENVIRONMENT_ADMIN',env.number],['SUPER_ADMIN','990000005']]) {
        const context=await browser.newContext();const page=await context.newPage();
        try {
            await login(page,number);await enterRoom(page);
            const settings=page.locator('aside nav').getByRole('button',{name:'הגדרות מערכת',exact:true});expect(await settings.count()).toBe(role==='ROOM_USER'?0:1);
            expect(await page.locator('aside nav').getByRole('button',{name:'מרכז שליטה',exact:true}).count()).toBe(role==='SUPER_ADMIN'?1:0);
            const options=await api(page,'/api/users/options'); const rooms=options.ok?options.data.rooms:[];
            const roomB=rooms.find(r=>r.name==='Room B');
            const same=await api(page,`/api/rooms/${runtime.roomId}/boards/OPEN/items`);expect(same.ok).toBe(true);
            const foreignId=roomB?.id || '6ab808917877f1e54dc99f37';
            const foreign=await api(page,`/api/rooms/${foreignId}/boards/OPEN/items`);
            if(['ROOM_USER','ROOM_MANAGER'].includes(role))expect(foreign.status).toBe(403);else expect(foreign.ok).toBe(true);
            rows.push({role,sameRoom: same.ok,otherRoomStatus:foreign.ok?200:foreign.status,managementOptionsStatus:options.ok?200:options.status});
        } finally {await context.close();}
    }record('USER-05',rows);
});
test('[JOURNEY-03] production-built frontend uses supported host adapter with an actually issued local identity', async ({ page, browser }) => {
    const issued=page.waitForResponse(r=>new URL(r.url()).pathname==='/session/login' && r.ok()); await login(page,'990000001'); const identity=await (await issued).json();
    // Real signed provider token is transferred only in memory into the application's documented host adapter.
    // No fabricated claims, roles, store state, or navigation injection. No token is recorded.
    const context=await browser.newContext({viewport:{width:1600,height:900}});
    await context.addInitScript(token=>{globalThis.__TAMAR_AUTH__={getAccessToken:async()=>token};},identity.accessToken);
    const built=await context.newPage(); const errors=[];built.on('pageerror',e=>errors.push(e.message));
    try{
        const response=built.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/me' && r.ok());await built.goto('http://127.0.0.1:38227');await response;
        await expect(built.getByRole('heading',{name:'דשבורד',exact:true})).toBeVisible();await expect(built.locator('.dashboard-gate-v4b')).toHaveCount(0);
        await navigate(built,'פניות פתוחות');await expect(built.getByRole('heading',{name:'פניות פתוחות - Room A',exact:true})).toBeVisible();
        await expect(built.getByTestId('board-item-row').first()).toBeVisible();await built.reload();await expect(built.getByRole('heading',{name:'דשבורד',exact:true})).toBeVisible();
        // Room selection persists; currentView intentionally initializes to dashboard on a fresh app load.
        await navigate(built,'פניות פתוחות');await expect(built.getByRole('heading',{name:'פניות פתוחות - Room A',exact:true})).toBeVisible();
        expect(errors).toEqual([]);await shot(built,'JOURNEY-03-built-board');record('JOURNEY-03',{builtOrigin:'http://127.0.0.1:38227',realProviderLogin:true,supportedHostAdapter:true,role:'ROOM_USER',realAuthMeBoardAndReload:true,errors});
    }finally{await context.close();}
});
