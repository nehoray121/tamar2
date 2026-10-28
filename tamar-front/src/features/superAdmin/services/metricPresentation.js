const units = Object.freeze({ count: '', hours: ' ש׳', minutes: ' דק׳', percent: '%' });
export function formatMetric({ value, unit }) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Object.hasOwn(units, unit)) return 'אין נתונים';
    return String(value) + units[unit];
}
