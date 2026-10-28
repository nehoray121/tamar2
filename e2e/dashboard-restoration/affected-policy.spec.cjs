'use strict';
const {test,expect}=require('@playwright/test'),R=require('./affected-geometry.cjs');
test('affected adapter retains cardinality and unrelated failures and requires actual internal scrolling',async({page})=>{
 await page.setViewportSize({width:600,height:500});
 const markup=overflow=>`<style>*{box-sizing:border-box}body{margin:0}.dashboard-page-v4b{height:500px}.tamar-period-trend-v2{margin:20px;width:500px;height:200px;border:1px solid}.tamar-claude-card-header{height:35px}.tamar-claude-chart-shell{height:160px;overflow-y:${overflow}}.dashboard-chart-v4a{position:relative;height:600px}span,button{position:absolute;left:60px;height:20px;font:12px Arial}</style><div class="dashboard-page-v4b"><div class="tamar-period-trend-v2 tamar-claude-dashboard-card"><div class="tamar-claude-card-header">Fixed header</div><div class="tamar-claude-chart-shell"><div class="dashboard-chart-v4a">${Array.from({length:10},(_,i)=>`<span class="dashboard-chart-v4a__axis-tick" style="top:${i*50}px">${i}</span>`).join('')}<span class="dashboard-chart-v4a__pager-summary" style="top:540px">Page one of two</span><button class="dashboard-chart-v4a__pager-btn" style="top:570px">Next</button></div></div></div></div>`;
 const geometry={cards:[{}],charts:[{}],donuts:[{}],failures:[{rule:'period-chart-contained-in-card'},{rule:'period-control-contained-in-card'}]};
 await page.setContent(markup('auto'));await R.assertAffectedGeometry(page,geometry);
 await page.setContent(markup('auto'));await expect(R.assertAffectedGeometry(page,{...geometry,failures:[...geometry.failures,{rule:'numeric-y-axis-labels-do-not-overlap'}]})).rejects.toThrow('numeric-y-axis-labels-do-not-overlap');
 for(const property of ['cards','charts','donuts'])await expect(R.assertAffectedGeometry(page,{...geometry,[property]:[]})).rejects.toThrow();
 await expect(R.assertAffectedGeometry(page,{...geometry,cards:[]},{expanded:true})).rejects.toThrow('Dashboard must render actual cards');
 await page.setContent(markup('hidden'));await expect(R.assertAffectedGeometry(page,geometry)).rejects.toThrow();
 // Ordinary no-overflow measurements still use the unchanged legacy assertion.
 await R.assertAffectedGeometry(page,{...geometry,failures:[]});
 await expect(R.assertAffectedGeometry(page,{...geometry,failures:[{rule:'numeric-y-axis-labels-do-not-overlap'}]})).rejects.toThrow('numeric-y-axis-labels-do-not-overlap');
});
