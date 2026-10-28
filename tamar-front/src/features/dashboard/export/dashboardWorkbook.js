import ExcelJS from 'exceljs';
import { displayExportValue, splitReadableText } from './exportFields.js';
import { SLA_LABELS } from '../../sla/slaPresentation.js';
import { addNativeChart } from './nativeChart.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NAVY = '17365D', BLUE = 'DDEBF7', PALE = 'F3F7FB', INK = '24364B';
const body = { name: 'Arial', size: 11, color: { argb: INK } };
const center = { horizontal: 'center', vertical: 'middle', wrapText: true, readingOrder: 'rtl' };
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const formula = (expression, result) => ({ formula: expression, result });
const string = value => {
    const result = String(value ?? '');
    if (result.length > 32767) throw new Error('טקסט ארוך ממגבלת התא של Excel. הייצוא הופסק כדי למנוע אובדן תוכן.');
    return result;
};
const timestampFormat = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'medium' });
const partsFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export function excelDateParts(value, dateOnlyFallback = '') {
    if (!value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnlyFallback)) return [null, null];
        const parsed = new Date(`${dateOnlyFallback}T00:00:00Z`);
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateOnlyFallback ? [parsed, null] : [null, null];
    }
    const instant = new Date(value);
    if (!Number.isFinite(instant.getTime()) || instant.getUTCFullYear() < 1900) return [null, null];
    const p = Object.fromEntries(partsFormat.formatToParts(instant).map(part => [part.type, part.value]));
    return [new Date(Date.UTC(+p.year, +p.month - 1, +p.day)), (+p.hour * 3600 + +p.minute * 60 + +p.second) / 86400];
}

function configure(sheet, widths, freezeHeaders = false) {
    sheet.columns = widths.map(width => ({ width }));
    sheet.properties.defaultRowHeight = 23;
    sheet.views = [{ rightToLeft: true, showGridLines: false, zoomScale: 100,
        ...(freezeHeaders ? { state: 'frozen', ySplit: 5, topLeftCell: 'A6', activeCell: 'A6' } : { activeCell: 'A1' }) }];
    sheet.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        horizontalCentered: true, margins: { left: 0.25, right: 0.25, top: 0.35, bottom: 0.35, header: 0.15, footer: 0.15 } };
    sheet.headerFooter.oddFooter = '&Cעמוד &P מתוך &N';
}

function banner(sheet, range, value, { size = 11, background, white = false, bold = false, height = 28 } = {}) {
    sheet.mergeCells(range);
    const cell = sheet.getCell(range.split(':')[0]);
    cell.value = typeof value === 'object' ? value : string(value);
    cell.font = { ...body, size, bold, color: { argb: white ? 'FFFFFF' : INK } };
    if (value?.formula?.startsWith('HYPERLINK(')) cell.font = {...body,size,color:{argb:'175CD3'},underline:true};
    cell.alignment = { ...center };
    if (background) cell.fill = fill(background);
    const endColumn = sheet.getCell(range.split(':').at(-1)).col;
    let width = 0;
    for (let c = cell.col; c <= endColumn; c++) width += sheet.getColumn(c).width;
    const content = typeof value === 'object' ? value.result : value;
    const textLines = typeof content === 'string' ? content.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(8, width * 0.85))), 0) : 1;
    sheet.getRow(cell.row).height = Math.min(409, Math.max(height, textLines * (size + 5) + 8));
}

function styleRows(sheet, start, end, columnCount, headerRow = start) {
    for (let r = start; r <= end; r++) {
        const row = sheet.getRow(r);
        let lines = 1;
        for (let c = 1; c <= columnCount; c++) {
            const cell = row.getCell(c);
            cell.font = { ...body, bold: r === headerRow };
            if (cell.value?.formula?.startsWith('HYPERLINK(')) cell.font = {...body,color:{argb:'175CD3'},underline:true};
            cell.alignment = { ...center };
            cell.fill = fill(r === headerRow ? BLUE : r % 2 ? PALE : 'FFFFFF');
            cell.border = { bottom: { style: 'hair', color: { argb: 'DCE4EE' } } };
            const content = typeof cell.value === 'string' ? string(cell.value) : typeof cell.value?.result === 'string' ? cell.value.result : null;
            if (content !== null) {
                lines = Math.max(lines, content.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(8, sheet.getColumn(c).width - 3))), 0));
            }
        }
        row.height = Math.min(409, Math.max(r === headerRow ? 38 : 28, lines * 16 + 12));
    }
}

export async function buildDashboardWorkbook(snapshot) {
    const { categories, rows, metrics, fields, breakdowns } = snapshot;
    const circular = ['pie', 'doughnut'].includes(snapshot.source.type);
    const chartColumns = circular ? 12 : Math.max(12, Math.ceil(categories.length * 30 / 88));
    const chartEnd = circular ? 38 + Math.max(0, categories.length - 12) : 38;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'TAMAR'; workbook.created = workbook.modified = new Date(snapshot.exportedAt);
    workbook.calcProperties.fullCalcOnLoad = true;
    workbook.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible' }];
    const dashboard = workbook.addWorksheet('לוח בקרה');
    const summary = workbook.addWorksheet('סיכום');
    const details = workbook.addWorksheet('פרטי פניות');
    const membership = workbook.addWorksheet('שיוכים לקטגוריות');
    const categorySummary = workbook.addWorksheet('סיכום קטגוריות');
    const link = (sheet, row, label) => formula(`HYPERLINK("#'${sheet}'!A${row}","${String(label).replaceAll('"', '""')}")`, String(label));
    const inquiryLink = id => formula(`HYPERLINK("#'פרטי פניות'!A"&(MATCH("${id.replaceAll('"','""')}",'פרטי פניות'!$A$6:$A$${Math.max(6, rows.length + 5)},0)+5),"לפרטי הפנייה")`, 'לפרטי הפנייה');
    const status = row => row.status === 'open' ? 'פתוחה' : row.status === 'closed' ? 'סגורה' : row.status;
    const date = value => excelDateParts(value)[0] || value || null;
    const time = value => excelDateParts(value)[1];
    const splitColumn = (header, width, values, options = {}) => {
        const chunks = values.map(value => splitReadableText(value, width));
        const count = chunks.reduce((max, parts) => Math.max(max, parts.length), 1);
        return Array.from({length:count}, (_, i) => ({ header: header + (i ? ` — המשך ${i + 1}` : ''), width,
            values:chunks.map(parts => parts[i] || ''), ...options }));
    };
    const column = (header, width, getter, options = {}) => ({header, width, values:rows.map(getter), ...options});
    const columns = [
        column('מספר פנייה', 23, row => row.id, {format:'@', ltr:true}),
        column('תאריך יצירה', 18, row => excelDateParts(row.createdAt, row.date)[0] || row.createdAt || row.date, {format:'dd/mm/yyyy'}),
        column('שעת יצירה', 16, row => time(row.createdAt), {format:'hh:mm:ss'}),
        column('סביבה', 26, row => row.environment), column('תת־סביבה', 26, row => row.subEnvironment), column('חדר', 26, row => row.room),
        ...splitColumn('נושא הפנייה', 48, rows.map(row => row.subject)),
        ...splitColumn('תיאור הפנייה', 78, rows.map(row => row.description)),
        column('סטטוס', 16, status), column('דחיפות', 18, row => row.priority),
        column('גורם מטפל', 26, row => row.assignee),
        column('תאריך סגירה', 18, row => date(row.closedAt), {format:'dd/mm/yyyy'}), column('שעת סגירה', 16, row => time(row.closedAt), {format:'hh:mm:ss'}),
        column('יעד SLA — תאריך', 20, row => date(row.sla.dueAt), {format:'dd/mm/yyyy'}), column('יעד SLA — שעה', 18, row => time(row.sla.dueAt), {format:'hh:mm:ss'}),
        column('מצב SLA', 25, row => SLA_LABELS[row.sla.status] || row.sla.status),
        column('חריגת SLA', 18, row => row.sla.breachedAt || ['breached','closed_breached'].includes(row.sla.status) ? 'כן' : row.sla.status === 'none' ? 'לא חל' : 'לא'),
        column('תקופה', 20, row => row.period),
        ...splitColumn(`${snapshot.source.categoryLabel} — קבוצות התרשים`, 38, rows.map(row => row.groups.map(i => categories[i].label).join('\n'))),
        column('נוצרה על ידי', 28, row => row.requester)
    ];
    for (const field of fields.filter(field => !['priority','description','status','openDate','closingDate'].includes(field.id))) {
        const values = rows.map(row => row.values[field.key] ?? '');
        if (field.type === 'date') columns.push({header:field.header,width:20,values:values.map(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? excelDateParts('',value)[0] || value : displayExportValue(value)),format:'dd/mm/yyyy'});
        else if (field.type === 'number') columns.push({header:field.header,width:22,values:values.map(value => typeof value === 'number' ? value : displayExportValue(value))});
        else columns.push(...splitColumn(field.header, field.type === 'longtext' ? 65 : 32, values, {format:'@',ltr:['phone','customerId','customerEmail'].includes(field.id) || field.type === 'phone'}));
    }
    const seenHeaders = new Map();
    columns.forEach(col => {const count=(seenHeaders.get(col.header)||0)+1;seenHeaders.set(col.header,count);if(count>1)col.header+=` (${count})`;});
    const memberRows = [], chartStarts = [], categoryRows = [];
    const addMemberships = (field, label, indices) => {
        const start = memberRows.length + 6;
        indices.forEach(index => { const row=rows[index]; memberRows.push([field,label,row.period,row.id,row.subject,status(row),inquiryLink(row.id)]); });
        return indices.length ? link('שיוכים לקטגוריות',start,`${indices.length} פניות — לפירוט`) : 'אין פניות';
    };
    categories.forEach((group,index) => chartStarts.push(addMemberships(`${snapshot.source.categoryLabel} — קבוצות התרשים`,group.label,rows.flatMap((row,i)=>row.groups.includes(index)?[i]:[]))));
    for (const group of breakdowns) {
        const detailLink=addMemberships(group.field,group.label,group.members);
        categoryRows.push([group.field,group.label,'כל התקופות',group.members.length,formula(`IF('סיכום'!B${Math.max(7,6+categories.length)+2}=0,0,D${categoryRows.length+6}/'סיכום'!B${Math.max(7,6+categories.length)+2})`,metrics.total?group.members.length/metrics.total:0),detailLink]);
        if (!circular) {
            const byPeriod=new Map();
            group.members.forEach(index=>{const period=rows[index].period;byPeriod.set(period,(byPeriod.get(period)||0)+1);});
            for(const [period,count] of byPeriod) categoryRows.push([group.field,group.label,period,count,formula(`IF('סיכום'!B${Math.max(7,6+categories.length)+2}=0,0,D${categoryRows.length+6}/'סיכום'!B${Math.max(7,6+categories.length)+2})`,metrics.total?count/metrics.total:0),detailLink]);
        }
    }
    if (Math.max(rows.length,memberRows.length,categoryRows.length,chartEnd+categories.length)>1048500 || Math.max(columns.length,chartColumns)>16384) throw new Error('היקף הדוח גדול ממגבלת Excel. יש לצמצם מסננים; לא הושמטו נתונים.');
    configure(dashboard,Array(chartColumns).fill(11)); configure(summary,[58,22,24,26,30],true);
    configure(details,columns.map(col=>col.width),true); configure(membership,[40,60,20,23,55,16,25],true); configure(categorySummary,[45,60,22,24,25,30],true);
    dashboard.properties.tabColor={argb:NAVY}; details.properties.tabColor={argb:'10B981'};
    const detailLast=details.getColumn(Math.min(8,columns.length)).letter;
    banner(dashboard,'A1:L2','TAMAR | דוח פניות',{size:24,background:NAVY,white:true,bold:true,height:32}); dashboard.getRow(2).height=20;
    banner(dashboard,'A3:L3',snapshot.source.title,{size:16,bold:true,height:32});
    banner(dashboard,'A4:L4',`סביבה: ${snapshot.scope.environment} · חדר: ${snapshot.scope.room}`);
    banner(dashboard,'A5:L5',snapshot.filterLabel,{height:38}); banner(dashboard,'A6:L6',`תקופה: ${snapshot.periodLabel}`);
    banner(dashboard,'A7:L7',`יוצא ב־${timestampFormat.format(new Date(snapshot.exportedAt))} · שעון ישראל (Asia/Jerusalem)`);
    banner(dashboard,'A8:F8',link('פרטי פניות',5,`${metrics.total} פניות ייחודיות — לכל הפרטים`),{background:PALE});
    banner(dashboard,'G8:L8',link('סיכום קטגוריות',5,'לסיכום השדות והקטגוריות'),{background:PALE});
    const totalRow=Math.max(7,6+categories.length), uniqueRow=totalRow+2;
    const kpis=[['A9:C9','A10:C11','פניות ייחודיות',uniqueRow,metrics.total],['D9:F9','D10:F11','פניות פתוחות',uniqueRow+1,metrics.open],['G9:I9','G10:I11','פניות סגורות',uniqueRow+2,metrics.closed],['J9:L9','J10:L11','שיוכים בתרשים',totalRow,metrics.memberships]];
    kpis.forEach(([lr,vr,label,r,value])=>{banner(dashboard,lr,label,{background:BLUE,bold:true});banner(dashboard,vr,formula(`'סיכום'!B${r}`,value),{size:24,bold:true,background:PALE,height:34});});dashboard.getRow(11).height=15;
    const semantics=snapshot.overlapping?'כל העמודים כלולים. פנייה יכולה להשתייך למספר קטגוריות; אחוז מהשיוכים מסתכם ל־100%, ואחוז מהפניות עשוי לעבור 100%.':'כל העמודים כלולים. כל פנייה נספרת פעם אחת בתרשים; אחוזים מתוך הפניות הכלולות בייצוא.';
    banner(dashboard,'A12:L12',semantics,{height:38});
    for(let r=14;r<=chartEnd;r++)dashboard.getRow(r).height=23;
    const legendRow=chartEnd+2;
    banner(dashboard,`A${legendRow}:L${legendRow}`,categories.length?`${snapshot.source.categoryLabel} — מקרא מלא וקישורים לפניות`:'אין פניות התואמות למסננים',{background:BLUE,bold:true});
    categories.forEach((group,index)=>{const r=legendRow+index+1;banner(dashboard,`A${r}:H${r}`,chartStarts[index].formula?{...chartStarts[index],formula:chartStarts[index].formula.replace(/,".*"\)$/,`,"${group.label.replaceAll('"','""')}")`),result:group.label}:group.label);const h=dashboard.getRow(r).height;banner(dashboard,`I${r}:J${r}`,formula(`'סיכום'!B${index+6}`,group.count));banner(dashboard,`K${r}:L${r}`,formula(`'סיכום'!C${index+6}`,metrics.memberships?group.count/metrics.memberships:0));dashboard.getCell(`K${r}`).numFmt='0.0%';dashboard.getRow(r).height=Math.max(h,28);});
    banner(summary,'A1:E2',`${snapshot.source.categoryLabel} — סיכום התרשים`,{size:18,background:NAVY,white:true,bold:true,height:32});
    banner(summary,'A3:E3',link('לוח בקרה',1,'חזרה ללוח הבקרה'));banner(summary,'A4:E4',semantics,{height:42});
    summary.getRow(5).values=[snapshot.source.categoryLabel,'מספר פניות','אחוז מכלל השיוכים','אחוז מהפניות הייחודיות','הפניות המרכיבות את התרשים'];
    categories.forEach((group,index)=>{const r=index+6;summary.getRow(r).values=[string(group.label),group.count,formula(`IF($B$${totalRow}=0,0,B${r}/$B$${totalRow})`,metrics.memberships?group.count/metrics.memberships:0),formula(`IF($B$${uniqueRow}=0,0,B${r}/$B$${uniqueRow})`,metrics.total?group.count/metrics.total:0),chartStarts[index]];});
    summary.getRow(totalRow).values=['סה״כ שיוכים',formula(categories.length?`SUM(B6:B${totalRow-1})`:'0',metrics.memberships),formula(`IF(B${totalRow}=0,0,1)`,metrics.memberships?1:0),formula(`IF(B${uniqueRow}=0,0,B${totalRow}/B${uniqueRow})`,metrics.total?metrics.memberships/metrics.total:0)];
    const lastDetail=Math.max(6,rows.length+5), statusCol=details.getColumn(columns.findIndex(col=>col.header==='סטטוס')+1).letter;
    summary.getRow(uniqueRow).values=['פניות ייחודיות',formula(`COUNTA('פרטי פניות'!A6:A${lastDetail})`,metrics.total)];
    summary.getRow(uniqueRow+1).values=['פניות פתוחות',formula(`COUNTIF('פרטי פניות'!${statusCol}6:${statusCol}${lastDetail},"פתוחה")`,metrics.open)];
    summary.getRow(uniqueRow+2).values=['פניות סגורות',formula(`COUNTIF('פרטי פניות'!${statusCol}6:${statusCol}${lastDetail},"סגורה")`,metrics.closed)];
    styleRows(summary,5,uniqueRow+2,5);summary.getColumn(2).numFmt='#,##0';summary.getColumn(3).numFmt=summary.getColumn(4).numFmt='0.0%';summary.getRow(totalRow).font={...body,bold:true};summary.autoFilter=`A5:E${Math.max(5,totalRow-1)}`;
    const table=(sheet,name,headers,values)=>{sheet.addTable({name,ref:'A5',headerRow:true,totalsRow:false,style:{theme:'TableStyleLight9',showRowStripes:true},columns:headers.map(name=>({name,filterButton:true})),rows:values.length?values:[headers.map(()=>null)]});styleRows(sheet,5,Math.max(6,values.length+5),headers.length);sheet.pageSetup.printTitlesRow='1:5';sheet.pageSetup.printArea=`A1:${sheet.getColumn(headers.length).letter}${Math.max(6,values.length+5)}`;};
    banner(details,`A1:${detailLast}2`,'TAMAR | פרטי פניות',{size:18,background:NAVY,white:true,bold:true,height:32});
    banner(details,`A3:${detailLast}3`,link('לוח בקרה',1,`${metrics.total} פניות ייחודיות · שורה אחת לכל פנייה · חזרה ללוח הבקרה`));
    banner(details,`A4:${detailLast}4`,'כל העמודים · שעון ישראל · טקסט ארוך נשמר גם בעמודות המשך · ניתן לסנן לפי כל שדה וקטגוריה');
    table(details,'TamarInquiries',columns.map(col=>col.header),rows.map((_,i)=>columns.map(col=>col.values[i])));
    columns.forEach((col,i)=>{const c=details.getColumn(i+1);if(col.format)c.numFmt=col.format;if(col.ltr)c.eachCell(cell=>{cell.alignment={...center,readingOrder:cell.row>5?'ltr':'rtl'};});});
    const priorityCol=columns.findIndex(col=>col.header==='דחיפות')+1;
    rows.forEach((row,i)=>{if(/^#[\da-f]{6}$/i.test(row.color))details.getCell(i+6,priorityCol).font={...body,bold:true,color:{argb:row.color.slice(1)}};details.getCell(`${statusCol}${i+6}`).font={...body,bold:true,color:{argb:row.status==='closed'?'16724A':'1D4ED8'}};});
    banner(membership,'A1:G2','פניות לפי קטגוריה ותקופה',{size:18,background:NAVY,white:true,bold:true,height:32});
    banner(membership,'A3:G3',link('סיכום',5,'חזרה לסיכום התרשים'));banner(membership,'A4:G4','טבלת שיוכים: פנייה עשויה להופיע כאן בכמה קטגוריות. בפרטי פניות היא מופיעה פעם אחת. סננו לפי שדה וערך.',{height:42});
    table(membership,'TamarMemberships',['שדה / מקור','קטגוריה / ערך','תקופה','מספר פנייה','נושא','סטטוס','קישור לפרטים'],memberRows);membership.getColumn(4).numFmt='@';
    banner(categorySummary,'A1:F2','סיכום לפי שדות וקטגוריות החדר',{size:18,background:NAVY,white:true,bold:true,height:32});
    banner(categorySummary,'A3:F3',link('לוח בקרה',1,'חזרה ללוח הבקרה'));banner(categorySummary,'A4:F4','כל שדה מחושב בנפרד. אין לסכום שורות משדות שונים או את שורות כל התקופות יחד עם פירוט התקופות.',{height:42});
    table(categorySummary,'TamarCategories',['שדה קטגוריה והיררכיה','ערך הקטגוריה','תקופה','פניות ייחודיות','אחוז מכל הפניות','קישור לפירוט'],categoryRows);categorySummary.getColumn(5).numFmt='0.0%';
    summary.pageSetup.printTitlesRow='1:5';summary.pageSetup.printArea=`A1:E${uniqueRow+2}`;dashboard.pageSetup.printArea=`A1:${dashboard.getColumn(chartColumns).letter}${legendRow+categories.length}`;
    return addNativeChart(await workbook.xlsx.writeBuffer(),{type:snapshot.source.type,title:snapshot.source.title.includes(snapshot.source.categoryLabel) ? snapshot.source.title : `${snapshot.source.title} — ${snapshot.source.categoryLabel}`,categoryAxisTitle:snapshot.source.categoryLabel,valueAxisTitle:'מספר פניות',stacking:snapshot.source.stacking,categories:categories.map(g=>g.label),colors:categories.map(g=>g.color),categoryFormula:`'סיכום'!$A$6:$A$${Math.max(6,totalRow-1)}`,series:[{name:'מספר פניות',nameFormula:"'סיכום'!$B$5",valueFormula:`'סיכום'!$B$6:$B$${Math.max(6,totalRow-1)}`,values:categories.map(g=>g.count)}]},{startRow:13,endRow:chartEnd,endColumn:chartColumns});
}

export async function downloadDashboardWorkbook(snapshot, isAuthorized = () => true) {
    const bytes = await buildDashboardWorkbook(snapshot);
    if (!isAuthorized()) throw new Error('ההרשאה או החדר השתנו במהלך הכנת הדוח. יש לייצא מחדש.');
    const blob = new Blob([bytes], { type: XLSX_MIME });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `TAMAR_${snapshot.source.type === 'doughnut' || snapshot.source.type === 'pie' ? 'התפלגות' : 'תקופה'}_${snapshot.exportedAt.slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
