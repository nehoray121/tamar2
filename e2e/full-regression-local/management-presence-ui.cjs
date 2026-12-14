'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {startAcceptanceBrowser,expect,navigate}=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
(async()=>{
 const report={pageErrors:[]},env=await startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
 const audit=[];
 try{
 const f=env.fixture,[r1,r2]=f.rooms,u=f.users.ordinary;
 await seed(f);
 await env.runtime.services.membershipRepository.create({userId:u.user._id,role:'ROOM_USER',scopeType:'ROOM',scopeId:r2._id,roomId:r2._id,
 systemId:f.system._id,environmentId:f.environment._id,subEnvironmentId:f.subEnvironment._id,isActive:true,assignedBy:f.users.super.user._id});
 const all=await (await modelForEnvironment('Ticket',f.environment._id)).collection.find({}).toArray();
 const day=t=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jerusalem'}).format(t);
 const today=all.filter(t=>day(t.createdAt)===day(Date.now()));
 assert.equal(today.length,3);
 for(const [actor,rooms] of [['super',[r1,r2]],['manager',[r1]],['destinationManager',[r2]]]){
  const {page}=await env.createPage({actor,roomId:String(rooms[0]._id),theme:'light',viewport:{width:1920,height:1080}});
  page.setDefaultTimeout(16000);
  await navigate(page,'super_admin');
  const card=page.locator('[data-metric="openersToday"]');
  await expect(card.locator('strong')).toHaveText('1');
  const drill=page.waitForResponse(r=>r.url().endsWith('/control-center/view')&&r.request().postDataJSON()?.query?.list==='openersToday');
  await card.click();
  const people=(await (await drill).json()).data.rows;
  assert.equal(people.total,1);
  const person=people.items[0];
  const row=page.locator('dialog.mc-dialog tbody tr');
  await expect(row).toHaveCount(1);
  const cells=await row.locator('td').allInnerTexts();
  const label=rooms.map(r=>r.name+' ('+today.filter(t=>String(t.originalRoomId)===String(r._id)).length+')').sort();
  const count=today.filter(t=>rooms.some(r=>String(t.originalRoomId)===String(r._id))).length;
  audit.push({actor,count,label,cells});console.log(JSON.stringify(audit.at(-1)));
  assert.equal(person.id,u.id);assert.equal(person.todayCount,count);assert.deepEqual(person.todayRooms.split(', ').sort(),label);
  assert.equal(cells[0],u.user.displayName);assert.equal(cells[1],String(count));
  assert.deepEqual(cells[2].split(', ').sort(),label);
  await page.close();
 }
 assert.deepEqual(report.pageErrors,[]);
 }finally{
 fs.writeFileSync(process.env.TAMAR_ITZI_TEST_OUTPUT+'/presence-ui.json',JSON.stringify(audit,null,2));
 await env.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1});