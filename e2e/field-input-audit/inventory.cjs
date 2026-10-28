// Static discovery complements (and does not claim to replace) browser coverage.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parse } = require('@babel/parser');
const files = execFileSync('rg', ['--files', 'tamar-front/src'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(file => /\.jsx$/.test(file) && !file.includes('__tests__'));
const control = /^(input|textarea|select|Input|Select|TextInput|TextField|Checkbox|CheckboxGroup|Toggle|ToggleSwitch|Switch|SearchInput|FilterSelect|CompactSelect|PersonalNumberSearchInput|InputControl|Control|DynamicField|InquiryFormField|SlaFilter|DateInput|RadioGroup)$/;
const rows = [];
for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const tree = parse(source, { sourceType: 'module', plugins: ['jsx'] });
    const snippet = node => node ? source.slice(node.start, node.end).replace(/\s+/g, ' ') : '';
    function walk(node, owner = 'module') {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'FunctionDeclaration') owner = node.id?.name || owner;
        if (node.type === 'VariableDeclarator' && /FunctionExpression/.test(node.init?.type || '')) owner = node.id?.name || owner;
        if (node.type === 'JSXOpeningElement') {
            const tag = snippet(node.name);
            const attributes = Object.fromEntries(node.attributes.filter(a => a.type === 'JSXAttribute').map(a => [a.name.name, a.value ? snippet(a.value) : 'true']));
            const interaction = /tab|checkbox|radio|switch|combobox/.test(attributes.role || '') || /set|toggle|select|update/i.test(attributes.onClick || '');
            if (control.test(tag) || tag === 'button' && interaction) rows.push({ file: file.replaceAll('\\', '/'), line: node.loc.start.line, owner, tag, attributes: Object.fromEntries(Object.entries(attributes).filter(([key]) => !['className', 'style'].includes(key))), spreads: node.attributes.filter(a => a.type === 'JSXSpreadAttribute').map(a => snippet(a.argument)) });
        }
        for (const [key, value] of Object.entries(node)) {
            if (['loc', 'start', 'end'].includes(key)) continue;
            if (Array.isArray(value)) value.forEach(child => walk(child, owner));
            else if (value && typeof value === 'object') walk(value, owner);
        }
    }
    walk(tree);
}
const target = 'artifacts/field-input-audit';
fs.writeFileSync(path.join(target, 'input-inventory.json'), JSON.stringify(rows, null, 2));
const escape = text => String(text).replaceAll('|', '\\|').replaceAll('`', "'");
let md = '# מצאי בקרי קלט לפי המקור הפעיל\n\nנוצר באמצעות AST; כולל בקרי בחירה מבוססי כפתורים ורכיבים משותפים. זהו מצאי סטטי, לא אישור בדיקת דפדפן. חוזי השדות וסטטוס האימות מפורטים בדוח הראשי. שורות הפניה נכונות לזמן ההפקה.\n\n';
for (const file of [...new Set(rows.map(row => row.file))]) {
    md += `## ${file}\n\n| שורה / בעל מצב | בקרה | זהות, ערך, ולידציה ואירועים במקור |\n|---|---|---|\n`;
    for (const row of rows.filter(row => row.file === file)) md += `| ${row.line} ${row.owner} | ${row.tag} | ${escape(JSON.stringify({ ...row.attributes, ...(row.spreads.length ? { inherited: row.spreads } : {}) }))} |\n`;
    md += '\n';
}
fs.writeFileSync(path.join(target, 'input-inventory.md'), md);
console.log(JSON.stringify({ filesScanned: files.length, filesWithControls: new Set(rows.map(row => row.file)).size, controlDeclarations: rows.length }));
