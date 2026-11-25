'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { inspectSourceLayout } = require('../scripts/verify-architecture.js');
const projectRoot = path.resolve(__dirname, '..');

function candidate(t) {
    const temporaryRoot = fs.realpathSync(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temporaryRoot, 'tamar-architecture-'));
    fs.cpSync(path.join(projectRoot, 'src'), path.join(root, 'src'), { recursive: true });
    for (const name of ['identity.js', 'persistentSessions.js']) {
        const destination = path.join(root, 'scripts', 'local-auth', name);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(path.join(projectRoot, 'scripts', 'local-auth', name), destination);
    }
    t.after(() => {
        assert.equal(path.dirname(root), temporaryRoot);
        assert.ok(path.basename(root).startsWith('tamar-architecture-'));
        fs.rmSync(root, { recursive: true, force: true });
    });
    return {
        root,
        write(file, source) {
            const target = path.join(root, 'src', file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, source);
        },
        append(file, source) { fs.appendFileSync(path.join(root, 'src', file), source); },
        errors() { return inspectSourceLayout(root).errors.join('\n'); }
    };
}

test('all production files use the five canonical roots with resolvable imports and the original lazy catalog', () => {
    const result = inspectSourceLayout();
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.directories, ['api', 'config', 'infrastructure', 'modules', 'shared']);
    assert.equal(result.modelCatalogEntries, 27);
    assert.equal(result.existingDeferredCatalogCycles, 1);
    assert.ok(result.sourceFiles > 200);
});

test('architecture rejects an extra old root and misplaced HTTP controller', (t) => {
    const fixture = candidate(t);
    fixture.write('services/LegacyController.js', 'module.exports = class LegacyController {};');
    assert.match(fixture.errors(), /exactly five directories/);
    assert.match(fixture.errors(), /HTTP controller outside src\/api\/controllers/);
});

test('architecture rejects unresolved imports and incorrect path casing', (t) => {
    const fixture = candidate(t);
    fixture.write('shared/utils/Missing.js', "require('./missing-file.js');");
    fixture.write('shared/utils/Casing.js', "require('../errors/apperror.js');");
    const errors = fixture.errors();
    assert.match(errors, /Unresolved relative import.*missing-file/);
    assert.match(errors, /(?:casing mismatch|Unresolved relative import).*apperror/);
});

test('architecture rejects unknown computed imports and compatibility shims', (t) => {
    const fixture = candidate(t);
    fixture.write('shared/utils/Computed.js', 'require(process.env.IMPLEMENTATION);');
    fixture.write('shared/utils/Shim.js', "module.exports = require('./asyncHandler.js');");
    assert.match(fixture.errors(), /Unapproved computed require/);
    assert.match(fixture.errors(), /Obsolete implementation re-export shim/);
});

test('architecture rejects missing, duplicated, or reordered catalog definitions', (t) => {
    const fixture = candidate(t);
    const file = 'infrastructure/database/topology.js';
    const source = fs.readFileSync(path.join(fixture.root, 'src', file), 'utf8');
    fixture.write(file, source.replace('../../modules/users/models/User.js', '../../modules/users/models/UserLifecycleLock.js'));
    assert.match(fixture.errors(), /complete canonical 27-entry registration order/);
});

test('architecture rejects eager catalog loading and duplicated model registration', (t) => {
    const fixture = candidate(t);
    fixture.append('infrastructure/database/topology.js', "\nrequire('../../modules/users/models/User.js');\n");
    fixture.write('modules/users/models/Duplicate.js', "require('../../../infrastructure/database/modelFactory.js').registerModel('User', {});\n");
    assert.match(fixture.errors(), /must stay in the deferred catalog/);
    assert.match(fixture.errors(), /Duplicate model registration User/);
});

test('architecture rejects new cycles including new edges within the existing catalog component', (t) => {
    const fixture = candidate(t);
    fixture.write('shared/utils/CycleA.js', "require('./CycleB.js');");
    fixture.write('shared/utils/CycleB.js', "require('./CycleA.js');");
    fixture.append('modules/users/models/User.js', "\nrequire('../../organization/models/Room.js');\n");
    const errors = fixture.errors();
    assert.match(errors, /New circular dependency: src\/shared\/utils\/Cycle/);
    assert.match(errors, /New circular dependency: src\/modules\/users\/models\/User.js -> src\/modules\/organization\/models\/Room.js/);
});

test('architecture rejects business modules importing controllers or dependency composition', (t) => {
    const fixture = candidate(t);
    fixture.write('modules/users/services/InvalidBoundary.js', "require('../../../api/routes/index.js'); require('../../../infrastructure/bootstrap/createServiceContainer.js');");
    assert.match(fixture.errors(), /Business\/shared code imports an HTTP adapter or bootstrap composition/);
});

test('architecture rejects inline endpoint handlers while allowing route middleware', (t) => {
    const fixture = candidate(t);
    fixture.write('api/routes/inline.routes.js', "router.get('/probe', asyncHandler(async (req, res) => { res.json({}); }));");
    assert.match(fixture.errors(), /HTTP handler implementation must be in api\/controllers/);
});
