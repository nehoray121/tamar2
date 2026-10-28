const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const {MongoClient,ObjectId}=require('../../tamar-server/node_modules/mongodb');
const {inventory,assertSame}=require('../../tamar-server/src/infrastructure/database/migrations/environmentDatabase.js');
const output=path.resolve(__dirname,'../../artifacts/hebrew-env-db/20261006T155900Z');
const label=process.argv[2];if(!/^[a-z0-9-]+$/.test(label||''))throw Error('Unique smoke label required');
const evidence=path.join(output,'evidence',label+'.json');if(fs.existsSync(evidence))throw Error('Evidence exists');
const old='tamar_env_6ac514426aa993ff96ce042e',expected='tamar_env_ראשית_6ac51442';
const report={at:new Date().toISOString(),label,checks:[],events:[]};
const check=name=>report.checks.push(name);
let page,browser,client;
async function api(url,method='GET',body,version){return page.evaluate(async({url,method,body,version})=>{
 const {authenticatedHttpClient}=await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
 const result=await authenticatedHttpClient(url,{method,...(body===undefined?{}:{body}),...(version===undefined?{}:{headers:{'If-Match':'"'+version+'"'}})});return result.data;
},{url,method,body,version});}
async function navigate(name){await page.locator('aside nav').getByRole('button',{name,exact:true}).click();}
(async()=>{
 client=await MongoClient.connect('mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true');
 const env=await client.db('tamar_management').collection('organizationRegistry').findOne({_id:new ObjectId('6ac514426aa993ff96ce042e')});
 assert.equal(env.databaseName,expected);check('registry-route');
 const db=client.db(expected),room=await db.collection('organizationNodes').findOne({recordKind:'ROOM'}),sub=await db.collection('organizationNodes').findOne({_id:room.subEnvironmentId});
 const oldExists=(await client.db('admin').admin().listDatabases()).databases.some(d=>d.name===old);
 const oldBefore=oldExists?await inventory(client.db(old)):null;
 if(oldBefore)assertSame(JSON.parse(fs.readFileSync('C:/Users/nehor/AppData/Local/Tamar/Backups/hebrew-env-db-20261006T160700Z/snapshot.json')).snapshots[old],oldBefore);
 browser=await chromium.launch({channel:'chrome',headless:true});
 page=await browser.newPage({viewport:{width:1600,height:1000}});
 await require('../full-system-acceptance/font-cache.cjs').installFontCache(page.context(),path.join(output,'private/fonts/manifest.json'),event=>{report.fontCache=event.kind;});
 page.on('pageerror',e=>report.events.push({kind:'pageerror',message:e.message}));
 page.on('requestfailed',r=>report.events.push({kind:'requestfailed',url:r.url(),error:r.failure()?.errorText}));
 page.on('response',r=>{if(r.status()>=400)report.events.push({kind:'http-error',url:r.url(),status:r.status()});});
 await page.goto('http://127.0.0.1:5173',{waitUntil:'domcontentloaded',timeout:90000});
 await page.locator('input[name="local-development-personal-number"]').fill('1234567');
 const auth=page.waitForResponse(r=>r.url().endsWith('/api/auth/me')&&r.ok());
 await page.locator('form button[type="submit"]').click();
 const identity=await(await auth).json();assert.match(JSON.stringify(identity),/SUPER_ADMIN/);check('login-and-super-admin');
 await expect(page.locator('input[name="local-development-personal-number"]')).toHaveCount(0);
 await expect(page.getByTestId('organization-context-loading')).toHaveCount(0);
 const dialog=page.getByRole('dialog',{name:'בחירת סביבה',exact:true});
 if(await dialog.count()){await dialog.getByRole('button',{name:new RegExp('^'+env.name+' ')}).click();await dialog.getByRole('button',{name:'אשר מעבר',exact:true}).click();}
 const dashboard=page.getByRole('heading',{name:'דשבורד',exact:true});
 const subCard=page.locator('article').filter({has:page.getByRole('heading',{name:sub.name,exact:true})});
 const roomCard=page.locator('article').filter({has:page.getByRole('heading',{name:room.name,exact:true})});
 await expect(subCard.or(roomCard).or(dashboard).first()).toBeVisible();
 if(await subCard.isVisible())await subCard.getByTestId('organization-entity-open').click();
 if(!(await dashboard.isVisible()))await roomCard.getByRole('button',{name:'פתח חדר',exact:true}).click();
 await expect(dashboard).toBeVisible();check('environment-hierarchy-room-dashboard');
 await api('/api/auth/me');check('current-user');
 const settings=await api('/api/settings/rooms/'+room._id);assert.ok(settings.value);check('settings-read');
 if(process.env.TAMAR_SMOKE_WRITE==='1'){
  const saved=await api('/api/settings/rooms/'+room._id,'PUT',{value:settings.value},settings.version);
  assert.equal(saved.version,settings.version+1);
  assert.deepEqual(saved.value,settings.value);
  const persisted=await db.collection('settings').findOne({scopeId:room._id,namespace:'room-settings'});
  assert.equal(persisted.version,saved.version);check('bounded-identical-settings-save-in-new-database');
 }
 const reservation=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tickets/number-reservations'&&r.ok());
 await navigate('פנייה חדשה');await expect(page.getByText('פנייה חדשה',{exact:true}).first()).toBeVisible();await reservation;check('new-inquiry');
 await navigate('הגדרות מערכת');await expect(page.getByRole('heading',{name:/הגדרות/}).first()).toBeVisible();check('settings-ui');
 await navigate('מרכז שליטה');await expect(page.getByRole('heading',{name:/מרכז שליטה/}).first()).toBeVisible();check('control-center-permissions');
 await page.reload();await expect(page.getByRole('heading',{name:/מרכז שליטה/}).first()).toBeVisible();check('reload');
 if(oldBefore){assertSame(oldBefore,await inventory(client.db(old)));check('old-database-unchanged-after-application-writes');}
 const user=await client.db('tamar_users').collection('users').findOne({personalNumber:'1234567'});assert.equal(typeof user.personalNumber,'string');assert.equal(Object.hasOwn(user,'personalNumberLookupHash'),false);assert.equal(Object.hasOwn(user,'personalNumberLast4'),false);check('plaintext-admin');
 report.databases=(await client.db('admin').admin().listDatabases()).databases.map(d=>d.name);
 assert.equal(report.databases.includes('tamar_dev'),false);
 report.topology={};for(const dbName of ['tamar_users','tamar_management',expected])report.topology[dbName]=(await inventory(client.db(dbName))).map(c=>({name:c.name,count:c.count,indexes:c.indexes.length,validator:!!c.options.validator}));
 assert.equal(report.events.filter(e=>e.kind==='pageerror'||e.kind==='http-error').length,0);
 report.status='PASS';
})().catch(e=>{report.status='FAIL';report.error=e.stack;process.exitCode=1;}).finally(async()=>{
 if(page){fs.writeFileSync(path.join(output,'evidence',label+'-dom.txt'),await page.locator('body').ariaSnapshot().catch(()=>''));await page.screenshot({path:path.join(output,'evidence',label+'.png')}).catch(()=>{});}
 fs.writeFileSync(evidence,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));await browser?.close();await client?.close();
});
