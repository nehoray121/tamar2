// Launches a fresh, owned replica set and the real local-login application.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const runId = new Date().toISOString().replace(/[-:.]/g, '');
const output = path.join(root, 'artifacts/room-creation-field-contract', runId);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.mkdirSync(output, { recursive: false });
const pointer = path.join(output, 'run.json');
fs.writeFileSync(pointer, JSON.stringify({ runId, output }, null, 2), { flag:'wx' });
const env = { ...process.env, TAMAR_E2E_RUN_POINTER: pointer };
const launch = (file,args=[],logName,envOverrides={},cwd=root) => {
  const child=spawn(process.execPath,[path.resolve(root,file),...args],{cwd,env:{...env,...envOverrides},stdio:['ignore','pipe','pipe'],windowsHide:true});
  const log=fs.createWriteStream(path.join(output,logName||(file.endsWith('runtime.cjs')?'runtime.log':'browser.log')));
  child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);
  child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
  child.once('exit',()=>log.end());
  return child;
};
const runtime = launch(path.join(__dirname,'runtime.cjs'));
const runtimeExit = new Promise(resolve=>runtime.once('exit',(code)=>resolve(code)));
async function main() {
  try {
    const manifest=path.join(output,'private/runtime.json');
    const deadline=Date.now()+120000;
    while(!fs.existsSync(manifest)) {
      if(runtime.exitCode!==null || Date.now()>deadline) throw Error('Isolated runtime failed to become ready');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    const serverOnly=process.env.ROOM_FIELDS_SUITE==='server';
    process.exitCode=0;
    if(!serverOnly) {
      const tests=launch('node_modules/@playwright/test/cli.js',['test','--config=e2e/room-creation-field-contract/audit.config.cjs']);
      process.exitCode=await new Promise(resolve=>tests.once('exit',code=>resolve(code??1)));
    }
    if(serverOnly || process.env.ROOM_FIELDS_FULL_SERVER==='1') {
      const state=JSON.parse(fs.readFileSync(manifest));
      const suite=launch('tamar-server/scripts/run-tests.js',[],'server-suite.log',{TEST_MONGODB_URI:state.uri},path.join(root,'tamar-server'));
      const code=await new Promise(resolve=>suite.once('exit',value=>resolve(value??1)));
      if(code) process.exitCode=code;
    }
  } finally {
    const manifest=path.join(output,'private/runtime.json');
    if(fs.existsSync(manifest)) {
      const state=JSON.parse(fs.readFileSync(manifest));
      if(state.runId!==runId) throw Error('Runtime ownership mismatch');
      fs.writeFileSync(path.join(state.temporary,'stop'),runId);
    }
    await runtimeExit;
    console.log(`Room-field evidence: ${output}`);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
