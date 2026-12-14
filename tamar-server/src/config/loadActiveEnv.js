const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

// Run before application imports: several modules read process.env at load time.
const root = path.resolve(__dirname, '../..');
const additional = fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && /^\.env\./i.test(entry.name))
    .map(entry => entry.name);
if (additional.length) throw new Error(`Only tamar-server/.env is active. Back up and consolidate: ${additional.join(', ')}`);
// IIS supplies the listener and may supply the entire runtime configuration.
const result = dotenv.config({ path: path.join(root, '.env'), override: false, quiet: true });
if (result.error) throw new Error('Cannot read tamar-server/.env');
