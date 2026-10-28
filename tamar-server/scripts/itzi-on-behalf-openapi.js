// Additive v2 extension. Legacy accepted FrozenBodies are never rewritten.
module.exports = document => {
    const schemas = document.components.schemas, ref = name => ({ $ref: `#/components/schemas/${name}` });
    const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
    const text = maxLength => ({ type: 'string', maxLength });
    const identity = object({ displayName: { type: ['string', 'null'] }, subject: text(256), provider: text(200) }, ['displayName', 'subject', 'provider']);
    const version = { type: 'integer', minimum: 0 };
    schemas.IntakeSubmission = object({
        mode: { enum: ['SELF', 'ON_BEHALF'], description: 'Omission of submission preserves legacy SELF semantics. ON_BEHALF authenticates the submitter separately and never binds that submitter as requester.' },
        deviceRelationship: { enum: ['SAME_DEVICE', 'OTHER_DEVICE', 'UNKNOWN'] },
        diagnosticsSource: { enum: ['AFFECTED_DEVICE', 'NOT_COLLECTED'], description: 'Client-reported provenance, not remote measurement verified by Tamar. NOT_COLLECTED permits only not_run diagnostic entries.' },
        sendingDevice: object({ hostname: text(255), os: text(100) })
    }, ['mode']);
    schemas.IntakeSubmission.allOf = [{ if: { properties: { mode: { const: 'ON_BEHALF' } }, required: ['mode'] }, then: { required: ['deviceRelationship', 'diagnosticsSource'] } }];
    schemas.IntakePayload.properties.submission = ref('IntakeSubmission');
    schemas.IntakePayload.properties.device.description = 'Reported affected-device hostname and operating system. appVersion is the sending IT-Zi client version, not a verified remote installation version. Unknown optional values are omitted; never borrow another machine\'s OS or diagnostics.';
    schemas.IntakePayload.properties.requester.description = 'Reported affected person and that person\'s phone. Names/personal numbers/AD lookup results are not identity proof.';
    const legacyProperties = { ...schemas.IntakePayload.properties }; delete legacyProperties.submission;
    schemas.AcceptedLegacyIntakePayload = object(legacyProperties, ['schemaVersion', 'externalRequestId', 'subject', 'description']);
    schemas.AcceptedLegacyIntakePayload.description = 'Read-only schema for already accepted immutable legacy source. Missing ou/priority here never permits a new intake without those required fields.';
    schemas.Intake.properties.rawPayload = { anyOf: [ref('IntakePayload'), ref('AcceptedLegacyIntakePayload')] };
    schemas.RequestContext = object({
        mode: { enum: ['SELF', 'ON_BEHALF'] }, submittedBy: { anyOf: [identity, { type: 'null' }] },
        requester: schemas.IntakePayload.properties.requester, device: schemas.IntakePayload.properties.device,
        submission: { anyOf: [ref('IntakeSubmission'), { type: 'null' }] },
        requesterVerification: object({ status: { enum: ['VERIFIED', 'UNVERIFIED', 'REVOKED'] }, identity: { anyOf: [identity, { type: 'null' }] } }, ['status', 'identity']),
        intakeId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' }, intakeVersion: version,
        ticketVersion: { type: ['integer', 'null'], minimum: 1 },
        capabilities: object({ canManageRequesterBinding: { type: 'boolean' } }, ['canManageRequesterBinding'])
    }, ['mode', 'submittedBy', 'requester', 'device', 'submission', 'requesterVerification', 'intakeId', 'intakeVersion', 'ticketVersion', 'capabilities']);
    schemas.Intake.properties.requestContext = ref('RequestContext');
    const submit = document.paths['/api/integrations/itzi/v2/intake-requests'].post;
    submit.parameters.push({ in: 'header', name: 'X-ITZI-User-Token', required: false, schema: { type: 'string' }, description: 'Required for ON_BEHALF: signed submitter JWT with itzi:self. Optional for legacy SELF. This token never proves the reported beneficiary identity.' });
    document.components.securitySchemes.PersonAccessToken.description = 'Approved signed person JWT with itzi:self. Personal API requires inquiries:self. ON_BEHALF intake instead permits intake:write + intake:on-behalf and authenticates only the submitter; internal requester binding uses a separate beneficiary JWT with an authenticated scoped Tamar administrator.';
    submit.description += ' ON_BEHALF additionally requires client intake:on-behalf (dependent on intake:write) and X-ITZI-User-Token with signed itzi:self submitter identity. This does not grant requester ownership or require client inquiries:self. Only an authorized administrator may subsequently verify the beneficiary using their separate signed token. An exact replay must retain the same submitter identity and body; another submitter receives 404. SELF with a person token still requires inquiries:self. No person token means an unbound legacy SELF report. Original source and submitter remain immutable after requester verification/revocation.';
    const base = '/api/itzi/intake-requests/{intakeId}/requester-binding';
    const response = { description: 'Updated staff-only request context', content: { 'application/json': { schema: object({ success: { const: true }, data: ref('RequestContext') }, ['success', 'data']) } } };
    const errorResponses = Object.fromEntries([400,401,403,404,409,503].map(status => [status, { description: `${status}: validation/authentication/authority/resource/version or configuration error`, content: { 'application/json': { schema: ref('Error') } } }]));
    for (const revoke of [false, true]) {
        const operation = {
            summary: revoke ? 'Revoke verified requester access for an ON_BEHALF intake and linked inquiry' : 'Verify or replace an ON_BEHALF requester using separate cryptographic person proof',
            description: 'Internal scoped SUPER_ADMIN authority in the immutable origin and current Ticket environment. Only non-rejected ON_BEHALF intake. Approval authority alone is insufficient. Requires active origin integration client with inquiries:self and both environment scopes. Body expectedVersion is the current intake version; expectedTicketVersion is required after approval and forbidden before approval. Atomic versioned update of current requester binding, audit, and linked Ticket version; original rawPayload/submittedBy remain unchanged. Replacement/revocation immediately removes former requester personal read/close access. No matching by name or personal number. Does not modify customer fields, assignment or source. 409 ITZI_VERSION_CONFLICT: refresh for an explicit new user decision, never automatic retry with a new version.',
            security: [{ TamarAccessToken: [] }],
            parameters: [{ in: 'path', name: 'intakeId', required: true, schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } }, ...(!revoke ? [{ in: 'header', name: 'X-ITZI-User-Token', required: true, schema: { type: 'string' }, description: 'Separate beneficiary signed token with itzi:self; never persisted or logged. The ordinary Authorization header authenticates the Tamar administrator.' }] : [])],
            requestBody: { required: true, content: { 'application/json': { schema: object({ expectedVersion: version, expectedTicketVersion: { type: 'integer', minimum: 1 } }, ['expectedVersion']) } } },
            responses: { 200: response, ...errorResponses }
        };
        document.paths[base + (revoke ? '/revoke' : '')] = { [revoke ? 'post' : 'put']: operation };
    }
    document.paths['/api/itzi/inquiries/{inquiryId}/request-context'] = { get: {
        summary: 'Read reported requester and verified submitter context with ordinary Ticket view authorization',
        security: [{ TamarAccessToken: [] }], parameters: [{ in: 'path', name: 'inquiryId', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Staff context; null for an ordinary inquiry without ITZI origin', content: { 'application/json': { schema: object({ success: { const: true }, data: { anyOf: [ref('RequestContext'), { type: 'null' }] } }, ['success','data']) } } }, ...errorResponses }
    } };
};
