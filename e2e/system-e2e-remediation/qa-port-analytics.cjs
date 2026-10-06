const fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../system-e2e', file), 'utf8');
const write = (file, text) => fs.writeFileSync(path.join(__dirname, file), text);
let dashboard = read('dashboard-details.spec.cjs');
const start = dashboard.indexOf('const fixture='), end = dashboard.indexOf("test('[DASH-01]");
dashboard = dashboard.slice(0, start) + `const {fixture: createFixture} = require('./qa-fixtures.cjs');
async function open(page){const f=await createFixture(page);f.tickets=[];for(let i=0;i<3;i++){const result=await api(page,'/api/tickets','POST',{roomId:f.room.id,subject:f.label+' '+i,description:f.label,priority:'LOW',fieldValues:{customerId:f.customer}});expect(result.ok).toBe(true);f.tickets.push(result.data);}await page.reload();await enterRoom(page,f.room.name);await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);return f;}
` + dashboard.slice(end);
write('qa-dashboard.spec.cjs', dashboard);
let control = read('control.spec.cjs');
control = control.replace('const {test,expect,login,', 'const {test,expect,runtime,login,');
const openStart = control.indexOf('async function open('), openEnd = control.indexOf('async function closeDrawer(');
control = control.slice(0, openStart) + `const {fixture} = require('./qa-fixtures.cjs'); let controlUser,controlTicket;
async function open(page,tab){const f=await fixture(page,{users:['ROOM_USER']});controlUser=f.users[0];const seeded=await api(page,'/api/tickets','POST',{roomId:f.room.id,subject:f.label,description:f.label,priority:'HIGH',fieldValues:{customerId:f.customer}});expect(seeded.ok).toBe(true);controlTicket=seeded.data;const pending=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/control-center'&&r.ok());await navigate(page,'מרכז שליטה');const data=(await(await pending).json()).data;await expect(page.getByRole('heading',{name:'מרכז שליטה מערכתי',exact:true})).toBeVisible();if(tab)await page.getByRole('navigation',{name:'טאבי מרכז שליטה'}).getByRole('button',{name:tab,exact:true}).click();return data;}
` + control.slice(openEnd);
control = control.replaceAll("'6ab808917877f1e54dc99f37'", 'runtime.ids.roomB');
control = control.replaceAll("'Development ROOM_USER B'", 'controlUser.name').replaceAll("'Development ROOM_USER B audit'", "controlUser.name+' edited'");
control = control.replaceAll("'/api/users/6ab808917877f1e54dc99f3a'", "'/api/users/'+controlUser.id").replaceAll("'6ab808917877f1e54dc99f3a'", 'controlUser.id');
control = control.replaceAll("'TAMAR-LOCAL-S1-00000002'", 'controlTicket.ticketNumber').replaceAll("'TICKET_TRANSFER_INITIATED'", "'TICKET_CREATED'");
// Audit rows may appear asynchronously after the real mutation; built-in expect waits for final rendering.
write('qa-control.spec.cjs', control);
