'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startPersonalNumberLab } = require('./auth-personal-number-runtime.cjs');
const { io: socketClient } = require('../../tamar-server/node_modules/socket.io-client');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const { request, ok, id, expect } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { environment: 'owned isolated Mongo/API, client-asserted personal numbers without identity proof, synthetic SharePoint JSOM, Chromium browser; no organizational SharePoint connection', designLimitations: [], legacyOnly: ['JWT expiration', 'cryptographic identity binding', 'server session revocation'], tests: [], api: [], authenticationRequests: [], pageErrors: [], screenshots: [] };
let env, page, context;
const save = () => fs.writeFileSync(path.join(output, 'personal-number-auth-report.json'), JSON.stringify(report, null, 2));
const shell = () => page.locator('.tamar-v22-app-viewport');
const gate = () => page.getByTestId('application-access-gate');
async function step(name, fn) {
 try { await fn(); report.tests.push({name,status:'PASS'}); console.log('PASS '+name); }
 catch(error) { report.tests.push({name,status:'FAIL',error:error.stack}); if(page) { await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{}); fs.writeFileSync(path.join(output,'failure-dom.txt'),await page.locator('body').ariaSnapshot().catch(()=>'')); } throw error; }
 finally {save();}
}
async function actor(name) {
 const sequence=await page.evaluate(()=>window.__TAMAR_TEST_SWITCH_STARTED__||0);
 await page.getByLabel('זהות בדיקה מבודדת',{exact:true}).selectOption(name);
 await page.getByRole('button',{name:'החלפת זהות בדיקה',exact:true}).click();
 // The test host changes its cookie asynchronously. Wait until that completed
 // and Tamar began the new JSOM attempt before issuing a document navigation.
 await page.waitForFunction(previous=>(window.__TAMAR_TEST_SWITCH_STARTED__||0)>previous&&sessionStorage.getItem('tamar:organizational-session-ended:v1')!=='1',sequence);
}
async function shot(name) { const file=path.join(output,name+'.png'); await page.screenshot({path:file}); report.screenshots.push(file); }
async function session() { return page.evaluate(async () => { const { useSessionStore } = await import('/src/store/session.store.js'); const state = useSessionStore.getState(); return {authStatus:state.authStatus,authorizationStatus:state.authorizationStatus,user:state.currentUser,authError:state.authError}; }); }
async function restoreProfile(mode='ready', overrides={}) {
 await page.evaluate(async ({mode,overrides}) => { Object.assign(window.__TAMAR_SP_TEST__,{mode,overrides}); const {useSessionStore}=await import('/src/store/session.store.js'); await useSessionStore.getState().restoreOrganizationalSession(); },{mode,overrides});
}
async function protectedApi(actorName, expected) {
 for(const [pathname,method,body] of [
  ['/api/tickets?roomId='+id(env.fixture.rooms[0]),'GET'],
  ['/api/users','GET'],
  ['/api/tickets/number-reservations','POST',{roomId:id(env.fixture.rooms[0])}]
 ]) {
  const r=await request(env.runtime,pathname,{personalNumber:env.numbers[actorName],method,body});
  report.api.push({actor:actorName,path:pathname,method,status:r.status,code:r.body?.error?.code});
  assert.equal(r.status,expected,JSON.stringify(report.api.at(-1)));
 }
}
async function main(){
 env=await startPersonalNumberLab(report); ({page,context}=await env.browserPage()); page.on('pageerror',e=>report.pageErrors.push(e.message));
 page.on('request',request=>{if(new URL(request.url()).pathname==='/api/auth/me')report.authenticationRequests.push({method:request.method(),body:request.postDataJSON(),bearerPresent:Boolean(request.headers().authorization),personalNumberHeader:request.headers()['x-tamar-personal-number']||null});});
 await step('A01 anonymous denied direct protected read/write APIs; login gate has no shell',async()=>{
  await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await expect(shell()).toHaveCount(0);
  await protectedApi('anonymous',401);
 });
 await step('A02 asserted unprovisioned/no membership/pending identities denied protected reads and writes; onboarding remains available',async()=>{
  for(const name of ['unknown','needs','pending']) {
   await protectedApi(name,403);
   const me=ok(await request(env.runtime,'/api/auth/me',{personalNumber:env.numbers[name]}));
   assert.equal(me.status,name==='pending'?'ACCESS_REQUEST_PENDING':'ACCESS_REQUIRED');
   assert.equal((await request(env.runtime,'/api/access-requests/me',{personalNumber:env.numbers[name]})).status,200);
   assert.equal((await request(env.runtime,'/api/access-request-options',{personalNumber:env.numbers[name]})).status,200);
  }
 });
 await step('B01 actual Back/Forward from access request never renders shell or admin controls',async()=>{
  await actor('ordinary'); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();
  await expect(page.getByRole('heading',{name:'בחירת חדר',exact:true})).toBeVisible();
  await page.goBack(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  await page.goForward(); await expect(page.getByRole('heading',{name:'בחירת חדר',exact:true})).toBeVisible();
  await actor('needs'); await expect(gate()).toBeVisible();
  for(let i=0;i<3;i++) {
   await page.goBack(); await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0);
   await page.goForward(); await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0);
  }
  await expect(page.getByRole('button',{name:'משתמשים',exact:true})).toHaveCount(0); await shot('needs-after-back');
 });
 await step('B02 direct internal URL, refresh and new tab repeat gate for all unadmitted identities',async()=>{
  for(const name of ['unknown','needs','pending','anonymous']) {
   await actor(name);
   await page.goto(env.origin+'/super-admin/overview');
   if(name==='anonymous') await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); else await expect(gate()).toBeVisible();
   await expect(shell()).toHaveCount(0); await page.reload(); await expect(shell()).toHaveCount(0);
   const tab=await context.newPage(); await tab.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0]));
   if(name==='anonymous') await expect(tab.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); else await expect(tab.getByTestId('application-access-gate')).toBeVisible();
   await expect(tab.locator('.tamar-v22-app-viewport')).toHaveCount(0); await tab.close();
  }
 });
 await step('B03 pending request renders pending status separately from protected app',async()=>{
  await actor('pending'); await expect(gate()).toBeVisible(); await expect(gate()).toContainText('ממתינה'); await shot('pending-access');
 });
 await step('S01 confirmed UserName reaches personal-number POST unchanged; display names and USER_ID do not select an account',async()=>{
  await actor('leadingZero'); await expect(shell()).toBeVisible();
  assert.equal(await page.evaluate(()=>typeof window.__TAMAR_AUTH__),'undefined');
  const before=await session(); assert.equal(before.user.id,id(env.leadingZero));
  assert.deepEqual(report.authenticationRequests.at(-1),{method:'POST',body:{personalNumber:'0012345'},bearerPresent:false,personalNumberHeader:'0012345'});
  await restoreProfile('ready',{PreferredName:'שם תצוגה שונה',USER_ID:'DifferentUser',WorkEmail:'other-account@fixture.invalid'});
  await expect(shell()).toBeVisible(); assert.equal((await session()).user.id,before.user.id);
  assert.deepEqual(report.authenticationRequests.at(-1).body,{personalNumber:'0012345'});
  const calls=await page.evaluate(()=>window.__TAMAR_SP_TEST__.calls); assert.ok(calls.indexOf('getMyProperties')<calls.indexOf('load')); assert.ok(calls.indexOf('executeQueryAsync')<calls.indexOf('get_userProfileProperties'));
 });
 await step('S02 missing/invalid UserName closes app without name fallback or auth request',async()=>{
  for(const [mode,overrides] of [['missing',{}],...['',123,' A1','A 1','A1!','12345678901','A1\n'].map(value=>['ready',{UserName:value}])]) {
   const count=report.authenticationRequests.length; await restoreProfile(mode,overrides);
   await expect(shell()).toHaveCount(0); assert.equal(report.authenticationRequests.length,count); assert.match((await session()).authError,/UserName/);
  }
  await restoreProfile(); await expect(shell()).toBeVisible();
 });
 await step('S03 JSOM query failure, library absence and timeout fail closed; SharePoint SOD can load PeopleManager',async()=>{
  await restoreProfile('failure'); await expect(shell()).toHaveCount(0);
  await page.evaluate(()=>{window.__savedSP=window.SP;delete window.SP;});
  await restoreProfile(); await expect(shell()).toHaveCount(0);
  await page.evaluate(()=>{window.SP=window.__savedSP;delete window.SP.UserProfiles;});
  await restoreProfile(); await expect(shell()).toBeVisible();
  assert.ok((await page.evaluate(()=>window.__TAMAR_SP_TEST__.calls)).some(call=>call==='executeFunc:sp.userprofiles.js'));
  await restoreProfile('timeout'); await expect(shell()).toHaveCount(0); assert.match((await session()).authError,/זמן|התעכב|הסתיי|תגובה/);
  await restoreProfile(); await expect(shell()).toBeVisible();
 });
 await step('S04 late previous SharePoint callback cannot restore an old account after switch',async()=>{
  await page.evaluate(()=>{window.__TAMAR_SP_TEST__.mode='hold';});
  await actor('leadingZero'); await expect(shell()).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>window.__TAMAR_SP_TEST__.held.length)).toBeGreaterThan(0);
  await page.evaluate(()=>{window.__TAMAR_SP_TEST__.mode='ready';});
  await actor('needs'); await expect(gate()).toBeVisible();
  await page.evaluate(()=>window.__TAMAR_SP_TEST__.held.splice(0).forEach(release=>release()));
  await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0); assert.equal((await session()).authorizationStatus,'ACCESS_REQUIRED');
 });
 await step('S05 body/header consistency and malformed identifiers are rejected; changing both selects the asserted account by design',async()=>{
  await actor('leadingZero'); await expect(shell()).toBeVisible();
  const other=env.numbers.manager;
  const tamper=async route=>route.continue({postData:JSON.stringify({personalNumber:other})});
  await page.route('**/api/auth/me',tamper,{times:1}); await restoreProfile(); await expect(shell()).toHaveCount(0); await page.unroute('**/api/auth/me',tamper);
  const mismatch=await request(env.runtime,'/api/auth/me',{personalNumber:env.numbers.leadingZero,method:'POST',body:{personalNumber:other}}); assert.equal(mismatch.status,403); assert.equal(mismatch.body.error.code,'PERSONAL_NUMBER_ASSERTION_MISMATCH');
  assert.equal((await request(env.runtime,'/api/auth/me',{method:'POST',body:{personalNumber:'0012345'}})).status,401);
  for(const value of [undefined,null,123,'','0012345 ','12345678901'])assert.equal((await request(env.runtime,'/api/auth/me',{personalNumber:env.numbers.leadingZero,method:'POST',body:value===undefined?{}:{personalNumber:value}})).status,401);
  const assertedOther=ok(await request(env.runtime,'/api/auth/me',{personalNumber:other,method:'POST',body:{personalNumber:other}}));
  assert.equal(assertedOther.status,'AUTHORIZED');assert.equal(assertedOther.user.id,env.fixture.users.manager.id);
  await restoreProfile('ready',{UserName:other});await expect(shell()).toBeVisible();assert.equal((await session()).user.id,env.fixture.users.manager.id);
  report.designLimitations.push({behavior:'replace both asserted actor header and body or change JSOM UserName',observed:'other authorized account selected',identityProof:false,impersonationProtection:false});
  await page.evaluate(()=>{window.__TAMAR_SP_TEST__.overrides={};});
 });
 await step('S06 disabled account is rejected in browser and protected API',async()=>{
  await actor('disabled'); await expect(shell()).toHaveCount(0); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await protectedApi('disabled',403);
 });
 await step('S07 frontend create-user actor header stays separate from target personalNumber',async()=>{
  await page.evaluate(()=>{window.__TAMAR_SP_TEST__.overrides={};});await actor('super');await expect(shell()).toBeVisible();
  const target='New1A002';const body={personalNumber:target,displayName:'משתמש יעד שונה מהיוצר',role:'ROOM_USER',scope:{scopeType:'ROOM',scopeId:id(env.fixture.rooms[0]),roomId:id(env.fixture.rooms[0]),subEnvironmentId:id(env.fixture.subEnvironment),environmentId:id(env.fixture.environment),systemId:id(env.fixture.system)}};
  const observed=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/users'&&req.method()==='POST');
  const created=await page.evaluate(async body=>{const {authenticatedHttpClient}=await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');return authenticatedHttpClient('/api/users',{method:'POST',body});},body);
  const sent=await observed;assert.equal(sent.headers()['x-tamar-personal-number'],env.numbers.super);assert.equal(sent.headers().authorization,undefined);assert.equal(sent.postDataJSON().personalNumber,target);
  assert.equal(created.status,201);assert.equal(created.data.personalNumber,target);assert.equal((await session()).user.id,env.fixture.users.super.id);
  const targetState=ok(await request(env.runtime,'/api/auth/me',{personalNumber:target}));assert.equal(targetState.user.id,created.data.id);assert.notEqual(targetState.user.id,env.fixture.users.super.id);
 });
 await step('I01 real create-search-number lookup round trip preserves mixed identifiers, zeroes and exact case',async()=>{
  const scope={scopeType:'ROOM',scopeId:id(env.fixture.rooms[0]),roomId:id(env.fixture.rooms[0]),subEnvironmentId:id(env.fixture.subEnvironment),environmentId:id(env.fixture.environment),systemId:id(env.fixture.system)};
  const created=[];
  for(const personalNumber of ['A','1','A1b2','AB12CD34','Ab12Cd34E5','0001234','a1B2']) {
   const body={personalNumber,displayName:'בדיקת מספר אישי '+personalNumber,email:'long.identifier.'+personalNumber+'@fixture.invalid',role:'ROOM_USER',scope};
   const user=ok(await request(env.runtime,'/api/users',{personalNumber:env.numbers.super,method:'POST',body}));
   assert.equal(user.personalNumber,personalNumber);
   const search=ok(await request(env.runtime,'/api/users?search='+encodeURIComponent(personalNumber),{personalNumber:env.numbers.super}));
   assert.ok(search.items.some(item=>item.id===user.id&&item.personalNumber===personalNumber));
   const login=ok(await request(env.runtime,'/api/auth/me',{personalNumber,method:'POST',body:{personalNumber}}));
   assert.equal(login.status,'AUTHORIZED'); assert.equal(login.user.id,user.id);
   assert.equal((await request(env.runtime,'/api/users',{personalNumber:env.numbers.super,method:'POST',body})).status,409);
   const hidden=ok(await request(env.runtime,'/api/users?search='+encodeURIComponent(personalNumber),{personalNumber:env.numbers.destinationManager}));
   assert.ok(hidden.items.every(item=>item.id!==user.id));
   created.push({personalNumber,id:user.id}); report.api.push({operation:'create-search-login',personalNumber,id:user.id,status:'PASS'});
  }
  assert.notEqual(created.find(row=>row.personalNumber==='A1b2').id,created.find(row=>row.personalNumber==='a1B2').id);
  const matches=ok(await request(env.runtime,'/api/users?search=a1b2',{personalNumber:env.numbers.super})).items;
  assert.ok(matches.some(row=>row.personalNumber==='A1b2'));assert.ok(matches.some(row=>row.personalNumber==='a1B2'));
  for(const query of ['בדיקת מספר אישי AB12CD34','long.identifier.AB12CD34@fixture.invalid']) {
   const result=ok(await request(env.runtime,'/api/users?search='+encodeURIComponent(query),{personalNumber:env.numbers.super}));
   assert.ok(result.items.some(row=>row.personalNumber==='AB12CD34'));
  }
  for(const personalNumber of ['',123,'12345678901','A 1','A!1',' A1','A1\n']) {
   const result=await request(env.runtime,'/api/users',{personalNumber:env.numbers.super,method:'POST',body:{personalNumber,displayName:'Rejected synthetic identity',role:'ROOM_USER',scope}});
   assert.equal(result.status,422,JSON.stringify({personalNumber,status:result.status,body:result.body}));
  }
 });
 await step('P01 asserted actor still has stored API read/write scope and Socket room permissions',async()=>{
  const hidden=ok(await request(env.runtime,'/api/tickets',{personalNumber:env.numbers.destinationManager,method:'POST',body:{roomId:id(env.fixture.rooms[1]),subject:'פנייה סינתטית בחדר חסום',description:'בדיקת תחום הרשאות במצב מספר אישי בלבד',priority:'LOW',fieldValues:customerFields({customerId:'0012345',customerName:'לקוח בדיקה סינתטי'})}}));
  assert.equal((await request(env.runtime,'/api/tickets/'+hidden.id,{personalNumber:env.numbers.ordinary})).status,404);
  assert.deepEqual(ok(await request(env.runtime,'/api/tickets?roomId='+id(env.fixture.rooms[1]),{personalNumber:env.numbers.ordinary})).items,[]);
  for(const [room,expectedWrite] of [[env.fixture.rooms[0],201],[env.fixture.rooms[1],403]]){
   assert.equal((await request(env.runtime,'/api/tickets?roomId='+id(room),{personalNumber:env.numbers.ordinary})).status,200);
   assert.equal((await request(env.runtime,'/api/tickets/number-reservations',{personalNumber:env.numbers.ordinary,method:'POST',body:{roomId:id(room)}})).status,expectedWrite);
  }
  const connect=personalNumber=>new Promise(resolve=>{
   const client=socketClient(env.runtime.baseUrl,{transports:['websocket'],forceNew:true,reconnection:false,auth:{personalNumber},extraHeaders:{Origin:env.origin}});
   const timer=setTimeout(()=>{client.close();resolve({connected:false,error:'timeout'});},10000);
   client.once('connect',()=>{clearTimeout(timer);resolve({connected:true,client,server:env.io.sockets.sockets.get(client.id)});});
   client.once('connect_error',error=>{clearTimeout(timer);client.close();resolve({connected:false,error:error.message});});
  });
  const allowed=await connect(env.numbers.ordinary);assert.equal(allowed.connected,true);try{
   assert.equal(allowed.server.data.userId,env.fixture.users.ordinary.id);
   assert.ok(allowed.server.rooms.has('room:'+id(env.fixture.rooms[0])));assert.ok(!allowed.server.rooms.has('room:'+id(env.fixture.rooms[1])));
  }finally{allowed.client.close();}
  for(const number of [undefined,'','A!1',123,env.numbers.disabled])assert.equal((await connect(number)).connected,false);
  for(const number of [env.numbers.unknown,env.numbers.needs,env.numbers.pending]){
   const unadmitted=await connect(number);assert.equal(unadmitted.connected,true);try{assert.ok([...unadmitted.server.rooms].every(room=>! /^(?:reviewer:)?(?:system|environment|subEnvironment|room):/.test(room)));}finally{unadmitted.client.close();}
  }
 });
 await step('B04 slow access decision keeps neutral loading; late previous identity response cannot restore access',async()=>{
  await actor('ordinary'); await page.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  let release,started,finished; const waiting=new Promise(r=>{started=r;}),hold=new Promise(r=>{release=r;}),done=new Promise(r=>{finished=r;});
  const delayed=async route=>{ const result=await route.fetch(); started(); await hold; await route.fulfill({response:result}); finished(); };
  await page.route('**/api/auth/me',delayed,{times:1});
  await actor('ordinary'); await waiting; await expect(shell()).toHaveCount(0); await expect(page.getByText('בודק גישה לתמר…',{exact:true})).toBeVisible();
  await actor('needs'); await expect(gate()).toBeVisible(); release(); await done; await page.unroute('**/api/auth/me',delayed);
  await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0);
 });
 await step('B05 authorized admin without environments reaches permitted management',async()=>{
  await actor('emptyAdmin'); await page.goto(env.origin+'/super-admin/overview');
  await expect(shell()).toBeVisible(); await expect(page.getByRole('button',{name:'משתמשים והרשאות',exact:true})).toBeVisible(); await shot('authorized-admin-no-environment');
  assert.equal(ok(await request(env.runtime,'/api/auth/me',{personalNumber:env.numbers.emptyAdmin})).status,'AUTHORIZED');
  const created=await request(env.runtime,'/api/systems/'+id(env.emptySystem)+'/environments',{personalNumber:env.numbers.emptyAdmin,method:'POST',body:{name:'סביבה ראשונה של מנהל מורשה',ou:'9000000001'}});
  assert.equal(created.status,201,JSON.stringify(created.body));
 });
 await step('B06 logout then Back and refresh shows no previous shell or user data',async()=>{
  await actor('ordinary'); await page.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();
  await page.getByRole('button',{name:'יציאה מתמר לבדיקה',exact:true}).click(); await expect(shell()).toHaveCount(0);
  await page.goBack(); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await expect(shell()).toHaveCount(0);
  await page.reload(); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await expect(shell()).toHaveCount(0);
  const cleared=await page.evaluate(async()=>{const {useSessionStore}=await import('/src/store/session.store.js');const state=useSessionStore.getState();return {user:state.currentUser,memberships:state.memberships,capabilities:state.capabilities,selectedRoom:state.selectedRoom,selectedEnvironment:state.selectedEnvironment};});
  assert.deepEqual(cleared,{user:null,memberships:[],capabilities:{},selectedRoom:null,selectedEnvironment:null});
  await expect.poll(()=>[...env.io.sockets.sockets.values()].filter(socket=>socket.data.userId===env.fixture.users.ordinary.id).length).toBe(0);
 });
 await step('A04 logout is client-only; a new assertion of the same number is deliberately accepted',async()=>{
  const again=ok(await request(env.runtime,'/api/auth/me',{personalNumber:env.numbers.ordinary}));assert.equal(again.status,'AUTHORIZED');
  assert.equal((await request(env.runtime,'/api/tickets?roomId='+id(env.fixture.rooms[0]),{personalNumber:env.numbers.ordinary})).status,200);
  report.designLimitations.push({behavior:'same personal number reused after browser logout',observed:'AUTHORIZED',serverRevocation:false});
 });
 await step('A05 membership revoked on server denies next request and removes shell',async()=>{
  await actor('revoked'); await page.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  const memberships=await env.runtime.services.membershipRepository.findActiveByUserId(id(env.revoked));
  for(const m of memberships) ok(await request(env.runtime,`/api/users/${id(env.revoked)}/memberships/${id(m)}`,{personalNumber:env.numbers.super,method:'DELETE'}));
  await protectedApi('revoked',403); await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0);
 });
 await step('B07 cross-document Back revalidates a changed identity instead of restoring cached protected UI',async()=>{
  await actor('manager'); await page.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  await page.goto(env.origin+'/__auth-test/away'); await expect(page.getByRole('heading',{name:'עמוד בדיקה מחוץ לתמר'})).toBeVisible();
  const original=page; const other=await context.newPage(); page=other; await page.goto(env.origin+'/'); await actor('needs'); await expect(gate()).toBeVisible(); await other.close(); page=original;
  await page.goBack(); await expect(gate()).toBeVisible(); await expect(shell()).toHaveCount(0); await shot('cross-document-back');
 });
 await step('B08 late SharePoint success after logout stays inert through refresh',async()=>{
  await actor('leadingZero'); await expect(shell()).toBeVisible();
  await page.evaluate(()=>{window.__TAMAR_SP_TEST__.mode='hold';}); await actor('leadingZero');
  await expect.poll(()=>page.evaluate(()=>window.__TAMAR_SP_TEST__.held.length)).toBeGreaterThan(0);
  await page.getByRole('button',{name:'יציאה מתמר לבדיקה',exact:true}).click(); await expect(shell()).toHaveCount(0);
  await page.evaluate(()=>window.__TAMAR_SP_TEST__.held.splice(0).forEach(release=>release()));
  await expect(shell()).toHaveCount(0); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible();
  await page.reload(); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await expect(shell()).toHaveCount(0);
 });
 await step('B09 disabling an active account through authorized API removes the UI and rejects subsequent protected reads/writes',async()=>{
  await actor('liveDisabled'); await page.goto(env.origin+'/?roomId='+id(env.fixture.rooms[0])); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
  const user=ok(await request(env.runtime,'/api/users/'+id(env.liveDisabled),{personalNumber:env.numbers.super}));
  ok(await request(env.runtime,'/api/users/'+user.id,{personalNumber:env.numbers.super,method:'PATCH',body:{isActive:false},headers:{'If-Match':String(user.version)}}));
  await protectedApi('liveDisabled',403); await expect(page.getByRole('heading',{name:'לא ניתן לפתוח את תמר'})).toBeVisible(); await expect(shell()).toHaveCount(0);
 });
 assert.deepEqual(report.pageErrors,[]);
}
main().then(()=>{report.status='PASS';}).catch(error=>{report.status='FAIL';report.error=error.stack;process.exitCode=1;console.error(error);}).finally(async()=>{save();await env?.close();});
