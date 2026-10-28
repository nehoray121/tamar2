'use strict';
// Test-process safety fence. This never loads into a normal Tamar service.
const net=require('node:net');
const original=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 const first=args[0];
 const port=Number(typeof first==='object'?first?.port:first);
 if(port===27017)throw Object.assign(new Error('QA refuses the regular MongoDB port27017'),{code:'QA_REGULAR_DATABASE_REFUSED'});
 return original.apply(this,args);
};
