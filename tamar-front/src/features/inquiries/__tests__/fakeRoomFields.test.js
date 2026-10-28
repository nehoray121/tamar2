import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { restoreInquiryDraftValues } from '../domain/inquiryDraftValues.js';

const fakeIds = ['extraRequired','extraOptional'];
const fakeLabels = ['שדה חדר נוסף (אופציונלי)','שדה חדר נוסף 2 (אופציונלי)'];
const require = createRequire(import.meta.url);
const compiled = await build({entryPoints:[fileURLToPath(new URL('../components/RoomFieldsCard.jsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',packages:'external'});
const component = {exports:{}};
Function('require','module','exports',compiled.outputFiles[0].text)(require,component,component.exports);
const render = dynamicFields => renderToStaticMarkup(React.createElement(component.exports.default, {
  fields:{treatmentMode:'',location:''}, dynamicFields, setField(){}, environments:[], selectedEnvironment:{subEnvironments:[]},selectedSubEnvironment:{rooms:[]},requiredDone:0,requiredTotal:0
}));
for (const [caseId, fields] of [['01',[]],['02',[{id:'A',name:'Field A',type:'text'}]],['03',[{id:'A',name:'Field A',type:'text'},{id:'B',name:'Field B',type:'text'}]]]) {
  test(`FAKE-ROOM-FIELDS-${caseId} renders only real configurable controls and no demo controls`, () => {
    const html=render(fields);
    for(const token of [...fakeIds,...fakeLabels]) assert.equal(html.includes(token),false);
    // One responsive grid keeps one control per real field at every width.
    const actual=[...html.matchAll(/<input[^>]*aria-label="([^"]+)"/g)].map(match=>match[1]);
    assert.deepEqual(actual.sort(),fields.map(field=>field.name).sort());
    assert.match(html,/אופן טיפול בפנייה/);
    // Location is now opt-in; arbitrary real configured fields remain visible.
    assert.doesNotMatch(html,/מיקום/);
  });
}
test('FAKE-ROOM-FIELDS-04/05 restoring an old draft retains real fields and drops removed/unknown controls', () => {
  const defaults={personalId:'',customerName:'',phone:'',priority:'נמוכה-3',description:'',treatmentMode:'',location:'',A:''};
  const saved={...defaults,A:'real answer',extraRequired:'demo',extraOptional:'demo',obsolete:'old'};
  const result=restoreInquiryDraftValues(defaults,saved);
  assert.deepEqual(Object.keys(result).sort(),Object.keys(defaults).sort());
  assert.equal(result.A,'real answer');
  assert.deepEqual(restoreInquiryDraftValues(defaults,null),defaults);
  assert.equal(saved.extraRequired,'demo');
});
test('FAKE-ROOM-FIELDS-06 no production fake label, ID or supporting constant remains', async () => {
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const matches=[];
  async function walk(directory) {
    for(const entry of await readdir(directory,{withFileTypes:true})) {
      if(['__tests__','node_modules'].includes(entry.name)) continue;
      const file=path.join(directory,entry.name);
      if(entry.isDirectory()) await walk(file);
      else if(/\.(?:jsx?|css|json)$/.test(file)) {
        const source=await readFile(file,'utf8');
        for(const token of [...fakeIds,...fakeLabels,'LABEL_EXTRA_REQUIRED','LABEL_EXTRA_OPTIONAL']) if(source.includes(token)) matches.push({file,token});
      }
    }
  }
  await walk(root);
  await walk(path.resolve(root,'../../tamar-server/src'));
  assert.deepEqual(matches,[]);
});

test('QA3 administrator-configured location renders once with its original definition', () => {
  const html = render([{ id: 'location', name: 'מיקום', type: 'text', required: true }]);
  assert.equal((html.match(/aria-label="מיקום"/g) || []).length, 1);
  assert.equal((html.match(/data-field-id="location"/g) || []).length, 1);
  assert.match(html, />\*<\/span>/);
});
