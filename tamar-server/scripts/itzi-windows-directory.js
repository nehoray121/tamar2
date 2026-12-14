'use strict';
const fs = require('node:fs/promises');
const { isDeepStrictEqual } = require('node:util');
const { validateDirectory, isSid, personalNumberFormat, userIdFormat } = require('../src/modules/itzi/windowsDirectory.js');

function objectWithKeys(value, keys) {
    return value && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).every(key => keys.includes(key));
}

function rows(snapshot, key) {
    if (!objectWithKeys(snapshot, ['version', key]) || snapshot.version !== 1 || !Array.isArray(snapshot[key])) {
        throw Error('Expected a version 1 snapshot with a ' + key + ' array');
    }
    return snapshot[key];
}

function buildDirectory(ad, tamar) {
    const users = new Map(), ids = new Set();
    for (const [index, user] of rows(tamar, 'users').entries()) {
        if (!objectWithKeys(user, ['userId', 'personalNumber', 'isActive'])
            || typeof user.userId !== 'string' || !userIdFormat.test(user.userId) || ids.has(user.userId)
            || typeof user.personalNumber !== 'string' || !personalNumberFormat.test(user.personalNumber)
            || users.has(user.personalNumber) || typeof user.isActive !== 'boolean') {
            throw Error('users[' + index + ']: invalid or conflicting Tamar account');
        }
        users.set(user.personalNumber, user);
        ids.add(user.userId);
    }
    const sids = new Set(), numbers = new Set(), accounts = [];
    for (const [index, entry] of rows(ad, 'accounts').entries()) {
        const label = 'accounts[' + index + ']';
        if (!objectWithKeys(entry, ['sid', 'personalNumber', 'enabled', 'technicianCode', 'catalog'])
            || !isSid(entry.sid) || sids.has(entry.sid) || typeof entry.enabled !== 'boolean'
            || typeof entry.personalNumber !== 'string' || !personalNumberFormat.test(entry.personalNumber)
            || numbers.has(entry.personalNumber)) {
            throw Error(label + ': invalid or conflicting AD account');
        }
        sids.add(entry.sid);
        numbers.add(entry.personalNumber);
        if (!entry.enabled) continue;
        const user = users.get(entry.personalNumber);
        if (!user?.isActive) throw Error(label + ': no matching active account in the Tamar export');
        const { sid, personalNumber, technicianCode, catalog } = entry;
        accounts.push({ sid, userId: user.userId, personalNumber,
            ...(technicianCode === undefined ? {} : { technicianCode }), ...(catalog === undefined ? {} : { catalog }) });
    }
    accounts.sort((a, b) => a.sid.localeCompare(b.sid));
    const directory = { version: 1, accounts };
    validateDirectory(directory);
    return directory;
}

async function readJson(file, label) {
    try { return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
    catch { throw Error('Unable to read the ' + label + ' JSON file'); }
}

async function run(args) {
    const [action, mapFile, adFile, tamarFile] = args;
    const withSnapshots = args.length === 4 && ['verify', 'build'].includes(action);
    if (!withSnapshots && !(args.length === 2 && action === 'verify')) {
        throw Error('Use verify <map.json> [<approved-ad.json> <approved-tamar.json>] or build <new-map.json> <approved-ad.json> <approved-tamar.json>');
    }
    const expected = withSnapshots ? buildDirectory(await readJson(adFile, 'AD export'), await readJson(tamarFile, 'Tamar export')) : null;
    if (action === 'build') {
        try { await fs.writeFile(mapFile, JSON.stringify(expected, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
        catch { throw Error('The output must be a new writable file in a protected staging directory'); }
        console.log('Staged ' + expected.accounts.length + ' approved mappings');
        return;
    }
    const actual = validateDirectory(await readJson(mapFile, 'directory'));
    if (expected && !isDeepStrictEqual([...actual].sort((a, b) => a.sid.localeCompare(b.sid)), expected.accounts)) {
        throw Error('The directory differs from the approved snapshots');
    }
    console.log('Verified ' + actual.length + ' mappings' + (expected ? ' against the approved snapshots' : ' for schema and uniqueness'));
}

if (require.main === module) run(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
module.exports = { buildDirectory };
