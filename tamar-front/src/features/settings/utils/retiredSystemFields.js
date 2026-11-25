// tamar-remove-default-handler:v1
// "handler" was the reserved system field ID. The field editor creates
// field-<type>-<UUID> IDs for custom fields, independently of their labels.
// Never identify retired fields by a display name, scope, type or value.
export const isRetiredSystemFieldId = (id) => typeof id === 'string' && ['handler', 'customerEmail'].includes(id.trim());

export const isRetiredSystemField = (field) => isRetiredSystemFieldId(field?.id);

// This is a settings projection, not a ticket-data migration. Do not call it
// recursively on arbitrary objects: historical ticket values must stay intact.
export const removeRetiredSystemFields = (settings) => {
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

// Apply only when restoring an unsent inquiry draft, never to stored tickets.
export const removeRetiredInquiryDraftValues = (values) => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
    return Object.fromEntries(
        Object.entries(values).filter(([id]) => !isRetiredSystemFieldId(id))
    );
};
