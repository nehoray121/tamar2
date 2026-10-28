'use strict';
const fs=require('node:fs'),path=require('node:path');
const candidate=fs.realpathSync.native(path.resolve(__dirname,'../..'));
const evidence=process.env.TAMAR_RESPONSIVE_OUTPUT;if(!evidence)throw Error('TAMAR_RESPONSIVE_OUTPUT is mandatory; prevents historical evidence overwrite');
module.exports={candidate,evidence:path.resolve(evidence),origin:'http://127.0.0.1:5195'};
