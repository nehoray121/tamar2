const clone = (value) => JSON.parse(JSON.stringify(value));

const defaultIncidentDescriptionTemplates = [
    {
        id: 'incident-template-repeat-failure',
        title: 'תקלה חוזרת',
        enabled: true,
        content: 'הלקוח מדווח על תקלה חוזרת. נדרש לבדוק זמינות שירותים, לבצע אימות פרטים ולתעד פעולות שבוצעו.'
    },
    {
        id: 'incident-template-assistance-request',
        title: 'בקשת סיוע',
        enabled: true,
        content: 'נפתחה פנייה בעקבות בקשת סיוע. יש לשייך נציג מטפל ולעדכן סטטוס לאחר יצירת קשר.'
    },
    {
        id: 'incident-template-infrastructure-followup',
        title: 'המשך טיפול תשתיות',
        enabled: true,
        content: 'נדרש טיפול המשך מול צוות תשתיות. יש לציין מיקום ולצרף פירוט מלא של התקלה.'
    }
];

// Configurable fields are opt-in. Fixed inquiry controls live outside this list.
const defaultInquiryFields = [];

const createDefaultSections = (fields) => {
    const activeFields = fields.filter((field) => field.visible !== false);
    const criticalIds = new Set([
        'priority',
        'customerId',
        'phone'
    ]);
    const descriptionIds = new Set(
        activeFields
            .filter((field) => field.role === 'incident-description')
            .map((field) => field.id)
    );
    const toSectionField = (field) => ({
        id: field.id,
        visible: field.showInDetails !== false,
        width: field.role === 'incident-description'
            ? 'רוחב מלא'
            : field.width || 'חצי רוחב'
    });

    const critical = activeFields.filter((field) => criticalIds.has(field.id));
    const description = activeFields.filter(
        (field) => descriptionIds.has(field.id)
    );
    const details = activeFields.filter((field) => (
        !criticalIds.has(field.id)
        && !descriptionIds.has(field.id)
        && field.group === 'system'
    ));
    const room = activeFields.filter((field) => (
        !criticalIds.has(field.id)
        && !descriptionIds.has(field.id)
        && field.group !== 'system'
    ));

    return [
        {
            id: 'critical',
            title: 'מידע קריטי',
            fields: critical.map(toSectionField)
        },
        {
            id: 'details',
            title: 'מידע מערכת',
            fields: details.map(toSectionField)
        },
        {
            id: 'description',
            title: 'תיאור הפנייה',
            fields: description.map(toSectionField)
        },
        {
            id: 'room',
            title: 'שדות חדר',
            fields: room.map(toSectionField)
        }
    ].filter((section) => section.fields.length);
};

const createDefaultRoomSettings = (roomId = null) => {
    // Fixed inquiry controls are implemented by the inquiry UI. A new room
    // has no configurable definitions until an administrator selects/adds them.
    const fields = [];
    return {
        schemaVersion: 4,
        roomId: roomId ? String(roomId) : null,
        scope: {
            level: 'room',
            inheritedFrom: 'subEnvironment',
            mode: 'local'
        },
        fields,
        tableFields: fields
            .filter((field) => field.showInRow !== false)
            .slice(0, 6)
            .map((field) => field.id),
        sections: createDefaultSections(fields),
        general: {
            defaultPriority: 'נמוכה-3',
            duplicateWarning: 'פעילה',
            automaticAssignmentEnabled: false,
            closeSound: 'off',
            inquiriesPerPage: 7,
            userAssignmentEnabled: true,
            numberFormat: 'M-YY-מספר',
            scopeMode: 'local',
            incidentDescription: {
                label: 'תיאור תקלה',
                placeholder: 'לדוגמה: תיאור הפנייה, דרך פתרון...',
                helpText: '',
                required: true
            },
            incidentDescriptionTemplates: clone(
                defaultIncidentDescriptionTemplates
            )
        },
        updatedAt: 0
    };
};

module.exports = {
    createDefaultRoomSettings,
    createDefaultSections,
    defaultInquiryFields,
    defaultIncidentDescriptionTemplates
};
