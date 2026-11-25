import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { createDashboardExportSnapshot, dashboardQueryKey } from '../src/features/dashboard/export/dashboardExportSnapshot.js';
import { buildDashboardWorkbook, excelDateParts, XLSX_MIME } from '../src/features/dashboard/export/dashboardWorkbook.js';
import { chartXml } from '../src/features/dashboard/export/nativeChart.js';
import { fixtureSnapshotInput } from './fixtures/dashboardExportFixture.mjs';
import { splitReadableText, categoryBreakdowns } from '../src/features/dashboard/export/exportFields.js';
import { createDashboardApi } from '../src/features/dashboard/api/dashboardApi.js';

test('saved category colors survive the native Excel pie, doughnut and column chart', () => {
    for (const type of ['pie','doughnut','column']) {
        const xml = chartXml({ type, title:'בדיקת צבעים', categories:['נמוכה','גבוהה','בינונית'], colors:['#10B981','#F97316','#3B82F6'], categoryFormula:"'סיכום'!A6:A8",
            series:[{ name:'פניות', nameFormula:"'סיכום'!B5", valueFormula:"'סיכום'!B6:B8", values:[11,10,10] }] });
        const points = [...xml.matchAll(/<c:dPt>[\s\S]*?<c:idx val="(\d+)"\/>[\s\S]*?<a:srgbClr val="([A-Fa-f0-9]+)"\/>[\s\S]*?<\/c:dPt>/g)];
        assert.deepEqual(points.map(point=>[point[1],point[2]]),[['0','10B981'],['1','F97316'],['2','3B82F6']]);
    }
});

const read = async bytes => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    const zip = await JSZip.loadAsync(bytes);
    return { workbook, zip, chart: await zip.file('xl/charts/chart1.xml').async('string') };
};

test('export negotiation preserves the query understood by older running servers', async () => {
    const calls = [];
    const api = createDashboardApi(async (...args) => {calls.push(args);return {data:{metrics:{total:0},trend:[]}};});
    await api.getDashboard({roomId:'r1',grouping:'weekly',includeExportDetails:true});
    assert.equal(calls[0][0],'/api/dashboard?roomId=r1&grouping=weekly');
    assert.equal(calls[0][1].headers.Accept,'application/json; tamar-export-details=1');
    await api.getDashboard({roomId:'r1'});
    assert.equal(calls[1][1].headers,undefined);
});

test('snapshot deduplicates memberships without dropping categories or exporting hidden fields', () => {
    const input = fixtureSnapshotInput({ size: 360, categoryCount: 18 });
    const snapshot = createDashboardExportSnapshot(input);
    assert.equal(snapshot.rows.length, 360);
    assert.equal(snapshot.categories.length, 18);
    assert.equal(snapshot.metrics.memberships, 480);
    assert.equal(snapshot.overlapping, true);
    assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE-SECRET|DO-NOT-EXPORT|personalNumber|hiddenField/);
    input.groups[0].items[0].subject = 'changed after click';
    input.filters.dateFrom = '2027-01-01';
    assert.equal(snapshot.rows[0].subject, '=1+1');
    assert.equal(snapshot.filters.dateFrom, '2025-01-01');
    assert.ok(Object.isFrozen(snapshot.rows[0]));
});

test('incomplete, mismatched and unauthorized snapshots fail instead of producing partial reports', () => {
    const input = fixtureSnapshotInput();
    assert.throws(() => createDashboardExportSnapshot({ ...input, inquiries: input.inquiries.slice(0, 10) }), /אינם שלמים/);
    assert.throws(() => createDashboardExportSnapshot({ ...input, metrics: { ...input.metrics, open: 99 } }), /אינם תואמים/);
    const wrong = structuredClone(input); wrong.groups[0].total++;
    assert.throws(() => createDashboardExportSnapshot(wrong), /אינה תואמת/);
    const foreign = structuredClone(input); foreign.groups[0].items[0] = { ...foreign.groups[0].items[0], ticketId: 'foreign' };
    assert.throws(() => createDashboardExportSnapshot(foreign), /מחוץ להיקף/);
    assert.notEqual(dashboardQueryKey({ roomId: 'a', userId: 'u', filters: input.filters }), dashboardQueryKey({ roomId: 'b', userId: 'u', filters: input.filters }));
});

for (const type of ['pie', 'doughnut', 'column', 'bar']) test(`${type}: genuine XLSX, native chart references, centered cells and literal strings`, async () => {
    const snapshot = createDashboardExportSnapshot(fixtureSnapshotInput({ type }));
    const bytes = await buildDashboardWorkbook(snapshot);
    assert.equal(String.fromCharCode(...bytes.slice(0, 2)), 'PK');
    assert.equal(XLSX_MIME, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const { workbook, zip, chart } = await read(bytes);
    assert.deepEqual(workbook.worksheets.map(s => s.name), ['לוח בקרה', 'סיכום', 'פרטי פניות', 'שיוכים לקטגוריות', 'סיכום קטגוריות']);
    assert.equal(workbook.views[0].activeTab, 0);
    for (const sheet of workbook.worksheets) {
        assert.equal(sheet.views[0].rightToLeft, true);
        assert.equal(sheet.views[0].showGridLines, false);
        sheet.eachRow(row => row.eachCell(cell => {
            assert.equal(cell.alignment.horizontal, 'center', `${sheet.name}:${cell.address}`);
            assert.equal(cell.alignment.vertical, 'middle', `${sheet.name}:${cell.address}`);
        }));
    }
    const details = workbook.getWorksheet('פרטי פניות');
    const headers = details.getRow(5).values;
    const cell = (header,row=6) => details.getCell(row, headers.indexOf(header));
    assert.equal(cell('מספר פנייה').value, '00000001');
    assert.equal(cell('טלפון ליצירת קשר',7).value, '0500123456');
    assert.equal(cell('שם הלקוח').value, '=HYPERLINK("https://invalid.example","literal")');
    assert.equal(cell('נושא הפנייה').value, '=1+1');
    assert.ok(cell('תאריך יצירה').value instanceof Date);
    // ExcelJS decodes time-formatted numeric cells as Date; check storage below.
    assert.ok(cell('שעת יצירה').value instanceof Date);
    assert.equal(cell('תאריך יצירה').numFmt, 'dd/mm/yyyy');
    assert.equal(cell('סוג שירות › סוג בדיקה').value, 'בדיקה');
    const descriptions = headers.flatMap((header,i) => String(header).startsWith('תיאור הפנייה') ? [details.getCell(6,i).value] : []).join('');
    assert.equal(descriptions, snapshot.rows[0].description);
    assert.equal(new Set(details.getColumn(1).values.slice(6)).size,72);
    assert.equal(details.views[0].ySplit, 5);
    assert.equal(details.rowCount, 77);
    const table = await zip.file('xl/tables/table1.xml').async('string');
    assert.match(table, /autoFilter ref="A5:[A-Z]+77"/);
    assert.match(table, /showRowStripes="1"/);
    const sheetXml = await zip.file('xl/worksheets/sheet3.xml').async('string');
    assert.match(sheetXml, /<c r="C6" s="\d+"><v>[\d.]+<\/v><\/c>/);
    assert.doesNotMatch(sheetXml.slice(sheetXml.indexOf('<row r="6"')), /<f[ >]/);
    assert.match((await zip.file('xl/worksheets/sheet4.xml').async('string')), /HYPERLINK\(&quot;#&apos;פרטי פניות&apos;!/);
    assert.match(chart, new RegExp(`<c:${type === 'column' || type === 'bar' ? 'bar' : type}Chart>`));
    assert.match(chart, /<c:numRef><c:f>&apos;סיכום&apos;!\$B\$6:/);
    assert.match(chart, /<c:strRef><c:f>&apos;סיכום&apos;!\$A\$6:/);
    const numericCache = chart.match(/<c:numCache>([\s\S]*?)<\/c:numCache>/)[1];
    assert.deepEqual([...numericCache.matchAll(/<c:v>(\d+)<\/c:v>/g)].map(m => +m[1]), snapshot.categories.map(g => g.count));
    assert.ok(!Object.keys(zip.files).some(name => /externalLink|vba|media\//i.test(name)));
    const totalRow = 6 + snapshot.categories.length;
    const summary = workbook.getWorksheet('סיכום');
    assert.equal(summary.getCell(`B${totalRow}`).value.result, snapshot.metrics.memberships);
    assert.equal(summary.getCell('C6').value.result, snapshot.categories[0].count / snapshot.metrics.memberships);
    assert.equal(workbook.getWorksheet('לוח בקרה').getCell('A10').value.result, snapshot.metrics.total);
});

test('empty and single-category workbooks retain table and source chart type', async () => {
    for (const size of [0, 1]) {
        const snapshot = createDashboardExportSnapshot(fixtureSnapshotInput({ size, categoryCount: 1 }));
        const { workbook, zip, chart } = await read(await buildDashboardWorkbook(snapshot));
        assert.match(chart, /<c:doughnutChart>/);
        const dashboardXml = await zip.file('xl/worksheets/sheet1.xml').async('string');
        assert.match(dashboardXml, new RegExp(`<c r="A10"[^>]*><f>[^<]*</f><v>${size}</v></c>`));
        const summary = workbook.getWorksheet('סיכום');
        if (size) assert.equal(summary.getCell('C6').value.result, 1);
        else assert.match(await zip.file('xl/worksheets/sheet2.xml').async('string'), /<c r="C7"[^>]*><f>[^<]*<\/f><v>0<\/v><\/c>/);
        assert.ok(workbook.getWorksheet('פרטי פניות').getTable('TamarInquiries'));
    }
});

test('Jerusalem wall-clock dates, DST and missing values are typed correctly', () => {
    assert.deepEqual(excelDateParts(''), [null, null]);
    assert.deepEqual(excelDateParts('bad'), [null, null]);
    assert.deepEqual(excelDateParts('', '2026-02-31'), [null, null]);
    assert.equal(excelDateParts('2026-07-01T22:00:00Z')[0].toISOString().slice(0, 10), '2026-07-02');
    assert.equal(excelDateParts('2026-01-01T22:00:00Z')[1], 0);
    assert.equal(excelDateParts('2026-07-01T22:00:00Z')[1], 1 / 24);
});

test('10,000 rows and 100 categories are never truncated', async () => {
    const snapshot = createDashboardExportSnapshot(fixtureSnapshotInput({ size: 10000, categoryCount: 100 }));
    const { workbook, chart } = await read(await buildDashboardWorkbook(snapshot));
    assert.equal(workbook.getWorksheet('פרטי פניות').rowCount, 10005);
    assert.match(chart, /<c:ptCount val="100"/);
    assert.equal(snapshot.metrics.memberships, 13334);
});

test('long descriptions retain every character across readable continuation columns',()=>{
    const text=('א'.repeat(120)+'\nEnglish '+ 'ב'.repeat(80)+'\n').repeat(200);
    const parts=splitReadableText(text,78);
    assert.equal(parts.join(''),text);
    assert.ok(parts.length>1);
    assert.ok(parts.every(part=>part.length<32767));
});

test('category hierarchies, zero options, overlap and period breakdown reconcile without merging fields',()=>{
    const snapshot=createDashboardExportSnapshot(fixtureSnapshotInput({type:'column'}));
    const child=snapshot.breakdowns.filter(group=>group.field==='סוג שירות › סוג בדיקה');
    assert.ok(child.some(group=>group.label==='תקשורת › בדיקה'));
    assert.ok(child.some(group=>group.label==='יישומים › בדיקה'));
    assert.equal(child.reduce((sum,group)=>sum+group.members.length,0),72);
    const tags=snapshot.breakdowns.filter(group=>group.field==='תחום שירות');
    assert.equal(tags.reduce((sum,group)=>sum+group.members.length,0),96);
    assert.equal(tags.find(group=>group.label==='קטגוריה ללא פניות').members.length,0);
    assert.equal(new Set(snapshot.rows.map(row=>row.id)).size,72);
    assert.throws(()=>createDashboardExportSnapshot({...fixtureSnapshotInput(),exportSchema:null}),/אינם זמינים/);
});

test('count axes have integer major units and single columns have a centered narrow plot',()=>{
    for(const count of [1,2,3,6,19,120]){
        const xml=chartXml({type:'column',title:'פניות',categories:['א'],categoryFormula:"'סיכום'!A6",series:[{name:'מספר פניות',nameFormula:"'סיכום'!B5",values:[count],valueFormula:"'סיכום'!B6"}]});
        assert.match(xml,/<c:majorUnit val="[1-9]\d*"/);
        assert.match(xml,/<c:gapWidth val="500"/);
        assert.match(xml,/<c:manualLayout>/);
        assert.match(xml,/<c:x val="0.3"/);
        assert.match(xml,/<c:xMode val="edge"\/><c:yMode val="edge"\/>/);
        assert.match(xml,/<a:t>מספר פניות<\/a:t>/);
    }
});

test('three-level category paths keep repeated child labels distinct', () => {
    const fields = [
        {key:'root',id:'root',header:'אזור',type:'select',options:['צפון','דרום']},
        {key:'parent',id:'parent',header:'אזור › סוג',type:'select',parentKey:'root',options:['זהה'],dependencyMap:{צפון:['זהה'],דרום:['זהה']}},
        {key:'child',id:'child',header:'אזור › סוג › תת סוג',type:'select',parentKey:'parent',options:['ערך'],dependencyMap:{זהה:['ערך']}}
    ];
    const rows = ['צפון','דרום'].map(root=>({values:{root,parent:'זהה',child:'ערך'}}));
    assert.deepEqual(categoryBreakdowns(fields,rows).filter(group=>group.fieldKey==='child').map(group=>[group.label,group.members]),[
        ['צפון › זהה › ערך',[0]],['דרום › זהה › ערך',[1]]
    ]);
});

test('chart serializer preserves multiple series, horizontal orientation and stacking; rejects unsupported types', () => {
    const base = { title: 'בדיקה', categories: ['א'], categoryFormula: "'סיכום'!$A$6", series: [0, 1].map(i => ({ name: `סדרה ${i}`, nameFormula: `'סיכום'!$${i ? 'C' : 'B'}$5`, values: [i + 1], valueFormula: `'סיכום'!$${i ? 'C' : 'B'}$6` })) };
    const value = chartXml({ ...base, type: 'bar', stacking: 'stacked' });
    assert.match(value, /<c:barDir val="bar"/);
    assert.match(value, /<c:grouping val="stacked"/);
    assert.equal(value.match(/<c:ser>/g).length, 2);
    assert.throws(() => chartXml({ ...base, type: 'radar' }), /אינו נתמך/);
});
