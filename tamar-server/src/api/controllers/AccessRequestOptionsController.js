/**
 * Access Request option HTTP entry points
 *
 * GET /api/access-request-options
 */
const { assertExactKeys, optionalObjectId } = require('../../shared/validation/strictValidation.js');
const { withDatabaseContext } = require('../../infrastructure/database/modelFactory.js');

function createAccessRequestOptionsController({ accessRequestOptionsService }) {
    return {
        getOptions: async (request, response) => {
            assertExactKeys(request.query, ['systemId', 'environmentId', 'subEnvironmentId'], 'query');
            const scope = {
                systemId: optionalObjectId(request.query.systemId, 'systemId'),
                environmentId: optionalObjectId(request.query.environmentId, 'environmentId'),
                subEnvironmentId: optionalObjectId(request.query.subEnvironmentId, 'subEnvironmentId')
            };
            // Requestable hierarchy is discovery metadata, not operational access.
            // An existing account with no memberships must see the same choices
            // as an authenticated, not-yet-provisioned requester. Limit routed
            // reads to the explicitly selected environment; keep auth unchanged.
            const options = await withDatabaseContext({
                systemTask: 'ACCESS_OPTIONS',
                environmentIds: scope.environmentId ? [scope.environmentId] : []
            }, () => accessRequestOptionsService.getOptions(scope));
            response.json({ success: true, data: options });
        }
    };
}

module.exports = createAccessRequestOptionsController;
