const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createOrganizationHierarchyController = require('../controllers/OrganizationHierarchyController.js');

function createOrganizationHierarchyRoutes({
    authenticateAccessToken,
    requireProvisionedUser,
    requireActiveUser,
    requireEffectiveMembership,
    mutationService
}) {
    const router = Router();
    const controller = createOrganizationHierarchyController({ mutationService });
    const protectedRoute = [
        authenticateAccessToken,
        requireProvisionedUser,
        requireActiveUser,
        requireEffectiveMembership
    ];

    router.get('/environments/:environmentId/email-settings', ...protectedRoute, asyncHandler(controller.getEnvironmentEmailSettings));
    router.put('/environments/:environmentId/email-settings', ...protectedRoute, asyncHandler(controller.updateEnvironmentEmailSettings));
    router.get('/environments/:environmentId/ou', ...protectedRoute, asyncHandler(controller.getEnvironmentOu));
    router.put('/environments/:environmentId/ou', ...protectedRoute, asyncHandler(controller.updateEnvironmentOu));

    router.post(
        '/systems/:systemId/environments',
        ...protectedRoute,
        asyncHandler(controller.createEnvironment)
    );

    router.post(
        '/environments/:environmentId/sub-environments',
        ...protectedRoute,
        asyncHandler(controller.createSubEnvironment)
    );

    router.get('/sub-environments/:subEnvironmentId/field-copy-sources', ...protectedRoute, asyncHandler(controller.listFieldCopySources));
    router.post(
        '/sub-environments/:subEnvironmentId/rooms',
        ...protectedRoute,
        asyncHandler(controller.createRoom)
    );

    return router;
}

module.exports = createOrganizationHierarchyRoutes;
module.exports.parseCreateInput = createOrganizationHierarchyController.parseCreateInput;
