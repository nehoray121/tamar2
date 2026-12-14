'use strict';
// Tamar SLA V1. Pure functions: no database, timers, environment or network access.
const { createHash } = require('node:crypto');
const AppError = require('../../shared/errors/AppError.js');
const { TICKET_PRIORITY_VALUES } = require('../tickets/domain/constants.js');
const INTERVAL_MS = 300000;
const WARNING_MS = 6 * 60 * 60 * 1000;
// Dashboard attention is a separate, inclusive two-hour window. Global SLA states are unchanged.
const ATTENTION_MS = 2 * 60 * 60 * 1000;
const TIME_ZONE = 'Asia/Jerusalem';
const BASE_TIME = '08:00';
const FILTERS = Object.freeze(['all', 'within', 'near', 'breached', 'closed_met', 'closed_breached', 'missing', 'none', 'active']);
const INELIGIBLE = new Set(['status', 'treatment', 'closingDate', 'closedAt', 'closureSummary']);
const PRIORITY_LABELS = Object.freeze({ HIGH: 'גבוהה-1', CRITICAL: 'גבוהה-1', MEDIUM: 'בינונית-2', LOW: 'נמוכה-3' });
const DURATION_MS = Object.freeze({ minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 });
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso = value => {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
const asDate = value => { const result = iso(value); return result ? new Date(result) : null; };
function failure(message, code = 'SLA_POLICY_INVALID') {
    return new AppError({ statusCode: 400, code, message });
}
function exactKeys(object, keys, name) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) throw failure(`${name} must be an object`);
    if (Object.keys(object).some(key => !keys.includes(key))) throw failure(`${name} contains unsupported keys`);
}
function eligibleFields(settings) {
    const roomFields = (Array.isArray(settings?.fields) ? settings.fields : []).filter(field => (
        field && typeof field.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(field.id)
        && field.id !== 'priority' && ['date', 'select'].includes(field.type) && !INELIGIBLE.has(field.id)
        && field.active !== false && field.visible !== false
    )).map(field => ({
        id: field.id, name: String(field.name || field.id), type: field.type,
        options: field.type === 'select' && Array.isArray(field.options)
            ? [...new Set(field.options.filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))]
            : [],
        parentId: field.parentId || null,
        dependencyMap: field.parentId ? Object.fromEntries(Object.entries(field.dependencyMap || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, values]) => [key, Array.isArray(values) ? [...new Set(values.filter(value => typeof value === 'string'))].sort() : []])) : {}
    }));
    // This describes the existing top-level ticket property; it is never a room field.
    return [{ id: 'priority', name: 'דחיפות', type: 'select', source: 'system',
        options: [...TICKET_PRIORITY_VALUES], optionLabels: { ...PRIORITY_LABELS },
        parentId: null, dependencyMap: {} }, ...roomFields];
}
function upgradeLegacyPriorityPolicy(policy) {
    if (policy?.mode !== 'select' || policy.fieldId !== 'priority') return policy;
    const labels = [...new Set(Object.values(PRIORITY_LABELS))];
    const rows = policy.options;
    if (!Array.isArray(rows) || rows.length !== labels.length
        || labels.some(label => rows.filter(row => row.value === label).length !== 1)) return policy;
    // Old policies keyed by the three display labels gave HIGH and CRITICAL the same
    // duration. Preserve those targets while exposing the four actual stored values.
    return { ...policy, fieldName: 'דחיפות', options: TICKET_PRIORITY_VALUES.map(value => ({
        value, duration: { ...rows.find(row => row.value === PRIORITY_LABELS[value]).duration }
    })) };
}
function normalizeDuration(duration, mode) {
    exactKeys(duration, ['value', 'unit'], 'duration');
    const units = mode === 'date' ? ['days', 'weeks'] : Object.keys(DURATION_MS);
    if (!units.includes(duration.unit) || !Number.isSafeInteger(duration.value) || duration.value <= 0
        || duration.value * DURATION_MS[duration.unit] > 10 * 366 * 86400000) {
        throw failure('Duration must be a positive whole number, up to ten years; date fields use days or weeks');
    }
    return { value: duration.value, unit: duration.unit };
}
function normalizePolicy(input, settings) {
    exactKeys(input, ['mode', 'fieldId', 'duration', 'options'], 'policy');
    if (!['disabled', 'date', 'select'].includes(input.mode)) throw failure('Select exactly one SLA mode');
    if (input.mode === 'disabled') return { mode: 'disabled', fieldId: null, fieldName: null, duration: null, options: [], timeZone: TIME_ZONE, baseTime: BASE_TIME };
    const field = eligibleFields(settings).find(item => item.id === input.fieldId);
    if (!field || field.type !== input.mode) throw failure('SLA requires one active date or single-select field');
    const normalized = { mode: input.mode, fieldId: field.id, fieldName: field.name, duration: null, options: [], timeZone: TIME_ZONE, baseTime: BASE_TIME };
    normalized.dependency = field.parentId ? { parentId: field.parentId, map: field.dependencyMap } : null;
    if (input.mode === 'date') {
        if (input.options && (!Array.isArray(input.options) || input.options.length)) throw failure('A date SLA cannot contain an option mapping');
        normalized.duration = normalizeDuration(input.duration, 'date');
    } else {
        if (input.duration !== undefined && input.duration !== null) throw failure('A select SLA needs one duration per option');
        if (!field.options.length || !Array.isArray(input.options) || input.options.length !== field.options.length || field.options.length > 200) {
            throw failure('Every select option needs exactly one duration (maximum 200 options)');
        }
        const entries = new Map();
        for (const row of input.options) {
            exactKeys(row, ['value', 'duration'], 'option');
            if (typeof row.value !== 'string' || !field.options.includes(row.value) || entries.has(row.value)) throw failure('Unknown or duplicate SLA option');
            entries.set(row.value, normalizeDuration(row.duration, 'select'));
        }
        normalized.options = field.options.map(value => ({ value, duration: entries.get(value) }));
    }
    return normalized;
}
function policyInput(policy) {
    policy = upgradeLegacyPriorityPolicy(policy);
    return { mode: policy?.mode || 'disabled', fieldId: policy?.fieldId || null,
        duration: policy?.duration || null, options: (policy?.options || []).map(row => ({ value: row.value, duration: row.duration })) };
}
function assertPolicyFieldPreserved(policy, settings) {
    if (!policy || policy.mode === 'disabled') return;
    policy = upgradeLegacyPriorityPolicy(policy);
    const normalized = normalizePolicy(policyInput(policy), settings);
    const byValue = rows => [...rows].sort((a, b) => a.value.localeCompare(b.value));
    if (hash(normalized.dependency || null) !== hash(policy.dependency || null)) throw failure('Update or disable SLA before changing its field dependencies', 'SLA_FIELD_IN_USE');
    if (hash(byValue(normalized.options)) !== hash(byValue(policy.options || []))) throw failure('Update or disable the active SLA before changing its select options', 'SLA_FIELD_IN_USE');
}
const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const parts = (formatter, date) => Object.fromEntries(formatter.formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
function localDateString(value) {
    const date = asDate(value); if (!date) return null;
    const p = parts(dateFormatter, date);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
function parseDateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    if (year < 1900 || year > 9998) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.toISOString().slice(0, 10) === value ? date : null;
}
function localWallTime(day, hour) {
    const target = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, 0, 0);
    let guess = target;
    // Resolve the zone offset on the TARGET calendar day, not a fixed UTC offset.
    for (let step = 0; step < 4; step++) {
        const p = parts(timeFormatter, new Date(guess));
        const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
        const delta = target - represented;
        guess += delta;
        if (delta === 0) return new Date(guess);
    }
    return null; // Never guess through an unexpected/nonexistent local wall-clock time.
}
function startOfLocalDay(value, nextDay = false) {
    const day = parseDateOnly(value);
    if (!day) return null;
    if (nextDay) day.setUTCDate(day.getUTCDate() + 1);
    return localWallTime(day, 0);
}
function dateAtEight(value, duration = { value: 0, unit: 'days' }) {
    const day = parseDateOnly(value); if (!day) return null;
    const days = duration.value * (duration.unit === 'weeks' ? 7 : 1);
    if (!['days', 'weeks'].includes(duration.unit) || !Number.isSafeInteger(days) || days < 0) return null;
    day.setUTCDate(day.getUTCDate() + days);
    if (day.getUTCFullYear() > 9999) return null;
    return localWallTime(day, 8);
}
function fieldValue(ticket, policy) {
    if (policy.fieldId === 'priority') return typeof ticket.priority === 'string' && ticket.priority ? ticket.priority : null;
    if (policy.fieldId === 'openDate') return localDateString(ticket.createdAt);
    const value = ticket.fieldValues?.[policy.fieldId];
    return typeof value === 'string' ? value.trim() : null;
}
function computeTarget(ticket, policy) {
    if (!policy || policy.mode === 'disabled') return { enabled: false, sourceValue: null, baseAt: null, dueAt: null, duration: null, reason: null };
    policy = upgradeLegacyPriorityPolicy(policy);
    const value = fieldValue(ticket, policy);
    const target = { enabled: true, sourceValue: value, baseAt: null, dueAt: null, duration: null, reason: null };
    if (!value) return { ...target, reason: 'missing_value' };
    if (policy.mode === 'date') {
        const baseAt = dateAtEight(value);
        const dueAt = dateAtEight(value, policy.duration);
        return { ...target, duration: policy.duration, baseAt, dueAt, reason: baseAt && dueAt ? null : 'invalid_date' };
    }
    if (policy.dependency?.parentId) {
        const parentId = policy.dependency.parentId;
        const parentValue = parentId === 'priority' ? PRIORITY_LABELS[ticket.priority] : ticket.fieldValues?.[parentId];
        const parents = Array.isArray(parentValue) ? parentValue : [parentValue];
        const allowed = parents.flatMap(parent => policy.dependency.map?.[parent] || []);
        if (!allowed.includes(value)) return { ...target, reason: 'invalid_dependency' };
    }
    const duration = policy.options?.find(row => row.value === value)?.duration;
    if (!duration) return { ...target, reason: 'unmapped_option' };
    const baseAt = asDate(ticket.createdAt);
    if (!baseAt) return { ...target, reason: 'missing_opened_at' };
    return { ...target, duration, baseAt, dueAt: new Date(baseAt.getTime() + duration.value * DURATION_MS[duration.unit]) };
}
function nextCheck(dueAt, now) {
    if (!dueAt) return null;
    return new Date(Math.max(now.getTime(), dueAt.getTime() - WARNING_MS));
}
function earliest(...values) {
    const times = values.map(asDate).filter(Boolean).map(date => date.getTime());
    return times.length ? new Date(Math.min(...times)) : null;
}
function takeSnapshot(ticket, policy, now = new Date(), { reopened = false } = {}) {
    const previous = ticket.sla || {};
    const target = computeTarget(ticket, policy);
    const oldDue = asDate(previous.dueAt);
    const oldBreached = ticket.status === 'OPEN' && previous.enabled && oldDue && oldDue < now ? oldDue : null;
    const breachedAt = earliest(previous.breachedAt, oldBreached, target.dueAt && target.dueAt < now ? target.dueAt : null);
    const cycle = (Number(previous.cycle) || 0) + (reopened ? 1 : 0);
    const identity = hash([String(policy?.roomId || ticket.originalRoomId), Number(policy?.version) || 0,
        policy?.mode || 'disabled', policy?.fieldId || null, target.sourceValue, iso(target.dueAt), cycle]);
    return {
        schemaVersion: 1, ...target,
        policyRoomId: String(policy?.roomId || ticket.originalRoomId), policyVersion: Number(policy?.version) || 0,
        mode: policy?.mode || 'disabled', fieldId: policy?.fieldId || null, fieldName: policy?.fieldName || null,
        timeZone: TIME_ZONE, baseTime: BASE_TIME, identity, cycle,
        revision: (Number(previous.revision) || 0) + 1, breachedAt,
        outcome: null, closedAt: null, changedAt: now,
        nextCheckAt: target.enabled ? nextCheck(target.dueAt, now) : null
    };
}
function closeSnapshot(ticket, now = new Date()) {
    const current = ticket.sla;
    if (!current) return null;
    const due = asDate(current.dueAt);
    const breachedAt = earliest(current.breachedAt, current.enabled && due && due < now ? due : null);
    const outcome = !current.enabled ? 'none' : breachedAt ? 'breached' : !due ? 'unmeasurable' : 'met';
    return { ...current, breachedAt, outcome, closedAt: now, nextCheckAt: null };
}
function statusOf(ticket, now = new Date()) {
    const sla = ticket?.sla;
    if (!sla?.enabled) return 'none';
    if (String(ticket.status).toUpperCase() === 'CLOSED') {
        if (sla.outcome === 'met') return 'closed_met';
        if (sla.outcome === 'breached') return 'closed_breached';
        return 'missing';
    }
    const due = asDate(sla.dueAt);
    if (!due) return 'missing';
    if (due < now) return 'breached';
    if (due.getTime() - now.getTime() <= WARNING_MS) return 'near';
    return 'within';
}
function toSlaDto(ticket, now = new Date()) {
    const sla = ticket?.sla;
    if (!sla || (!sla.enabled && !sla.breachedAt)) return null;
    const status = statusOf(ticket, now);
    const due = asDate(sla.dueAt);
    const remainingMs = due ? due.getTime() - now.getTime() : null;
    return {
        enabled: Boolean(sla.enabled), status, policyRoomId: String(sla.policyRoomId || ticket.originalRoomId || ''),
        dueWithinAttentionWindow: status === 'near' && remainingMs <= ATTENTION_MS,
        policyVersion: sla.policyVersion, fieldId: sla.fieldId, fieldName: sla.fieldName, mode: sla.mode,
        timeZone: sla.timeZone || TIME_ZONE, baseTime: BASE_TIME, sourceValue: sla.sourceValue,
        duration: sla.duration, baseAt: iso(sla.baseAt), dueAt: iso(sla.dueAt), reason: sla.reason || null,
        breachedAt: iso(sla.breachedAt), outcome: sla.outcome || null, closedAt: iso(sla.closedAt),
        evaluatedAt: now.toISOString(), remainingMs
    };
}
function parseSlaFilter(value) {
    if (value === undefined || value === '' || value === 'all') return undefined;
    if (typeof value !== 'string' || !FILTERS.includes(value)) throw failure('Unknown SLA filter', 'SLA_FILTER_INVALID');
    return value;
}
function slaMatch(value, now = new Date(), prefix = '') {
    const filter = parseSlaFilter(value);
    if (!filter) return {};
    const field = name => prefix + name;
    const open = { [field('status')]: 'OPEN', [field('sla.enabled')]: true };
    const closed = { [field('status')]: 'CLOSED', [field('sla.enabled')]: true };
    const warningEnd = new Date(now.getTime() + WARNING_MS);
    switch (filter) {
        case 'within': return { ...open, [field('sla.dueAt')]: { $gt: warningEnd } };
        case 'near': return { ...open, [field('sla.dueAt')]: { $gte: now, $lte: warningEnd } };
        case 'breached': return { ...open, [field('sla.dueAt')]: { $type: 'date', $lt: now } };
        case 'closed_met': return { ...closed, [field('sla.outcome')]: 'met' };
        case 'closed_breached': return { ...closed, [field('sla.outcome')]: 'breached' };
        case 'missing': return { $or: [{ ...open, [field('sla.dueAt')]: null }, { ...closed, [field('sla.outcome')]: 'unmeasurable' }] };
        case 'none': return { [field('sla.enabled')]: { $ne: true } };
        case 'active': return { [field('sla.enabled')]: true };
        default: throw failure('Unknown SLA filter');
    }
}
function requiresAttentionMatch(now = new Date(), prefix = '') {
    return { [prefix + 'status']: 'OPEN', $or: [
        { [prefix + 'priority']: { $in: ['CRITICAL', 'HIGH', 'MEDIUM'] } },
        { [prefix + 'sla.enabled']: true, [prefix + 'sla.dueAt']: { $type: 'date', $lte: new Date(now.getTime() + ATTENTION_MS) } }
    ] };
}
module.exports = { INTERVAL_MS, WARNING_MS, ATTENTION_MS, TIME_ZONE, BASE_TIME, FILTERS, DURATION_MS, hash, iso, asDate,
    eligibleFields, normalizeDuration, normalizePolicy, policyInput, assertPolicyFieldPreserved, upgradeLegacyPriorityPolicy,
    localDateString, parseDateOnly, startOfLocalDay, dateAtEight, fieldValue, computeTarget, takeSnapshot, closeSnapshot,
    statusOf, toSlaDto, parseSlaFilter, slaMatch, requiresAttentionMatch, failure };
