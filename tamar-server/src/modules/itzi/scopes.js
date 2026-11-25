const CLIENT_SCOPES = Object.freeze(['intake:write', 'intake:read', 'intake:reports', 'intake:on-behalf', 'inquiries:self', 'inquiries:self:close', 'professional:activity', 'professional:reports', 'professional:inquiries', 'professional:inquiries:close', 'catalog:read', 'inquiries:read', 'inquiries:close']);
const SELF_READ_SCOPE = 'inquiries:self';
const SELF_CLOSE_SCOPE = 'inquiries:self:close';
function validateClientScopes(scopes) {
    if (!Array.isArray(scopes) || !scopes.length || scopes.some(scope => !CLIENT_SCOPES.includes(scope))
        || new Set(scopes).size !== scopes.length || (scopes.includes(SELF_CLOSE_SCOPE) && !scopes.includes(SELF_READ_SCOPE))
        || (scopes.includes('professional:inquiries:close') && !scopes.includes('professional:inquiries'))
        || (scopes.includes('inquiries:close') && !scopes.includes('inquiries:read'))
        || (scopes.includes('intake:on-behalf') && !scopes.includes('intake:write'))) {
        require('./validation.js').fail(400, 'INVALID_ITZI_CLIENT', 'Invalid integration scopes or missing prerequisite read/write scope');
    }
    return [...scopes];
}
module.exports = { CLIENT_SCOPES, SELF_READ_SCOPE, SELF_CLOSE_SCOPE, validateClientScopes };
