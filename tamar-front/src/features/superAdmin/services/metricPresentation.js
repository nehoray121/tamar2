const units = Object.freeze({ count: '', hours: ' ש׳', minutes: ' דק׳', percent: '%' });
export function formatMetric({ value, unit }) {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Object.hasOwn(units, unit)) return 'אין נתונים';
    return String(value) + units[unit];
}

const israelTimestamp = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const isoDay = /^\d{4}-\d{2}-\d{2}$/u;

export function formatCalendarDate(value) {
    if (typeof value !== 'string' || !isoDay.test(value)) return '';
    const day = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) return '';
    const [year, month, date] = value.split('-');
    return `${date}/${month}/${year}`;
}

function israelParts(instant) {
    return Object.fromEntries(israelTimestamp.formatToParts(instant).map(({ type, value }) => [type, value]));
}

export function israelToday(now = new Date()) {
    const { year, month, day } = israelParts(now);
    return `${year}-${month}-${day}`;
}

export function presentAdminDate(value) {
    if (typeof value !== 'string') return null;
    const dateKey = value.slice(0, 10);
    const date = formatCalendarDate(dateKey);
    if (!date) return null;
    if (value === dateKey) return { dateKey, date, time: '' };
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) return null;
    const instant = new Date(value);
    if (!Number.isFinite(instant.getTime())) return null;
    const { day, month, year, hour, minute } = israelParts(instant);
    return { dateKey: `${year}-${month}-${day}`, date: `${day}/${month}/${year}`, time: `${hour}:${minute}` };
}
