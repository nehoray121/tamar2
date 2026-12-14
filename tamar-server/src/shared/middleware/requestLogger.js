const createRequestLogger = (logger) => (request, response, next) => {
    const startedAt = process.hrtime.bigint();

    response.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
        const itziPath = /^\/api\/integrations\/itzi\/v2(?:\/|$)/i.test(request.path);
        logger.info('http.request', {
            requestId: request.id,
            method: request.method,
            path: itziPath ? '/api/integrations/itzi/v2' : request.path,
            statusCode: response.statusCode,
            durationMs: Number(durationMs.toFixed(2))
        });
    });

    next();
};

module.exports = createRequestLogger;
