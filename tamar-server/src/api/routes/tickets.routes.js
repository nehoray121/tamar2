const { Router } = require('express');
const asyncHandler = require('../../shared/utils/asyncHandler.js');
const {
    parseCloseTicket,
    parseNotificationRetry,
    parseReserveTicketNumber,
    parseReopenTicket,
    parseCreateTicket,
    parseIfMatch,
    parseTicketHistoryQuery,
    parseTicketId,
    parseTicketListQuery,
    parseUpdateTicket
} = require('../../modules/tickets/validation/ticketValidation.js');

/**
 * Ticket HTTP entry points
 *
 * GET   /api/tickets
 * POST  /api/tickets
 * GET   /api/tickets/:id
 * PATCH /api/tickets/:id
 * POST  /api/tickets/:id/close
 * POST  /api/tickets/:id/reopen
 * GET   /api/tickets/:id/history
 */
function createTicketRoutes({
    authenticateAccessToken, requireActiveUser, requireEffectiveMembership, controller
}) {
    const router = Router();
    const protectedRoute = [authenticateAccessToken, requireActiveUser, requireEffectiveMembership];

    router.get('/', ...protectedRoute, parseTicketListQuery, asyncHandler(controller.list));
    router.post('/', ...protectedRoute, parseCreateTicket, asyncHandler(controller.create));
    router.post('/assignment-recommendation', ...protectedRoute, parseReserveTicketNumber, asyncHandler(controller.recommendAssignment));
    router.post('/number-reservations', ...protectedRoute, parseReserveTicketNumber, asyncHandler(controller.reserveNumber));
    router.get('/:id', ...protectedRoute, parseTicketId, asyncHandler(controller.get));
    router.patch('/:id', ...protectedRoute, parseTicketId, parseIfMatch, parseUpdateTicket, asyncHandler(controller.update));
    router.post('/:id/close', ...protectedRoute, parseTicketId, parseIfMatch, parseCloseTicket, asyncHandler(controller.close));
    router.post('/:id/reopen', ...protectedRoute, parseTicketId, parseIfMatch, parseReopenTicket, asyncHandler(controller.reopen));
    router.get('/:id/history', ...protectedRoute, parseTicketId, parseTicketHistoryQuery, asyncHandler(controller.history));
    router.get('/:id/customer-notifications', ...protectedRoute, parseTicketId, asyncHandler(controller.notificationStatus));
    router.post('/:id/customer-notifications/:notificationId/retry', ...protectedRoute, parseTicketId, parseNotificationRetry, asyncHandler(controller.retryNotification));

    return router;
}

module.exports = createTicketRoutes;
