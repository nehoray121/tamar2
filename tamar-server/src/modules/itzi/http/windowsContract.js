const { UUID } = require('../validation.js');
const { personalNumberFormat } = require('../windowsDirectory.js');
const prefix = '/api/integrations/itzi/v2';
const intakeCollectionPath = prefix + '/intake-requests';
const integrationPath = /^\/api\/integrations\/itzi\/v2(?:\/|\?|$)/i;
const logPathScheduled = Symbol('itziLogPathScheduled');
const objectId = '[a-f0-9]{24}';
const intake = new RegExp('^/intake-requests/(?:' + objectId + '|by-external/' + UUID.source.slice(1, -1) + ')$');
const issueReport = new RegExp('^/intake-requests/' + objectId + '/reports/ISSUE_REPORT$');
const workUpdate = new RegExp('^/inquiries/' + objectId + '/work-updates$');
const technicianRooms = new RegExp('^/technicians/' + personalNumberFormat.source.slice(1, -1) + '/rooms$');
const windowsOperationsAvailable = config => config.windowsOperations === true && config.supportV22Enabled !== true;

function scopeFor(config, method, url) {
    if (!url.startsWith(prefix + '/')) return null;
    const [route, query] = url.slice(prefix.length).split('?', 2);
    if (method === 'POST' && route === '/intake-requests' && query === undefined) return 'intake:write';
    if (method === 'GET' && intake.test(route) && query === undefined) return 'intake:read';
    if (config.windowsReports && method === 'POST' && issueReport.test(route)) return 'intake:reports';
    if (config.windowsRequester) {
        if (method === 'GET' && route === '/me/inquiries') return 'inquiries:self';
        if (method === 'POST' && new RegExp('^/me/inquiries/' + objectId + '/close$').test(route)) return 'inquiries:self:close';
    }
    if (windowsOperationsAvailable(config)) {
        if (method === 'GET' && route === '/catalog') return 'catalog:read';
        if (method === 'GET' && (technicianRooms.test(route)
            || new RegExp('^/rooms/' + objectId + '/(?:inquiries|members)$').test(route))) return 'professional:inquiries';
        if (method === 'POST' && new RegExp('^/inquiries/' + objectId + '/(?:claim|assign|work-updates)$').test(route)) return 'professional:inquiries:close';
    }
    if (config.supportV22Enabled && method === 'GET' && route === '/catalog') return 'catalog:read';
    if (config.supportV22Enabled) {
        if (method === 'GET' && (route === '/inquiries' || new RegExp('^/inquiries/' + objectId + '$').test(route))) return 'inquiries:read';
        if (method === 'POST' && new RegExp('^/inquiries/' + objectId + '/close$').test(route)) return 'inquiries:close';
    }
    return null;
}

function redactRequestLogPath(req, res) {
    if (!res || res[logPathScheduled]) return;
    res[logPathScheduled] = true;
    // Both deployed request loggers read req.path on finish. Keep routing and
    // proof verification unchanged, then hide IT-Zi path parameters from them.
    res.prependOnceListener('finish', () => { req.url = prefix; });
}

module.exports = { prefix, intakeCollectionPath, integrationPath, issueReport, workUpdate,
    scopeFor, windowsOperationsAvailable, redactRequestLogPath };
