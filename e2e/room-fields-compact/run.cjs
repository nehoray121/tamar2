// Runs the final acceptance suite against an owned, synthetic runtime.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
execFileSync(process.execPath, [path.join(__dirname, 'prepare.cjs')], { cwd:root, stdio:'inherit', windowsHide:true });
const run = JSON.parse(fs.readFileSync(path.join(__dirname,'active-run.json')));
const env = { ...process.env, TAMAR_E2E_RUN_POINTER:run.pointer, ROOM_COMPACT_PHASE:'after' };
const runtime = spawn(process.execPath,['e2e/room-creation-field-contract/runtime.cjs'],{cwd:root,env,stdio:'inherit',windowsHide:true});
const stopped = new Promise(resolve=>runtime.once('exit',resolve));
(async()=>{
  const manifest=path.join(run.output,'private/runtime.json');
  try {
    const deadline=Date.now()+120000;
    while(!fs.existsSync(manifest)) {
      if(runtime.exitCode!==null||Date.now()>deadline) throw Error('Owned runtime failed to start');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    const browser=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test','--config=e2e/room-fields-compact/audit.config.cjs'],{cwd:root,env,stdio:'inherit',windowsHide:true});
    process.exitCode=await new Promise(resolve=>browser.once('exit',code=>resolve(code??1)));
  } finally {
    if(fs.existsSync(manifest)) {
      const state=JSON.parse(fs.readFileSync(manifest));
      if(state.runId!==run.runId) throw Error('Runtime ownership mismatch');
      fs.writeFileSync(path.join(state.temporary,'stop'),run.runId);
    }
    await stopped;
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
