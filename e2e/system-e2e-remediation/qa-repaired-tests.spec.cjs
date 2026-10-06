const { test } = require('./helpers.cjs');
require('../system-e2e/form-chain.spec.cjs');
test('[FORM-10] ticket-number copy and advertised template/publication keyboard shortcuts', require('./qa-r02.case.cjs'));
