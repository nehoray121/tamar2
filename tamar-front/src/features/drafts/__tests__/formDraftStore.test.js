import test from 'node:test';
import assert from 'node:assert/strict';
import { createFormDraftStore, formDraftKey } from '../formDraftStore.js';
import { inquiryDraftRepository } from '../../inquiries/services/inquiryDraftRepository.js';

const scope = { actorId: 'actor-a', roomId: 'room-a', environmentId: 'env', subEnvironmentId: 'sub', systemId: '', form: 'profile', recordId: 'record-a' };
function fixture() {
    const values = new Map();
    const repository = { loadSync: key => values.get(key), saveSync: (key, payload) => { values.set(key, structuredClone({ payload })); return true; }, clearSync: key => values.delete(key) };
    return { store: createFormDraftStore(repository), values, repository };
}
test('draft is durable synchronously, survives a new store, preserves raw input and baseline', () => {
    const { store, repository } = fixture(); const data = { text: ' טיוטה ', baseline: { version: 4 }, incompleteOption: 'לא נוספה' };
    store.save(scope, data); data.text = 'later';
    assert.equal(createFormDraftStore(repository).load(scope).data.text, ' טיוטה ');
    assert.equal(store.load(scope).data.baseline.version, 4);
});
test('actor, room, environment, sub-environment, system, form and record are isolated', () => {
    const { store } = fixture(); store.save(scope, { text: 'private' });
    for (const property of Object.keys(scope)) assert.equal(store.load({ ...scope, [property]: 'other' }), null, property);
    assert.equal(store.load({ ...scope, actorId: '' }), null);
    assert.equal(formDraftKey({ ...scope, actorId: '' }), null);
});
test('successful save/discard only removes its own token, never a newer tab draft', () => {
    const { store } = fixture(); const first = store.save(scope, { text: 'old' }), second = store.save(scope, { text: 'new' });
    assert.equal(store.clear(scope, first.token), false); assert.equal(store.load(scope).data.text, 'new');
    assert.equal(store.clear({ ...scope, roomId: 'other' }, second.token), false);
    assert.equal(store.clear(scope, second.token), true); assert.equal(store.load(scope), null);
});
test('foreign payload or unknown schema is not restored even under the current key', () => {
    const { store, values } = fixture(); const draft = store.save(scope, { text: 'private' });
    values.set(formDraftKey(scope), { payload: { ...draft, context: { ...scope, actorId: 'foreign' } } }); assert.equal(store.load(scope), null);
    values.set(formDraftKey(scope), { payload: { ...draft, format: 99 } }); assert.equal(store.load(scope), null);
});
test('storage denial is reported without deleting the existing draft', () => {
    const { store, repository } = fixture(); const draft = store.save(scope, { text: 'keep' });
    repository.saveSync = () => false; assert.throws(() => store.save(scope, { text: 'new' }), /unavailable/);
    repository.clearSync = () => false; assert.throws(() => store.clear(scope, draft.token), /unavailable/);
    assert.equal(store.load(scope).data.text, 'keep');
});
test('existing inquiry envelope is reused and malformed localStorage is safely ignored', async () => {
    const previous = globalThis.window, map = new Map();
    globalThis.window = { localStorage: { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) } };
    try {
        assert.equal(inquiryDraftRepository.saveSync('inquiry', { title: 'existing' }), true);
        assert.deepEqual((await inquiryDraftRepository.load('inquiry')).payload, { title: 'existing' });
        const store = createFormDraftStore(); const draft = store.save(scope, { text: 'new form' });
        assert.equal(store.load(scope).data.text, 'new form'); store.clear(scope, draft.token);
        assert.ok(await inquiryDraftRepository.load('inquiry'));
        map.set(formDraftKey(scope), '{broken'); assert.equal(store.load(scope), null);
    } finally { globalThis.window = previous; }
});
