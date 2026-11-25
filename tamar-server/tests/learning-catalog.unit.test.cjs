const test = require('node:test');
const assert = require('node:assert/strict');
const {tourSteps,version} = require('../src/modules/learning/catalog.js');
const {courseCatalog,courseSteps,validCourse} = require('../src/modules/learning/courses.js');
const context = (capabilities,fields=[],hasTemplates=false) => ({scope:{roomId:'room'},names:{room:'תמיכה'},capabilities,
    roomSettings:{fields,hasTemplates,description:{label:'פרטי התקלה',required:false}}});
test('new inquiry uses the operational route; each system field, validation and publication have distinct targets',()=>{
    const steps=tourSteps(context({view:true,create:true}));assert(version>=2);
    const form=steps.filter(s=>s.view==='new_complaint');
    assert.deepEqual(form.map(s=>s.id),['new','fields','name','phone','priority','description','room','validation','publish','publish-close','send-new']);
    assert.match(form.find(s=>s.id==='description').title,/פרטי התקלה/);
    assert(!steps.some(s=>s.view==='tour_form'));assert.equal(new Set(steps.map(s=>s.id)).size,steps.length);
});
test('room templates, dependencies, internal tabs and management are conditional on actual configuration and access',()=>{
    const fields=[{id:'kind',name:'סוג'},{id:'subkind',name:'תחום',parentId:'kind'}];
    const steps=tourSteps(context({view:true,create:true,assign:true,settings:true,createRoom:true,intake:true},fields,true));
    assert.equal(steps.find(s=>s.id==='template').panel,'templates');
    assert.equal(steps.find(s=>s.id==='dependent').anchor,'room-field-subkind');
    assert.equal(steps.find(s=>s.id==='live-focus').tab,'live');
    assert.equal(steps.find(s=>s.id==='assign').panel,'assignment');
    assert.deepEqual(steps.filter(s=>s.view==='settings').map(s=>s.tab),['fields','fields','display','general','general','general']);
    assert(!tourSteps(context({view:true})).some(s=>['new_complaint','settings','intake_requests','user_management','super_admin'].includes(s.view)));
});
test('no-room guidance remains in the real room directory',()=>{
    const steps=tourSteps({scope:{},capabilities:{},names:{}});
    assert.deepEqual(steps.map(s=>s.id),['directory','directory-path','finish']);assert(steps.every(s=>s.view==='hierarchy'));
});

test('the welcome tour is short, and topic courses contain only the authorized steps', () => {
    const all = tourSteps(context({ view: true, create: true, edit: true, transfer: true }));
    assert.deepEqual(courseSteps(all, 'intro').map(step => step.id), ['welcome','navigation','directory','finish']);
    assert.deepEqual(courseSteps(all, 'treatment').map(step => step.id), ['edit','tasks','finish']);
    assert.deepEqual(courseSteps(all, 'sla'), []);
    assert.equal(validCourse(['full']), false);
    const entries = courseCatalog(all);
    assert(!entries.some(course => ['sla','settings','intake','control'].includes(course.id)));
    for (const entry of entries) assert.equal(entry.stepCount, courseSteps(all, entry.id).length);
});
