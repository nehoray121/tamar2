import { hasCheckboxNotesValue, selectedCheckboxLabels } from './checkboxNotes.js';
export const guidelinesTitle = 'הנחיות לפני שליחת פנייה';

export const guidelineKinds = {
    information: 'הודעת מידע',
    acknowledgement: 'הנחיה לאישור',
    automatic: 'בדיקת שדה אוטומטית'
};

const hasValue = value => hasCheckboxNotesValue(value) ? selectedCheckboxLabels(value).length > 0 : typeof value === 'string' ? Boolean(value.trim())
    : Array.isArray(value) ? value.some(hasValue) : typeof value === 'number' || typeof value === 'boolean';

export function guidelineFieldErrors(guidelines, values) {
    return (guidelines?.items || []).flatMap(item => {
        if (item.kind !== 'automatic') return [];
        if (!item.available) return ['שדה הבדיקה אינו זמין בטופס. פנו למנהל חדר היעד.'];
        if (item.check === 'nonempty' && !hasValue(Object.hasOwn(values, item.fieldId) ? values[item.fieldId] : undefined)) {
            return [`יש למלא את השדה ${item.fieldLabel}.`];
        }
        return [];
    });
}

export function inquirySubmissionError(error, fallback) {
    return Object.values(error?.fieldErrors || {}).filter(issue => typeof issue === 'string').join(' · ')
        || error?.message || fallback;
}
