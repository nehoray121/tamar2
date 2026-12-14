const AppError = require('../../../shared/errors/AppError.js');
const { integrationPath, redactRequestLogPath } = require('./windowsContract.js');

// Mounted after the parsers and all routes so malformed JSON, raw-report parser
// failures and unknown URLs use the same external contract. Internal APIs retain
// their existing handler and envelope.
module.exports = ({ logger }) => (error, req, res, next) => {
    if (!integrationPath.test(req.originalUrl || req.path)) return next(error);
    redactRequestLogPath(req, res);
    if (res.headersSent) return next(error);
    let safe = error instanceof AppError ? error : null;
    if (!safe) {
        const parser = {
            'entity.parse.failed': [400, 'VALIDATION_ERROR', 'The request body contains invalid JSON'],
            'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'The request body is too large'],
            'encoding.unsupported': [400, 'UNSUPPORTED_BODY_ENCODING', 'Use uncompressed UTF-8 content'],
            'charset.unsupported': [400, 'UNSUPPORTED_BODY_ENCODING', 'Use uncompressed UTF-8 content']
        }[error?.type];
        const [statusCode, code, message] = parser || [500, 'INTERNAL_ERROR', 'An unexpected error occurred'];
        safe = { statusCode, code, message };
    }
    const serverFailure = safe.statusCode >= 500;
    const message = serverFailure && safe.statusCode !== 503 ? 'An unexpected error occurred' : safe.message;
    const details = !serverFailure && safe.fieldErrors && typeof safe.fieldErrors === 'object'
        ? Object.entries(safe.fieldErrors).filter(([, problem]) => typeof problem === 'string').map(([field, problem]) => ({ field, problem })) : [];
    const stage = req.itziAuthStage || req.itziStage;
    logger.error('http.itzi_request_failed', { requestId: req.id, method: req.method, statusCode: safe.statusCode, code: safe.code,
        ...(stage ? { stage } : {}) });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Tamar-ITZi-Layer', 'node');
    // IIS owns the Windows challenge on the native path. A failed trust check
    // in Node cannot be repaired by restarting the client's handshake.
    if (safe.statusCode === 401 && !req.itziUsesIisIdentity) res.setHeader('WWW-Authenticate', 'Negotiate');
    if (safe.statusCode === 429 || (safe.statusCode === 503 && safe.code === 'ITZI_IIS_DIRECTORY_UNAVAILABLE')) {
        res.setHeader('Retry-After', '60');
    }
    res.status(safe.statusCode).json({ code: safe.code, message, details });
};
