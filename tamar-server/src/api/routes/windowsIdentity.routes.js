const createAuthController = require('../controllers/AuthController.js');

module.exports = (router, { authenticateAccessToken, requireProvisionedUser, requireActiveUser, auth }) => {
    const controller = createAuthController(auth);
    router.get('/me', authenticateAccessToken, requireProvisionedUser, requireActiveUser, controller.windowsProfile);
};
