// Shared verification harnesses resolve the same dependency versions as the app.
module.exports = require('node:module').createRequire(require('node:path').join(__dirname, '../tamar-front/package.json'));
