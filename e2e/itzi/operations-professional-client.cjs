'use strict';
// Runnable reference client; no Operations application or organizational login is implied.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const failure = (code, status) => Object.assign(new Error(code), { code, ...(status ? { status } : {}) });
const hash = buffer => createHash('sha256').update(buffer).digest('hex');

class OperationsProfessionalClient {
    constructor({ baseUrl, credential, personToken, type, id, stateFile, fetchImpl = fetch, supportReportsOnly = false }) {
        const url = new URL(baseUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
            || (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw failure('HTTPS_OR_LOCALHOST_REQUIRED');
        const targeted = type !== undefined || id !== undefined;
        if ((targeted || supportReportsOnly) && (!['intake', 'inquiry'].includes(type) || !/^[a-fA-F0-9]{24}$/.test(id || ''))) throw failure('INVALID_TARGET');
        if (!credential || (!personToken && !supportReportsOnly) || (targeted && !stateFile)) throw failure('CREDENTIAL_PERSON_TOKEN_AND_STATE_FILE_REQUIRED');
        if (supportReportsOnly && type !== 'intake') throw failure('SUPPORT_REPORTS_REQUIRE_OWN_INTAKE');
        Object.assign(this, { credential, personToken, fetchImpl, supportReportsOnly });
        this.baseUrl = url.origin; this.type = targeted ? type : null; this.id = targeted ? id.toLowerCase() : null; this.stateFile = stateFile ? path.resolve(stateFile) : null;
        this.targetPath = targeted ? `/api/integrations/itzi/v2/${supportReportsOnly ? '' : 'professional/'}${type === 'intake' ? 'intake-requests' : 'inquiries'}/${this.id}` : null;
        this.data = this.stateFile && fs.existsSync(this.stateFile) ? JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) : { type: this.type, id: this.id, origin: this.baseUrl, uploads: {} };
        if (this.data.type !== this.type || this.data.id !== this.id || this.data.origin !== this.baseUrl) throw failure('STATE_FILE_TARGET_MISMATCH');
        if (this.data.reportClientMode && this.data.reportClientMode !== (supportReportsOnly ? 'support' : 'professional')) throw failure('STATE_FILE_CLIENT_MODE_MISMATCH');
        this.data.reportClientMode = supportReportsOnly ? 'support' : 'professional';
        this.data.reportOperations ||= {}; this.data.latestReportOperationByKind ||= {}; this.data.currentReports ||= {};
        this.queue = Promise.resolve();
    }
    save() {
        if (!this.stateFile) throw failure('STATE_FILE_REQUIRED');
        // Never persist credentials, JWTs or a second HTML copy in retry state.
        const temporary = this.stateFile + '.' + randomUUID() + '.tmp';
        fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        fs.renameSync(temporary, this.stateFile);
    }
    serialize(action) {
        const current = this.queue.then(action);
        this.queue = current.catch(() => {});
        return current;
    }
    requireTarget() { if (!this.targetPath) throw failure('PROFESSIONAL_TARGET_REQUIRED'); }
    async request(suffix = '', { method = 'GET', body, headers = {}, targetPath = this.targetPath } = {}) {
        if (!targetPath) throw failure('PROFESSIONAL_TARGET_REQUIRED');
        let response;
        try {
            response = await this.fetchImpl(this.baseUrl + targetPath + suffix, { method, signal: AbortSignal.timeout(30000),
                headers: { Authorization: `Bearer ${this.credential}`, ...(!this.supportReportsOnly ? { 'X-ITZI-User-Token': this.personToken } : {}), ...headers }, ...(body !== undefined ? { body } : {}) });
        } catch { throw failure('RESULT_UNKNOWN_RETRY_FROZEN_COMMAND'); }
        let value;
        try { value = await response.json(); } catch { throw failure('RESULT_UNKNOWN_RETRY_FROZEN_COMMAND', response.status); }
        if (!response.ok) throw failure(typeof value?.error?.code === 'string' ? value.error.code : 'OPERATIONS_HTTP_ERROR', response.status);
        return value;
    }
    detail() { if (this.supportReportsOnly) return Promise.reject(failure('SUPPORT_REPORT_CLIENT_HAS_NO_PROFESSIONAL_DETAIL')); return this.request(); }
    inquiries(query = {}) {
        if (this.supportReportsOnly) return Promise.reject(failure('SUPPORT_REPORT_CLIENT_HAS_NO_PROFESSIONAL_INQUIRIES'));
        return this.request('?' + new URLSearchParams(query), { targetPath: '/api/integrations/itzi/v2/professional/inquiries' });
    }
    inquiry() {
        if (this.supportReportsOnly || this.type !== 'inquiry') return Promise.reject(failure('PROFESSIONAL_INQUIRY_TARGET_REQUIRED'));
        return this.request('/details');
    }
    async sendCloseCommand() {
        if (this.supportReportsOnly || this.type !== 'inquiry') throw failure('PROFESSIONAL_INQUIRY_TARGET_REQUIRED');
        const command = this.data.pendingClose || this.data.lastClose;
        if (!command) throw failure('NO_SAVED_CLOSE_COMMAND');
        const result = await this.request('/close', { method: 'POST', body: command.body, headers: { 'Content-Type': 'application/json' } });
        this.data.lastClose = command; delete this.data.pendingClose; this.data.inquiry = result; this.save();
        return result;
    }
    closeInquiry(command) {
        return this.serialize(async () => {
            if (this.supportReportsOnly || this.type !== 'inquiry') throw failure('PROFESSIONAL_INQUIRY_TARGET_REQUIRED');
            if (this.data.pendingClose) throw failure('RESOLVE_PENDING_COMMAND_FIRST');
            if (!command || !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 || typeof command.closureSummary !== 'string') throw failure('VERSION_AND_CLOSURE_SUMMARY_REQUIRED');
            // Persist the exact command before I/O. Never upgrade its version
            // after 409 or attach a newer report behind the user's choice.
            this.data.pendingClose = { body: JSON.stringify(command) }; this.save();
            return this.sendCloseCommand();
        });
    }
    retryClose() { return this.serialize(() => this.sendCloseCommand()); }
    reportMetadata() { return this.request(this.supportReportsOnly ? '/reports' : ''); }
    async sendPresence() {
        this.requireTarget();
        const pending = this.data.pendingPresence;
        if (!pending) throw failure('NO_PENDING_PRESENCE_COMMAND');
        const value = await this.request(pending.suffix, { method: 'POST', body: pending.body, headers: { 'Content-Type': 'application/json' } });
        this.data.session = value;
        delete this.data.pendingPresence;
        this.save();
        return value;
    }
    open({ newSession = false } = {}) {
        if (this.supportReportsOnly) return Promise.reject(failure('SUPPORT_REPORT_CLIENT_HAS_NO_PRESENCE'));
        return this.serialize(async () => {
            this.requireTarget();
            if (this.data.pendingPresence && !newSession) {
                if (this.data.pendingPresence.action !== 'open') throw failure('RESOLVE_PENDING_COMMAND_FIRST');
                return this.sendPresence();
            }
            if (this.data.session && !newSession) throw failure('EXPLICIT_NEW_OPENING_REQUIRED');
            // Caller asserts a real new opening. Old sessions expire server-side;
            // never do this automatically to hide a sequence/authorization conflict.
            this.stopHeartbeats();
            const sessionId = randomUUID();
            this.data.pendingPresence = { action: 'open', suffix: '/presence/sessions', body: JSON.stringify({ sessionId, sequence: 1 }) };
            delete this.data.session;
            this.save();
            return this.sendPresence();
        });
    }
    presence(action, state) {
        if (this.supportReportsOnly) return Promise.reject(failure('SUPPORT_REPORT_CLIENT_HAS_NO_PRESENCE'));
        return this.serialize(async () => {
            this.requireTarget();
            if (!['heartbeat', 'state', 'leave'].includes(action)) throw failure('INVALID_PRESENCE_ACTION');
            if (this.data.pendingPresence) throw failure('RESOLVE_PENDING_COMMAND_FIRST');
            const session = this.data.session;
            if (!session || session.status !== 'ACTIVE' || Date.parse(session.expiresAt) <= Date.now()) throw failure('SESSION_ENDED_EXPLICIT_NEW_OPENING_REQUIRED');
            const body = { sequence: session.sequence + 1 };
            if (action === 'state') {
                if (!['VIEWING', 'WORKING'].includes(state)) throw failure('INVALID_STATE');
                body.state = state;
                if (state === 'WORKING') body.workingReason = 'EXPLICIT_TREATMENT_MODE';
            }
            this.data.pendingPresence = { action, suffix: `/presence/sessions/${session.sessionId}/${action}`, body: JSON.stringify(body) };
            this.save();
            return this.sendPresence();
        });
    }
    retryPresence() { return this.serialize(() => this.sendPresence()); }
    startHeartbeats({ isVisible = () => true, onError = () => {} } = {}) {
        this.requireTarget();
        this.stopHeartbeats();
        const seconds = this.data.session?.heartbeatSeconds || 15;
        this.timer = setInterval(() => {
            if (!isVisible() || this.heartbeatPending || this.data.pendingPresence) return;
            this.heartbeatPending = true;
            this.presence('heartbeat').catch(error => { this.stopHeartbeats(); onError(error); }).finally(() => { this.heartbeatPending = false; });
        }, seconds * 1000);
        return () => this.stopHeartbeats();
    }
    stopHeartbeats() { clearInterval(this.timer); this.timer = null; }
    prepareReportCommand(kind, file, { expectedVersion, treatmentCycle } = {}) {
        this.requireTarget();
        if (!['ISSUE_REPORT', 'TREATMENT_REPORT'].includes(kind)) throw failure('INVALID_REPORT_KIND');
        if (this.supportReportsOnly && kind !== 'ISSUE_REPORT') throw failure('SUPPORT_REPORT_CLIENT_ISSUE_ONLY');
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw failure('EXPLICIT_REPORT_VERSION_REQUIRED');
        if (kind === 'TREATMENT_REPORT' ? !Number.isSafeInteger(treatmentCycle) || treatmentCycle < 0 : treatmentCycle !== undefined) throw failure('SERVER_TREATMENT_CYCLE_REQUIRED');
        const sourcePath = path.resolve(file), bytes = fs.readFileSync(sourcePath), sha256 = hash(bytes), operationId = randomUUID();
        this.data.reportOperations[operationId] = { operationId, kind, sourcePath, sha256, expectedVersion, ...(treatmentCycle !== undefined ? { treatmentCycle } : {}) };
        this.data.latestReportOperationByKind[kind] = operationId;
        this.save();
        return operationId;
    }
    prepareReport(kind, file, options) { return this.serialize(() => this.prepareReportCommand(kind, file, options)); }
    async sendReportCommand(operationId) {
        this.requireTarget();
        const record = this.data.reportOperations[operationId];
        if (!record) throw failure('NO_SAVED_REPORT_OPERATION');
        const bytes = fs.readFileSync(record.sourcePath);
        if (hash(bytes) !== record.sha256) throw failure('FROZEN_REPORT_CHANGED');
        const result = await this.request('/reports/' + record.kind, { method: 'POST', body: bytes, headers: {
            'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': record.operationId,
            'X-ITZI-Report-Version': String(record.expectedVersion),
            ...(record.treatmentCycle !== undefined ? { 'X-ITZI-Treatment-Cycle': String(record.treatmentCycle) } : {})
        } });
        // Receipts describe the requested operation independently of the current
        // slot. A replay after replacement never promotes the older operation.
        record.receipt = result;
        if (result.current) this.data.currentReports[record.kind] = result.current;
        this.save(); return result;
    }
    sendReport(operationId) { return this.serialize(() => this.sendReportCommand(operationId)); }
    report(kind, file, options = {}) {
        if (options.expectedVersion !== 0) return Promise.reject(failure('FIRST_UPLOAD_REQUIRES_VERSION_ZERO'));
        return this.serialize(() => this.sendReportCommand(this.prepareReportCommand(kind, file, options)));
    }
    replaceReport(kind, file, options = {}) {
        if (!Number.isSafeInteger(options.expectedVersion) || options.expectedVersion < 1) return Promise.reject(failure('REPLACEMENT_REQUIRES_OBSERVED_VERSION'));
        return this.serialize(() => this.sendReportCommand(this.prepareReportCommand(kind, file, options)));
    }
    retryReport(operationIdOrKind) {
        return this.serialize(() => this.sendReportCommand(this.data.reportOperations[operationIdOrKind] ? operationIdOrKind : this.data.latestReportOperationByKind[operationIdOrKind]));
    }
}

// Narrow Support example: an integration credential with intake:reports may
// write ISSUE_REPORT only for an intake owned by that same integration client.
class SupportReportClient extends OperationsProfessionalClient {
    constructor(options) { super({ ...options, type: 'intake', personToken: undefined, supportReportsOnly: true }); }
}

async function main() {
    const [action, first, second, ...rest] = process.argv.slice(2);
    const client = new OperationsProfessionalClient({ baseUrl: process.env.TAMAR_OPERATIONS_URL, credential: process.env.ITZI_CREDENTIAL,
        personToken: process.env.ITZI_PROFESSIONAL_TOKEN, type: process.env.ITZI_TARGET_TYPE, id: process.env.ITZI_TARGET_ID,
        stateFile: process.env.ITZI_CLIENT_STATE_FILE });
    let result;
    if (action === 'detail') result = await client.detail();
    else if (action === 'inquiries') result = await client.inquiries(first ? JSON.parse(first) : {});
    else if (action === 'inquiry') result = await client.inquiry();
    else if (action === 'close') result = await client.closeInquiry(JSON.parse(fs.readFileSync(first, 'utf8')));
    else if (action === 'retry-close') result = await client.retryClose();
    else if (action === 'open') result = await client.open({ newSession: first === '--new-session' });
    else if (action === 'heartbeat' || action === 'leave') result = await client.presence(action);
    else if (action === 'working' || action === 'viewing') result = await client.presence('state', action === 'working' ? 'WORKING' : 'VIEWING');
    else if (action === 'retry-presence') result = await client.retryPresence();
    else if (action === 'retry-report') result = await client.retryReport(first);
    else if (['report', 'replace-report', 'prepare-report'].includes(action)) {
        const versionIndex = rest.indexOf('--expected-version'), cycleIndex = rest.indexOf('--treatment-cycle');
        const options = { expectedVersion: versionIndex >= 0 ? Number(rest[versionIndex + 1]) : undefined, ...(cycleIndex >= 0 ? { treatmentCycle: Number(rest[cycleIndex + 1]) } : {}) };
        result = await client[action === 'replace-report' ? 'replaceReport' : action === 'prepare-report' ? 'prepareReport' : 'report'](first, second, options);
    } else throw failure('ACTION_REQUIRED_DETAIL_OPEN_HEARTBEAT_WORKING_VIEWING_LEAVE_RETRY_PRESENCE_REPORT_RETRY_REPORT');
    console.log(JSON.stringify(result, null, 2));
}
if (require.main === module) main().catch(error => {
    // Neither requests, authorization headers nor exception causes are printed.
    console.error(JSON.stringify({ error: error.code || 'CLIENT_CONFIGURATION_OR_IO_ERROR', ...(error.status ? { status: error.status } : {}) }));
    process.exitCode = 1;
});
module.exports = { OperationsProfessionalClient, SupportReportClient };
