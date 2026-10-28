const express = require('express');
const ItziOperationsController = require('./ItziOperationsController.js');
const noStore = (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); };
function externalRoutes(operations, config) {
    const router = express.Router(), controller = new ItziOperationsController(operations, config);
    router.use(noStore);
    router.get('/inquiries', controller.authorize('professional:inquiries'), controller.professionalInquiries);
    router.get('/inquiries/:id/details', controller.authorize('professional:inquiries'), controller.professionalInquiry);
    router.post('/inquiries/:id/close', controller.authorize('professional:inquiries:close'), controller.professionalClose);
    for (const [path, type] of [['intake-requests', 'intake'], ['inquiries', 'inquiry']]) {
        const target = `/${path}/:id`;
        const identify = (req, res, next) => { req.operationsType = type; next(); };
        router.get(target, identify, controller.authorize('professional:reports'), controller.professionalDetail);
        router.post(`${target}/presence/sessions`, identify, controller.authorize('professional:activity'), controller.presence('open'));
        for (const action of ['heartbeat', 'state', 'leave']) router.post(`${target}/presence/sessions/:sessionId/${action}`, identify, controller.authorize('professional:activity'), controller.presence(action));
        router.post(`${target}/reports/:kind`, identify, controller.authorize('professional:reports'),
            express.raw({ type: 'text/html', limit: config?.reports?.maxOriginalBytes || 5 * 1024 * 1024, inflate: false }), controller.upload);
    }
    return router;
}
function internalRoutes({ operations, config, authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership }) {
    const router = express.Router(), controller = new ItziOperationsController(operations, config);
    router.use(authenticateAccessToken, requireProvisionedUser, requireActiveUser, requireEffectiveMembership, noStore);
    router.post('/activity/summaries', controller.summaries);
    router.get('/:type/:id/activity', controller.detail);
    router.get('/:type/:id/reports', controller.reports);
    router.post('/:type/:id/reports/:kind', controller.authorizeInternal,
        express.raw({ type: 'text/html', limit: config?.reports?.maxOriginalBytes || 5 * 1024 * 1024, inflate: false }), controller.upload);
    router.get('/:type/:id/reports/:reportId/view', controller.file('preview'));
    router.get('/:type/:id/reports/:reportId/source', controller.file('source'));
    return router;
}
function supportRoutes(operations, config) {
    const router = express.Router(), controller = new ItziOperationsController(operations, config);
    const identify = (req, res, next) => { req.operationsType = 'intake'; next(); };
    router.use(noStore);
    router.get('/intake-requests/:id/reports', identify, controller.authorizeSupport, controller.supportMetadata);
    router.post('/intake-requests/:id/reports/:kind', identify, controller.authorizeSupport,
        express.raw({ type: 'text/html', limit: config?.reports?.maxOriginalBytes || 5 * 1024 * 1024, inflate: false }), controller.upload);
    return router;
}
module.exports = { externalRoutes, internalRoutes, supportRoutes };
