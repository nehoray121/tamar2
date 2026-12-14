const fs = require('node:fs');
const path = require('node:path');
const defaultDirectory = path.resolve(__dirname, '../../../itzi-windows-directory.json');
const userIdFormat = /^[a-f0-9]{24}$/;
const personalNumberFormat = /^[A-Za-z0-9]{1,32}$/;
const codeFormat = /^[A-Za-z][A-Za-z0-9-]{0,19}$/;
const isSid = value => typeof value === 'string'
    && /^S-1-5-21-(?:0|[1-9][0-9]{0,9})(?:-(?:0|[1-9][0-9]{0,9})){3}$/.test(value)
    && value.split('-').slice(4).every(part => Number(part) <= 0xffffffff);
const objectWithKeys = (value, keys) => Boolean(value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).every(key => keys.includes(key)));

function validateDirectory(input) {
    if (!objectWithKeys(input, ['version', 'accounts']) || input.version !== 1 || !Array.isArray(input.accounts)) {
        throw Error('Expected a version 1 directory with an accounts array');
    }
    const sids = new Set(), users = new Set(), numbers = new Set(), codes = new Set();
    for (const [index, entry] of input.accounts.entries()) {
        const location = `accounts[${index}]`;
        if (!objectWithKeys(entry, ['sid', 'userId', 'personalNumber', 'technicianCode', 'catalog'])) throw Error(`${location}: invalid fields`);
        if (!isSid(entry.sid) || sids.has(entry.sid)) throw Error(`${location}: invalid or duplicate SID`);
        if (typeof entry.userId !== 'string' || !userIdFormat.test(entry.userId) || users.has(entry.userId)) throw Error(`${location}: invalid or duplicate Tamar user ID`);
        if (typeof entry.personalNumber !== 'string' || !personalNumberFormat.test(entry.personalNumber) || numbers.has(entry.personalNumber)) throw Error(`${location}: invalid or duplicate personal number`);
        if (entry.catalog !== undefined && typeof entry.catalog !== 'boolean') throw Error(`${location}: invalid catalog grant`);
        const code = entry.technicianCode;
        if (code !== undefined && (typeof code !== 'string' || !codeFormat.test(code) || codes.has(code.toUpperCase()))) throw Error(`${location}: invalid or duplicate technician code`);
        sids.add(entry.sid);
        users.add(entry.userId);
        numbers.add(entry.personalNumber);
        if (code) codes.add(code.toUpperCase());
    }
    return input.accounts;
}

function readDirectory() {
    try {
        const file = process.env.ITZI_WINDOWS_DIRECTORY_PATH ?? defaultDirectory;
        if (!path.isAbsolute(file)) throw Error('An absolute directory file path is required');
        return validateDirectory(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
        const v = require('./validation.js');
        v.fail(503, 'ITZI_DIRECTORY_UNAVAILABLE', 'The Windows account directory is unavailable');
    }
}

async function resolveWindowsUser(sid, session, directory = readDirectory()) {
    const User = require('../users/models/User.js');
    const v = require('./validation.js');
    const entry = directory.find(account => account.sid === sid);
    if (!entry) v.fail(403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED', 'The Windows account has no approved Tamar identity');
    const user = await User.findOne({ _id: entry.userId, personalNumber: entry.personalNumber, isActive: true })
        .session(session || null).lean();
    if (!user) v.fail(403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED', 'The Windows account has no active matching Tamar identity');
    return { entry, user };
}

async function resolveStaffNumber(number, session) {
    const User = require('../users/models/User.js');
    const v = require('./validation.js');
    if (typeof number !== 'string' || !personalNumberFormat.test(number)) {
        v.fail(403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED', 'The Windows account has no active matching Tamar identity');
    }
    const matches = await User.find({ personalNumber: new RegExp('^' + number + '$', 'i'), isActive: true })
        .select('+personalNumber').session(session || null).limit(2).maxTimeMS(5000).lean();
    if (matches.length !== 1) v.fail(403, 'ITZI_WINDOWS_ACCOUNT_NOT_MAPPED', 'The Windows account has no unique active Tamar identity');
    return matches[0];
}

const windowsOwnerKeys = context => [context.windowsOwnerKey, context.legacyWindowsOwnerKey].filter(Boolean);

module.exports = { readDirectory, resolveWindowsUser, resolveStaffNumber, validateDirectory, isSid, personalNumberFormat, userIdFormat, windowsOwnerKeys };
