export const reportVersion = report => report?.version ?? 0;
export const currentTreatmentReport = (items, currentCycle) => items.find(item => item.kind === 'TREATMENT_REPORT' && item.treatmentCycle === currentCycle) || null;
export const sameReportReference = (left, right) => Boolean(left && right && left.id === right.id && left.version === right.version);
export const acceptedCurrentReport = result => !result?.superseded && result?.current && result?.operation
    && result.operation.reportId === result.current.id && result.operation.version === result.current.version ? result.current : null;

export async function prepareReportCommand({ kind, file, current, currentCycle, maxOriginalBytes = 5242880, operationId }) {
    if (!['ISSUE_REPORT', 'TREATMENT_REPORT'].includes(kind)) throw new Error('סוג דוח לא תקין');
    if (!file || !/\.html?$/iu.test(file.name || '') || (file.type && !/^text\/html(?:;|$)/iu.test(file.type))) throw new Error('יש לבחור קובץ HTML בסיומת html או htm');
    if (!file.size || file.size > maxOriginalBytes) throw new Error(`גודל הקובץ חייב להיות בין 1 ל־${maxOriginalBytes.toLocaleString('he-IL')} בתים`);
    const expectedVersion = reportVersion(current);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error('גרסת הדוח אינה זמינה. יש לרענן לפני העלאה');
    if (kind === 'TREATMENT_REPORT' && (!Number.isSafeInteger(currentCycle) || currentCycle < 0)) throw new Error('מחזור הטיפול אינו זמין. יש לרענן לפני העלאה');
    const bytes = new Uint8Array(await file.arrayBuffer());
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('קובץ HTML חייב להיות בקידוד UTF-8'); }
    return { kind, operationId: operationId || crypto.randomUUID(), expectedVersion, ...(kind === 'TREATMENT_REPORT' ? { treatmentCycle: currentCycle } : {}), bytes, filename: file.name };
}
