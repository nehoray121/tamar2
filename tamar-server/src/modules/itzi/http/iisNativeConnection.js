const { timingSafeEqual, createHash } = require('node:crypto');
const path = require('node:path');
const { assertEnabled } = require('../config.js');
const { fail } = require('../validation.js');
const { scopeFor } = require('./windowsContract.js');
const { loadProfile, createAccountResolver, accountPattern, domainPattern, clientPattern } = require('../iisNativeDirectory.js');

const pipePattern = /^\\\\\.\\pipe\\[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const keyPattern = /^[a-f0-9]{64}$/;
const windowsAuthorization = /^(?:NTLM|Negotiate)[ \t]+[A-Za-z0-9+/]+={0,2}$/i;
const incompatibleHeaders = ['x-itzi-user-token', 'x-tamar-iis-client', 'x-tamar-iis-sid',
    'x-tamar-iis-time', 'x-tamar-iis-nonce', 'x-tamar-iis-signature'];
const denyIdentity = () => fail(401, 'ITZI_WINDOWS_REQUIRED', 'A verified IIS Windows identity is required');
const unavailable = () => fail(503, 'ITZI_IIS_NATIVE_UNAVAILABLE', 'The IIS Windows integration is not configured for this listener');
const pilotVerified = () => fail(503, 'ITZI_IIS_PILOT_VERIFIED', 'IIS identity and integration access verified in read-only pilot mode');
const ownerKeyFor = (clientId, sid) => createHash('sha256').update(clientId + '\n' + sid).digest('hex');
const personKeyFor = (clientId, account) => createHash('sha256')
    .update('ITZI-IIS-PERSON-V2\0' + clientId + '\0' + account.toUpperCase()).digest('hex');
function rejectRevoked(context, ownerKey) {
    if (context.client.revokedIdentityKeys?.includes(ownerKey)) {
        fail(403, 'ITZI_IDENTITY_REVOKED', 'The Windows account is revoked for this connection');
    }
}

function header(req, name, optional = false) {
    const values = req.headersDistinct?.[name];
    if (optional && values === undefined) return undefined;
    if (values?.length !== 1 || !values[0] || values[0].includes(',')) denyIdentity();
    return values[0];
}

function runtimeFromEnvironment(env, platform) {
    return { platform, nodeEnv: env.NODE_ENV?.trim(), authMode: env.AUTH_MODE?.trim(),
        iisnodeVersion: env.IISNODE_VERSION, domain: env.TAMAR_WINDOWS_AUTH_DOMAIN,
        key: env.TAMAR_IIS_IDENTITY_KEY, programData: env.ProgramData };
}

function verifyChannel(req, { platform, nodeEnv, authMode, iisnodeVersion, key, domain }) {
    req.itziAuthStage = 'iis_native_runtime';
    if (platform !== 'win32' || nodeEnv !== 'production' || authMode !== 'verified_personal_number'
        || !iisnodeVersion || !keyPattern.test(key || '') || !domainPattern.test((domain || '').toUpperCase())) unavailable();

    req.itziAuthStage = 'iis_native_transport';
    const socket = req.socket;
    const listener = socket?.server?.address();
    if (typeof listener !== 'string' || !pipePattern.test(listener)
        || socket.remoteAddress !== undefined || socket.localAddress !== undefined) denyIdentity();

    const proof = header(req, 'x-tamar-iis-identity-key');
    if (!keyPattern.test(proof) || !timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(key, 'hex'))) denyIdentity();
}

function verifyCredentialHeaders(req) {
    if (incompatibleHeaders.some(name => Object.hasOwn(req.headersDistinct, name))) denyIdentity();
    const authorization = header(req, 'authorization', true);
    if (authorization && !windowsAuthorization.test(authorization)) denyIdentity();
}

function readIdentity(req, domain) {
    const authUser = header(req, 'x-iisnode-auth_user');
    const logonUser = header(req, 'x-iisnode-logon_user');
    const authType = header(req, 'x-iisnode-auth_type');
    if (authUser.toUpperCase() !== logonUser.toUpperCase() || !/^(Negotiate|Kerberos|NTLM)$/i.test(authType)) denyIdentity();
    const [accountDomain, account, extra] = authUser.split('\\');
    if (extra !== undefined || !accountPattern.test(account || '')) denyIdentity();
    if (accountDomain.toUpperCase() !== domain.toUpperCase()) {
        fail(403, 'ITZI_WINDOWS_DOMAIN_FORBIDDEN', 'The Windows domain is not authorized');
    }
    return account;
}

function existingVerifier(req) {
    // Resolve the organizational copy at request time so the legacy/local
    // application still starts without that deployment-specific module.
    return require('../../../shared/auth/getVerifiedWindowsPersonalNumber.js')(req);
}

function createIisNativeGate(service, { env = process.env, platform = process.platform,
    runtime = runtimeFromEnvironment(env, platform),
    verifyPersonalNumber = existingVerifier, readProfile = loadProfile,
    resolveAccount = createAccountResolver() } = {}) {
    return (req, _res, next) => Promise.resolve().then(async () => {
        assertEnabled(service.config);
        verifyChannel(req, runtime);
        req.itziAuthStage = 'iis_native_credentials';
        verifyCredentialHeaders(req);
        req.itziAuthStage = 'iis_native_identity';
        const account = readIdentity(req, runtime.domain);

        let verified;
        try { verified = await verifyPersonalNumber(req); }
        catch { unavailable(); }
        if (verified !== account) denyIdentity();

        req.itziAuthStage = 'iis_native_profile';
        const profilePath = service.config.iisNativeProfile ?? (runtime.programData &&
            path.join(runtime.programData, 'Tamar', 'ITZi-Authentication', 'native-profile.json'));
        const profile = readProfile(profilePath);
        if (!clientPattern.test(profile.clientId) || (profile.domain !== undefined &&
            profile.domain !== runtime.domain.toUpperCase())) unavailable();
        if (header(req, 'host').toLowerCase() !== profile.host) denyIdentity();
        const scope = scopeFor(service.config, req.method, req.originalUrl);
        if (!scope) fail(404, 'NOT_IMPLEMENTED', 'This integration endpoint is not enabled');

        if (profile.groupPilot || profile.groupApproval) {
            req.itziAuthStage = 'iis_native_approval';
            if (profile.groupPilot ? profile.stage !== 'pilot' : profile.stage !== 'approved') unavailable();
            req.itziAuthStage = 'connection_authorization';
            const context = await service.authenticateWindowsConnection(profile.clientId, scope);
            req.itziAuthStage = 'iis_native_directory';
            const directory = await resolveAccount(profile, { account }, true);
            if (profile.groupPilot) {
                rejectRevoked(context, ownerKeyFor(profile.clientId, directory));
                return pilotVerified();
            }
            req.itziAuthStage = 'iis_native_approval';
            if (Date.now() >= profile.groupApproval.expiresAt) unavailable();
            const legacyWindowsOwnerKey = ownerKeyFor(profile.clientId, directory.sid);
            const ownerKey = personKeyFor(profile.clientId, directory.number);
            rejectRevoked(context, legacyWindowsOwnerKey);
            rejectRevoked(context, ownerKey);
            if (!directory.scopes.includes(scope)) fail(403, 'ITZI_IIS_GROUP_FORBIDDEN', 'The Windows group does not authorize this operation');
            const authorizeAssignee = async number => {
                let assignee;
                try { assignee = await resolveAccount(profile, { account: number }, true); }
                catch (error) {
                    if (error.statusCode === 403) fail(403, 'NOT_ROOM_MEMBER', 'The assignee is not authorized for Operations');
                    throw error;
                }
                if (!assignee.scopes.includes('professional:inquiries')) {
                    fail(403, 'NOT_ROOM_MEMBER', 'The assignee is not authorized for Operations');
                }
                rejectRevoked(context, ownerKeyFor(profile.clientId, assignee.sid));
                rejectRevoked(context, personKeyFor(profile.clientId, assignee.number));
            };
            req.itziContext = { ...context, client: { ...context.client, scopes: context.client.scopes.filter(grant => directory.scopes.includes(grant)) },
                personWindowsIdentity: true, windowsPersonalNumber: directory.number,
                windowsOwnerKey: ownerKey, legacyWindowsOwnerKey, connectionIdentityKey: ownerKey, authorizeAssignee };
            delete req.itziAuthStage;
            return;
        }

        req.itziAuthStage = 'iis_native_account_authorization';
        const binding = profile.accounts.get(account.toUpperCase());
        if (!binding || !binding.scopes.includes(scope)) {
            fail(403, 'ITZI_IIS_ACCOUNT_FORBIDDEN', 'The Windows account does not authorize this operation');
        }

        req.itziAuthStage = 'iis_native_directory';
        const sid = await resolveAccount(profile, binding, req.method !== 'GET' || profile.stage === 'pilot');
        const ownerKey = ownerKeyFor(profile.clientId, sid);
        req.itziAuthStage = 'connection_authorization';
        const context = await service.authenticateWindowsConnection(profile.clientId, scope);
        rejectRevoked(context, ownerKey);
        if (profile.stage === 'pilot') return pilotVerified();
        req.itziContext = { ...context, client: { ...context.client, scopes: context.client.scopes.filter(grant => binding.scopes.includes(grant)) },
            windowsPersonalNumber: account, windowsSid: sid, windowsOwnerKey: ownerKey, connectionIdentityKey: ownerKey };
        delete req.itziAuthStage;
    }).then(() => next(), next);
}

module.exports = { createIisNativeGate };
