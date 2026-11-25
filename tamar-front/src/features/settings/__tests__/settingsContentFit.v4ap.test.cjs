const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const page = read('../../../pages/SettingsPage/SettingsPage.jsx');
const editor = read('../components/CentralFieldEditor.jsx');
const dependency = read('../components/FieldDependencyEditor.jsx');
const css = read('../styles/centralFieldEditor.css');
const workspaceCss = read('../styles/settingsFieldEditor.v4ao.css');

// Former compact/fallback source slices were removed with the old editor.
// Browser tests now exercise mapping and fit; retain integration boundaries here.
test('central editor remains within the responsive three-region workspace', () => {
    assert.ok(page.includes('tamar-settings-fields-grid-v4ao'));
    assert.ok(page.includes('<ActiveFieldsPanel'));
    assert.ok(page.includes('<TemplatePanel'));
    assert.ok(page.includes('<CentralFieldEditor'));
    assert.doesNotMatch(css + read('../styles/fieldDependencyEditor.css'), /\.tamar-settings-fields-grid|\.app-shell|\.dashboard|:root|@font-face|\bzoom\s*:|scale\(/);
});
test('editor body owns fallback scrolling and footer remains in normal flex flow', () => {
    assert.ok(editor.indexOf('</fieldset>') < editor.indexOf('<footer'));
    assert.match(workspaceCss, /\.tfe-body\s*\{[^}]*overflow:\s*auto/s);
    assert.match(css, /\.tfe-footer\s*\{[^}]*flex:\s*0 0 auto/s);
    assert.doesNotMatch(css, /(?:min-|max-)?height:\s*(116|132)px/);
});
test('preview uses the real form control and independent mode removes dependent sections', () => {
    assert.ok(dependency.includes('<DynamicField'));
    assert.ok(dependency.includes('prunePreviewValues'));
    assert.match(dependency, /dependent && <>[\s\S]*<RuleCard[\s\S]*<DependencyPreview/);
});
test('rule cards expose their expanded state and remain separate from the option list editor', () => {
    assert.match(dependency, /aria-expanded=\{open\} aria-controls=\{id\}/);
    assert.ok(editor.includes('<FieldOptionTiles'));
    assert.doesNotMatch(dependency, /FieldOptionTiles|editOption|editor\.save/);
});
test('protected controls and explicit save replace the old autosave editor footer', () => {
    assert.ok(editor.includes('editor.saving || field.locked'));
    assert.ok(editor.includes('!editor.canSave || editor.saving'));
    assert.doesNotMatch(editor, /שדה פעיל|השינויים נשמרים אוטומטית/);
    assert.ok(page.includes('autosave: true'));
});
