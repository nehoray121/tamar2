// Physical Hebrew/QWERTY positions, verified against Microsoft KBDHEB (0000040D).
// ף, ת and ץ occupy punctuation keys; retain them for the field's validator.
const leadingLetters = Object.freeze({
    א: 't', ב: 'c', ג: 'd', ד: 's', ה: 'v', ו: 'u', ז: 'z', ח: 'j', ט: 'y', י: 'h',
    ך: 'l', כ: 'f', ל: 'k', ם: 'o', מ: 'n', ן: 'i', נ: 'b', ס: 'x', ע: 'g', פ: 'p',
    צ: 'm', ק: 'e', ר: 'r', ש: 'a'
});

// Mixed searches stay ordinary text until a numeric suffix clarifies intent.
// A lone Hebrew letter must not change while someone starts typing a name.
// This detection is not an identifier format validator or an identity rule.
export const isPersonalNumberSearch = value => typeof value === 'string' && /^(?:[0-9]+|[A-Za-z\u05D0-\u05EA][0-9]+)$/.test(value);

export function normalizePersonalNumberSearch(value, { mixed = false } = {}) {
    if (typeof value !== 'string') throw new TypeError('Personal-number input must be a string');
    if (mixed && !isPersonalNumberSearch(value)) return value;
    const text = value.replace(/[A-Z]/g, letter => letter.toLowerCase());
    return (leadingLetters[text[0]] || text[0] || '') + text.slice(1);
}
