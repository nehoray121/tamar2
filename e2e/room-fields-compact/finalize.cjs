const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const run = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const files = ['tamar-front/src/styles.css', 'tamar-front/src/features/inquiries/components/roomFieldsCard.css', 'tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx', 'tamar-front/src/features/inquiries/components/CheckboxGroup.jsx'];
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
let diff = '';
const result = files.map(file => {
  const baseline = path.join(run.output, 'baseline', path.basename(file));
  const before = fs.readFileSync(baseline), after = fs.readFileSync(file);
  diff += spawnSync('git', ['diff', '--no-index', '--', baseline, file], { encoding: 'utf8', windowsHide: true }).stdout;
  return { file, before: hash(before), after: hash(after), unchanged: before.equals(after) };
});
fs.writeFileSync(path.join(run.output, 'THIS-TASK.diff'), diff);
fs.writeFileSync(path.join(run.output, 'source-preservation.json'), JSON.stringify(result, null, 2));
const postcss = require('../../scripts/frontend-dependencies.cjs')('postcss');
function rules(file) {
  const entries = new Map();
  postcss.parse(fs.readFileSync(file, 'utf8')).walkRules(rule => {
    const scope = []; let parent = rule.parent;
    while (parent && parent.type !== 'root') { scope.unshift(`@${parent.name} ${parent.params}`); parent = parent.parent; }
    const key = `${scope.join(' / ')} | ${rule.selector}`;
    entries.set(key, { scope, selectors:rule.selectors, declarations:rule.nodes.filter(n=>n.type==='decl').map(n=>`${n.prop}: ${n.value}${n.important?' !important':''}`) });
  });
  return entries;
}
const oldRules = rules(path.join(run.output, 'baseline/roomFieldsCard.css'));
const newRules = rules('tamar-front/src/features/inquiries/components/roomFieldsCard.css');
const changedRules = [...new Set([...oldRules.keys(), ...newRules.keys()])].filter(key=>JSON.stringify(oldRules.get(key))!==JSON.stringify(newRules.get(key)))
  .map(key=>({before:oldRules.get(key)||null,after:newRules.get(key)||null}));
fs.writeFileSync(path.join(run.output,'css-selectors.json'),JSON.stringify(changedRules,null,2));
const before = JSON.parse(fs.readFileSync(path.join(run.output, 'assertions/before-geometry.json'))).measurements;
const after = JSON.parse(fs.readFileSync(path.join(run.output, 'assertions/after-geometry.json'))).measurements;
const summary = after.map((measurement, i) => ({ viewport: measurement.viewport, columns: measurement.columns,
  fields: measurement.fields.map(field => {
    const previous = before[i].fields.find(f => f.id === field.id);
    return { id:field.id, block:[previous.block.height,field.block.height], label:[previous.label.height,field.label.height],
      control:[previous.control.height,field.control.height], gap:[previous.gap,field.gap] };
  }) }));
fs.writeFileSync(path.join(run.output, 'geometry-comparison.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ sources:result, desktop:summary[0], viewports:summary.map(s=>({viewport:s.viewport,columns:s.columns})) },null,2));
