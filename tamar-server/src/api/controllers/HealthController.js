const { isDatabaseReady, pingDatabase } = require('../../infrastructure/database/database.js');
const AppError = require('../../shared/errors/AppError.js');

const alive = (request, response) => {
    response.status(200).json({
        success: true,
        data: {
            status: 'alive',
            service: 'tamar-server',
            timestamp: new Date().toISOString(),
            uptimeSeconds: Number(process.uptime().toFixed(3))
        }
    });
};

const ready = async (request, response) => {
    const ready = isDatabaseReady() && await pingDatabase();
    if (!ready) {
        throw new AppError({
            statusCode: 503,
            code: 'DATABASE_UNAVAILABLE',
            message: 'The service is not ready'
        });
    }

    response.status(200).json({
        success: true,
        data: {
            status: 'ready',
            database: 'connected',
            timestamp: new Date().toISOString()
        }
    });
};

module.exports = { alive, ready };
