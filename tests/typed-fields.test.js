import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {isTimeValue,typedFieldError,orderCheckboxValues} from '../tamar-front/src/features/inquiries/domain/typedFieldValues.js';
const require=createRequire(import.meta.url),server=require('../tamar-server/src/modules/tickets/domain/typedFieldValidation.js');
const fields=[{id:'time',name:'שעה',type:'time',required:true},{id:'checks',name:'סימונים',type:'checkboxes',options:['A, punctuation','B','C'],required:true}];
test('R11 time client/server agree on minute-only canonical values',()=>{
 for(const v of ['00:00','01:05','23:59']){assert.ok(isTimeValue(v));assert.ok(server.isTimeValue(v));assert.equal(typedFieldError(fields[0],v),'');}
 for(const v of ['24:00','9:30','12:60','12:30:00','2026-01-01T12:30',0,false,null]){assert.equal(isTimeValue(v),false);assert.throws(()=>server.validateTypedValues(fields,{time:v,checks:['B']}));}
 assert.throws(()=>server.validateTypedValues(fields,{time:'',checks:['B']}));assert.equal(server.validateTypedValues([{...fields[0],required:false}],{time:''}).time,'');
});
test('R11 checkboxes are arrays, deduplicated in definition order with punctuation intact',()=>{
 const v=server.validateTypedValues(fields,{time:'00:00',checks:['C','A, punctuation','C']});assert.deepEqual(v.checks,['A, punctuation','C']);assert.deepEqual(orderCheckboxValues(fields[1].options,['C','B','C']),['B','C']);
 for(const checks of ['',true,['UNKNOWN'],[1],[]])assert.throws(()=>server.validateTypedValues(fields,{time:'12:00',checks}));
 assert.deepEqual(server.validateTypedValues([{...fields[1],required:false}],{}).checks,[]);
});
test('R11 option removal preserves historical answers without accepting invented historical values',()=>{
 const previous={time:'00:00',checks:['retired label']};assert.deepEqual(server.validateTypedValues(fields,{...previous,checks:['B','retired label']},previous).checks,['B','retired label']);
 assert.throws(()=>server.validateTypedValues(fields,{time:'00:00',checks:['new forged']},previous));assert.deepEqual(server.validateTypedValues(fields,{},previous),previous);
});
test('R11 unsupported dependency semantics cannot enter settings or copies',()=>{
 assert.throws(()=>server.validateTypedDefinitions([{...fields[1],parentId:'p'}]));assert.throws(()=>server.validateTypedDefinitions([...fields,{id:'child',type:'select',parentId:'checks'}]));
 assert.throws(()=>server.validateTypedDefinitions([{...fields[1],options:['x','x']}]));
 server.validateTypedDefinitions(fields);
});
