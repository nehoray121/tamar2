'use strict';
// Read-only database proof plus unauthenticated disabled-gate HTTP probes.
// Never changes the normal feature flag, routing, credentials, room settings or data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'), out=path.join(root,'artifacts/itzi-http-20261027');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const runtime=JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA,'Tamar/Runtime/runtime.json'),'utf8').replace(/^\uFEFF/,''));
assert.equal(path.resolve(runtime.root),root);assert.equal(new URL(runtime.backend).hostname,'127.0.0.1');
require('../../tamar-server/node_modules/dotenv').config({path:path.join(root,'.env.tamar.local'),quiet:true});
const {MongoClient}=require('../../tamar-server/node_modules/mongodb');
async function main(){
  const runId='normal-disabled-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8),db=new MongoClient(process.env.MONGODB_URI);
  await db.connect();
  try{
    const mgmt=db.db('tamar_management'),environments=await mgmt.collection('organizationRegistry').find({recordKind:'ENVIRONMENT'},{projection:{name:1,databaseName:1}}).toArray();
    async function snapshot(){const records=[];for(const e of environments){const envdb=db.db(e.databaseName);records.push({environmentId:String(e._id),intakes:await envdb.collection('intakeRequests').countDocuments({}),tickets:await envdb.collection('tickets').countDocuments({}),routingHash:sha(JSON.stringify(await envdb.collection('itziRouting').find({}).sort({_id:1}).toArray())),settingsHash:sha(JSON.stringify(await envdb.collection('settings').find({}).sort({_id:1}).toArray()))});}return {clients:await mgmt.collection('integrationClients').countDocuments({}),directory:await mgmt.collection('intakeDirectory').countDocuments({}),environments:records};}
    const before=await snapshot(),calls=[],external='/api/integrations/itzi/v2',uuid=crypto.randomUUID();
    const health=await fetch(runtime.backend+'/api/health');assert.equal(health.status,200);
    const payload={schemaVersion:2,externalRequestId:uuid,environmentName:environments[0]?.name||'synthetic',subject:runId,description:'Synthetic disabled-gate probe, no credential and no write authorized.',priority:'HIGH'};
    for(const suffix of ['/intake-requests','/intake-requests/000000000000000000000001','/intake-requests/by-external/'+uuid,'/me/inquiries','/me/inquiries/000000000000000000000001','/me/intake-requests']){
      const post=suffix==='/intake-requests', response=await fetch(runtime.backend+external+suffix,{method:post?'POST':'GET',headers:post?{'Content-Type':'application/json','Idempotency-Key':uuid}:{},...(post?{body:JSON.stringify(payload)}:{})});
      const body=await response.json();calls.push({method:post?'POST':'GET',url:runtime.backend+external+suffix,status:response.status,body});assert.equal(response.status,503);assert.equal(body.error.code,'ITZI_DISABLED');
    }
    const after=await snapshot();assert.deepEqual(after,before);
    const backendPid=runtime.children.find(c=>c.service==='backend').pid;
    const events=fs.readFileSync(runtime.diagnosticLog,'utf8').trim().split(/\r?\n/).map(line=>{try{return JSON.parse(line)}catch{return null}});
    const identity=events.filter(e=>e?.event==='dev-tamar.runtime-identity'&&e.service==='backend'&&e.identity?.processId===backendPid).at(-1);
    assert.ok(identity,'Loaded-source attestation for active backend required');
    const differences=identity.identity.sourceModules.filter(m=>{const file=path.join(root,'tamar-server',m.file);return !fs.existsSync(file)||sha(fs.readFileSync(file))!==m.sha256;}).map(m=>m.file);
    fs.mkdirSync(out,{recursive:true});
    fs.writeFileSync(path.join(out,'normal-loaded-source.json'),JSON.stringify(identity,null,2));
    const proof={runId,at:new Date().toISOString(),backend:runtime.backend,frontend:runtime.frontend,backendPid,supervisorPid:runtime.supervisorPid,healthStatus:health.status,loadedSourceFingerprint:identity.identity.fingerprint,loadedAt:identity.at,compiledSourceScope:identity.identity.scope,diskDifferences: differences,itziModuleDiskDifferences:differences.filter(f=>f.includes('/itzi/')),requests:calls,before,after,noWrites:true,featureFlagUnchanged:true};
    fs.writeFileSync(path.join(out,'normal-disabled-http.json'),JSON.stringify(proof,null,2));
    console.log(JSON.stringify({backend:runtime.backend,backendPid,disabledOperations:calls.length,noWrites:true,loadedSourceFingerprint:proof.loadedSourceFingerprint,diskDifferences:differences}));
  }finally{await db.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
