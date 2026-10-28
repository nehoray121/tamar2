const { extractBearerToken } = require('../../../shared/auth/AccessTokenVerifier.js');
const v = require('../validation.js');
const { assertEnabled } = require('../config.js');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const singleHeader = (req, name, required = false) => {
    const count = req.rawHeaders.filter((h, i) => i % 2 === 0 && h.toLowerCase() === name).length;
    if (count > 1 || (required && count !== 1)) v.fail(400, 'INVALID_OPERATIONS_HEADER', `Supply ${required ? 'exactly' : 'at most'} one ${name}`);
    return req.headers[name];
};
const send = (res, data) => res.json({ success: true, data });
class ItziOperationsController {
    constructor(operations, config) { this.operations = operations; this.config = config; }
    authorize(scope) {
        return wrap(async (req, res, next) => {
            assertEnabled(this.config);
            req.operationsContext = await this.operations.access.authenticate(extractBearerToken(req, 16384), scope, singleHeader(req, 'x-itzi-user-token', true));
            next();
        });
    }
    authorizeSupport = wrap(async (req, res, next) => {
        assertEnabled(this.config);
        req.operationsContext = await this.operations.access.authenticateSupport(extractBearerToken(req, 16384));
        next();
    });
    authorizeInternal = (req, res, next) => {
        req.operationsContext = { kind: 'INTERNAL', actorId: req.user._id };
        req.operationsType = req.params.type;
        next();
    };
    presence(action) {
        return wrap(async (req, res) => {
            if (!req.is('application/json')) v.fail(400, 'ITZI_JSON_REQUIRED', 'Content-Type must be application/json');
            v.keys({ ...req.query }, []);
            const args = [req.operationsContext, req.operationsType, req.params.id];
            if (action !== 'open') args.push(req.params.sessionId);
            res.status(action === 'open' ? 201 : 200).json(await this.operations.activity[action](...args, req.body));
        });
    }
    upload = wrap(async (req, res) => {
        v.keys({ ...req.query }, []);
        if (singleHeader(req, 'x-itzi-closure-version') !== undefined) v.fail(400, 'OBSOLETE_REPORT_CLOSURE_VERSION', 'Use the current treatment cycle before explicit closure');
        if (req.operationsContext.kind === 'SUPPORT' && req.params.kind !== 'ISSUE_REPORT') v.fail(403, 'SUPPORT_REPORT_FORBIDDEN', 'Support may only write an issue report');
        const numberHeader = (name, required, code) => {
            const value = singleHeader(req, name, required);
            if (value === undefined) return undefined;
            if (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) v.fail(400, code, `${name} must be a nonnegative safe integer`);
            return Number(value);
        };
        const result = await this.operations.reports.upload(req.operationsContext, req.operationsType, req.params.id, req.params.kind, {
            externalReportId: singleHeader(req, 'x-itzi-report-id', true),
            expectedVersion: numberHeader('x-itzi-report-version', true, 'REPORT_VERSION_REQUIRED'),
            ...(req.params.kind === 'TREATMENT_REPORT' ? { treatmentCycle: numberHeader('x-itzi-treatment-cycle', true, 'REPORT_TREATMENT_CYCLE_REQUIRED') }
                : singleHeader(req, 'x-itzi-treatment-cycle') !== undefined ? { treatmentCycle: numberHeader('x-itzi-treatment-cycle', false, 'REPORT_TREATMENT_CYCLE_REQUIRED') } : {}),
            contentType: req.headers['content-type']
        }, req.body);
        if (!result.replayed) {
            const resource = await this.operations.access.reportWriter(req.operationsContext, req.operationsType, req.params.id);
            this.operations.realtimePublisher.changed('itzi:reports-changed', resource);
        }
        res.status(result.replayed ? 200 : 201);
        if (req.operationsContext.kind === 'INTERNAL') send(res, result);
        else res.json(result);
    });
    supportMetadata = wrap(async (req, res) => {
        v.keys({ ...req.query }, []);
        res.json(await this.operations.reports.writerMetadata(req.operationsContext, 'intake', req.params.id));
    });
    professionalInquiries = wrap(async (req, res) => res.json(await this.operations.inquiries.list(req.operationsContext, req.query)));
    professionalInquiry = wrap(async (req, res) => {
        v.keys({ ...req.query }, []);
        res.json(await this.operations.inquiries.detail(req.operationsContext, req.params.id));
    });
    professionalClose = wrap(async (req, res) => {
        v.keys({ ...req.query }, []);
        if (!req.is('application/json')) v.fail(400, 'ITZI_JSON_REQUIRED', 'Content-Type must be application/json');
        res.json(await this.operations.inquiries.close(req.operationsContext, req.params.id, req.body));
    });
    professionalDetail = wrap(async (req, res) => {
        v.keys({ ...req.query }, []);
        const resource = await this.operations.access.reportWriter(req.operationsContext, req.operationsType, req.params.id);
        const metadata = await this.operations.reports.writerMetadata(req.operationsContext, req.operationsType, req.params.id);
        res.json({ id: resource.id, type: resource.type, resourceId: resource.resourceId,
            status: resource.ticket?.status || resource.intake?.status, version: resource.ticket?.version ?? null,
            closedAt: resource.ticket?.closedAt ?? null, ...metadata });
    });
    summaries = wrap(async (req, res) => {
        v.keys(req.body, ['targets']);
        send(res, await this.operations.activity.summaries(req.user._id, req.body.targets));
    });
    detail = wrap(async (req, res) => send(res, await this.operations.activity.detail(req.user._id, req.params.type, req.params.id)));
    reports = wrap(async (req, res) => send(res, await this.operations.reports.metadata(req.user._id, req.params.type, req.params.id)));
    file(action) {
        return wrap(async (req, res) => {
            v.keys({ ...req.query }, ['version']);
            if (typeof req.query.version !== 'string' || !/^[1-9][0-9]*$/.test(req.query.version) || !Number.isSafeInteger(Number(req.query.version))) v.fail(400, 'REPORT_VERSION_REQUIRED', 'A positive report version is required');
            const result = await this.operations.reports[action](req.user._id, req.params.type, req.params.id, req.params.reportId, Number(req.query.version));
            res.set(result.headers).send(action === 'preview' ? result.html : result.buffer);
        });
    }
}
module.exports = ItziOperationsController;
