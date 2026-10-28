const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const candidate=require('./settings.cjs').candidate;
const {chromium,expect}=require(path.join(candidate,'node_modules/@playwright/test'));
const origin=process.env.TAMAR_FIXTURE_ORIGIN||'http://127.0.0.1:5195';
const ids={system:'111111111111111111111111',environment:'222222222222222222222222',sub:'333333333333333333333333',room:'aaaaaaaaaaaaaaaaaaaaaaaa',user:'444444444444444444444444'};
const room={id:ids.room,name:'חדר סינתטי',systemId:ids.system,environmentId:ids.environment,subEnvironmentId:ids.sub};
const scope={systemId:ids.system,environmentId:ids.environment,subEnvironmentId:ids.sub,roomId:ids.room};
const options={systems:[{id:ids.system,name:'מערכת סינתטית'}],environments:[{id:ids.environment,name:'סביבה סינתטית',systemId:ids.system}],subEnvironments:[{id:ids.sub,name:'תת סביבה סינתטית',systemId:ids.system,environmentId:ids.environment}],rooms:[room]};
const membership={id:'555555555555555555555555',role:'ENVIRONMENT_ADMIN',scopeType:'ENVIRONMENT',scopeId:ids.environment,...scope};
function requestRow(n){return {id:`request-${n}`,requester:{displayName:`מבקש סינתטי ${n}`},requestedRole:'ROOM_USER',requestedScopeType:'ROOM',requestedScopeId:ids.room,...scope,status:'PENDING',createdAt:'2026-10-12T08:00:00Z',reason:`סיבה סינתטית ${n}`};}
const dashboard={metrics:{total:7,open:5,closed:2,overdue:1,urgentOpen:2,unassigned:3,recentlyHandled:2,openedToday:1,averageHandlingHours:4},trend:[{label:'אוקטובר',sortKey:'2026-10',total:7,items:[]}],categoryTrend:[],priorityData:[{name:'גבוהה-1',label:'גבוהה-1',value:2,total:2,color:'#ef4444'},{name:'בינונית-2',label:'בינונית-2',value:3,total:3,color:'#f59e0b'}],workload:[],attention:[],inquiries:[]};
async function setup(browser,{view='access_requests',requester=false,role='ENVIRONMENT_ADMIN',width=1280,theme='light',rows=3,configure,fields,existingPage,httpTransport=false,localMode=false,prepareOnly=false}={}){
 const context=prepareOnly?{addInitScript:async()=>{},routeWebSocket:async()=>{}}:existingPage?.context()||await browser.newContext({viewport:{width,height:900},locale:'he-IL',serviceWorkers:'block'});
 const page=prepareOnly?{setDefaultTimeout:()=>{}}:existingPage||await context.newPage();page.setDefaultTimeout(15000);
 const {createDefaultSettings}=await import(pathToFileURL(path.join(candidate,'tamar-front/src/features/settings/constants/settingsDefaults.js')));
 const state={requests:[],writes:[],unknown:[],errors:[],console:[],failed:[],httpErrors:[],socketMessages:[],sockets:[],queue:Array.from({length:rows},(_,i)=>requestRow(i+1)),mine:requester?[requestRow(99)]:[],options:structuredClone(options),settings:createDefaultSettings(),version:1,overrides:[],auth:{status:requester?'ACCESS_REQUIRED':'AUTHORIZED',reason:requester?'NO_ACTIVE_MEMBERSHIPS':undefined,user:{id:ids.user,name:'משתמש סינתטי',displayName:'משתמש סינתטי',personalNumber:'9090909'},effectiveAccess:{systemIds:[ids.system],environmentIds:[ids.environment],subEnvironmentIds:[ids.sub],roomIds:[ids.room]},memberships:requester?[]:[{...membership,role}],capabilities:{manageRoom:role!=='ROOM_USER',reviewAccessRequests:role!=='ROOM_USER',manageUsers:role!=='ROOM_USER'}}};
 if(fields){state.settings.fields.push(...fields.map(f=>({active:true,visible:true,showInNewInquiry:true,...f})));state.settings.sections=[{id:'room',title:'שדות חדר',fields:state.settings.fields.map(f=>({id:f.id,visible:true,width:'חצי רוחב'}))}];}
 if(configure)await configure(state);
 let appOrigin=origin,httpServer;
 await context.addInitScript(({theme})=>{window.__TAMAR_AUTH__={getAccessToken:async()=>'synthetic-mocked-ui-only'};localStorage.setItem('tamar-theme-preference',theme)}, {theme});
 // No real WebSocket is opened. Speak a minimal Engine.IO/Socket.IO protocol in memory.
 await context.routeWebSocket(/.*/,ws=>{
  if(!new URL(ws.url()).pathname.startsWith('/socket.io/')){ws.send(JSON.stringify({type:'connected'}));return;}
  state.sockets.push(ws); ws.send('0'+JSON.stringify({sid:'mock-engine',upgrades:[],pingInterval:60000,pingTimeout:60000,maxPayload:1000000}));
  ws.onMessage(message=>{const value=String(message);if(value.startsWith('40')){ws.send('40'+JSON.stringify({sid:'mock-socket'}));state.socketMessages.push('CONNECTED');}else if(value==='2')ws.send('3');else if(value.startsWith('42'))state.socketMessages.push('EVENT');});
 });
 state.emit=(event,payload={})=>{for(const ws of state.sockets){try{ws.send('42'+JSON.stringify([event,payload]));}catch{}}};
 const handleRoute=async route=>{
  const request=route.request(),url=new URL(request.url()),method=request.method();
  if(state.sharePointResponder && url.pathname.endsWith('/_api/web/currentuser')) { state.requests.push({method,path:url.pathname,query:url.search,sharePoint:true}); return state.sharePointResponder(route, url); }
  if(localMode&&url.pathname.startsWith('/session/')){state.requests.push({method,path:url.pathname,query:''});if(url.pathname.endsWith('/logout'))state.mockSession=false;else if(url.pathname.endsWith('/login'))state.mockSession=true;return route.fulfill({json:url.pathname.endsWith('/logout')?{ok:true}:{accessToken:'synthetic-mock-access',sessionToken:'synthetic-mock-session'}});}
  if(!url.pathname.startsWith('/api/')){
   if(localMode&&['/src/features/auth/runtimeAuthentication.js','/src/features/auth/local/localDevelopmentAuth.js'].includes(url.pathname)){
    const response=await fetch(origin+url.pathname),source=await response.text();
    const body=source.replace('"VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN": "false"','"VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN": "true"').replace('import.meta.env = {',`import.meta.env = {"VITE_TAMAR_LOCAL_AUTH_URL":${JSON.stringify(appOrigin)},`);
    return route.fulfill({contentType:'text/javascript',body});
   }
   if(url.hostname==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:'/* Offline synthetic UI: system font fallback. */'});
   if(url.origin===appOrigin&&method==='GET'&&!url.pathname.startsWith('/socket.io/'))return route.continue();
   state.unknown.push({method,path:url.pathname,kind:'blocked-external-or-non-API-write'});return route.abort('blockedbyclient');
  }
  state.requests.push({method,path:url.pathname,query:url.search});
  if(method!=='GET'&&method!=='HEAD')state.writes.push({method,path:url.pathname,body:request.postDataJSON()});
  const reply=(data,status=200)=>route.fulfill({status,json:{success:status<400,...(status<400?{data}:{error:data})}});
  for(const override of state.overrides){const result=await override({url,method,request,reply,state});if(result===true)return;}
  let data;
  if(url.pathname==='/api/auth/me')data=state.auth;
  else if(url.pathname==='/api/access-request-options')data=state.options;
  else if(url.pathname==='/api/access-requests/me')data=state.mine;
  else if(url.pathname==='/api/access-requests'&&method==='GET'){const p=Number(url.searchParams.get('page')||1),limit=Number(url.searchParams.get('limit')||50);data={items:state.queue.slice((p-1)*limit,p*limit),total:state.queue.length,page:p,limit};}
  else if(url.pathname==='/api/access-requests'&&method==='POST'){const row={...requestRow(100),...request.postDataJSON()};state.mine.push(row);return reply(row,201);}
  else if(/^\/api\/access-requests\/[^/]+\/(approve|reject|cancel)$/.test(url.pathname)&&method==='POST'){const id=url.pathname.split('/')[3],action=url.pathname.split('/')[4];state.queue=state.queue.filter(row=>row.id!==id);state.mine=state.mine.map(row=>row.id===id?{...row,status:'CANCELLED'}:row);data={id,status:action==='approve'?'APPROVED':action==='reject'?'REJECTED':'CANCELLED'};}
  else if(url.pathname.startsWith('/api/settings/rooms/')){if(method==='PUT'){state.settings=request.postDataJSON().value;state.version++;}data={value:state.settings,version:state.version};}
  else if(url.pathname.startsWith('/api/sla/rooms/'))data={policy:{mode:'disabled'},canManage:true,fields:[]};
  else if(url.pathname==='/api/dashboard')data=dashboard;
  else if(url.pathname==='/api/users/options')data={...state.options,identity:{personalNumberPattern:'^(?:[0-9]{7}|[0-9]{9})$',personalNumberExample:'9090909'},roles:[{key:'ROOM_USER',label:'משתמש חדר',scopeType:'ROOM'},{key:'ROOM_MANAGER',label:'מנהל חדר',scopeType:'ROOM'}],permissions:{canCreateUsers:true,canManageMemberships:true,canEditUserProfile:true,canSetUserActive:true,canDeleteUsers:false}};
  else if(url.pathname==='/api/users'){const users=Array.from({length:3},(_,i)=>({id:`user-${i}`,displayName:`משתמש סינתטי ${i}`,personalNumber:`909000${i}`,isActive:true,version:1,assignments:[{...membership,role:'ROOM_USER'}]}));data={items:url.searchParams.has('search')?users.filter(u=>u.personalNumber.includes(url.searchParams.get('search'))||u.displayName.includes(url.searchParams.get('search'))):users,pagination:{page:1,limit:100,totalItems:3,totalPages:1,hasNext:false,hasPrevious:false}};}
  else if(/^\/api\/users\/user-\d$/.test(url.pathname))data={id:url.pathname.split('/').at(-1),displayName:'משתמש סינתטי לפרטים',personalNumber:'9090000',isActive:true,version:1,assignments:[{...membership,role:'ROOM_USER'}],history:[]};
  else if(url.pathname.endsWith('/categories'))data=[];
  else if(url.pathname.includes('/boards/')&&url.pathname.endsWith('/items'))data={items:[],total:0,counts:{},pagination:{page:1,limit:50,total:0,totalPages:0}};
  else if(url.pathname==='/api/tickets')data={items:[],total:0,pagination:{page:1,total:0,totalPages:0}};
  else if(url.pathname==='/api/tickets/number-reservations'&&method==='POST')data={ticketNumber:'SYNTHETIC-0001',reservationId:'synthetic-reservation'};
  else if(url.pathname.includes('/analytics/'))data={items:[],summary:{},workload:[],counts:{},pagination:{total:0,page:1,pages:1}};
  else {state.unknown.push({method,path:url.pathname,kind:'unmapped-api'});return reply({code:'MOCK_UNMAPPED_API',message:'Fixture API not mapped'},599);}
  return reply(data);
 };
 if(prepareOnly)return {state,handleRoute};
 if(httpTransport){
  // Each test owns a temporary loopback mock HTTP service. This preserves real
  // Chromium offline transport and route.fetch latency assertions. Static GETs
  // alone go to the isolated Vite origin; API requests never leave this service.
  httpServer=require('node:http').createServer(async(req,res)=>{try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(url.pathname.startsWith('/api/')||(localMode&&url.pathname.startsWith('/session/'))){let raw='';for await(const chunk of req)raw+=chunk;
    await handleRoute({request:()=>({url:()=>appOrigin+req.url,method:()=>req.method,postDataJSON:()=>raw?JSON.parse(raw):null,headers:()=>req.headers}),fulfill:async({status=200,json,body,contentType})=>{res.writeHead(status,{'Content-Type':contentType||'application/json','Access-Control-Allow-Origin':'*'});res.end(json?JSON.stringify(json):body||'');},abort:async()=>{res.destroy();}});return;
   }
   if(req.method!=='GET'){res.writeHead(403);res.end();return;}
   const upstream=await fetch(origin+req.url);res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'text/plain'});res.end(Buffer.from(await upstream.arrayBuffer()));
  }catch(e){state.errors.push('Mock fixture server: '+e.message);if(!res.headersSent)res.writeHead(500);res.end();}});
  await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));appOrigin=`http://127.0.0.1:${httpServer.address().port}`;
  const originalClose=context.close.bind(context);context.close=async()=>{await originalClose();httpServer.closeAllConnections();await new Promise(resolve=>httpServer.close(resolve));};
 }
 await context.route('**/*',route=>{const u=new URL(route.request().url());return httpTransport&&u.origin===appOrigin&&(u.pathname.startsWith('/api/')||(localMode&&u.pathname.startsWith('/session/')))?route.continue():handleRoute(route);});
 page.on('pageerror',e=>state.errors.push(e.message));page.on('console',m=>{if(['error','warning'].includes(m.type()))state.console.push({type:m.type(),text:m.text()})});
 page.on('requestfailed',r=>state.failed.push({method:r.method(),path:new URL(r.url()).pathname,error:r.failure()?.errorText}));
 page.on('response',r=>{if(r.status()>=400)state.httpErrors.push({status:r.status(),path:new URL(r.url()).pathname})});
 await page.goto(appOrigin,{waitUntil:'domcontentloaded'});
 if(localMode){await page.locator('input[name="local-development-personal-number"]').fill('9090909');await page.locator('form button[type="submit"]').click();}
 await page.waitForFunction(async()=> (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus==='authenticated');
 if(view==='hierarchy')await expect(page.getByPlaceholder('חיפוש לפי שם...')).toBeVisible();
 if(!requester&&view!=='hierarchy'){await expect(page.locator('.tamar-v22-sidebar')).toBeAttached();await navigate(page,view);}
 return {page,context,state,origin:appOrigin};
}
async function navigate(page,view){await page.evaluate(async view=>(await import('/src/store/session.store.js')).useSessionStore.getState().navigate(view),view);}
async function refresh(page,patch={}){await page.evaluate(async patch=>{const store=(await import('/src/store/session.store.js')).useSessionStore;store.setState({...patch,memberships:patch.memberships||[...store.getState().memberships]});},patch);}
async function artifact(testId,f,extra={}){await f.page.screenshot({path:path.join(__dirname,`${testId}.png`),fullPage:true});fs.writeFileSync(path.join(__dirname,`${testId}.json`),JSON.stringify({classification:'MOCKED_UI',origin:f.origin||origin,syntheticOnly:true,requests:f.state.requests,writes:f.state.writes,unknown:f.state.unknown,errors:f.state.errors,console:f.state.console,failed:f.state.failed,httpErrors:f.state.httpErrors,socketMessages:f.state.socketMessages,...extra},null,2));}
module.exports={candidate,chromium,expect,origin,ids,scope,options,room,membership,requestRow,setup,navigate,refresh,artifact};

