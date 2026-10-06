// Source migration only. Never reads old assertions or starts a runtime.
const fs = require('node:fs'), path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../system-e2e', file), 'utf8');
const write = (file, text) => fs.writeFileSync(path.join(__dirname, file), text);
const dynamic = text => text.replaceAll("'6ab808917877f1e54dc99f37'", 'runtime.ids.roomB').replaceAll("'6ab808917877f1e54dc99f35'", 'runtime.ids.subEnvironment').replaceAll('runtime.roomId', 'runtime.ids.roomA').replaceAll('http://127.0.0.1:38225', 'http://127.0.0.1:38325');
write('qa-users-access.spec.cjs', dynamic(read('users-access.spec.cjs')).replace("await login(page, '990000006')", "await login(page, `8${String(Date.now()).slice(-8)}`)"));
write('qa-user-edit.spec.cjs', dynamic(read('user-edit.spec.cjs')));
write('qa-hierarchy-access.spec.cjs', dynamic(read('hierarchy-access.spec.cjs')));
write('qa-auth-basic.spec.cjs', dynamic(read('auth-scope.spec.cjs').split("test('[USER-05]")[0]).replace("await expect(page.getByTestId('board-item-row')).toHaveCount(0);", ''));
let board = read('board-dashboard.spec.cjs').split("test('[DASH-08]")[0];
board = board.replace("const roomB='6ab808917877f1e54dc99f37';const base=`/api/rooms/${roomB}/boards/OPEN`;", "const { fixture } = require('./qa-fixtures.cjs'); let roomB, base, roomName, userNumber;");
board = board.replace("await login(page,'990000004');await enterRoom(page,'Room B');", "const f = await fixture(page, { users: ['ROOM_USER'] }); roomB=f.room.id;roomName=f.room.name;userNumber=f.users[0].number;base=`/api/rooms/${roomB}/boards/OPEN`;");
board = board.replaceAll("enterRoom(page,'Room B')", 'enterRoom(page,roomName)').replaceAll("login(user,'990000002')", 'login(user,userNumber)').replaceAll("enterRoom(user,'Room B')", 'enterRoom(user,roomName)');
write('qa-board-actions.spec.cjs', board);
let paging = read('board-coverage.spec.cjs').split("test('[BOARD-02]")[0];
paging = paging.replace("const roomB='6ab808917877f1e54dc99f37',base=`/api/rooms/${roomB}/boards/OPEN`;", "const { fixture, settings } = require('./qa-fixtures.cjs');");
paging = paging.replace("await login(page,'990000004');await enterRoom(page,'Room B');", "const f = await fixture(page); const roomB=f.room.id,base=`/api/rooms/${roomB}/boards/OPEN`;await settings(page,f.room,value=>{value.general.inquiriesPerPage=7;});await page.reload();await enterRoom(page,f.room.name);");
write('qa-board-paging.spec.cjs', paging);
