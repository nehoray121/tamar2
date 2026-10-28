const mongoose = require('mongoose');
const System = require('../../src/modules/organization/models/System.js');
const Environment = require('../../src/modules/organization/models/Environment.js');
const SubEnvironment = require('../../src/modules/organization/models/SubEnvironment.js');
const Room = require('../../src/modules/organization/models/Room.js');
const User = require('../../src/modules/users/models/User.js');
const OrganizationMembership = require('../../src/modules/memberships/models/OrganizationMembership.js');
const PersonalNumberService = require('../../src/shared/auth/PersonalNumberService.js');
const UserRepository = require('../../src/modules/users/repositories/UserRepository.js');
const { ROLES, ROLE_SCOPE_TYPES } = require('../../src/shared/auth/policy/constants.js');
const { DEVELOPMENT_HIERARCHY_KEYS, DEVELOPMENT_IDENTITIES } = require('./fixtures.js');
const { DEVELOPMENT_PERSONAL_NUMBER_PATTERN, createDevelopmentSubject } = require('./identity.js');
const { prepareTopology, provisionEnvironment, withDatabaseContext } = require('../../src/infrastructure/database/modelFactory.js');

const required = (name) => {
    const value = String(process.env[name] ?? '').trim();
    if (!value) throw new Error(`Missing required seed setting: ${name}`);
    return value;
};
const assertDevelopmentTarget = () => {
    if (required('NODE_ENV') !== 'development') throw new Error('Development seed requires NODE_ENV=development');
    if (required('TAMAR_AUTH_MODE') !== 'local-personal-number') throw new Error('Development seed requires local-personal-number mode');
    if (required('MONGODB_DATABASE') !== 'tamar_management') throw new Error('Development seed requires the approved tamar_management topology');
    const uri = required('MONGODB_URI');
    if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) throw new Error('MONGODB_URI is invalid');
    const parsed = new URL(uri);
    const hosts = parsed.host.split(',').map((host) => host.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase());
    if (!hosts.every((host) => ['127.0.0.1', 'localhost', '::1'].includes(host))) {
        throw new Error('Development seed refuses non-local MongoDB hosts');
    }
    const issuer = required('SSO_ISSUER');
    if (!issuer.startsWith('http://127.0.0.1:') && !issuer.startsWith('http://localhost:')) {
        throw new Error('Development seed refuses a non-local identity issuer');
    }
    return uri;
};
const upsertEntity = async (Model, filter, insert) => Model.findOneAndUpdate(
    filter,
    { $setOnInsert: insert },
    { upsert: true, returnDocument: 'after', runValidators: true }
);
const membershipPayload = ({ userId, role, system, environment, subEnvironment, room, assignedBy }) => {
    const scopeType = ROLE_SCOPE_TYPES[role];
    const scopeId = role === ROLES.SUPER_ADMIN
        ? system._id
        : role === ROLES.SYSTEM_ADMIN
            ? subEnvironment._id
            : room._id;
    return {
        userId,
        role,
        scopeType,
        scopeId,
        systemId: system._id,
        ...(role === ROLES.SUPER_ADMIN ? {} : { environmentId: environment._id, subEnvironmentId: subEnvironment._id }),
        ...([ROLES.ROOM_USER, ROLES.ROOM_MANAGER].includes(role) ? { roomId: room._id } : {}),
        isActive: true,
        assignedBy
    };
};
const seed = async () => {
    const uri = assertDevelopmentTarget();
    if (process.argv.includes('--reset')) {
        throw new Error('Multi-database seed cannot reset or drop databases; use a separately approved disposable installation');
    }
    await mongoose.connect(uri, { dbName: 'tamar_management', autoIndex: false, serverSelectionTimeoutMS: 8_000 });
    await prepareTopology();
    return withDatabaseContext({ systemTask: 'BOOTSTRAP' }, async () => {
    const invalidIdentity = await User.collection.findOne({ $or: [
        { personalNumber: { $not: { $type: 'string' } } }, { personalNumber: '' }
    ] }, { projection: { _id: 1 } });
    if (invalidIdentity) throw new Error('Finalize existing local identities before seeding');
    await require('../../src/infrastructure/database/requiredIndexes.js').ensureRequiredIndexes();

    const system = await upsertEntity(System, { key: DEVELOPMENT_HIERARCHY_KEYS.system }, {
        key: DEVELOPMENT_HIERARCHY_KEYS.system,
        name: 'System S1',
        description: 'Synthetic local-development system',
        isActive: true
    });
    const existingEnvironment = await Environment.findOne({
        systemId: system._id, key: DEVELOPMENT_HIERARCHY_KEYS.environment
    }).lean().exec();
    const environment = await provisionEnvironment({
        ...(existingEnvironment ? { _id: existingEnvironment._id } : {}),
        systemId: system._id,
        key: DEVELOPMENT_HIERARCHY_KEYS.environment,
        name: 'Environment E1',
        description: 'Synthetic local-development environment',
        isActive: true
    });
    const subEnvironment = await upsertEntity(SubEnvironment, {
        environmentId: environment._id,
        key: DEVELOPMENT_HIERARCHY_KEYS.subEnvironment
    }, {
        systemId: system._id,
        environmentId: environment._id,
        key: DEVELOPMENT_HIERARCHY_KEYS.subEnvironment,
        name: 'SubEnvironment SE1',
        description: 'Synthetic local-development sub-environment',
        isActive: true
    });

    const roomNames = Object.freeze({ 'room-a': 'Room A', 'room-b': 'Room B', 'room-c': 'Room C' });
    const rooms = {};
    for (const key of DEVELOPMENT_HIERARCHY_KEYS.rooms) {
        rooms[key] = await upsertEntity(Room, { subEnvironmentId: subEnvironment._id, key }, {
            systemId: system._id,
            environmentId: environment._id,
            subEnvironmentId: subEnvironment._id,
            key,
            name: roomNames[key],
            description: 'Synthetic local-development room',
            isActive: true
        });
    }

    const personalNumbers = new PersonalNumberService({
        pattern: DEVELOPMENT_PERSONAL_NUMBER_PATTERN
    });
    const users = {};
    const userRepository = new UserRepository();
    const baselineIdentities = DEVELOPMENT_IDENTITIES.filter((identity) => Boolean(identity.role));
    for (const identity of baselineIdentities) {
        const personalNumber = personalNumbers.normalize(identity.personalNumber);
        const developmentSubject = createDevelopmentSubject(identity.personalNumber);
        const snapshot = { provider: 'local-development', subject: developmentSubject,
            personalNumber, displayName: identity.displayName, email: identity.email };
        const byNumber = await userRepository.findByPersonalNumber(personalNumber, { includeIdentityProtection: true });
        const byExternal = await userRepository.findByExternalIdentity(snapshot.provider, snapshot.subject, { includeIdentityProtection: true });
        if (byNumber && byExternal && String(byNumber._id) !== String(byExternal._id)) throw new Error('Local seed identity binding conflict');
        const existing = byNumber || byExternal;
        if (existing && (existing.personalNumber !== personalNumber
            || (existing.externalIdentity?.provider && (existing.externalIdentity.provider !== snapshot.provider
                || existing.externalIdentity.subject !== snapshot.subject)))) throw new Error('Local seed identity binding conflict');
        if (existing && !existing.externalIdentity?.provider) await userRepository.bindExternalIdentity(existing._id, snapshot);
        const resolved = existing || await userRepository.findOrCreateFromIdentitySnapshot(snapshot);
        users[identity.key] = await User.findByIdAndUpdate(resolved._id, { $set: {
            displayName: identity.displayName, email: identity.email, isActive: true, lastIdentitySyncAt: new Date()
        } }, { returnDocument: 'after', runValidators: true }).select('+personalNumber');
    }

    const bootstrapAdmin = users['requested-super-admin'];
    for (const identity of baselineIdentities.filter((item) => item.role)) {
        const payload = membershipPayload({
            userId: users[identity.key]._id,
            role: identity.role,
            system,
            environment,
            subEnvironment,
            room: identity.roomKey ? rooms[identity.roomKey] : null,
            assignedBy: bootstrapAdmin._id
        });
        await OrganizationMembership.findOneAndUpdate(
            {
                userId: payload.userId,
                role: payload.role,
                scopeType: payload.scopeType,
                scopeId: payload.scopeId,
                isActive: true
            },
            { $setOnInsert: payload },
            { upsert: true, returnDocument: 'after', runValidators: true }
        );
    }

    const counts = {
        systems: await System.countDocuments({ key: DEVELOPMENT_HIERARCHY_KEYS.system }),
        environments: await Environment.countDocuments({ systemId: system._id, key: DEVELOPMENT_HIERARCHY_KEYS.environment }),
        subEnvironments: await SubEnvironment.countDocuments({ environmentId: environment._id, key: DEVELOPMENT_HIERARCHY_KEYS.subEnvironment }),
        rooms: await Room.countDocuments({ subEnvironmentId: subEnvironment._id, key: { $in: DEVELOPMENT_HIERARCHY_KEYS.rooms } }),
        users: await User.countDocuments({ 'externalIdentity.provider': 'local-development' }),
        memberships: await OrganizationMembership.countDocuments({
            userId: { $in: Object.values(users).map((user) => user._id) },
            isActive: true
        })
    };
    console.log(JSON.stringify({ event: 'local-auth.seed.completed', database: 'tamar_management', counts }));
    });
};

seed()
    .catch(() => {
        console.error(JSON.stringify({ event: 'local-auth.seed.failed', code: 'LOCAL_AUTH_SEED_FAILED', message: 'Local authentication seed failed' }));
        process.exitCode = 1;
    })
    .finally(async () => {
        if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    });
