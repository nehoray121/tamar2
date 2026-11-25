'use strict';
// Preserve the established command/import entry point for the current SP flow.
// Token-only proof/expiry/revocation cases remain in the explicit legacy backend
// suites; they are not claims made by the personal-number browser transport.
module.exports = { startAuthBackLab: require('./auth-personal-number-runtime.cjs').startPersonalNumberLab };
