export const SLA_LABELS = Object.freeze({ all: 'כל מצבי SLA', within: 'בתוך הזמן', near: 'עד 6 שעות לסיום', breached: 'בחריגת SLA', closed_met: 'נסגרו בזמן', closed_breached: 'נסגרו בחריגה', missing: 'לא ניתן לחשב', none: 'ללא SLA', measured: 'פניות שנמדדו ונסגרו', missing_closed: 'סגירות שלא ניתנות למדידה', attention: 'דורשות טיפול' });
export const SLA_FILTERS = Object.freeze(['all', 'within', 'near', 'breached', 'closed_met', 'closed_breached', 'missing', 'none']);
export const REASON_LABELS = Object.freeze({ missing_date: 'חסר תאריך בשדה שנבחר', invalid_date: 'התאריך אינו תקין', missing_value: 'חסר ערך בשדה שנבחר', unmapped_option: 'לא הוגדר זמן לאפשרות שנבחרה', missing_opened_at: 'חסר מועד פתיחה תקין', invalid_dependency: 'הבחירה אינה תואמת לשדה המשפיע' });
export const formatTarget = value => {
    if (!value || !Number.isFinite(new Date(value).getTime())) return 'לא נקבע';
    return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
};
export const timePhrase = sla => {
    if (!sla || !Number.isFinite(sla.remainingMs) || !['within', 'near', 'breached'].includes(sla.status)) return '';
    const minutes = Math.max(0, Math.ceil(Math.abs(sla.remainingMs) / 60000));
    const amount = minutes < 60 ? `${minutes} דקות` : minutes < 1440 ? `${Math.floor(minutes / 60)} שעות ו-${minutes % 60} דקות` : `${Math.floor(minutes / 1440)} ימים ו-${Math.floor(minutes % 1440 / 60)} שעות`;
    return sla.status === 'breached' ? `איחור של ${amount}` : `נותרו ${amount}`;
};
export const policyDraft = policy => {
    if (!policy || policy.mode === 'disabled') return { mode: 'disabled' };
    if (policy.mode === 'date') return { mode: 'date', fieldId: policy.fieldId, duration: { ...policy.duration } };
    return { mode: 'select', fieldId: policy.fieldId, options: (policy.options || []).map(item => ({ value: item.value, duration: { ...item.duration } })) };
};
export const slaOptionLabel = (field, value) => {
    const label = field?.optionLabels?.[value] || value;
    const ambiguous = field?.options?.some(option => option !== value && field.optionLabels?.[option] === label);
    return ambiguous ? `${label} (${value})` : label;
};
export const policyValidationMessage = (draft, fields = []) => {
    if (draft.mode === 'disabled') return '';
    const field = fields.find(item => item.id === draft.fieldId && item.type === draft.mode);
    if (!field) return 'השדה שנבחר אינו זמין בחדר. טענו את ההגדרות השמורות ובחרו שדה פעיל.';
    const validDuration = duration => {
        const factors = { minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 };
        return Number.isSafeInteger(duration?.value) && duration.value > 0 && factors[duration.unit]
            && duration.value * factors[duration.unit] <= 10 * 366 * 86400000
            && (draft.mode !== 'date' || ['days', 'weeks'].includes(duration.unit));
    };
    if (draft.mode === 'date') return validDuration(draft.duration) ? '' : 'יש להזין מספר שלם וחיובי של ימים או שבועות, עד עשר שנים.';
    if (!field.options?.length) return 'אין אפשרויות בשדה. יש להוסיף ולשמור אותן לפני הגדרת SLA.';
    if (draft.options?.length !== field.options.length || new Set(draft.options.map(row => row.value)).size !== field.options.length
        || draft.options.some(row => !field.options.includes(row.value))) return 'אפשרויות השדה השתנו. טענו את ההגדרות השמורות והגדירו זמן לכל אפשרות.';
    const invalid = draft.options.find(row => !validDuration(row.duration));
    return invalid ? `יש להזין זמן שלם וחיובי עבור ״${slaOptionLabel(field, invalid.value)}״, עד עשר שנים.` : '';
};
export const dateExample = duration => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const parts = today.split('-').map(Number);
    const days = Number(duration?.value) * (duration?.unit === 'weeks' ? 7 : 1);
    if (parts.length !== 3 || !Number.isInteger(days) || days < 1 || days > 3660) return '';
    const target = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
    return `${parts[2]}/${parts[1]}/${parts[0]} ← ${target.getUTCDate()}/${target.getUTCMonth() + 1}/${target.getUTCFullYear()} בשעה 08:00`;
};
