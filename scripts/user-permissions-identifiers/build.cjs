const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const root = path.resolve(__dirname, '../..');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const products = [
    'tamar-server/src/shared/auth/userIdentifier.js',
    'tamar-server/src/shared/auth/PersonalNumberService.js',
    'tamar-server/src/shared/auth/PersonalNumberIdentityService.js',
    'tamar-server/src/shared/auth/AuthenticatedIdentityService.js',
    'tamar-server/src/modules/users/services/userProfileAuthorization.js',
    'tamar-server/src/modules/users/services/UserManagementService.js',
    'tamar-server/src/modules/users/models/User.js',
    'tamar-server/src/modules/users/repositories/UserRepository.js',
    'tamar-server/src/modules/accessRequests/models/AccessRequest.js',
    'tamar-server/src/api/controllers/UsersController.js',
    'tamar-server/src/infrastructure/database/migrations/mapping.js',
    'tamar-server/src/infrastructure/database/migrations/personalNumberMigration.js',
    'tamar-front/src/utils/userIdentifier.js',
    'tamar-front/src/features/auth/local/localDevelopmentAuth.js',
    'tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx',
    'tamar-front/src/features/auth/sharepoint/sharePointCurrentUser.js',
    'tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js',
    'tamar-front/src/store/session.store.js',
    'tamar-front/src/features/users/hooks/useUserManagement.js',
    'tamar-front/src/features/users/services/userCreationValidation.js',
    'tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx',
    'tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx'
];
const payload = { schema: 1, repairId: 'TAMAR-USER-SCOPE-AND-OPAQUE-IDENTIFIERS-20261121', files: products.map(file => {
    const bytes = fs.readFileSync(path.join(root, file));
    return { path: file, sha256: sha(bytes), content: bytes.toString('base64') };
}) };
const bytes = Buffer.from(JSON.stringify(payload));
const template = fs.readFileSync(path.join(__dirname, 'Repair.template.ps1'), 'utf8');
const output = path.join(root, 'Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1');
fs.writeFileSync(output, '\uFEFF' + template.replace('__PAYLOAD__', zlib.gzipSync(bytes, { level: 9 }).toString('base64')).replace('__PAYLOAD_SHA256__', sha(bytes)).replace(/^\uFEFF/, ''));
console.log(JSON.stringify({ output, files: products.length, payloadSha256: sha(bytes) }));
module.exports = { products };
