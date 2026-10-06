const path=require('node:path');const {test,expect,audit,runtime,login,api,shot,record,enterRoom,navigate,dbRead}=require('./helpers.cjs');
test('[SLA-02] existing real date policy shows breached within and missing in actual board and dashboard',async({page})=>{
    await login(page,'990000005');const fixture=require(path.join(audit.output,'assertions/HIER-02.json'));const room=fixture.room;
    const settings=(await api(page,`/api/settings/rooms/${room.id}`)).data;
    if(!settings.value.fields.some(f=>f.id==='audit-sla-date'))settings.value.fields.push({id:'audit-sla-date',name:'תאריך SLA לביקורת',type:'date',active:true,visible:true,required:false});
    expect((await api(page,`/api/settings/rooms/${room.id}`,'PUT',{value:settings.value},settings.version)).ok).toBe(true);
    const values=[['breached','2026-09-24'],['within','2026-10-15'],['missing','']];const tickets=[];
    for(const [kind,value]of values){const result=await api(page,'/api/tickets','POST',{roomId:room.id,subject:`SLA audit ${kind}`,description:`נתונים סינתטיים ${audit.runId}`,priority:'LOW',fieldValues:{'audit-sla-date':value}});expect(result.ok).toBe(true);tickets.push({kind,id:result.data.id,ticketNumber:result.data.ticketNumber});}
    const policy={mode:'date',fieldId:'audit-sla-date',duration:{value:1,unit:'days'}};
    const preview=await api(page,`/api/sla/rooms/${room.id}/preview`,'POST',{policy});expect(preview.ok).toBe(true);
    const p=preview.data;const activated=await api(page,`/api/sla/rooms/${room.id}`,'PUT',{policy,expectedVersion:p.expectedVersion,settingsVersion:p.settingsVersion,previewToken:p.previewToken});expect(activated.ok).toBe(true);
    // Authorized API setup is necessary because SLA-01 documents missing UI activation. Never count this as UI activation.
    const fresh=[];for(const t of tickets){const result=(await api(page,`/api/tickets/${t.id}`)).data;expect(result.sla.status).toBe(t.kind);fresh.push(result);}
    record('SLA-fixture',{room,sub:fixture.sub,tickets,policy,setup:'REAL_AUTHORIZED_API_POLICY_AND_TICKETS; UI activation remains FAIL',activatedAt:activated.data.appliedAt,fresh});
    await enterRoom(page,room.name,fixture.sub.name);await navigate(page,'פניות פתוחות');await page.getByRole('combobox',{name:'סינון SLA',exact:true}).selectOption('breached');
    await expect(page.getByTestId('board-item-row')).toHaveCount(1);await expect(page.getByTestId('board-item-row')).toContainText(tickets[0].ticketNumber);await shot(page,'SLA-02-breached-filter');
    await page.getByTestId('board-item-row').getByRole('button',{name:'צפה בפנייה',exact:true}).click();await expect(page.getByTestId('ticket-details-modal')).toContainText('SLA');await shot(page,'SLA-02-detail');
    await page.getByTestId('ticket-details-close').click();await navigate(page,'דשבורד');await expect(page.locator('.dashboard-gate-v4b')).toHaveCount(0);
    const dashboard=await api(page,`/api/dashboard?roomId=${room.id}`);expect(dashboard.ok).toBe(true);record('SLA-02',{roomId:room.id,tickets,fresh,dashboard:dashboard.data,policyActivationEvidence:'API_SETUP_ONLY'});await shot(page,'SLA-02-dashboard');
});
