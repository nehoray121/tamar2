// Test-only local-login variant of responsive-viewport/server.cjs. Actual login UI and toolbar; synthetic memory-only /session/* at5195. Authentication source unchanged.
'use strict';
// Owned fixture server: receives synthetic browser traffic only, never opens outbound sockets.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{pathToFileURL}=require('node:url');
const {candidate,evidence,origin}=require('../responsive-viewport/settings.cjs'),{configure}=require('./fixtures.cjs'),H=require('../responsive-viewport/mock-harness.cjs');
const deny=()=>{throw Error('RESPONSIVE_FIXTURE_OUTBOUND_NETWORK_FORBIDDEN')};
require('node:net').Socket.prototype.connect=deny;for(const name of ['node:http','node:https']){require(name).request=deny;require(name).get=deny;}globalThis.fetch=deny;
const sessions=new Map(),log=value=>fs.appendFileSync(path.join(evidence,'fixture-server.jsonl'),JSON.stringify({at:new Date().toISOString(),...value})+'\n');
(async()=>{
 fs.mkdirSync(evidence,{recursive:true});
 const {createServer}=await import(pathToFileURL(path.join(candidate,'tamar-front/node_modules/vite/dist/node/index.js'))),{default:react}=await import(pathToFileURL(path.join(candidate,'tamar-front/node_modules/@vitejs/plugin-react/dist/index.js')));
 let vite;
 const plugin={name:'responsive-synthetic-transport',enforce:'pre',transform(code,id){if(id.replaceAll('\\','/').endsWith('/src/styles.css'))return code.replace(/@import url\('https:\/\/fonts.googleapis.com\/[^']+'\);/,fs.readFileSync(path.join(__dirname,'../responsive-viewport/font-assets/fonts.css'),'utf8'));},configureServer(server){server.middlewares.use(async(req,res,next)=>{try{
  const url=new URL(req.url,origin);
  if(url.pathname.startsWith('/__responsive-fonts/')){const name=url.pathname.slice('/__responsive-fonts/'.length);if(!/^(fonts\.css|[a-f0-9]{20}\.woff2)$/.test(name)){res.writeHead(404);res.end();return;}const file=path.join(__dirname,'../responsive-viewport/font-assets',name);res.writeHead(200,{'Content-Type':name.endsWith('.css')?'text/css':'font/woff2'});res.end(fs.readFileSync(file));return;}
  if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/session/')){
   if(url.pathname.startsWith('/session/')&&(!['/session/login','/session/refresh','/session/logout'].includes(url.pathname)||req.method!=='POST')){res.writeHead(403);res.end('Unmapped synthetic auth route');return;}
   const id=String(req.headers.cookie||'').match(/(?:^|;\s*)tamar_fixture=([a-f0-9]+)/)?.[1],fixture=sessions.get(id);
   if(!fixture){res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'SYNTHETIC_FIXTURE_SESSION_REQUIRED'}));return;}
   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1024*1024)throw Error('fixture request too large');}
   await fixture.handleRoute({request:()=>({url:()=>origin+req.url,method:()=>req.method,postDataJSON:()=>raw?JSON.parse(raw):null}),fulfill:async({status=200,json,body,contentType})=>{log({session:id,method:req.method,path:url.pathname,status});res.writeHead(status,{'Content-Type':contentType||'application/json'});res.end(json?JSON.stringify(json):body||'');},abort:async()=>{log({session:id,blocked:url.pathname});res.writeHead(403);res.end();}});return;
  }
  if(url.pathname==='/socket.io/'){res.writeHead(400);res.end('Only owned WebSocket transport supported');return;}
  if(url.pathname==='/'||url.pathname.startsWith('/super-admin')){
   const populated=url.searchParams.get('data')==='populated',theme=url.searchParams.get('theme')==='dark'?'dark':'light',view=url.searchParams.get('view')||'dashboard',requestedVariant=url.searchParams.get('fixture'),variant=['standard','dense','controls','legacy-email','details'].includes(requestedVariant)?requestedVariant:'standard',id=crypto.randomBytes(12).toString('hex');
   const fixture=await H.setup(null,{prepareOnly:true,localMode:true,configure:s=>configure(s,populated,variant)});sessions.set(id,fixture);
   let html=fs.readFileSync(path.join(candidate,'tamar-front/index.html'),'utf8');
   const bootstrap=`<script>localStorage.setItem("tamar-theme-preference",${JSON.stringify(theme)});window.__TAMAR_RESPONSIVE_FIXTURE__=${JSON.stringify({id,populated,theme,view,variant,syntheticOnly:true})};</script>`;
   const select=`<script type="module">import {useSessionStore} from '/src/store/session.store.js';window.__TAMAR_RESPONSIVE_TRANSITIONS__=[];const mark=reason=>{const s=useSessionStore.getState(),entry={reason,at:new Date().toISOString(),browserMonotonicMs:performance.now(),view:s.currentView,roomId:s.selectedRoom?.id||null,authStatus:s.authStatus};window.__TAMAR_RESPONSIVE_TRANSITIONS__.push(entry);window.__TAMAR_RESPONSIVE_RECORD__?.(entry);};mark('fixture-script-loaded');useSessionStore.subscribe((s,prior)=>{if(s.currentView!==prior.currentView||s.selectedRoom?.id!==prior.selectedRoom?.id||s.authStatus!==prior.authStatus)mark('session-transition');});let n=0;const timer=setInterval(()=>{const s=useSessionStore.getState();if(s.authStatus==='authenticated'&&s.organizationHierarchy.rooms.length){clearInterval(timer);mark('fixture-selection-start');if(${JSON.stringify(view)}!=='hierarchy'){s.selectRoom(s.organizationHierarchy.rooms[0]);useSessionStore.getState().navigate(${JSON.stringify(view)});}else useSessionStore.getState().navigate('hierarchy');mark('fixture-selection-end');}else if(++n>100)clearInterval(timer);},100);</script>`;
   html=html.replace('<head>','<head>'+bootstrap).replace('</body>',select+'</body>');html=await server.transformIndexHtml(req.url,html);
   res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':`tamar_fixture=${id}; SameSite=Strict; Path=/`,'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:5195; object-src 'none'; base-uri 'self'; form-action 'self'"});res.end(html);log({session:id,populated,theme,view});return;
  }
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(403);res.end('Non fixture write blocked');return;}
  next();
 }catch(error){log({error:error.stack});if(!res.headersSent)res.writeHead(500);res.end('Synthetic fixture error');}});}};
 vite=await createServer({configFile:false,root:path.join(candidate,'tamar-front'),envFile:false,cacheDir:path.join(evidence,'vite-cache'),plugins:[plugin,react()],define:{'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN':'"true"','import.meta.env.VITE_TAMAR_LOCAL_AUTH_URL':'"http://127.0.0.1:5195"','import.meta.env.VITE_API_BASE_URL':'""','import.meta.env.VITE_SOCKET_URL':'""'},server:{host:'127.0.0.1',port:5195,strictPort:true,proxy:{},fs:{strict:true,allow:[candidate]},watch:{ignored:['**/artifacts/**','**/tamar-server/**','**/e2e/**']}}});
 const {WebSocketServer}=require(path.join(candidate,'tamar-front/node_modules/ws'));const wss=new WebSocketServer({noServer:true});
 vite.httpServer.on('upgrade',(req,socket,head)=>{if(!req.url.startsWith('/socket.io/'))return;wss.handleUpgrade(req,socket,head,ws=>{ws.send('0'+JSON.stringify({sid:'responsive-synthetic',upgrades:[],pingInterval:60000,pingTimeout:60000,maxPayload:1000000}));ws.on('message',message=>{const value=String(message);if(value.startsWith('40'))ws.send('40'+JSON.stringify({sid:'responsive-synthetic'}));else if(value==='2')ws.send('3');});});});
 await vite.listen();log({ready:true,pid:process.pid,candidate,origin,synthetic:true,outboundSocketFence:true});console.log(JSON.stringify({ready:true,pid:process.pid,candidate,origin}));
 const close=async()=>{for(const client of wss.clients)client.terminate();wss.close();await vite.close();process.exit(0)};process.on('SIGTERM',close);process.on('SIGINT',close);
})().catch(error=>{console.error(error);process.exitCode=1});
