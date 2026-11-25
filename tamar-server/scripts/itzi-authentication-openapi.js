module.exports = document => {
    const base='/api/integrations/itzi/v2/intake-requests';
    const active=new Set([base,base+'/{intakeRequestId}',base+'/by-external/{externalRequestId}']);
    document.info.description='ITZ Support v2: Windows Negotiate through the configured IIS bridge only. ITZ supplies requester data; no matching Tamar account is required. HTTP v2/schemaVersion 2, PENDING approval, explicit OU authorization and persistent connection idempotency are retained. Organizational IIS acceptance remains required.';
    document.components.securitySchemes.WindowsConnection={type:'http',scheme:'negotiate',description:'IIS validates Kerberos and the configured connection group. Node verifies a request-bound IIS signature and applies the persistent connection scopes. ITZ obtains no Tamar token or application key.'};
    delete document.components.securitySchemes.IntegrationCredential;
    for(const [path,item] of Object.entries(document.paths)) {
        if(!path.startsWith('/api/integrations/itzi/v2/')) continue;
        if(!active.has(path)){delete document.paths[path];continue;}
        for(const op of Object.values(item)){
            if(!op.responses)continue;
            op.security=[{WindowsConnection:[]}];
            op.parameters=(op.parameters||[]).filter(p=>p.name?.toLowerCase()!=='x-itzi-user-token');
            op.description='ITZ supplies requester.claimedPersonalNumber/displayName/phone without local user lookup or AD requester mapping. IIS connection identity never replaces body requester data. Connection scope, OU authorization and unchanged-body replay remain enforced. IIS signs each transport attempt; ITZ retains the same frozen body and Idempotency-Key.';
            if(op.responses['401']) {
                op.responses['401'].description='IIS Windows authentication or its request proof is missing/invalid. Direct credentials are rejected.';
                op.responses['401'].headers={'WWW-Authenticate':{schema:{type:'string',const:'Negotiate'}}};
                delete op.responses['401'].content?.['application/json']?.examples;
            }
        }
    }
    const schemas=document.components.schemas;
    schemas.IntakePayload.properties.requester.properties.claimedPersonalNumber.description='Requester code supplied by ITZ. Trim surrounding whitespace; preserve case and leading zeros; 1–10 ASCII letters/digits. No matching Tamar account, requester AD lookup or UI login is required. This value grants no permissions or /me ownership.';
    for(const name of ['Client','ClientInput']){
        for(const prop of ['expiresAt','expiryStatus'])delete schemas[name].properties[prop];
        schemas[name].required=schemas[name].required.filter(p=>!['expiresAt','expiryStatus'].includes(p));
    }
    schemas.Client.properties.authenticationMode={const:'WINDOWS_NEGOTIATE'};schemas.Client.required.push('authenticationMode');
    schemas.ClientInput.properties.scopes.description='Persistent connection permissions. Only intake:write/read are active externally; legacy scopes grant no fallback route.';
    const create=document.paths['/api/itzi/clients'].post;
    create.summary='Create a scoped Windows connection policy';create.description='Returns a persistent connection ID and permissions only. No credential is issued. Reuse the existing ID when upgrading to retain receipts and idempotency.';
    const result=create.responses['201'].content['application/json'].schema.properties.data;
    delete result.properties.credential;result.required=['client'];
    delete document.paths['/api/itzi/clients/{clientId}/rotate'];
    delete document.paths['/api/itzi/clients/{clientId}/expiry'];
};
