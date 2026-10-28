// Separate process using the production SLA worker and the owned QA database.
const fs=require('node:fs'),path=require('node:path');
const out=process.env.TAMAR_REPAIR_OUTPUT;
const ownership=path.join(out,'ownership.json'),owner=JSON.parse(fs.readFileSync(ownership));
Object.assign(process.env,{NODE_ENV:'test',TEST_MONGODB_URI:owner.uri,TAMAR_TEST_OWNERSHIP:ownership});
const mongoose=require('../../tamar-server/node_modules/mongoose');
const logger={info(event,details){fs.appendFileSync(path.join(out,'worker-process.log'),JSON.stringify({pid:process.pid,at:new Date().toISOString(),event,...details})+'\n');},warn(){},error(event,details){logger.info(event,{error:details?.error?.message});}};
let worker;
(async()=>{await require('../../tamar-server/tests/helpers/testDatabase.js').connectTestDatabase();const Worker=require('../../tamar-server/src/modules/sla/SlaWorker.js');worker=new Worker({logger});worker.start();process.send?.({ready:true,pid:process.pid});})();
process.on('message',async message=>{if(message==='stop'){await worker?.stop();await mongoose.disconnect();process.exit(0);}});
