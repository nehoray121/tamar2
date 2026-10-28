const mongoose = require('mongoose');
const System = require('../../modules/organization/models/System.js');
const Environment = require('../../modules/organization/models/Environment.js');
const User = require('../../modules/users/models/User.js');
const Membership = require('../../modules/memberships/models/OrganizationMembership.js');
const UserRepository = require('../../modules/users/repositories/UserRepository.js');
const { createDevelopmentSubject, normalizeDevelopmentPersonalNumber } = require('../../../scripts/local-auth/identity.js');
const { connectionFor, prepareTopology, provisionEnvironment, withDatabaseContext } = require('../database/modelFactory.js');
const { environmentDatabaseName, getIndexContracts } = require('../database/topology.js');

// Explicit local installation bootstrap. Normal application startup never calls
// this service. It has no reset, migration, or deletion operation.
class LocalInstallationBootstrapService {
    constructor(source) {
        if (source.NODE_ENV !== 'development' || source.TAMAR_AUTH_MODE !== 'local-personal-number'
            || source.SSO_PROVIDER_KEY !== 'local-development' || source.MONGODB_DATABASE !== 'tamar_management') {
            throw new Error('Local bootstrap requires the normal local identity provider and central topology');
        }
        const number = source.TAMAR_BOOTSTRAP_PERSONAL_NUMBER;
        if (!number || normalizeDevelopmentPersonalNumber(number) !== number) throw new Error('Exact String personal number required');
        const id = name => {
            if (!/^[a-f0-9]{24}$/.test(source[name] || '')) throw new Error('Stable ObjectId required: ' + name);
            return new mongoose.Types.ObjectId(source[name]);
        };
        this.system = { _id: id('TAMAR_BOOTSTRAP_SYSTEM_ID'), key: source.TAMAR_BOOTSTRAP_SYSTEM_KEY,
            name: source.TAMAR_BOOTSTRAP_SYSTEM_NAME, isActive: true };
        this.environment = { _id: id('TAMAR_BOOTSTRAP_ENVIRONMENT_ID'), systemId: this.system._id,
            key: source.TAMAR_BOOTSTRAP_ENVIRONMENT_KEY, name: source.TAMAR_BOOTSTRAP_ENVIRONMENT_NAME, isActive: true };
        this.identity = { personalNumber: number, displayName: source.TAMAR_BOOTSTRAP_DISPLAY_NAME,
            provider: 'local-development', subject: createDevelopmentSubject(number) };
    }

    async preflight() {
        if (!this.identity.displayName?.trim()) throw new Error('Initial administrator display name required');
        await new System(this.system).validate();
        await new Environment({ ...this.environment, databaseName: environmentDatabaseName(this.environment._id, this.environment.name),
            connectionKey: 'primary', provisioningState: 'READY', schemaVersion: 1 }).validate();
        await new User({ ...this.identity, externalIdentity: { provider: this.identity.provider, subject: this.identity.subject } }).validate();
        await new Membership({ userId: new mongoose.Types.ObjectId(), role: 'SUPER_ADMIN', scopeType: 'SYSTEM',
            scopeId: this.system._id, systemId: this.system._id, isActive: true }).validate();
        for (const scope of ['users', 'management', 'environment']) getIndexContracts(scope);
        return { systemId: String(this.system._id), environmentId: String(this.environment._id),
            environmentDatabase: environmentDatabaseName(this.environment._id, this.environment.name) };
    }

    async initialize() {
        await this.preflight();
        await prepareTopology();
        return withDatabaseContext({ systemTask: 'BOOTSTRAP' }, async () => {
            const users = new UserRepository();
            const session = await mongoose.startSession();
            let user;
            try {
                await session.withTransaction(async () => {
                    if (await User.countDocuments({ personalNumber: { $ne: this.identity.personalNumber } }).session(session)
                        || await System.countDocuments({ _id: { $ne: this.system._id } }).session(session)
                        || await Environment.countDocuments({ _id: { $ne: this.environment._id } }).session(session)) {
                        throw new Error('Bootstrap refuses to adopt another installation');
                    }
                    const existingSystem = await System.findById(this.system._id).session(session);
                    if (existingSystem && (existingSystem.key !== this.system.key || !existingSystem.isActive || existingSystem.archivedAt)) {
                        throw new Error('Initial System conflicts with bootstrap configuration');
                    }
                    if (!existingSystem) await System.create([this.system], { session });
                    user = await users.findOrCreateFromIdentitySnapshot(this.identity, { session });
                    if (!user.isActive) throw new Error('Bootstrap cannot reactivate an account');
                    const existingMembership = await Membership.findOne({ userId: user._id, role: 'SUPER_ADMIN',
                        scopeType: 'SYSTEM', scopeId: this.system._id, isActive: true }).session(session);
                    const audit = connectionFor('management').collection('auditEvents');
                    const auditId = 'local-bootstrap:' + this.system._id;
                    const receipt = await audit.findOne({ _id: auditId }, { session });
                    if (receipt && !existingMembership) throw new Error('Bootstrap cannot restore a revoked administrative grant');
                    if (!existingMembership) await Membership.create([{ userId: user._id, role: 'SUPER_ADMIN',
                        scopeType: 'SYSTEM', scopeId: this.system._id, systemId: this.system._id, isActive: true }], { session });
                    await audit.updateOne({ _id: auditId }, { $setOnInsert: {
                        action: 'LOCAL_INSTALLATION_BOOTSTRAPPED', eventType: 'LOCAL_INSTALLATION_BOOTSTRAPPED',
                        entityType: 'SYSTEM', entityId: this.system._id, systemId: this.system._id,
                        actorUserId: null, initialAdministratorId: user._id,
                        source: 'explicit-local-operator-bootstrap', createdAt: new Date()
                    } }, { upsert: true, session });
                });
            } finally { await session.endSession(); }
            const environment = await provisionEnvironment({ ...this.environment, createdBy: user._id });
            return { ...await this.preflight(), environmentDatabase: environment.databaseName, administratorId: String(user._id), role: 'SUPER_ADMIN',
                provisioningState: environment.provisioningState };
        });
    }
}

module.exports = LocalInstallationBootstrapService;
