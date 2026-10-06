import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMetric } from '../services/metricPresentation.js';
test('count preserves zero and never acquires hours from label',()=>{assert.equal(formatMetric({value:0,unit:'count',label:'SLA תגובה'}),'0');assert.equal(formatMetric({value:7,unit:'count'}),'7');});
test('explicit units format duration and percentage',()=>{assert.equal(formatMetric({value:1.5,unit:'hours'}),'1.5 ש׳');assert.equal(formatMetric({value:20,unit:'minutes'}),'20 דק׳');assert.equal(formatMetric({value:0,unit:'percent'}),'0%');});
test('missing, unknown and invalid metrics do not invent data',()=>{for(const item of [{value:1},{value:null,unit:'count'},{value:NaN,unit:'hours'},{value:1,unit:'unknown'}])assert.equal(formatMetric(item),'אין נתונים');});
