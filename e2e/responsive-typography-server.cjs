// Adapt the older, outbound-fenced fixture to the current JSOM login contract.
// Only the test server is transformed; production authentication is untouched.
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const file = path.join(__dirname, 'responsive-viewport/server.cjs');
if(process.env.TAMAR_TYPOGRAPHY_BASELINE==='1') {
 process.env.TAMAR_FIXTURE_ORIGIN='http://127.0.0.1:5196';
 require('./responsive-viewport/settings.cjs').origin=process.env.TAMAR_FIXTURE_ORIGIN;
}
const fixtures = require('./responsive-viewport/fixtures.cjs');
const configure = fixtures.configure;
fixtures.configure = (state, ...args) => {
 configure(state,...args);
 const intake = require('./dashboard-live/pending-fixtures.cjs').intake;
 state.overrides.unshift(async ({url,method,reply}) => {
  const p=url.pathname;
  if(p==='/api/health/ready') { await reply({status:'ready'}); return true; }
  if(p.endsWith('/availability')) { await reply({enabled:true,pendingCount:3});return true; }
  if(p==='/api/itzi/operations/activity/summaries') { await reply({items:[]});return true; }
  if(p.startsWith('/api/itzi/rooms/') && p.endsWith('/items')) { await reply({items:[intake(1),intake(2),intake(3)],pagination:{page:1,limit:50,totalItems:3,totalPages:1,hasNextPage:false,hasPreviousPage:false}});return true; }
  if(p.startsWith('/api/itzi/operations/inquiry/') && p.endsWith('/reports')) {await reply({items:[],available:false});return true;}
  if(p.endsWith('/request-context')) {await reply({available:false});return true;}
  return false;
 });
};
let source = fs.readFileSync(file, 'utf8');
if(process.env.TAMAR_TYPOGRAPHY_BASELINE==='1') {
 source=source.replaceAll('5195','5196').replace('transform(code,id){', `transform(code,id){const rel=path.relative(path.join(candidate,'tamar-front'),id.split('?')[0]);if(['src/main.jsx','src/features/dashboard/live/LiveBoard.jsx','src/features/dashboard/live/DataModePlacement.jsx'].includes(rel.replaceAll('\\\\','/')))return fs.readFileSync(path.join(candidate,'Tamar-Typography-Evidence/source-before/tamar-front',rel),'utf8');`);
}
source = source.replace("'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN':'\"false\"'", "'import.meta.env.VITE_TAMAR_LOGIN_MODE':'\"PROD\"'")
 .replace("'import.meta.env.VITE_API_BASE_URL':'\"\"'", "'import.meta.env.VITE_API_BASE_URL':'\"http://127.0.0.1:"+(process.env.TAMAR_TYPOGRAPHY_BASELINE==='1'?'5196':'5195')+"\"'")
 .replace('window.__TAMAR_AUTH__=', `const profile={get_userProfileProperties:()=>({USER_ID:'9090909',PreferredName:'משתמש סינתטי'})};const context={load(){},executeQueryAsync(ok){queueMicrotask(ok)},get_url:()=>location.origin};window.SP={ClientContext:{get_current:()=>context},UserProfiles:{PeopleManager:function(){this.getMyProperties=()=>profile}}};window.__TAMAR_AUTH__=`);
const fixture = new Module(file, module); fixture.filename=file; fixture.paths=Module._nodeModulePaths(path.dirname(file)); fixture._compile(source,file);
