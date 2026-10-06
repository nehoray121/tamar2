// Owned disposable replica set only. Retain data and original logs after shutdown.
const fs=require('fs'),path=require('path'),os=require('os'),{spawn}=require('child_process'),net=require('net');
const {MongoClient}=require('../../tamar-server/node_modules/mongodb');
const run=JSON.parse(fs.readFileSync(path.join(os.tmpdir(),'tamar-multi-db-current.json')));
const instance=process.env.TAMAR_MULTI_DB_INSTANCE||'migration';
if(!/^[a-z]{1,20}$/.test(instance))throw Error('Invalid owned instance label');
const port=Number(process.env.TAMAR_MULTI_DB_PORT||38523),temporary=fs.mkdtempSync(path.join(os.tmpdir(),'tamar-multi-db-'));
if(port<38523||port>38530)throw Error('Owned test port outside reserved range');
const replicaSet='migration_'+run.runId.replace(/[^a-zA-Z0-9]/g,'')+(instance==='migration'?'':'_'+instance);
const suffix=instance==='migration'?'':'-'+instance;
const dbPath=path.join(temporary,'mongo');fs.mkdirSync(dbPath);
let child,client,closing=false;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
 await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(port,'127.0.0.1',()=>s.close(resolve));});
 const log=fs.createWriteStream(path.join(run.output,'logs/mongo-owned'+suffix+'.log'),{flags:'wx'});
 child=spawn('C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe',['--dbpath',dbPath,'--port',String(port),'--bind_ip','127.0.0.1','--replSet',replicaSet,'--setParameter','diagnosticDataCollectionEnabled=false'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
 const startedAt=new Date().toISOString(),uri='mongodb://127.0.0.1:'+port+'/?replicaSet='+replicaSet+'&directConnection=true';
 for(let i=0;i<100;i++){try{client=new MongoClient('mongodb://127.0.0.1:'+port+'/?directConnection=true',{serverSelectionTimeoutMS:500});await client.connect();break;}catch{await client?.close();client=null;await sleep(200);}}
 if(!client)throw Error('Owned mongod did not become ready');
 await client.db('admin').command({replSetInitiate:{_id:replicaSet,members:[{_id:0,host:'127.0.0.1:'+port}]}});
 for(let i=0;i<100;i++){if((await client.db('admin').command({hello:1})).isWritablePrimary)break;await sleep(200);}
 const databases=(await client.db('admin').admin().listDatabases()).databases;
 if(databases.some(d=>!['admin','config','local'].includes(d.name)))throw Error('New owned replica has unexpected database');
 const value={runId:run.runId,ownerPid:process.pid,mongoPid:child.pid,startedAt,temporary,dbPath,port,replicaSet,uri,emptyApplicationDatabases:true,normalDatabaseTouched:false};
 fs.writeFileSync(path.join(temporary,'owner.json'),JSON.stringify(value,null,2));
 fs.writeFileSync(path.join(run.output,'private/runtime'+suffix+'.json'),JSON.stringify(value,null,2));
 fs.writeFileSync(path.join(run.output,'evidence/ISOLATED-RUNTIME'+suffix+'.json'),JSON.stringify(value,null,2));
 console.log(JSON.stringify({status:'READY',...value}));
 while(!closing&&!fs.existsSync(path.join(temporary,'stop')))await sleep(300);
 // Real MongoDB shutdown command is issued only to this verified live owned replica.
 try{await client.db('admin').command({shutdown:1,force:false,timeoutSecs:5},{timeoutMS:8000});}catch(error){if(!/closed|shutdown|network|socket/i.test(error.message))console.error(error.message);}
 await client.close();
 for(let i=0;i<50&&child.exitCode===null;i++)await sleep(100);
 if(child.exitCode===null){child.kill('SIGTERM');await sleep(500);}
 log.end();fs.writeFileSync(path.join(run.output,'evidence/ISOLATED-SHUTDOWN'+suffix+'.json'),JSON.stringify({at:new Date().toISOString(),mongoPid:child.pid,exitCode:child.exitCode,signal:child.signalCode,dataRetained:true},null,2));
}
process.once('SIGINT',()=>{closing=true;});process.once('SIGTERM',()=>{closing=true;});
main().catch(async error=>{console.error(error);await client?.close();if(child&&child.exitCode===null)child.kill('SIGTERM');process.exitCode=1;});
