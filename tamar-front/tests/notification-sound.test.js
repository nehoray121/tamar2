import test from 'node:test';
import assert from 'node:assert/strict';
import { notificationSoundService as sound } from '../src/features/tickets/services/notificationSoundService.js';

test('audio unlock, mute, failure isolation and long-running context reuse', async t => {
    const contexts = [], notes = [];
    let fail = '', gesture = true;
    class Context {
        state = 'suspended';
        currentTime = 0;
        constructor() { if (fail === 'constructor') throw Error(fail); contexts.push(this); }
        async resume() {
            assert.equal(gesture, true);
            if (fail === 'resume') throw Error(fail);
            this.state = 'running';
        }
        createOscillator() {
            if (fail === 'oscillator') throw Error(fail);
            return { frequency: { setValueAtTime() {} }, connect() {}, disconnect() {},
                start: at => notes.push(at), stop() { this.onended(); } };
        }
        createGain() {
            return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
        }
    }
    globalThis.window = { navigator: { userActivation: { get isActive() { return gesture; } } } };
    t.after(() => { delete globalThis.window; });
    assert.equal(await sound.play('bell'), false);
    window.AudioContext = Context;
    for (const key of ['off', 'unknown', 'constructor']) assert.equal(await sound.play(key), false);
    assert.equal(contexts.length, 0);
    fail = 'constructor'; assert.equal(await sound.play('alert'), false);
    fail = 'resume'; assert.equal(await sound.play('soft'), false);
    fail = ''; gesture = false;
    assert.equal(await sound.play('bell'), false);
    assert.equal(notes.length, 0);
    gesture = true;
    const prepared = sound.prepare('bell');
    gesture = false; // authenticated close completes after gesture activation has expired
    assert.equal(await sound.play('bell', prepared), true);
    assert.equal(notes.length, 2);
    assert.equal(await sound.play('off', prepared), false);
    assert.equal(notes.length, 2);
    fail = 'oscillator'; assert.equal(await sound.play('bell', prepared), false);
    fail = ''; contexts[0].state = 'suspended';
    assert.equal(await sound.play('bell', prepared), false);
    assert.equal(notes.length, 2);
    // Simulated clocks, plus a separate real-time browser test.
    gesture = true;
    for (let i = 1; i <= 100; i++) {
        contexts[0].currentTime = i * 3600;
        assert.equal(await sound.play('alert'), true);
        assert.equal(notes.at(-3), i * 3600);
    }
    assert.equal(contexts.length, 1);
    assert.equal(notes.length, 302);
    contexts[0].state = 'closed';
    assert.equal(await sound.play('soft'), true);
    assert.equal(contexts.length, 2);
});
