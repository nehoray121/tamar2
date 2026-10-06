// Pure display math: preserve the existing max-agent scale and minimum visible fill.
const count = (value) => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
export function getWorkloadBarSegments(row = {}, maxTotal = 1) {
    const total = count(row.total);
    const breached = Math.min(total, count(row.slaBreached));
    const denominator = Math.max(total, count(maxTotal), 1);
    return {
        total, breached, regular: total - breached,
        width: total ? Math.max(8, Math.round(total / denominator * 100)) : 0,
        breachedPercent: total ? breached / total * 100 : 0,
        regularPercent: total ? (total - breached) / total * 100 : 0
    };
}
