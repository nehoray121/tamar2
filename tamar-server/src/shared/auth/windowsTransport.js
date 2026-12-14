const AppError = require('../errors/AppError.js');

const requireIisPipe = (port, platform = process.platform) => {
    if (platform !== 'win32' || typeof port !== 'string' || !/^\\\\\.\\pipe\\[a-z0-9_{}.-]+$/i.test(port)) {
        throw new Error('Windows authentication requires the local named pipe supplied by iisnode');
    }
    return port;
};

const isUserPath = url => {
    const path = url.split('?')[0];
    return /^\/api(?:\/|$)/i.test(path)
        && !/^\/api\/(?:health|integrations\/itzi\/v2)(?:\/|$)/i.test(path);
};

const assertWindowsRequestOrigin = (request, allowedOrigins) => {
    const origin = request.headers.origin;
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (origin !== undefined && !allowedOrigins.includes(origin)
        || unsafe && (!allowedOrigins.includes(origin) || request.headers['x-tamar-request'] !== '1')) {
        throw new AppError({ statusCode: 403, code: 'WINDOWS_REQUEST_ORIGIN_DENIED', message: 'The request origin or CSRF header is invalid' });
    }
};

module.exports = { requireIisPipe, isUserPath, assertWindowsRequestOrigin };
