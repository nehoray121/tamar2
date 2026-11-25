import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCalendarDate, formatMetric, israelToday, presentAdminDate } from '../services/metricPresentation.js';

test('calendar labels retain their original day and reject impossible dates', () => {
    assert.equal(formatCalendarDate('2026-11-24'), '24/11/2026');
    assert.equal(formatCalendarDate('2027-01-01'), '01/01/2027');
    assert.equal(formatCalendarDate('2028-02-29'), '29/02/2028');
    assert.deepEqual(presentAdminDate('2027-01-01'), { dateKey: '2027-01-01', date: '01/01/2027', time: '' });
    for (const value of [null, undefined, '', 'invalid', '2026-02-29', '2026-04-31', '2026-01-01T10:00:00']) {
        assert.equal(presentAdminDate(value), null);
    }
});

test('timestamp labels and filter keys use Israel midnight and DST', () => {
    assert.deepEqual(presentAdminDate('2026-11-24T06:30:00Z'), { dateKey: '2026-11-24', date: '24/11/2026', time: '08:30' });
    assert.equal(presentAdminDate('2026-03-26T23:59:59Z').time, '01:59');
    assert.equal(presentAdminDate('2026-03-27T00:00:00Z').time, '03:00');
    assert.equal(presentAdminDate('2026-10-24T22:59:59Z').time, '01:59');
    assert.equal(presentAdminDate('2026-10-24T23:00:00Z').time, '01:00');
    assert.equal(presentAdminDate('2026-11-30T21:59:59Z').dateKey, '2026-11-30');
    assert.equal(presentAdminDate('2026-11-30T22:00:00Z').time, '00:00');
    assert.equal(israelToday(new Date('2026-11-30T22:00:00Z')), '2026-12-01');
});
test('count preserves zero and never acquires hours from label',()=>{assert.equal(formatMetric({value:0,unit:'count',label:'SLA תגובה'}),'0');assert.equal(formatMetric({value:7,unit:'count'}),'7');});
test('explicit units format duration and percentage',()=>{assert.equal(formatMetric({value:1.5,unit:'hours'}),'1.5 ש׳');assert.equal(formatMetric({value:20,unit:'minutes'}),'20 דק׳');assert.equal(formatMetric({value:0,unit:'percent'}),'0%');});
test('missing, unknown and invalid metrics do not invent data',()=>{for(const item of [{value:1},{value:null,unit:'count'},{value:NaN,unit:'hours'},{value:1,unit:'unknown'}])assert.equal(formatMetric(item),'אין נתונים');});
