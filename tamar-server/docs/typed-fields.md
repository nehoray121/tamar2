# Time and checkbox group contracts

Only time and checkboxes are new types. Time uses HH:mm (00:00–23:59), optional empty string, no date/timezone/seconds. Checkboxes use an actual array of the existing string option identities, deduplicated in definition order; optional empty is [], required means at least one.

Settings and ticket writes validate these types on the server. Both render as accessible native controls and preserve draft values. Unchanged historical answers survive renamed/removed options; previously selected retired labels may be retained or explicitly removed, but cannot be introduced to other tickets. No answer migration occurs. Checkboxes and time cannot be dependency parents/children or SLA sources. Existing select dependencies and date-based SLA are unchanged.

Room copying preserves type/options/requiredness, generates destination field IDs and excludes answers. The fixed-column dashboard CSV does not export custom fields of any type; no dynamic-field export is introduced. Read-only detail, list, and live preview display meaningful labels and literal time.
