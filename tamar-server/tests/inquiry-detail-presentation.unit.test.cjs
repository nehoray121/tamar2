const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    validateInquiryDetailSections, assertInquiryDetailUpdate
} = require('../src/modules/settings/services/inquiryDetailPresentation.js');

const ref = (id, overrides = {}) => ({ id, visible: true, width: 'חצי רוחב', ...overrides });
const section = (...fields) => ({ id: 'legacy', title: 'Room fields', fields });
const settings = (...fields) => ({ inquiryDetailSections: [section(...fields)] });
const invalid = { code: 'INVALID_INQUIRY_DETAIL_LAYOUT' };

test('detail presentation accepts permitted overrides and rejects protected changes and extra field properties', () => {
    for (const id of ['ticketNumber', 'subject', 'status', 'createdBy', 'openDate', 'closedBy', 'closingDate', 'updatedAt']) {
        assert.doesNotThrow(() => validateInquiryDetailSections(settings(ref(id, { visible: false }))));
    }
    for (const id of ['priority', 'customerId', 'customerName', 'phone', 'description', 'treatment']) {
        assert.throws(() => validateInquiryDetailSections(settings(ref(id, { visible: false, width: 'רוחב מלא' }))), invalid);
    }
    assert.doesNotThrow(() => validateInquiryDetailSections({}));
    assert.throws(() => validateInquiryDetailSections(settings(ref('description'))), invalid);
    assert.throws(() => validateInquiryDetailSections(settings(ref('createdBy', { value: 'different actor' }))), invalid);
    assert.throws(() => validateInquiryDetailSections(settings(ref('customerId', { required: false }))), invalid);
    assert.throws(() => validateInquiryDetailSections(settings(ref('phone'), ref('phone'))), invalid);
    assert.throws(() => validateInquiryDetailSections(settings(ref('customerEmail'))), invalid);
    assert.throws(() => validateInquiryDetailSections(settings(ref('phone', { label: 'X'.repeat(121) }))), invalid);
});

test('detail layout inherits and enforces the existing managed field access contract', () => {
    const managed = { id: 'managed', ownerIntegration: 'ITZI', name: 'Device', width: 'חצי רוחב',
        showInRow: false, showInNewInquiry: true };
    const previous = { fields: [managed], sections: [section(ref(managed.id))] };
    const next = { ...previous, ...settings(ref('phone'), ref(managed.id)) };
    assert.doesNotThrow(() => assertInquiryDetailUpdate(previous, next, { isSuperAdmin: false }));
    assert.doesNotThrow(() => assertInquiryDetailUpdate({ ...previous, ...settings(ref('phone')) }, next, { isSuperAdmin: false }));
    const resized = { ...next, ...settings(ref(managed.id, { width: 'רוחב מלא' })) };
    assert.throws(() => assertInquiryDetailUpdate(previous, resized, { isSuperAdmin: false }), { code: 'ITZI_FIELD_UPDATE_FORBIDDEN' });
    assert.doesNotThrow(() => assertInquiryDetailUpdate(previous, resized, { isSuperAdmin: true }));
    assert.throws(() => validateInquiryDetailSections({ ...next, ...settings(ref(managed.id, { visible: false })) }), invalid);
});
