// Read-only audit of the room identified in the user's active Tamar tab.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { MongoClient, ObjectId } = require('../../tamar-server/node_modules/mongodb');
const { parse } = require('../../tamar-server/node_modules/dotenv');
const output = process.env.TAMAR_REPAIR_OUTPUT;
if (!output) throw Error('TAMAR_REPAIR_OUTPUT required');
const env = parse(fs.readFileSync(path.resolve(__dirname,'../../.env.tamar.local')));
const roomId = new ObjectId('6ac5160414b50fd2b4a6b360');
const environmentId = new ObjectId('6ac514426aa993ff96ce042e');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
(async()=>{
  const client = await new MongoClient(env.MONGODB_URI,{serverSelectionTimeoutMS:5000}).connect();
  try {
    const environment = await client.db('tamar_management').collection('organizationRegistry').findOne({_id:environmentId,recordKind:'ENVIRONMENT'});
    if (!environment?.databaseName) throw Error('Selected environment not found');
    const db = client.db(environment.databaseName);
    const room = await db.collection('organizationNodes').findOne({_id:roomId,recordKind:'ROOM',environmentId});
    if (!room) throw Error('Selected room is outside the environment');
    const settings = await db.collection('settings').findOne({scopeId:roomId,namespace:'room-settings'});
    if (!settings) throw Error('Current room settings missing');
    const tickets = await db.collection('tickets').find({currentRoomId:roomId},{projection:{subject:1,description:1,fieldValues:1}}).sort({_id:1}).toArray();
    const result = {room:room.name,environment:environment.name,roomId:String(roomId),version:settings.version,
      fields:settings.value.fields,sections:settings.value.sections,
      storedSettingsHash:hash(settings.value),tickets:{count:tickets.length,contentHash:hash(tickets)}};
    fs.writeFileSync(path.join(output,process.argv[2] || 'current-room.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify({room:result.room,environment:result.environment,version:result.version,fields:result.fields.map(({id,name,type})=>({id,name,type})),tickets:result.tickets}));
  } finally { await client.close(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
