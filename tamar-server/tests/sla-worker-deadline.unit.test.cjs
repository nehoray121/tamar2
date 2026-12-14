'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const SlaWorker=require('../src/modules/sla/SlaWorker.js');
const {INTERVAL_MS}=require('../src/modules/sla/slaCore.js');

test('environment timer honors the persisted next deadline after delayed model preparation/claim',async t=>{
    const epoch=Date.parse('2026-10-27T12:00:00Z'), scheduled=[];
    const worker=new SlaWorker({environmentId:'507f1f77bcf86cd799439011',clock:()=>new Date(epoch)});
    // A real claim may start after the outer cycle (model loading, gate, I/O).
    // Its durable nextRunAt, not the outer timer's earlier start, is authoritative.
    worker.runOnce=async()=>({processed:1,backlog:false,nextRunAt:new Date(epoch+INTERVAL_MS+17)});
    t.mock.method(global,'setTimeout',(fn,delay)=>{const handle={unref(){}};scheduled.push({fn,delay,handle});return handle;});
    t.mock.method(global,'clearTimeout',()=>{});
    t.after(()=>worker.stop()); worker.start(); await new Promise(resolve=>setImmediate(resolve));
    assert.equal(scheduled.length,1); assert.equal(scheduled[0].delay,INTERVAL_MS+17);
});

test('timer subtracts elapsed processing from the durable deadline and stop prevents rearming',async t=>{
    const epoch=Date.parse('2026-10-27T12:00:00Z'), scheduled=[]; let now=epoch;
    const worker=new SlaWorker({environmentId:'507f1f77bcf86cd799439011',clock:()=>new Date(now)});
    worker.runOnce=async()=>{now+=1000;return {processed:1,nextRunAt:new Date(epoch+INTERVAL_MS+17)};};
    t.mock.method(global,'setTimeout',(fn,delay)=>{scheduled.push({fn,delay});return {unref(){}};});
    t.mock.method(global,'clearTimeout',()=>{});
    t.after(()=>worker.stop());worker.start();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(scheduled[0].delay,INTERVAL_MS-1000+17);await worker.stop();await scheduled[0].fn();assert.equal(scheduled.length,1);
});

test('a failed model lookup is retried by the next worker cycle instead of caching the failure', async t => {
    const factory = require('../src/infrastructure/database/modelFactory.js');
    const model = {};
    let attempts = 0;
    t.mock.method(factory, 'modelForEnvironment', async () => {
        if (++attempts === 1) throw new Error('simulated transient model initialization failure');
        return model;
    });
    const worker = new SlaWorker({ environmentId: '507f1f77bcf86cd799439011' });
    t.mock.method(worker, 'claim', async () => null);
    const failed = await worker.runOnce();
    assert.equal(failed.failed, true);
    assert.equal(worker.busy, false);
    assert.equal((await worker.runOnce()).skipped, 'lease_or_schedule');
    assert.equal(attempts, 6);
});
