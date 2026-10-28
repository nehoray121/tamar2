'use strict';
// Token-only Support report example. Intake creation and its FrozenBody remain
// separate: retrying this command never submits another intake request.
const { SupportReportClient } = require('./operations-professional-client.cjs');
async function main() {
    const [action, kindOrOperationId, file, version] = process.argv.slice(2);
    const client = new SupportReportClient({ baseUrl: process.env.TAMAR_OPERATIONS_URL, credential: process.env.ITZI_CREDENTIAL,
        id: process.env.ITZI_TARGET_ID, stateFile: process.env.ITZI_CLIENT_STATE_FILE });
    let result;
    if (action === 'metadata') result = await client.reportMetadata();
    else if (action === 'retry') result = await client.retryReport(kindOrOperationId);
    else if (action === 'create') result = await client.report(kindOrOperationId, file, { expectedVersion: 0 });
    else if (action === 'replace') result = await client.replaceReport(kindOrOperationId, file, { expectedVersion: Number(version) });
    else throw Object.assign(new Error(), { code: 'ACTION_REQUIRED_CREATE_REPLACE_RETRY' });
    console.log(JSON.stringify(result, null, 2));
}
if (require.main === module) main().catch(error => { console.error(JSON.stringify({ error: error.code || 'SUPPORT_CLIENT_CONFIGURATION_OR_IO_ERROR', ...(error.status ? { status: error.status } : {}) })); process.exitCode = 1; });
module.exports = { SupportReportClient };
