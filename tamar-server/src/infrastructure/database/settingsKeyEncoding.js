'use strict';

// Room settings are JSON. In particular a dependency map is keyed by the
// user's option label, which can start with "$". Keep ordinary dot paths
// intact for IT-Zi's targeted updates and distinguish old rows by metadata
// outside the user-controlled value. BSON values in older rows stay intact.
const PREFIX = '__tamarKey_';
const encode = key => key.startsWith('$') || key.startsWith(PREFIX) ? PREFIX + key : key;
const decode = key => key.startsWith(PREFIX) ? key.slice(PREFIX.length) : key;
function mapKeys(value, rename) {
    if (!value || typeof value !== 'object') return value;
    const array = Array.isArray(value);
    if (!array && ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return value;
    let changed = false;
    const entries = Object.entries(value).map(([key, item]) => {
        const nextKey = rename(key), nextItem = mapKeys(item, rename);
        if (nextKey !== key || nextItem !== item) changed = true;
        return [nextKey, nextItem];
    });
    if (!changed) return value;
    return array ? entries.map(([, item]) => item) : Object.fromEntries(entries);
}

module.exports = function installSettingsKeyEncoding(schema, field) {
    const marker = field + 'KeyEncoding';
    function decodeRow(row) {
        if (row?.[marker] !== 1) return;
        if (Object.hasOwn(row, field)) row[field] = mapKeys(row[field], decode);
        delete row[marker];
    }
    // select:true keeps the discriminator with value on inclusive lean reads
    // such as the room-copy and dashboard-export projections.
    schema.add({ [marker]: { type: Number, enum: [1], select: true } });
    schema.pre('init', decodeRow);
    schema.post(['find', 'findOne', 'findOneAndUpdate'], function decodeLean(result) {
        if (this.mongooseOptions().lean) {
            for (const row of Array.isArray(result) ? result : [result]) decodeRow(row);
        }
    });
    schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function encodeUpdate() {
        const update = this.getUpdate();
        for (const fields of [update, update?.$set, update?.$setOnInsert]) {
            if (!fields || !Object.hasOwn(fields, field) || fields[marker] === 1) continue;
            const encoded = mapKeys(fields[field], encode);
            if (encoded !== fields[field]) Object.assign(fields, { [field]: encoded, [marker]: 1 });
        }
    });
    schema.pre('save', function encodeDocument() {
        if (!this.isModified(field)) return;
        const encoded = mapKeys(this[field], encode);
        if (encoded !== this[field]) {
            this.$locals.originalSettingsValue = this[field];
            this[field] = encoded;
            this[marker] = 1;
        }
    });
    function restoreValue(doc, saved) {
        if (!Object.hasOwn(doc.$locals, 'originalSettingsValue')) return;
        doc[field] = doc.$locals.originalSettingsValue;
        delete doc.$locals.originalSettingsValue;
        if (saved) {
            doc.unmarkModified(field);
            doc[marker] = undefined;
            doc.unmarkModified(marker);
        }
    }
    schema.post('save', doc => restoreValue(doc, true));
    schema.post('save', function restoreAfterFailure(error, doc, next) {
        restoreValue(doc, false);
        next(error);
    });
};
