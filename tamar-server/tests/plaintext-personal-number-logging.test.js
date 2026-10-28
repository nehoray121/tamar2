const assert = require('node:assert/strict');
const { test } = require('node:test');
const createErrorHandler = require('../src/shared/middleware/errorHandler.js');

test('database identity values never reach HTTP error logs in development or production', () => {
    for (const nodeEnv of ['development', 'test', 'production']) {
        const syntheticValue = '009876543';
        const error = new Error(`E11000 duplicate key personalNumber: ${syntheticValue}`);
        error.code = 11000;
        let logged, body;
        const handler = createErrorHandler({ nodeEnv, logger: { error: (_event, context) => { logged = context; } } });
        handler(error, { id: 'synthetic-request', method: 'POST', path: '/api/users' }, {
            headersSent: false, setHeader() {}, status() { return this; }, json(value) { body = value; }
        }, () => assert.fail('Unexpected next call'));
        assert.equal(logged.code, 'INTERNAL_ERROR');
        assert.equal(logged.error.message.includes(syntheticValue), false);
        assert.equal(logged.error.stack.includes(syntheticValue), false);
        assert.equal(JSON.stringify(body).includes(syntheticValue), false);
    }
});
