const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(os.tmpdir(),'tamar-full-acceptance-current.json')));
const runtime=JSON.parse(fs.readFileSync(path.join(run.output,'private/runtime.json')));require('./ownership.cjs')(run,runtime);
const mongoose=require('../../tamar-server/node_modules/mongoose');
async function main(){
 const conn=await mongoose.createConnection(runtime.uri,{dbName:'tamar_dev',serverSelectionTimeoutMS:5000}).asPromise();
 try{
  const db=conn.db,hello=await db.admin().command({hello:1});assert.equal(hello.setName,new URL(runtime.uri).searchParams.get('replicaSet'));assert.equal(hello.isWritablePrimary,true);
  const collectionNames=['users','organizationMemberships','rooms','organizationSettings','tickets','ticketAssignments','ticketTransfers','ticketmessages','accessRequests','ticketHistory'];
  const counts=Object.fromEntries(await Promise.all(collectionNames.map(async name=>[name,await db.collection(name).countDocuments()])));
  const legacy=Object.fromEntries(await Promise.all(['personalNumberLookupHash','personalNumberLast4','personalNumberMigrationState'].map(async key=>[key,await db.collection('users').countDocuments({[key]:{$exists:true}})])));
  const nonString=await db.collection('users').countDocuments({personalNumber:{$not:{$type:'string'}}});
  const duplicate=await db.collection('users').aggregate([{$group:{_id:'$personalNumber',count:{$sum:1}}},{$match:{count:{$gt:1}}},{$count:'groups'}]).toArray();
  const userIndexes=await db.collection('users').indexes();assert.equal(nonString,0);assert.equal(duplicate.length,0);assert.equal(Object.values(legacy).reduce((a,b)=>a+b,0),0);assert.equal(userIndexes.some(i=>i.name==='uniq_user_personal_number_lookup'),false);assert.equal(userIndexes.some(i=>i.name==='uniq_user_personal_number'&&i.unique),true);
  const completed=await db.collection('accessRequests').find({status:{$ne:'PENDING'}},{projection:{requesterIdentitySnapshot:1}}).toArray();
  const completedIdentityCopies=completed.filter(row=>/personalNumber|personal_number|legacy_missing/.test(JSON.stringify(row.requesterIdentitySnapshot))).length;assert.equal(completedIdentityCopies,0);
  const settings=await db.collection('organizationSettings').find({namespace:'room-settings'},{projection:{scopeId:1,'value.fields':1,version:1}}).toArray();
  const duplicateFieldRooms=settings.filter(row=>{const ids=(row.value?.fields||[]).map(f=>f.id);return new Set(ids).size!==ids.length});assert.equal(duplicateFieldRooms.length,0);
  const brokenMemberships=await db.collection('organizationMemberships').aggregate([{$lookup:{from:'users',localField:'userId',foreignField:'_id',as:'account'}},{$match:{account:{$size:0}}},{$count:'rows'}]).toArray();assert.equal(brokenMemberships.length,0);
  const result={recordedAt:new Date().toISOString(),status:'PASS',counts,users:{nonString,duplicateNumberGroups:0,legacyFields:legacy,indexes:userIndexes.map(({name,key,unique})=>({name,key,unique}))},completedAccessRequests:{count:completed.length,retainedIdentityCopies:completedIdentityCopies},roomFields:{rooms:settings.length,duplicateFieldRooms:0},orphanMemberships:0,reconciliationEvidence:'Per-scenario assertions correlate IDs, API payloads and MongoDB documents. This final read independently checks cross-entity invariants; it does not replace UI evidence.'};
  fs.writeFileSync(path.join(run.output,'database/final-reconciliation.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }finally{await conn.close();}
 const manifest=JSON.parse(fs.readFileSync(path.join(run.output,'manifests/candidate.json'))),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
 const changed=manifest.files.filter(f=>!fs.existsSync(path.join(run.candidate,f.path))||hash(path.join(run.candidate,f.path))!==f.sha256);assert.equal(changed.length,0,'Frozen candidate changed');
 const sourceChanged=manifest.files.filter(f=>(f.path.startsWith('tamar-front/src/')||f.path.startsWith('tamar-server/src/'))&&hash(path.join(run.root,f.path))!==f.sha256);assert.equal(sourceChanged.length,0,'Working production source changed during acceptance');
 const workingChanged=manifest.files.filter(f=>!fs.existsSync(path.join(run.root,f.path))||hash(path.join(run.root,f.path))!==f.sha256);assert.equal(workingChanged.length,0,'Working source, tests, configuration or harness changed during acceptance');
 fs.writeFileSync(path.join(run.output,'manifests/final-integrity.json'),JSON.stringify({checkedAt:new Date().toISOString(),aggregate:manifest.aggregate,checkedFiles:manifest.fileCount,workingCheckedFiles:manifest.fileCount,candidateChanged:changed,productionChanged:sourceChanged,workingChanged,status:'PASS'},null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
