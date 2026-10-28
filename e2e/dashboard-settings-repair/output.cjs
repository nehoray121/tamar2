const fs = require('node:fs');
const path = require('node:path');
// Evidence was moved by the workspace owner. Never recreate the former project/artifacts directory.
const output = path.resolve(process.env.TAMAR_REPAIR_OUTPUT || path.join(__dirname, '../../../tamar-backup/artifacts/dashboard-settings-repair-20261021'));
if (!fs.existsSync(output)) throw new Error(`The relocated QA evidence directory is not ready: ${output}`);
module.exports = output;
