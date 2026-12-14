const express = require('express');
const healthRoutes = require('./health.routes.js');
const createAuthRoutes = require('./auth.routes.js');
const createAccessRequestOptionsRoutes = require('./accessRequestOptions.routes.js');
const createAccessRequestRoutes = require('./accessRequests.routes.js');
const createOrganizationHierarchyRoutes = require('./organizationHierarchy.routes.js');
const createTicketAssignmentRoutes = require('./ticketAssignments.routes.js');
const createTicketBoardRoutes = require('./ticketBoards.routes.js');
const createTicketMessageRoutes = require('./ticketMessages.routes.js');
const createTicketRoutes = require('./tickets.routes.js');
const createTicketTransferRoutes = require('./ticketTransfers.routes.js');
const createSettingsRoutes = require('./settings.routes.js');
const createUsersRoutes = require('./users.routes.js');
const createAnalyticsRoutes = require('./analytics.routes.js');
const createSlaRoutes = require('./sla.routes.js');

/**
 * Central HTTP API route registry.
 *
 * Static assignment routes are mounted before parameterized Ticket routes so
 * /tickets/bulk/assignees can never be interpreted as a Ticket identifier.
 */
function createApiRouter({
    services, authenticateAccessToken, authenticateAccessTokenReadOnly, requireProvisionedUser, requireActiveUser, requireEffectiveMembership, clientOrigins
}) {
    const router = express.Router();

    router.use('/health', healthRoutes);
    // External ITZ is Windows intake only. Professional, reports and /me need
    // their own approved protocol; no legacy Bearer fallback is mounted.
    if (services?.itziService) router.use('/integrations/itzi/v2', require('../../modules/itzi/http/itzi.routes.js').externalRoutes(services.itziService, services.itziOperations));
    if (!services?.auth) return router;
    if (services.auth.windowsIdentityService) {
        require('./windowsIdentity.routes.js')(router, {
            authenticateAccessToken, requireProvisionedUser, requireActiveUser, auth: services.auth
        });
    }
    if (services.learningService) router.use('/learning', require('./learning.routes.js')({
        authenticateAccessToken, requireActiveUser, requireEffectiveMembership, learningService: services.learningService
    }));
    if (services?.itziOperations) router.use('/itzi/operations', require('../../modules/itzi/http/itziOperations.routes.js').internalRoutes({
        operations: services.itziOperations, config: services.itziService.config,
        authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership
    }));
    if (services?.itziService) router.use('/itzi', require('../../modules/itzi/http/itzi.routes.js').internalRoutes({
        service: services.itziService, authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership
    }));

    router.use('/auth', createAuthRoutes({
        authenticateAccessToken,
        authenticatedIdentityService: services.auth.authenticatedIdentityService,
        windowsSessionService: services.auth.windowsSessionService,
        personalNumberSessionService: services.auth.personalNumberSessionService,
        clientOrigins,
        sharePointSessionService: services.auth.sharePointSessionService
    }));
    router.use('/access-request-options', createAccessRequestOptionsRoutes({
        authenticateAccessToken,
        accessRequestOptionsService: services.auth.accessRequestOptionsService
    }));
    router.use('/access-requests', createAccessRequestRoutes({
        authenticateAccessToken,
        requireActiveUser,
        requireEffectiveMembership,
        accessRequestService: services.accessRequestService,
        requestThrottle: services.auth.requestThrottle
    }));

    if (services.slaService) router.use('/sla', createSlaRoutes({
        authenticateAccessToken, requireActiveUser, requireEffectiveMembership,
        slaService: services.slaService
    }));
    router.use('/settings', createSettingsRoutes({
        authenticateAccessToken, authenticateAccessTokenReadOnly, requireActiveUser, requireEffectiveMembership,
        settingsService: services.settingsService
    }));
    router.use('/users', createUsersRoutes({
        authenticateAccessToken, requireActiveUser, requireEffectiveMembership,
        userManagementService: services.userManagementService
    }));
    router.use('/', createAnalyticsRoutes({
        authenticateAccessToken, requireActiveUser, requireEffectiveMembership,
        analyticsService: services.analyticsService,
        liveDashboardMode: services.liveDashboardMode
    }));

    router.use('/', createOrganizationHierarchyRoutes({
        authenticateAccessToken,
        requireProvisionedUser,
        requireActiveUser,
        requireEffectiveMembership,
        mutationService: services.organization.mutationService
    }));

    if (services.tickets) {
        const ticketRouteDependencies = {
            authenticateAccessToken,
            requireProvisionedUser,
            requireActiveUser,
            requireEffectiveMembership
        };
        router.use('/', createTicketBoardRoutes({
            ...ticketRouteDependencies,
            controller: services.tickets.boardController
        }));
        router.use('/', createTicketMessageRoutes({
            ...ticketRouteDependencies,
            controller: services.tickets.messageController
        }));
        router.use('/', createTicketTransferRoutes({
            ...ticketRouteDependencies,
            controller: services.tickets.transferController
        }));
        router.use('/tickets', createTicketAssignmentRoutes({
            ...ticketRouteDependencies,
            controller: services.tickets.assignmentController
        }));
        router.use('/tickets', createTicketRoutes({
            ...ticketRouteDependencies,
            controller: services.tickets.controller
        }));
    }

    return router;
}

module.exports = createApiRouter;
