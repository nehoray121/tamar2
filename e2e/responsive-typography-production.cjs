const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert/strict');
const {chromium,expect}=require('@playwright/test');
const output=path.resolve('Tamar-Typography-Evidence/production');fs.mkdirSync(output,{recursive:true});process.env.TAMAR_RESPONSIVE_OUTPUT=output;
const H=require('./responsive-viewport/mock-harness.cjs'),{configure}=require('./responsive-viewport/fixtures.cjs');
(async()=>{
 const root=path.resolve('Tamar-Typography-Evidence/build/tamar-front/dist');
 const server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+(req.url==='/'?'/index.html':req.url.split('?')[0]));if(!p.startsWith(root+path.sep)){res.writeHead(403).end();return}try{res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(p));}catch{res.writeHead(404).end()}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome'}),report={build:JSON.parse(fs.readFileSync(path.join(root,'tamar-build.json'))),cases:[],errors:[]};
 try{
  for(const theme of ['light','dark']){
   const fixture=await H.setup(null,{prepareOnly:true,configure:s=>{configure(s,true);s.overrides.unshift(async({url,reply})=>{if(url.pathname==='/api/health/ready'){await reply({status:'ready'});return true}if(url.pathname.endsWith('/availability')){await reply({enabled:false,pendingCount:0});return true}if(url.pathname.endsWith('/activity/summaries')){await reply({items:[]});return true}return false})}});
   const context=await browser.newContext({viewport:{width:1920,height:1080}});
   await context.addInitScript(theme=>{
    localStorage.setItem('tamar-theme-preference',theme);
    const c={load(){},executeQueryAsync(ok){queueMicrotask(ok)},get_url:()=>location.origin};
    const profile={get_userProfileProperties:()=>({USER_ID:'9090909',PreferredName:'Synthetic'})};
    window.SP={ClientContext:{get_current:()=>c},UserProfiles:{PeopleManager:function(){this.getMyProperties=()=>profile}}};
   },theme);
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.pathname.startsWith('/api/'))return fixture.handleRoute(route);if(u.origin===origin)return route.continue();if(u.hostname==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});return route.abort()});
   await context.routeWebSocket(/.*/,ws=>{ws.send('0'+JSON.stringify({sid:'fixture',upgrades:[],pingInterval:60000,pingTimeout:60000,maxPayload:1000000}));ws.onMessage(m=>{if(String(m).startsWith('40'))ws.send('40'+JSON.stringify({sid:'fixture'}))})});
   const p=await context.newPage();p.on('pageerror',e=>report.errors.push(e.message));await p.goto(origin);await expect(p.locator('.dashboard-page-v4b')).toBeVisible();
   assert.ok(await p.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--type-body').length>0));
   await p.getByRole('button',{name:'פניות פתוחות',exact:true}).click();await p.getByTestId('board-item-row').first().waitFor();assert.equal(await p.getByTestId('board-item-row').first().evaluate(e=>e.getBoundingClientRect().height),56);
   await p.screenshot({path:path.join(output,'built-open-'+theme+'.png')});report.cases.push({id:'built-app-'+theme,pass:true});await context.close();
  }
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));}
 assert.deepEqual(report.errors,[]);
})().catch(e=>{console.error(e);process.exitCode=1});
