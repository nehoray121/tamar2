'use strict';
// Fixture construction only, gated by the live owned application's replica identity.
const fs=require('fs'),path=require('path'),mongoose=require('../../tamar-server/node_modules/mongoose');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
let completed=0;
const progress=phase=>console.log(JSON.stringify({event:'extra-fixture-progress',runId:run.runId,phase,completed:++completed}));
const owner=JSON.parse(fs.readFileSync(path.join(run.output,'OWNERSHIP-BEFORE-SEED.json')));
const factory=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const System=require('../../tamar-server/src/modules/organization/models/System.js'),Sub=require('../../tamar-server/src/modules/organization/models/SubEnvironment.js'),Room=require('../../tamar-server/src/modules/organization/models/Room.js'),User=require('../../tamar-server/src/modules/users/models/User.js'),Membership=require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
(async()=>{
 const uri=new URL(process.env.MONGODB_URI);if(uri.hostname!=='127.0.0.1'||Number(uri.port)!==38323||uri.searchParams.get('replicaSet')!==owner.replicaSet||owner.applicationDatabasesBeforeSeed!==0)throw Error('Owned fixture target mismatch');
 await mongoose.connect(process.env.MONGODB_URI,{dbName:'tamar_management',autoIndex:false});
 progress('connected');
 const hello=await mongoose.connection.db.admin().command({hello:1});if(hello.setName!==owner.replicaSet)throw Error('Live ownership mismatch');
 progress('ownership-verified');
 await factory.withDatabaseContext({systemTask:'BOOTSTRAP'},async()=>{
 const one=await System.findOne({key:'tamar-local-s1'});progress('existing-system-read');
 const two=await System.create({name:'מערכת ביקורת שנייה',key:'audit-system-two',isActive:true});progress('system-created');
 const graphs=[];
 for(const [system,name,key]of [[one,'סביבת ביקורת שנייה','audit-env-two'],[two,'סביבת ביקורת זרה','audit-env-foreign']]){
  const environment=await factory.provisionEnvironment({systemId:system._id,name,key,isActive:true});
  progress('environment-provisioned');
  const sub=await Sub.create({systemId:system._id,environmentId:environment._id,name:'תת סביבת ביקורת',key:'audit-sub',isActive:true});
  progress('subenvironment-created');
  const rooms=[];for(let i=1;i<=2;i++){rooms.push(await Room.create({systemId:system._id,environmentId:environment._id,subEnvironmentId:sub._id,name:'חדר ביקורת '+i,key:'audit-room-'+i,isActive:true}));progress('room-created');}
  graphs.push({systemId:String(system._id),environmentId:String(environment._id),databaseName:environment.databaseName,subEnvironmentId:String(sub._id),rooms:rooms.map(r=>({id:String(r._id),name:r.name}))});
 }
 const identities=[['009130001','מנהל מערכת ביקורת זרה','SUPER_ADMIN',graphs[1],'SYSTEM'],['009130002','משתמש סביבה שנייה','ROOM_USER',graphs[0],'ROOM'],['009130003','משתמש סביבה זרה','ROOM_USER',graphs[1],'ROOM']];
 const users=[];for(const [personalNumber,displayName,role,g,scopeType]of identities){
  const user=await User.create({personalNumber,displayName,isActive:true,email:'fixture-'+personalNumber+'@example.invalid'});
  progress('user-created');
  const scope={systemId:g.systemId,...(scopeType==='ROOM'?{environmentId:g.environmentId,subEnvironmentId:g.subEnvironmentId,roomId:g.rooms[0].id}:{}),scopeType,scopeId:scopeType==='ROOM'?g.rooms[0].id:g.systemId};
  await Membership.create({userId:user._id,role,...scope,isActive:true,assignedBy:user._id});progress('membership-created');users.push({id:String(user._id),personalNumber,displayName,role,scope});
 }
 fs.writeFileSync(path.join(run.output,'FIXTURES-EXTRA.json'),JSON.stringify({graphs,users,fixtureOnly:true,regularInstallationTouched:false},null,2));
 progress('fixture-record-written');
 console.log(JSON.stringify({event:'extra-fixtures-ready',systems:2,environments:3,additionalRooms:4,additionalUsers:3}));
 });
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>mongoose.disconnect());
