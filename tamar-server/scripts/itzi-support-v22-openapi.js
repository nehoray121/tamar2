module.exports = document => {
    const prefix = '/api/integrations/itzi/v2', ref = name => ({ $ref: '#/components/schemas/' + name });
    document.info.version = '2.2.0';
    document.info.description += ' Support contract v2.2 adds connection-owned catalog/read/close only when ITZI_SUPPORT_V22_ENABLED=true. Disabled by default, pending organizational contract/IIS rollout. v2.1 intake/receipt semantics are unchanged; no automatic scope grants.';
    for (const name of ['Client', 'ClientInput']) {
        document.components.schemas[name].properties.scopes.items.enum = [...require('../src/modules/itzi/scopes.js').CLIENT_SCOPES];
        document.components.schemas[name].properties.scopes.description = 'Explicit persistent connection permissions. v2.2: catalog:read, inquiries:read, inquiries:close (requires inquiries:read). Existing permissions are never automatically expanded; retired self/professional scopes do not activate external routes.';
    }
    const id = { type: 'string', pattern: '^[a-f0-9]{24}$' };
    document.components.schemas.SupportCatalog = { type: 'object', additionalProperties: false,
        required: ['contractVersion', 'environments', 'rooms', 'pagination'], properties: {
            contractVersion: { const: '2.2' },
            environments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id','name','ou'], properties: { id, name: { type: 'string' }, ou: { type: 'string', pattern: '^[0-9]{1,10}$' } } } },
            rooms: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id','name','environmentId','subEnvironmentId'], properties: { id, name: { type: 'string' }, environmentId: id, subEnvironmentId: id } } },
            pagination: ref('Pagination')
        } };
    const listParams = [{ name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        { name: 'ou', in: 'query', schema: { type: 'string', pattern: '^[0-9]{1,10}$' } }];
    const define = (path, method, scope, schema, parameters, input) => {
        const responses = structuredClone(document.paths[prefix + '/intake-requests/{intakeRequestId}'].get.responses);
        responses['200'] = { description: 'Authorized result', content: { 'application/json': { schema } } };
        document.paths[prefix + path] = { [method]: { summary: 'Support v2.2 ' + scope, security: [{ WindowsConnection: [] }],
            'x-required-scope': scope, 'x-feature-flag': 'ITZI_SUPPORT_V22_ENABLED',
            description: 'Disabled by default. Windows connection proof and explicit ' + scope + ' are required. Only this client’s ITZI-origin inquiries and authorized origin/current OUs are visible. No clientId or requester field grants permission. Close requires inquiries:read, current version, operational room, OPEN state and no pending transfer; identical saved close version/body retries are safe, old retry after reopen/another edit returns 409. Existing closure/SLA/outbox rules apply.',
            parameters: parameters || [], ...(input ? { requestBody: { required: true, content: { 'application/json': { schema: input } } } } : {}), responses } };
    };
    define('/catalog', 'get', 'catalog:read', ref('SupportCatalog'), listParams);
    define('/inquiries', 'get', 'inquiries:read', { type: 'object', additionalProperties: false, required: ['items','pagination'],
        properties: { items: { type: 'array', items: ref('PublicInquiry') }, pagination: ref('Pagination') } },
    [...listParams, { name: 'status', in: 'query', schema: { enum: ['OPEN','CLOSED'] } }, { name: 'search', in: 'query', schema: { type: 'string', maxLength: 200 } }]);
    const target = [{ name: 'inquiryId', in: 'path', required: true, schema: id }];
    define('/inquiries/{inquiryId}', 'get', 'inquiries:read', ref('PublicInquiry'), target);
    define('/inquiries/{inquiryId}/close', 'post', 'inquiries:close', ref('PublicInquiry'), target, ref('SelfCloseInput'));
};
