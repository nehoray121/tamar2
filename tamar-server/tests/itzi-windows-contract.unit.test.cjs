const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const generated=require('../scripts/write-itzi-openapi.js');
test('Windows-only OpenAPI is reproducible and advertises three v2.1 routes and four explicitly gated v2.2 routes',()=>{
    assert.deepEqual(generated,JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../docs/itzi-openapi.json'),'utf8')));
    const external=Object.entries(generated.paths).filter(([p])=>p.startsWith('/api/integrations/itzi/v2/'));
    assert.equal(external.length,7);
    const operations = external.flatMap(([, item]) => Object.values(item)).filter(op => op.responses);
    assert.equal(operations.filter(op => op['x-feature-flag'] === 'ITZI_SUPPORT_V22_ENABLED').length, 4);
    assert.equal(require('../src/modules/itzi/config.js').readItziConfig({ ITZI_ENABLED: 'true' }).supportV22Enabled, false);
    for(const [,item] of external)for(const op of Object.values(item))if(op.responses)assert.deepEqual(op.security,[{WindowsConnection:[]}]);
    assert.equal(generated.components.securitySchemes.IntegrationCredential,undefined);
    assert.equal(generated.components.schemas.ClientInput.properties.expiresAt,undefined);
    assert.equal(generated.paths['/api/itzi/clients'].post.responses['201'].content['application/json'].schema.properties.data.properties.credential,undefined);
    assert.equal(generated.components.schemas.IntakePayload.properties.schemaVersion.const,2);
    assert.ok(generated.components.schemas.IntakePayload.properties.requester.properties.claimedPersonalNumber);
});
