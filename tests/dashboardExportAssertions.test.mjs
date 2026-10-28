import frontendDependencies from '../scripts/frontend-dependencies.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const JSZip = frontendDependencies('jszip');
import { fixtureSnapshotInput } from '../tamar-front/tests/fixtures/dashboardExportFixture.mjs';
import { createDashboardExportSnapshot } from '../tamar-front/src/features/dashboard/export/dashboardExportSnapshot.js';
import { buildDashboardWorkbook } from '../tamar-front/src/features/dashboard/export/dashboardWorkbook.js';
import exportAssertions from '../e2e/system-e2e-remediation/dashboard-export-assertions.cjs';

const { inspectDashboardExport } = exportAssertions;
const workbook = async options => Buffer.from(await buildDashboardWorkbook(createDashboardExportSnapshot(fixtureSnapshotInput(options))));
const period = workbook({ size: 72, type: 'bar' });
const emptyPeriod = workbook({ size: 0, type: 'bar' });
const emptyPie = workbook({ size: 0, type: 'pie' });
const expected = Array.from({ length: 72 }, (_, i) => String(i + 1).padStart(8, '0'));

test('physical export assertion reads exact native worksheet rows and literal formula-like text', async () => {
    const result = await inspectDashboardExport(await period, expected);
    assert.equal(result.rows.length, 72);
    assert.equal(result.total, 72);
    assert.equal(result.rows[0]['מספר פנייה'], '00000001');
    assert.equal(result.rows[0]['נוצרה על ידי'], '=HYPERLINK("https://invalid.example","literal")');
    assert.equal(result.rows[0]['נושא הפנייה'], '=1+1');
});

test('physical export assertion preserves an explicit cached zero for an empty native Period workbook', async () => {
    const result = await inspectDashboardExport(await emptyPeriod, []);
    assert.equal(result.rows.length, 0);
    assert.equal(result.total, 0);
});

test('a Pie workbook cannot satisfy the Period contract', async () => {
    await assert.rejects(inspectDashboardExport(await emptyPie, []), /native bar chart/);
});

test('wrong expected inquiry population fails', async () => {
    await assert.rejects(inspectDashboardExport(await period, expected.slice(1)), /Exact canonical/);
});

test('foreign inquiry number anywhere in workbook text fails', async () => {
    await assert.rejects(inspectDashboardExport(await period, expected, ['00000001']), /Foreign ticket/);
});

test('duplicate expected canonical numbers fail before workbook acceptance', async () => {
    await assert.rejects(inspectDashboardExport(await period, ['00000001', '00000001']), /must be unique/);
});

test('a nonempty detail row missing its canonical number fails', async () => {
    const zip = await JSZip.loadAsync(await period);
    const name = 'xl/worksheets/sheet3.xml';
    const xml = await zip.file(name).async('string');
    const cell = /<c\b[^>]*\br="A6"[^>]*>[\s\S]*?<\/c>/;
    assert.match(xml, cell);
    zip.file(name, xml.replace(cell, ''));
    await assert.rejects(inspectDashboardExport(await zip.generateAsync({ type: 'nodebuffer' }), expected), /without canonical/);
});

test('a missing zero cache is never silently interpreted as a zero total', async () => {
    const zip = await JSZip.loadAsync(await emptyPeriod);
    const name = 'xl/worksheets/sheet1.xml';
    const xml = await zip.file(name).async('string');
    const total = /(<c\b[^>]*\br="A10"[^>]*>)([\s\S]*?)(<\/c>)/;
    assert.match(xml.match(total)?.[2] || '', /<v>0<\/v>/);
    zip.file(name, xml.replace(total, (_, start, body, end) => start + body.replace(/<v>0<\/v>/, '') + end));
    await assert.rejects(inspectDashboardExport(await zip.generateAsync({ type: 'nodebuffer' }), []), /Explicit cached total/);
});

test('CSV text cannot satisfy the genuine XLSX contract', async () => {
    await assert.rejects(inspectDashboardExport(Buffer.from('\uFEFFheader\nvalue'), []), /Genuine XLSX/);
});
