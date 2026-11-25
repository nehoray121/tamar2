const { assertExactKeys, requireObjectId } = require('../../shared/validation/strictValidation.js');
const AppError = require('../../shared/errors/AppError.js');
const { createCustomerEmailPreview } = require('../../modules/customerNotifications/customerEmailPreview.js');

const parseVersion = (request) => {
    const raw = request.headers['if-match'];
    if (!raw) throw new AppError({ statusCode: 428, code: 'PRECONDITION_REQUIRED', message: 'If-Match is required' });
    const normalized = String(raw).replace(/^W\//u, '').replace(/^"|"$/gu, '');
    if (!/^\d+$/u.test(normalized)) throw new AppError({ statusCode: 400, code: 'INVALID_VERSION', message: 'If-Match must contain a settings version' });
    return Number(normalized);
};

function createSettingsController({ settingsService }) {
    return {
        customerEmailPreview: async (request, response) => {
            assertExactKeys(request.query, ['type'], 'query');
            const roomId = requireObjectId(request.params.roomId, 'roomId');
            if (!['OPENED', 'CLOSED'].includes(request.query.type)) {
                throw new AppError({ statusCode: 400, code: 'CUSTOMER_EMAIL_PREVIEW_TYPE_INVALID', message: 'Preview type must be OPENED or CLOSED' });
            }
            // Reuse the settings management permission, without calling get/save or
            // reading any inquiry. "write" selects the permission; authorize is read-only.
            const lineage = await settingsService.authorize(request.user._id, roomId, { write: true });
            const result = createCustomerEmailPreview(request.query.type, { from: lineage?.environment?.emailSettings?.fromAddress });
            response.setHeader('Cache-Control', 'no-store');
            response.json({ success: true, data: result });
        },

        get: async (request, response) => {
            assertExactKeys(request.query, [], 'query');
            const result = await settingsService.get(request.user._id, requireObjectId(request.params.roomId, 'roomId'));
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('ETag', `"${result.version}"`);
            response.json({ success: true, data: result });
        },

        save: async (request, response) => {
            assertExactKeys(request.query, [], 'query');
            assertExactKeys(request.body, ['value']);
            const result = await settingsService.save(
                request.user._id,
                requireObjectId(request.params.roomId, 'roomId'),
                parseVersion(request),
                request.body.value
            );
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('ETag', `"${result.version}"`);
            response.json({ success: true, data: result });
        }
    };
}

module.exports = createSettingsController;
