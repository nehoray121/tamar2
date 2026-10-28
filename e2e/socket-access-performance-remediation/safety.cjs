'use strict';
// Tests only: deny the regular MongoDB and all non-loopback outgoing sockets.
const net=require('node:net');
const original=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 const first=Array.isArray(args[0])?args[0][0]:args[0];
 const port=Number(typeof first==='object'?first?.port:first);
 const host=typeof first==='object'?first?.host:typeof args[1]==='string'?args[1]:undefined;
 if(port===27017||host&&!['127.0.0.1','localhost','::1'].includes(host))throw Object.assign(new Error('Remediation test network boundary refused'),{code:'QA_NETWORK_REFUSED'});
 return original.apply(this,args);
};
