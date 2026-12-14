'use strict';

const assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, navigate, request, ok, id } = require('./itzi/acceptance-browser-runtime.cjs');
const { modelForEnvironment } = require('../tamar-server/src/infrastructure/database/modelFactory.js');
const customerFields = require('../tamar-server/tests/helpers/ticketCustomerFields.js');

async function run() {
    const env = await startAcceptanceBrowser({configure:false});
    try {
        const {page} = await env.createPage();
        await page.getByRole('button',{name:'תצוגה רצה',exact:true}).click();
        const board = page.frameLocator('.tamar-live-board-frame');
        await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
        const count = board.locator('#kpi strong').first();
        const socketIds = () => [...env.io.sockets.sockets.keys()];
        const before = Number(await count.innerText()), connections = socketIds();
        assert.equal(connections.length,1);
        const roomId = id(env.fixture.rooms[0]);
        await page.route('**/api/**', route => route.abort('connectionfailed'));
        const peer = ok(await request(env.runtime,'/api/tickets',{token:env.fixture.users.manager.token,method:'POST',
            body:{roomId,subject:'עדכון במהלך ניתוק API',description:'בדיקה',priority:'LOW',fieldValues:customerFields()}}));
        await expect(page.getByTestId('server-connection')).toContainText('החיבור לשרת נותק',{timeout:30000});
        await expect(board.locator('#cn')).toContainText('השרת אינו זמין');
        await expect(count).toHaveText(String(before));
        assert.deepEqual(socketIds(),connections);
        await page.unroute('**/api/**');
        await expect(count).toHaveText(String(before+1),{timeout:45000});
        await expect(board.locator('#cn')).toContainText('עדכונים חיים מחוברים');
        await expect(page.getByTestId('server-connection')).toHaveCount(0);
        assert.deepEqual(socketIds(),connections);
        console.log('PASS API-only outage: same live socket, stale count retained, missed ticket synchronized',peer.ticketNumber);

        await navigate(page,'new');
        const draft = page.locator('[data-learning-anchor="form-description"]');
        for (const [name,value] of Object.entries({customerName:'בדיקת הודעות',customerId:'00084567',phone:'0501234567'})) {
            await page.locator('[data-inquiry-system-field="'+name+'"] input').fill(value);
        }
        await draft.fill('שימור הודעה אחרי תשובה שאבדה');
        await page.getByRole('button',{name:'צ׳אט',exact:true}).click();
        const chat = page.getByRole('textbox',{name:'כתיבת הודעה פנימית'});
        await chat.fill('הודעה שנשלחת עם הפנייה'); await chat.press('Escape');
        const publish = page.getByRole('button',{name:'פרסם פנייה',exact:true});
        const tickets = [], messages = [];
        page.on('request', req => {
            if(req.method()!=='POST') return;
            const url=new URL(req.url()).pathname;
            if(url==='/api/tickets') tickets.push(req.postDataJSON().clientRequestId);
            if(url.endsWith('/messages')) messages.push(req.postDataJSON().clientMessageId);
        });
        await page.route('**/api/tickets/*/messages',async route => {
            const committed = await route.fetch(); assert.ok(committed.ok());
            await route.abort('connectionreset');
        },{times:1});
        await publish.click();
        await expect(page.getByText(/הפנייה נשמרה, אך שליחת ההודעות לא אושרה/)).toBeVisible();
        await expect(draft).toHaveValue('שימור הודעה אחרי תשובה שאבדה');
        await publish.click(); await expect(draft).toHaveValue('');
        assert.equal(tickets.length,2); assert.equal(tickets[0],tickets[1]);
        assert.equal(messages.length,2); assert.equal(messages[0],messages[1]);
        const Ticket = await modelForEnvironment('Ticket',env.fixture.environment._id);
        const Message = await modelForEnvironment('TicketMessage',env.fixture.environment._id);
        assert.equal(await Ticket.countDocuments({description:'שימור הודעה אחרי תשובה שאבדה'}),1);
        assert.equal(await Message.countDocuments({clientMessageId:messages[0]}),1);
        console.log('PASS retry after committed ticket and lost message ACK: draft retained, one ticket and one message in Mongo');

        await page.context().close();
        await expect.poll(() => env.io.sockets.sockets.size).toBe(0);
        env.io.engine.use((req, res, next) => {
            if (new URL(req.url, env.origin).searchParams.get('transport') === 'websocket') {
                res.writeHead(403); res.end(); return;
            }
            next();
        });
        const { page: pollingPage } = await env.createPage();
        await expect.poll(() => [...env.io.sockets.sockets.values()].map(s => s.conn.transport.name)).toEqual(['polling']);
        await pollingPage.getByRole('button',{name:'תצוגה רצה',exact:true}).click();
        await expect(pollingPage.frameLocator('.tamar-live-board-frame').locator('#cn')).toContainText('עדכונים חיים מחוברים');
        console.log('PASS WebSocket handshake blocked: a single Socket.IO polling connection supplies live updates');
    } finally { await env.close(); }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
