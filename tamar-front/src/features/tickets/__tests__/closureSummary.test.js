import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { closureSummaryError } from '../domain/closureSummary.js';
const require = createRequire(import.meta.url);
const { parseCloseTicket } = require('../../../../../tamar-server/src/modules/tickets/validation/ticketValidation.js');
for (const input of ['', '  ', 'א', 'אב', 'אבג', 'אבגד', 'x'.repeat(4999), 'x'.repeat(5000), 'x'.repeat(5001), '  אבג  ', 'ﬃ', 'Ⅻ', 'ab\ncd', 'ab\tcd', '\nabc\n', 'ab\u007fcd']) {
    test(`closure matches authoritative server contract: ${JSON.stringify(input.length > 20 ? `${input.length} characters` : input)}`, () => {
        const request = { body: { closureSummary: input } }; let error;
        parseCloseTicket(request, {}, result => { error = result; });
        assert.equal(Boolean(closureSummaryError(input)), Boolean(error));
        if (!error) assert.equal(request.ticketInput.closureSummary, input.normalize('NFKC').trim());
    });
}
