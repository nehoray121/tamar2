/**
 * Access Request option HTTP entry points
 *
 * GET /api/access-request-options
 */
const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createAccessRequestOptionsController = require('../controllers/AccessRequestOptionsController.js');

const createAccessRequestOptionsRoutes = ({ authenticateAccessToken, accessRequestOptionsService }) => {
    const router = Router();
    const controller = createAccessRequestOptionsController({ accessRequestOptionsService });
    router.get('/', authenticateAccessToken, asyncHandler(controller.getOptions));
    return router;
};

module.exports = createAccessRequestOptionsRoutes;
