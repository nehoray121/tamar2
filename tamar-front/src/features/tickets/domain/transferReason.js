export function cancellationReasonError(value) {
    const reason = typeof value === 'string' ? value.trim() : '';
    if (!reason) return 'יש להזין סיבה לביטול ההעברה.';
    if (reason.length < 3) return 'סיבת הביטול צריכה להכיל לפחות 3 תווים.';
    if (reason.length > 5000) return 'סיבת הביטול יכולה להכיל עד 5,000 תווים.';
    return '';
}
