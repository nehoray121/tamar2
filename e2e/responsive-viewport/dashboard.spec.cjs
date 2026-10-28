'use strict';
const R=require('../dashboard-restoration/affected-geometry.cjs');
const {test,expect}=require('@playwright/test'),H=require('./helpers.cjs');
const baseline=process.env.TAMAR_RESPONSIVE_PHASE==='baseline';
const sizes=baseline?[[1208,588],[1208,500]]:[[390,740],[420,740],[768,600],[1024,768],[1208,588],[1280,720],[1366,768],[1600,900],[1920,1080],[1208,500]];
for(const [width,height]of sizes)for(const theme of ['light','dark'])for(const populated of [false,true]){
 const id=`dashboard-${width}x${height}-${theme}-${populated?'populated':'empty'}`;
 test(id,async({page})=>{
  const events=await H.open(page,{width,height,theme,populated}),g=await H.capture(page,id,{events,phase:baseline?'baseline':'corrected'});
  await R.assertAffectedGeometry(page,g);H.assertTransport(events);
  if(baseline)return;
  const actions=[];
  if(populated){for(const selector of ['.tamar-claude-workload-row','.tamar-claude-attention-row']){await H.reachable(page.locator(selector).last());await H.capture(page,id+'-compact-last-'+selector.split('-').at(-2));actions.push('compact-last-row-reachable '+selector);}}
  if(width<=900){const open=page.getByRole('button',{name:'פתיחת תפריט ניווט',exact:true});await H.reachable(open);await open.click();const dialog=page.getByRole('dialog',{name:'תפריט ניווט',exact:true});await expect(dialog).toBeVisible();expect(await dialog.getAttribute('dir')).toBe('rtl');await H.capture(page,id+'-drawer');const close=dialog.getByRole('button',{name:'סגירת תפריט',exact:true});await H.reachable(close);await close.click();await expect(dialog).not.toBeVisible();actions.push('mobile-drawer-open-close');}
  for(const selector of ['.tamar-period-trend-v2','.tamar-claude-dashboard-card:has(.tamar-claude-donut)','[data-dashboard-panel="workload"]','[data-dashboard-panel="attention"]']){
   const card=page.locator(selector),expand=card.getByRole('button',{name:'הרחב',exact:true});await H.reachable(expand);await expand.click();await H.stable(page);const expanded=await H.capture(page,id+'-expanded-'+actions.length);await R.assertAffectedGeometry(page,expanded,{expanded:true});if(populated&&selector.includes('data-dashboard-panel')){const last=page.locator(selector.includes('workload')?'.tamar-claude-workload-row':'.tamar-claude-attention-row').last();await H.reachable(last);await H.capture(page,id+'-expanded-last-'+actions.length);}const collapse=page.getByRole('button',{name:'מזער',exact:true});await H.reachable(collapse);await collapse.click();await H.stable(page);actions.push('expand-collapse '+selector);
  }
  const chart=page.locator('.dashboard-chart-v4a'),next=chart.getByRole('button',{name:'הבא',exact:true});if(await next.count()&&await next.isEnabled()){const labels=await chart.locator('.dashboard-chart-v4a__label').allTextContents();await H.reachable(next);await next.click();await expect.poll(()=>chart.locator('.dashboard-chart-v4a__label').allTextContents()).not.toEqual(labels);const prev=chart.getByRole('button',{name:'הקודם',exact:true});await H.reachable(prev);await prev.click();actions.push('period-pagination');}
  if(populated){for(const selector of ['button.dashboard-chart-v4a__bar-slot','.tamar-claude-urgency-legend__row']){const button=page.locator(selector).first();await H.reachable(button);await button.click();const close=page.getByRole('button',{name:'סגור',exact:true}).last();await H.reachable(close);await H.capture(page,id+'-drilldown-'+actions.length);await expect(page.locator('body')).not.toContainText('NaN');await close.click();actions.push('drilldown '+selector);}}
  const after=await H.capture(page,id+'-after',{events,actions});await R.assertAffectedGeometry(page,after);H.assertTransport(events);
 });
}
