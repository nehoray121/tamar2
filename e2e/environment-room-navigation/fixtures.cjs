'use strict';
const id=n=>n.toString(16).padStart(24,'0');
function fixture({surface='navigation',dataset='long',role='admin'}={}){
 const system={id:id(1),name:'מערכת סינתטית'},envs=[],subs=[],rooms=[];
 const envCount=surface==='automatic'?1:surface==='environments'?(dataset==='empty'?0:dataset==='single'?1:24):surface==='navigation'?3:2;
 for(let i=0;i<envCount;i++)envs.push({id:id(10+i),systemId:system.id,name:'סביבה '+(i+1)+(dataset==='long'?' עם שם ארוך לבדיקת קריאות מלאה':'')});
 for(let e=0;e<envCount;e++){
  const env=envs[e];let count=surface==='automatic'?(dataset==='empty'?0:1):surface==='subenvironments'&&e===0?(dataset==='empty'?0:dataset==='single'?1:24):surface==='navigation'?(e===2?0:e===0?1:3):2;
  for(let s=0;s<count;s++){const parent={id:id(100+e*100+s),systemId:system.id,environmentId:env.id,name:'תת־סביבה '+(e+1)+'.'+(s+1)+(dataset==='long'?' שם מלא לבדיקת תצוגה':'')};subs.push(parent);
   let n=surface==='automatic'?(dataset==='single'?1:2):surface==='rooms'&&e===0?(dataset==='empty'?0:dataset==='single'?(s===0?1:0):15):surface==='navigation'?(e===0?1:2):2;
   for(let r=0;r<n;r++)rooms.push({id:id(10000+e*1000+s*30+r),systemId:system.id,environmentId:env.id,subEnvironmentId:parent.id,name:'חדר '+(e+1)+'.'+(s+1)+'.'+(r+1)+(dataset==='long'?' עם שם ארוך וקריא במלואו':'')});
  }
 }
 if(dataset==='long'){for(const collection of[envs,subs,rooms])for(const index of new Set([0,collection.length-1]))if(collection[index])collection[index].name+=' שםארוךרציףלבדיקתשבירתמיליםללאחיתוך';}
 const options={systems:[system],environments:envs,subEnvironments:subs,rooms};
 const authorizedParents=role==='admin'?subs.map(s=>s.id):role==='scoped'?subs.filter(s=>s.environmentId===envs[0]?.id).slice(0,1).map(s=>s.id):[];
 const hierarchyCaps={canCreateEnvironment:role==='admin',canCreateSubEnvironment:role==='admin',canCreateRoom:role!=='reader',superAdminSystemIds:role==='admin'?[system.id]:[],environmentAdminEnvironmentIds:[],systemAdminSubEnvironmentIds:role==='scoped'?authorizedParents:[],roomManagerSubEnvironmentIds:[]};
 return{surface,dataset,role,options,authorizedParents,hierarchyCaps,targetEnvironment:envs[0]?.id||null,targetSubEnvironment:subs[0]?.id||null,
 configure(state){state.options=structuredClone(options);state.auth.effectiveAccess={systemIds:[system.id],environmentIds:envs.map(e=>e.id),subEnvironmentIds:subs.map(s=>s.id),roomIds:rooms.map(r=>r.id)};state.auth.memberships=[{id:id(800),role:role==='admin'?'SUPER_ADMIN':role==='scoped'?'SYSTEM_ADMIN':'ROOM_USER',scopeType:'SYSTEM',scopeId:system.id}];state.auth.capabilities={manageUsers:false,manageRoom:role==='admin',organizationHierarchy:structuredClone(hierarchyCaps)};
  state.overrides.unshift(async({url,method,request,reply})=>{
   if(method==='GET'&&url.pathname==='/api/control-center'){await reply(require('../responsive-viewport/mock-fixtures/analytics.cjs').controlData({options:state.options,tickets:[],users:[],query:url.searchParams}));return true;}
   if(method==='POST'&&url.pathname==='/api/tickets/number-reservations'){const body=request.postDataJSON();if(!state.options.rooms.some(r=>r.id===body.roomId)){await reply({code:'SYNTHETIC_ROOM_FORBIDDEN'},403);return true;}state.environmentNavigationReservationSequence=(state.environmentNavigationReservationSequence||0)+1;const n=state.environmentNavigationReservationSequence;await reply({id:id(6000+n),ticketNumber:'SYNTHETIC-'+String(n).padStart(4,'0'),sequenceNumber:n,roomId:body.roomId,expiresAt:'2099-01-01T00:00:00.000Z'});return true;}
   if(method==='GET'&&url.pathname==='/api/access-request-options'){const q=url.searchParams;await reply({systems:state.options.systems,environments:state.options.environments.filter(x=>!q.get('systemId')||x.systemId===q.get('systemId')),subEnvironments:state.options.subEnvironments.filter(x=>!q.get('environmentId')||x.environmentId===q.get('environmentId')),rooms:state.options.rooms.filter(x=>!q.get('subEnvironmentId')||x.subEnvironmentId===q.get('subEnvironmentId'))});return true;}
   const copy=url.pathname.match(/^\/api\/sub-environments\/([^/]+)\/field-copy-sources$/);if(copy&&method==='GET'){const source=state.options.rooms.find(r=>r.subEnvironmentId===copy[1]);await reply(source&&authorizedParents.includes(copy[1])?[{roomId:source.id,name:source.name,version:3,fields:[{id:'synthetic-copy-field',name:'שדה סינתטי להעתקה',type:'text',copyable:true,required:false}]}]:[]);return true;}
   const create=url.pathname.match(/^\/api\/sub-environments\/([^/]+)\/rooms$/);if(create&&method==='POST'){if(!authorizedParents.includes(create[1])){await reply({code:'SYNTHETIC_PARENT_FORBIDDEN'},403);return true;}const parent=state.options.subEnvironments.find(s=>s.id===create[1]),body=request.postDataJSON();if(!body.name||!body.requestId){await reply({code:'SYNTHETIC_INVALID_CREATE'},400);return true;}const result={id:id(900000+state.options.rooms.length),name:body.name,description:body.description,...{systemId:parent.systemId,environmentId:parent.environmentId,subEnvironmentId:parent.id}};state.options.rooms.push(result);state.auth.effectiveAccess.roomIds.push(result.id);await reply(result,201);return true;}
   if(!['GET','HEAD'].includes(method)){await reply({code:'SYNTHETIC_UNAUTHORIZED_MUTATION'},403);return true;}return false;
  });
 }};
}
module.exports={fixture,id};
