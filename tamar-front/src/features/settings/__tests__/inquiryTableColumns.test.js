import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inquiryCreatorName, inquiryTableFields, inquiryTableSystemFields, inquiryTableValue, normalizeTableColumnSettings, resolveInquiryTableColumns } from '../../inquiries/layout/inquiryTableLayout.js';
import { normalizeSettings } from '../services/settingsRepository.js';
import { intakeRowFields } from '../../itzi/domain/intakePresentation.js';
import { adaptBoardItem } from '../../tickets/boards/domain/boardItemAdapter.js';
const require = createRequire(import.meta.url);
const { ensureInquiryTableLayout } = require('../../../../../tamar-server/src/modules/settings/services/inquiryTableLayout.js');
const { toTicketBoardItem } = require('../../../../../tamar-server/src/modules/tickets/boards/domain/board.dto.js');

test('opener display abbreviates only after two words, normalizes whitespace and retains full tooltip', () => {
    for (const [value, short, full] of [
        ['ישראל', 'ישראל', 'ישראל'],
        ['Initial Administrator', 'Initial Administrator', 'Initial Administrator'],
        ['  Initial   Administrator\tTest\nUser  ', 'Initial Administrator...', 'Initial Administrator Test User'],
        ['ישראל ישראלי מנהל מערכת', 'ישראל ישראלי...', 'ישראל ישראלי מנהל מערכת'],
        ['', '', '']
    ]) assert.deepEqual(inquiryCreatorName(value), { short, full });
});

test('empty rooms expose native fields without registering them as custom definitions', () => {
    const settings = normalizeSettings({ fields: [], tableFields: [], tableColumnSettings: {} });
    assert.deepEqual(settings.fields, []);
    assert.equal(inquiryTableFields(settings).length, 12);
    for (const id of ['customerId', 'customerName', 'phone', 'priority', 'description']) assert.equal(inquiryTableFields(settings).find(f => f.id === id).required, true);
    assert.deepEqual(resolveInquiryTableColumns(settings), []);
});
test('legacy table selections keep their exact order without adding an opener column', () => {
    const initial = normalizeSettings({ fields: [], tableFields: ['phone'], untouched: 9 });
    assert.deepEqual(initial.tableFields, ['phone']);
    assert.deepEqual(normalizeSettings(initial), initial);
    const mongoEmptyOptions = { ...initial }; delete mongoEmptyOptions.tableColumnSettings;
    assert.deepEqual(normalizeSettings(mongoEmptyOptions).tableFields, ['phone']);
    assert.deepEqual(normalizeSettings({ fields: [], tableFields: [] }).tableFields, []);
    const selected = normalizeSettings({ ...initial, tableFields: ['phone', 'createdBy'] });
    assert.deepEqual(resolveInquiryTableColumns(selected).map(field => field.id), ['phone', 'createdBy']);
    const hidden = normalizeSettings({ ...selected, tableColumnSettings: { createdBy: { visible: false } } });
    assert.ok(!resolveInquiryTableColumns(hidden).some(field => field.id === 'createdBy'));
    assert.deepEqual(initial.fields, []);
    assert.equal(initial.untouched, 9);
});
test('deduplication, unlimited selection and fresh custom fields preserve field definitions', () => {
    const fields = [{ id: 'phone', name: 'מספר קשר', required: false }, { id: 'custom', name: 'חדר', type: 'text', showInRow: false }, { id: 'handler' }];
    const ids = [...inquiryTableSystemFields.map(f => f.id), 'custom', 'phone', 'ticketNumber'];
    const settings = normalizeSettings({ fields, tableFields: ids });
    assert.equal(settings.tableFields.length, 13);
    assert.equal(inquiryTableFields(settings).filter(f => f.id === 'phone').length, 1);
    assert.equal(settings.fields.find(f => f.id === 'phone').required, false);
    assert.equal(resolveInquiryTableColumns(settings).length, 13);
    assert.ok(inquiryTableFields({ fields: [...settings.fields, { id: 'new', name: 'חדש' }] }).some(f => f.id === 'new'));
    assert.ok(!inquiryTableFields(settings).some(f => f.id === 'handler'));
});
test('order, title, width, wrapping and hiding survive save/load without editing data or requiredness', () => {
    const original = normalizeSettings({ fields: [{ id: 'custom', name: 'מקור', required: true, type: 'text' }], tableFields: ['custom', 'phone', 'customerId'], general: { closeSound: 'bell' }, roomSpecific: { retained: 42 } });
    const edited = { ...original, tableFields: ['customerId', 'phone', 'custom'], tableColumnSettings: {
        phone: { title: 'נייד', width: 'wide', visible: false, wrap: true }, custom: { title: 'כותרת', width: 'medium', wrap: true }
    }};
    const saved = normalizeSettings(JSON.parse(JSON.stringify(ensureInquiryTableLayout(edited))));
    assert.deepEqual(saved.fields, original.fields);
    assert.deepEqual(saved.general, original.general);
    assert.deepEqual(saved.roomSpecific, original.roomSpecific);
    assert.deepEqual(resolveInquiryTableColumns(saved).map(f => f.id), ['customerId', 'custom']);
    assert.equal(resolveInquiryTableColumns(saved)[1].name, 'כותרת');
    assert.equal(resolveInquiryTableColumns(saved)[1].width, 'medium');
    assert.deepEqual(normalizeSettings(saved), saved);
});
test('number override is discarded by both boundaries, including malicious display options', () => {
    const value = { fields: [], tableFields: ['ticketNumber', 'phone', 'ticketNumber'], tableColumnSettings: { ticketNumber: { title: 'bad', visible: false, id: 'bad' }, phone: { width: 'bad', required: false, type: 'bad' } } };
    const saved = ensureInquiryTableLayout(value);
    assert.deepEqual(saved.tableFields, ['phone']);
    assert.deepEqual(saved.tableColumnSettings, normalizeTableColumnSettings(value.tableColumnSettings));
    assert.equal(saved.tableColumnSettings.ticketNumber, undefined);
    assert.equal(saved.tableColumnSettings.phone.required, undefined);
});
test('real board DTO supplies customer, creation, closure and workflow values including external boards', () => {
    const ticket = { _id: 'id1', ticketNumber: 'M-26-100', subject: 'נושא אמיתי', description: 'תיאור אמיתי', priority: 'HIGH', status: 'CLOSED', fieldValues: { customerId: '1234567', customerName: 'לקוח אמיתי', phone: '0501234567', custom: ['א', 'ב'] }, createdAt: '2026-11-01T12:00:00Z', closedAt: '2026-11-03T10:00:00Z', closureSummary: 'סיכום אמיתי', creator: { displayName: 'פותח אמיתי' }, closureActor: { displayName: 'סוגר אמיתי' }, currentRoomId: 'room1' };
    const dto = toTicketBoardItem(ticket, 'CLOSED', 'room1', null, null);
    const row = adaptBoardItem(dto);
    for (const [id, value] of Object.entries({ subject: ticket.subject, description: ticket.description, customerName: 'לקוח אמיתי', createdBy: 'פותח אמיתי', closedBy: 'סוגר אמיתי', closureSummary: 'סיכום אמיתי' })) assert.equal(inquiryTableValue(row, id), value);
    assert.equal(inquiryTableValue(row, 'status'), 'הפנייה נסגרה');
    assert.equal(inquiryTableValue({ ...row, date: 'transfer date' }, 'openDate'), new Date(ticket.createdAt).toLocaleDateString('he-IL'));
    assert.deepEqual(inquiryTableValue(row, 'custom'), ['א', 'ב']);
});
test('intake uses its receipt/status meanings, omits closure-only fields and respects empty layout', () => {
    const layout = intakeRowFields(['status', 'openDate', 'closingDate', 'closureSummary'], inquiryTableFields());
    assert.deepEqual(layout.tableFields, ['status', 'openDate']);
    const columns = resolveInquiryTableColumns({ fields: layout.fields, tableFields: layout.tableFields });
    assert.equal(columns[1].name, 'זמן קבלה');
    assert.equal(inquiryTableValue({ itemType: 'INTAKE', status: 'PENDING' }, 'status'), 'ממתינה לבדיקה');
    assert.deepEqual(intakeRowFields([], inquiryTableFields()).tableFields, []);
});
