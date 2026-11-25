// Final 04.11.2026 contract, with the explicit Tamar 1-10 character decisions.
// Applied after existing extensions so regeneration preserves their public DTOs.
module.exports = document => {
    const schemas = document.components.schemas;
    const ref = name => ({ $ref: '#/components/schemas/' + name });
    const text = { type: 'string' }, date = { type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$' };
    const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
    const base = '/api/integrations/itzi/v2', internal = '/api/itzi';
    const payload = schemas.IntakePayload;
    for (const name of ['StoredIntakePayload', 'AcceptedLegacyIntakePayload']) {
        schemas[name] = structuredClone(schemas[name]);
        schemas[name].description = 'Read-only immutable historical source. Accepted bodies may lack ou, priority or reportedAt, contain a multiline subject, phone up to 32 characters or older personal-number claims. Only the identical previously accepted client+UUID body can replay; current authentication and scope are checked first.';
        schemas[name].properties.requester.properties.claimedPersonalNumber = { type: 'string', description: 'Historical unverified claim, retained unchanged.' };
    }
    payload.required = [...new Set([...payload.required, 'reportedAt'])];
    payload.properties.subject = { type: 'string', minLength: 1, maxLength: 200, not: { pattern: '[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]' }, description: 'Nonblank single line, up to 200 UTF-16 code units. Controls and Unicode line/paragraph separators are rejected without repair.' };
    payload.properties.reportedAt = { ...date, description: 'Required for NEW requests. A real calendar date/time in UTC ending in Z; milliseconds optional (1-3 digits).' };
    payload.properties.requester.properties.claimedPersonalNumber = { type: 'string', pattern: '^\\s*[A-Za-z0-9]{1,10}\\s*$', 'x-trimmed-max-length': 10, description: 'Tamar personal number: trim surrounding whitespace, then 1-10 ASCII letters/digits. Case and leading zeros are preserved. Never identity proof; no truncation.' };
    payload.properties.requester.properties.phone = { type: 'string', minLength: 1, maxLength: 10, not: { pattern: '\\u0000' }, description: 'Nonblank string up to 10 UTF-16 code units, matching Tamar approval length rules. No numeric conversion, digits-only extension or truncation. Existing room-specific field rules still apply at approval.' };
    schemas.ExternalError = object({ code: text, message: text, details: { type: 'array', items: object({ field: text, problem: text }) } });
    for (const [path, item] of Object.entries(document.paths)) {
        if (!path.startsWith(base + '/')) continue;
        for (const operation of Object.values(item)) {
            if (!operation.responses) continue;
            for (const [status, originalResponse] of Object.entries(operation.responses)) {
                if (Number(status) < 400) continue;
                const response = operation.responses[status] = structuredClone(originalResponse);
                const content = response.content?.['application/json'];
                if (content) {
                    content.schema = ref('ExternalError');
                    for (const example of Object.values(content.examples || {})) if (example.value?.error) example.value = { ...example.value.error, details: [] };
                }
            }
        }
    }
    const submit = document.paths[base + '/intake-requests'].post;
    submit.responses[422].description = 'Invalid intake values, missing reportedAt, or any unknown intake/nested field. Unknown fields use 422 UNKNOWN_ITZI_FIELD; malformed JSON/headers remain 400.';
    submit.description += ' P0 contract: reportedAt is required for new requests; subject is single-line without controls; phone is at most 10 characters; personal number follows Tamar 1-10 ASCII alphanumeric characters after trim. Already accepted bodies bypass new-input validation only after current client authorization and exact fingerprint comparison; changes return 409. Expired credentials return 401 ITZI_CREDENTIAL_EXPIRED on writes, reads and replay.';
    // Remove an existing duplicate optional header contributed by the on-behalf extension.
    submit.parameters = submit.parameters.filter((entry, index, entries) => entries.findIndex(other => other.in === entry.in && other.name.toLowerCase() === entry.name.toLowerCase()) === index);
    const expiry = { ...date, description: 'Future UTC expiry. New issuance and rotation default to 90 days from the server time when omitted. null is rejected.' };
    schemas.ClientInput.properties.expiresAt = expiry;
    schemas.Client.properties.expiresAt = { anyOf: [date, { type: 'null' }], description: 'null means a pre-upgrade key with no deadline. It remains active until an authorized explicit expiry update, rotation or revocation.' };
    schemas.Client.properties.expiryStatus = { enum: ['LEGACY_UNBOUNDED', 'VALID', 'EXPIRED'] };
    schemas.Client.required.push('expiresAt', 'expiryStatus');
    const rotation = document.paths[internal + '/clients/{clientId}/rotate'].post;
    rotation.requestBody.content['application/json'].schema.properties.expiresAt = expiry;
    rotation.description = 'Preserves client ID and replay namespace, replaces the credential, and sets the supplied future expiresAt or a new 90-day deadline. Revoked clients cannot rotate. The old key stops working immediately.';
    const setExpiry = structuredClone(document.paths[internal + '/clients/{clientId}/scopes'].put);
    setExpiry.operationId = 'internal_put_itzi_client_expiry';
    setExpiry.summary = 'Set a bounded credential expiry without changing the credential';
    setExpiry.description = 'Explicit transition for legacy keys, or renewal. Scoped SUPER_ADMIN across all client environments, expectedVersion CAS, active client and future expiresAt required. No automatic database backfill. Keeps the key and client ID; no secret in response or audit. null cannot remove a deadline. Expired keys remain listable/rotatable/revocable by the administrator.';
    setExpiry.requestBody.content['application/json'].schema = object({ expectedVersion: { type: 'integer', minimum: 0 }, expiresAt: expiry });
    document.paths[internal + '/clients/{clientId}/expiry'] = { put: setExpiry };
    document.components.securitySchemes.IntegrationCredential.description += ' New and rotated credentials expire in 90 days unless an explicit future UTC expiresAt is supplied. Legacy missing/null expiry remains valid until explicit administrator transition. Expiry is checked on every external request and replay; 401 ITZI_CREDENTIAL_EXPIRED. Rotation and revoke retain the existing client namespace. Stored hashes only; no TTL deletion or mandatory migration.';

    const sources = ['itzi.device.hostname', 'itzi.device.os', 'itzi.device.appVersion', 'itzi.diagnostics.summary'];
    const bindings = object(Object.fromEntries(sources.map(source => [source, { type: 'string', minLength: 1 }])), []);
    schemas.ConfigurationInput.properties.bindings = bindings;
    schemas.ManagedField.properties.fieldId = { type: ['string', 'null'] };
    schemas.ManagedField.properties.cannotDelete = { type: 'boolean' };
    schemas.ManagedField.properties.maxLength = { type: 'integer' };
    schemas.ManagedField.properties.options = { type: 'array', items: object({ fieldId: text, name: text }) };
    const issues = { type: 'array', items: object({ sourceKey: { enum: sources }, problem: text }) };
    schemas.Configuration.properties.bindings = bindings;
    schemas.Configuration.properties.mappingIssues = issues;
    schemas.Configuration.required.push('bindings', 'mappingIssues');
    const config = document.paths[internal + '/environments/{environmentId}/config'];
    config.put.description = 'Scoped SUPER_ADMIN only. Explicit target and optional sourceKey-to-existing-field bindings, no inferred name mapping, no creation/deletion/retagging of fields or sections. Existing protected fields and bindings remain usable. Absent bindings retain the current-room mapping or reuse existing tagged bindings in the selected room. Missing bindings save an unready destination and move PENDING requests to NEEDS_CONFIGURATION; invalid explicit bindings return 422. Complete bindings resolve and remap pending drafts atomically, including same-room mapping changes. The normal five required inquiry fields cannot be mapping targets and remain required at approval. Existing final records are unchanged. Clearing both destination IDs returns pending requests to NEEDS_CONFIGURATION.';
    const mapping = structuredClone(config.get);
    mapping.operationId = 'internal_get_itzi_room_field_mappings';
    mapping.summary = 'List compatible existing fields for explicit IT-Zi mapping';
    mapping.description = 'Scoped SUPER_ADMIN only, room must be active and in the environment. Read-only; does not provision settings, fields or sections. Only optional independent text/longtext room fields with sufficient capacity are eligible; canonical inquiry fields cannot be selected.';
    mapping.parameters.push({ name: 'roomId', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } });
    mapping.responses[200].content['application/json'].schema = object({ success: { const: true }, data: object({ roomId: text, ready: { type: 'boolean' }, bindings, fields: { type: 'array', items: ref('ManagedField') }, issues, templateVersion: { type: 'integer' }, templateHash: text }) });
    document.paths[internal + '/environments/{environmentId}/rooms/{roomId}/field-mappings'] = { get: mapping };

    // Seven pre-existing checked-in DTO extensions must survive regeneration.
    schemas.ActionReviewer = { ...object({ id: { type: ['string', 'null'] }, displayName: { type: ['string', 'null'] } }), type: ['object', 'null'] };
    Object.assign(schemas.Intake.properties, { source: { enum: ['ITZI'] }, submittedByName: { type: ['string', 'null'] }, reviewer: ref('ActionReviewer') });
    Object.assign(schemas.RequestContext.properties, { status: { enum: ['PENDING', 'APPROVED', 'REJECTED'] }, reviewedAt: { type: ['string', 'null'] }, reviewer: ref('ActionReviewer') });
    document.info.description += ' P0 update 2026-11-05: bounded credentials, explicit existing-field mapping, single-line subject and required reportedAt, external-only error envelope. Operations, requester authentication agreement and production pilot remain outside this update.';
};
