// Mutations restricted to the owned isolated QA API for browser regression checks.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=process.env.TAMAR_REPAIR_OUTPUT,run=JSON.parse(fs.readFileSync(path.join(out,'runtime.json')));
if(run.api!=='http://127.0.0.1:39422')throw Error('QA API required');
async function http(url,method='GET',body){const res=await fetch(run.api+'/api'+url,{method,headers:{Authorization:'Bearer '+run.actors.room.token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const j=await res.json();assert.ok(res.ok,JSON.stringify(j));return j.data;}
(async()=>{const url='/sla/rooms/'+run.rooms[0].id,command=process.argv[2];
 if(['disable','restore'].includes(command)){
  const meta=await http(url),field=meta.fields.find(f=>f.name==='שדה חדש 11');
  const policy=command==='disable'?{mode:'disabled'}:{mode:'select',fieldId:field.id,options:field.options.map(value=>({value,duration:{value:3,unit:'hours'}}))};
  const preview=await http(url+'/preview','POST',{policy});const result=await http(url,'PUT',{policy,expectedVersion:preview.expectedVersion,settingsVersion:preview.settingsVersion,previewToken:preview.previewToken});
  fs.writeFileSync(path.join(out,'ui-'+command+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({command,version:result.policy.version,affected:result.affectedOpen}));
 }
 const list=await http('/tickets?view=OPEN&roomId='+run.rooms[0].id+'&search=REPAIR-SYSTEM-00000004&limit=100');assert.equal(list.items.length,1);
 const t=await http('/tickets/'+list.items[0].id),result={id:t.id,ticketNumber:t.ticketNumber,createdAt:t.createdAt,sla:t.sla};
 if(command==='read'||command==='restore')assert.equal(new Date(t.sla.dueAt)-new Date(t.createdAt),10800000);
 if(command==='disable')assert.equal(t.sla,null);
 fs.writeFileSync(path.join(out,'demo-'+command+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
})().catch(e=>{console.error(e);process.exitCode=1;});
