// Empty plotting buckets are presentation only; they never enter API totals or exports.
const DAY = 86400000;
const pad = (value) => String(value).padStart(2, '0');
const EMPTY_SERIES = Object.freeze({ length: 0, slice: () => [] });
const civilDate = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split('-').map(Number);
    if (year < 1000) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
};
const referenceDay = (value, grouping) => {
    const instant = new Date(value);
    if (!Number.isFinite(instant.getTime())) return null;
    // Match AnalyticsService: daily/monthly use Jerusalem; ISO weeks currently use UTC.
    if (grouping === 'weekly') return civilDate(instant.toISOString().slice(0, 10));
    const fields = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(instant).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return civilDate(`${fields.year}-${fields.month}-${fields.day}`);
};
const dayIndex = (date) => Math.floor(date.getTime() / DAY);
const bucketIndex = (date, grouping) => grouping === 'daily' ? dayIndex(date)
    : grouping === 'weekly' ? Math.floor((dayIndex(date) + 3) / 7)
        : date.getUTCFullYear() * 12 + date.getUTCMonth();
const bucketLabel = (index, grouping) => {
    if (grouping === 'monthly') return `${Math.floor(index / 12)}-${pad(index % 12 + 1)}`;
    const date = new Date((grouping === 'weekly' ? index * 7 - 3 : index) * DAY);
    if (grouping === 'daily') return date.toISOString().slice(0, 10);
    // Monday -> Thursday gives the ISO week-year, including December/January edges.
    const thursday = new Date(date.getTime() + 3 * DAY);
    const year = thursday.getUTCFullYear();
    const week = Math.floor((dayIndex(thursday) - dayIndex(new Date(Date.UTC(year, 0, 1)))) / 7) + 1;
    return `${year}-W${week}`;
};
export function createEmptyPeriodSeries(filters = {}, reference = new Date()) {
    if (filters.category && filters.category !== 'period') return EMPTY_SERIES;
    const grouping = ['daily', 'weekly', 'monthly'].includes(filters.grouping) ? filters.grouping : 'monthly';
    const from = filters.dateFrom ? civilDate(filters.dateFrom) : null;
    const to = filters.dateTo ? civilDate(filters.dateTo) : null;
    if ((filters.dateFrom && !from) || (filters.dateTo && !to) || (from && to && from > to)) return EMPTY_SERIES;
    const today = referenceDay(reference, grouping);
    if (!today) return EMPTY_SERIES;
    const endDate = to || (from && from > today ? from : today);
    const end = bucketIndex(endDate, grouping);
    const start = from ? bucketIndex(from, grouping) : end - 11;
    const length = Math.max(0, end - start + 1);
    // Lazy paging avoids allocating thousands of daily rows for a broad selected range.
    return {
        length,
        slice(first = 0, last = length) {
            const result = [];
            const begin = Math.max(0, Math.min(length, Math.trunc(first)));
            const stop = Math.max(begin, Math.min(length, Math.trunc(last)));
            for (let index = begin; index < stop; index += 1) {
                const label = bucketLabel(start + index, grouping);
                result.push({ label, sortKey: label, total: 0, items: [] });
            }
            return result;
        }
    };
}
export function getBarChartScale(data = []) {
    const maxVal = data.reduce((max, item) => {
        const total = Number(item?.total);
        return Number.isFinite(total) ? Math.max(max, total, 0) : max;
    }, 0);
    const isEmpty = maxVal === 0;
    return {
        maxVal, isEmpty,
        yAxisMax: Math.max(10, Math.ceil(maxVal / 10) * 10),
        yAxisSteps: isEmpty ? [1, 0.8, 0.6, 0.4, 0.2, 0] : [1, 0.75, 0.5, 0.25, 0]
    };
}
