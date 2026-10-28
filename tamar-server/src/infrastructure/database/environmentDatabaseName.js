'use strict';

const PREFIX = 'tamar_env_';
const MAX_BYTES = 63; // MongoDB requires fewer than 64 UTF-8 bytes, including on Windows.
const SUFFIX_LENGTHS = Object.freeze([8, 12, 16, 24]);
const validId = id => /^[a-f0-9]{24}$/.test(String(id || '').toLowerCase());

function sanitizeEnvironmentName(name) {
    return String(name ?? '').normalize('NFKC').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'סביבה';
}

// Creation only. Once reserved, the registry mapping is the authoritative route.
function environmentDatabaseName(id, name, { suffixLength = 8 } = {}) {
    if (!validId(id)) throw Object.assign(new Error('Invalid Environment identity'), { code: 'INVALID_ENVIRONMENT_ID' });
    if (!SUFFIX_LENGTHS.includes(suffixLength)) throw new Error('Invalid Environment ID suffix length');
    const suffix = '_' + String(id).toLowerCase().slice(0, suffixLength);
    const budget = MAX_BYTES - Buffer.byteLength(PREFIX + suffix, 'utf8');
    let component = '';
    for (const character of sanitizeEnvironmentName(name)) {
        if (Buffer.byteLength(component + character, 'utf8') > budget) break;
        component += character;
    }
    return PREFIX + component.replace(/_+$/g, '') + suffix;
}

function isEnvironmentDatabaseName(name, id) {
    if (typeof name !== 'string' || Buffer.byteLength(name, 'utf8') > MAX_BYTES
        || !/^tamar_env_[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)*_(?:[a-f0-9]{8}|[a-f0-9]{12}|[a-f0-9]{16}|[a-f0-9]{24})$/u.test(name)) return false;
    if (id === undefined) return true;
    if (!validId(id)) return false;
    const suffix = name.slice(name.lastIndexOf('_') + 1);
    return suffix === String(id).toLowerCase().slice(0, suffix.length);
}

// Stable allocation for bulk migrations, independent of source cursor order.
function allocateEnvironmentDatabaseNames(environments, createName = environmentDatabaseName) {
    const names = new Map(), used = new Set();
    for (const row of [...environments].sort((a, b) => String(a._id).localeCompare(String(b._id)))) {
        const name = SUFFIX_LENGTHS.map(suffixLength => createName(row._id, row.name, { suffixLength })).find(candidate => !used.has(candidate));
        if (!name || names.has(String(row._id))) throw new Error('Duplicate Environment identity');
        used.add(name); names.set(String(row._id), name);
    }
    return names;
}

module.exports = { environmentDatabaseName, sanitizeEnvironmentName, isEnvironmentDatabaseName, allocateEnvironmentDatabaseNames, MAX_BYTES, PREFIX, SUFFIX_LENGTHS };
