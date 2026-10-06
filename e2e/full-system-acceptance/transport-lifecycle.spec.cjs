// Real navigation/realtime diagnostic. Native transport observation never drops
// or substitutes a packet, changes its payload, or suppresses an error.
const {test,expect,fixture,api,login,enterRoom,openTicket,dbRead,ObjectId,record,shot}=require('../system-e2e-remediation/qa-fixtures.cjs');
test('[CURRENT-TRANSPORT] repeated scope navigation recovers realtime and persists one peer message',async({page,browser,eventCollector})=>{
 test.setTimeout(180000);
 const f=await fixture(page,{users:['ROOM_USER']});
 const created=await api(page,'/api/tickets','POST',{roomId:f.room.id,subject:f.label,description:'Synthetic transport lifecycle fixture',priority:'LOW',fieldValues:{}});expect(created.ok).toBe(true);const ticket=created.data;
 const cycles=[];
 for(let i=0;i<12;i++){
  eventCollector.mark(page,'scope-cycle-before',{cycle:i});
  await page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true}).click();await enterRoom(page,f.room.name);
  await expect(page.locator('aside nav').getByRole('button',{name:'פנייה חדשה',exact:true})).toBeVisible();
  cycles.push({cycle:i,roomId:f.room.id});
 }
 const openChat=async(target)=>{const modal=await openTicket(target,ticket);await modal.getByRole('button',{name:/צ׳אט|צ'אט/}).click();await expect(target.getByTestId('ticket-chat-realtime-status')).toHaveAttribute('data-connected','true');};
 await openChat(page);
 const context=await browser.newContext(),peer=await context.newPage();
 try{
  await login(peer,f.users[0].number);await enterRoom(peer,f.room.name);await openChat(peer);
  const content=`הודעת realtime לאחר מעברי חדר ${f.label}`;
  await peer.getByTestId('ticket-chat-composer').fill(content);
  const sent=peer.waitForResponse(r=>new URL(r.url()).pathname===`/api/tickets/${ticket.id}/messages`&&r.request().method()==='POST');
  await peer.getByTestId('ticket-chat-send').click();const response=await sent;expect(response.status()).toBe(201);const message=(await response.json()).data.message;
  await expect(page.getByTestId('ticket-chat-message').filter({hasText:content})).toHaveCount(1);
  await expect(peer.getByTestId('ticket-chat-message').filter({hasText:content})).toHaveCount(1);
  const rows=await dbRead('ticketmessages',{ticketId:new ObjectId(ticket.id),content},{content:1,version:1,authorUserId:1});expect(rows).toHaveLength(1);expect(String(rows[0]._id)).toBe(message.id);
  await page.reload();await enterRoom(page,f.room.name);await openChat(page);await expect(page.getByTestId('ticket-chat-message').filter({hasText:content})).toHaveCount(1);
  const events=eventCollector.snapshot().events;
  const transportEvents=events.filter(e=>e.kind.startsWith('websocket-'));
  expect(transportEvents.some(e=>e.kind==='websocket-observed'&&e.readyState===1)).toBe(true);
  record('CURRENT-TRANSPORT',{cycles,ticketId:ticket.id,messageId:message.id,db:rows,realPeerMessageDeliveredOnce:true,reloadRetainsOnce:true,transportEvents,consoleWarnings:events.filter(e=>e.kind==='console-error'&&e.message.includes('WebSocket is already')),note:'Any warning remains visible for explicit event review. Native readyState/caller stacks are evidence; no blanket transport-error exclusion is installed.'});
  await shot(page,'CURRENT-TRANSPORT-recovered-chat');
 }finally{await context.close();}
});
