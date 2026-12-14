const keyFor = (personalNumber) => `tamar:last-room:v1:${personalNumber}`;
const isId = (value) => typeof value === 'string' && Boolean(value.trim());

export function clearLastRoom(personalNumber, browser = globalThis.window) {
    if (!isId(personalNumber)) return;
    try {
        browser?.localStorage.removeItem(keyFor(personalNumber));
    } catch {
        // Entry also works in browsers with restricted storage.
    }
}

export function readLastRoom(personalNumber, browser = globalThis.window) {
    if (!isId(personalNumber)) return null;
    try {
        const raw = browser?.localStorage.getItem(keyFor(personalNumber));
        if (raw == null) return null;
        const value = JSON.parse(raw);
        if (value?.personalNumber === personalNumber && isId(value.environmentId)
            && isId(value.subEnvironmentId) && isId(value.roomId)) return value;
    } catch {
        // An unreadable preference can be discarded.
    }
    clearLastRoom(personalNumber, browser);
    return null;
}

export function saveLastRoom(personalNumber, room, browser = globalThis.window) {
    if (!isId(personalNumber) || !room) return;
    const value = { personalNumber, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
    try {
        const storage = browser?.localStorage;
        const key = keyFor(personalNumber);
        const serialized = JSON.stringify(value);
        if (storage && storage.getItem(key) !== serialized) storage.setItem(key, serialized);
    } catch {
        // The room has been approved independently of browser storage.
    }
}
