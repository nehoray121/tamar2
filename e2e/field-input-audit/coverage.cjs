const fs = require('node:fs');
const rows = JSON.parse(fs.readFileSync('artifacts/field-input-audit/input-inventory.json', 'utf8'));
// Profiles refer to the matching rows in docs/field-input-audit.md. A verified
// scenario does not imply that every optional action in its component was tested.
const rules = [
    [/PersonalNumberSearchInput/, 'S1', 'מאומת: המרה, קלט, בחירה והיסטוריה מקומית', 'inputs.spec; search.spec; personalNumberInput.test'],
    [/auth\/local/, 'A1', 'מאומת: חוזה התחברות מספרי ללא המרה', 'inputs.spec; live.spec; local-auth.unit'],
    [/SystemFieldsCard/, 'I1', 'מאומת: קלט לקוח, חיפוש, יצירה וטעינה; יתר אפשרויות התבניות לא אומתו במלואן', 'inputs.spec; live.spec'],
    [/RoomFieldsCard|CheckboxGroup/, 'I2', 'מאומת: סוגי קלט ותלויות מייצגים; בוררי יעד לא אומתו בכל צירוף הרשאות', 'surfaces.spec; fieldInputAudit.test; live.spec'],
    [/InquiryFormField/, 'I3', 'מאומת: איפוס מבוקר, קריאה בלבד ועריכת text במודאל האמיתי עם ביטול וכשל/retry; multiselect לא אומת בעריכה', 'inputs.spec; surfaces.spec; live.spec; live-acceptance.spec'],
    [/InquiryFormCanvas|LiveDisplayPreview/, 'I4', 'מאומת: רינדור ותצוגה מקדימה; אינו שומר נתונים בעצמו', 'field-editor.spec; inquiryLayoutBuilder.test'],
    [/CentralFieldEditor|FieldOptionTiles/, 'C1', 'מאומת: עריכה, מחיקה, גרירה, זהויות, תלויות ושמירה מפורשת', 'names.spec; field-editor.spec; fieldEditorDraft.test'],
    [/InquiryLayoutBuilder/, 'C2', 'מאומת: שמות קבוצות, כשל שמירה ורינדור; guard משותף להגדרות; לא כל צירופי הפריסה', 'names.spec; inquiryLayoutBuilder.test; live.spec; acceptance.spec'],
    [/pages\/SettingsPage/, 'C3', 'מאומת: תוכן תבנית ריק/רווחים, מחיקת אחרונה, זהות ורשימה ב-payload/API/DB; debounce, כשל/retry/reload; guard בזמן toast פעיל ב-420; יתר בקרים אינם כיסוי מלא', 'review-live.spec; review.spec; templateContentReview.test; names.spec; acceptance.spec; live-acceptance.spec'],
    [/UsersPermissionsTab/, 'U2', 'מאומת: חיפוש מספר אישי ובחירת רשומה; מטריצת הרשאות מלאה לא אומתה בדפדפן', 'search.spec; live.spec; backend permissions tests'],
    [/UserManagementPage/, 'U1', 'מאומת: חיפוש, יצירה ללא המרת זהות, שם והחלפת רשומה; שיוכים לא נבדקו מחדש בדפדפן', 'search.spec; surfaces.spec; live.spec; user-search-regression'],
    [/CreateItemModal/, 'H1', 'מאומת: שם, תיאור, ביטול, כשל/retry ויצירת חדר ב-UI; טיוטה נשמרת ברענון רקע; API לשלושת סוגי הישות', 'surfaces.spec; live.spec; live-acceptance.spec'],
    [/RoomFieldCopyPicker/, 'H2', 'מאומת ב-UI/API/DB: בחירת מקור, שם יעד ריק לפי fallback הקיים, כשל/retry וזהות חדשה; ניתוק תלות וכל צירופי הרשאות לא אומתו ב-UI', 'live-acceptance.spec; room-field-copy.unit'],
    [/HierarchyPage|EnvironmentSelectionModal/, 'H3', 'מאומת סטטית; חיפוש וכל צירופי ניווט לא אומתו מחדש בדפדפן', 'organizationHierarchy.test; live login auto-entry'],
    [/AccessRequestsPage/, 'A2', 'מאומת כמבקש ללא גישה: סיבה עד 1000, כשל ושימור, שליחה וביטול אמיתיים, tickets נדחה 403; אישור/דחייה כמנהל לא אומתו', 'live-acceptance.spec; accessRequestsRealtimeArchitecture.test'],
    [/SlaSettingsCard/, 'L1', 'ב-UI מנהל נבדקו שדה ומשך ריק/0/1; הפעלה חסומה בהערת JSX. השבתה מקומית ללא תיעוד כוונה; נדרשת החלטת מוצר', 'live-acceptance.spec; sla-classification.json; sla-contracts.v1; sla-core.v1'],
    [/features\/sla/, 'L2', 'מאומת חלקית: מסנן משותף וחוזה; כל חלונות drilldown לא אומתו', 'surfaces.spec; sla-contracts.v1; sla-core.v1'],
    [/DashboardFilterToolbar|DashboardPrimitives/, 'D1', 'מאומת ב-UI אמיתי: תאריכים/ניקוי, שבועי ו-SLA; תגובה סופית ועמודה/ספירה תואמות לפני צילום; יתר מיון/קטגוריות ברכיב בלבד', 'live-acceptance.spec; dashboard-live.log; surfaces.spec; board-query tests'],
    [/DashboardWorkloadModal/, 'D2', 'מאומת ב-UI: רשימת נציגים מורשית, חיפוש עברי/ניקוי, מעבר לחיפוש משימות/חזרה ו-Escape/פתיחה מחדש; התאמה חיובית למשימה לא אומתה', 'live-acceptance.spec'],
    [/features\/dashboard/, 'D2', 'לא אומת בדפדפן בריצה זו; זוהו טקסטי חיפוש כלליים ובחירות מקומיות במקור', 'source audit'],
    [/features\/superAdmin/, 'D3', 'לא אומת בדפדפן בריצה זו; נבדקו קלטי טקסט כלליים, תאריכים וסינון במקור', 'source audit; metric/role architecture'],
    [/CloseInquiryDialog/, 'T1', 'מאומת: ולידציה מוקדמת תואמת שרת אחרי NFKC/trim, גבולות 3–5000 ותווי בקרה, שימור טיוטה בכשל, סגירה אמיתית', 'closureSummary.test; acceptance.spec; live-acceptance.spec; live.spec'],
    [/InquiryCategoryDialog|CategoryColorPicker/, 'T2', 'מאומת חלקית: שם, גבול 100, תיאור, כישלון וביטול; צבע/ארכוב לא אומתו מחדש', 'surfaces.spec; existing board tests'],
    [/PersonalAssignmentDrawer/, 'T3', 'UI נפתח אך חסום לפני ואחרי פרסום: createdTicket מתאפס, אין ticketId. PUT assignees חיובי/שלילי אומת ב-API; זרימת checkbox ושמירה ב-UI לא אומתה', 'live-acceptance.spec; useInquiryForm source'],
    [/TicketChatDrawer/, 'T4', 'מאומת ב-UI/API: הודעה, כשל/retry, עריכת הודעה וביטול; מחיקה וקבצים וכל תפקידי הצ׳אט לא אומתו', 'live-acceptance.spec; npm test chat suites'],
    [/InternalChatDrawer/, 'T4', 'לא אומת מחדש ב-UI; אין להסיק מאימות TicketChatDrawer אימות למעטפת זו', 'source audit; npm test chat suites'],
    [/TicketModal/, 'T5', 'מאומת ב-UI/API: פתיחה מלוח, עריכת text/ביטול/כשל/retry, מזהה היסטורי נשמר; סיבת העברה קצרה וכשל/retry והעברה אמיתית; לא כל סוג/הרשאה', 'live-acceptance.spec; inputs.spec; surfaces.spec; live.spec'],
    [/TicketListPage|features\/tickets\/components/, 'T6', 'מאומת לוח פתוחות: חיפוש מספר/עברית/ניקוי, priority query ופתיחת פנייה; לוחות אחרים, pins ובחירה מרובה לא אומתו ב-UI', 'live-acceptance.spec; npm test board suites'],
    [/PublishActions/, 'I5', 'מאומת חלקית: פרסום אמיתי; יתר פעולות טיוטה נסקרו ובדיקות autosaver עברו', 'live.spec; draftAutosaver.test'],
    [/components\/ui|components\/common|features\/theme/, 'P1', 'לא רלוונטי לשמירת שדה: בקרי מעטפת יורשים חוזה מהקורא; ערכת צבע נבדקה בצילומים', 'source audit; browser layout checks']
];
const covered = rows.map(row => {
    const rule = rules.find(([pattern]) => pattern.test(row.file));
    if (!rule) throw Error(`Unclassified surface: ${row.file}`);
    const a = row.attributes;
    return { ...row, semanticIdentity: a['aria-label'] || a.label || a.name || a.field || a.value || a.checked || row.owner,
        inputType: a.type || row.tag, draftValue: a.value || a.checked || a.defaultValue || 'inherited/caller-owned',
        required: a.required || a['aria-required'] || 'see profile/schema', readOnly: a.readOnly || a.disabled || 'see profile/permissions',
        profile: rule[1], verification: rule[2], tests: rule[3] };
});
fs.writeFileSync('artifacts/field-input-audit/field-coverage.json', JSON.stringify(covered, null, 2));
let md = '# מטריצת כיסוי לפי כל קובץ קלט\n\nכל 220 הצהרות הבקרים מפורטות ב־field-coverage.json וב־input-inventory.md, עם זהות/ערך/סוג/required/readonly/אירועים ופרופיל חוזה מהדוח הראשי. בדיקות חלקיות אינן אישור לכל התנהגות בקובץ.\n\n| קובץ | בקרים | פרופיל | סטטוס מדויק | בדיקות |\n|---|---:|---|---|---|\n';
for (const file of [...new Set(covered.map(row => row.file))]) {
    const entries = covered.filter(row => row.file === file); const first = entries[0];
    md += `| ${file} | ${entries.length} | ${first.profile} | ${first.verification} | ${first.tests} |\n`;
}
fs.writeFileSync('artifacts/field-input-audit/field-coverage.md', md);
console.log(JSON.stringify({ classifiedDeclarations: covered.length, classifiedFiles: new Set(covered.map(row => row.file)).size }));
