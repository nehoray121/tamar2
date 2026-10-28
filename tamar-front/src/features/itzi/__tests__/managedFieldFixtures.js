export const managedFieldFixture = (room = 'room-A') => [
    ['itzi.device.hostname', 'מחשב התקלה — IT‑Zi', 'text'],
    ['itzi.device.os', 'מערכת הפעלה — IT‑Zi', 'text'],
    ['itzi.device.appVersion', 'גרסת IT‑Zi', 'text'],
    ['itzi.diagnostics.summary', 'סיכום אבחון — IT‑Zi', 'longtext']
].map(([protectedSourceKey, name, type], index) => ({
    id: `${room}-existing-${index + 1}`, name, type, group: 'room', required: false,
    active: true, visible: true, showInNewInquiry: true, showInDetails: true, showInRow: false,
    locked: true, ownerIntegration: 'ITZI', protectedSourceKey, cannotDelete: true,
    templateVersion: 1, width: type === 'longtext' ? 'רוחב מלא' : 'חצי רוחב'
}));
