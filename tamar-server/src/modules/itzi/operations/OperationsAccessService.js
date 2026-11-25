const { Client, Directory, Intake, Link, Routing } = require('../models.js');
const Ticket = require('../../tickets/models/Ticket.js');
const factory = require('../../../infrastructure/database/modelFactory.js');
const v = require('../validation.js');
const { assertEnabled } = require('../config.js');
const ExternalUserIdentityVerifier = require('../ExternalUserIdentityVerifier.js');
const id = value => value == null ? null : String(value);
const same = (a, b) => id(a) === id(b);
const PROFESSIONAL_SCOPES = ['professional:activity', 'professional:reports', 'professional:inquiries', 'professional:inquiries:close'];
const targetType = type => {
    const value = String(type || '').toLowerCase();
    if (!['intake', 'inquiry'].includes(value)) v.fail(400, 'INVALID_OPERATIONS_TARGET', 'Target type must be intake or inquiry');
    return value;
};
class OperationsAccessService {
    constructor({ itziService }) { this.itzi = itziService; this.resources = new WeakSet(); }
    get verifier() {
        if (!this.identityVerifier || this.identityVerifier.config !== this.itzi.config.identity) this.identityVerifier = new ExternalUserIdentityVerifier(this.itzi.config.identity);
        return this.identityVerifier;
    }
    async authenticate(token, scope, personToken) {
        if (!PROFESSIONAL_SCOPES.includes(scope)) v.fail(403, 'ITZI_SCOPE_FORBIDDEN', 'Professional scope required');
        const context = await this.itzi.authenticateClient(token, scope);
        const professionalIdentity = await this.verifier.verify(personToken, context.client, { professional: true });
        return { client: context.client, professionalIdentity, personToken };
    }
    async authenticateSupport(token) {
        const context = await this.itzi.authenticateClient(token, 'intake:reports');
        return { kind: 'SUPPORT', client: context.client };
    }
    async transaction(context, type, targetId, { scope = 'professional:activity' } = {}, callback) {
        const result = await this.itzi.transaction(async session => {
            await require('../../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            const resource = await this.professional(context, type, targetId, { scope, session });
            return this.run(resource, () => callback(resource, session));
        });
        // Do not return names/content or a successful capability after a
        // revocation that won immediately after the transaction committed.
        await this.professional(context, type, targetId, { scope });
        return result;
    }
    brand(resource) { this.resources.add(resource); return resource; }
    run(resource, callback) {
        if (!this.resources.has(resource) || !resource.linked) v.fail(403, 'OPERATIONS_RESOURCE_CONTEXT_REQUIRED', 'Authorized linked resource required');
        return factory.withDatabaseContext({ environmentIds: [...new Set([resource.storageEnvironmentId, resource.environmentId].filter(Boolean).map(id))] }, callback);
    }
    async resolve(type, targetId, { actorId, session, allowUnlinked = false } = {}) {
        type = targetType(type); targetId = v.objectId(id(targetId));
        let intake = null, ticket = null, link = null, storageEnvironmentId;
        if (type === 'intake') {
            const locator = await Directory.findOne({ intakeRequestId: targetId }).session(session || null).lean();
            if (!locator) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The linked resource was not found');
            intake = await Intake.findOne({ _id: targetId, environmentId: locator.environmentId }).session(session || null).lean();
            if (!intake) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The linked resource was not found');
            storageEnvironmentId = intake.environmentId;
            if (intake.linkedInquiryId) ticket = await Ticket.findById(intake.linkedInquiryId).session(session || null).lean();
            if (intake.linkedInquiryId && !ticket) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The linked inquiry was not found');
            if (actorId && !ticket) await this.itzi.locate(actorId, targetId, session);
        } else {
            ticket = await Ticket.findById(targetId).session(session || null).lean();
            if (!ticket) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The inquiry was not found');
            storageEnvironmentId = ticket.storageEnvironmentId;
        }
        if (ticket && actorId) {
            const access = await this.itzi.ticketService.authorizationService.resolveAccess(actorId, { session });
            if (!this.itzi.ticketService.authorizationService.canView(access, ticket)) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The inquiry was not found');
        }
        if (ticket) {
            const directory = await factory.getDirectoryCollection().findOne({ _id: ticket._id }, session ? { session } : {});
            storageEnvironmentId ||= directory?.storageEnvironmentId;
            if (!storageEnvironmentId) v.fail(503, 'OPERATIONS_RESOURCE_UNAVAILABLE', 'Canonical inquiry storage is unavailable');
            await factory.withDatabaseContext({ environmentIds: [id(storageEnvironmentId)] }, async () => {
                link = await Link.findOne({ ticketId: ticket._id, environmentId: storageEnvironmentId }).session(session || null).lean();
                if (link?.source === 'ITZI' && !intake) intake = await Intake.findOne({ _id: link.intakeRequestId, environmentId: storageEnvironmentId }).session(session || null).lean();
            });
            if ((!link || (link.source === 'MANUAL' && (!link.isPublic || link.revokedAt))) && !allowUnlinked) return this.brand({ type, id: id(targetId), linked: false });
            if (link?.source === 'ITZI' && !intake) v.fail(503, 'OPERATIONS_RESOURCE_UNAVAILABLE', 'Original intake is unavailable');
        }
        return this.brand({ type, id: id(targetId), linked: true,
            resourceId: intake ? `intake:${id(intake._id)}` : `manual:${id(ticket._id)}`,
            storageEnvironmentId: id(storageEnvironmentId), environmentId: id(ticket?.environmentId || intake.environmentId),
            systemId: id(ticket?.systemId || intake.systemId), roomId: id(ticket?.currentRoomId || intake.roomId),
            visibleRoomIds: (ticket?.visibleRoomIds || (intake?.roomId ? [intake.roomId] : [])).map(id),
            intake, ticket, link });
    }
    async internal(actorId, type, targetId, { session } = {}) {
        return factory.withActorDatabaseContext(actorId, async () => {
            try { return await this.resolve(type, targetId, { actorId, session }); }
            catch (error) { if ([403, 404].includes(error.statusCode)) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The linked resource was not found'); throw error; }
        }, { session });
    }
    async operational(resource, session) {
        try {
            await this.itzi.organization.integrityService.resolveEnvironment(resource.storageEnvironmentId, { requireOperational: true, session });
            if (resource.roomId) await this.itzi.organization.integrityService.resolveRoom(resource.roomId, { environmentId: resource.environmentId, requireOperational: true, session });
        } catch (error) {
            if (error.code === 'ORGANIZATION_SCOPE_INACTIVE') v.fail(403, 'OPERATIONS_SCOPE_INACTIVE', 'The resource is in an inactive scope');
            throw error;
        }
    }
    async targetFence(resource, session) {
        if (!session) return;
        if (resource.ticket) {
            const result = await factory.getDirectoryCollection().updateOne({ _id: resource.ticket._id, version: resource.ticket.version,
                currentEnvironmentId: resource.ticket.environmentId, currentRoomId: resource.ticket.currentRoomId }, { $inc: { operationsFence: 1 } }, { session });
            if (result.modifiedCount !== 1) v.fail(409, 'OPERATIONS_TARGET_CHANGED', 'The inquiry changed; reload its current permissions');
        } else if (resource.intake) {
            const result = await Routing.updateOne({ _id: resource.intake.environmentId, environmentId: resource.intake.environmentId }, { $inc: { fence: 1 } }, { session, timestamps: false });
            if (result.modifiedCount !== 1) v.fail(409, 'OPERATIONS_TARGET_CHANGED', 'The intake routing changed');
        }
    }
    reportCapabilities(resource, authorized = true, support = false) {
        const open = resource.ticket?.status === 'OPEN', pending = !resource.ticket && resource.intake?.status === 'PENDING';
        resource.canWrite = { ISSUE_REPORT: Boolean(authorized && (open || pending)), TREATMENT_REPORT: Boolean(authorized && open && !support) };
        resource.allowedReportKinds = support ? ['ISSUE_REPORT'] : ['ISSUE_REPORT', 'TREATMENT_REPORT'];
        return resource;
    }
    async internalReport(actorId, type, targetId, { session } = {}) {
        return factory.withActorDatabaseContext(actorId, async () => {
            const resource = await this.resolve(type, targetId, { actorId, session, allowUnlinked: true });
            let authorized = true;
            if (resource.ticket) {
                const auth = this.itzi.ticketService.authorizationService;
                const access = await auth.resolveAccess(actorId, { session });
                authorized = auth.canAccessCurrentRoom(access, resource.ticket);
            }
            try { await this.operational(resource, session); }
            catch (error) { if (![400, 403, 404].includes(error.statusCode)) throw error; authorized = false; }
            resource.canManageReports = authorized;
            return this.reportCapabilities(resource, authorized);
        }, { session });
    }
    async support(context, type, targetId, { session } = {}) {
        assertEnabled(this.itzi.config);
        if (context?.kind !== 'SUPPORT' || targetType(type) !== 'intake') v.fail(403, 'SUPPORT_REPORT_FORBIDDEN', 'Support may only access its own intake issue report');
        const client = await Client.findOne({ _id: context.client?._id, active: true, scopes: 'intake:reports' }).session(session || null).lean();
        if (!client || client.version !== context.client.version) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Integration permission changed');
        require('../credentialExpiry.js').assertCredentialNotExpired(client);
        const locator = await Directory.findOne({ intakeRequestId: v.objectId(id(targetId)), integrationClientId: client._id }).session(session || null).lean();
        if (!locator) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The intake was not found');
        const permitted = client.environmentIds.map(id);
        if (!permitted.includes(id(locator.environmentId))) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The intake was not found');
        return factory.withDatabaseContext({ environmentIds: permitted }, async () => {
            const resource = await this.resolve(type, targetId, { session });
            if (!resource.linked || !same(resource.intake?.integrationClientId, client._id)
                || ![resource.storageEnvironmentId, resource.environmentId].every(value => permitted.includes(id(value)))) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The intake was not found');
            await this.operational(resource, session);
            await this.targetFence(resource, session);
            if (session) {
                const fenced = await Client.updateOne({ _id: client._id, active: true, version: client.version, scopes: 'intake:reports',
                    environmentIds: { $all: [resource.storageEnvironmentId, resource.environmentId] } }, { $inc: { operationFence: 1 } }, { session, timestamps: false });
                if (fenced.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Integration permission changed');
            }
            resource.integrationClient = client;
            return this.reportCapabilities(resource, true, true);
        });
    }
    async reportWriter(context, type, targetId, { session } = {}) {
        let resource;
        if (context?.kind === 'INTERNAL') {
            resource = await this.internalReport(context.actorId, type, targetId, { session });
            if (!resource.canManageReports) v.fail(403, 'REPORT_WRITE_FORBIDDEN', 'Current room editing or intake review authority is required');
            await this.targetFence(resource, session);
            resource.writeActorKey = `user:${id(context.actorId)}`;
            resource.uploadedBy = { source: 'TAMAR', userId: context.actorId };
        } else {
            resource = context?.kind === 'SUPPORT' ? await this.support(context, type, targetId, { session })
                : this.reportCapabilities(await this.professional(context, type, targetId, { scope: 'professional:reports', session }));
            resource.writeActorKey = `integration:${id(resource.integrationClient._id)}`;
            resource.uploadedBy = { source: context?.kind === 'SUPPORT' ? 'SUPPORT' : 'OPERATIONS', integrationClientId: resource.integrationClient._id,
                ...(resource.professionalIdentity ? { identityKey: resource.professionalIdentity.key } : {}) };
        }
        return resource;
    }
    async reportTransaction(context, type, targetId, callback) {
        const result = await this.itzi.transaction(async session => {
            await require('../../users/services/UserLifecycleService.js').lockUserLifecycle(session);
            const resource = await this.reportWriter(context, type, targetId, { session });
            return this.run(resource, () => callback(resource, session));
        });
        await this.reportWriter(context, type, targetId);
        return result;
    }
    async internalMany(actorId, targets) {
        if (!Array.isArray(targets) || targets.length > 100) v.fail(400, 'INVALID_OPERATIONS_TARGETS', 'Provide at most 100 targets');
        const unique = new Set(), resources = [];
        for (const target of targets) {
            v.keys(target, ['type', 'id']); const type = targetType(target.type), key = `${type}:${v.objectId(target.id)}`;
            if (unique.has(key)) continue; unique.add(key);
            try { resources.push(await this.internal(actorId, type, target.id)); }
            catch (error) { if (![403, 404].includes(error.statusCode)) throw error; }
        }
        return resources;
    }
    async professionalAuthority(context, scope, { session } = {}) {
        assertEnabled(this.itzi.config);
        if (!this.itzi.config.identity) v.fail(503, 'ITZI_IDENTITY_NOT_CONFIGURED', 'External user identity is not configured');
        if (!context?.professionalIdentity?.professional || !PROFESSIONAL_SCOPES.includes(scope)) v.fail(403, 'ITZI_PROFESSIONAL_REQUIRED', 'Verified professional access is required');
        const scopes = scope === 'professional:inquiries:close' ? { $all: ['professional:inquiries', scope] } : scope;
        const client = await Client.findOne({ _id: context.client._id, active: true, scopes }).session(session || null).lean();
        if (!client || (context.personToken && client.version !== context.client.version)) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Integration permission changed');
        require('../credentialExpiry.js').assertCredentialNotExpired(client);
        const identity = context.personToken ? await this.verifier.verify(context.personToken, client, { session, professional: true }) : context.professionalIdentity;
        if (identity.authorityFingerprint !== ExternalUserIdentityVerifier.authorityFingerprint(this.itzi.config.identity)) v.fail(403, 'ITZI_IDENTITY_REVOKED', 'The professional identity authority changed');
        if (identity.key !== context.professionalIdentity.key) v.fail(403, 'ITZI_IDENTITY_REVOKED', 'The professional identity changed');
        await this.verifier.assertCurrent(identity, client, { session });
        const permitted = client.environmentIds.map(id).filter(value => identity.environmentIds.includes(value));
        return { client, identity, permitted, scopes };
    }
    async professional(context, type, targetId, { scope = 'professional:activity', session, requireOperational = true } = {}) {
        const { client, identity, permitted, scopes } = await this.professionalAuthority(context, scope, { session });
        return factory.withDatabaseContext({ environmentIds: permitted }, async () => {
            const resource = await this.resolve(type, targetId, { session });
            if (!resource.linked || ![resource.storageEnvironmentId, resource.environmentId].every(value => permitted.includes(id(value)))) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The linked resource was not found');
            if (scope.startsWith('professional:inquiries') && identity.userId && resource.ticket) {
                const authorization = this.itzi.ticketService.authorizationService;
                const local = await authorization.resolveAccess(identity.userId, { session });
                if (!authorization.canView(local, resource.ticket) || !authorization.canAccessCurrentRoom(local, resource.ticket)) v.fail(404, 'OPERATIONS_RESOURCE_NOT_FOUND', 'The inquiry was not found');
                resource.localCanClose = authorization.canClose(local, resource.ticket);
            }
            try {
                await this.itzi.organization.integrityService.resolveEnvironment(resource.storageEnvironmentId, { requireOperational, session });
                if (resource.roomId) await this.itzi.organization.integrityService.resolveRoom(resource.roomId, { environmentId: resource.environmentId, requireOperational, session });
            } catch (error) {
                if (error.code === 'ORGANIZATION_SCOPE_INACTIVE') v.fail(403, 'OPERATIONS_SCOPE_INACTIVE', 'The linked resource is in an inactive scope');
                throw error;
            }
            if (session) {
                if (resource.ticket) {
                    // Ticket mutations replace this directory row in their
                    // transaction. Fence here rather than modifying Ticket,
                    // its version, updatedAt, history, SLA or close receipt.
                    const targetFence = await factory.getDirectoryCollection().updateOne({ _id: resource.ticket._id,
                        version: resource.ticket.version, currentEnvironmentId: resource.ticket.environmentId,
                        currentRoomId: resource.ticket.currentRoomId }, { $inc: { operationsFence: 1 } }, { session });
                    if (targetFence.modifiedCount !== 1) v.fail(409, 'OPERATIONS_TARGET_CHANGED', 'The inquiry changed; reload its current permissions');
                } else if (resource.intake) {
                    // Approval and destination changes already fence this row.
                    const targetFence = await Routing.updateOne({ _id: resource.intake.environmentId, environmentId: resource.intake.environmentId }, { $inc: { fence: 1 } }, { session, timestamps: false });
                    if (targetFence.modifiedCount !== 1) v.fail(409, 'OPERATIONS_TARGET_CHANGED', 'The intake routing changed');
                }
                const fenced = await Client.updateOne({ _id: client._id, version: client.version, active: true, scopes,
                    revokedIdentityKeys: { $ne: identity.key }, environmentIds: { $all: [resource.storageEnvironmentId, resource.environmentId] } }, { $inc: { operationFence: 1 } }, { session, timestamps: false });
                if (fenced.modifiedCount !== 1) v.fail(403, 'ITZI_CLIENT_ACCESS_CHANGED', 'Integration permission changed');
            }
            resource.professionalIdentity = identity; resource.integrationClient = client;
            return resource;
        });
    }
    async forSweep(row) {
        return factory.withDatabaseContext({ systemTask: 'ITZI_OPERATIONS_WORKER' }, async () => {
            try { const resource = await this.resolve(row.type, row.targetId); if (resource.linked) return resource; }
            catch (error) { if (![403, 404, 409, 503].includes(error.statusCode)) throw error; }
            // The binding may have been revoked or the target removed. Preserve
            // its storage address solely to terminate previously live sessions.
            return this.brand({ linked: true, resourceId: row.resourceId, type: row.type, id: id(row.targetId), storageEnvironmentId: id(row.environmentId), environmentId: id(row.environmentId), systemId: id(row.systemId), roomId: null });
        });
    }
}
module.exports = OperationsAccessService;
module.exports.targetType = targetType;
