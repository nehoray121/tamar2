const fs=require('node:fs');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
execFileSync(process.execPath,[path.join(__dirname,'prepare.cjs')],{cwd:root,stdio:'inherit',windowsHide:true});
const run=JSON.parse(fs.readFileSync(path.join(__dirname,'active-run.json')));
const env={...process.env,TAMAR_E2E_RUN_POINTER:run.pointer,ROOM_LAYOUT_PHASE:'after'};
function start(file,args,logName) {
  const child=spawn(process.execPath,[path.resolve(root,file),...args],{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  const log=fs.createWriteStream(path.join(run.output,logName));
  child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);
  child.once('exit',()=>log.end());return child;
}
const runtime=start('e2e/room-creation-field-contract/runtime.cjs',[],'runtime.log');
const runtimeExit=new Promise(resolve=>runtime.once('exit',resolve));
async function main() {
  const manifest=path.join(run.output,'private/runtime.json');
  try {
    const deadline=Date.now()+120000;
    while(!fs.existsSync(manifest)) {
      if(runtime.exitCode!==null||Date.now()>deadline)throw Error('Owned runtime did not start');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    const browser=start('node_modules/@playwright/test/cli.js',['test','--config=e2e/room-fields-layout/audit.config.cjs'],'browser.log');
    process.exitCode=await new Promise(resolve=>browser.once('exit',code=>resolve(code??1)));
  } finally {
    if(fs.existsSync(manifest)) {
      const state=JSON.parse(fs.readFileSync(manifest));
      if(state.runId!==run.runId)throw Error('Runtime ownership mismatch');
      fs.writeFileSync(path.join(state.temporary,'stop'),run.runId);
    }
    await runtimeExit;
    console.log(`Room layout evidence: ${run.output}`);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
