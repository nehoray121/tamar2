'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { validateResponse } = require('../../e2e/itzi/http-audit-contract.cjs');
const contract = JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../docs/itzi-openapi.json'),'utf8'));
// Pure schema tests, not an HTTP or database execution. Use the actual source
// property schema from the published Intake DTO, including local references.
const validate = (schema,value) => validateResponse('GET','/schema-probe',200,value,{components:contract.components,paths:{'/schema-probe':{get:{responses:{200:{content:{'application/json':{schema}}}}}}}});
const historical = {schemaVersion:2,externalRequestId:'12345678-1234-4234-8234-123456789abc',subject:'Accepted historical issue',description:'Frozen source predates required OU and priority'};
test('published Intake rawPayload accepts genuine historical missing OU/priority without weakening new intake required fields',()=>{
    assert.deepEqual(validate(contract.components.schemas.Intake.properties.rawPayload,historical),[]);
    const errors = validate({$ref:'#/components/schemas/IntakePayload'},historical);
    assert.ok(errors.some(e=>e.keyword==='required'&&e.path==='$/ou'));
    assert.ok(errors.some(e=>e.keyword==='required'&&e.path==='$/priority'));
    const current = {...historical,ou:'0000123',priority:'HIGH',reportedAt:'2026-11-05T00:00:00Z'};
    assert.deepEqual(validate({$ref:'#/components/schemas/IntakePayload'},current),[]);
    assert.deepEqual(validate(contract.components.schemas.Intake.properties.rawPayload,current),[]);
});
test('legacy read alternative does not bypass explicit on-behalf conditional provenance requirements',()=>{
    const unsafe = {...historical,submission:{mode:'ON_BEHALF'}};
    assert.notEqual(validate(contract.components.schemas.Intake.properties.rawPayload,unsafe).length,0);
    const current = {...unsafe,ou:'0000123',priority:'HIGH',reportedAt:'2026-11-05T00:00:00Z'};
    assert.notEqual(validate(contract.components.schemas.Intake.properties.rawPayload,current).length,0);
    current.submission = {mode:'ON_BEHALF',deviceRelationship:'UNKNOWN',diagnosticsSource:'NOT_COLLECTED'};
    assert.deepEqual(validate(contract.components.schemas.Intake.properties.rawPayload,current),[]);
});
