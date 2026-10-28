const { connectToDatabase, disconnectFromDatabase } = require('../../src/infrastructure/database/database.js');
const { assertTestIsolation, TEST_DATABASE_NAME, TEST_MONGODB_URI } = require('./testDatabase.js');
assertTestIsolation();
const logger = { info() {}, warn() {}, error() {} };
connectToDatabase({ mongodbUri: TEST_MONGODB_URI, mongodbDatabase: TEST_DATABASE_NAME }, logger)
    .then(() => { process.stdout.write('READY\n'); })
    .catch((error) => { process.stderr.write(`${error.code}: ${error.message}\n`); process.exitCode = 1; })
    .finally(disconnectFromDatabase);
