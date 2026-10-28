'use strict';
// tamar-remove-default-handler:v1
// Isolated, dependency-free regression checks. All database/API/React-hook
// dependencies are test doubles. This is NOT a live browser or database test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function verify(root, options = {}) {
    const log = options.log || console.log;
    const read = options.read || ((relative) => fs.readFileSync(path.join(root, relative), 'utf8'));
    const source = (relative) => read(relative).replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
    const tests = [];
    const check = (name, fn) => tests.push({ name, fn });
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const same = (left, right) => assert.deepEqual(left, right);
    const deepFreeze = (value) => {
        if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            Object.freeze(value);
            Object.values(value).forEach(deepFreeze);
        }
        return value;
    };

    // Execute the collected module's actual function bodies, replacing only
    // import/export linkage. Never resolve a project dependency implicitly.
    const loadEsm = (relative, dependencies = {}, windowStub) => {
        let code = source(relative);
        const names = [];
        code = code.replace(/import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2\s*;/gu, (_all, binding, _quote, specifier) => {
            assert.ok(Object.hasOwn(dependencies, specifier), `Unstubbed import: ${relative}: ${specifier}`);
            assert.match(binding.trim(), /^\{[\s\S]*\}$/u, 'Only explicit named imports are supported by this test loader');
            const destructuring = binding.replace(/\b(\w+)\s+as\s+(\w+)\b/gu, '$1: $2');
            return `const ${destructuring} = __deps[${JSON.stringify(specifier)}];`;
        });
        code = code.replace(/\bexport\s+(const|let|function)\s+([A-Za-z_$][\w$]*)/gu, (_all, kind, name) => {
            names.push(name);
            return `${kind} ${name}`;
        });
        assert.doesNotMatch(code, /^\s*(?:import|export)\s/mu, 'Unsupported ESM syntax in isolated loader');
        const fn = new vm.Script(`(function(__deps, window) { 'use strict';\n${code}\nreturn {${names.join(',')}};\n})`, { filename: relative }).runInThisContext();
        return fn(dependencies, windowStub);
    };
    const loadCjs = (relative, dependencies = {}) => {
        const module = { exports: {} };
        const requireStub = (specifier) => {
            assert.ok(Object.hasOwn(dependencies, specifier), `Unstubbed require: ${relative}: ${specifier}`);
            return dependencies[specifier];
        };
        new vm.Script(`(function(require, module, exports) { 'use strict';\n${source(relative)}\n})`, { filename: relative })
            .runInThisContext()(requireStub, module, module.exports);
        return module.exports;
    };

    const paths = {
        policy: 'tamar-front/src/features/settings/utils/retiredSystemFields.js',
        serverPolicy: 'tamar-server/src/modules/settings/services/retiredSystemFields.js',
        defaults: 'tamar-front/src/features/settings/constants/settingsDefaults.js',
        serverDefaults: 'tamar-server/src/modules/settings/services/defaultRoomSettings.js',
        repository: 'tamar-front/src/features/settings/services/settingsRepository.js',
        service: 'tamar-server/src/modules/settings/services/SettingsService.js',
        hook: 'tamar-front/src/features/inquiries/hooks/useInquiryForm.js',
        room: 'tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx',
        row: 'tamar-front/src/features/tickets/components/InquiryListRow.jsx',
        modal: 'tamar-front/src/pages/TicketListPage/TicketModal.jsx'
    };
    const policy = loadEsm(paths.policy);
    const serverPolicy = loadCjs(paths.serverPolicy);
    const defaults = loadEsm(paths.defaults);
    const serverDefaults = loadCjs(paths.serverDefaults);
    const apiCalls = [];
    const settingsApi = {
        async getRoomSettings(roomId) { apiCalls.push(['get', roomId]); return { data: { value: legacySettings(), version: 12 } }; },
        async saveRoomSettings(roomId, value, version) { apiCalls.push(['save', roomId, value, version]); return { data: { value, version: version + 1 } }; }
    };
    const repository = loadEsm(paths.repository, {
        '../constants/settingsDefaults.js': defaults,
        '../api/settingsApi.js': { settingsApi },
        '../utils/retiredSystemFields.js': policy
    });
    const label = '\u05d2\u05d5\u05e8\u05dd \u05de\u05d8\u05e4\u05dc';
    const customId = 'field-text-manual-123';
    const customField = () => ({
        id: customId, name: label, group: 'room', scope: 'room', type: 'text',
        required: true, locked: false, active: true, visible: true,
        showInNewInquiry: true, showInDetails: true, showInRow: true,
        placeholder: 'custom value', width: '\u05d7\u05e6\u05d9 \u05e8\u05d5\u05d7\u05d1', options: []
    });
    function legacySettings() {
        const value = serverDefaults.createDefaultRoomSettings('room-1');
        value.fields.splice(1, 0, { id: 'handler', name: label, scope: 'system', group: 'room', type: 'user', required: true, locked: true });
        value.fields.push(customField());
        value.tableFields = ['priority', 'handler', customId, 'phone'];
        value.sections[0].fields.push({ id: 'handler', visible: true }, { id: customId, visible: true });
        value.updatedAt = 12345;
        return value;
    }
    const noRetiredDefinitions = (value) => {
        assert.equal(value.fields.some(policy.isRetiredSystemField), false);
        assert.equal(value.tableFields.some(policy.isRetiredSystemFieldId), false);
        assert.equal(value.sections.some((section) => (section.fields || []).some((f) => policy.isRetiredSystemFieldId(f?.id || f))), false);
    };
    const customSurvives = (value) => {
        const found = value.fields.find((f) => f.id === customId);
        assert.ok(found);
        assert.equal(found.name, label);
        assert.equal(found.required, true);
        assert.equal(found.locked, false);
        assert.ok(value.tableFields.includes(customId));
    };

    check('client defaults contain no retired field or layout reference', () => noRetiredDefinitions(defaults.createDefaultSettings()));
    check('server defaults contain no retired field or layout reference', () => noRetiredDefinitions(serverDefaults.createDefaultRoomSettings('room-1')));
    check('client and server default field definitions agree', () => same(defaults.defaultInquiryFields, serverDefaults.defaultInquiryFields));
    check('other default fields and assignment options remain available', () => {
        const d = defaults.createDefaultSettings();
        for (const id of ['priority', 'customerId', 'phone', 'description', 'treatment', 'location']) assert.ok(d.fields.some((f) => f.id === id), id);
        assert.equal(d.general.userAssignmentEnabled, true);
        assert.equal(d.general.automaticAssignmentEnabled, false);
        assert.equal(d.general.incidentDescription.required, true);
        assert.ok(d.general.incidentDescriptionTemplates.every((t) => !t.content.includes(label)));
    });
    for (const [name, p] of [['client', policy], ['server', serverPolicy]]) {
        check(`${name}: legacy definition and table/section references are removed`, () => noRetiredDefinitions(p.removeRetiredSystemFields(legacySettings())));
        check(`${name}: same-name custom field remains editable, required and selected`, () => customSurvives(p.removeRetiredSystemFields(legacySettings())));
        check(`${name}: renamed/unlocked/hidden legacy ID still retires`, () => {
            const old = legacySettings();
            Object.assign(old.fields.find((f) => f.id === 'handler'), { name: 'renamed', scope: 'room', locked: false, visible: false });
            noRetiredDefinitions(p.removeRetiredSystemFields(old));
        });
        check(`${name}: policy is non-mutating, idempotent and preserves unrelated settings`, () => {
            const input = legacySettings();
            input.extra = { handler: 'historical metadata', name: label };
            const before = JSON.stringify(input);
            deepFreeze(input);
            const once = p.removeRetiredSystemFields(input);
            same(p.removeRetiredSystemFields(once), once);
            assert.equal(JSON.stringify(input), before);
            same(once.general, input.general);
            same(once.extra, input.extra);
            assert.equal(once.updatedAt, 12345);
            assert.equal(once.schemaVersion, input.schemaVersion);
        });
        check(`${name}: only the exact reserved ID is retired, not names or substrings`, () => {
            const input = { fields: [customField(), { id: 'handler-custom', name: label }, { id: 'field-handler', key: 'handler', name: label }] };
            same(p.removeRetiredSystemFields(input).fields, input.fields);
            for (const item of [null, undefined, {}, { name: label }, { id: 'Handler' }]) assert.equal(p.isRetiredSystemField(item), false);
            assert.equal(p.isRetiredSystemField({ id: ' handler ' }), true);
        });
        check(`${name}: dependency on retired ID is detached without deleting the child`, () => {
            const input = { fields: [{ ...customField(), parentId: 'handler', dependencyMap: { x: ['a'] }, options: ['a'] }] };
            const field = p.removeRetiredSystemFields(input).fields[0];
            assert.equal(field.id, customId);
            assert.equal(Object.hasOwn(field, 'parentId'), false);
            same(field.dependencyMap, {});
            same(field.options, ['a']);
            assert.equal(input.fields[0].parentId, 'handler');
        });
        check(`${name}: absent/empty settings remain supported`, () => {
            for (const value of [null, undefined, false, '', []]) assert.equal(p.removeRetiredSystemFields(value), value);
            same(p.removeRetiredSystemFields({}), {});
            same(p.removeRetiredSystemFields({ fields: [], sections: [], tableFields: [] }), { fields: [], sections: [], tableFields: [] });
        });
    }
    check('client and server retirement policy return the same legacy configuration', () => same(policy.removeRetiredSystemFields(legacySettings()), serverPolicy.removeRetiredSystemFields(legacySettings())));
    check('client normalizer removes legacy defaults without dropping the custom field', () => {
        const normalized = repository.normalizeSettings(legacySettings());
        noRetiredDefinitions(normalized); customSurvives(normalized);
        noRetiredDefinitions(repository.normalizeSettings(normalized));
    });
    check('normalizer fallback does not recreate the retired default', () => {
        for (const value of [undefined, null, {}, { fields: [] }, { fields: [{ id: 'handler' }] }]) noRetiredDefinitions(repository.normalizeSettings(value));
    });
    check('repository load returns cleaned settings and preserves version', async () => {
        const result = await repository.settingsRepository.load('room-1');
        assert.equal(result.version, 12); noRetiredDefinitions(result.settings); customSurvives(result.settings);
    });
    check('repository save sends cleaned settings and preserves optimistic concurrency', async () => {
        const result = await repository.settingsRepository.save('room-1', legacySettings(), 12);
        const call = apiCalls.at(-1);
        assert.equal(call[0], 'save'); assert.equal(call[3], 12);
        noRetiredDefinitions(call[2]); customSurvives(call[2]); assert.equal(result.version, 13);
    });
    check('draft restoration removes only the retired key, never the custom value', () => {
        const input = deepFreeze({ handler: 'Room A', [customId]: 'custom value', customerName: 'Customer', nested: { handler: 'keep' } });
        const result = policy.removeRetiredInquiryDraftValues(input);
        assert.equal(Object.hasOwn(result, 'handler'), false);
        assert.equal(result[customId], 'custom value'); same(result.nested, input.nested);
        assert.equal(input.handler, 'Room A');
    });

    const AppError = loadCjs('tamar-server/src/shared/errors/AppError.js');
    function serviceFixture({ existing = true, authorized = true, conflict = false } = {}) {
        const original = { value: legacySettings(), version: 8, updatedAt: 'old' };
        const writes = [], events = [], reads = [];
        const store = {
            findOne(query) { reads.push(query); return { lean: () => ({ exec: async () => existing ? original : null }) }; },
            async create(payload) {
                // The SLA integration uses the array form so a transaction session can be supplied.
                const multiple = Array.isArray(payload);
                if (multiple) assert.equal(payload.length, 1);
                const value = multiple ? payload[0] : payload;
                writes.push(['create', value]);
                const result = { ...value, updatedAt: 'new' };
                return multiple ? [result] : result;
            },
            findOneAndUpdate(query, update, options) {
                writes.push(['update', query, update, options]);
                return { exec: async () => conflict ? null : { value: update.$set.value, version: query.version + 1, updatedAt: 'new' } };
            }
        };
        const Service = loadCjs(paths.service, {
            '../../errors/AppError.js': AppError,
            '../../models/OrganizationSetting.js': store,
            './defaultRoomSettings.js': serverDefaults,
            './retiredSystemFields.js': serverPolicy
        });
        const lineage = { system: { _id: 'system-1' }, environment: { _id: 'environment-1' }, subEnvironment: { _id: 'sub-1' }, room: { _id: 'room-1' } };
        const service = new Service({
            scopeResolver: { async resolveEffectiveAccess() { return { isActive: authorized, global: false, systemIds: ['system-1'], roomIds: ['room-1'], managedRoomIds: ['room-1'] }; } },
            organization: { integrityService: { async resolveRoom() { return lineage; } } },
            realtimePublisher: { settingsUpdated(value) { events.push(value); } }
        });
        return { service, writes, reads, events, original };
    }
    check('server GET projects existing settings without a database write/version change', async () => {
        const f = serviceFixture(); const before = JSON.stringify(f.original);
        const result = await f.service.get('user-1', 'room-1');
        noRetiredDefinitions(result.value); customSurvives(result.value);
        assert.equal(result.version, 8); assert.equal(result.updatedAt, 'old'); assert.equal(f.writes.length, 0);
        assert.equal(JSON.stringify(f.original), before);
    });
    check('server GET fallback creates no retired definition and no stored record', async () => {
        const f = serviceFixture({ existing: false }); const result = await f.service.get('user-1', 'room-1');
        noRetiredDefinitions(result.value); assert.equal(result.version, 0); assert.equal(f.writes.length, 0);
    });
    check('server first settings save persists cleaned definitions and keeps custom name', async () => {
        const f = serviceFixture(); const input = legacySettings(); const original = JSON.stringify(input);
        const result = await f.service.save('user-1', 'room-1', 0, input);
        noRetiredDefinitions(f.writes[0][1].value); customSurvives(result.value);
        assert.equal(result.version, 1); assert.equal(f.events.length, 1); assert.equal(JSON.stringify(input), original);
    });
    check('server existing settings save removes stale defaults using the same version guard', async () => {
        const f = serviceFixture(); const result = await f.service.save('user-1', 'room-1', 8, legacySettings());
        const call = f.writes[0]; assert.equal(call[0], 'update'); assert.equal(call[1].version, 8);
        same(call[2].$inc, { version: 1 }); assert.equal(call[3].runValidators, true);
        noRetiredDefinitions(call[2].$set.value); customSurvives(result.value); assert.equal(result.version, 9);
    });
    check('server authorization still blocks both reads and writes', async () => {
        const f = serviceFixture({ authorized: false });
        await assert.rejects(f.service.get('user-1', 'room-1'), (e) => e.statusCode === 403);
        await assert.rejects(f.service.save('user-1', 'room-1', 8, legacySettings()), (e) => e.statusCode === 403);
        assert.equal(f.writes.length, 0); assert.equal(f.reads.length, 0); assert.equal(f.events.length, 0);
    });
    check('server version conflicts still return 409 without publishing success', async () => {
        const f = serviceFixture({ conflict: true });
        await assert.rejects(f.service.save('user-1', 'room-1', 8, legacySettings()), (e) => e.code === 'SETTINGS_VERSION_CONFLICT' && e.statusCode === 409);
        assert.equal(f.events.length, 0);
    });
    check('server validates the original input before applying retirement', async () => {
        const f = serviceFixture(); const input = legacySettings();
        input.fields.find((field) => field.id === 'handler').unsafe = () => 1;
        await assert.rejects(f.service.save('user-1', 'room-1', 8, input), (e) => e.code === 'SETTINGS_VALUE_INVALID');
        assert.equal(f.writes.length, 0);
    });
    check('actual room-creation service seeds the cleaned default configuration', async () => {
        const rel = 'tamar-server/src/modules/organization/services/OrganizationHierarchyMutationService.js';
        const MutationService = loadCjs(rel, {
            '../../domain/organization/validators.js': { normalizeOrganizationKey: (v) => v },
            '../settings/defaultRoomSettings.js': serverDefaults
        });
        const writes = []; const session = { test: true };
        const service = new MutationService({
            authorizationService: { async assertCanCreateRoom() { return { system: { _id: 'system-1' }, environment: { _id: 'environment-1' }, subEnvironment: { _id: 'sub-1' } }; } },
            transactionRunner: { async run(fn) { return fn(session); } },
            managementService: { async createRoom(input) { return { ...input, _id: 'room-1' }; } },
            organizationSettingModel: { async create(documents, options) { writes.push([documents, options]); } },
            realtimePublisher: { roomCreated() {} }
        });
        const result = await service.createRoom('user-1', 'sub-1', { name: 'Room A' });
        assert.equal(result.id, 'room-1'); assert.equal(writes[0][1].session, session);
        noRetiredDefinitions(writes[0][0][0].value); assert.equal(writes[0][0][0].value.roomId, 'room-1');
    });

    // Minimal deterministic hook scheduler. No React package, browser, network,
    // database, actual timers or application runtime are started here.
    async function formFixture({ custom = false, draft = null, legacyResponse = false } = {}) {
        const slots = []; let cursor = 0, dirty = true, form;
        const pending = []; const timers = new Map(); let timerId = 0;
        const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
        const react = {
            useState(initial) {
                const i = cursor++;
                if (!slots[i]) {
                    const cell = { value: typeof initial === 'function' ? initial() : initial };
                    cell.set = (value) => { const next = typeof value === 'function' ? value(cell.value) : value; if (!Object.is(next, cell.value)) { cell.value = next; dirty = true; } };
                    slots[i] = cell;
                }
                return [slots[i].value, slots[i].set];
            },
            useRef(initial) { const i = cursor++; if (!slots[i]) slots[i] = { current: initial }; return slots[i]; },
            useMemo(fn, deps) { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
            useEffect(fn, deps) {
                const i = cursor++;
                if (!slots[i] || !sameDeps(slots[i].deps, deps)) {
                    const previous = slots[i]; const slot = { deps, cleanup: undefined }; slots[i] = slot;
                    pending.push(() => { previous?.cleanup?.(); slot.cleanup = fn(); });
                }
            }
        };
        const calls = { create: [], clear: [], errors: [], success: [], saved: [] };
        const room = { id: 'room-1', name: 'Room A', subEnvironmentId: 'sub-1', environmentId: 'environment-1' };
        const environment = { id: 'environment-1', name: 'Environment A' };
        const state = { currentUser: { id: 'user-1', displayName: 'Test User' }, selectedEnvironment: environment, selectedRoom: room, organizationHierarchy: { environments: [environment], subEnvironments: [{ id: 'sub-1', name: 'Sub A', environmentId: environment.id }], rooms: [room] }, navigate() {} };
        let settings = defaults.createDefaultSettings();
        settings.general.duplicateWarning = 'off';
        if (custom) settings.fields.push(customField());
        if (legacyResponse) settings.fields.push({ id: 'handler', name: label, type: 'user', required: true });
        const windowStub = {
            setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
            clearTimeout(id) { timers.delete(id); },
            confirm() { return true; }
        };
        const dependencies = {
            react,
            '../../../store/session.store.js': { useSessionStore: (selector) => selector(state) },
            '../../settings/constants/settingsDefaults.js': defaults,
            '../../settings/services/settingsRepository.js': { settingsRepository: { async load() { return { settings }; } } },
            '../../settings/utils/retiredSystemFields.js': policy,
            '../../tickets/chat/api/ticketMessagesApi.js': { ticketMessagesApi: { async createTicketMessage() {} } },
            '../../tickets/api/ticketsApi.js': { ticketsApi: {
                async reserveNumber() { return { data: { id: 'reservation-1', ticketNumber: 'TEST-001' } }; },
                async list() { return { data: { items: [] } }; },
                async create(payload) { calls.create.push(payload); return { data: { id: 'ticket-1', ticketNumber: 'TEST-001' } }; }
            } },
            '../services/inquiryDraftRepository.js': { buildInquiryDraftKey: ({ roomId }) => roomId, inquiryDraftRepository: {
                async load() { return draft; }, async clear(key) { calls.clear.push(key); }, async save(...args) { calls.saved.push(args); }
            } },
            '../../tickets/services/personalAssignmentService.js': { personalAssignmentService: { async getAssignment() { return { assignedUsers: [] }; } } },
            '../../notifications/notificationBus.js': { notifyError: (...args) => calls.errors.push(args), notifySuccess: (...args) => calls.success.push(args) }
        };
        const { useInquiryForm } = loadEsm(paths.hook, dependencies, windowStub);
        async function flush() {
            for (let n = 0; n < 30; n++) {
                if (dirty) { dirty = false; cursor = 0; form = useInquiryForm(); }
                while (pending.length) pending.shift()();
                for (let p = 0; p < 8; p++) await Promise.resolve();
                if (!dirty && !pending.length) return;
            }
            throw new Error('Hook test scheduler did not settle');
        }
        await flush();
        return {
            get form() { return form; }, calls, flush,
            async fillRequired() {
                for (const [key, value] of Object.entries({ personalId: '123456', customerName: 'Customer', phone: '0501234567', description: 'Test inquiry details' })) form.setField(key, value);
                await flush();
            },
            async autosave() { for (const [id, item] of [...timers]) if (item.delay === 450) { timers.delete(id); item.fn(); } await flush(); }
        };
    }
    check('new form has five fixed required values, no handler and the same room/assignment', async () => {
        const f = await formFixture(); assert.equal(f.form.initialLoading, false);
        assert.equal(f.form.requiredTotal, 5); assert.equal(Object.hasOwn(f.form.fields, 'handler'), false);
        assert.equal(f.form.roomId, 'room-1'); assert.equal(f.form.currentRoomName, 'Room A'); assert.equal(f.form.assignmentEnabled, true);
    });
    check('actual form submit succeeds without handler and does not send a room-name default', async () => {
        const f = await formFixture(); await f.fillRequired();
        assert.equal(f.form.requiredDone, f.form.requiredTotal);
        const ticket = await f.form.publishInquiry(); assert.equal(ticket.id, 'ticket-1'); assert.equal(f.calls.create.length, 1);
        const payload = f.calls.create[0]; assert.equal(payload.roomId, 'room-1'); assert.equal(Object.hasOwn(payload.fieldValues, 'handler'), false);
        assert.equal(payload.fieldValues.customerId, '123456'); assert.equal(Object.hasOwn(payload.fieldValues, 'treatment'), true);
    });
    check('missing ordinary required values still block publishing', async () => {
        const f = await formFixture(); assert.equal(await f.form.publishInquiry(), null); assert.equal(f.calls.create.length, 0); assert.ok(f.calls.errors.length > 0);
    });
    check('same-name custom required field displays dynamically and blocks empty submission', async () => {
        const f = await formFixture({ custom: true }); await f.fillRequired();
        assert.equal(f.form.requiredTotal, 6); assert.ok(f.form.dynamicFields.some((field) => field.id === customId && field.name === label));
        assert.equal(await f.form.publishInquiry(), null); assert.equal(f.calls.create.length, 0);
    });
    check('same-name custom field submits its value under its own ID', async () => {
        const f = await formFixture({ custom: true }); await f.fillRequired(); f.form.setField(customId, 'Chosen custom value'); await f.flush();
        assert.ok(await f.form.publishInquiry()); assert.equal(f.calls.create[0].fieldValues[customId], 'Chosen custom value');
        assert.equal(Object.hasOwn(f.calls.create[0].fieldValues, 'handler'), false);
    });
    check('old draft cannot restore handler; custom data and chat draft survive', async () => {
        const draft = deepFreeze({ payload: { fields: { handler: 'Room A', [customId]: 'keep value', customerName: 'Customer' }, chatDraft: 'unsent text', chatMessages: [] } });
        const f = await formFixture({ custom: true, draft });
        assert.equal(Object.hasOwn(f.form.fields, 'handler'), false); assert.equal(f.form.fields[customId], 'keep value'); assert.equal(f.form.chatDraft, 'unsent text');
        assert.equal(draft.payload.fields.handler, 'Room A');
        await f.autosave(); assert.ok(f.calls.saved.length); assert.equal(Object.hasOwn(f.calls.saved.at(-1)[1].fields, 'handler'), false);
    });
    check('form rejects the retired ID even if an older settings response includes it', async () => {
        const f = await formFixture({ legacyResponse: true });
        assert.equal(f.form.dynamicFields.some((field) => field.id === 'handler'), false); assert.equal(f.form.requiredTotal, 5);
    });
    check('clear-form action cannot recreate a room-name handler', async () => {
        const f = await formFixture(); await f.fillRequired(); await f.form.resetFormContent(); await f.flush();
        assert.equal(Object.hasOwn(f.form.fields, 'handler'), false); assert.equal(f.form.fields.customerName, '');
    });
    check('room component has no hardcoded handler input and still renders dynamic fields', () => {
        const s = source(paths.room); assert.doesNotMatch(s, /LABEL_HANDLER|PLACEHOLDER_HANDLER|fields\.handler|id:\s*['"]handler['"]/u);
        assert.match(s, /dynamicFields\.forEach/u); assert.match(s, /<DynamicField key=\{field.id\}/u); assert.match(s, /LABEL_TREATMENT_MODE/u);
    });
    check('row fallback cannot render a handler or substitute a room name for it', () => {
        const s = source(paths.row); assert.doesNotMatch(s, /ticket\.handler|id:\s*['"]handler['"]|id\s*===\s*['"]handler['"]/u); assert.match(s, /!isRetiredSystemField\(field\)/u);
    });
    check('transfer preview has no fixed handler card; transfer workflow remains intact', () => {
        const s = source(paths.modal); assert.doesNotMatch(s, /destinationHandler|displayTicket\.handler|fieldValues\.handler/u);
        assert.match(s, /ticketsApi\.initiateTransfer/u); assert.match(s, /destinationRoomId/u); assert.match(s, /reason: reason\.trim\(\)/u);
    });
    check('historical ticket edit payload still preserves all existing field values', () => {
        assert.match(source(paths.modal), /fieldValues:\s*\{\s*\.\.\.fieldValues\s*\}/u);
        const service = source('tamar-server/src/modules/tickets/services/TicketService.js');
        assert.doesNotMatch(service, /removeRetiredSystemFields|removeRetiredInquiryDraftValues/u);
    });
    check('custom field creation uses a generated ID and does not prohibit the label', () => {
        const s = source('tamar-front/src/pages/SettingsPage/SettingsPage.jsx');
        assert.match(s, /makeFieldId\s*=\s*\(type\)\s*=>\s*createRuntimeId\(`field-\$\{type\}`\)/u);
        assert.match(s, /const id = makeFieldId\(template.type\)/u);
        assert.match(s, /locked: false/u);
    });

    let passed = 0;
    for (const item of tests) {
        try { await item.fn(); passed++; log(`[PASS ${passed}/${tests.length}] ${item.name}`); }
        catch (error) { log(`[FAIL] ${item.name}`); throw error; }
    }
    log(`REGRESSION CHECKS: ${passed}/${tests.length} PASS`);
    log('Scope: isolated source/function checks with test doubles; no live browser/database test.');
    return { passed, total: tests.length, liveDatabase: false, liveBrowser: false };
}
module.exports = { verify };
if (require.main === module) {
    const args = process.argv.slice(2);
    const i = args.indexOf('--root');
    const root = path.resolve(i >= 0 ? args[i + 1] || '.' : path.join(__dirname, '..'));
    verify(root).catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
}
