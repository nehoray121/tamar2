import { availableFieldOptions, prunePreviewValues } from './fieldDependencies.js';

// The approved empty mapping means this child is currently inapplicable.
// Keep the existing array-to-string parent key lookup; do not invent options.
export const isDependencyUnavailable = (field, values) => Boolean(field.parentId
    && (!values[field.parentId] || availableFieldOptions(field, values).length === 0));

export const requiredInquiryFieldIds = (fields, values) => fields
    .filter((field) => field.required && !isDependencyUnavailable(field, values))
    .map((field) => field.id);

export const reconcileDependentDraft = (fields, values) => prunePreviewValues(
    fields.filter((field) => field.parentId), values
);
