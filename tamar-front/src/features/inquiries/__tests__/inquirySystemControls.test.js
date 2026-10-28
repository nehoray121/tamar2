import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, stop } from 'esbuild';
import { inquiryDetailLayout } from '../layout/inquiryDetailLayout.js';
const require=createRequire(import.meta.url);

test('empty-room default detail fields exactly match actual SystemFieldsCard controls',async()=>{
    const compiled=await build({entryPoints:[fileURLToPath(new URL('../components/SystemFieldsCard.jsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',loader:{'.css':'empty'}});
    const module={exports:{}};
    Function('require','module','exports',compiled.outputFiles[0].text)(require,module,module.exports);
    const html=renderToStaticMarkup(React.createElement(module.exports.default,{fields:{personalId:'',customerName:'',phone:'',priority:'נמוכה-3',description:''},setField(){},templates:[]}));
    const rendered=[...html.matchAll(/data-inquiry-system-field="([^"]+)"/g)].map(match=>match[1]);
    assert.deepEqual(rendered.sort(),inquiryDetailLayout({fields:[],sections:[]}).fields.map(f=>f.id).sort());
    assert.deepEqual(rendered.sort(),['customerId','customerName','description','phone','priority']);
    assert.doesNotMatch(html,/דוא״ל הלקוח|מיקום|אופן טיפול בפנייה/);
});
test.after(()=>stop());
