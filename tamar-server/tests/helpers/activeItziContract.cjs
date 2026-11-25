'use strict';
const nodeTest = require('node:test');
const path = require('node:path');
// Explicit contract retirement, not failure-based filtering. Keep every legacy
// assertion in source. Windows/v2.2 replacements run in the ordinary test suite.
const retired = {
    'itzi-acceptance.integration.test.cjs': ['C08:', 'F01 ', 'F06:', 'F07 ', 'local verified example:'],
    'itzi-ou.integration.test.cjs': ['OU08 '],
    'itzi-p0-contract.integration.test.cjs': ['P0 credential expiry', 'P0 legacy expiry'],
    'itzi-on-behalf.integration.test.cjs': ['*'],
    'itzi-manual-binding.integration.test.cjs': ['F12:', 'F06 '],
    'itzi-requester-close.integration.test.cjs': ['*'],
    'itzi-e2e-recovery.integration.test.cjs': ['*'],
    'operations-activity.integration.test.cjs': ['*'],
    'operations-inquiries.integration.test.cjs': ['*'],
    'operations-http.integration.test.cjs': ['real HTTP presence', 'HTTP gates', 'Support narrow', 'optional reports never', 'background lease'],
    'operations-report-replacement-lifecycle.integration.test.cjs': ['intake and approval need no file; requester', 'requester close binds'],
    'operations-professional-client.unit.test.cjs': ['professional contract is reproducible']
};
const reason = 'RETIRED_CONTRACT: Bearer/person /me or external Operations is not active Windows v2.1/v2.2. Original assertions retained; active boundary/lifecycle replacements: itzi-authentication and itzi-support-v22 integration tests.';
function forFile(file) {
    const patterns = retired[path.basename(file)] || [];
    const test = (name, options, callback) => {
        if (typeof options === 'function') { callback = options; options = {}; }
        if (patterns.some(pattern => pattern === '*' || name.startsWith(pattern))) return nodeTest.test(name, { ...options, skip: reason }, callback);
        return nodeTest.test(name, options || {}, callback);
    };
    Object.assign(test, nodeTest.test);
    return { ...nodeTest, test };
}
module.exports = { forFile, retired, reason };
