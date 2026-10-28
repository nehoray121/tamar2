// Acceptance-only, read-only semantic queries. Every query goes to the actual
// approved physical collection; this adapter creates no aliases or collections.
// Kept independent of application model routing so a routing defect cannot make
// both the application and its persistence assertions agree on the wrong store.
const bindings = Object.freeze({
 users:['tamar_users','users'], organizationMemberships:['tamar_users','memberships'],
 accessRequests:['tamar_users','accessRequests'], userLifecycleLocks:['tamar_users','userLifecycle','LIFECYCLE_LOCK'],
 deletedUserIdentities:['tamar_users','userLifecycle','IDENTITY_REVOCATION'], userDeletionReceipts:['tamar_users','userLifecycle','DELETION_RECEIPT'],
 systems:['tamar_management','organizationRegistry','SYSTEM'], environments:['tamar_management','organizationRegistry','ENVIRONMENT'],
 ticketSequences:['tamar_management','runtime','TICKET_SEQUENCE'], ticketNumberReservations:['tamar_management','runtime','NUMBER_RESERVATION'],
 rooms:[null,'organizationNodes','ROOM'], subEnvironments:[null,'organizationNodes','SUB_ENVIRONMENT'],
 organizationSettings:[null,'settings'],tickets:[null,'tickets'],ticketmessages:[null,'ticketMessages'],
 ticketHistory:[null,'events','TICKET_HISTORY'],ticketAssignments:[null,'events','ASSIGNMENT'],ticketTransfers:[null,'events','TRANSFER'],
 slaEvents:[null,'events','SLA_EVENT'],slaPolicies:[null,'slaPolicies'],slaRuntime:[null,'runtime','SLA_WORKER'],
 ticketBoardCategories:[null,'boardCategories'],ticketBoardItemStates:[null,'userBoardState','ROOM_BOARD_ITEM']
});
function evidenceReader(client) {
 async function physical(binding) {
  const [database,collection] = binding;
  if(database)return [client.db(database).collection(collection)];
  const rows=await client.db('tamar_management').collection('organizationRegistry').find({recordKind:'ENVIRONMENT',provisioningState:'READY'}).toArray();
  return rows.map(row=>{
   if(!require('../../tamar-server/src/infrastructure/database/environmentDatabaseName.js').isEnvironmentDatabaseName(row.databaseName,row._id)||row.connectionKey!=='primary')throw Error('Invalid persisted evidence route');
   return client.db(row.databaseName).collection(collection);
  });
 }
 return { collection(logicalName) {
  const binding=bindings[logicalName];if(!binding)throw Error('Unmapped evidence entity: '+logicalName);
  const filterFor=filter=>binding[2]?{$and:[filter||{},{recordKind:binding[2]}]}:filter||{};
  const query=(filter={},options={})=>{
   let sort=null,limit=0,skip=0;
   const cursor={
    sort(value){sort=value;return cursor;},limit(value){limit=value;return cursor;},skip(value){skip=value;return cursor;},
    async toArray(){
     const rows=[];
     for(const collection of await physical(binding))rows.push(...await collection.find(filterFor(filter),options).toArray());
     if(sort)rows.sort((a,b)=>{for(const [key,direction]of Object.entries(sort)){const av=a[key],bv=b[key];if(av<bv)return -direction;if(av>bv)return direction;}return 0;});
     return rows.slice(skip,limit?skip+limit:undefined);
    }
   };return cursor;
  };
  return {find:query,async findOne(filter,options){return (await query(filter,options).limit(1).toArray())[0]||null;},
   async countDocuments(filter={}){let count=0;for(const collection of await physical(binding))count+=await collection.countDocuments(filterFor(filter));return count;},
   async indexes(){const collections=await physical(binding);if(collections.length!==1)throw Error('Index evidence requires one physical collection');return collections[0].indexes();}
  };
 }};
}
module.exports={evidenceReader,bindings};
