'use strict';
// Test-only synthetic repositories; real app routes, JWT verification, identity
// resolution and SettingsService authorization. Never connects to MongoDB.
const createApp = require('../../tamar-server/src/app.js');
const SettingsService = require('../../tamar-server/src/modules/settings/services/SettingsService.js');
const AuthenticatedIdentityService = require('../../tamar-server/src/shared/auth/AuthenticatedIdentityService.js');
const IdentityClaimsMapper = require('../../tamar-server/src/shared/auth/IdentityClaimsMapper.js');
const ScopeResolver = require('../../tamar-server/src/shared/auth/authorization/ScopeResolver.js');
const { initializeAuthKeys, createTestConfig, createVerifier, createPersonalNumberService, signToken } = require('../../tamar-server/tests/helpers/authFixture.js');
const { readCustomerEmailConfig } = require('../../tamar-server/src/modules/customerNotifications/config.js');
const logger = { info() {}, warn() {}, error() {} };
const roomId = '000000000000000000000101', foreignRoomId = '000000000000000000000102', systemId = '000000000000000000000100';

async function createFixture({ from = 'notifications@example.test' } = {}) {
    await initializeAuthKeys();
    const config = createTestConfig();
    const counts = { writes: 0, ticketReads: 0, jobs: 0, smtp: 0, settingsReads: 0 };
    const forbidden = key => () => { counts[key]++; throw Error(`Unexpected preview side effect: ${key}`); };
    const roles = ['manager', 'reader', 'foreign', 'inactive', 'unbound', 'noMembership', 'superAdmin'];
    const users = roles.map((name, i) => ({ _id: `00000000000000000000020${i}`, personalNumber: `990000${i}`,
        displayName: `בוחן ${name}`, isActive: name !== 'inactive', externalIdentity: name === 'unbound' ? {} : { provider: config.auth.providerKey, subject: name } }));
    const userRepository = {
        assertIdentitySessionCurrent: async () => {},
        findByPersonalNumber: async n => users.find(u => u.personalNumber === n),
        findByExternalIdentity: async (provider, subject) => users.find(u => u.externalIdentity.provider === provider && u.externalIdentity.subject === subject),
        findActiveById: async id => users.find(u => u._id === String(id) && u.isActive),
        bindExternalIdentity: forbidden('writes')
    };
    const membershipRepository = { findActiveByUserId: async id => {
        const name = roles[users.findIndex(u => u._id === String(id))];
        return name === 'noMembership' ? [] : [{ userId: String(id), isActive: true,
            scopeType: name === 'superAdmin' ? 'SYSTEM' : 'ROOM', scopeId: name === 'superAdmin' ? systemId : name === 'foreign' ? foreignRoomId : roomId,
            role: name === 'superAdmin' ? 'SUPER_ADMIN' : name === 'reader' ? 'ROOM_USER' : 'ROOM_MANAGER',
            roomId: name === 'foreign' ? foreignRoomId : roomId, systemId: name === 'foreign' ? foreignRoomId : systemId }];
    } };
    // A same-System SUPER_ADMIN needs no global grant. Return the canonical
    // fixture descendants required by the scope resolver's current contract.
    const hierarchyIntegrityService = { isScopeOperational: async () => true,
        getActiveEnvironmentIdsForSystems: async () => [],
        getActiveSubEnvironmentIdsForEnvironments: async () => [],
        getActiveRoomIdsForSystems: async ids => ids.includes(systemId) ? [roomId] : [foreignRoomId] };
    const scopeResolver = new ScopeResolver({ userRepository, membershipRepository, hierarchyIntegrityService });
    const organization = { integrityService: { resolveRoom: async id => ({ room: { _id: id }, system: { _id: id === roomId ? systemId : foreignRoomId } }) } };
    const settingsService = new SettingsService({ organization, scopeResolver });
    settingsService.get = forbidden('settingsReads'); settingsService.save = forbidden('writes');
    const controller = new Proxy({}, { get: () => forbidden('ticketReads') });
    const services = { organization, scopeResolver, settingsService,
        auth: { accessTokenVerifier: createVerifier(config.auth), claimsMapper: new IdentityClaimsMapper({ authConfig: config.auth, personalNumberService: createPersonalNumberService(config.auth) }),
            authenticatedIdentityService: new AuthenticatedIdentityService({ userRepository, scopeResolver }) },
        tickets: { customerNotifications: { config: readCustomerEmailConfig({ SMTP_FROM: from }), enqueue: forbidden('jobs') },
            controller, assignmentController: controller, boardController: controller, messageController: controller, transferController: controller }
    };
    const tokens = Object.fromEntries(await Promise.all(users.map(async (user, i) => [roles[i], await signToken({ subject: roles[i], personalNumber: user.personalNumber, email: 'synthetic@example.test' })])));
    const server = createApp({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    return { baseUrl: `http://127.0.0.1:${server.address().port}`, tokens, counts, services, config, roomId, foreignRoomId,
        close: () => new Promise(resolve => server.close(resolve)) };
}
module.exports = { createFixture, roomId, foreignRoomId };
