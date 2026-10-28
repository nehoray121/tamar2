const { superAdminSystemIds } = require('../../../shared/auth/policy/authority.js');
const mongoose = require('mongoose');
const AppError = require('../../../shared/errors/AppError.js');
const User = require('../models/User.js');
const OrganizationMembership = require('../../memberships/models/OrganizationMembership.js');
const System = require('../../organization/models/System.js');
const Environment = require('../../organization/models/Environment.js');
const { EMAIL_DOMAINS, environmentEmailSettingsDto, canManageEnvironmentEmailSettings } = require('../../organization/domain/environmentEmailSettings.js');
const SubEnvironment = require('../../organization/models/SubEnvironment.js');
const Room = require('../../organization/models/Room.js');
const { withUserLifecycleTransaction } = require('./UserLifecycleService.js');
const UserDeletionService = require('./UserDeletionService.js');
const { normalizePersonalNumberSearch } = require('./personalNumberSearch.js');
const { sessionReads } = require('../../../infrastructure/database/sessionReads.js');
const {
    ROLES,
    ROLE_AUTHORITY,
    ROLE_SCOPE_TYPES
} = require('../../../shared/auth/policy/constants.js');

const ROLE_LABELS = Object.freeze({
    [ROLES.SUPER_ADMIN]: 'מנהל־על',
    [ROLES.ENVIRONMENT_ADMIN]: 'מנהל סביבה',
    [ROLES.SYSTEM_ADMIN]: 'מנהל תת־סביבה',
    [ROLES.ROOM_MANAGER]: 'מנהל חדר',
    [ROLES.ROOM_USER]: 'משתמש בחדר'
});

const objectId = (value) => new mongoose.Types.ObjectId(String(value));
const escapedRegex = (value) => String(value).replace(
    /[.*+?^${}()|[\]\\]/g,
    '\\$&'
);
const sameId = (left, right) => String(left ?? '') === String(right ?? '');

class UserManagementService {
    constructor(dependencies) {
        Object.assign(this, dependencies);
    }

    async actorAccess(actorUserId, options = {}) {
        const access = await this.scopeResolver.resolveEffectiveAccess(actorUserId, options);
        const managerRoles = [
            ROLES.SUPER_ADMIN,
            ROLES.ENVIRONMENT_ADMIN,
            ROLES.SYSTEM_ADMIN,
            ROLES.ROOM_MANAGER
        ];
        const canManage = access.global || access.memberships.some(
            (membership) => managerRoles.includes(membership.role)
        );
        if (!access.isActive || !canManage) {
            throw new AppError({
                statusCode: 403,
                code: 'USER_MANAGEMENT_FORBIDDEN',
                message: 'User management is outside the authenticated authority'
            });
        }
        return access;
    }

    membershipVisibility(access) {
        if (access.global) return { isActive: true };
        const clauses = [];
        const superSystems = access.memberships
            .filter((item) => item.role === ROLES.SUPER_ADMIN)
            .map((item) => item.systemId);
        const adminEnvironments = access.memberships
            .filter((item) => item.role === ROLES.ENVIRONMENT_ADMIN)
            .map((item) => item.environmentId);
        const adminSubEnvironments = access.memberships
            .filter((item) => item.role === ROLES.SYSTEM_ADMIN)
            .map((item) => item.subEnvironmentId);
        const managedRooms = access.memberships
            .filter((item) => item.role === ROLES.ROOM_MANAGER)
            .map((item) => item.roomId);

        if (superSystems.length) {
            clauses.push({ systemId: { $in: superSystems } });
        }
        if (adminEnvironments.length) {
            clauses.push({
                environmentId: { $in: adminEnvironments },
                role: { $in: [ROLES.ROOM_MANAGER, ROLES.ROOM_USER] }
            });
        }
        if (adminSubEnvironments.length) {
            clauses.push({
                subEnvironmentId: { $in: adminSubEnvironments },
                role: { $in: [ROLES.ROOM_MANAGER, ROLES.ROOM_USER] }
            });
        }
        if (managedRooms.length) {
            clauses.push({
                roomId: { $in: managedRooms },
                role: ROLES.ROOM_USER
            });
        }

        return clauses.length
            ? { isActive: true, $or: clauses }
            : { _id: null };
    }

    actorManagementPolicy(access) {
        const actorRoles = [
            ...new Set(access.memberships.map((item) => item.role))
        ];
        const elevatedManager = (
            access.global
            || actorRoles.includes(ROLES.SUPER_ADMIN)
            || actorRoles.includes(ROLES.ENVIRONMENT_ADMIN)
            || actorRoles.includes(ROLES.SYSTEM_ADMIN)
        );

        return {
            actorRoles,
            canCreateUsers: true,
            canManageMemberships: true,
            canEditUserProfile: elevatedManager,
            canSetUserActive: elevatedManager,
            canDeleteUsers: true,
            roomManagerOnly: (
                !access.global
                && actorRoles.length > 0
                && actorRoles.every((role) => role === ROLES.ROOM_MANAGER)
            )
        };
    }

    visibleMembershipQuery(access, userIds) {
        return {
            userId: { $in: userIds.map(objectId) },
            ...this.membershipVisibility(access)
        };
    }

    async contextForMemberships(memberships, { session } = {}) {
        const unique = (values) => [
            ...new Set(values.filter(Boolean).map(String))
        ].map(objectId);

        const [systems, environments, subEnvironments, rooms] = await sessionReads([
            () => System.find({
                _id: { $in: unique(memberships.map((item) => item.systemId)) }
            }).select('_id name').session(session || null).lean().exec(),
            () => Environment.find({
                _id: { $in: unique(memberships.map((item) => item.environmentId)) }
            }).select('_id name').session(session || null).lean().exec(),
            () => SubEnvironment.find({
                _id: {
                    $in: unique(memberships.map((item) => item.subEnvironmentId))
                }
            }).select('_id name').session(session || null).lean().exec(),
            () => Room.find({
                _id: { $in: unique(memberships.map((item) => item.roomId)) }
            }).select('_id name').session(session || null).lean().exec()
        ], { session });

        const map = (items) => new Map(
            items.map((item) => [String(item._id), item.name])
        );

        return {
            systems: map(systems),
            environments: map(environments),
            subEnvironments: map(subEnvironments),
            rooms: map(rooms)
        };
    }

    membershipDto(membership, context) {
        const names = [
            context.systems.get(String(membership.systemId)),
            context.environments.get(String(membership.environmentId)),
            context.subEnvironments.get(String(membership.subEnvironmentId)),
            context.rooms.get(String(membership.roomId))
        ].filter(Boolean);

        return {
            id: String(membership._id),
            role: membership.role,
            roleLabel: ROLE_LABELS[membership.role],
            scopeType: membership.scopeType,
            scopeId: String(membership.scopeId),
            systemId: String(membership.systemId),
            environmentId: membership.environmentId
                ? String(membership.environmentId)
                : null,
            subEnvironmentId: membership.subEnvironmentId
                ? String(membership.subEnvironmentId)
                : null,
            roomId: membership.roomId ? String(membership.roomId) : null,
            scopeLabel: names.join(' / '),
            createdAt: membership.createdAt
        };
    }

    userDto(user, memberships, context) {
        const ordered = [...memberships].sort((left, right) => (
            (ROLE_AUTHORITY[right.role] || 0)
            - (ROLE_AUTHORITY[left.role] || 0)
            || new Date(left.createdAt) - new Date(right.createdAt)
        ));
        const membershipDtos = ordered.map(
            (membership) => this.membershipDto(membership, context)
        );
        const primary = membershipDtos[0] || null;

        return {
            id: String(user._id),
            displayName: user.displayName,
            email: user.email || null,
            personalNumber: user.personalNumber || null,
            personalNumberMasked: this.personalNumberService.mask(
                user.personalNumber
            ),
            isActive: Boolean(user.isActive),
            version: Number(user.__v) || 0,
            lastLoginAt: user.lastLoginAt || null,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
            primaryRole: primary?.role || null,
            primaryScope: primary,
            memberships: membershipDtos,
            assignments: membershipDtos.slice(1),
            history: membershipDtos.map((membership) => ({
                id: membership.id,
                text: `${membership.roleLabel} · ${membership.scopeLabel}`,
                time: membership.createdAt
            }))
        };
    }

    async loadUsersAndMemberships(userIds, access, { session } = {}) {
        const membershipQuery = access
            ? this.visibleMembershipQuery(access, userIds)
            : {
                userId: { $in: userIds },
                isActive: true
            };

        const [users, memberships] = await sessionReads([
            () => User.find({ _id: { $in: userIds } })
                .select('+personalNumber')
                .session(session || null)
                .lean()
                .exec(),
            () => OrganizationMembership.find(membershipQuery)
                .sort({ createdAt: 1 })
                .session(session || null)
                .lean()
                .exec()
        ], { session });

        const context = await this.contextForMemberships(memberships, { session });
        const byUser = new Map();
        memberships.forEach((membership) => {
            const key = String(membership.userId);
            byUser.set(key, [...(byUser.get(key) || []), membership]);
        });

        return users.map((user) => this.userDto(
            user,
            byUser.get(String(user._id)) || [],
            context
        ));
    }

    async publishPermissions(user, { refreshAccess = true } = {}) {
        try {
            if (refreshAccess) await this.realtimePublisher?.refreshUserAccess?.(user.id);
            this.realtimePublisher?.userPermissionsUpdated?.(user);
        } catch {
            // Realtime must never roll back a successful authorization mutation.
        }
        return user;
    }

    async list(
        actorUserId,
        { search = '', status = 'ALL', role, primaryRole, page = 1, limit = 25,
            environmentId, subEnvironmentId, roomId, includeSummary = false } = {}
    ) {
        const access = await this.actorAccess(actorUserId);
        const selectedScope = Object.fromEntries(Object.entries({ environmentId, subEnvironmentId, roomId }).filter(([, value]) => value));
        const scoped = Object.keys(selectedScope).length > 0;
        let scopeMatch;
        if (scoped) {
            // Validate supplied parents together, then intersect selection with
            // the actor's authority on the SAME membership (not separate IDs).
            const lineage = roomId
                ? await this.organizationIntegrityService.resolveRoom(roomId, { environmentId, subEnvironmentId, requireOperational: true })
                : subEnvironmentId
                    ? await this.organizationIntegrityService.resolveSubEnvironment(subEnvironmentId, { environmentId, requireOperational: true })
                    : await this.organizationIntegrityService.resolveEnvironment(environmentId, { requireOperational: true });
            for (const [field, allowed] of [['environmentId', access.environmentIds], ['subEnvironmentId', access.subEnvironmentIds], ['roomId', access.roomIds]]) {
                if (selectedScope[field] && !access.global && !allowed.some((value) => sameId(value, selectedScope[field]))) {
                    throw new AppError({ statusCode: 403, code: 'USER_MANAGEMENT_SCOPE_FORBIDDEN', message: 'Requested user scope is outside the authenticated authority' });
                }
            }
            // Users assigned below the selection and administrators assigned
            // above it are applicable. Unrelated assignments do not affect the
            // displayed primary role or make a user match this selection.
            const systemId = lineage.system._id;
            const applicable = [{ scopeType: 'SYSTEM', scopeId: systemId, systemId }];
            if (roomId) {
                applicable.push({ scopeType: 'ROOM', scopeId: lineage.room._id, roomId: lineage.room._id,
                    subEnvironmentId: lineage.subEnvironment._id, environmentId: lineage.environment._id, systemId });
                applicable.push({ scopeType: 'SUB_ENVIRONMENT', scopeId: lineage.subEnvironment._id,
                    subEnvironmentId: lineage.subEnvironment._id, environmentId: lineage.environment._id, systemId });
            } else if (subEnvironmentId) {
                applicable.push({ subEnvironmentId: lineage.subEnvironment._id, environmentId: lineage.environment._id, systemId });
            } else {
                applicable.push({ environmentId: lineage.environment._id, systemId });
            }
            if (roomId || subEnvironmentId) applicable.push({ scopeType: 'ENVIRONMENT', scopeId: lineage.environment._id,
                environmentId: lineage.environment._id, systemId });
            scopeMatch = { $or: applicable };
        }
        const visibleMemberships = scoped
            ? { $and: [this.membershipVisibility(access), scopeMatch] }
            : this.membershipVisibility(access);
        const membershipQuery = role ? { $and: [visibleMemberships, { role }] } : visibleMemberships;

        let visibleIds = access.global && !role && !scoped
            ? await User.distinct('_id').exec()
            : await OrganizationMembership.distinct('userId', membershipQuery).exec();
        if (primaryRole) {
            // Match the highest-authority visible membership used by userDto,
            // before both pagination and totals. Hidden memberships grant no
            // visibility and cannot change this actor's displayed primary role.
            const higherRoles = Object.keys(ROLE_AUTHORITY).filter(
                (candidate) => ROLE_AUTHORITY[candidate] > ROLE_AUTHORITY[primaryRole]
            );
            const [matchingIds, higherIds] = await Promise.all([
                OrganizationMembership.distinct('userId', {
                    $and: [visibleMemberships, { role: primaryRole }]
                }).exec(),
                OrganizationMembership.distinct('userId', {
                    $and: [visibleMemberships, { role: { $in: higherRoles } }]
                }).exec()
            ]);
            const matching = new Set(matchingIds.map(String));
            const higher = new Set(higherIds.map(String));
            visibleIds = visibleIds.filter((id) => matching.has(String(id)) && !higher.has(String(id)));
        }
        const userQuery = { _id: { $in: visibleIds } };

        if (status !== 'ALL') userQuery.isActive = status === 'ACTIVE';
        if (search) {
            const regex = new RegExp(escapedRegex(search), 'iu');
            userQuery.$or = [
                { displayName: regex },
                { email: regex },
                // Search normalization is independent from creation/auth format.
                // Matching never rewrites the stored canonical identifier.
                { personalNumber: normalizePersonalNumberSearch(search) }
            ];
        }

        const [users, totalItems] = await Promise.all([
            User.find(userQuery)
                .select('+personalNumber')
                .sort({ displayName: 1, _id: 1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean()
                .exec(),
            User.countDocuments(userQuery).exec()
        ]);

        const ids = users.map((user) => user._id);
        const memberships = await OrganizationMembership.find(
            { $and: [visibleMemberships, { userId: { $in: ids } }] }
        ).sort({ createdAt: 1 }).lean().exec();

        const context = await this.contextForMemberships(memberships);
        const byUser = new Map();
        memberships.forEach((membership) => {
            const key = String(membership.userId);
            byUser.set(key, [...(byUser.get(key) || []), membership]);
        });

        let summary;
        if (includeSummary) {
            // Counts use the complete filtered result, never the bounded page.
            const [assignedIds, managerIds] = await Promise.all([
                OrganizationMembership.distinct('userId', visibleMemberships).exec(),
                OrganizationMembership.distinct('userId', { $and: [visibleMemberships, { role: { $in: [
                    ROLES.SUPER_ADMIN, ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN, ROLES.ROOM_MANAGER
                ] } }] }).exec()
            ]);
            const [active, unassigned, managers] = await Promise.all([
                User.countDocuments({ $and: [userQuery, { isActive: true }] }).exec(),
                User.countDocuments({ $and: [userQuery, { _id: { $nin: assignedIds } }] }).exec(),
                User.countDocuments({ $and: [userQuery, { _id: { $in: managerIds } }] }).exec()
            ]);
            summary = { total: totalItems, active, unassigned, managers };
        }
        return {
            ...(summary ? { summary } : {}),
            items: users.map((user) => this.userDto(
                user,
                byUser.get(String(user._id)) || [],
                context
            )),
            pagination: {
                page,
                limit,
                totalItems,
                totalPages: Math.ceil(totalItems / limit),
                hasNext: page * limit < totalItems,
                hasPrevious: page > 1
            }
        };
    }

    async get(actorUserId, targetUserId, { session } = {}) {
        const access = await this.actorAccess(actorUserId, { session });
        const visibleIds = await OrganizationMembership
            .distinct('userId', this.membershipVisibility(access))
            .session(session || null)
            .exec();

        if (!access.global && !visibleIds.some((id) => sameId(id, targetUserId))) {
            throw new AppError({
                statusCode: 404,
                code: 'USER_NOT_FOUND',
                message: 'User was not found'
            });
        }

        const [result] = await this.loadUsersAndMemberships(
            [objectId(targetUserId)],
            access,
            { session }
        );
        if (!result) {
            throw new AppError({
                statusCode: 404,
                code: 'USER_NOT_FOUND',
                message: 'User was not found'
            });
        }
        return result;
    }

    async creationEmail(personalNumber, inputEmail, canonicalScope, { session } = {}) {
        // An explicit empty or manual address is intentional. Defaults apply only
        // to a new account with an omitted address and a validated environment.
        if (inputEmail !== undefined) return inputEmail || undefined;
        if (!canonicalScope?.environmentId || !canonicalScope.systemId) return undefined;
        const environment = await Environment.findOne({
            _id: canonicalScope.environmentId,
            systemId: canonicalScope.systemId,
            isActive: true,
            archivedAt: null,
            provisioningState: 'READY'
        }).select('emailSettings').session(session || null).lean().exec();
        const domain = environment?.emailSettings?.defaultEmailDomain;
        return EMAIL_DOMAINS.includes(domain) ? `${personalNumber}@${domain}` : undefined;
    }

    async create(actorUserId, input) {
        await this.actorAccess(actorUserId);
        let personalNumber;
        const invalidTargetNumber = () => new AppError({ statusCode: 422, code: 'USER_PERSONAL_NUMBER_INVALID',
            message: 'המספר האישי אינו תואם לפורמט המותר.',
            fieldErrors: { personalNumber: 'יש להזין מספר אישי בפורמט המותר, ללא שינוי במספר הספרות.' } });
        if (typeof input.personalNumber !== 'string') throw invalidTargetNumber();
        this.personalNumberService.pattern.lastIndex = 0;
        if (!this.personalNumberService.pattern.test(input.personalNumber)
            || input.personalNumber !== input.personalNumber.normalize('NFKC').trim()) {
            throw invalidTargetNumber();
        }
        try {
            // This is target input, not a verified claim from the actor's session.
            // Preserve the authoritative format separately from search normalization.
            personalNumber = this.personalNumberService.normalize(input.personalNumber);
        } catch (error) {
            if (error?.code !== 'IDENTITY_CLAIMS_INVALID') throw error;
            throw invalidTargetNumber();
        }
        let result;
        try {
            result = await withUserLifecycleTransaction(async (session) => {
                await this.actorAccess(actorUserId, { session });
                // Validate the exact requested combination and its canonical
                // lineage before creating an account, including protected roles.
                const canonicalScope = await this.hierarchyIntegrityService.resolveScope({
                    ...input.scope, role: input.role
                }, { session });
                if (await this.userRepository.findByPersonalNumber(personalNumber, { session })) {
                    throw new AppError({ statusCode: 409, code: 'USER_ALREADY_EXISTS',
                        message: 'A Tamar user already exists for this verified identifier' });
                }
                const user = await this.userRepository.create({
                    personalNumber,
                    displayName: input.displayName,
                    email: await this.creationEmail(personalNumber, input.email, canonicalScope, { session }),
                    isActive: true
                }, { session });
                if (input.role === ROLES.SUPER_ADMIN) {
                    await this.protectedRoleAssignmentService.assignSuperAdmin({
                        actorUserId, targetUserId: user._id, scope: input.scope
                    }, { session });
                } else {
                    await this.membershipService.assignRole({
                        actorUserId, targetUserId: user._id, role: input.role, scope: input.scope
                    }, { session });
                }
                await this.centralAudit?.({ ...input.scope, action: 'USER_CREATED', actorUserId,
                    targetType: 'USER', targetId: user._id }, { session });
                return this.get(actorUserId, user._id, { session });
            });
        } catch (error) {
            if (error?.code === 11000) throw new AppError({ statusCode: 409,
                code: 'USER_ALREADY_EXISTS', message: 'A Tamar user already exists for this verified identifier' });
            throw error;
        }
        return this.publishPermissions(result);
    }

    deletionPreview(actorUserId, targetUserId) {
        return new UserDeletionService(this).preview(actorUserId, targetUserId);
    }

    delete(actorUserId, targetUserId, confirmationToken) {
        return new UserDeletionService(this).delete(actorUserId, targetUserId, confirmationToken);
    }

    async update(actorUserId, targetUserId, expectedVersion, updates) {
        const allowedUpdates = new Set(['displayName', 'email', 'isActive']);
        if (Object.keys(updates).some(key => !allowedUpdates.has(key))) {
            throw new AppError({ statusCode: 400, code: 'VALIDATION_ERROR', message: 'Unsupported user update' });
        }
        const result = await withUserLifecycleTransaction(async (session) => {
        const access = await this.actorAccess(actorUserId, { session });
        await this.get(actorUserId, targetUserId, { session });

        const policy = this.actorManagementPolicy(access);
        if (!policy.canEditUserProfile) {
            throw new AppError({
                statusCode: 403,
                code: 'USER_PROFILE_UPDATE_FORBIDDEN',
                message: 'This manager may manage room memberships but may not edit the global user profile'
            });
        }

        const targetAccount = await User.findById(targetUserId).session(session).lean().exec();
        const targetMemberships = await OrganizationMembership.find({ userId: targetUserId }).session(session).lean().exec();
        if (!access.global && (targetAccount?.globalAdminGrant
            || !targetMemberships.every(m => UserDeletionService.canManage(access, m)))) {
            throw new AppError({ statusCode: 403, code: 'USER_PROFILE_UPDATE_FORBIDDEN', message: 'Global account changes require authority over every membership' });
        }
        if (updates.isActive === false) {
            const protectedMembership = await OrganizationMembership.exists({
                userId: targetUserId,
                role: ROLES.SUPER_ADMIN,
                isActive: true
            }).session(session);
            if (protectedMembership || targetAccount?.globalAdminGrant) {
                throw new AppError({
                    statusCode: 403,
                    code: 'PROTECTED_SUPER_ADMIN_DEACTIVATION',
                    message: 'SUPER_ADMIN deactivation requires the protected administrative flow'
                });
            }
            const target = await User.findById(targetUserId).session(session).lean().exec();
            const memberships = await OrganizationMembership.find({ userId: targetUserId })
                .session(session).lean().exec();
            await new UserDeletionService(this).assertLastAdministrators(target, memberships, session);
        }

        const updated = await User.findOneAndUpdate(
            { _id: targetUserId, __v: expectedVersion },
            { $set: updates, $inc: { __v: 1 } },
            {
                returnDocument: 'after',
                runValidators: true,
                session
            }
        ).exec();

        if (!updated) {
            throw new AppError({
                statusCode: 409,
                code: 'USER_VERSION_CONFLICT',
                message: 'User changed while being edited'
            });
        }

        return this.get(actorUserId, targetUserId, { session });
        });
        return this.publishPermissions(result);
    }

    async addMembership(actorUserId, targetUserId, input) {
        if (input.role === ROLES.SUPER_ADMIN) {
            await this.protectedRoleAssignmentService.assignSuperAdmin({
                actorUserId,
                targetUserId,
                scope: input.scope
            });
        } else {
            await this.membershipService.assignRole({
                actorUserId,
                targetUserId,
                role: input.role,
                scope: input.scope
            });
        }

        return this.publishPermissions(
            await this.get(actorUserId, targetUserId)
        );
    }

    async removeMembership(
        actorUserId,
        targetUserId,
        membershipId,
        reason
    ) {
        const membership = await this.membershipRepository.findActiveById(
            membershipId
        );
        if (!membership || !sameId(membership.userId, targetUserId)) {
            throw new AppError({
                statusCode: 404,
                code: 'ACTIVE_MEMBERSHIP_NOT_FOUND',
                message: 'Active membership was not found'
            });
        }
        if (membership.role === ROLES.SUPER_ADMIN) {
            throw new AppError({
                statusCode: 403,
                code: 'PROTECTED_ROLE_REVOCATION_REQUIRED',
                message: 'SUPER_ADMIN revocation is not available through this endpoint'
            });
        }

        await this.membershipService.revokeMembership({
            actorUserId,
            membershipId,
            reason
        });

        // Fence existing sockets before loading the management response DTO.
        await this.realtimePublisher?.refreshUserAccess?.(targetUserId);
        try {
            return this.publishPermissions(
                await this.get(actorUserId, targetUserId), { refreshAccess: false }
            );
        } catch (error) {
            if (error?.code !== 'USER_NOT_FOUND') throw error;

            return this.publishPermissions({
                id: String(targetUserId),
                removedMembershipId: String(membershipId),
                removed: true,
                noLongerVisible: true
            }, { refreshAccess: false });
        }
    }

    async options(actorUserId) {
        const access = await this.actorAccess(actorUserId);
        const systemObjectIds = access.systemIds.map(objectId);

        const systems = await System.find({
            _id: { $in: systemObjectIds },
            isActive: true,
            archivedAt: null
        }).select('_id name').lean().exec();

        const [environments, subEnvironments, rooms] = await Promise.all([
            Environment.find({
                ...(access.global
                    ? { systemId: { $in: systemObjectIds } }
                    : { _id: { $in: access.environmentIds.map(objectId) } }),
                isActive: true,
                archivedAt: null
            }).select('_id systemId name ou ouVersion emailSettings').lean().exec(),
            SubEnvironment.find({
                ...(access.global
                    ? { systemId: { $in: systemObjectIds } }
                    : { _id: { $in: access.subEnvironmentIds.map(objectId) } }),
                isActive: true,
                archivedAt: null
            }).select('_id systemId environmentId name').lean().exec(),
            Room.find({
                ...(access.global
                    ? { systemId: { $in: systemObjectIds } }
                    : { _id: { $in: access.roomIds.map(objectId) } }),
                isActive: true,
                archivedAt: null
            }).select(
                '_id systemId environmentId subEnvironmentId name'
            ).lean().exec()
        ]);

        const mapEntity = (entity) => Object.fromEntries(
            Object.entries(entity).map(([key, value]) => [
                key === '_id' ? 'id' : key,
                key.endsWith('Id') || key === '_id'
                    ? String(value)
                    : value
            ])
        );

        let assignable;
        if (access.global || superAdminSystemIds(access).length) {
            assignable = [
                ROLES.SUPER_ADMIN,
                ROLES.ENVIRONMENT_ADMIN,
                ROLES.SYSTEM_ADMIN,
                ROLES.ROOM_MANAGER,
                ROLES.ROOM_USER
            ];
        } else if (access.memberships.some((item) => (
            [ROLES.ENVIRONMENT_ADMIN, ROLES.SYSTEM_ADMIN].includes(item.role)
        ))) {
            assignable = [ROLES.ROOM_MANAGER, ROLES.ROOM_USER];
        } else {
            assignable = [ROLES.ROOM_USER];
        }

        const mappedSystems = systems.map(mapEntity);
        const mappedEnvironments = environments.map((environment) => ({
            ...mapEntity(environment),
            ou: environment.ou ?? null,
            ouVersion: environment.ouVersion ?? 0,
            canManageOu: canManageEnvironmentEmailSettings(access, environment),
            emailSettings: environmentEmailSettingsDto(environment),
            defaultEmailDomain: environment.emailSettings?.defaultEmailDomain ?? null,
            canManageEmailSettings: canManageEnvironmentEmailSettings(access, environment)
        }));
        const mappedSubEnvironments = subEnvironments.map(mapEntity);
        const mappedRooms = rooms.map(mapEntity);
        const policy = this.actorManagementPolicy(access);

        return {
            identity: {
                personalNumberPattern: this.personalNumberService.pattern.source,
                personalNumberFlags: this.personalNumberService.pattern.flags,
                personalNumberHint: this.personalNumberService.pattern.source === '^(?:\\d{7}|\\d{9})$'
                    ? 'יש להזין מספר אישי בן 7 או 9 ספרות. אפסים מובילים נשמרים.'
                    : 'יש להזין מספר אישי בפורמט המוגדר במערכת.'
            },
            roles: assignable.map((role) => ({
                key: role,
                label: ROLE_LABELS[role],
                scopeType: ROLE_SCOPE_TYPES[role]
            })),
            systems: mappedSystems,
            environments: mappedEnvironments,
            subEnvironments: mappedSubEnvironments,
            rooms: mappedRooms,
            permissions: {
                ...policy,
                fieldLocks: {
                    role: assignable.length <= 1,
                    system: mappedSystems.length <= 1,
                    environment: mappedEnvironments.length <= 1,
                    subEnvironment: mappedSubEnvironments.length <= 1,
                    room: mappedRooms.length <= 1
                }
            }
        };
    }
}

module.exports = UserManagementService;
module.exports.ROLE_LABELS = ROLE_LABELS;
