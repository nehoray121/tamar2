import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createInquiryWorkflowGuard, customerHistoryItem, historyLoadError } from '../domain/inquiryWorkflow.js';
import { inquiryShortcutAction, registerInquiryShortcuts } from '../domain/inquiryShortcuts.js';
import { isDependencyUnavailable, requiredInquiryFieldIds, reconcileDependentDraft } from '../domain/dependentRequiredness.js';
import { pruneDependentValues } from '../domain/fieldDependencies.js';

const require = createRequire(import.meta.url);
const { validateDependentValues } = require('../../../../../tamar-server/src/modules/tickets/domain/dependentFieldValidation.js');
const fields = [
    { id: 'grand', name: 'Grand', parentId: 'child', type: 'select', required: true, dependencyMap: { X: ['G'] } },
    { id: 'parent', name: 'Parent', type: 'select', required: true, options: ['A', 'B', 'C'] },
    { id: 'child', name: 'Child', parentId: 'parent', type: 'select', required: true, dependencyMap: { A: ['X'], B: [] } },
    { id: 'optional', parentId: 'parent', type: 'select', dependencyMap: { A: ['O'], B: [] } }
];

test('F02 publication tokens become stale on new draft, room switch, return to the same room, and unmount', () => {
    const guard = createInquiryWorkflowGuard();
    guard.enter('user:room-A');
    const first = guard.capture();
    guard.enter('user:room-A');
    assert.equal(guard.isCurrent(first), true, 'ordinary rerender preserves publication context');
    guard.invalidate();
    assert.equal(guard.isCurrent(first), false);
    const second = guard.capture();
    guard.enter('user:room-B');
    guard.enter('user:room-A');
    assert.equal(guard.isCurrent(second), false, 'a late response cannot attach even after returning');
    const third = guard.capture();
    guard.invalidate();
    assert.equal(guard.isCurrent(third), false, 'cleanup rejects late work');
});

test('F04 history keeps the returned database ID distinct from its displayed number', () => {
    const item = customerHistoryItem({ id: 'canonical-id', ticketNumber: 'SYSTEM-001', priority: 'HIGH', status: 'OPEN', description: 'original' }, { HIGH: 'גבוהה' });
    assert.equal(item.id, 'canonical-id');
    assert.equal(item.ticketNumber, 'SYSTEM-001');
    assert.match(historyLoadError({ status: 403 }), /הרשאה/);
    assert.match(historyLoadError({ statusCode: 404 }), /נמחקה/);
    assert.equal(historyLoadError({ message: 'retry' }), 'retry');
});

test('F05 explicit empty/missing mappings disable and exclude the child; ordinary required fields stay required', () => {
    for (const parent of ['', 'B', 'C']) {
        const values = reconcileDependentDraft(fields, { parent, child: 'X', grand: 'G', optional: 'O' });
        assert.deepEqual(values, { parent, child: '', grand: '', optional: '' });
        assert.equal(isDependencyUnavailable(fields[2], values), true);
        assert.deepEqual(requiredInquiryFieldIds(fields, values), ['parent']);
        assert.deepEqual(validateDependentValues(fields, { parent, child: 'X', grand: 'G', optional: 'O' }), values);
    }
});

test('F05 available required children and grandchildren reject missing answers on server', () => {
    assert.deepEqual(requiredInquiryFieldIds(fields, { parent: 'A', child: '' }), ['parent', 'child']);
    assert.throws(() => validateDependentValues(fields, { parent: 'A', child: '' }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
    assert.throws(() => validateDependentValues(fields, { parent: 'A', child: 'X', grand: '' }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
    const valid = { parent: 'A', child: 'X', grand: 'G', optional: '' };
    assert.deepEqual(validateDependentValues(fields, valid), valid);
    assert.throws(() => validateDependentValues(fields, { ...valid, optional: 'not-an-option' }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
});

test('F05 parent changes clear stale descendants for form and partial API updates', () => {
    const previous = { parent: 'A', child: 'X', grand: 'G', optional: 'O', historical: 'retired' };
    assert.deepEqual(pruneDependentValues(fields, { ...previous, parent: 'B' }, 'parent'), { ...previous, parent: 'B', child: '', grand: '', optional: '' });
    assert.deepEqual(validateDependentValues(fields, { parent: 'B' }, previous), { parent: 'B', child: '', grand: '', optional: '' });
    assert.deepEqual(validateDependentValues(fields, { unrelated: 'new' }, previous), { unrelated: 'new' });
    assert.deepEqual(validateDependentValues(fields, { parent: 'A', child: 'retired', grand: 'old' }, { parent: 'A', child: 'retired', grand: 'old' }), { parent: 'A', child: 'retired', grand: 'old' });
});

test('F05 multiselect preserves ordered string-key lookup, requiredness, and clearing', () => {
    const definitions = [{ id: 'multi', parentId: 'parent', type: 'multiselect', required: true, dependencyMap: { 'A,B': ['Y', 'X'], A: ['X'], B: [] } }];
    const valid = { parent: ['A', 'B'], multi: ['X', 'Y'] };
    assert.deepEqual(reconcileDependentDraft(definitions, valid), valid);
    assert.deepEqual(validateDependentValues(definitions, valid), valid);
    assert.throws(() => validateDependentValues(definitions, { parent: ['A', 'B'], multi: [] }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
    for (const parent of [[], ['B'], ['B', 'A']]) {
        const values = { parent, multi: ['X', 'Y'] };
        assert.deepEqual(validateDependentValues(definitions, values), { parent, multi: [] });
        assert.deepEqual(requiredInquiryFieldIds(definitions, values), []);
    }
});

test('F05 top-level priority uses existing form labels without persisting a duplicate priority field', () => {
    const definitions = [{ id: 'child', parentId: 'priority', type: 'select', required: true, dependencyMap: { 'גבוהה-1': ['X'], 'נמוכה-3': [] } }];
    assert.deepEqual(validateDependentValues(definitions, { child: 'X', unrelated: 'keep' }, undefined, { priority: 'HIGH' }), { child: 'X', unrelated: 'keep' });
    assert.throws(() => validateDependentValues(definitions, { child: '' }, undefined, { priority: 'HIGH' }), { code: 'INVALID_DEPENDENT_FIELD_VALUE' });
    const previous = { child: 'X', unrelated: 'keep' };
    assert.deepEqual(validateDependentValues(definitions, previous, previous, { priority: 'LOW', previousPriority: 'HIGH' }), { child: '', unrelated: 'keep' });
    assert.deepEqual(validateDependentValues(definitions, previous, previous, { priority: 'HIGH', previousPriority: 'HIGH' }), previous);
});

test('F05 fields excluded from new-inquiry rendering cannot create an invisible required blocker', () => {
    const definitions = [{ id: 'hidden', showInNewInquiry: false, parentId: 'parent', type: 'select', required: true, dependencyMap: { A: ['X'] } }];
    assert.deepEqual(validateDependentValues(definitions, { parent: 'A' }), { parent: 'A' });
});

const ready = { active: true, pending: false, overlayOpen: false, withinWorkflow: true, editable: false };
const key = (name, overrides = {}) => ({ key: name, ...overrides });
test('F07 shortcut intent preserves text/composition, modal focus, pending guards, and modifiers', () => {
    assert.equal(inquiryShortcutAction(key('/'), ready), 'templates');
    assert.equal(inquiryShortcutAction(key('/'), { ...ready, editable: true }), null);
    assert.equal(inquiryShortcutAction(key('Enter', { ctrlKey: true }), { ...ready, editable: true }), 'publish');
    assert.equal(inquiryShortcutAction(key('S', { ctrlKey: true }), ready), 'publishAndClose');
    for (const state of [{ active: false }, { pending: true }, { overlayOpen: true }, { withinWorkflow: false }]) {
        assert.equal(inquiryShortcutAction(key('Enter', { ctrlKey: true }), { ...ready, ...state }), null);
    }
    for (const event of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }, { altKey: true }, { metaKey: true }]) {
        assert.equal(inquiryShortcutAction(key('Enter', { ctrlKey: true, ...event }), ready), null);
    }
});

test('F07 real event registration uses shared handlers, suppresses repeat submission, and removes listener', () => {
    const target = new EventTarget();
    let pending = false;
    const calls = [];
    const remove = registerInquiryShortcuts(target, () => ({ ...ready, pending }), {
        publish: () => { calls.push('publish'); pending = true; },
        publishAndClose: () => calls.push('confirm'),
        templates: () => calls.push('templates')
    });
    const dispatch = (name, ctrlKey = false) => {
        const event = new Event('keydown', { cancelable: true });
        Object.assign(event, { key: name, ctrlKey });
        target.dispatchEvent(event);
        return event.defaultPrevented;
    };
    assert.equal(dispatch('/'), true);
    assert.equal(dispatch('s', true), true);
    assert.equal(dispatch('Enter', true), true);
    assert.equal(dispatch('Enter', true), false);
    remove();
    pending = false;
    assert.equal(dispatch('Enter', true), false);
    assert.deepEqual(calls, ['templates', 'confirm', 'publish']);
});
