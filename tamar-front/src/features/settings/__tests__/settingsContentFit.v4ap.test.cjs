const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const page = read('../../../pages/SettingsPage/SettingsPage.jsx');
const editor = read('../components/CentralFieldEditor.jsx');
const css = read('../styles/centralFieldEditor.css');

// Former compact/fallback source slices were removed with the old editor.
// Browser tests now exercise mapping and fit; retain integration boundaries here.
test('central editor remains within the original three-column grid', () => {
    assert.ok(page.includes('xl:grid-cols-[minmax(250px,0.82fr)_minmax(480px,1.85fr)_minmax(220px,0.68fr)]'));
    assert.ok(page.includes('<ActiveFieldsPanel'));
    assert.ok(page.includes('<TemplatePanel'));
    assert.ok(page.includes('<CentralFieldEditor'));
    assert.doesNotMatch(css, /\.tamar-settings-fields-grid|\.app-shell|\.dashboard|:root|@font-face|\bzoom\s*:|scale\(/);
});
test('editor body owns fallback scrolling and footer remains in normal flex flow', () => {
    assert.ok(editor.indexOf('</fieldset>') < editor.indexOf('<footer'));
    assert.match(css, /\.tfe-body\s*\{[^}]*overflow:\s*auto/s);
    assert.match(css, /\.tfe-footer\s*\{[^}]*flex:\s*0 0 auto/s);
    assert.doesNotMatch(css, /(?:min-|max-)?height:\s*(116|132)px/);
});
test('preview uses the real form control and independent mode removes dependent sections', () => {
    assert.ok(editor.includes('DynamicField'));
    assert.ok(editor.includes('prunePreviewValues'));
    assert.match(editor, /canDepend\(field\) && dependent && <>[\s\S]*id="dependency"[\s\S]*id="preview"/);
    assert.ok(editor.includes('current === id ? null : id'));
});
test('large mappings paginate explicitly and retain complete underlying mapping', () => {
    assert.ok(editor.includes('options.length > 12'));
    assert.ok(editor.includes('field.dependencyMap || {}'));
    assert.ok(editor.includes('ArrowNavigation'));
    assert.doesNotMatch(editor, /חיפוש ערכי שדה האב|tfe-parent-search/);
    assert.ok(editor.includes('selected.length'));
});
test('protected controls and explicit save replace the old autosave editor footer', () => {
    assert.ok(editor.includes('editor.saving || field.locked'));
    assert.ok(editor.includes('!editor.canSave || editor.saving'));
    assert.doesNotMatch(editor, /שדה פעיל|השינויים נשמרים אוטומטית/);
    assert.ok(page.includes('autosave: true'));
});
