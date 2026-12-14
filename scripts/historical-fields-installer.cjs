// Embedded into the standalone PS1 by package-historical-fields.cjs.
// AST edits own only the validation blocks and field presentation added here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const [project, payloadFile, restoreFrom] = process.argv.slice(2);
const root = fs.realpathSync(project), payload = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(4).toString('hex');
const backups = path.join(root, '.tamar-historical-required-backups');
fs.mkdirSync(backups, { recursive: true });
const logPath = path.join(backups, stamp + '.log');
const log = message => { const line = new Date().toISOString() + ' ' + message; fs.appendFileSync(logPath, line + '\n'); console.log(line); };
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const safePath = (base, relative) => {
    const resolved = path.resolve(base, relative);
    if (!resolved.startsWith(path.resolve(base) + path.sep)) throw Error('Path escapes project: ' + relative);
    let parent = path.dirname(resolved);
    while (!fs.existsSync(parent)) parent = path.dirname(parent);
    if (!(fs.realpathSync(parent) + path.sep).startsWith(fs.realpathSync(base) + path.sep)) throw Error('Reparse point escapes project: ' + relative);
    if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) throw Error('Refusing linked target: ' + relative);
    return resolved;
};
const atomicWrite = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = file + '.historical-' + stamp + '.tmp';
    fs.writeFileSync(temporary, content, { flag: 'wx' });
    try { fs.renameSync(temporary, file); } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
};
function restore(directory) {
    directory = fs.realpathSync(directory);
    if (!directory.startsWith(fs.realpathSync(backups) + path.sep)) throw Error('Backup must belong to this project');
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json')));
    if (manifest.root !== root || manifest.version !== 1) throw Error('Backup root/version mismatch');
    // Preflight the entire restoration before touching any file.
    const changes = manifest.files.map(entry => {
        const target = safePath(root, entry.path);
        const current = fs.existsSync(target) ? hash(fs.readFileSync(target)) : null;
        if (![entry.afterHash, entry.beforeHash].includes(current)) throw Error('File changed since installation; preserving it: ' + entry.path);
        let content;
        if (entry.existed) {
            content = fs.readFileSync(safePath(directory, entry.backup));
            if (hash(content) !== entry.beforeHash) throw Error('Backup checksum mismatch: ' + entry.path);
        }
        return { entry, target, content };
    });
    for (const { entry, target, content } of changes.reverse()) {
        if (entry.existed) atomicWrite(target, content);
        else if (fs.existsSync(target)) fs.unlinkSync(target);
        log('RESTORED ' + entry.path);
    }
    log('RESTORE_OK ' + directory);
}

function discover(name, marker) {
    const candidates = [root, ...fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()
        && !e.name.startsWith('.') && !['node_modules', 'artifacts'].includes(e.name)).map(e => path.join(root, e.name))];
    const matches = candidates.filter(dir => {
        try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))).name === name && fs.existsSync(path.join(dir, marker)); } catch { return false; }
    });
    if (matches.length !== 1) throw Error('Unknown or ambiguous project structure for ' + name);
    return matches[0];
}

function main() {
    log('START ' + root + ' Node ' + process.version);
    if (restoreFrom) return restore(restoreFrom);
    const front = discover('tamar-react-app', 'src/pages/TicketListPage/TicketModal.jsx');
    const server = discover('tamar-server', 'src/modules/tickets/services/TicketService.js');
    if (front === server) throw Error('Frontend and backend must be separate directories');
    log('STRUCTURE front=' + path.relative(root, front) + ' server=' + path.relative(root, server));
    const parser = require(path.join(front, 'node_modules/@babel/parser'));
    const parse = source => parser.parse(source, { sourceType: 'unambiguous', plugins: ['jsx'] });
    const all = (node, predicate, result = []) => {
        if (!node || typeof node !== 'object') return result;
        if (predicate(node)) result.push(node);
        for (const [key, value] of Object.entries(node)) {
            if (['loc', 'extra', 'comments', 'tokens'].includes(key)) continue;
            if (Array.isArray(value)) value.forEach(child => all(child, predicate, result));
            else if (value && typeof value === 'object') all(value, predicate, result);
        }
        return result;
    };
    const one = (nodes, label) => { if (nodes.length !== 1) throw Error(`Unknown structure: ${label} (${nodes.length} matches)`); return nodes[0]; };
    const variable = (tree, name) => one(all(tree, n => n.type === 'VariableDeclarator' && n.id?.name === name), 'variable ' + name);
    const declaration = (tree, name) => one(all(tree, n => n.type === 'VariableDeclaration' && n.declarations.some(d => d.id?.name === name)), 'declaration ' + name);
    const method = (tree, name) => one(all(tree, n => n.type === 'ClassMethod' && n.key.name === name), 'method ' + name);
    const property = (tree, name) => one(tree.properties.filter(p => p.key?.name === name), 'property ' + name);
    const text = (source, node) => source.slice(node.start, node.end);
    const contains = (source, node, token) => text(source, node).includes(token);
    const calls = (node, name) => all(node, n => n.type === 'CallExpression' && n.callee?.name === name).length > 0;
    const member = (node, object, name) => all(node, n => n.type === 'MemberExpression'
        && (object === 'this' ? n.object.type === 'ThisExpression' : n.object.name === object) && n.property.name === name).length > 0;
    const comparison = (node, name, value) => all(node, n => n.type === 'BinaryExpression' && n.operator === '==='
        && n.left.type === 'MemberExpression' && n.left.object.name === 'field' && n.left.property.name === name && n.right.value === value).length > 0;
    const planned = [];
    for (const [canonical, item] of Object.entries(payload.files)) {
        const base = canonical.startsWith('tamar-front/') ? front : server;
        const relative = canonical.slice(canonical.indexOf('/') + 1);
        const file = safePath(root, path.relative(root, path.join(base, relative)));
        const existed = fs.existsSync(file), original = existed ? fs.readFileSync(file) : null;
        const source = original?.toString('utf8') || '', desired = item.source;
        let output;
        if (item.kind === 'owned') {
            if (existed && source !== desired && !source.includes('Tamar historical field compatibility v1')) throw Error('Unrecognized existing compatibility file: ' + canonical);
            output = desired;
        } else {
            if (!existed) throw Error('Missing required source: ' + canonical);
            const tree = parse(source), target = parse(desired), edits = [];
            const nl = source.includes('\r\n') ? '\r\n' : '\n';
            const replace = (node, value) => edits.push({ start: node.start, end: node.end, value: value.replace(/\r?\n/g, nl) });
            const insert = (position, value) => replace({ start: position, end: position }, value);
            const replaceFunction = name => replace(one(all(tree, n => n.type === 'FunctionDeclaration' && n.id?.name === name), name),
                text(desired, one(all(target, n => n.type === 'FunctionDeclaration' && n.id?.name === name), name)));
            const addProperty = (object, targetObject, name, anchorName) => {
                const select = obj => obj.properties.filter(p => p.key?.name === name || (p.type === 'SpreadElement' && all(p, n => n.type === 'Identifier' && n.name === name).length));
                const wanted = text(desired, one(select(targetObject), name));
                const existing = select(object);
                if (existing.length) replace(one(existing, name), wanted);
                else insert(property(object, anchorName).end, ',\n    ' + wanted);
            };
            const imports = paths => {
                for (const importPath of paths) {
                    const wanted = one(target.program.body.filter(n => n.type === 'ImportDeclaration' && n.source.value === importPath), importPath);
                    const present = tree.program.body.filter(n => n.type === 'ImportDeclaration' && n.source.value === importPath).flatMap(n => n.specifiers);
                    const missing = wanted.specifiers.filter(s => !present.some(p => p.local.name === s.local.name && p.imported?.name === s.imported?.name));
                    if (missing.some(s => all(tree, n => n.type === 'ImportSpecifier' && n.local.name === s.local.name).length)) throw Error('Conflicting import binding');
                    if (missing.length) insert(0, `import { ${missing.map(s => s.imported.name).join(', ')} } from '${importPath}';\n`);
                }
            };
            if (item.kind === 'typed') {
                for (const name of ['validateTypedDefinitions', 'validateTypedValues', 'validateRoomTypedValues']) replaceFunction(name);
            } else if (item.kind === 'ticketService') {
                const create = method(tree, 'createWithinTransaction'), wantedCreate = method(target, 'createWithinTransaction');
                // Guard the shared command and authorization boundaries, including ITZ.
                for (const token of ['canCreate', 'resolveAccess', 'requires a transaction session']) if (!contains(source, create, token)) throw Error('Unknown creation authorization structure');
                const policy = all(create, n => n.type === 'VariableDeclaration' && n.declarations.some(d => d.id?.name === 'fieldValidationPolicy'));
                if (policy.length) replace(one(policy, 'fieldValidationPolicy'), text(desired, declaration(wantedCreate, 'fieldValidationPolicy')));
                else insert(declaration(create, 'fieldValues').start, text(desired, declaration(wantedCreate, 'fieldValidationPolicy')) + '\n            ');
                replace(declaration(create, 'fieldValues'), text(desired, declaration(wantedCreate, 'fieldValues')));
                addProperty(variable(create, 'ticket').init.argument.arguments[0], variable(wantedCreate, 'ticket').init.argument.arguments[0], 'fieldValidationPolicy', 'fieldValues');
                const update = method(tree, 'update'), wantedUpdate = method(target, 'update');
                for (const token of ['canEdit', 'canView', 'VERSION_CONFLICT', 'TICKET_NOT_OPEN']) if (!contains(source, update, token)) throw Error('Unknown update authorization structure');
                const validation = scope => one(all(scope, n => n.type === 'IfStatement' && member(n.test, 'this', 'validateFieldValues')), 'update validation block');
                replace(validation(update, source), text(desired, validation(wantedUpdate, desired)));
            } else if (item.kind === 'schema') {
                addProperty(variable(tree, 'ticketSchema').init.arguments[0], variable(target, 'ticketSchema').init.arguments[0], 'fieldValidationPolicy', 'fieldValues');
            } else if (item.kind === 'dto') {
                addProperty(variable(tree, 'toTicketDto').init.body, variable(target, 'toTicketDto').init.body, 'fieldValidationPolicy', 'fieldValues');
            } else if (item.kind === 'settings') {
                const save = method(tree, 'save'), wantedSave = method(target, 'save');
                const previous = save.body.body.filter(n => n.type === 'ExpressionStatement' && all(n, v => v.type === 'CallExpression' && v.callee?.property?.name === 'validateFieldSettingsValue').length);
                const value = text(desired, wantedSave.body.body[0]);
                if (previous.length) replace(one(previous, 'settings validation'), value);
                else insert(save.body.start + 1, '\n        ' + value);
            } else if (item.kind === 'frontTyped') replaceFunction('firstTypedFieldError');
            else if (item.kind === 'formField') {
                const fn = variable(tree, 'InquiryFormField').init.body, wantedFn = variable(target, 'InquiryFormField').init.body;
                const check = (body, predicate) => body.body.filter(n => n.type === 'IfStatement' && predicate(n.test));
                const historical = check(fn, n => member(n, 'field', 'historical')), wantedHistorical = one(check(wantedFn, n => member(n, 'field', 'historical')), 'historical presentation');
                if (historical.length) replace(one(historical, 'historical presentation'), text(desired, wantedHistorical));
                else insert(one(check(fn, n => comparison(n, 'id', 'customerEmail')), 'retired email boundary').end, '\n    ' + text(desired, wantedHistorical));
                replace(one(check(fn, n => comparison(n, 'type', 'checkboxes')), 'checkbox rendering'), text(desired, one(check(wantedFn, n => comparison(n, 'type', 'checkboxes')), 'checkbox rendering')));
                const select = body => one(all(body, n => n.type === 'JSXElement' && n.openingElement.name.name === 'select'), 'field select');
                const selected = select(fn), wantedSelected = select(wantedFn);
                const wantedOption = one(wantedSelected.children.filter(n => n.type === 'JSXExpressionContainer' && member(n, 'options', 'some')), 'historical option');
                const oldOption = selected.children.filter(n => n.type === 'JSXExpressionContainer' && member(n, 'options', 'some'));
                if (oldOption.length) replace(one(oldOption, 'historical option'), text(desired, wantedOption));
                else insert(one(selected.children.filter(n => n.type === 'JSXElement' && n.openingElement.name.name === 'option'), 'empty option').end, '\n                        ' + text(desired, wantedOption));
            } else if (item.kind === 'modal') {
                imports(['../../features/inquiries/domain/historicalFields.js', '../../features/inquiries/domain/fieldDependencies.js']);
                const layoutStatement = scope => one(all(scope, n => n.type === 'VariableDeclaration' && n.declarations.some(d => d.id.type === 'ObjectPattern' && calls(d.init, 'inquiryDetailLayout'))), 'ticket layout declaration');
                const originalLayout = layoutStatement(tree, source), wantedLayout = layoutStatement(target, desired);
                const names = ['editingValues', 'editingPriority', 'dependencyValues', 'layoutFields'];
                const installed = calls(originalLayout, 'ticketDetailLayout');
                if (installed) {
                    replace(originalLayout, text(desired, wantedLayout));
                    for (const name of names) replace(declaration(tree, name), text(desired, declaration(target, name)));
                } else {
                    if (names.some(name => all(tree, n => n.type === 'VariableDeclarator' && n.id?.name === name).length)) throw Error('Conflicting layout binding');
                    const group = [declaration(target, 'editingValues'), declaration(target, 'editingPriority'), wantedLayout,
                        declaration(target, 'dependencyValues'), declaration(target, 'layoutFields')];
                    replace(originalLayout, group.map(n => text(desired, n)).join('\n    '));
                }
                for (const name of ['renderFieldFooter', 'isFieldEditable']) {
                    const attribute = scope => one(all(scope, n => n.type === 'JSXAttribute' && n.name.name === name), name);
                    replace(attribute(tree), text(desired, attribute(target)));
                }
            } else if (item.kind === 'contractTest') {
                const callback = scope => one(all(scope, n => n.type === 'CallExpression' && n.callee.name === 'test' && n.arguments[0]?.value === 'unrelated historical updates keep old answers without requiring newly added fields'), 'historical contract test').arguments[1];
                replace(callback(tree), text(desired, callback(target)));
            } else if (item.kind === 'httpContractTest') {
                const titles = ['PATCH first field values on an empty ticket commits data and bounded history atomically', 'PATCH partial field values preserves existing customer data and commits bounded history atomically'];
                const entry = scope => one(all(scope, n => n.type === 'CallExpression' && n.callee.name === 'test' && titles.includes(n.arguments[0]?.value)), 'partial field HTTP test');
                replace(entry(tree), text(desired, entry(target)));
            } else throw Error('Unknown patch kind');
            edits.sort((a, b) => a.start - b.start || a.end - b.end);
            let cursor = 0; output = '';
            for (const edit of edits) {
                if (edit.start < cursor) throw Error('Overlapping structural edits: ' + canonical);
                output += source.slice(cursor, edit.start) + edit.value; cursor = edit.end;
            }
            output += source.slice(cursor);
        }
        parse(output); // Each planned correction must parse before ANY project file is written.
        if (output !== source) planned.push({ file, path: path.relative(root, file), original, output, existed });
        log((output === source ? 'UNCHANGED ' : 'PLANNED ') + canonical);
    }
    const directory = path.join(backups, stamp);
    fs.mkdirSync(directory);
    const manifest = { version: 1, root, createdAt: new Date().toISOString(), files: planned.map((entry, index) => ({
        path: entry.path, existed: entry.existed, backup: 'files/' + index + '.bak',
        beforeHash: entry.existed ? hash(entry.original) : null, afterHash: hash(entry.output)
    })) };
    for (let i = 0; i < planned.length; i++) if (planned[i].existed) {
        const destination = safePath(directory, manifest.files[i].backup);
        fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, planned[i].original, { flag: 'wx' });
    }
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2));
    log('BACKUP ' + directory);
    const run = (args, cwd = root) => {
        log('CHECK node ' + args.join(' '));
        const result = spawnSync(process.execPath, args, { cwd, env: { ...process.env, NODE_ENV: 'test' }, windowsHide: true, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
        fs.appendFileSync(logPath, (result.stdout || '') + (result.stderr || ''));
        if (result.error || result.status !== 0) throw Error('Verification failed: ' + args.join(' ') + '; ' + (result.error?.message || 'exit ' + result.status));
    };
    try {
        for (const entry of planned) {
            const now = fs.existsSync(entry.file) ? fs.readFileSync(entry.file) : null;
            if (hash(now || '') !== hash(entry.original || '')) throw Error('Source changed during install: ' + entry.path);
            atomicWrite(entry.file, entry.output);
            parse(fs.readFileSync(entry.file, 'utf8')); log('APPLIED_AND_PARSED ' + entry.path);
        }
        for (const entry of planned.filter(e => e.file.startsWith(server + path.sep) && e.file.endsWith('.js'))) run(['--check', entry.file]);
        run(['--test', path.join(server, 'tests/historical-required-fields.unit.test.cjs'), path.join(front, 'src/features/inquiries/__tests__/historicalFields.test.js')]);
        // Compile the actual changed JSX with the already installed Vite/esbuild dependency.
        const esbuild = require(path.join(front, 'node_modules/esbuild'));
        for (const relative of ['src/pages/TicketListPage/TicketModal.jsx', 'src/features/inquiries/layout/InquiryFormField.jsx']) {
            esbuild.transformSync(fs.readFileSync(path.join(front, relative), 'utf8'), { loader: 'jsx', format: 'esm', target: 'es2022' });
            log('JSX_COMPILED ' + relative);
        }
        log('SUCCESS changed=' + planned.length + ' backup=' + directory + ' log=' + logPath);
    } catch (error) {
        log('FAILURE ' + error.message);
        try { restore(directory); } catch (restoreError) { log('RESTORE_REQUIRES_REVIEW ' + restoreError.message); }
        throw error;
    }
}
const lockPath = path.join(root, '.tamar-historical-required.lock');
let lock;
try {
    lock = fs.openSync(lockPath, 'wx');
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    main();
} catch (error) { log('ERROR ' + error.stack); process.exitCode = 1; }
finally { if (lock !== undefined) { fs.closeSync(lock); fs.unlinkSync(lockPath); } }
