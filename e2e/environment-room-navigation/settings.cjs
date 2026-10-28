'use strict';
const fs=require('node:fs'),path=require('node:path');
if(!process.env.TAMAR_ENV_SOURCE||!process.env.TAMAR_ENV_OUTPUT)throw Error('Explicit isolated source and fresh output are required');
const candidate=fs.realpathSync.native(process.env.TAMAR_ENV_SOURCE),evidence=path.resolve(process.env.TAMAR_ENV_OUTPUT);
process.env.TAMAR_RESPONSIVE_OUTPUT=evidence;
if(!candidate.replaceAll('\\','/').includes('/TamarVerification/'))throw Error('Only an owned isolated verification source is allowed');
module.exports={candidate,evidence,origin:'http://127.0.0.1:5196'};
