import test from 'node:test';
import assert from 'node:assert/strict';
import { isTourSpace } from '../tourKeyboard.js';
import { acknowledgeWelcome, hasWelcomeChoice, welcomeChoiceKey } from '../welcomeChoice.js';

test('space remains available to editors and composing input', () => {
    const space = { key: ' ', code: 'Space', target: {} };
    assert.equal(isTourSpace(space), true);
    assert.equal(isTourSpace({ ...space, repeat: true }), true);
    assert.equal(isTourSpace({ ...space, ctrlKey: true }), false);
    assert.equal(isTourSpace({ ...space, isComposing: true }), false);
    assert.equal(isTourSpace({ ...space, target: { isContentEditable: true } }), false);
    assert.equal(isTourSpace({ ...space, target: { closest: () => ({}) } }), false);
});

test('the invitation choice is per user, can be cleared and works in memory when storage throws', t => {
    const storage = new Map();
    const previous = globalThis.window;
    t.after(() => { globalThis.window = previous; });
    globalThis.window = { localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } };
    assert.equal(hasWelcomeChoice('a'), false);
    acknowledgeWelcome('a');
    assert.equal(hasWelcomeChoice('a'), true);
    assert.equal(hasWelcomeChoice('b'), false);
    storage.delete(welcomeChoiceKey('a'));
    assert.equal(hasWelcomeChoice('a'), false);
    Object.defineProperty(globalThis.window, 'localStorage', { get() { throw new Error('storage blocked'); } });
    acknowledgeWelcome('a');
    assert.equal(hasWelcomeChoice('a'), true);
    assert.equal(hasWelcomeChoice('b'), false);
});
