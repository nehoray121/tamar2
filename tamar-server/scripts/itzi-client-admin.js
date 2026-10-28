// Uses the ordinary authenticated administrative API. No direct database writes.
const fs = require('node:fs');
async function main() {
    const [action, inputFile] = process.argv.slice(2);
    if (!['create', 'scopes', 'rotate', 'revoke', 'revoke-identity', 'bind-manual', 'revoke-manual', 'bind-requester', 'revoke-requester'].includes(action) || !inputFile) throw new Error('Usage: node scripts/itzi-client-admin.js create|scopes|rotate|revoke|revoke-identity|bind-manual|revoke-manual|bind-requester|revoke-requester input.json');
    const base = new URL(process.env.TAMAR_ITZI_ADMIN_URL || 'http://127.0.0.1:3001');
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || (base.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname))) throw new Error('Use loopback HTTP or managed HTTPS');
    const token = process.env.TAMAR_ITZI_ADMIN_TOKEN;
    if (!token) throw new Error('Set TAMAR_ITZI_ADMIN_TOKEN to an authorized super administrator access token');
    const input = JSON.parse(fs.readFileSync(inputFile, 'utf8')), clientId = input.clientId;
    delete input.clientId;
    const requester = ['bind-requester', 'revoke-requester'].includes(action);
    if (action !== 'create' && !requester && !/^[a-f0-9]{24}$/i.test(clientId || '')) throw new Error('input.json needs clientId');
    const manual = ['bind-manual', 'revoke-manual'].includes(action);
    const inquiryId = input.inquiryId; delete input.inquiryId;
    if (manual && !/^[a-f0-9]{24}$/i.test(inquiryId || '')) throw new Error('Manual binding input needs inquiryId');
    const intakeId = input.intakeId; delete input.intakeId;
    if (requester && !/^[a-f0-9]{24}$/i.test(intakeId || '')) throw new Error('Requester binding input needs intakeId');
    const proof = ['bind-manual', 'bind-requester'].includes(action);
    if (proof && !process.env.ITZI_BINDING_USER_TOKEN) throw new Error('ITZI_BINDING_USER_TOKEN must contain the target person signed JWT');
    const endpoint = requester ? `/api/itzi/intake-requests/${intakeId}/requester-binding${action === 'revoke-requester' ? '/revoke' : ''}` : manual ? `/api/itzi/clients/${clientId}/manual-inquiries/${inquiryId}/binding${action === 'revoke-manual' ? '/revoke' : ''}` : action === 'create' ? '/api/itzi/clients' : `/api/itzi/clients/${clientId}/${action}`;
    const response = await fetch(new URL(endpoint, base), { method: ['bind-manual', 'bind-requester', 'scopes'].includes(action) ? 'PUT' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(proof ? { 'X-ITZI-User-Token': process.env.ITZI_BINDING_USER_TOKEN } : {}) }, body: JSON.stringify(input) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.code || 'CLIENT_MANAGEMENT_FAILED');
    // Newly issued secret is shown once, as requested by the operator, never logged
    // by the server or written into a repository file by this command.
    process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`);
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
