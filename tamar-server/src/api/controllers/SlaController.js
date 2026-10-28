'use strict';
const { assertExactKeys, requireObjectId, parsePositiveInteger } = require('../../shared/validation/strictValidation.js');

function createSlaController({ slaService }) {
    return {
        get: async (req, res) => {
            assertExactKeys(req.query, [], 'query');
            res.json({ success: true, data: await slaService.get(req.user._id, requireObjectId(req.params.roomId, 'roomId')) });
        },

        preview: async (req, res) => {
            assertExactKeys(req.query, [], 'query'); assertExactKeys(req.body, ['policy']);
            res.json({ success: true, data: await slaService.preview(req.user._id, requireObjectId(req.params.roomId, 'roomId'), req.body.policy) });
        },

        activate: async (req, res) => {
            assertExactKeys(req.query, [], 'query');
            assertExactKeys(req.body, ['policy', 'expectedVersion', 'settingsVersion', 'previewToken']);
            res.json({ success: true, data: await slaService.activate(req.user._id, requireObjectId(req.params.roomId, 'roomId'), req.body) });
        },

        events: async (req, res) => {
            assertExactKeys(req.query, ['page', 'limit'], 'query');
            res.json({ success: true, data: await slaService.events(req.user._id, requireObjectId(req.params.ticketId, 'ticketId'),
                parsePositiveInteger(req.query.page, 'page', 1, 100000), parsePositiveInteger(req.query.limit, 'limit', 25, 100)) });
        }
    };
}

module.exports = createSlaController;
