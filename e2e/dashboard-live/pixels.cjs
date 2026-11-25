const fs = require('node:fs'), path = require('node:path');
const { PNG } = require('../../node_modules/playwright-core/lib/utilsBundle');
const pixelmatch = require('../../node_modules/playwright-core/lib/third_party/pixelmatch');
const root = process.env.TAMAR_LIVE_OUTPUT;
if (!root) throw Error('TAMAR_LIVE_OUTPUT required');
const results = [];
for (const size of ['1200x675', '1920x1042', '1366x730', 'alert-1200x675', 'alert-1920x1042', 'alert-1366x730']) {
    const a = PNG.sync.read(fs.readFileSync(path.join(root, 'source-' + size + '.png')));
    const b = PNG.sync.read(fs.readFileSync(path.join(root, 'embedded-' + size + '.png')));
    const diff = new PNG({ width: a.width, height: a.height });
    const pixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
    fs.writeFileSync(path.join(root, 'diff-' + size + '.png'), PNG.sync.write(diff));
    results.push({ size, pixels, ratio: pixels / (a.width * a.height), threshold: 0.1, maskedRegions: [] });
}
fs.writeFileSync(path.join(root, 'pixel-comparison.json'), JSON.stringify(results, null, 2));
console.log(results);
