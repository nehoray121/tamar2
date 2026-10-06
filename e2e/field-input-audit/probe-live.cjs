const { chromium } = require('@playwright/test');
const { runtime, login } = require('../field-editor/live-helpers.cjs');
(async () => {
    const browser = await chromium.launch({ channel: 'chrome' });
    try {
        const page = await browser.newPage();
        await login(page);
        await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().hierarchyStatus === 'ready');
        for (let sample = 0; sample < 5; sample++) {
        await page.waitForTimeout(1200);
        console.log(JSON.stringify(await page.evaluate(async () => {
            const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
            return { authStatus: s.authStatus, hierarchyStatus: s.hierarchyStatus, selectedRoom: s.selectedRoom, showEnvModal: s.showEnvModal, hasSelectedRoom: s.hasSelectedRoom, hierarchy: s.organizationHierarchy };
        }), null, 2));
        }
        console.log('manifest room', runtime.roomId);
    } finally { await browser.close(); }
})();
