// Synthetic canonical identifiers for domain fixtures that do not exercise auth.
let counter = 0;
module.exports = () => `009${String(++counter).padStart(6, '0')}`;
