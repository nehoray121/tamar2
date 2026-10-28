'use strict';
const H=require('./mock-harness.cjs'),business=require('./business-fixtures.cjs');
function configure(state,populated,variant='default'){
 business.install(state);
 if(variant==='portal'){
  const categories=Array.from({length:12},(_,i)=>({id:(1200+i).toString(16).padStart(24,'0'),name:'קטגוריה סינתטית '+(i+1),color:'#3b82f6',system:false,archived:false,version:1}));
  state.overrides.unshift(async({url,method,reply})=>{if(method==='GET'&&url.pathname.endsWith('/categories')){await reply({items:categories,pagination:{page:1,limit:100,totalItems:categories.length,totalPages:1,hasNextPage:false,hasPreviousPage:false}});return true;}});
 }
 if(/^axis(7|14|30)$/.test(variant)){
  const count=Number(variant.slice(4)),analytics=require('./mock-fixtures/analytics.cjs');
  state.overrides.unshift(async({url,method,reply})=>{if(method!=='GET'||url.pathname!=='/api/control-center')return false;
   const data=analytics.controlData({options:state.options,tickets:state.qaTickets||[],users:state.qaUsers||[],query:url.searchParams});
   data.overview.trend=Array.from({length:count},(_,i)=>({label:new Date(Date.UTC(2026,8,1+i)).toISOString().slice(0,10),opened:i+1,closed:i%3}));
   data.overview.trendSubtitle='סדרת תאריכים סינתטית לבדיקת ציר';data.overview.trendBounds={minDate:data.overview.trend[0].label,maxDate:data.overview.trend.at(-1).label};
   await reply(data);return true;
  });
 }

 state.qaUsers=Array.from({length:8},(_,i)=>({id:(800+i).toString(16).padStart(24,'0'),name:`נציג סינתטי ${i+1}`,displayName:`נציג סינתטי ${i+1}`,personalNumber:String(9090010+i),isActive:true,version:1,assignments:[{...H.membership,role:'ROOM_USER'}]}));
 state.qaTickets=populated?Array.from({length:36},(_,i)=>({id:(100+i).toString(16).padStart(24,'0'),ticketNumber:`TAMAR-SYN-${String(i+1).padStart(5,'0')}`,subject:`פנייה סינתטית ${i+1} עם כותרת ארוכה לבדיקת תצוגה`,description:'תוכן מלא סינתטי לבדיקת פריסה בלבד',status:i%5===0?'CLOSED':'OPEN',priority:['HIGH','MEDIUM','LOW'][i%3],version:1,createdAt:new Date(Date.UTC(2025+Math.floor(i/24),(i%24)%12,1+i%20,8)).toISOString(),updatedAt:'2026-10-12T08:00:00Z',createdBy:H.ids.user,createdByName:'נציג סינתטי',activeAssigneeIds:[state.qaUsers[i%8].id],assignees:[{id:state.qaUsers[i%8].id,name:state.qaUsers[i%8].name}],currentRoomId:H.ids.room,originalRoomId:H.ids.room,...H.scope,capabilities:{canEdit:true,canClose:true,canReopen:true,canTransfer:true,canAssign:true,canChat:true,canWriteChat:true},fieldValues:{customerName:`לקוח סינתטי ${i%9}`,customerId:'9090011',phone:'0500000000',description:'תיאור פנייה סינתטית'}})):[];
 state.qaWorkload=populated?state.qaUsers.map((u,i)=>({id:u.id,name:u.name,total:4+i,open:4+i,urgent:2,breached:0})):[];
 state.qaTransfers=populated?[{id:'transfer-1',ticketId:state.qaTickets[1].id,sourceRoomId:H.ids.room,destinationRoomId:'bbbbbbbbbbbbbbbbbbbbbbbb',externalState:'PENDING',status:'PENDING',initiatedAt:'2026-10-12T08:00:00Z',version:1}]:[];
 state.settings.fields.push({id:'responsive-field',name:'שדה לבדיקת תצוגה',type:'text',active:true,visible:true,showInNewInquiry:true});
}
async function setup(browser,page,{theme='light',populated=false,view='dashboard'}={}){
 const f=await H.setup(browser,{existingPage:page,view:'hierarchy',theme,configure:s=>configure(s,populated)});
 await page.evaluate(async view=>{const store=(await import('/src/store/session.store.js')).useSessionStore;const s=store.getState();s.selectRoom(s.organizationHierarchy.rooms[0]);store.getState().navigate(view);},view);return f;
}
module.exports={configure,setup,H};
