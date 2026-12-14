const api=require('../itzi/acceptance-browser-runtime.cjs');
const {seed}=require('./management-v2.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {modelForEnvironment}=require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const Membership=require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
const dir=process.env.TAMAR_ITZI_TEST_OUTPUT;
const evidence=[];
(async()=>{
    const report={pageErrors:[]};
    const env=await api.startAcceptanceBrowser({loginMode:'LOCAL',configure:false,report});
    let page;
    try{
        const f=env.fixture;
        await seed(f);
        const tickets=(await modelForEnvironment('Ticket',f.environment._id)).collection;
        const rows=await tickets.find({}).toArray();
        assert.equal(rows.length,4);
        const open=rows.filter(r=>!r.closedAt),closed=rows.filter(r=>r.closedAt);
        const customers=arr=>new Set(arr.map(t=>t.fieldValues.customerId));
        const managers=await Membership.find({scopeType:'ROOM',roomId:{$in:f.rooms.map(r=>r._id)},isActive:true}).lean();
        const members=new Set(managers.map(m=>String(m.userId))).size;
        const created=new Set(open.map(t=>String(t.createdBy))).size;
        const completed=new Set(closed.map(t=>String(t.closedBy))).size;
        const duration=closed[0].closedAt-closed[0].createdAt;
        const dbValues={open:open.length,openedToday:open.length,closedToday:closed.length,
            unassigned:open.filter(t=>!t.activeAssigneeIds.length).length,overdue:open.filter(t=>Date.now()-t.createdAt>172800000).length,
            slaRate:100*closed.filter(t=>t.sla.outcome==='met').length/closed.length,average:duration,median:duration,
            pending:rows.filter(t=>t.activeTransferId).length,near:open.filter(t=>t.sla.dueAt>Date.now()).length,
            itzi:await tickets.conn.db.collection('integrationTicketLinks').countDocuments({source:'ITZI'}),
            received:await tickets.conn.db.collection('events').countDocuments({recordKind:'TRANSFER',status:'ACCEPTED'}),
            customers:customers(rows).size,served:customers(rows).size,withOpen:customers(open).size,
            returning:[...customers(rows)].filter(k=>rows.filter(r=>r.fieldValues.customerId===k).length>1).length,
            repeat:[...customers(rows)].filter(k=>rows.filter(r=>r.fieldValues.customerId===k&&r.description.includes('מדפסת')).length>1).length,
            multiple:[...customers(open)].filter(k=>open.filter(r=>r.fieldValues.customerId===k).length>1).length,
            assigned:members,openersToday:created,closersToday:completed,inactive:members-created,
            treatedToday:await tickets.conn.db.collection('events').countDocuments({eventType:'TICKET_UPDATED'}),
            loginToday:0,online:0,active:0};
        const leases=require('../../tamar-server/src/infrastructure/database/modelFactory.js').connectionFor('management').db.collection('runtime');
        const owners=managers.map(m=>String(m.userId));
        const online={recordKind:'CC_PULSE',owner:{$in:owners},ccExpiresAt:{$gt:new Date()}};
        dbValues.online=(await leases.distinct('owner',online)).length;
        dbValues.active=(await leases.distinct('owner',{...online,active:true})).length;
        dbValues.loginToday=(await leases.distinct('owner',{recordKind:'CC_VISIT',owner:{$in:owners}})).length;
        const expected={open:3,openedToday:3,closedToday:1,unassigned:3,overdue:0,slaRate:100,average:259200000,
            median:259200000,pending:0,near:2,itzi:0,received:0,customers:2,served:2,withOpen:2,returning:1,repeat:1,
            multiple:1,assigned:3,openersToday:1,closersToday:1,inactive:2,treatedToday:0,loginToday:0,online:0,active:0};
        assert.deepEqual(dbValues,expected);
        ({page}=await env.createPage({actor:'super'}));
        const read=async(name,body)=>api.ok(await api.request(env.runtime,'/api/control-center/'+name,
            {personalNumber:f.users.super.personalNumber,method:'POST',body}));
        await page.locator('[data-learning-anchor="nav-super_admin"]').first().click();
        await page.getByText('עוד מדדי פניות',{exact:true}).click();
        const v=await read('view',{});
        const config={name:'QA',filters:{period:'14'},columns:['metric','value'],metrics:Object.keys(expected),frequency:'',chart:'trend',list:'summary'};
        const summary=await read('reports',{config,action:'preview'});
        const values=Object.fromEntries(summary.rows.items.map(r=>[r.metric,r.value]));
        for(const [key,want] of Object.entries(expected)){
            const card=page.locator('[data-metric="'+key+'"]');
            const display=await card.locator('strong').innerText();
            const drill=page.waitForResponse(r=>r.url().endsWith('/control-center/view')&&r.request().postDataJSON()?.query?.list===key);
            await card.click();
            const response=(await (await drill).json()).data;
            await page.locator('dialog.mc-dialog').getByText(/אין מידע להצגה/).or(page.locator('dialog.mc-dialog tbody')).first().waitFor();
            const count=await page.locator('dialog.mc-dialog tbody tr').count();
            await page.keyboard.press('Escape');
            const wantedRows=['median','slaRate','average'].includes(key)?1:want;
            const entry={key,expected:want,db:dbValues[key],api:v.metrics[key],display,report:values[key],count,serverRows:response.rows.total};
            assert.equal(display,key==='slaRate'?'100%':['median','average'].includes(key)?'72 ש׳ 0 דק׳':String(want),key);
            for(const n of [entry.api,entry.report])assert.equal(n,want,key);
            for(const n of [count,response.rows.total])assert.equal(n,wantedRows,key);
            evidence.push(entry);
            console.log(JSON.stringify(entry));
        }
        for(const list of ['summary','visited','openers','assigned','customers','sla','issues','loads','activity']){
            const rows=await read('reports',{action:'preview',config:{...config,list}});
            assert.equal(rows.rows.total,({summary:36,visited:0,openers:1,assigned:3,customers:2,sla:4,issues:1,loads:2,activity:4})[list],list);
        }
        assert.deepEqual(report.pageErrors,[]);
    }finally{
        fs.writeFileSync(path.join(dir,'matrix.json'),JSON.stringify(evidence,null,2));await env.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
