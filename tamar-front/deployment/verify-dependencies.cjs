'use strict';
const fs = require('node:fs');
const path = require('node:path');

const rootArgument = process.argv[2];
const treeArgument = process.argv[3];
const root = path.resolve(rootArgument || path.join(__dirname, '..'));
const tree = path.resolve(treeArgument || root);
const read = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
const lock = read(path.join(root, 'package-lock.json'));
const manifest = read(path.join(root, 'package.json'));
const problems = [];
const expected = new Set();
const optionalPeersAbsent = [];
let matched = 0;

function compatible(selectors, actual) {
    return !selectors || (!selectors.includes('!' + actual) &&
        (selectors.every(value => value.startsWith('!')) || selectors.includes(actual)));
}

function verifyPackage(relative, entry) {
    const location = path.join(tree, relative);
    if (!fs.existsSync(location)) {
        if (entry.optional && entry.peer) optionalPeersAbsent.push({ path: relative, version: entry.version });
        else problems.push({ path: relative, expected: entry.version, actual: 'missing' });
        return;
    }
    if (fs.lstatSync(location).isSymbolicLink() || !fs.realpathSync(location).startsWith(fs.realpathSync(tree) + path.sep)) {
        problems.push({ path: relative, actual: 'linked dependency' });
        return;
    }
    try {
        const installed = read(path.join(location, 'package.json'));
        if (installed.version !== entry.version || (entry.name && installed.name !== entry.name)) {
            problems.push({ path: relative, expected: entry.version, actual: installed.version });
        } else matched++;
    } catch {
        problems.push({ path: relative, expected: entry.version, actual: 'package.json missing or unreadable' });
    }
}

for (const name of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const declared = manifest[name] || {};
    const locked = lock.packages[''][name] || {};
    for (const key of new Set([...Object.keys(declared), ...Object.keys(locked)])) {
        if (declared[key] !== locked[key]) problems.push({ path: key, expected: locked[key], actual: declared[key] });
    }
}
for (const [relative, entry] of Object.entries(lock.packages)) {
    if (!relative) continue;
    expected.add(relative);
    if (!compatible(entry.os, process.platform) || !compatible(entry.cpu, process.arch)) continue;
    verifyPackage(relative, entry);
}

function listTree(relative) {
    const directory = path.join(tree, relative);
    if (!fs.existsSync(directory)) return;
    if (fs.lstatSync(directory).isSymbolicLink()) {
        problems.push({ path: relative, actual: 'linked node_modules' });
        return;
    }
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
        if (item.name.startsWith('.')) continue;
        if (!item.isDirectory() && !item.isSymbolicLink()) continue;
        const child = relative + '/' + item.name;
        if (item.name.startsWith('@') && item.isDirectory()) {
            listTree(child);
            continue;
        }
        if (!expected.has(child)) problems.push({ path: child, actual: 'extra package' });
        if (item.isDirectory()) listTree(child + '/node_modules');
    }
}
listTree('node_modules');
if (process.versions.node !== '20.11.1') {
    problems.push({ path: 'node', expected: '20.11.1', actual: process.versions.node });
}
console.log(JSON.stringify({ status: problems.length ? 'MISMATCH' : 'MATCH', component: manifest.name,
    node: process.versions.node, platform: process.platform, architecture: process.arch, matched, optionalPeersAbsent, problems }, null, 2));
process.exitCode = problems.length ? 1 : 0;
