import { selectInquiryCreationFields } from '../domain/inquiryFormFields.js';
import { INQUIRY_WIDTH_GRID_SPANS } from './inquiryLayout.js';

export const systemCreationIds = ['customerId', 'customerName', 'phone', 'priority', 'description'];
export const treatmentCreationWidth = 'חצי רוחב';

export function arrangeCreationFields(fields, placement) {
    const byId = new Map(fields.map(field => [field.id, field]));
    const ordered = [];
    for (const item of Array.isArray(placement) ? placement : []) {
        const field = byId.get(item?.id);
        if (!field || !Object.hasOwn(INQUIRY_WIDTH_GRID_SPANS, item.width)) continue;
        ordered.push({ ...field, width: item.id === 'treatment' ? treatmentCreationWidth : item.width });
        byId.delete(item.id);
    }
    return [...ordered, ...byId.values()];
}

export function resolveCreationRoomFields(fields, placement, options) {
    const roomFields = selectInquiryCreationFields(fields, options).map(field => ({
        ...field,
        width: Object.hasOwn(INQUIRY_WIDTH_GRID_SPANS, field.width) ? field.width : 'חצי רוחב'
    }));
    return arrangeCreationFields([{ id: 'treatment', type: 'longtext', width: treatmentCreationWidth }, ...roomFields], placement);
}
