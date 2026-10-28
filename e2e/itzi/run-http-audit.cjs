'use strict';
// Real HTTP + owned Mongo audit. Run only through run-isolated.cjs; no normal DB writes.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { connectTestDatabase, assertTestIsolation } = require('../../tamar-server/tests/helpers/testDatabase.js');
const fixture = require('./fixture.cjs');
const factory = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const contract = require('../../docs/itzi-openapi.json');
const {validateResponse,LIMITATIONS:contractLimitations}=require('./http-audit-contract.cjs');
const owner = assertTestIsolation(), output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || path.resolve(output) !== path.dirname(process.env.TAMAR_TEST_OWNERSHIP)) throw Error('Owned evidence directory required');
const runId = owner.runId;
const report = { runId, startedAt: new Date().toISOString(), mode: 'real HTTP; signed local test identities; owned Mongo replica', scenarios: [], modules: [] };
const secrets = new Set();
function safe(value, key = '') {
  if (/^(credential|credentialHash|token|accessToken|refreshToken|authorization|x-itzi-user-token|privateKey|privateJwk)$/i.test(key)) return '[REDACTED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    let cleaned = value;
    for (const secret of secrets) cleaned = cleaned.replaceAll(secret,'[REDACTED]');
    return cleaned;
  }
  if (value instanceof Date) return value.toISOString();
  if (value?._bsontype === 'ObjectId') return String(value);
  if (Array.isArray(value)) return value.map(item=>safe(item));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name,item])=>[name,safe(item,name)]));
  return value;
}
function save(name,value) {fs.writeFileSync(path.join(output,name),JSON.stringify(safe(value),null,2));}
function bounded(value) {
  if (value === undefined) return value;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Buffer.byteLength(text)>18000 ? {omittedOversizedBody:true,bytes:Buffer.byteLength(text),sha256:crypto.createHash('sha256').update(text).digest('hex')} : safe(value);
}
let active, runtime;
const ctx = {
  fixture, runId,
  async request(target,pathname,options={}) {
    for(const key of ['credential','token','personToken']) if(options[key]?.length>32) secrets.add(options[key]);
    const call={method:options.method || 'GET',url:target.baseUrl+pathname,path:pathname,authentication:{staffToken:Boolean(options.token),clientCredential:Boolean(options.credential),verifiedPersonToken:Boolean(options.personToken)},
      requestHeaders:Object.fromEntries(Object.entries(options.headers||{}).filter(([key])=>!/authorization|cookie|token/i.test(key))),requestBody:bounded(options.rawBody ?? options.body),startedAt:new Date().toISOString()};
    (active?.http || report.setupHttp || (report.setupHttp=[])).push(call);
    const response=await fixture.request(target,pathname,options);
    if(response.data?.credential) secrets.add(response.data.credential);
    call.status=response.status;call.responseBody=bounded(response.body);call.responseHeaders={contentType:response.headers.get('content-type'),cacheControl:response.headers.get('cache-control'),etag:response.headers.get('etag'),retryAfter:response.headers.get('retry-after')};
    if(pathname.startsWith('/api/itzi/')||pathname.startsWith('/api/integrations/itzi/v2/')){
      call.schemaErrors=validateResponse(call.method,pathname,response.status,response.body,contract);
      if(response.status===404&&call.schemaErrors.length===1&&call.schemaErrors[0].keyword==='operation'){
        call.contractCheck='Deliberate nonexistent-route probe; scenario asserts HTTP404 and NOT_FOUND';delete call.schemaErrors;
      }else assert.deepEqual(call.schemaErrors,[],`Response schema: ${call.method} ${pathname} ${response.status}`);
    }
    return response;
  },
  async step(name,fn) {
    const row={name,startedAt:new Date().toISOString(),http:[],checks:[],evidence:[]}; report.scenarios.push(row);active=row;
    try {const value=await fn();row.result='PASS';console.log('PASS '+name);return value;}
    catch(error){row.result='FAIL';row.error={message:error.message,stack:error.stack};console.log('FAIL '+name+': '+safe(error.message));throw error;}
    finally{row.finishedAt=new Date().toISOString();active=null;save('http-audit-report.json',report);}
  },
  check(label,actual,expected){active?.checks.push({label,actual:safe(actual),expected:safe(expected)});assert.deepEqual(actual,expected,label);},
  evidence(name,value){if(!/^[a-zA-Z0-9_.-]+$/.test(name))throw Error('Invalid evidence filename');const filename=name.endsWith('.json')?name:name+'.json';save(filename,value);active?.evidence.push(filename);},
  async counts(f) {
    const environmentId=f.environment._id, clientId=new mongoose.Types.ObjectId(f.client.id);
    const db=(await factory.modelForEnvironment('Ticket',environmentId)).db;
    const [intakes,tickets,links,directory,sequences,emails,sla]=await Promise.all([
      db.collection('intakeRequests').countDocuments({environmentId}),db.collection('tickets').countDocuments({environmentId}),db.collection('integrationTicketLinks').countDocuments({environmentId}),
      factory.connectionFor('management').collection('intakeDirectory').countDocuments({integrationClientId:clientId}),
      factory.connectionFor('management').collection('runtime').countDocuments({recordKind:{$in:['TICKET_SEQUENCE','NUMBER_RESERVATION']}}),
      db.collection('runtime').countDocuments({recordKind:'CUSTOMER_EMAIL'}),db.collection('events').countDocuments({recordKind:'SLA_EVENT'})]);
    return {intakes,tickets,links,directory,sequences,emails,sla};
  }
};
async function inventory() {
  const mgmt=factory.connectionFor('management');
  const environments=await mgmt.collection('organizationRegistry').find({recordKind:'ENVIRONMENT'},{projection:{_id:1,name:1,databaseName:1,systemId:1}}).toArray();
  const rows=[];
  for(const env of environments){const db=mongoose.connection.useDb(env.databaseName,{useCache:true});rows.push({...env,
    intakes:await db.collection('intakeRequests').find({},{projection:{externalRequestId:1,status:1,routeStatus:1,roomId:1,linkedInquiryId:1,linkedInquiryNumber:1}}).toArray(),
    tickets:await db.collection('tickets').find({},{projection:{ticketNumber:1,subject:1,status:1,priority:1,createdBy:1,originalRoomId:1,currentRoomId:1}}).toArray(),
    categories:await db.collection('intakeCategories').find({},{projection:{name:1,isActive:1,roomId:1}}).toArray()});}
  save('synthetic-records.json',{runId,dbPath:owner.dbPath,retainedOnDisk:true,liveAfterRun:false,environments:rows,
    clients:await mgmt.collection('integrationClients').find({},{projection:{name:1,active:1,environmentIds:1,scopes:1,version:1}}).toArray()});
}
async function main(){
  await connectTestDatabase(); runtime=await fixture.application();ctx.runtime=runtime;
  report.baseUrl=runtime.baseUrl;report.mongo={port:owner.port,replicaSet:owner.replicaSet,dbPath:owner.dbPath};report.externalIntakeEnabled=true;
  const source=JSON.parse(fs.readFileSync(path.join(output,'source-before.json'),'utf8'));report.source={gitHead:source.gitHead,sourceDigest:source.sourceDigest,node:process.version,scope:'Current working-tree application and audit files, including uncommitted changes'};
  const selected=process.env.ITZI_AUDIT_MODULES?.split(',') || ['core','identity','internal'];
  for(const name of selected){try{await require('./http-audit-'+name+'.cjs')(ctx);report.modules.push({name,result:'PASS'});}catch(error){report.modules.push({name,result:'FAIL',error:safe(error.message)});process.exitCode=1;}}
  await inventory();
  report.responseContractValidation={limitations:contractLimitations,checked:report.scenarios.flatMap(s=>s.http).filter(c=>c.schemaErrors).length};
  report.operationCoverage=Object.entries(contract.paths).flatMap(([route,methods])=>Object.keys(methods).map(method=>{
    const expression=new RegExp('^'+route.replace(/\{[^}]+\}/g,'[^/]+')+'$');
    const calls=report.scenarios.flatMap(s=>s.http).filter(r=>r.method.toLowerCase()===method&&expression.test(r.path.split('?')[0]));
    return {method:method.toUpperCase(),route,requests:calls.length,statuses:[...new Set(calls.map(c=>c.status))].sort(),successExercised:calls.some(c=>c.status>=200&&c.status<300)};
  }));
  if(selected.length===3&&report.operationCoverage.some(c=>!c.successExercised)){report.coverageFailure='Every documented operation must have a successful real HTTP invocation';process.exitCode=1;}
  report.finishedAt=new Date().toISOString();report.summary={passed:report.scenarios.filter(s=>s.result==='PASS').length,failed:report.scenarios.filter(s=>s.result==='FAIL').length,httpRequests:report.scenarios.reduce((n,s)=>n+s.http.length,0),documentedOperations:report.operationCoverage.length,successfulOperations:report.operationCoverage.filter(c=>c.successExercised).length};save('http-audit-report.json',report);
  const cell=s=>String(s??'').replaceAll('|','\\|').replaceAll('\n',' ');
  const short=value=>{const text=JSON.stringify(value);return text?.length>180?text.slice(0,180)+'…':text;};
  fs.writeFileSync(path.join(output,'scenario-table.md'),'# Real HTTP audit '+runId+'\n\nBase URL: `'+runtime.baseUrl+'`\n\nFull exact sanitized response bodies and checks: [JSON report](http-audit-report.json).\n\n| Scenario | Expected assertions | Endpoints and actual response | Database/assertion evidence | Result |\n|---|---|---|---|---|\n'+report.scenarios.map(s=>'| '+cell(s.name)+' | '+cell(s.checks.map(c=>c.label+' = '+short(c.expected)).join('; '))+' | '+s.http.map(r=>cell(r.method+' '+new URL(r.url).pathname+' → '+r.status+' '+short(r.responseBody?.error || {status:r.responseBody?.status,ticketNumber:r.responseBody?.ticketNumber,linkedInquiryNumber:r.responseBody?.linkedInquiryNumber,success:r.responseBody?.success}))).join('<br>')+' | '+cell(s.checks.map(c=>c.label+' = '+short(c.actual)).join('; '))+' '+s.evidence.map(e=>'['+e+']('+e+')').join(' ')+' | '+s.result+' |').join('\n')+'\n');
  console.log(JSON.stringify(report.summary));
}
main().catch(error=>{console.error(safe(error.message));process.exitCode=1;save('http-audit-failure.json',{message:error.message,stack:error.stack});}).finally(async()=>{if(runtime?.server)await new Promise(resolve=>runtime.server.close(resolve));await mongoose.disconnect();});
