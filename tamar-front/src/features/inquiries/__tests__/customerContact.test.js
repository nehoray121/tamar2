import test from 'node:test';
import assert from 'node:assert/strict';
import { canLookupContact, normalizeContactNumber, createCustomerContactService } from '../services/customerContactService.js';

test('keyboard conversion preserves leading zeros and lookup accepts exact short and long identifiers', async () => {
    assert.equal(normalizeContactNumber('  ד0012345  '), 'S0012345');
    assert.equal(normalizeContactNumber('00דש1234'), '00SA1234');
    const seen = [];
    const service = createCustomerContactService({ findCustomerByPersonalNumber: async number => { seen.push(number); return null; } });
    for (const number of ['0', '001234567890123', ' מזהה/חדש ']) {
        assert.equal(canLookupContact(number), true);
        assert.equal((await service.lookup(number, { includePhone: false })).status, 'not-found');
    }
    assert.deepEqual(seen, ['0', '001234567890123', ' מזהה/חדש ']);
    for (const number of ['', ' ', 123]) assert.equal((await service.lookup(number)).status, 'idle');
});

test('inquiry lookup keeps directory name, hint and phone distinct; user creation skips phone lookup', async () => {
    let phoneCalls = 0;
    const service = createCustomerContactService({
        findCustomerByPersonalNumber: async () => ({ displayName: 'Editable name', FullName: '' }),
        getPhoneByPersonalNumber: async () => { phoneCalls++; return '0501234567'; }
    });
    assert.deepEqual(await service.lookup('00000001'), {
        status: 'found', personalNumber: '00000001', displayName: 'Editable name', fullName: '', phone: '0501234567'
    });
    assert.equal((await service.lookup('123', { includePhone: false })).displayName, 'Editable name');
    assert.equal(phoneCalls, 1);
});

test('no match, missing integrations and partial errors preserve manual entry', async () => {
    const unavailable = new Error('Unavailable');
    const absent = createCustomerContactService({ findCustomerByPersonalNumber: async () => null, getPhoneByPersonalNumber: async () => null });
    assert.equal((await absent.lookup('0001')).status, 'not-found');
    const empty = createCustomerContactService({
        findCustomerByPersonalNumber: async () => undefined, getPhoneByPersonalNumber: async () => undefined
    });
    assert.equal((await empty.lookup('0001')).status, 'unavailable');
    const malformed = createCustomerContactService({
        findCustomerByPersonalNumber: async () => ({}),
        getPhoneByPersonalNumber: async () => ({ phone: '0501234567', version: 'legacy' })
    });
    assert.equal((await malformed.lookup('0001')).status, 'unavailable');
    const partial = createCustomerContactService({
        findCustomerByPersonalNumber: async () => ({ FullName: 'Name only' }),
        getPhoneByPersonalNumber: async () => { throw unavailable; }
    });
    assert.equal((await partial.lookup('0001')).fullName, 'Name only');
    const broken = createCustomerContactService({
        findCustomerByPersonalNumber: async () => { throw unavailable; },
        getPhoneByPersonalNumber: async () => null,
        savePhone: async () => { throw unavailable; }
    });
    assert.equal((await broken.lookup('0001')).status, 'unavailable');
    await assert.rejects(broken.rememberPhone('0001', '0501234567'), unavailable);
});

test('cancelled lookup discards an old response even when the integration cannot abort', async () => {
    let finish;
    const service = createCustomerContactService({
        findCustomerByPersonalNumber: () => new Promise(resolve => { finish = resolve; })
    });
    const controller = new AbortController();
    const pending = service.lookup('0001', { signal: controller.signal, includePhone: false });
    await Promise.resolve();
    controller.abort(); finish({ displayName: 'Old response' });
    await assert.rejects(pending, { name: 'AbortError' });
});

test('save delegates exact strings once and confirms only an explicit successful result', async () => {
    let value;
    const calls = [];
    const service = createCustomerContactService({ savePhone: async (...args) => { calls.push(args); return value; } });
    assert.deepEqual(await createCustomerContactService({ savePhone: async () => undefined }).rememberPhone('0001', '0501234567'), { saved: false });
    assert.deepEqual(await service.rememberPhone('0001234567890', '0005123456789'), { saved: false });
    value = true;
    assert.deepEqual(await service.rememberPhone('0001234567890', '0005123456789'), { saved: true });
    assert.deepEqual(calls, Array(2).fill(['0001234567890', '0005123456789']));
});
