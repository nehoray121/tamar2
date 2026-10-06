// Mirrors strictValidation.requireString + parseCloseTicket. Validate a copy;
// never rewrite the draft while the user is typing or after a failed request.
export function closureSummaryError(value) {
    const normalized = value.normalize('NFKC').trim();
    if (!normalized) return 'נדרש למלא סיכום טיפול';
    if (normalized.length < 3 || normalized.length > 5000) return 'סיכום הטיפול חייב להכיל בין 3 ל־5000 תווים.';
    if (/[\u0000-\u001F\u007F]/u.test(normalized)) return 'סיכום הטיפול אינו יכול לכלול תווי בקרה או ירידות שורה.';
    return '';
}
