const { expect } = require('@playwright/test');
const personalNumber = '1234567';

async function prepareLocalBrowserSession(target, { theme, number = personalNumber, remember = true } = {}) {
    await target.addInitScript(({ theme, number, remember }) => {
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return;
        if (theme) localStorage.setItem('tamar-theme-preference', theme);
        if (remember && !sessionStorage.getItem('tamar:authentication-context:v1')) {
            const contextKey = JSON.stringify(['LOCAL', location.origin]);
            sessionStorage.setItem('tamar:authentication-context:v1', contextKey);
            localStorage.setItem('tamar:local-personal-number:v2', JSON.stringify({ contextKey, personalNumber: number }));
        }
    }, { theme, number, remember });
}

function roomMemberships(ids, roomIds, manager) {
    return roomIds.map(roomId => ({
        role: manager ? 'ROOM_MANAGER' : 'ROOM_USER',
        scopeType: 'ROOM',
        scopeId: roomId,
        systemId: ids.system,
        environmentId: ids.environment,
        subEnvironmentId: ids.sub,
        roomId
    }));
}

async function dismissLearningOffer(page) {
    await page.addLocatorHandler(page.getByTestId('learning-welcome'), dialog =>
        dialog.getByRole('button', { name: 'לא, תודה', exact: true }).click());
}

async function waitForLocalBrowserSession(page) {
    await expect.poll(() => page.evaluate(async () => {
        const { authStatus, hierarchyStatus } = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return [authStatus, hierarchyStatus];
    }), { timeout: 30000 }).toEqual(['authenticated', 'ready']);
}

async function openLoopbackFixture(page, url, ready) {
    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await page.goto('about:blank', { waitUntil: 'commit' });
        let interrupted;
        const networkChanged = new Promise(resolve => { interrupted = resolve; });
        const onFailure = request => {
            const { hostname } = new URL(request.url());
            if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return;
            if (!['document', 'script', 'stylesheet'].includes(request.resourceType())) return;
            if (request.failure()?.errorText === 'net::ERR_NETWORK_CHANGED') interrupted('retry');
        };
        page.on('requestfailed', onFailure);
        try {
            const opening = page.goto(url, { waitUntil: 'commit' })
                .then(() => ready.waitFor({ state: 'visible', timeout: 30000 }))
                .then(() => 'ready');
            if (await Promise.race([networkChanged, opening]) === 'ready') return;
        } finally {
            page.off('requestfailed', onFailure);
        }
    }
    throw new Error('The loopback fixture startup was interrupted twice by ERR_NETWORK_CHANGED');
}

module.exports = { prepareLocalBrowserSession, roomMemberships, dismissLearningOffer, waitForLocalBrowserSession, openLoopbackFixture };
