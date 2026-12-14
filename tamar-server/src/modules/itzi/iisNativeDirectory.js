const { readFileSync, openSync, closeSync, fstatSync } = require('node:fs');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { isSid } = require('./windowsDirectory.js');
const { fail } = require('./validation.js');
const { CLIENT_SCOPES, validateClientScopes } = require('./scopes.js');

const accountPattern = /^[A-Za-z0-9]{1,32}$/;
const domainPattern = /^[A-Z0-9][A-Z0-9-]{0,14}$/;
const clientPattern = /^[a-f0-9]{24}$/;
const guidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const dnsPattern = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const maxProfileBytes = 2 * 1024 * 1024;
const maxAccounts = 10000;
const requesterScopes = ['intake:read', 'intake:write'];
const utcTime = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().replace('.000Z', 'Z') === value ? time : NaN;
};
// The Windows inbox runtime exposes ADSI to the existing App Pool identity.
// Pass account data over stdin and keep it out of the process command line.
const directoryCommand = Buffer.from(String.raw`
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

try {
    $inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $controller = [string]$inputData.controller
    $domainDns = [string]$inputData.domainDns
    $account = [string]$inputData.account
    $expectedSid = [string]$inputData.sid
    $expectedGuid = [string]$inputData.objectGuid
    $groupSid = [string]$inputData.groupSid
    $extraGroupSids = @($inputData.extraGroupSids)
    if ($account -notmatch '^[a-zA-Z0-9]{1,32}$') { throw 'Invalid directory account.' }
    $dns = '^[a-zA-Z0-9][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9][a-zA-Z0-9-]*)+$'
    if ($Controller -notmatch $dns -or $DomainDns -notmatch $dns -or
        !$Controller.EndsWith('.' + $DomainDns, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Invalid directory host.'
    }
    $baseDn = ($DomainDns.Split('.') | ForEach-Object { 'DC=' + $_ }) -join ','
    $auth = [DirectoryServices.AuthenticationTypes]'Secure, Signing, Sealing, ServerBind'
    $directory = [DirectoryServices.DirectoryEntry]::new("LDAP://$Controller/$baseDn", $null, $null, $auth)
    try {
        $query = [DirectoryServices.DirectorySearcher]::new($directory)
        try {
            $query.ReferralChasing = [DirectoryServices.ReferralChasingOption]::None
            $query.ClientTimeout = [TimeSpan]::FromSeconds(6)
            $query.ServerTimeLimit = [TimeSpan]::FromSeconds(5)
            $query.SizeLimit = 2
            $query.Filter = "(&(objectCategory=person)(objectClass=user)(sAMAccountName=$Account))"
            [void]$query.PropertiesToLoad.AddRange(@(
                'sAMAccountName', 'objectSid', 'objectGUID', 'userAccountControl',
                'msDS-User-Account-Control-Computed', 'accountExpires', 'whenCreated'
            ))
            $entries = $query.FindAll()
            try {
                if ($entries.Count -ne 1) {
                    @{ status = 'missing' } | ConvertTo-Json -Compress
                    exit 0
                }
                $found = $entries[0]
                $row = $found.Properties
                foreach ($name in @('samaccountname','objectsid','objectguid','useraccountcontrol','msds-user-account-control-computed','whencreated')) {
                    if (!$row.Contains($name) -or $row[$name].Count -ne 1) { throw 'Directory returned incomplete attributes.' }
                }
                $sid = [Security.Principal.SecurityIdentifier]::new([byte[]]$row['objectsid'][0], 0).Value
                $guid = [guid]::new([byte[]]$row['objectguid'][0])
                $created = [DateTime]$row['whencreated'][0]
                if ($created.Kind -eq [DateTimeKind]::Unspecified) {
                    $created = [DateTime]::SpecifyKind($created, [DateTimeKind]::Utc)
                }
                $created = $created.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
                $result = @{ account = [string]$row['samaccountname'][0]; sid = $sid; objectGuid = $guid.ToString('D'); createdAt = $created; status = 'mismatch' }
                if ($result.account -ieq $Account -and
                    (!$expectedSid -or ($sid -eq $expectedSid -and $guid.ToString('D') -eq $expectedGuid))) {
                    $expired = $false
                    if ($row.Contains('accountexpires')) {
                        $expires = [long]($row['accountexpires'][0])
                        $expired = $expires -ne 0 -and $expires -lt [DateTime]::UtcNow.ToFileTimeUtc()
                    }
                    if (([int]($row['useraccountcontrol'][0]) -band 2) -or
                        ([int]($row['msds-user-account-control-computed'][0]) -band 16) -or $expired) {
                        $result.status = 'disabled'
                    } else {
                        $entry = [DirectoryServices.DirectoryEntry]::new("LDAP://$Controller/<GUID=$($guid.ToString('D'))>", $null, $null, $auth)
                        try {
                            $entry.RefreshCache(@('objectSid', 'tokenGroups'))
                            if ([Security.Principal.SecurityIdentifier]::new([byte[]]$entry.Properties['objectSid'].Value, 0).Value -ne $sid) {
                                throw 'Directory binding changed.'
                            }
                            $result.status = 'ungrouped'
                            $result.groups = @()
                            foreach ($bytes in $entry.Properties['tokenGroups']) {
                                $tokenGroup = [Security.Principal.SecurityIdentifier]::new([byte[]]$bytes, 0).Value
                                if ($tokenGroup -eq $GroupSid) { $result.status = 'allowed' }
                                if ($extraGroupSids -contains $tokenGroup) { $result.groups += $tokenGroup }
                            }
                        } finally { $entry.Dispose() }
                    }
                }
                $result | ConvertTo-Json -Compress
            } finally { $entries.Dispose() }
        } finally { $query.Dispose() }
    } finally { $directory.Dispose() }
} catch {
    [Console]::Error.WriteLine('The directory check failed.')
    exit 1
}
`, 'utf16le').toString('base64');

function validateProfile(value, now = Date.now()) {
    const { version, stage, approval, domain, domainDns, controller, host, clientId, allowedGroupSid, accounts, scopeGroups } = value;
    if (!['pilot', 'approved'].includes(stage) || (domain !== undefined && !domainPattern.test(domain))
        || !dnsPattern.test(domainDns) || !dnsPattern.test(controller) || !controller.endsWith('.' + domainDns)
        || !dnsPattern.test(host) || !clientPattern.test(clientId) || !isSid(allowedGroupSid)) throw Error('Invalid profile');
    const connection = { stage, domain, domainDns, controller, host, clientId, allowedGroupSid };
    if (version === 2 && accounts === undefined) {
        if (scopeGroups !== undefined && (!scopeGroups || Object.getPrototypeOf(scopeGroups) !== Object.prototype
            || Object.entries(scopeGroups).some(([scope, sid]) => !CLIENT_SCOPES.includes(scope)
                || requesterScopes.includes(scope) || !isSid(sid) || sid === allowedGroupSid))) throw Error('Invalid profile scope groups');
        const groups = scopeGroups || {};
        if (stage === 'pilot' && approval === undefined) return { ...connection, scopeGroups: groups, groupPilot: true };
        const cutoff = utcTime(approval?.accountCreatedThrough), approvedAt = utcTime(approval?.approvedAt), expiresAt = utcTime(approval?.expiresAt);
        if (stage !== 'approved' || !/^[A-Za-z0-9._-]{3,80}$/.test(approval?.reference || '')
            || !/^[A-Za-z0-9._-]{3,80}$/.test(approval?.lifecycleEvidence || '')
            || approval.channelVerified !== true || approval.personalNumbersNeverReassigned !== true
            || approval.accountReplacementGateVerified !== true || approval.oldCredentialsRetired !== true
            || !Number.isFinite(cutoff) || !(cutoff <= approvedAt && approvedAt <= now && now < expiresAt)) {
            throw Error('Invalid profile approval');
        }
        return { ...connection, scopeGroups: groups, groupApproval: { cutoff, expiresAt } };
    }
    if (version !== 1 || !Array.isArray(accounts) || !accounts.length || accounts.length > maxAccounts) throw Error('Invalid profile');
    if (stage === 'approved' && (!/^[A-Za-z0-9._-]{3,80}$/.test(approval?.reference || '')
        || approval.channelVerified !== true || approval.accountNamesNeverReassigned !== true
        || approval.historicalSidBindingsVerified !== true)) throw Error('Approval is missing');

    const pinned = new Map(), sids = new Set(), guids = new Set();
    for (const { account, sid, objectGuid, scopes } of accounts) {
        if (typeof account !== 'string' || !accountPattern.test(account) || !isSid(sid) || !guidPattern.test(objectGuid)
            || sids.has(sid) || guids.has(objectGuid) || pinned.has(account.toUpperCase())) {
            throw Error('Invalid or duplicate pinned account');
        }
        pinned.set(account.toUpperCase(), { account, sid, objectGuid, scopes: validateClientScopes(scopes) });
        sids.add(sid);
        guids.add(objectGuid);
    }
    return { ...connection, accounts: pinned };
}

function loadProfile(file) {
    try {
        if (typeof file !== 'string' || !/^[A-Za-z]:[\\/]/.test(file)) throw Error('Local profile required');
        const handle = openSync(file, 'r');
        try {
            const stat = fstatSync(handle);
            if (!stat.isFile() || stat.size > maxProfileBytes) throw Error('Invalid profile size');
            return validateProfile(JSON.parse(readFileSync(handle, 'utf8').replace(/^\uFEFF/, '')));
        } finally { closeSync(handle); }
    } catch {
        fail(503, 'ITZI_IIS_NATIVE_UNAPPROVED', 'The local IIS integration profile is missing or invalid');
    }
}

async function lookupAccount(profile, binding) {
    const executable = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const stdout = await new Promise((resolve, reject) => {
        const child = execFile(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', directoryCommand],
            { timeout: 10000, maxBuffer: 8192, windowsHide: true }, (error, output) => error ? reject(error) : resolve(output));
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify({ controller: profile.controller, domainDns: profile.domainDns,
            account: binding.account, sid: binding.sid ?? null, objectGuid: binding.objectGuid ?? null, groupSid: profile.allowedGroupSid,
            extraGroupSids: [...new Set(Object.values(profile.scopeGroups || {}))] }));
    });
    return JSON.parse(stdout);
}

function createAccountResolver({ lookup = lookupAccount, now = Date.now } = {}) {
    const cached = new Map(), pending = new Map();
    return async (profile, binding, refresh) => {
        const dynamic = profile.groupPilot || profile.groupApproval;
        const key = JSON.stringify([profile.controller, profile.domainDns, profile.allowedGroupSid,
            binding.account.toUpperCase(), binding.sid, binding.objectGuid, profile.groupApproval?.cutoff,
            Object.entries(profile.scopeGroups || {})]);
        if (pending.has(key)) return pending.get(key);
        const prior = cached.get(key);
        if (!dynamic && !refresh && prior?.until > now()) return prior.sid;
        cached.delete(key);
        if (pending.size >= 8) fail(503, 'ITZI_IIS_DIRECTORY_UNAVAILABLE', 'The Windows directory cannot be checked at this time');

        const operation = (async () => {
            let result;
            try { result = await lookup(profile, binding); }
            catch { fail(503, 'ITZI_IIS_DIRECTORY_UNAVAILABLE', 'The Windows directory could not be verified'); }
            if (result?.status === 'missing' || result?.status === 'mismatch' || !isSid(result?.sid) || !guidPattern.test(result?.objectGuid)
                || (!dynamic && (result.sid !== binding.sid || result.objectGuid !== binding.objectGuid))
                || typeof result?.account !== 'string' || result.account.toUpperCase() !== binding.account.toUpperCase()) {
                fail(403, 'ITZI_IIS_ACCOUNT_BINDING_MISMATCH', 'The Windows account has no matching approved directory binding');
            }
            if (result.status === 'disabled') fail(403, 'ITZI_IIS_ACCOUNT_DISABLED', 'The Windows account is inactive');
            if (result.status === 'ungrouped') fail(403, 'ITZI_IIS_GROUP_FORBIDDEN', 'The Windows account is not in the authorized integration group');
            if (result.status !== 'allowed') fail(503, 'ITZI_IIS_DIRECTORY_UNAVAILABLE', 'The Windows directory could not be verified');
            if (profile.groupApproval) {
                const createdAt = utcTime(result.createdAt);
                if (!Number.isFinite(createdAt) || !Array.isArray(result.groups)) {
                    fail(503, 'ITZI_IIS_DIRECTORY_UNAVAILABLE', 'The Windows directory could not be verified');
                }
                if (createdAt > profile.groupApproval.cutoff) {
                    fail(403, 'ITZI_IIS_ACCOUNT_PENDING', 'The Windows account is pending organizational approval');
                }
                return { sid: result.sid, number: result.account,
                    scopes: [...requesterScopes, ...Object.keys(profile.scopeGroups).filter(scope => result.groups.includes(profile.scopeGroups[scope]))] };
            }
            if (profile.groupPilot) return result.sid;
            if (cached.size >= 512) cached.delete(cached.keys().next().value);
            cached.set(key, { sid: result.sid, until: now() + 60000 });
            return result.sid;
        })();
        pending.set(key, operation);
        try { return await operation; }
        finally { pending.delete(key); }
    };
}

module.exports = { loadProfile, validateProfile, createAccountResolver, accountPattern, domainPattern, clientPattern };
