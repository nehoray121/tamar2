import JSZip from 'jszip';

// ExcelJS 4.4 has no chart writer. This small, isolated OOXML adapter adds
// editable DrawingML charts AFTER ExcelJS has serialized the worksheets.
// See docs/dashboard-excel-export.md for the format contract and verification.
const NS = 'http://schemas.openxmlformats.org';
const xml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const colors = ['2563EB', '10B981', 'F59E0B', 'EF4444', '8B5CF6', '0891B2', 'EC4899', '64748B'];
const color = (value, index) => /^#?[\da-f]{6}$/i.test(value || '') ? value.replace('#', '') : colors[index % colors.length];
const textStyle = (size = 1100, rotation = 0) => `<c:txPr><a:bodyPr rot="${rotation}"/><a:lstStyle/><a:p><a:pPr rtl="1"><a:defRPr sz="${size}"><a:solidFill><a:srgbClr val="24364B"/></a:solidFill><a:latin typeface="Arial"/><a:cs typeface="Arial"/></a:defRPr></a:pPr><a:endParaRPr lang="he-IL"/></a:p></c:txPr>`;
const cache = (values, numeric) => `<c:${numeric ? 'numCache' : 'strCache'}>${numeric ? '<c:formatCode>0</c:formatCode>' : ''}<c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`).join('')}</c:${numeric ? 'numCache' : 'strCache'}>`;
const reference = (formula, values, numeric = false) => `<c:${numeric ? 'numRef' : 'strRef'}><c:f>${xml(formula)}</c:f>${cache(values, numeric)}</c:${numeric ? 'numRef' : 'strRef'}>`;

export function chartXml({ type, title, categories, series, categoryFormula, colors: pointColors = [], stacking = 'clustered', categoryAxisTitle = 'קטגוריה', valueAxisTitle = 'מספר פניות' }) {
    if (!['pie', 'doughnut', 'column', 'bar', 'line'].includes(type)) throw new Error('סוג התרשים אינו נתמך בייצוא.');
    if (!['clustered', 'stacked', 'percentStacked'].includes(stacking)) throw new Error('סוג ערימת התרשים אינו נתמך.');
    const circular = type === 'pie' || type === 'doughnut';
    const coloredPoints = circular || (['column', 'bar'].includes(type) && pointColors.some(value => /^#[\da-f]{6}$/i.test(value || '')));
    const axisTitle = value => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="he-IL" sz="1100"/><a:t>${xml(value)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
    const maxValue = Math.max(1, ...categories.map((_,index) => stacking === 'stacked' ? series.reduce((sum,s) => sum + (s.values[index] || 0),0) : Math.max(0,...series.map(s => s.values[index] || 0))));
    const rawStep = maxValue / 6, magnitude = 10 ** Math.floor(Math.log10(Math.max(1, rawStep)));
    const majorUnit = Math.max(1, [1,2,5,10].find(step => step * magnitude >= rawStep) * magnitude);
    const axisMaximum = Math.max(1, (Math.floor(maxValue / majorUnit) + 1) * majorUnit);
    if (type === 'pie' && series.length !== 1) throw new Error('תרשים עוגה דורש סדרת נתונים אחת.');
    const serializedSeries = series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${reference(s.nameFormula, [s.name])}</c:tx><c:spPr><a:solidFill><a:srgbClr val="${color(s.color, i)}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${color(s.color, i)}"/></a:solidFill></a:ln></c:spPr>${coloredPoints ? categories.map((_, j) => `<c:dPt><c:idx val="${j}"/><c:spPr><a:solidFill><a:srgbClr val="${color(pointColors[j], j)}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('') : ''}<c:cat>${reference(categoryFormula, categories)}</c:cat><c:val>${reference(s.valueFormula, s.values, true)}</c:val></c:ser>`).join('');
    // Dense charts keep every point; a complete, readable keyed legend is also
    // placed in worksheet cells beneath the chart, without shortening labels.
    const labels = `<c:dLbls><c:numFmt formatCode="${circular ? '0.0%' : '0'}" sourceLinked="0"/>${textStyle()}<c:showLegendKey val="0"/><c:showVal val="${!circular && categories.length <= 24 ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${circular && categories.length <= 12 ? 1 : 0}"/><c:showLeaderLines val="1"/></c:dLbls>`;
    const axisIds = '<c:axId val="100001"/><c:axId val="100002"/>';
    let plot;
    if (circular) {
        const tag = type === 'pie' ? 'pieChart' : 'doughnutChart';
        plot = `<c:${tag}><c:varyColors val="1"/>${serializedSeries}${labels}<c:firstSliceAng val="270"/>${type === 'doughnut' ? '<c:holeSize val="60"/>' : ''}</c:${tag}>`;
    } else if (type === 'line') {
        plot = `<c:lineChart><c:grouping val="${stacking === 'clustered' ? 'standard' : stacking}"/><c:varyColors val="0"/>${serializedSeries}${labels}<c:marker val="1"/>${axisIds}</c:lineChart>`;
    } else {
        plot = `<c:barChart><c:barDir val="${type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${stacking}"/><c:varyColors val="0"/>${serializedSeries}${labels}<c:gapWidth val="${categories.length === 1 ? 500 : 65}"/><c:overlap val="${stacking === 'clustered' ? 0 : 100}"/>${axisIds}</c:barChart>`;
    }
    if (!circular) {
        plot += `<c:catAx><c:axId val="100001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'l' : 'b'}"/>${axisTitle(categoryAxisTitle)}<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${textStyle(1000, type === 'column' && categories.length > 8 ? -2700000 : 0)}<c:crossAx val="100002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:tickLblSkip val="1"/><c:tickMarkSkip val="1"/></c:catAx><c:valAx><c:axId val="100002"/><c:scaling><c:orientation val="minMax"/><c:max val="${stacking === 'percentStacked' ? 1 : axisMaximum}"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="${type === 'bar' ? 'b' : 'l'}"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="DCE4EE"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>${axisTitle(valueAxisTitle)}<c:numFmt formatCode="${stacking === 'percentStacked' ? '0%' : '0'}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${textStyle()}<c:crossAx val="100001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/><c:majorUnit val="${stacking === 'percentStacked' ? 0.2 : majorUnit}"/></c:valAx>`;
    }
    return `${header}<c:chartSpace xmlns:c="${NS}/drawingml/2006/chart" xmlns:a="${NS}/drawingml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><c:date1904 val="0"/><c:lang val="he-IL"/><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr rtl="1" algn="ctr"/><a:r><a:rPr lang="he-IL" sz="1600" b="1"><a:latin typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${xml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea>${categories.length === 1 && type === 'column' ? '<c:layout><c:manualLayout><c:layoutTarget val="inner"/><c:xMode val="edge"/><c:yMode val="edge"/><c:wMode val="factor"/><c:hMode val="factor"/><c:x val="0.3"/><c:y val="0.15"/><c:w val="0.4"/><c:h val="0.65"/></c:manualLayout></c:layout>' : '<c:layout/>'}${plot}</c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/>${textStyle()}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/><c:showDLblsOverMax val="0"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>${textStyle()}</c:chartSpace>`;
}

export async function addNativeChart(buffer, chart, { startRow = 13, endRow = 37, endColumn = 12 } = {}) {
    const zip = await JSZip.loadAsync(buffer);
    const sheetPath = 'xl/worksheets/sheet1.xml';
    const relPath = 'xl/worksheets/_rels/sheet1.xml.rels';
    const sheet = await zip.file(sheetPath).async('string');
    if (sheet.includes('<drawing ') || zip.file('xl/charts/chart1.xml')) throw new Error('Unexpected existing chart in dashboard template');
    const relationship = `<Relationship Id="rIdDashboardChart" Type="${NS}/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>`;
    const rel = zip.file(relPath) ? await zip.file(relPath).async('string') : `${header}<Relationships xmlns="${NS}/package/2006/relationships"></Relationships>`;
    zip.file(relPath, rel.replace('</Relationships>', relationship + '</Relationships>'));
    zip.file(sheetPath, sheet.replace('</worksheet>', '<drawing r:id="rIdDashboardChart"/></worksheet>'));
    zip.file('xl/charts/chart1.xml', chartXml(chart));
    zip.file('xl/drawings/_rels/drawing1.xml.rels', `${header}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>`);
    zip.file('xl/drawings/drawing1.xml', `${header}<xdr:wsDr xmlns:xdr="${NS}/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS}/drawingml/2006/main"><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${startRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${endColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${endRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="תרשים TAMAR"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS}/drawingml/2006/chart"><c:chart xmlns:c="${NS}/drawingml/2006/chart" xmlns:r="${NS}/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`);
    const types = await zip.file('[Content_Types].xml').async('string');
    zip.file('[Content_Types].xml', types.replace('</Types>', '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'));
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
