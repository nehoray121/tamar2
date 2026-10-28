const fs = require('node:fs');
async function main() {
    const [action, input, closeInput] = process.argv.slice(2);
    const base = new URL(process.env.ITZI_TEST_BASE_URL || 'http://127.0.0.1:3001');
    if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.username || base.password) throw new Error('The fake client is restricted to a local isolated test server');
    if (!process.env.ITZI_TEST_CREDENTIAL) throw new Error('Set ITZI_TEST_CREDENTIAL issued for synthetic isolated test data');
    const headers = { Authorization: `Bearer ${process.env.ITZI_TEST_CREDENTIAL}` };
    if (process.env.ITZI_TEST_USER_TOKEN) headers['X-ITZI-User-Token'] = process.env.ITZI_TEST_USER_TOKEN;
    let path, body, method = 'GET';
    if (action === 'submit') {
        body = fs.readFileSync(input, 'utf8'); const payload = JSON.parse(body);
        path = '/intake-requests'; method = 'POST'; headers['Content-Type'] = 'application/json'; headers['Idempotency-Key'] = payload.externalRequestId;
    } else if (action === 'receipt' && /^[a-f0-9]{24}$/i.test(input || '')) path = `/intake-requests/${input}`;
    else if (action === 'inquiry' && /^[a-f0-9]{24}$/i.test(input || '')) path = `/me/inquiries/${input}`;
    else if (action === 'close' && /^[a-f0-9]{24}$/i.test(input || '') && closeInput) {
        // Preserve the saved command across retries. expectedVersion is the
        // fence; a new Idempotency-Key is neither generated nor required.
        body = fs.readFileSync(closeInput, 'utf8'); JSON.parse(body);
        path = `/me/inquiries/${input}/close`; method = 'POST'; headers['Content-Type'] = 'application/json';
    }
    else if (action === 'recover' && /^[0-9a-f-]{36}$/.test(input || '')) path = `/intake-requests/by-external/${input}`;
    else if (action === 'inquiries') path = '/me/inquiries?page=1&limit=25';
    else if (action === 'pending') path = '/me/intake-requests?page=1&limit=25';
    else throw new Error('Usage: submit payload.json | receipt id | recover externalUuid | inquiries | pending | inquiry id | close id close-input.json');
    const response = await fetch(new URL(`/api/integrations/itzi/v2${path}`, base), { method, headers, ...(body ? { body } : {}) });
    process.stdout.write(`${response.status}\n${JSON.stringify(await response.json(), null, 2)}\n`);
    if (!response.ok) process.exitCode = 1;
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
