'use strict';
// Browser assertions inspect real DOM/CSS/SVG boundaries; no screenshot clipping,
// styles, zoom, viewport dimensions, timeout or application data is changed here.
async function measureDashboard(page){
 return page.evaluate(()=>{
  // An absolute/fixed descendant escapes intermediate overflow ancestors when
  // its containing block lies outside them. A transform/contain can create one.
  const clipApplies=(element,ancestor)=>{
   const establishes=s=>s.transform!=='none'||s.perspective!=='none'||s.filter!=='none'||(s.backdropFilter&&s.backdropFilter!=='none')||/(layout|paint|strict|content)/.test(s.contain)||/(transform|perspective|filter)/.test(s.willChange);
   for(let node=element;node&&node!==ancestor;node=node.parentElement){const position=getComputedStyle(node).position;if(position!=='absolute'&&position!=='fixed')continue;let block=node.parentElement;while(block){const style=getComputedStyle(block);if(establishes(style)||(position==='absolute'&&style.position!=='static'))break;block=block.parentElement;}block||=document.documentElement;if(block!==ancestor&&!ancestor.contains(block))return false;}
   return true;
  };

  const rect=r=>({x:r.x,y:r.y,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height});
  const visible=e=>!!e&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;
  const name=e=>e?.getAttribute('data-dashboard-panel')||e?.className?.baseVal||String(e?.className||e?.tagName||'');
  const details=e=>{const s=getComputedStyle(e);return {tag:e.tagName,className:name(e),rect:rect(e.getBoundingClientRect()),clientWidth:e.clientWidth,clientHeight:e.clientHeight,scrollWidth:e.scrollWidth,scrollHeight:e.scrollHeight,css:{display:s.display,position:s.position,overflowX:s.overflowX,overflowY:s.overflowY,height:s.height,minHeight:s.minHeight,maxHeight:s.maxHeight,width:s.width,minWidth:s.minWidth,maxWidth:s.maxWidth,flex:s.flex,flexShrink:s.flexShrink,gridTemplateRows:s.gridTemplateRows,gridTemplateColumns:s.gridTemplateColumns,lineHeight:s.lineHeight,fontSize:s.fontSize}};};
  const textRect=e=>{const range=document.createRange();range.selectNodeContents(e);return rect(range.getBoundingClientRect());};
  const contains=(outer,inner,t=1)=>inner.left>=outer.left-t&&inner.right<=outer.right+t&&inner.top>=outer.top-t&&inner.bottom<=outer.bottom+t;
  const failures=[];const fail=(rule,subject,actual)=>failures.push({rule,subject,actual});
  const clipChain=(element,ink,subject)=>{let recoverX=false,recoverY=false;const chain=[];for(let ancestor=element;ancestor&&ancestor!==document.documentElement;ancestor=ancestor.parentElement){const s=getComputedStyle(ancestor),r=ancestor.getBoundingClientRect(),clip={left:r.left+ancestor.clientLeft,top:r.top+ancestor.clientTop,right:r.left+ancestor.clientLeft+ancestor.clientWidth,bottom:r.top+ancestor.clientTop+ancestor.clientHeight};const x=['hidden','clip'].includes(s.overflowX),y=['hidden','clip'].includes(s.overflowY),scrollX=['auto','scroll'].includes(s.overflowX)&&ancestor.scrollWidth>ancestor.clientWidth+1,scrollY=['auto','scroll'].includes(s.overflowY)&&ancestor.scrollHeight>ancestor.clientHeight+1;chain.push({name:name(ancestor),clip,overflowX:s.overflowX,overflowY:s.overflowY,scrollX,scrollY,recoverX,recoverY});if(x&&clipApplies(element,ancestor)&&!recoverX&&(ink.left<clip.left-1||ink.right>clip.right+1))fail('no-irrecoverable-horizontal-ancestor-clipping',subject,{ancestor:name(ancestor),clip,ink});if(y&&clipApplies(element,ancestor)&&!recoverY&&(ink.top<clip.top-1||ink.bottom>clip.bottom+1))fail('no-irrecoverable-vertical-ancestor-clipping',subject,{ancestor:name(ancestor),clip,ink});recoverX||=scrollX;recoverY||=scrollY;}return chain;};
  const cards=[...document.querySelectorAll('.tamar-claude-dashboard-card')].filter(visible);
  const cardRows=cards.map((card,index)=>{
   const c=details(card),titles=[...card.querySelectorAll('.tamar-claude-card-title')].filter(visible).map(title=>{const d={...details(title),text:title.textContent.trim(),textRect:textRect(title)};if(!contains(c.rect,d.rect))fail('heading-element-contained-in-card',d.text,{card:c.rect,heading:d.rect});if(!contains(c.rect,d.textRect))fail('heading-text-contained-in-card',d.text,{card:c.rect,text:d.textRect});if(!contains(d.rect,d.textRect))fail('heading-text-contained-in-heading',d.text,{heading:d.rect,text:d.textRect});d.clipChain=clipChain(title,d.textRect,d.text);return d;});
   if(!titles.length)fail('card-has-visible-heading',c.className,{index});
   return {...c,index,titles};
  });
  for(let a=0;a<cards.length;a++)for(let b=a+1;b<cards.length;b++){if(cards[a].contains(cards[b])||cards[b].contains(cards[a]))continue;const r=cardRows[a].rect,s=cardRows[b].rect,x=Math.min(r.right,s.right)-Math.max(r.left,s.left),y=Math.min(r.bottom,s.bottom)-Math.max(r.top,s.top);if(x>1&&y>1)fail('dashboard-cards-do-not-overlap',`${a}/${b}`,{a:r,b:s,overlapWidth:x,overlapHeight:y});}
  const donuts=[...document.querySelectorAll('.tamar-claude-donut')].filter(visible).map(donut=>{
   const svg=donut.querySelector('svg'),d=details(donut),s=svg?details(svg):null,card=donut.closest('.tamar-claude-dashboard-card');
   if(!svg||!visible(svg)){fail('donut-svg-visible-including-empty-data',d.className,{});return {container:d,svg:s};}
   if(!contains(d.rect,s.rect))fail('donut-svg-contained-in-allocated-area',d.className,{container:d.rect,svg:s.rect});
   const allocated=donut.closest('.tamar-claude-urgency-body,.tamar-claude-urgency-summary');if(allocated&&!contains(allocated.getBoundingClientRect(),s.rect))fail('donut-svg-contained-in-body',d.className,{body:rect(allocated.getBoundingClientRect()),svg:s.rect});
   s.clipChain=clipChain(svg,s.rect,'donut-svg');
   if(card&&!contains(card.getBoundingClientRect(),s.rect))fail('donut-svg-contained-in-card',d.className,{card:rect(card.getBoundingClientRect()),svg:s.rect});
   const centerDelta={x:Math.abs((d.rect.left+d.rect.right-s.rect.left-s.rect.right)/2),y:Math.abs((d.rect.top+d.rect.bottom-s.rect.top-s.rect.bottom)/2)};
   if(centerDelta.x>1||centerDelta.y>1)fail('donut-centered-in-allocated-area',d.className,centerDelta);
   const shapes=[...svg.querySelectorAll('circle,path')].map(shape=>{const b=shape.getBBox(),m=shape.getScreenCTM(),stroke=parseFloat(getComputedStyle(shape).strokeWidth)||0,points=[[b.x,b.y],[b.x+b.width,b.y],[b.x,b.y+b.height],[b.x+b.width,b.y+b.height]].map(([x,y])=>({x:m.a*x+m.c*y+m.e,y:m.b*x+m.d*y+m.f})),sx=stroke/2*Math.hypot(m.a,m.c),sy=stroke/2*Math.hypot(m.b,m.d),ink={left:Math.min(...points.map(p=>p.x))-sx,right:Math.max(...points.map(p=>p.x))+sx,top:Math.min(...points.map(p=>p.y))-sy,bottom:Math.max(...points.map(p=>p.y))+sy};const row={tag:shape.tagName,className:name(shape),bbox:{x:b.x,y:b.y,width:b.width,height:b.height},stroke,screenStrokeBounds:ink};if(!contains(s.rect,ink))fail('donut-stroke-contained-in-svg',row.className,{svg:s.rect,stroke:ink});return row;});
   if(!shapes.some(s=>s.tag==='circle'))fail('empty-or-populated-donut-track-present',d.className,{});
   return {container:d,svg:s,centerDelta,shapes};
  });
  const charts=[...document.querySelectorAll('.dashboard-chart-v4a')].filter(visible).map(chart=>{
   const c=details(chart),ticks=[...chart.querySelectorAll('.dashboard-chart-v4a__axis-tick')].map(tick=>({...details(tick),text:tick.textContent.trim(),textRect:textRect(tick),visible:visible(tick)}));
   if(ticks.length<2)fail('numeric-y-axis-labels-present',c.className,{tickCount:ticks.length});
   for(const t of ticks){if(!t.visible||!/[0-9]/.test(t.text))fail('numeric-y-axis-label-visible',t.text,t);if(!contains(c.rect,t.textRect))fail('numeric-y-axis-text-contained-in-chart',t.text,{chart:c.rect,text:t.textRect});}
   const sorted=[...ticks].sort((a,b)=>a.textRect.top-b.textRect.top);for(let i=1;i<sorted.length;i++)if(sorted[i].textRect.top<sorted[i-1].textRect.bottom-1)fail('numeric-y-axis-labels-do-not-overlap',sorted[i].text,{previous:sorted[i-1].textRect,current:sorted[i].textRect});
   const card=chart.closest('.tamar-claude-dashboard-card');if(card&&!contains(card.getBoundingClientRect(),c.rect))fail('period-chart-contained-in-card',c.className,{card:rect(card.getBoundingClientRect()),chart:c.rect});
   const labels=[...chart.querySelectorAll('.dashboard-chart-v4a__label')].map(e=>({...details(e),text:e.textContent.trim(),textRect:textRect(e),visible:visible(e),clipChain:clipChain(e,textRect(e),'period-x-label '+e.textContent.trim())}));for(const label of labels){if(!label.visible||!label.text)fail('period-x-label-visible',label.text,label);if(!contains(c.rect,label.textRect))fail('period-x-label-contained-in-chart',label.text,{chart:c.rect,text:label.textRect});}for(const tick of chart.querySelectorAll('.dashboard-chart-v4a__axis-tick'))clipChain(tick,textRect(tick),'period-y-label '+tick.textContent.trim());
   const contents=[...chart.querySelectorAll('.dashboard-chart-v4a__pager,.dashboard-chart-v4a__pager-btn,.dashboard-chart-v4a__value-chip')].filter(visible).map(e=>({...details(e),text:e.textContent.trim(),clipChain:clipChain(e,e.getBoundingClientRect(),'period-control '+e.textContent.trim())}));for(const item of contents){if(!contains(c.rect,item.rect))fail('period-control-contained-in-chart',item.text,{chart:c.rect,control:item.rect});if(card&&!contains(card.getBoundingClientRect(),item.rect))fail('period-control-contained-in-card',item.text,{card:rect(card.getBoundingClientRect()),control:item.rect});}
   return {...c,empty:chart.dataset.chartEmpty,ticks,labels,contents,bars:chart.querySelectorAll('button.dashboard-chart-v4a__bar-slot').length};
  });
  const legends=[...document.querySelectorAll('.tamar-claude-urgency-legend')].filter(visible).map(legend=>{const l=details(legend),card=legend.closest('.tamar-claude-dashboard-card'),items=[...legend.querySelectorAll('button')].map(e=>({...details(e),text:e.textContent.trim()}));if(card&&!contains(card.getBoundingClientRect(),l.rect))fail('legend-contained-in-card',l.className,{card:rect(card.getBoundingClientRect()),legend:l.rect});for(const item of items)if(!contains(l.rect,item.rect)&&l.css.overflowY!=='auto'&&l.css.overflowY!=='scroll')fail('legend-row-visible-or-explicitly-scrollable',item.text,{legend:l.rect,row:item.rect,overflow:l.css.overflowY});return {...l,items};});
  const kpis=[...document.querySelectorAll('.tamar-claude-kpi-row > *')].filter(visible).map(details);
  for(const kpi of kpis)if(kpi.rect.width<96)fail('kpi-readable-width',kpi.className,{width:kpi.rect.width});
  const doc=document.documentElement,body=document.body;if(doc.scrollWidth>doc.clientWidth+1)fail('no-document-horizontal-overflow','document',{scrollWidth:doc.scrollWidth,clientWidth:doc.clientWidth});
  const scrollers=[...document.querySelectorAll('main, .dashboard-page-v4b, .tamar-claude-dashboard, .tamar-claude-chart-shell, .tamar-claude-dashboard-card')].filter(visible).map(details);
  const header=document.querySelector('.dashboard-page-v4b');
  return {at:new Date().toISOString(),viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,outerWidth,outerHeight,visualScale:visualViewport?.scale},document:{scrollWidth:doc.scrollWidth,clientWidth:doc.clientWidth,scrollHeight:doc.scrollHeight,clientHeight:doc.clientHeight,bodyScrollWidth:body.scrollWidth},theme:doc.dataset.theme||doc.getAttribute('class'),cards:cardRows,donuts,charts,legends,kpis,scrollers,dashboard:header?details(header):null,failures};
 });
}
function assertDashboardGeometry(g,{expanded=false}={}){
 const assert=require('node:assert/strict');assert.ok(g.cards.length>0,'Dashboard must render actual cards');
 if(!expanded){assert.ok(g.donuts.length===1,'Default dashboard must render one donut, including empty dataset');assert.ok(g.charts.length===1,'Default dashboard must render one period chart');}
 assert.deepEqual(g.failures,[],JSON.stringify(g.failures,null,2));
}
module.exports={measureDashboard,assertDashboardGeometry};
