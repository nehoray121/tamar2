// tamar-remove-default-handler:v1
// "handler" was the reserved system field ID. The field editor creates
// field-<type>-<UUID> IDs for custom fields, independently of their labels.
// Never identify retired fields by a display name, scope, type or value.
const isRetiredSystemFieldId = (id) => typeof id === 'string' && ['handler', 'customerEmail'].includes(id.trim());

const isRetiredSystemField = (field) => isRetiredSystemFieldId(field?.id);

// This is a settings projection, not a ticket-data migration. Do not call it
// recursively on arbitrary objects: historical ticket values must stay intact.
const removeRetiredSystemFields = (settings) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
    const next = { ...settings };

    if (Array.isArray(settings.fields)) {
        next.fields = settings.fields
            .filter((field) => !isRetiredSystemField(field))
            .map((field) => {
                if (!isRetiredSystemFieldId(field?.parentId)) return field;
                const independentField = { ...field, dependencyMap: {} };
                delete independentField.parentId;
                return independentField;
            });
    }
    if (Array.isArray(settings.tableFields)) {
        next.tableFields = settings.tableFields.filter((id) => !isRetiredSystemFieldId(id));
    }
    if (Array.isArray(settings.sections)) {
        next.sections = settings.sections.map((section) => {
            if (!section || !Array.isArray(section.fields)) return section;
            return {
                ...section,
                fields: section.fields.filter((reference) => (
                    !isRetiredSystemFieldId(typeof reference === 'string' ? reference : reference?.id)
                ))
            };
        });
    }
    return next;
};

module.exports = { isRetiredSystemFieldId, isRetiredSystemField, removeRetiredSystemFields };
