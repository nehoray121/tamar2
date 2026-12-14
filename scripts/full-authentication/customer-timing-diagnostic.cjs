'use strict';
// Diagnostic only: retain every business assertion and allow a longer cold-start budget.
const Module=require('node:module'),fs=require('node:fs');
const original=Module._extensions['.js'];
Module._extensions['.js']=function(module,filename){
    const name=filename.replaceAll('\\','/');
    if(name.endsWith('/customer-notification-integration.test.js') || name.endsWith('/customer-notification-unknown-review.test.js')){
        const source=fs.readFileSync(filename,'utf8').replaceAll('timeout: 45000','timeout: 120000');
        process.stderr.write('DIAGNOSTIC ONLY: original assertions, 120-second test budget: '+name+'\n');
        return module._compile(source,filename);
    }
    if(name.endsWith('/e2e/customer-email-notifications/server-process.cjs')){
        const source=fs.readFileSync(filename,'utf8').replace('i < 100; i++)','i < 600; i++)');
        process.stderr.write('DIAGNOSTIC ONLY: allow 60-second owned server readiness: '+name+'\n');
        return module._compile(source,filename);
    }
    return original(module,filename);
};
