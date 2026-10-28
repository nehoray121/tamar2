'use strict';
// Read-only diagnostic: execute the actual field-copy, authorization and lineage
// services with repository doubles. This measures call multiplicity, NOT MongoDB
// commands, browser latency or a performance SLA. No database is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const { RoomFieldCopyService } = require(path.join(root, 'tamar-server/src/modules/organization/services/RoomFieldCopyService.js'));
const ScopeResolver = require(path.join(root, 'tamar-server/src/shared/auth/authorization/ScopeResolver.js'));
const AccessIntegrity = require(path.join(root, 'tamar-server/src/shared/auth/authorization/HierarchyIntegrityService.js'));
const OrganizationIntegrity = require(path.join(root, 'tamar-server/src/modules/organization/services/OrganizationIntegrityService.js'));
const OrganizationAuthorization = require(path.join(root, 'tamar-server/src/shared/auth/authorization/OrganizationHierarchyAuthorizationService.js'));
const Room = require(path.join(root, 'tamar-server/src/modules/organization/models/Room.js'));
const Setting = require(path.join(root, 'tamar-server/src/modules/settings/models/OrganizationSetting.js'));
const id = n => n.toString(16).padStart(24, '0');
const observations = [];

for (const size of [10, 50, 100, 160]) {
    test(`actual field-copy service call multiplicity with ${size} repository-double Rooms`, async () => {
        const counts = {};
        const count = key => { counts[key] = (counts[key] || 0) + 1; };
        const system = { _id: id(1), isActive: true };
        const environment = { _id: id(2), systemId: system._id, isActive: true };
        const sub = { _id: id(3), systemId: system._id, environmentId: environment._id, isActive: true };
        const rooms = Array.from({ length: size }, (_, i) => ({ _id: id(100 + i), systemId: system._id,
            environmentId: environment._id, subEnvironmentId: sub._id, name: `Synthetic ${i}`, isActive: true }));
        const membership = { userId: id(4), isActive: true, role: 'SUPER_ADMIN', scopeType: 'SYSTEM', scopeId: system._id, systemId: system._id };
        const scopeResolver = new ScopeResolver({
            userRepository: { async findActiveById() { count('userReads'); return { _id: id(4), isActive: true }; } },
            membershipRepository: { async findActiveByUserId() { count('membershipReads'); return [membership]; } },
            hierarchyIntegrityService: new AccessIntegrity({ hierarchyRepository: {
                async resolveScopeLineage() { count('membershipLineageReads'); return { systemId: system._id }; },
                async findActiveRoomIdsBySystemIds() { count('allRoomEnumerations'); counts.enumeratedRoomIds = (counts.enumeratedRoomIds || 0) + rooms.length; return rooms.map(r => r._id); }
            } })
        });
        const integrityService = new OrganizationIntegrity({
            systemRepository: { async findById() { count('systemReads'); return system; } },
            environmentRepository: { async findById() { count('environmentReads'); return environment; } },
            subEnvironmentRepository: { async findById() { count('subEnvironmentReads'); return sub; } },
            roomRepository: { async findById(roomId) { count('roomReads'); return rooms.find(r => r._id === roomId); } }
        });
        const service = new RoomFieldCopyService(new OrganizationAuthorization({ scopeResolver, integrityService }));
        const originalFind = Room.find, originalSettingsFind = Setting.find;
        Room.find = () => { count('candidateRoomQueries'); return { select: () => ({ lean: async () => rooms }) }; };
        Setting.find = filter => {
            count('settingsBatchReads');
            assert.ok(filter.scopeId.$in.length <= 50);
            return { select: projection => {
                assert.equal(projection, 'scopeId version value');
                return { lean: async () => [] };
            } };
        };
        try {
            const result = await service.list(id(4), sub._id);
            assert.equal(result.length, size);
            assert.deepEqual(result.map(r => r.roomId), rooms.map(r => r._id));
            assert.equal(counts.userReads, 1);
            assert.equal(counts.membershipReads, 1);
            assert.equal(counts.allRoomEnumerations, 1);
            assert.equal(counts.enumeratedRoomIds, size);
            assert.equal(counts.roomReads || 0, 0);
            assert.equal(counts.settingsBatchReads, Math.ceil(size / 50));
            assert.equal(counts.subEnvironmentReads, 1);
            assert.equal(counts.environmentReads, 1);
            assert.equal(counts.systemReads, 1);
            observations.push({ size, counts, returnedSourceCount: result.length,
                boundary: 'Actual service orchestration; mocked repositories. No elapsed-time, wire-query, database-plan or browser assertion.' });
        } finally { Room.find = originalFind; Setting.find = originalSettingsFind; }
    });
}

test.after(() => {
    if (!process.env.TAMAR_QA_OPERATION_COUNT_OUTPUT) return;
    const destination = path.resolve(process.env.TAMAR_QA_OPERATION_COUNT_OUTPUT);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify({ at: new Date().toISOString(), status: observations.length === 4 ? 'PASS' : 'PARTIAL',
        description: 'Deterministic source diagnosis only; runtime profiling remains separate.', observations,
        interpretation: 'For a SUPER_ADMIN with N candidate Rooms the current list service resolves full access once and enumerates N Room IDs once. Canonical lineage reuses this request\'s candidate rows and parent reads. Settings reads use projected batches of at most 50. Routed-model location reads are not represented by repository doubles; these counts are not MongoDB commands or latency.',
        notMeasured: ['MongoDB command counts', 'API latency', 'browser rendering latency', 'cold/warm timings', 'query plans'] }, null, 2), { flag: 'wx' });
});
