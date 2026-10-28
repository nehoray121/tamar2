'use strict';
const {randomUUID}=require('crypto');
const h=require('../../system-users-acceptance/user-lifecycle/helpers.cjs');
const q=require('../../system-e2e-remediation/qa-fixtures.cjs');
const {attachTrace}=require('../socket/trace.cjs');
const {test,expect,login,api,runtime,openUsers,openCreate,fillCreate,selectUser,enterRoom,navigate,responseFor,dbRead,ObjectId,record,shot,expectDenied}=h;

test('[SQA-USERS-JOURNEY] UI-created account signs in, receives operator assignment, chats, then loses existing-session authority',async({page,browser})=>{
 test.setTimeout(240000);
 const administratorTrace=attachTrace(page,'journey-administrator');
 await login(page,'990000005');
 // Scope/settings are synthetic fixture setup; every account/business journey
 // action below uses its actual exposed UI and a normal authenticated session.
 const room=await q.createRoom(page,'connected-user');
 await q.settings(page,room,value=>{value.general={...value.general,userAssignmentEnabled:true,automaticAssignmentEnabled:false};});
 await page.reload();await openUsers(page);const form=await openCreate(page);
 const input={personalNumber:h.freshNumber(),displayName:h.freshName('מסע משתמש'),email:'journey@example.invalid',role:'ROOM_USER',roomName:room.name};
 await fillCreate(form,input);const createdUser=responseFor(page,'/api/users');await form.getByRole('button',{name:'צור משתמש',exact:true}).click();
 const userResponse=await createdUser;expect(userResponse.status()).toBe(201);const user=(await userResponse.json()).data;
 const targetContext=await browser.newContext(),target=await targetContext.newPage();
 const operatorContext=await browser.newContext(),operator=await operatorContext.newPage();
 const targetTrace=attachTrace(target,'journey-new-user'),operatorTrace=attachTrace(operator,'journey-operator');
 try{
  await login(target,input.personalNumber);await enterRoom(target,room.name);
  const targetBefore=await api(target,'/api/auth/me');expect(targetBefore.data.effectiveAccess.roomIds).toEqual([room.id]);
  await login(operator,'990000004');await enterRoom(operator,room.name);
  const f={room,customer:q.number(),label:'מסע משתמש '+randomUUID().slice(0,8)};await q.fill(operator,f);
  const createdTicket=responseFor(operator,'/api/tickets');await operator.getByRole('button',{name:'פרסם פנייה',exact:true}).click();
  const response=await createdTicket;expect(response.status()).toBe(201);const ticket=(await response.json()).data;
  const drawer=operator.locator('aside[aria-hidden="false"]').filter({has:operator.getByRole('heading',{name:'שיוך משתמשים',exact:true})});
  await expect(operator.locator('.inquiry-tab-button--active')).toHaveText('טופס');
  await expect(drawer).toHaveCount(0);
  await operator.getByRole('button', {name: /^שיוך משתמשים/}).click();
  await drawer.getByRole('button').filter({hasText:input.displayName}).click();
  const assigned=operator.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/assignees`&&r.request().method()!=='GET');
  await drawer.getByRole('button',{name:'שמור שיוך',exact:true}).click();expect((await assigned).status()).toBe(200);await expect(drawer).toHaveCount(0);
  await navigate(target,'המשימות שלי');await target.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
  let row=target.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber});await expect(row).toBeVisible();
  await target.reload();await enterRoom(target,room.name);await navigate(target,'המשימות שלי');await target.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
  row=target.getByTestId('board-item-row').filter({hasText:ticket.ticketNumber});await row.getByRole('button',{name:'צפה בפנייה',exact:true}).click();
  await target.getByTestId('ticket-details-modal').getByRole('button',{name:/צ׳אט|צ'אט/}).click();
  await expect(target.getByTestId('ticket-chat-realtime-status')).toHaveAttribute('data-connected','true');
  const content='תיעוד משתמש לפני ביטול גישה '+randomUUID();await target.getByTestId('ticket-chat-composer').fill(content);
  const sent=responseFor(target,`/api/tickets/${ticket.id}/messages`);await target.getByTestId('ticket-chat-send').click();expect((await sent).status()).toBe(201);
  await expect(target.getByTestId('ticket-chat-message').filter({hasText:content})).toHaveCount(1);await shot(target,'SQA-USERS-JOURNEY-before-revocation');
  for(const trace of [administratorTrace,targetTrace,operatorTrace])await expect.poll(()=>trace.connected(),{message:'Actual application WebSocket namespace connection is required for this journey'}).toBeGreaterThan(0);
  await expect.poll(()=>operatorTrace.events('chat:message-created',ticket.id).length).toBeGreaterThan(0);
  await page.reload();await openUsers(page);await selectUser(page,user);
  const current=(await api(page,`/api/users/${user.id}`)).data,membership=current.memberships.find(m=>m.roomId===room.id);
  const revocationStartedAt=Date.now();
  page.once('dialog',d=>d.accept());const removed=responseFor(page,`/api/users/${user.id}/memberships/${membership.id}`,'DELETE');
  await page.getByRole('button',{name:'הסר שיוך',exact:true}).click();expect((await removed).status()).toBe(200);
  await expect.poll(async()=>{const me=await api(target,'/api/auth/me');return me.data?.status;}).toBe('ACCESS_REQUIRED');
  expectDenied(target,'GET',`/api/tickets/${ticket.id}`,403,'Existing account has no active membership after UI revocation');
  const denied=await api(target,`/api/tickets/${ticket.id}`);expect(denied.status).toBe(403);
  expectDenied(target,'POST',`/api/tickets/${ticket.id}/messages`,403,'Existing account cannot write after UI revocation');
  const deniedWrite=await api(target,`/api/tickets/${ticket.id}/messages`,'POST',{clientMessageId:randomUUID(),content:'forbidden after removal'});expect(deniedWrite.status).toBe(403);
  await expect.poll(()=>targetTrace.events('permissions:updated',undefined,revocationStartedAt).filter(row=>row.data?.userId===user.id).length).toBeGreaterThan(0);
  const protectedContent='תיעוד מוגן אחרי ביטול גישה '+randomUUID(),publicationStartedAt=Date.now();
  const laterMessage=await api(operator,`/api/tickets/${ticket.id}/messages`,'POST',{clientMessageId:randomUUID(),content:protectedContent});expect(laterMessage.ok).toBe(true);
  await expect.poll(()=>operatorTrace.events('chat:message-created',ticket.id,publicationStartedAt).filter(row=>row.data?.messageId===laterMessage.data.message.id).length).toBeGreaterThan(0);
  // Bounded negative-delivery window starts after another authorized browser has
  // received the exact committed event. No exactly-once protocol claim is made.
  await target.waitForTimeout(750);
  expect(targetTrace.events('chat:message-created',ticket.id,publicationStartedAt)).toHaveLength(0);
  const messages=await dbRead('ticketmessages',{ticketId:new ObjectId(ticket.id)},{content:1,authorUserId:1});expect(messages).toHaveLength(2);expect(messages.find(row=>row.content===content)?.authorUserId.toString()).toBe(user.id);expect(messages.some(row=>row.content===protectedContent)).toBe(true);
  const memberships=await dbRead('organizationMemberships',{userId:new ObjectId(user.id)},{role:1,isActive:1});expect(memberships.filter(m=>m.isActive)).toHaveLength(0);
  await target.reload();await expect.poll(async()=>{const me=await api(target,'/api/auth/me');return me.data?.status;}).toBe('ACCESS_REQUIRED');
  await operator.reload();await enterRoom(operator,room.name);await q.openTicket(operator,ticket);await operator.getByTestId('ticket-details-modal').getByRole('button',{name:/צ׳אט|צ'אט/}).click();await expect(operator.getByTestId('ticket-chat-message').filter({hasText:content})).toHaveCount(1);
  await shot(operator,'SQA-USERS-JOURNEY-retained-history');
  record('SQA-USERS-JOURNEY',{userId:user.id,ticketId:ticket.id,roomId:room.id,actors:{administrator:'SUPER_ADMIN',operator:'SYSTEM_ADMIN/SubEnvironment',target:'ROOM_USER'},uiStages:['create-user','normal-login','publish-inquiry','assign-user','my-tasks','open-chat','send-message','remove-membership'],targetBefore,denied,deniedWrite,messages,memberships,revocationStartedAt,publicationStartedAt,laterMessageId:laterMessage.data.message.id,socketEvidence:'Three actual app namespaces connected; exact post-revocation event received by operator and absent at revoked client for bounded750ms observation',omissions:['Separate permanent-deletion cases cover the separately eligible account; this case does not claim deletion.','Cross-Environment transfers are separate cases; this connected UI journey uses one Room.','Negative event observation is bounded, not an exactly-once delivery guarantee.']});
 }finally{record('SQA-USERS-JOURNEY-socket-traces',{traces:[administratorTrace.snapshot(),targetTrace.snapshot(),operatorTrace.snapshot()]});await targetContext.close();await operatorContext.close();}
});


