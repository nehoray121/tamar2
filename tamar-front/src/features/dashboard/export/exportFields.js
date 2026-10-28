const scalar = value => value === null || value === undefined ? '' : typeof value === 'boolean' ? (value ? 'כן' : 'לא') : String(value);

export function displayExportValue(value) {
    if (Array.isArray(value)) return value.map(displayExportValue).join('\n');
    if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${displayExportValue(item)}`).join('\n');
    return scalar(value);
}

export function snapshotExportFields(schema, inquiries) {
    if (schema?.version !== 1 || !Array.isArray(schema.rooms)) throw new Error('פרטי הייצוא המורחבים אינם זמינים. יש לרענן ולוודא שגרסת השרת מעודכנת.');
    const rooms = new Map(schema.rooms.map(room => [String(room.id), room]));
    if (rooms.size !== schema.rooms.length) throw new Error('הגדרות חדר כפולות בייצוא.');
    const fields = [];
    for (const room of rooms.values()) {
        const byId = new Map(room.fields.map(field => [field.id, field]));
        if (byId.size !== room.fields.length) throw new Error('מזהי שדות כפולים בהגדרות החדר. הייצוא הופסק כדי למנוע מיזוג נתונים.');
        const path = (field, seen = new Set()) => {
            if (seen.has(field.id)) throw new Error('היררכיית שדות מעגלית אינה ניתנת לייצוא.');
            const parent = byId.get(field.parentId);
            return parent ? [...path(parent, new Set([...seen, field.id])), field.name] : [field.name];
        };
        for (const field of room.fields) fields.push({
            key: `${room.id}|${field.id}`, roomId: String(room.id), id: String(field.id), name: String(field.name), type: String(field.type),
            header: `${path(field).join(' › ')}${rooms.size > 1 ? ` — ${room.environment} / ${room.subEnvironment} / ${room.room}` : ''}`,
            parentKey: byId.has(field.parentId) ? `${room.id}|${field.parentId}` : null,
            options: [...(field.options || [])].map(String),
            dependencyMap: structuredClone(field.dependencyMap || {})
        });
    }
    const detailById = new Map(inquiries.map(item => {
        const room = rooms.get(String(item.currentRoomId));
        if (!room) throw new Error('חסרות הגדרות מורשות לחדר של פנייה. הייצוא הופסק.');
        const values = Object.fromEntries(fields.filter(field => field.roomId === String(item.currentRoomId)).map(field => [field.key,
            field.id === 'priority' ? (item.priorityLabel || item.priority) : field.id === 'description' ? item.description : structuredClone(item.exportValues?.[field.id] ?? '')]));
        return [String(item.ticketId || item.id), { environment: String(room.environment), subEnvironment: String(room.subEnvironment), room: String(room.room), values }];
    }));
    return { fields, detailById };
}

export function categoryBreakdowns(fields, rows, selectedField) {
    const result = [];
    const byKey = new Map(fields.map(field => [field.key, field]));
    const selectedValues = value => Array.isArray(value) ? value.map(displayExportValue) : [displayExportValue(value)];
    const categoryPaths = (field, value, row) => {
        const parent = byKey.get(field.parentKey);
        if (!parent) return [value];
        const actualParents = row ? selectedValues(row.values[parent.key]).filter(Boolean) : [];
        const parents = actualParents.length ? actualParents : Object.keys(field.dependencyMap).filter(key => field.dependencyMap[key].includes(value));
        const matched = parents.filter(key => {
            const options = Object.hasOwn(field.dependencyMap, key) ? field.dependencyMap[key] : [];
            return !options.length || options.includes(value);
        });
        return (matched.length ? matched : parents.length ? parents : ['ללא ערך'])
            .flatMap(parentValue => categoryPaths(parent, parentValue, row).map(path => `${path} › ${value}`));
    };
    for (const field of fields.filter(field => ['select', 'multiselect', 'checkboxes'].includes(field.type) || field.parentKey || field.id === selectedField)) {
        const groups = new Map();
        // Zero-valued configured options remain visible, including children
        // with the same name under distinct parent categories.
        const labels = (value, row) => categoryPaths(field, value, row);
        field.options.forEach(value => labels(value).forEach(label => groups.set(label, new Set())));
        rows.forEach((row, index) => {
            if (!Object.hasOwn(row.values, field.key)) return;
            const values = selectedValues(row.values[field.key]).filter(Boolean);
            (values.length ? values : ['ללא ערך']).forEach(value => labels(value, row).forEach(label => {
                if (!groups.has(label)) groups.set(label, new Set());
                groups.get(label).add(index);
            }));
        });
        for (const [label, members] of groups) result.push({ field: field.header, fieldKey: field.key, label, members: [...members] });
    }
    return result;
}

// Excel limits row height and cell text length. Continuation columns retain
// every character while keeping one inquiry per row and readable wrapped text.
export function splitReadableText(value, width = 70) {
    const text = displayExportValue(value);
    const chunks = []; let remaining = text;
    while (remaining.length) {
        const lines = remaining.split('\n'); let end = 0, usedLines = 0;
        for (const line of lines) {
            const needed = Math.max(1, Math.ceil(line.length / (width - 3)));
            if (usedLines + needed > 18) { end += Math.min(line.length, Math.max(1, 18 - usedLines) * (width - 3)); break; }
            end += line.length + (end + line.length < remaining.length ? 1 : 0); usedLines += needed;
            if (usedLines >= 18) break;
        }
        end = Math.min(remaining.length, Math.max(1, end));
        chunks.push(remaining.slice(0, end)); remaining = remaining.slice(end);
    }
    return chunks.length ? chunks : [''];
}
