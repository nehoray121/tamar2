const AppError = require('../../../shared/errors/AppError.js');

// Mounted after the parsers and all routes so malformed JSON, raw-report parser
// failures and unknown URLs use the same external contract. Internal APIs retain
// their existing handler and envelope.
module.exports = ({ logger }) => (error, req, res, next) => {
    if (!/^\/api\/integrations\/itzi\/v2(?:\/|\?|$)/.test(req.originalUrl || req.path)) return next(error);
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
    logger.error('http.itzi_request_failed', { requestId: req.id, method: req.method, statusCode: safe.statusCode, code: safe.code });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Tamar-ITZi-Layer', 'node');
    if (safe.statusCode === 401) res.setHeader('WWW-Authenticate', 'Negotiate');
    if (safe.statusCode === 429) res.setHeader('Retry-After', '60');
    res.status(safe.statusCode).json({ code: safe.code, message, details });
};
