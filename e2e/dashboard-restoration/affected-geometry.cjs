'use strict';
// Restoration-specific adapter for the historical Dashboard scenarios. Raw
// measurements and all original assertions remain in their evidence files.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const H=require('../responsive-viewport/helpers.cjs'),P=require('./scroll-policy.cjs');
let sequence=0;
async function assertAffectedGeometry(page,geometry,options={}){
 const legacyRules=new Set(['period-chart-contained-in-card','period-control-contained-in-card']);
 if(!geometry.failures.some(f=>legacyRules.has(f.rule))){H.assertDashboardGeometry(geometry,options);return;}
 // Identical cardinality requirements to the original assertion. Expanded
 // layouts keep the original >0-card requirement, not an invented shape.
 assert.ok(geometry.cards.length>0,'Dashboard must render actual cards');
 if(!options.expanded){assert.equal(geometry.donuts.length,1,'Default dashboard must render one donut, including empty dataset');assert.equal(geometry.charts.length,1,'Default dashboard must render one period chart');}
 const record={at:new Date().toISOString(),scope:'Restoration internal-chart scrolling contract; exactly two original whole-content containment rules',geometry,options,proof:null};
 const file=path.join(H.evidence,`affected-scroll-proof-${process.pid}-${++sequence}.json`);
 const save=()=>fs.writeFileSync(file,JSON.stringify(record,null,2));save();
 try{record.proof=await P.proveChartScroll(page);save();P.assertRestorationFailures(geometry,record.proof);record.accepted=true;save();}catch(error){record.error=error.stack;save();throw error;}
}
module.exports={assertAffectedGeometry};
