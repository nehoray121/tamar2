'use strict';
const { readReplicaStatus } = require('../src/infrastructure/database/readReplicaStatus.js');
const {MongoClient}=require('mongoose').mongo;
const {migrateEnvironmentDatabase}=require('../src/infrastructure/database/migrations/environmentDatabase.js');
async function main(){
 const args=Object.fromEntries(process.argv.slice(2).map(a=>{const i=a.indexOf('=');return i<0?[a.replace(/^--/,''),true]:[a.slice(2,i),a.slice(i+1)];}));
 const uri=process.env.TAMAR_ENV_MIGRATION_URI;
 if(!uri||!args['replica-set']||!args.source||!args.environment||!args.backup||!args['maintenance-acknowledged'])throw Error('Explicit URI environment variable, replica-set, source, environment, backup and maintenance acknowledgement required');
 const url=new URL(uri);
 if(url.hostname!=='127.0.0.1'||url.searchParams.get('replicaSet')!==args['replica-set'])throw Error('Explicit local replica target required');
 const client=await MongoClient.connect(uri);
 try{
  const hello=await readReplicaStatus(client.db('admin'));
  if(hello.setName!==args['replica-set']||!hello.isWritablePrimary)throw Error('Replica identity mismatch');
  const result=await migrateEnvironmentDatabase({client,environmentId:args.environment,expectedSource:args.source,backupDirectory:args.backup,maintenanceAcknowledged:args['maintenance-acknowledged']===true});
  console.log(JSON.stringify({source:result.source,destination:result.destination,backup:result.backupDirectory,reconciled:result.reconciled,sourceRetained:true}));
 }finally{await client.close();}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
