const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const createLearningController = require('../controllers/LearningController.js');

module.exports = ({ authenticateAccessToken, requireActiveUser, requireEffectiveMembership, learningService }) => {
    const router = Router();
    const controller = createLearningController({ learningService });
    router.use(authenticateAccessToken, requireActiveUser, requireEffectiveMembership);
    router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    router.get('/tour', asyncHandler(controller.tour));
    router.put('/tour/progress', asyncHandler(controller.save));
    return router;
};
