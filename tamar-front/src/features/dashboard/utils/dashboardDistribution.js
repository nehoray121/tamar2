// Identity comes from the stored option value / server priority key, never its
// display text or its position after filtering and sorting.
const palette = ['#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#DB2777', '#475569', '#4D7C0F'];
export const categoryIdentity = item => item.id || (item.fieldId
    ? `${item.fieldId}:${item.key ?? item.valueKey}`
    : item.key ? `priority:${item.key}` : item.rawLabel);
export function categoryColor(identity, savedColor) {
    if (/^#[\da-f]{6}$/i.test(savedColor || '')) return savedColor;
    let hash = 2166136261;
    for (const char of String(identity)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return palette[(hash >>> 0) % palette.length];
}
export function formatPercentage(value, total) {
    const percentage = total > 0 ? Math.max(0, Number(value)) * 100 / total : 0;
    return percentage > 0 && percentage < 0.1 ? '<0.1%' : `${Number(percentage.toFixed(1))}%`;
}
export function contrastText(hex) {
    const channels = (hex.match(/[\da-f]{2}/ig) || ['00', '00', '00']).map(c => {
        const v = parseInt(c, 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000000' : '#FFFFFF';
}

export function distributionSegments(data, size = 196) {
    const items = data.filter(item => Number.isFinite(Number(item.value)) && Number(item.value) > 0);
    const total = items.reduce((sum, item) => sum + Number(item.value), 0);
    let angle = -90;
    let previewAngle = -90;
    const sideCounts = [0, 0];
    for (const item of items) {
        const degrees = Number(item.value) * 360 / total;
        const midpoint = (previewAngle + degrees / 2) * Math.PI / 180;
        if (degrees < 32.4) sideCounts[Math.cos(midpoint) < 0 ? 0 : 1]++;
        previewAngle += degrees;
    }
    const dense = items.length > 24 || Math.max(...sideCounts) > Math.floor((size - 28) / 14) + 1;
    const outside = !dense && items.some(item => Number(item.value) / total < 0.09);
    const radius = size * (outside ? 0.32 : 0.48), center = size / 2;
    const segments = items.map(item => {
        const degrees = Number(item.value) * 360 / total;
        const start = angle, end = angle += degrees, radians = (start + end) * Math.PI / 360;
        const external = !dense && degrees < 32.4;
        return { ...item, id: categoryIdentity(item), start, end, degrees, radians, external,
            percentage: formatPercentage(item.value, total),
            x: center + Math.cos(radians) * radius * 0.62,
            y: center + Math.sin(radians) * radius * 0.62 };
    });
    // Ordered, bounded columns keep small-slice labels readable and unclipped.
    for (const side of [-1, 1]) {
        const labels = segments.filter(s => s.external && (Math.cos(s.radians) < 0 ? -1 : 1) === side).sort((a, b) => a.y - b.y);
        labels.forEach((s, index) => {
            s.x = center + side * (center - 23);
            s.y = Math.max(14 + index * 14, Math.min(size - 14 - (labels.length - index - 1) * 14, s.y));
            if (index) s.y = Math.max(s.y, labels[index - 1].y + 14);
        });
    }
    return { segments, total, radius, center, dense };
}
