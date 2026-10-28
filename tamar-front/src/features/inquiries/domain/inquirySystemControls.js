// Metadata for the five controls rendered by SystemFieldsCard. This describes
// the existing inquiry form; it does not register or create room fields.
export const inquirySystemControls = {
    priority: { id: 'priority', name: 'רמת דחיפות', type: 'select', required: true, options: ['נמוכה-3', 'בינונית-2', 'גבוהה-1'] },
    customerId: { id: 'customerId', name: 'מספר אישי של הלקוח', type: 'text', required: true, placeholder: 'הכנס/י מספר אישי' },
    customerName: { id: 'customerName', name: 'שם הלקוח', type: 'text', required: true, placeholder: 'הכנס/י שם' },
    phone: { id: 'phone', name: 'טלפון ליצירת קשר', type: 'phone', required: true, placeholder: 'הכנס/י טלפון' },
    description: { id: 'description', name: 'תיאור תקלה', type: 'longtext', role: 'incident-description', key: 'incidentDescription', required: true, width: 'רוחב מלא', placeholder: 'לדוגמה: תיאור הפנייה, דרך פתרון...' }
};
