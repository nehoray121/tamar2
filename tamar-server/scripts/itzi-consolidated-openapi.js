module.exports = document => {
    const base = '/api/integrations/itzi/v2';
    const staff = 'professional:inquiries', write = 'professional:inquiries:close';
    const flags = { operations: 'ITZI_WINDOWS_OPERATIONS', requester: 'ITZI_WINDOWS_REQUESTER', reports: 'ITZI_WINDOWS_REPORTS' };
    const schemas = document.components.schemas;
    const ref = name => ({ $ref: '#/components/schemas/' + name });
    const string = { type: 'string' };
    const id = { type: 'string', pattern: '^[a-f0-9]{24}$' };
    const uuid = { type: 'string', format: 'uuid', pattern: require('../src/modules/itzi/validation.js').UUID.source };
    const version = { type: 'integer', minimum: 1 };
    const date = { type: 'string', format: 'date-time' };
    const personalNumber = { type: 'string', pattern: require('../src/modules/itzi/windowsDirectory.js').personalNumberFormat.source, example: 'A0012345' };
    const status = { enum: ['OPEN', 'CLOSED'] };
    const priority = { enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] };
    const role = { enum: ['member', 'manager'] };
    const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
    const array = items => ({ type: 'array', items });
    const list = items => object({ items: array(items), nextPage: { type: ['integer', 'null'], minimum: 1 } });
    const param = (name, schema, where = 'query', required = where === 'path') => ({ name, in: where, required, schema });
    const page = [param('page', { ...version, default: 1 }), param('limit', { ...version, maximum: 100, default: 25 })];
    const key = param('Idempotency-Key', uuid, 'header', true);
    const target = param('inquiryId', id, 'path');
    const room = param('roomId', id, 'path');
    const report = { type: 'string', description: 'Static UTF-8 HTML, up to 2 MiB. No active markup or external resources.' };
    const encoding = { 'application/json': { schema: ref('ExternalError') } };
    const errors = {
        400: ['INVALID_IDEMPOTENCY_KEY', 'ITZI_JSON_REQUIRED'], 401: ['ITZI_WINDOWS_REQUIRED', 'ITZI_WINDOWS_PROOF_INVALID', 'ITZI_WINDOWS_PROOF_REPLAY'],
        403: ['NOT_ROOM_MEMBER', 'NOT_ROOM_MANAGER', 'NOT_ASSIGNEE', 'ITZI_SCOPE_FORBIDDEN', 'ITZI_PERSONAL_NUMBER_MISMATCH', 'ITZI_CATALOG_FORBIDDEN', 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED'],
        404: ['NOT_IMPLEMENTED', 'ITZI_INTAKE_NOT_FOUND', 'ITZI_INQUIRY_NOT_FOUND'], 409: ['ALREADY_ASSIGNED', 'INQUIRY_CLOSED', 'VERSION_CONFLICT', 'IDEMPOTENCY_CONFLICT', 'REPORT_VERSION_CONFLICT', 'MULTIPLE_ASSIGNEES', 'TICKET_CLOSE_BLOCKED'],
        413: ['PAYLOAD_TOO_LARGE', 'REPORT_TOO_LARGE'], 415: ['INVALID_REPORT_CONTENT_TYPE'],
        422: ['UNKNOWN_ITZI_FIELD', 'VALIDATION_ERROR', 'INVALID_STATUS_TRANSITION', 'INVALID_REPORT_HTML', 'INVALID_REPORT_UTF8'],
        429: ['ITZI_RATE_LIMITED'], 500: ['INTERNAL_ERROR'], 503: ['ITZI_DISABLED', 'ITZI_DIRECTORY_UNAVAILABLE', 'ITZI_WINDOWS_BRIDGE_CONFIGURATION']
    };
    const response = (schema, example) => ({ description: 'Authorized result', content: {
        'application/json': { schema, ...(example ? { example } : {}) }
    } });
    const def = (path, method, { title, description, scope, flag, parameters = [], input, example, output, outputExample, mediaType = 'application/json' }) => {
        const responses = { 200: response(output, outputExample) };
        for (const [code, values] of Object.entries(errors)) responses[code] = {
            description: values.join(', '), 'x-error-codes': values, content: encoding,
            ...(code === '429' ? { headers: { 'Retry-After': { schema: { type: 'string' }, example: '60' } } } : {}),
            ...(code === '401' ? { headers: { 'WWW-Authenticate': { schema: string, example: 'Negotiate, NTLM' } } } : {})
        };
        document.paths[base + path] = { [method]: { summary: title, description, security: [{ WindowsConnection: [] }],
            'x-required-scope': scope, 'x-feature-flag': flags[flag], parameters, responses,
            ...(input ? { requestBody: { required: true, content: { [mediaType]: { schema: input, example } } } } : {})
        } };
    };
    document.info.version = '2.3.2';
    document.info.description = 'Tamar IT-Zi Windows integration candidate for the consolidated contract dated 2026-11-26. The wire prefix and intake schema remain v2. Feature flags and scopes are opt-in. Organizational IIS, SharePoint and client acceptance are pending.';
    document.servers = [{ url: 'https://{host}', description: 'Replace the placeholder with the approved organizational IIS host. Use a separate test address.', variables: { host: { default: 'tamar.example.invalid' } } }];
    document.components.securitySchemes.WindowsConnection.description = 'IIS Windows Authentication (Negotiate/Kerberos, NTLM fallback), constrained to the IT-Zi prefix. The server verifies the native IIS connection or an approved signed Windows identity proof. Body fields, caller-supplied identity headers and bearer tokens confer no authority.';
    // Only the external receipt has the Support presentation variant. Do not
    // broaden the object ID schema shared by internal links and route parameters.
    const linkId = schemas.Receipt.properties.linkedInquiryId;
    schemas.Receipt.properties.linkedInquiryId = {
        anyOf: [...linkId.anyOf, { type: 'string', pattern: '^.+-[0-9]{8,}$', example: 'ITZI1-00000001' }],
        description: 'Normally the internal ID or null. Approved receipts for User-Agent IT-Zi also display linkedInquiryNumber here for Support 4.1.23. Use inquiryId from the inquiry list for Operations commands.'
    };
    const requester = schemas.IntakePayload.properties.requester.properties;
    requester.phone = {
        type: 'string', minLength: 1, not: requester.phone.not,
        anyOf: [
            { maxLength: 10 },
            { pattern: '^(?:0[23489]|0[57][0-9])-[0-9]{3}-[0-9]{4}$' }
        ],
        description: 'Up to ten characters after normalizing recognized Israeli phone groups. The original request is preserved.'
    };
    // The verified personal-number profile uses different intake limits from SID mode.
    const native = structuredClone(schemas.IntakePayload);
    const nativeFields = native.properties.requester.properties;
    nativeFields.phone = { type: 'string', minLength: 1, maxLength: 32, not: requester.phone.not };
    nativeFields.claimedPersonalNumber = { type: 'string', pattern: '^\\s*[A-Za-z0-9]{1,32}\\s*$',
        description: 'Reported data only. This does not identify or authorize the caller.' };
    native.description = 'Only for the verified Windows personal-number profile. Room approval rules still apply.';
    schemas.WindowsPersonalNumberIntake = native;
    document.paths[base + '/intake-requests'].post.requestBody.content['application/json'].schema = {
        anyOf: [ref('IntakePayload'), ref('WindowsPersonalNumberIntake')],
        description: 'Use IntakePayload for SID authentication. The identity mode is determined by the server.'
    };
    for (const name of ['Client', 'ClientInput']) {
        schemas[name].properties.scopes.description = 'Explicit Windows integration scopes. Feature flags, current client grants and current account authorization are checked independently.';
    }
    for (const [path, methods] of Object.entries(document.paths)) {
        if (!path.startsWith(base + '/')) continue;
        for (const operation of Object.values(methods)) {
            if (!operation.responses) continue;
            for (const [code, result] of Object.entries(operation.responses)) {
                if (Number(code) < 400) continue;
                const media = result.content?.['application/json'];
                result.content = { 'application/json': { schema: ref('ExternalError'),
                    ...(media?.examples ? { examples: Object.fromEntries(Object.entries(media.examples).map(([name, example]) => {
                        const error = example.value?.error || example.value;
                        return [name, { ...example, value: { code: error.code, message: error.message, details: error.details || [] } }];
                    })) } : {})
                } };
            }
            if (!operation.responses['404']) operation.responses['404'] = { description: 'Unknown resource or NOT_IMPLEMENTED', content: encoding };
            operation.responses['404']['x-error-codes'] = ['NOT_IMPLEMENTED', 'ITZI_INTAKE_NOT_FOUND', 'ITZI_INQUIRY_NOT_FOUND', 'ITZI_OU_NOT_FOUND'];
        }
    }
    const receipt = document.paths[base + '/intake-requests/{intakeRequestId}'].get;
    const recover = document.paths[base + '/intake-requests/by-external/{externalRequestId}'].get;
    for (const op of [receipt, recover]) op.description = 'Read the current receipt only for the verified submitting account. Historical receipts with no verified Windows owner cannot be retrieved by GET.';
    document.paths[base + '/intake-requests'].post.description = 'Windows-authenticated intake with exact OU routing. The requester object is reported data. For the verified owner an exact retry returns 200 with the same intake ID and the current receipt state. A historical receipt without verified Windows ownership returns the same 404 as an inaccessible receipt, even on an exact retry. It remains available to authorized Tamar reviewers.';
    for (const methods of Object.values(document.paths)) {
        for (const operation of Object.values(methods)) {
            if (operation['x-feature-flag'] === 'ITZI_SUPPORT_V22_ENABLED' && operation !== document.paths[base + '/catalog'].get) {
                operation.description += ' Historical intake without a verified Windows owner is excluded. The current connection still authorizes the existing v2.2 contract.';
            }
        }
    }
    const legacyCatalog = document.paths[base + '/catalog'].get;
    schemas.DirectorCatalog = object({ environments: array(object({ ou: { type: 'string', pattern: '^[0-9]{1,10}$' }, name: string })),
        rooms: array(object({ roomId: id, name: string, ou: { type: 'string', pattern: '^[0-9]{1,10}$' } })) });
    def('/catalog', 'get', { title: 'Read the authorized Director catalog', scope: 'catalog:read', flag: 'operations', output: { oneOf: [ref('DirectorCatalog'), ref('SupportCatalog')] },
        description: 'The existing Support v2.2 catalog is selected whenever ITZI_SUPPORT_V22_ENABLED is on. The conflicting Operations extension stays unavailable. In a Director-only profile, ITZI_WINDOWS_OPERATIONS selects the Director catalog and an explicit Director grant is required.' });
    const catalog = document.paths[base + '/catalog'].get;
    catalog['x-legacy-mode'] = { flag: legacyCatalog['x-feature-flag'], parameters: legacyCatalog.parameters, takesPrecedence: true };
    schemas.TechnicianRoom = object({ roomId: id, name: string, role });
    schemas.TechnicianMember = object({ personalNumber: string, displayName: string, role, assigneeCode: string });
    schemas.RoomInquiry = object({ inquiryId: id, inquiryNumber: string, subject: string, description: string, status, priority,
        createdAt: date, slaDueAt: { ...date, type: ['string', 'null'] }, requester: object({ personalNumber: string, displayName: string, phone: string }),
        room: string, assignee: string, assigneeName: string, assigneeCode: string, version,
        assignees: array(object({ personalNumber: string, displayName: string, assigneeCode: string })),
        externalRequestId: uuid, device: object({ hostname: string })
    });
    schemas.RoomInquiry.required = schemas.RoomInquiry.required.filter(name => !['externalRequestId', 'device'].includes(name));
    schemas.CommandInquiry = object({ inquiryId: id, inquiryNumber: string, status, version });
    def('/technicians/{personalNumber}/rooms', 'get', { title: 'Read the rooms of the authenticated technician', scope: staff, flag: 'operations',
        parameters: [param('personalNumber', personalNumber, 'path'), ...page], output: list(ref('TechnicianRoom')), outputExample: { items: [], nextPage: null },
        description: 'The selector must match the approved AD personal number of the current Windows SID. Active direct room memberships only.' });
    def('/rooms/{roomId}/members', 'get', { title: 'Read assignable room members', scope: staff, flag: 'operations',
        parameters: [room, ...page], output: list(ref('TechnicianMember')), description: 'Current direct room manager required. An empty personalNumber means no matching account mapping. Dispatch codes are disabled and assigneeCode is always empty.' });
    def('/rooms/{roomId}/inquiries', 'get', { title: 'Read open inquiries in a room', scope: staff, flag: 'operations',
        parameters: [room, param('status', { const: 'open' }), ...page], output: list(ref('RoomInquiry')), description: 'Current direct room member only. The existing SLA due date is read without recalculation. assignees includes all current assignees.' });
    for (const action of ['claim', 'assign']) {
        const manager = action === 'assign';
        def('/inquiries/{inquiryId}/' + action, 'post', { title: manager ? 'Assign a room inquiry' : 'Claim an unassigned inquiry', scope: write, flag: 'operations',
            parameters: [target, { ...key, required: false }], output: ref('CommandInquiry'), input: object({ expectedVersion: version,
                assigneePersonalNumber: personalNumber, ...(manager ? { assignedByPersonalNumber: personalNumber } : {}) },
                ['assigneePersonalNumber', ...(manager ? ['assignedByPersonalNumber'] : [])]),
            example: { assigneePersonalNumber: '0012345', ...(manager ? { assignedByPersonalNumber: '0098129' } : {}) },
            description: manager ? 'Requires direct room manager, matching actor number, and eligible target. Without expectedVersion the command can set an initial assignee or leave the same assignee in place. Replacing an assignee requires the expected version. Use Tamar for multiple-assignee sets.'
                : 'Requires current room membership. The assignee number must match the verified caller. A competing claim fails with ALREADY_ASSIGNED. Without an Idempotency-Key, a repeat claim by the same current assignee returns the current state without another write.' });
    }
    def('/inquiries/{inquiryId}/work-updates', 'post', { title: 'Record treatment or close an assigned inquiry', scope: write, flag: 'operations',
        parameters: [target, key], output: ref('CommandInquiry'), input: object({ expectedVersion: version, updateId: uuid,
            status: { enum: ['in_progress', 'waiting_customer', 'resolved', 'closed'] }, treatmentText: { type: 'string', minLength: 3, maxLength: 2000 },
            appVersion: { type: 'string', maxLength: 50 }, treatmentReportHtml: report, priority, subject: { type: 'string', minLength: 3, maxLength: 200 }
        }, ['updateId', 'status', 'treatmentText']),
        example: { updateId: '6e12c612-14ac-44f3-a054-00f8a1f663d4', status: 'resolved', treatmentText: 'פעולה: בדיקת חיבור\nתוצאה: החיבור חזר' },
        description: 'The current assignee is required. updateId equals Idempotency-Key. Without expectedVersion, the server uses the first version read for this command. resolved and closed require substantive treatment beyond the blank template. Closing stores the summary and fills an empty eligible treatment field or replaces the same operator’s own progress at the exact current version. Other treatment is preserved. Open updates require a visible active text field or an unconfigured field. Inline reports require ITZI_WINDOWS_REPORTS and cannot replace an existing report.' });
    def('/me/inquiries', 'get', { title: 'Read inquiries owned by the authenticated Windows account', scope: 'inquiries:self', flag: 'requester',
        parameters: [...page, param('status', status), param('search', { type: 'string', maxLength: 200 })], output: list(ref('PublicInquiry')),
        description: 'Only current public links for the verified originating Windows submitter. Historical, manual and on-behalf inquiries receive no inferred ownership.' });
    def('/me/inquiries/{inquiryId}/close', 'post', { title: 'Close the authenticated Windows submitter’s own inquiry', scope: 'inquiries:self:close', flag: 'requester',
        parameters: [target, key], output: ref('CommandInquiry'), input: object({ expectedVersion: version, closureSummary: { type: 'string', minLength: 3, maxLength: 2000 } }),
        example: { expectedVersion: 7, closureSummary: 'התקלה נפתרה' }, description: 'Requires inquiries:self and inquiries:self:close, verified ownership, operational room and current version.' });
    def('/intake-requests/{intakeRequestId}/reports/ISSUE_REPORT', 'post', { title: 'Attach a static issue report to an owned intake', scope: 'intake:reports', flag: 'reports',
        parameters: [param('intakeRequestId', id, 'path'), param('expectedVersion', { type: 'integer', minimum: 0 }, 'query', true), key],
        mediaType: 'text/html', input: report, example: '<!doctype html><html><body><p>תיאור התקלה</p></body></html>',
        output: object({ operation: ref('OperationsReportOperation'), current: ref('OperationsReportMetadata') }),
        description: 'The current verified Windows owner is required. Use version zero for the first report. Uses existing report versioning and protected Tamar preview/download.' });
    for (const [path, methods] of Object.entries(document.paths)) {
        if (!path.startsWith(base + '/')) continue;
        for (const operation of Object.values(methods)) {
            if (operation['x-feature-flag'] === 'ITZI_WINDOWS_OPERATIONS' && path !== base + '/catalog') {
                operation.description += ' This extension is unavailable while ITZI_SUPPORT_V22_ENABLED is on.';
                if (operation === methods.get) {
                    operation.parameters = operation.parameters.map(p => p.name === 'limit'
                        ? { ...p, schema: { ...p.schema, default: 100 } } : p);
                    operation.description += ' With no page or limit, the first page contains up to 100 rows. For User-Agent IT-Zi Operations the server combines up to ten pages with an 8 MiB aggregation threshold. Follow nextPage when present. Explicit page without limit defaults to 25.';
                }
            }
            const unavailable = operation.responses?.['503'];
            if (unavailable) unavailable['x-error-codes'] = [...new Set([...(unavailable['x-error-codes'] || []), 'ITZI_WINDOWS_REPLAY_STORE_UNAVAILABLE'])];
        }
        if (methods.post?.parameters?.some(parameter => parameter.in === 'header' && parameter.name === 'Idempotency-Key')
            && path !== base + '/intake-requests') {
            methods.post.description += ' A replay with the same key and content by a caller whose authorization still holds returns the stored command response.';
        }
    }
};
