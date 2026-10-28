import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryColor, categoryIdentity, formatPercentage, distributionSegments, contrastText } from './dashboardDistribution.js';
import { dashboardQueryKey } from '../export/dashboardExportSnapshot.js';

test('semantic identity and saved colors survive reorder, filtering and renamed labels', () => {
    const groups = [{key:'LOW',label:'נמוכה',color:'#10B981',value:11},{key:'MEDIUM',label:'בינונית',color:'#3B82F6',value:10},{key:'HIGH',label:'גבוהה',color:'#F97316',value:10}];
    for(const group of [...groups].reverse()) {
        const renamed = {...group,label:'שם חדש'};
        assert.equal(categoryIdentity(group),categoryIdentity(renamed));
        assert.equal(categoryColor(categoryIdentity(renamed),group.color),group.color);
    }
    const id = categoryIdentity({fieldId:'field-1',key:'option-9',label:'old'});
    assert.equal(id,categoryIdentity({fieldId:'field-1',key:'option-9',label:'new'}));
    assert.equal(categoryColor(id),categoryColor(id));
    assert.equal(categoryColor(id,'#123456'),'#123456');
});
test('percentages use raw total, one decimal, tiny positive, single and zero', () => {
    assert.deepEqual([11,10,10].map(value=>formatPercentage(value,31)),['35.5%','32.3%','32.3%']);
    assert.equal(formatPercentage(1,100000),'<0.1%');
    assert.equal(formatPercentage(3,3),'100%'); assert.equal(formatPercentage(0,0),'0%');
    assert.equal(formatPercentage(1,4),'25%');
    assert.equal(distributionSegments([]).segments.length,0);
    assert.equal(distributionSegments([{key:'LOW',value:3}]).segments[0].percentage,'100%');
});
test('tiny labels stay in bounded separate slots; every category stays in denominator', () => {
    const data = Array.from({length:10},(_,index)=>({key:String(index),value:index ? 1 : 10000}));
    const layout=distributionSegments(data);
    assert.equal(layout.total,10009); assert.equal(layout.segments.length,10);
    for(const side of [-1,1]) {
        const labels=layout.segments.filter(item=>item.external && (Math.cos(item.radians)<0?-1:1)===side).sort((a,b)=>a.y-b.y);
        for(let i=0;i<labels.length;i++) {
            assert.ok(labels[i].y>=14 && labels[i].y<=182);
            if(i) assert.ok(labels[i].y-labels[i-1].y>=14-1e-9);
        }
    }
    assert.equal(distributionSegments(Array.from({length:30},(_,i)=>({key:String(i),value:1}))).dense,true);
});
test('contrast picks maximum contrast and source is part of export freshness', () => {
    assert.equal(contrastText('#FFFFFF'),'#000000'); assert.equal(contrastText('#000000'),'#FFFFFF');
    const query={roomId:'one',userId:'user',filters:{source:'ITZI'}};
    assert.notEqual(dashboardQueryKey(query),dashboardQueryKey({...query,filters:{source:'TAMAR'}}));
});
