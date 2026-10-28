import ExcelJS from 'exceljs';
import { mkdir, writeFile } from 'node:fs/promises';
import { addNativeChart } from '../src/features/dashboard/export/nativeChart.js';
const output = new URL('../../artifacts/dashboard-excel-20261014/proof/', import.meta.url);
await mkdir(output, { recursive: true });
for (const type of ['pie', 'doughnut', 'column', 'bar']) {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('לוח בקרה');
    const summary = workbook.addWorksheet('סיכום');
    summary.addRows([['קטגוריה', 'פניות'], ['גבוהה', 3], ['נמוכה', 2]]);
    const bytes = await addNativeChart(await workbook.xlsx.writeBuffer(), {
        type, title: 'הוכחת תרשים מקורי', categories: ['גבוהה', 'נמוכה'],
        categoryFormula: "'סיכום'!$A$2:$A$3",
        series: [{ name: 'פניות', nameFormula: "'סיכום'!$B$1", valueFormula: "'סיכום'!$B$2:$B$3", values: [3, 2] }]
    });
    await writeFile(new URL(`${type}.xlsx`, output), bytes);
    console.log(type, bytes.length);
}
