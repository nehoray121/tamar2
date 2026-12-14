const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const generated=require('../scripts/write-itzi-openapi.js');
test('Windows-only OpenAPI is reproducible and advertises three intake routes and the explicitly gated Windows extensions',()=>{
    assert.deepEqual(generated,JSON.parse(fs.readFileSync(path.resolve(__dirname,'../docs/itzi-openapi.json'),'utf8')));
    if (fs.existsSync(path.resolve(__dirname,'../../tamar-front/package.json'))) {
        assert.deepEqual(generated, JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../docs/itzi-openapi.json'),'utf8')));
    }
    const external=Object.entries(generated.paths).filter(([p])=>p.startsWith('/api/integrations/itzi/v2/'));
    assert.equal(external.length,16);
    const operations = external.flatMap(([, item]) => Object.values(item)).filter(op => op.responses);
    assert.equal(operations.filter(op => op['x-feature-flag'] === 'ITZI_SUPPORT_V22_ENABLED').length, 3);
    assert.equal(require('../src/modules/itzi/config.js').readItziConfig({ ITZI_ENABLED: 'true' }).supportV22Enabled, false);
    const config = require('../src/modules/itzi/config.js').readItziConfig({ ITZI_ENABLED: 'true' });
    for (const flag of ['windowsOperations', 'windowsRequester', 'windowsReports']) assert.equal(config[flag], false);
    assert.equal(operations.filter(op => op['x-feature-flag'] === 'ITZI_WINDOWS_OPERATIONS').length, 7);
    assert.equal(operations.filter(op => op['x-feature-flag'] === 'ITZI_WINDOWS_REQUESTER').length, 2);
    assert.equal(operations.filter(op => op['x-feature-flag'] === 'ITZI_WINDOWS_REPORTS').length, 1);
    for(const [,item] of external)for(const op of Object.values(item))if(op.responses)assert.deepEqual(op.security,[{WindowsConnection:[]}]);
    assert.equal(generated.components.securitySchemes.IntegrationCredential,undefined);
    assert.equal(generated.components.schemas.ClientInput.properties.expiresAt,undefined);
    assert.equal(generated.paths['/api/itzi/clients'].post.responses['201'].content['application/json'].schema.properties.data.properties.credential,undefined);
    assert.equal(generated.components.schemas.IntakePayload.properties.schemaVersion.const,2);
    assert.ok(generated.components.schemas.IntakePayload.properties.requester.properties.claimedPersonalNumber);
});

test('all combinations of global, Support, Operations, requester and reports flags retain their route boundaries', () => {
    const { readItziConfig, assertEnabled } = require('../src/modules/itzi/config.js');
    const { prefix, scopeFor } = require('../src/modules/itzi/http/windowsContract.js');
    const route = (config, verb, path) => scopeFor(config, verb, prefix + path);
    const switches = ['ITZI_ENABLED', 'ITZI_SUPPORT_V22_ENABLED', 'ITZI_WINDOWS_OPERATIONS', 'ITZI_WINDOWS_REQUESTER', 'ITZI_WINDOWS_REPORTS'];
    const id = 'a'.repeat(24);
    for (let mask = 0; mask < 2 ** switches.length; mask++) {
        const [enabled, support, operations, requester, reports] = switches.map((_, i) => Boolean(mask & (1 << i)));
        const config = readItziConfig(Object.fromEntries(switches.map((name, i) => [name, String(Boolean(mask & (1 << i)))])));
        if (enabled) assert.doesNotThrow(() => assertEnabled(config));
        else assert.throws(() => assertEnabled(config), { code: 'ITZI_DISABLED' });
        assert.equal(route(config, 'POST', '/intake-requests'), 'intake:write');
        assert.equal(route(config, 'GET', '/catalog'), support || operations ? 'catalog:read' : null);
        assert.equal(route(config, 'GET', '/inquiries'), support ? 'inquiries:read' : null);
        assert.equal(route(config, 'POST', '/inquiries/' + id + '/close'), support ? 'inquiries:close' : null);
        assert.equal(route(config, 'GET', '/rooms/' + id + '/inquiries'), operations && !support ? 'professional:inquiries' : null);
        assert.equal(route(config, 'POST', '/inquiries/' + id + '/work-updates'), operations && !support ? 'professional:inquiries:close' : null);
        assert.equal(route(config, 'POST', '/me/inquiries/' + id + '/close'), requester ? 'inquiries:self:close' : null);
        assert.equal(route(config, 'POST', '/intake-requests/' + id + '/reports/ISSUE_REPORT'), reports ? 'intake:reports' : null);
        assert.equal(scopeFor(config, 'GET', '/api/auth/me'), null);
    }
});
