const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {test}=require('node:test');
const {observeAuthAttempts,waitForAuthBudget}=require('./auth-budget.cjs');
function log(attempts,runId='quota-test'){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-auth-budget-test-')),file=path.join(folder,'attempts.jsonl');
 fs.writeFileSync(file,[{kind:'provider-start',runId,at:0},...attempts.map(at=>({kind:'attempt',runId,at,path:'/session/login'}))].map(JSON.stringify).join('\n')+'\n');return file;
}
test('scenario setup proceeds immediately with twenty attempts available',async()=>{
 const result=await waitForAuthBudget(log(Array(10).fill(100)),{runId:'quota-test',now:()=>200,sleep:()=>assert.fail('Unexpected wait')});
 assert.equal(result.waitedMs,0);assert.equal(result.minimumRemainingAttempts,20);
});
test('scenario setup waits for the real rolling-window boundary, with safety margin',async()=>{
 let now=500,waits=[];const file=log([...Array(20).fill(100),...Array(10).fill(200)]);
 const result=await waitForAuthBudget(file,{runId:'quota-test',now:()=>now,sleep:async ms=>{now+=ms;},onWait:event=>waits.push(event)});
 assert.equal(now,60200);assert.equal(result.activeAttempts,10);assert.equal(result.minimumRemainingAttempts,20);assert.equal(waits.length,1);
});
test('foreign, missing or malformed observations fail closed',async()=>{
 await assert.rejects(waitForAuthBudget(log([],'foreign'),{runId:'quota-test'}),/Foreign/);
 await assert.rejects(waitForAuthBudget(path.join(os.tmpdir(),'absent-tamar-budget-'+Date.now()),{runId:'quota-test'}),/ENOENT/);
 const file=log([]);fs.appendFileSync(file,'{');await assert.rejects(waitForAuthBudget(file,{runId:'quota-test'}),SyntaxError);
});
test('the setup gate has a bounded wait when an external clock/producer prevents recovery',async()=>{
 const file=log(Array(11).fill(100000));await assert.rejects(waitForAuthBudget(file,{runId:'quota-test',now:()=>0,maxWaitMs:65000}),/setup budget/);
});
test('observation preserves real provider 30-success then 429 behavior and stores no payload',async()=>{
 const root=process.env.TAMAR_E2E_APP_ROOT||path.resolve(__dirname,'../..');
 const {createLocalIdentityProvider}=require(path.join(root,'tamar-server/scripts/local-auth/server.js'));
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-observed-auth-test-')),file=path.join(folder,'attempts.jsonl');
 const provider=await createLocalIdentityProvider({source:{NODE_ENV:'development',TAMAR_AUTH_MODE:'local-personal-number',MONGODB_DATABASE:'tamar_management',LOCALAPPDATA:folder,LOCAL_AUTH_CLIENT_ORIGIN:'http://127.0.0.1:38332'}});
 const stop=observeAuthAttempts(provider,{file,runId:'quota-test'});await new Promise(resolve=>provider.server.listen(0,'127.0.0.1',resolve));
 try{
  const origin='http://127.0.0.1:'+provider.server.address().port;
  assert.equal((await fetch(origin+'/health')).status,200);
  for(let i=0;i<31;i++){
   const response=await fetch(origin+(i%2?'/token':'/session/login'),{method:'POST',headers:{origin:'http://127.0.0.1:38332','content-type':'application/json'},body:JSON.stringify({personalNumber:'990000005'})});
   assert.equal(response.status,i<30?200:429);await response.arrayBuffer();
  }
  const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);assert.equal(rows.length,32);
  for(const row of rows.slice(1))assert.deepEqual(Object.keys(row).sort(),['at','kind','path','runId']);
  assert(!/990000005|accessToken|sessionToken|Bearer|eyJ/.test(fs.readFileSync(file,'utf8')));
 }finally{stop();await new Promise(resolve=>provider.server.close(resolve));}
});
