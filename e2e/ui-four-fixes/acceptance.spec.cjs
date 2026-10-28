const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { open, runtime, output } = require('../dashboard-settings-repair/browser-helpers.cjs');
const run = runtime();
if (run.origin !== 'http://127.0.0.1:39423') throw Error('Use the disposable UI QA runtime only');
const settingsUrl = '/settings/rooms/' + run.rooms[0].id;
async function api(url, method = 'GET', body, version) {
  const response = await fetch(run.api + '/api' + url, { method, headers: {
    Authorization: 'Bearer ' + run.actors.room.token, 'Content-Type': 'application/json',
    ...(version === undefined ? {} : { 'If-Match': String(version) }),
  }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw Error(JSON.stringify(result));
  return result.data;
}
async function saved(predicate) { await expect.poll(async () => predicate((await api(settingsUrl)).value)).toBe(true); }
async function stable(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
  });
}
async function shot(page, name) { await stable(page); await page.screenshot({ path: path.join(output, name + '.png') }); }
async function nav(page, name) { await page.getByRole('button', { name, exact: true }).click(); }
async function display(page) {
  await nav(page, 'הגדרות מערכת');
  await nav(page, 'הגדרות תצוגה');
  await expect(page.getByTestId('live-display-preview')).toBeVisible();
}
async function geometry(page) {
  await stable(page);
  return page.evaluate(() => {
    const read = el => { const r = el.getBoundingClientRect(); const c = getComputedStyle(el); return {
      x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right,
      clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,
      overflowY:c.overflowY,fontSize:c.fontSize,
    }; };
    return {
      viewport:{width:innerWidth,height:innerHeight,scale:visualViewport.scale,dpr:devicePixelRatio},
      document:read(document.documentElement),page:read(document.querySelector('.dashboard-page-v4b')),
      stage:read(document.querySelector('.dashboard-stage-v4b')),
      columns:read(document.querySelector('.dashboard-columns-v4e')),
      cards:[...document.querySelectorAll('.tamar-claude-dashboard-card')].map(read),
      chart:read(document.querySelector('.tamar-claude-chart-shell')),
      legend:read(document.querySelector('.tamar-claude-urgency-legend')),
      lists:[...document.querySelectorAll('.tamar-claude-workload-list,.tamar-claude-attention-list')].map(read),
      sla:!!document.querySelector('.tamar-sla-summary'),
    };
  });
}
test.beforeAll(async () => {
  const current = await api(settingsUrl);
  const value = { ...current.value, fields: [current.value.fields[0], {
    id:'qa-sla-date',name:'תאריך בדיקת SLA',type:'date',active:true,visible:true,
    showInNewInquiry:true,showInDetails:true,group:'room',width:'חצי רוחב',required:false,
  }], sections:[],tableFields:[] };
  await api(settingsUrl,'PUT',{value},current.version);
  const policy = { mode:'date',fieldId:'qa-sla-date',duration:{value:7,unit:'days'} };
  const preview = await api('/sla/rooms/' + run.rooms[0].id + '/preview','POST',{policy});
  await api('/sla/rooms/' + run.rooms[0].id,'PUT',{
    policy,expectedVersion:preview.expectedVersion,settingsVersion:preview.settingsVersion,previewToken:preview.previewToken,
  });
});

for (const theme of ['dark','light']) {
  test('dashboard fits large viewports and remains reachable in smaller ones: ' + theme, async ({browser}) => {
    const { page, context, errors } = await open(browser,'room',theme);
    const evidence = [];
    try {
      for (const [width,height] of [[1920,1080],[1600,900],[1440,851],[1366,768],[1280,720],[768,900]]) {
        await page.setViewportSize({width,height});
        await expect(page.locator('.tamar-sla-summary')).toBeVisible();
        await page.locator('.dashboard-page-v4b').getByRole('heading',{name:'דשבורד',exact:true}).scrollIntoViewIfNeeded();
        const g = await geometry(page);
        expect(g.viewport).toMatchObject({width,height,scale:1,dpr:1});
        expect(g.document.scrollWidth).toBeLessThanOrEqual(g.document.clientWidth+1);
        expect(g.document.scrollHeight).toBeLessThanOrEqual(g.document.clientHeight+1);
        expect(g.cards).toHaveLength(4);
        if (height >= 851 && width > 1080) {
          expect(g.stage.scrollHeight).toBeLessThanOrEqual(g.stage.clientHeight+1);
          expect(g.columns.bottom).toBeLessThanOrEqual(g.stage.bottom+1);
          for (const card of g.cards) expect(card.bottom).toBeLessThanOrEqual(height);
          expect(g.chart.scrollHeight).toBeLessThanOrEqual(g.chart.clientHeight+1);
          expect(g.legend.scrollHeight).toBeLessThanOrEqual(g.legend.clientHeight+1);
        }
        await page.locator('.tamar-claude-attention-list,.tamar-claude-workload-list').evaluateAll(nodes=>nodes.forEach(el=>el.scrollTo(0,0)));
        await shot(page,`dashboard-${theme}-${width}x${height}`);
        // Small viewports may scroll, but every card title/action and bottom is reachable.
        for (const card of await page.locator('.tamar-claude-dashboard-card').all()) {
          const button = card.getByRole('button',{name:'הרחב',exact:true});
          await button.scrollIntoViewIfNeeded(); await expect(button).toBeInViewport();
          expect(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})).toBe(true);
        }
        const last = page.locator('.tamar-claude-attention-row').last();
        await last.scrollIntoViewIfNeeded(); await expect(last).toBeInViewport();
        if (width <= 1080 || height < 851) await shot(page,`dashboard-${theme}-${width}x${height}-bottom`);
        evidence.push(g);
      }
      await page.setViewportSize({width:1600,height:900});
      const attention=page.locator('[data-dashboard-panel="attention"]');
      await attention.getByRole('button',{name:'הרחב',exact:true}).click();
      await expect(attention).toHaveAttribute('data-panel-expanded','true');
      await attention.getByRole('button',{name:'מזער',exact:true}).click();
      expect(errors).toEqual([]);
    } finally {
      fs.writeFileSync(path.join(output,`dashboard-${theme}-geometry.json`),JSON.stringify(evidence,null,2));
      await context.close();
    }
  });

  test('exact action gaps, real history request and template insertion: ' + theme, async ({browser}) => {
    const { page, context, errors } = await open(browser,'room',theme);
    try {
      await page.setViewportSize({width:1600,height:900});
      await nav(page,'פנייה חדשה');
      await expect(page.locator('.system-fields-card__description textarea')).toBeVisible();
      await stable(page);
      const gaps=await page.evaluate(()=>[...document.querySelectorAll('.system-fields-card button')]
        .filter(b=>/היסטוריית לקוח|הוספת תבנית/.test(b.textContent)).map(b=>{
          const input=b.parentElement.parentElement.querySelector('input,textarea');
          return {label:b.textContent.trim(),gap:input.getBoundingClientRect().top-b.getBoundingClientRect().bottom};
        }));
      expect(gaps.map(g=>g.gap)).toEqual([5,3]); // Baseline was 4px and 2px.
      fs.writeFileSync(path.join(output,`inquiry-${theme}-gaps.json`),JSON.stringify(gaps,null,2));
      await page.getByLabel('מספר אישי של הלקוח',{exact:true}).fill('123456789');
      await page.getByRole('button',{name:/^היסטוריית לקוח/}).click();
      const history=page.getByRole('dialog',{name:'פניות פתוחות של הלקוח',exact:true});
      await expect(history.getByText('לא נמצאו פניות פתוחות.',{exact:true})).toBeVisible();
      await shot(page,`history-${theme}`);
      await history.getByRole('button',{name:'סגור היסטוריית לקוח'}).click();
      await stable(page);
      await page.getByRole('button',{name:'הוספת תבנית',exact:true}).click();
      const picker=page.getByRole('dialog',{name:'בחירת תבנית',exact:true});
      const template=picker.locator('button.inquiry-menu-item').first();
      const content=await template.locator('span').last().innerText();
      await shot(page,`template-${theme}`);
      await template.click();
      await expect(page.locator('.system-fields-card__description textarea')).toHaveValue(content);
      await expect(picker).toHaveCount(0);
      const closedHistory=page.locator('.inquiry-overlay-panel[role="dialog"]');
      await expect(closedHistory).toHaveAttribute('aria-hidden','true');
      await stable(page);
      const rootBox=await page.locator('.inquiry-workspace').boundingBox();
      const cardBox=await page.locator('.system-fields-card').boundingBox();
      expect(cardBox.x+cardBox.width).toBeLessThanOrEqual(rootBox.x+rootBox.width);
      expect((await closedHistory.boundingBox()).x+360).toBeLessThanOrEqual(rootBox.x);
      await shot(page,`inquiry-${theme}`);
      expect(errors).toEqual([]);
    } finally {await context.close();}
  });

  test('settings tabs, RTL placement, editing, preview and persisted save: ' + theme, async ({browser}) => {
    const current=await api(settingsUrl);
    await api(settingsUrl,'PUT',{value:{...current.value,sections:[],tableFields:[]}},current.version);
    const { page, context, errors } = await open(browser,'room',theme);
    try {
      await page.setViewportSize({width:1600,height:900});
      await display(page);
      await expect(page.getByRole('button',{name:'תצוגה מקדימה לדוא״ל',exact:true})).toHaveCount(0);
      await expect(page.getByTestId('customer-email-preview')).toHaveCount(0);
      for(const name of ['הגדרות פנייה','הגדרות תצוגה','הגדרות כלליות']) await expect(page.getByRole('button',{name,exact:true})).toBeVisible();
      const preview=page.getByTestId('live-display-preview'), editor=page.locator('.tamar-display-editor');
      const p=await preview.boundingBox(),e=await editor.boundingBox();
      expect(p.x).toBeGreaterThan(e.x+e.width);
      expect(Math.abs(p.y-e.y)).toBeLessThan(1);
      await page.getByRole('button',{name:'הוסף קבוצת שדות',exact:true}).click();
      await page.getByRole('textbox',{name:'שם קבוצת שדות',exact:true}).fill('שדות חדר');
      await page.getByRole('combobox',{name:/הוסף שדה לקבוצה/}).selectOption('persisted-new-name');
      const field=preview.locator('[data-inquiry-field="persisted-new-name"]');
      await expect(field).toContainText('ערך לדוגמה');
      await page.getByTestId('layout-width-persisted-new-name-12').click();
      await saved(value=>value.sections.some(s=>s.title==='שדות חדר'&&s.fields.some(f=>f.id==='persisted-new-name'&&f.width==='רוחב מלא')));
      await page.getByTestId('layout-field-persisted-new-name').getByTitle('הסתרה בתצוגת משתמש',{exact:true}).click();
      await expect(field).toHaveCount(0);
      await page.getByTestId('layout-field-persisted-new-name').getByTitle('הצגה בתצוגת משתמש',{exact:true}).click();
      await expect(field).toBeVisible();
      await saved(value=>value.sections.some(s=>s.fields.some(f=>f.id==='persisted-new-name'&&f.visible)));
      await preview.getByRole('button',{name:'צמצום',exact:true}).click();
      await expect(preview.locator('.tamar-live-preview-body')).toHaveCount(0);
      await preview.getByRole('button',{name:'פתיחה',exact:true}).click();
      await expect(page.getByText('השינויים נשמרו באופן אוטומטי',{exact:true})).toBeVisible();
      await shot(page,`settings-${theme}`);
      await page.reload();
      await display(page);
      await expect(page.getByRole('textbox',{name:'שם קבוצת שדות',exact:true})).toHaveValue('שדות חדר');
      await expect(page.getByTestId('layout-width-persisted-new-name-12')).toHaveAttribute('aria-pressed','true');
      await expect(preview.locator('[data-inquiry-field="persisted-new-name"]')).toBeVisible();
      // Single-column source order: preview then editor, with no sticky overlap.
      await page.setViewportSize({width:780,height:900});
      await stable(page);
      const narrowP=await preview.boundingBox(),narrowE=await editor.boundingBox();
      expect(narrowE.y).toBeGreaterThanOrEqual(narrowP.y+narrowP.height);
      expect(await preview.evaluate(el=>getComputedStyle(el).position)).toBe('static');
      await shot(page,`settings-narrow-${theme}`);
      await page.getByRole('button',{name:'הוסף קבוצת שדות',exact:true}).last().scrollIntoViewIfNeeded();
      await expect(page.getByRole('button',{name:'הוסף קבוצת שדות',exact:true}).last()).toBeInViewport();
      await page.setViewportSize({width:1600,height:900});
      await page.getByRole('button',{name:'פנייה בטבלה',exact:true}).click();
      const tableP=await preview.boundingBox(),tableE=await editor.boundingBox();
      expect(tableE.y).toBeGreaterThanOrEqual(tableP.y+tableP.height);
      expect(errors).toEqual([]);
    } finally {await context.close();}
  });
}

test('removed tab retained in component state falls back to an existing tab', async ({browser})=>{
  const {page,context}=await open(browser);
  try {
    // Simulate a legacy/retained React state at initialization, leaving the
    // actual tab resolver and page rendering code unchanged.
    let injected=false;
    await page.route('**/src/pages/SettingsPage/SettingsPage.jsx*',async route=>{
      const response=await route.fetch();const source=await response.text();
      const changed=source.replace(/(\[requestedTab, setActiveTab\] = useState\()"fields"(\))/, '$1"email"$2');
      injected=changed!==source;
      await route.fulfill({response,body:changed});
    });
    await page.reload();
    await nav(page,'הגדרות מערכת');
    expect(injected).toBe(true);
    await expect(page.locator('.tamar-settings-fields-grid-v4ao')).toBeVisible();
    await expect(page.getByRole('button',{name:'תצוגה מקדימה לדוא״ל',exact:true})).toHaveCount(0);
  } finally {await context.close();}
});
