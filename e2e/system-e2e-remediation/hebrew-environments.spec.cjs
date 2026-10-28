const {test,expect,runtime,login,enterRoom,navigate,openTicket,api,responseFor,dbRead,ObjectId,record,shot}=require('./qa-fixtures.cjs');
const {randomUUID}=require('node:crypto');
const {isEnvironmentDatabaseName}=require('../../tamar-server/src/infrastructure/database/environmentDatabaseName.js');
const {MongoClient}=require('../../tamar-server/node_modules/mongodb');

test('[HEB-01] Hebrew Environment A to B to C preserves canonical routing and chat through real UI',async({page})=>{
 await login(page,'990000005');
 const graphs=[];
 for(const letter of ['א','ב','ג']){
  const name=`סביבה ״${letter}״ / מרכזית ${Date.now()}`;
  const e=await api(page,`/api/systems/${runtime.ids.system}/environments`,'POST',{name});expect(e.ok,JSON.stringify(e)).toBe(true);
  const s=await api(page,`/api/environments/${e.data.id}/sub-environments`,'POST',{name:'תת סביבה '+letter});expect(s.ok,JSON.stringify(s)).toBe(true);
  const r=await api(page,`/api/sub-environments/${s.data.id}/rooms`,'POST',{name:'חדר '+letter,requestId:randomUUID(),fieldCopies:[]});expect(r.ok,JSON.stringify(r)).toBe(true);
  const [persisted]=await dbRead('environments',{_id:new ObjectId(e.data.id)},{name:1,databaseName:1});
  expect(isEnvironmentDatabaseName(persisted.databaseName,persisted._id)).toBe(true);expect(persisted.databaseName).toContain('סביבה_'+letter+'_מרכזית');
  graphs.push({environment:e.data,sub:s.data,room:r.data,databaseName:persisted.databaseName});
 }
 async function choose(graph){
  await page.reload();
  const back=page.getByRole('button',{name:'חזרה לבחירת חדרים',exact:true});
  await expect(back.or(page.getByRole('button',{name:'החלף סביבה',exact:true})).first()).toBeVisible();
  if(await back.isVisible())await back.click();
  await page.getByRole('button',{name:'החלף סביבה',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'בחירת סביבה',exact:true});
  await dialog.getByTestId('organization-environment-option').filter({hasText:graph.environment.name}).click();
  await dialog.getByRole('button',{name:'אשר מעבר',exact:true}).click();
  await enterRoom(page,graph.room.name,graph.sub.name);
 }
 const created=await api(page,'/api/tickets','POST',{roomId:graphs[0].room.id,subject:'שרשרת סביבות עברית',description:'הודעה ופנייה קנוניות',priority:'LOW',fieldValues:{customerId:'123456789',phone:'0500000000'}});expect(created.ok,JSON.stringify(created)).toBe(true);
 const ticket=created.data,chat='הודעה יחידה לאורך שלוש סביבות '+ticket.ticketNumber;
 for(let index=0;index<graphs.length;index++){
  await choose(graphs[index]);
  let modal=await openTicket(page,ticket);await modal.getByRole('button',{name:/צ׳אט|צ'אט/}).click();
  if(index===0){await page.getByTestId('ticket-chat-composer').fill(chat);const sent=responseFor(page,`/api/tickets/${ticket.id}/messages`);await page.getByTestId('ticket-chat-send').click();expect((await sent).ok()).toBe(true);}
  await expect(page.getByTestId('ticket-chat-message').filter({hasText:chat})).toHaveCount(1);
  await page.getByTestId('ticket-chat-close').click();
  if(index<2){
   await modal.getByRole('button',{name:'שליחת פנייה',exact:true}).click();
   await modal.getByRole('combobox',{name:'חדר יעד *',exact:true}).selectOption(graphs[index+1].room.id);
   await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('העברה בין סביבות');
   const pending=responseFor(page,`/api/tickets/${ticket.id}/transfers`);await modal.getByRole('button',{name:'שליחת הפנייה',exact:true}).click();expect((await pending).ok()).toBe(true);
  }
 }
 const client=await MongoClient.connect(runtime.uri);try{
  const id=new ObjectId(ticket.id),directory=client.db('tamar_management').collection('ticketDirectory');
  expect(await directory.countDocuments({_id:id})).toBe(1);const route=await directory.findOne({_id:id});
  expect(String(route.storageEnvironmentId)).toBe(graphs[0].environment.id);expect(String(route.currentEnvironmentId)).toBe(graphs[2].environment.id);
  for(const [i,g] of graphs.entries()){
   const db=client.db(g.databaseName);expect((await db.listCollections().toArray()).length).toBe(9);
   expect(await db.collection('tickets').countDocuments({_id:id})).toBe(i===0?1:0);
   expect(await db.collection('ticketMessages').countDocuments({ticketId:id})).toBe(i===0?1:0);
  }
  expect(await client.db(graphs[0].databaseName).collection('events').countDocuments({ticketId:id,recordKind:'TRANSFER',status:'ACCEPTED'})).toBe(2);
  record('HEB-01',{graphs,ticketId:ticket.id,directory:route,canonicalCopies:1,messageCopies:1,acceptedTransfers:2});
 }finally{await client.close();}
 await shot(page,'HEB-01-third-environment-chat');
});
