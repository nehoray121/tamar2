'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const ExcelJS = require('../../scripts/frontend-dependencies.cjs')('exceljs');
const JSZip = require('../../scripts/frontend-dependencies.cjs')('jszip');

// Read the product's actual downloaded XLSX, including its native chart/table.
// No business request, persistence operation or fixture data is intercepted.
async function inspectDashboardExport(bytes, expectedNumbers, forbiddenNumbers = []) {
    assert.ok(Buffer.isBuffer(bytes));
    assert.equal(bytes.subarray(0, 2).toString('ascii'), 'PK', 'Genuine XLSX ZIP required');
    assert.ok(expectedNumbers.every(number => typeof number === 'string' && number.length > 0));
    assert.equal(new Set(expectedNumbers).size, expectedNumbers.length, 'Expected canonical numbers must be unique');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes);
    assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['לוח בקרה', 'סיכום', 'פרטי פניות', 'שיוכים לקטגוריות', 'סיכום קטגוריות']);
    for (const sheet of workbook.worksheets) assert.equal(sheet.views[0].rightToLeft, true);
    const details = workbook.getWorksheet('פרטי פניות'), headers = details.getRow(5).values.slice(1);
    assert.equal(headers[0], 'מספר פנייה');
    assert.ok(headers.every(header => typeof header === 'string' && header.length > 0));
    assert.equal(new Set(headers).size, headers.length);
    for (const header of ['חדר', 'נושא הפנייה', 'סטטוס', 'נוצרה על ידי']) assert.ok(headers.includes(header), 'Missing column: ' + header);
    assert.ok(details.getTable('TamarInquiries'), 'Native structured inquiry table required');
    const rows = [];
    for (let index = 6; index <= details.rowCount; index++) {
        const values = headers.map((_, column) => details.getCell(index, column + 1).value);
        if (values[0] === null || values[0] === '') {
            assert.ok(values.every(value => value === null || value === ''), 'Nonempty exported row without canonical ticket number');
        } else {
            assert.equal(typeof values[0], 'string', 'Canonical ticket number must remain text');
            rows.push(Object.fromEntries(headers.map((header, column) => [header, values[column]])));
        }
    }
    assert.deepEqual(rows.map(row => row['מספר פנייה']).sort(), [...expectedNumbers].sort(), 'Exact canonical exported inquiry population');
    assert.equal(details.rowCount, Math.max(6, expectedNumbers.length + 5));
    const zip = await JSZip.loadAsync(bytes), chart = await zip.file('xl/charts/chart1.xml').async('string');
    assert.match(chart, /<c:barChart>/, 'Period export must contain a native bar chart');
    assert.match(chart, /<c:f>/, 'Native chart must reference worksheet cells');
    assert.equal(zip.file(/^xl\/media\//).length, 0, 'Chart must not be a raster image');
    const strings = await zip.file('xl/sharedStrings.xml').async('string');
    for (const number of forbiddenNumbers) assert.ok(!strings.includes(number), 'Foreign ticket leaked into workbook: ' + number);
    // ExcelJS omits zero formula results after loading; inspect the actual cache.
    const dashboardXml = await zip.file('xl/worksheets/sheet1.xml').async('string');
    const totalCell = dashboardXml.match(/<c\b[^>]*\br="A10"[^>]*>([\s\S]*?)<\/c>/)?.[1];
    assert.ok(totalCell, 'Dashboard total cell required');
    const cache = totalCell.match(/<v>(\d+)<\/v>/)?.[1];
    assert.notEqual(cache, undefined, 'Explicit cached total required, including zero');
    assert.equal(Number(cache), expectedNumbers.length);
    return { headers, rows, total: Number(cache), format: 'Native XLSX workbook', bytes: bytes.length,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'), sheets: workbook.worksheets.map(sheet => sheet.name), nativeChart: 'bar' };
}

async function readDashboardDownload(download, file, expectedNumbers, forbiddenNumbers = []) {
    assert.match(download.suggestedFilename(), /\.xlsx$/);
    await download.saveAs(file);
    return inspectDashboardExport(fs.readFileSync(file), expectedNumbers, forbiddenNumbers);
}
module.exports = { inspectDashboardExport, readDashboardDownload };
