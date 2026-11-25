// Column presentation is independent of field definitions and requiredness.
// Unknown room column IDs are retained for compatibility with managed fields.
function ensureInquiryTableLayout(value) {
    const result = { ...value };
    if (Array.isArray(value.tableFields)) {
        result.tableFields = [...new Set(value.tableFields.filter(id => typeof id === 'string' && id !== 'ticketNumber'))];
    }
    if (value.tableColumnSettings !== undefined) {
        result.tableLayoutVersion = 1;
        const source = value.tableColumnSettings;
        result.tableColumnSettings = source && typeof source === 'object' && !Array.isArray(source)
            ? Object.fromEntries(Object.entries(source).filter(([id, config]) => id !== 'ticketNumber' && !['__proto__', 'constructor', 'prototype'].includes(id) && config && typeof config === 'object' && !Array.isArray(config)).map(([id, config]) => [id, {
                ...(typeof config.title === 'string' ? { title: config.title.slice(0, 120) } : {}),
                width: ['auto', 'compact', 'medium', 'wide'].includes(config.width) ? config.width : 'auto',
                visible: config.visible !== false,
                wrap: config.wrap === true
            }])) : {};
    }
    return result;
}
module.exports = { ensureInquiryTableLayout };
