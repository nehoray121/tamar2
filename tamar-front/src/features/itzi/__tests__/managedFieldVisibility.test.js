import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, stop } from 'esbuild';
import { normalizeSettings } from '../../settings/services/settingsRepository.js';
import { inquiryDetailLayout } from '../../inquiries/layout/inquiryDetailLayout.js';
import { managedFieldFixture } from './managedFieldFixtures.js';
const require = createRequire(import.meta.url);
const settingsFixture = fields => ({ roomId: 'room-A', fields, sections: [{ id: 'itzi-existing', title: 'IT-Zi', fields: fields.map(field => ({ id: field.id, visible: true, width: field.width })) }], itziManagedFields: { bindings: Object.fromEntries(fields.map(field => [field.protectedSourceKey, field.id])) } });
async function component(relative) {
    const output = await build({ entryPoints: [fileURLToPath(new URL(relative, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' } });
    const module = { exports: {} }; Function('require', 'module', 'exports', output.outputFiles[0].text)(require, module, module.exports); return module.exports;
}
test.after(() => stop());

test('normal settings normalization preserves four existing managed identities, optional flags and saved layout order', () => {
    const fields = managedFieldFixture(), input = settingsFixture(fields), snapshot = structuredClone(input);
    const normalized = normalizeSettings(input);
    assert.equal(normalized.fields.length, 4);
    fields.forEach((field, index) => {
        for (const [key, value] of Object.entries(field)) assert.deepEqual(normalized.fields[index][key], value, `${field.id}.${key}`);
    });
    assert.deepEqual(normalized.itziManagedFields.bindings, input.itziManagedFields.bindings);
    assert.deepEqual(normalized.sections.find(section => section.id === 'itzi-existing').fields.map(field => field.id), fields.map(field => field.id));
    assert.deepEqual(input, snapshot);
});

test('manual details and edit use all configured IT-Zi fields independently of absent, blank or existing ticket values', () => {
    const fields = managedFieldFixture(), settings = settingsFixture(fields);
    for (const fieldValues of [{}, { customerId: '123' }, { [fields[0].id]: '' }, { [fields[0].id]: 'existing PC' }]) {
        const layout = inquiryDetailLayout(settings, { fieldValues });
        assert.deepEqual(layout.fields.filter(field => field.ownerIntegration === 'ITZI').map(field => field.id), fields.map(field => field.id));
        assert.deepEqual(layout.sections.find(section => section.id === 'itzi-existing').fields.map(field => field.id), fields.map(field => field.id));
    }
    assert.equal(inquiryDetailLayout({ fields: [], sections: settings.sections }).fields.some(field => field.ownerIntegration === 'ITZI'), false, 'Stale layout references never manufacture another room definitions');
});

test('protected managed definitions render blank editable values through normal new-form and detail-edit controls', async () => {
    const { DynamicField } = await component('../../inquiries/components/RoomFieldsCard.jsx');
    const { default: InquiryFormField } = await component('../../inquiries/layout/InquiryFormField.jsx');
    const fields = managedFieldFixture(), fieldsById = new Map(fields.map(field => [field.id, field]));
    for (const field of fields) {
        const createHtml = renderToStaticMarkup(React.createElement(DynamicField, { field, value: '', values: {}, fieldsById, onChange() {} }));
        const editHtml = renderToStaticMarkup(React.createElement(InquiryFormField, { field, value: '', editable: true, onChange() {} }));
        for (const html of [createHtml, editHtml]) {
            assert(html.includes(field.name)); assert.doesNotMatch(html, /readonly=""|disabled=""|required=""/);
        }
        assert.match(editHtml, new RegExp(`data-inquiry-field-content="${field.id}"`));
    }
});
