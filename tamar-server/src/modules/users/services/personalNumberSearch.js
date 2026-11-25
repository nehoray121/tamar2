// Search-only keyboard correction. This deliberately does not validate or
// normalize a stored/authenticated identity. Frontend parity is regression-tested.
const leadingLetters = Object.freeze({
    א: 't', ב: 'c', ג: 'd', ד: 's', ה: 'v', ו: 'u', ז: 'z', ח: 'j', ט: 'y', י: 'h',
    ך: 'l', כ: 'f', ל: 'k', ם: 'o', מ: 'n', ן: 'i', נ: 'b', ס: 'x', ע: 'g', פ: 'p',
    צ: 'm', ק: 'e', ר: 'r', ש: 'a'
});

function normalizePersonalNumberSearch(value) {
    if (typeof value !== 'string') throw new TypeError('Personal-number search must be a string');
    const normalized = value.normalize('NFKC').trim();
    if (!/^(?:[A-Za-z0-9]+|[\u05D0-\u05EA][0-9]+)$/u.test(normalized)
        || !/[0-9]/.test(normalized)) return normalized;
    const text = normalized.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
    return (leadingLetters[text[0]] || text[0] || '') + text.slice(1);
}

module.exports = { normalizePersonalNumberSearch };
