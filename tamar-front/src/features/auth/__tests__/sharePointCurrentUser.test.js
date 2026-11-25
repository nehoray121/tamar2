import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharePointCurrentUserAdapter, normalizeSharePointProfile } from '../sharepoint/sharePointProfile.js';

test('an unimplemented organizational lookup fails closed', async () => {
    const adapter = createSharePointCurrentUserAdapter({ getCurrentUser: async () => undefined });
    await assert.rejects(adapter.load(), { code: 'SP_PROFILE_UNAVAILABLE' });
    assert.deepEqual(adapter.getState(), { status: 'unavailable', profile: null, errorCode: 'SP_PROFILE_UNAVAILABLE' });
});

test('validation preserves exact identifiers including long values and leading zeros', () => {
    for (const personalNumber of ['0', '001234567890123', ' Ab00123 ', 'A'.repeat(512), 'מזהה/חדש']) {
        assert.deepEqual(normalizeSharePointProfile({ personalNumber, displayName: '  Test User ', email: ' ' }), {
            personalNumber, displayName: 'Test User', email: null
        });
    }
    for (const profile of [{ UserName: '123' }, { personalNumber: '' }, Object.create({ personalNumber: '123' })]) {
        assert.throws(() => normalizeSharePointProfile(profile), { code: 'SP_PERSONAL_NUMBER_MISSING' });
    }
    for (const personalNumber of [123, '   ', {}, ['id']]) {
        assert.throws(() => normalizeSharePointProfile({ personalNumber }), { code: 'SP_PERSONAL_NUMBER_INVALID' });
    }
});

test('delayed lookup remains loading until the result arrives and cannot outlive a newer lookup', async () => {
    const pending = [];
    const adapter = createSharePointCurrentUserAdapter({ getCurrentUser: () => new Promise(resolve => pending.push(resolve)) });
    const old = adapter.load();
    const cancelled = assert.rejects(old, { code: 'SP_REQUEST_SUPERSEDED' });
    await Promise.resolve();
    assert.equal(adapter.getState().status, 'loading');
    const current = adapter.load();
    await Promise.resolve();
    pending[1]({ personalNumber: '001234567890123' });
    const profile = await current;
    pending[0]({ personalNumber: '0001' });
    await cancelled;
    assert.equal(adapter.getState().profile, profile);
    adapter.clear();
    assert.equal(adapter.getState().status, 'idle');
});

test('a timeout or failed integration produces a safe error and allows a fresh attempt', async () => {
    let run = () => new Promise(() => {});
    const adapter = createSharePointCurrentUserAdapter({ timeoutMs: 10, getCurrentUser: () => run() });
    await assert.rejects(adapter.load(), { code: 'SP_REQUEST_TIMEOUT' });
    run = () => { throw new Error('Private error'); };
    await assert.rejects(adapter.load(), { code: 'SP_UNAVAILABLE', message: 'SP_UNAVAILABLE' });
    run = () => ({ personalNumber: '0001' });
    assert.equal((await adapter.load()).personalNumber, '0001');
});
