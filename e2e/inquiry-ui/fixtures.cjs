'use strict';
const base=require('../responsive-viewport/fixtures.cjs'),H=require('../responsive-viewport/mock-harness.cjs');
function configure(state,populated,variant='standard'){
 base.configure(state,populated);
 if(variant==='controls')state.settings.fields.push({id:'inquiry-select',name:'בחירה סינתטית',type:'select',required:false,active:true,visible:true,showInNewInquiry:true,options:Array.from({length:12},(_,i)=>'אפשרות '+(i+1))});
 if(['legacy-email','details'].includes(variant)){
  state.settings.fields.push({id:'customerEmail',name:'דוא״ל לקוח מוגדר',type:'text',required:true,active:true,visible:true,showInNewInquiry:true,showInDetails:true,group:'system'});
  state.settings.sections=[{id:'inquiry-existing',title:'פרטי פנייה שמורים',fields:state.settings.fields.map(f=>({id:f.id,visible:true,width:'חצי רוחב'}))}];
  for(const ticket of state.qaTickets)ticket.fieldValues.customerEmail='preserved@example.test';
 }
 if(variant==='dense')state.settings.fields.push(...Array.from({length:30},(_,i)=>({id:'inquiry-dense-'+i,name:'שדה חדר סינתטי '+(i+1),type:i%5===4?'longtext':'text',required:false,active:true,visible:true,showInNewInquiry:true})));
 state.settings.general.automaticAssignmentEnabled=false;
 state.inquiryMessages=[];
 state.overrides.unshift(async({url,method,request,reply})=>{
  const p=url.pathname,match=p.match(/^\/api\/tickets\/([a-f0-9]{24})\/(assignable-users|assignees|messages)$/);
  if(p==='/api/tickets/number-reservations'&&method==='POST'){state.inquiryReservationSequence=(state.inquiryReservationSequence||0)+1;await reply({id:(6000+state.inquiryReservationSequence).toString(16).padStart(24,'0'),ticketNumber:'SYNTHETIC-'+String(state.inquiryReservationSequence).padStart(4,'0'),sequenceNumber:state.inquiryReservationSequence,roomId:request.postDataJSON().roomId,expiresAt:'2099-01-01T00:00:00.000Z'});return true;}
  if(p==='/api/tickets'&&method==='POST'&&request.postDataJSON().publishAndClose){const body=request.postDataJSON(),ticket={id:(state.qaTickets.length+1).toString(16).padStart(24,'0'),ticketNumber:'TAMAR-SYN-CLOSED',status:'CLOSED',version:1,createdAt:'2026-10-13T08:00:00Z',updatedAt:'2026-10-13T08:00:00Z',createdBy:H.ids.user,currentRoomId:body.roomId,originalRoomId:body.roomId,...H.scope,...body};state.qaTickets.push(ticket);await reply(ticket,201);return true;}
  if(/^\/api\/tickets\/[a-f0-9]{24}$/.test(p)&&method==='PATCH'){const ticket=state.qaTickets.find(t=>t.id===p.split('/')[3]);if(!ticket){await reply({code:'TICKET_NOT_FOUND'},404);return true;}const body=request.postDataJSON();Object.assign(ticket,body,{version:ticket.version+1});await reply(ticket);return true;}
  if(!match)return false;
  const ticket=state.qaTickets.find(t=>t.id===match[1]);
  if(!ticket){await reply({code:'TICKET_NOT_FOUND'},404);return true;}
  if(match[2]==='assignable-users'&&method==='GET'){await reply({items:state.qaUsers.map(u=>({...u,eligibleRoomRole:'ROOM_USER'})),pagination:{page:1,limit:100,totalItems:state.qaUsers.length,totalPages:1}});return true;}
  if(match[2]==='assignees'&&method==='PUT'){const body=request.postDataJSON();if(!Array.isArray(body.assigneeIds)||body.assigneeIds.some(id=>!state.qaUsers.some(u=>u.id===id))){await reply({code:'INVALID_SYNTHETIC_ASSIGNEE'},400);return true;}ticket.activeAssigneeIds=[...body.assigneeIds];ticket.activeAssignees=state.qaUsers.filter(u=>body.assigneeIds.includes(u.id));ticket.version++;await reply(ticket);return true;}
  if(match[2]==='messages'&&method==='POST'){const body=request.postDataJSON(),message={id:(9000+state.inquiryMessages.length).toString(16).padStart(24,'0'),ticketId:ticket.id,clientMessageId:body.clientMessageId,content:body.content,author:{id:H.ids.user,displayName:'משתמש סינתטי'},createdAt:new Date().toISOString()};state.inquiryMessages.push(message);await reply(message,201);return true;}
  if(match[2]==='messages'&&method==='GET'){await reply({items:state.inquiryMessages.filter(m=>m.ticketId===ticket.id),pagination:{page:1,limit:100,totalPages:1},canSend:true});return true;}
  return false;
 });
}
module.exports={configure};
