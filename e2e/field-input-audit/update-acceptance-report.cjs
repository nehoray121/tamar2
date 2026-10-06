const fs = require('node:fs');
const file = 'docs/field-input-audit.md';
let report = fs.readFileSync('artifacts/field-input-audit/acceptance/previous-report.md', 'utf8');
const acceptance = `
## סגירת פערי קבלה — המשך באותו checkout

שלושה פגמים אומתו ותוקנו: אובדן טיוטת Settings בניווט לאחר autosave ממתין/כושל, חסר בוולידציה המוקדמת של סיכום סגירה, ואובדן טיוטת יצירת חדר ברענון רקע של ההיררכיה. לא שונו חוזי שרת, זהות, הרשאות, CSS או העיצוב של העורך המרכזי. שינוי הייצור בסבב הקבלה מוגבל ל־**9 קבצים: 7 קיימים ו־2 חדשים**. הבנייה עברה; אין בכך טענה לכיסוי מלא של כל מסך ותפקיד.

### פגמים, מקור ותיקון ממוקד

| פגם מאומת | מקור והתנהגות לפני | תיקון וראיה אחרי |
|---|---|---|
| יציאה מהגדרות עם autosave ממתין/כושל | הטיוטה נשמרה בזיכרון בלבד; guard הניווט בדק רק את טיוטת העורך המרכזי. מעבר מסך/חדר פירק את ההגדרות וביטל debounce; reload לא הציג אזהרה. החלפת לשונית כשלעצמה שמרה את הטיוטה | אותו guard ודיאלוג קיימים עוטפים גם טיוטת autosave. retry ממתין לתור ושומר את אותו precondition; בכישלון נשארים במסך. discard מפורש מבטל snapshot שטרם נשלח, ממתין לבקשה שכבר נשלחה וטוען את תוצאת השרת. beforeunload מזהיר ב־reload. [לפני](../artifacts/field-input-audit/acceptance/before-navigation.json), [אחרי מול DB](../artifacts/field-input-audit/acceptance/autosave-real.json) |
| סיכום סגירה קצר/לא תקין | הלקוח בדק ריק בלבד. המקור המחייב הוא tamar-server/src/modules/tickets/validation/ticketValidation.js:93 ו־validation/strictValidation.js:14: NFKC ואז trim, אורך 3–5000 ביחידות UTF-16, ללא תווי בקרה פנימיים U+0000–001F/U+007F | helper בלקוח בודק עותק לפי אותו חוזה. הטקסט המקורי נשאר בטיוטה אחרי ולידציה וכשל בקשה. השוואה ישירה ל־parseCloseTicket, גבולות 2/3/4 ו־4999/5000/5001, ריק אחרי trim, תאימות Unicode ותווי בקרה. השרת לא השתנה |
| טופס יצירת חדר מתאפס ברענון | HierarchyPage החזיר מסך טעינה ב־hierarchyStatus=loading גם כשמודאל היצירה פתוח. CreateItemFormPanel ו־RoomFieldCopyPicker פורקו ונוצרו מחדש; השם והבחירות אבדו. שוחזר גם ברענון מאולץ דרך מנגנון האפליקציה המורשה | מסך הטעינה לא מחליף טופס פתוח בזמן רענון. שינוי משתמש/תחום עדיין סוגר אותו דרך אפקטי ההקשר הקיימים. נשמרים שם החדר, בחירת מקור ושם יעד. [לפני](../artifacts/field-input-audit/acceptance/before-room-copy-refresh.json), [אחרי](../artifacts/field-input-audit/acceptance/after-room-copy-refresh.json) |

Save מפורש של העורך המרכזי נשמר; יתר Settings ממשיכים בשמירה אוטומטית. ניסיון יציאה נוסף אינו מחליף את היעד הראשון בזמן דיאלוג פתוח. נבדקו המתנה, ביטול מפורש, Escape, retry, conflict ו־reload שבוטל. אישור יציאה באזהרת הדפדפן עדיין רשאי לאבד טיוטה: לא נוסף אחסון טיוטות בדיסק או מיזוג אוטומטי. אי אפשר לבטל כתיבה שכבר הגיעה לשרת; discard ממתין וקורא את התוצאה בפועל.

| קובץ בסבב הקבלה | שינוי |
|---|---|
| src/features/settings/hooks/useRoomSettings.js | ניהול debounce, retry/discard וחשיפת dirty ל־guard |
| src/features/settings/services/settingsSaveQueue.js | ביטול snapshot שטרם נשלח, תוך שמירת ההמתנה לכתיבה פעילה |
| src/features/settings/hooks/useSettingsAutosaveGuard.js — חדש | פרוטוקול המעבר, שגיאות ו־beforeunload |
| src/features/settings/hooks/useFieldEditorDraft.js | beforeRequest שמחבר את ה־guard הקיים להגדרות |
| src/features/settings/components/FieldEditorDialog.jsx | הודעה מותאמת באותו דיאלוג משותף |
| src/pages/SettingsPage/SettingsPage.jsx | חיבור guard/dialog של autosave |
| src/features/tickets/domain/closureSummary.js — חדש | validator מוקדם תואם שרת |
| src/features/tickets/components/CloseInquiryDialog.jsx | הפעלת validator ושגיאה נגישה, ללא החלפת הטיוטה |
| src/pages/HierarchyPage/HierarchyPage.jsx | שימור טופס פתוח ברענון רקע |

[הפרש הייצור בסבב הקבלה](../artifacts/field-input-audit/acceptance/production.patch) משווה לצילום המקור בתחילת הבקשה הנוכחית, ולא ל־HEAD. [קבצים ו־hashes](../artifacts/field-input-audit/acceptance/changed-files.json) מאמתים שקובצי השרת והסגנונות לא השתנו. ההפרש מהביקורת הראשונית נשמר בנפרד ב־artifacts/field-input-audit/production.patch; אין לערבב שינויים קודמים ב־checkout עם סבב זה.

### מספר אישי וקלט הלקוח: תוצאת אינטגרציה מדויקת

מפעיל מספרי סינתטי עם הרשאת SUPER_ADMIN נכנס דרך מנגנון ההתחברות הרגיל. יצירת משתמש מספרי דרך POST /api/users הצליחה. באותו מסלול, יצירת s001234 נדחתה ב־**401 / IDENTITY_CLAIMS_INVALID**. createServiceContainer.js:120–122 מזריק ל־PersonalNumberService את config.auth.personalNumberPattern; UserManagementService.js:370 קורא protect גם ביצירת משתמש, ושורה 292 בחיפוש מספר מלא. בסביבת הבדיקה התבנית הקיימת היא שבע או תשע ספרות. לכן אין דרך יצירה נתמכת באותו חוזה שמספקת את הרשומה האלפאנומרית המבוקשת בלי שינוי אסור או עקיפת שירות הזהות. לא נעשה אף אחד מהם.

**התאמה חיובית אלפאנומרית מול DB נשארת לא מאומתת.** זהו חסם קונקרטי בחוזה יצירת המשתמש/חיפוש, לא דרישה להבטחה מספק SSO. בדיקות שלוש השאילתות השקולות, התאמה חיובית מדומה, חיפוש מספרי אמיתי ובחירה לפי ID מוחזר נשמרו. [ראיית חוזה](../artifacts/field-input-audit/acceptance/alphanumeric-contract.json). נתוני זהות ו־hash אינם מנורמלים מחדש.

קלט מספר הלקוח בפנייה חדשה הוא **דו־תכליתי: חיפוש וגם נתוני יצירה**. בבדיקה דרך הטופס האמיתי ד001234 הוצג כ־s001234; גוף ה־POST וקריאת GET חוזרת הכילו בדיוק את אותה מחרוזת, כולל האפסים. לאחר קביעת מזהה היסטורי S001234, שינוי תיאור בלבד וגם עריכת שדה טקסט במודאל השאירו אותו ללא שינוי. [ראיית הקלט והבקשה](../artifacts/field-input-audit/acceptance/dual-customer.json). זה אינו מתואר כנרמול query בלבד.

### SLA ושיוך ידני: מגבלות עם ראיות

SlaSettingsCard.jsx מכיל את כפתורי התצוגה המקדימה, ההפעלה והטעינה בתוך הערת JSX. הקובץ untracked, אין לו היסטוריית git זמינה גם ב־--all, ולא נמצא עותק מימוש בגיבויים המקומיים. אין הוראה זמינה שמסבירה את ההשבתה. בדיקת SLA הקיימת טוענת שימוש ב־preview/confirm, אבל בודקת תתי־מחרוזות במקור, כולל טקסט בהערות; היא אינה מוכיחה נגישות של הפעולות. גם בדיקת החוזה בגיבוי הישן מוגבלת כך.

הסיווג: **מסלול הפעלה בלתי נגיש בוודאות; השבתה מקומית ללא תיעוד כוונה**. אין די ראיות לקבוע שזו השבתה מכוונת או לזהות שינוי שהכניס רגרסיה. באפליקציה כמנהל נבדקו בחירת שדה, משך ריק/0/1 והיעדר בקשות כתיבה; כפתורי הפעולה אכן אינם קיימים ב־DOM. נדרשת החלטה נפרדת אם לשמר מצב מושבת/קריאה בלבד בצורה מפורשת או להחזיר את זרימת preview/activation המאושרת. הכפתורים לא הוצאו מההערה. [סיווג וראיות](../artifacts/field-input-audit/acceptance/sla-classification.json).

שיוך ידני: פתיחת המגירה לפני ואחרי פרסום פנייה מציגה שאין ticketId. useInquiryForm מספק createdTicket ואז מאפס אותו בסיום הפרסום; NewInquiryPage הוא הצרכן של המגירה. לכן לא ניתן להשלים שם בחירת מטפלים ושמירה. PUT assignees עם ID מורשה וקריאה חוזרת עברו, ומטפל לא תקף נדחה, אך **אימות API אינו אימות הזרימה הידנית בממשק**. המגבלה תועדה; לא שונתה זרימת הפרסום. [ראיות שיוך](../artifacts/field-input-audit/acceptance/sla-assignment-closure.json).

### הרחבת הכיסוי ביחס לסבב הקודם

המצאי הקיים נשאר 220 בקרים ב־51 קבצים; לא התחילה סריקה עסקית חדשה. המטריצה עודכנה לפי מסלול, בלי להסיק מבקר משותף שכל צרכניו מאומתים.

| פרופיל | התוספת בפועל | מה נשאר חלקי |
|---|---|---|
| C2/C3 | כשל/pending, לשונית, מעבר חדר/מסך, beforeunload, retry/discard/conflict; retry ו־fresh read מול DB | כל צירופי הבקרים והרשאות, סגירת תהליך בכוח ומיזוג אוטומטי |
| A2 | מבקש ללא גישה: תפקיד וסיבה עד 1000, כשל משאיר טקסט, POST וביטול אמיתיים; גישה לפניות נדחית 403 | אישור/דחייה כמנהל וכל שילובי תחומי הארגון |
| I1/I3/T5 | payload זהה לקלט מנורמל; עריכת text במודאל אמיתי, Cancel, כשל/retry ו־fresh read, מזהה היסטורי נשמר; ולידציה והעברת פנייה אמיתית עם כשל/retry | עריכת כל סוגי השדות וכל ההרשאות/יעדי ההעברה |
| T4 | TicketChatDrawer דרך פנייה מלוח: שליחה, כשל/retry, עריכת הודעה וביטול | InternalChatDrawer, מחיקה, קבצים ותפקידי צ׳אט נוספים |
| H1/H2 | יצירת חדר והעתקת שדה, ביטול, שם יעד ריק לפי fallback שרת קיים, כשל/retry, מזהה שדה חדש, שימור ברענון | ניתוק תלות וכל צירופי שדות/הרשאות; blank destination נשאר חוזה חזרה לשם המקור |
| D1/T6 | לוח פתוחות: חיפוש מספר, עברית, ניקוי ועדיפות; דשבורד אמיתי: תאריכים/ניקוי, קיבוץ שבועי ו־SLA query | יתר לוחות, pins, בחירה מרובה, כל מיון/קטגוריה |
| D2 | חלון עומס: נציגים מורשים, חיפוש/ניקוי, חיפוש משימות וחזרה, Escape ואיפוס בפתיחה | התאמה חיובית למשימה, חלונות KPI/Inquiry ועריכת KPI |
| L1/T3 | בדיקת UI ממשית וזיהוי החסמים שתוארו לעיל | הפעלת SLA ושמירת שיוך ידני ב־UI אינן מאומתות |

### פקודות ותוצאות בסבב הקבלה

| פקודה | תוצאה | ראיה |
|---|---|---|
| npm run build | עבר; 249 מודולים, אזהרת chunk קיימת מעל 500KB | [build.log](../artifacts/field-input-audit/acceptance/build.log) |
| npm test | 112 עברו | [existing-unit.log](../artifacts/field-input-audit/acceptance/existing-unit.log) |
| node --test src/features/settings/__tests__/autosaveAcceptance.test.js src/features/tickets/__tests__/closureSummary.test.js src/features/inquiries/__tests__/personalNumberInput.test.js src/features/inquiries/__tests__/fieldInputAudit.test.js | 53 עברו: 17 חדשות ו־36 מהסבב הקודם | [focused-unit.log](../artifacts/field-input-audit/acceptance/focused-unit.log) |
| npx playwright test --config=playwright.field-input-audit.config.cjs | 20 עברו; 4 בדיקות לפני התיקון דולגו בכוונה | [browser.log](../artifacts/field-input-audit/acceptance/browser.log) |
| npx playwright test --config=playwright.field-input-audit.config.cjs acceptance.spec.cjs | 4 עברו, before אחת דולגה; כולל צילום צר לאחר פקיעת toast רגילה | [guard-closure.log](../artifacts/field-input-audit/acceptance/guard-closure.log); נכללות ב־20, לא תוספת |
| npx playwright test --config=playwright.field-editor.config.cjs | 24 עברו לאחר חיבור guard ההגדרות | [central-regression.log](../artifacts/field-input-audit/acceptance/central-regression.log) |
| npx playwright test --config=playwright.field-input-audit-live.config.cjs | 15 עברו, מתוכן 6 בדיקות האינטגרציה הקודמות; בדיקת alpha מאשרת מגבלת חוזה, לא התאמה חיובית | [live-final.log](../artifacts/field-input-audit/acceptance/live-final.log) |
| npx playwright test --config=playwright.field-input-audit-live.config.cjs live-acceptance.spec.cjs -g 'actual dashboard workload' | בדיקה חדשה נוספת אחת עברה, אחרי ריצת ה־15 | [live-workload.log](../artifacts/field-input-audit/acceptance/live-workload.log) |

אין לחבר ריצות חוזרות או את הסוויטות הקודמות לסכום ייחודי. לאחר הוספת workload התצורה מכילה 16 בדיקות live; הראיות הן ריצת 15 וריצה נפרדת של החדשה. בסבב האבחון היו כשלים בלוקייטורים/שמות payload ובתזמון fixture; הם תוקנו לפי החוזה הקיים. כשל רענון החדר שוחזר כפגם ייצור ותוקן. בבדיקת retry בוצעה טעינה מחדש אחרי כתיבות הכנת fixture חיצוניות כדי להתחיל בגרסה הידועה; בדיקות conflict נפרדות ממשיכות לוודא שאין אימוץ גרסה לשם כפיית שמירה. לא שונו כללים כדי לקבל תוצאה ירוקה.

שחזור לפני השינויים: acceptance.spec.cjs עם TAMAR_ACCEPTANCE_BEFORE=1, ובדיקת 'draft survives an authorized' בגרסתה המקורית עם TAMAR_COPY_BEFORE=1. הרצות אלו הצליחו לאשר את אובדן הטיוטות לפני התיקון. אין להריץ ציפיות before על המימוש המתוקן.

### צילומים, ניקוי וחבילת מסירה

PNG ישירים מדפדפן, ללא resize/zoom/transform: [guard כהה](../artifacts/field-input-audit/acceptance/autosave-failure-guard.png), [guard בהיר 420×740](../artifacts/field-input-audit/acceptance/autosave-guard-420-light.png), [שמירה מול DB](../artifacts/field-input-audit/acceptance/autosave-real-persisted.png), [יצירת חדר אחרי רענון](../artifacts/field-input-audit/acceptance/after-room-copy-refresh.png), [SLA](../artifacts/field-input-audit/acceptance/sla-controls-no-activation.png), [דשבורד](../artifacts/field-input-audit/acceptance/dashboard-filter-integration.png), [עומס נציגים](../artifacts/field-input-audit/acceptance/dashboard-workload-integration.png), [ולידציית סגירה ברכיב מבודד](../artifacts/field-input-audit/acceptance/closure-minimum-validation.png). רוב צילומי האפליקציה ב־1600×900. בדיאלוג הצר נבדקו אפס גלישה אופקית וכפתורים בתוך viewport. toast הכשל הזמני הסתיר אותם בתחילה; הצילום הסופי ממתין לפקיעתו הרגילה, בלי הסתרה ב־CSS. לא שונה גודל גופן, גובה או ריווח.

סביבת ה־live הייתה Mongo חדש בבעלות runId 78eaa4af-14ed-412e-a37f-ba41c195c685, עם auth מספרי רגיל ונתונים סינתטיים. תהליכיה נעצרו דרך מנגנון stop בבעלות הריצה. תיקיית המסד הזמנית נשארה מחוץ לראיות. **לא בוצע ניסיון חוזר למחיקת התיקייה הישנה שנחסמה במדיניות**, בשום כלי. [מצב ניקוי קודם](../artifacts/field-input-audit/runtime-cleanup.json), [מצב סבב הקבלה](../artifacts/field-input-audit/acceptance/runtime-cleanup.json).

[field-input-audit-acceptance.zip](../artifacts/field-input-audit/field-input-audit-acceptance.zip) מכיל דוח, מטריצה, מצאי קיים, ראיות נבחרות, שני הפרשי ייצור מסומנים לפי baseline, קובצי מקור ובדיקות רלוונטיים ומניפסט SHA256. אין בו סשנים, מפתחות, מסד זמני, dependencies או קובצי פרויקט לא קשורים. פירוט הבחירה נשמר ב־acceptance/package-manifest.json.

---

## פרטי הביקורת הראשונית ותיקוניה שנשמרו
`;
report = report.replace(/^(# .*\r?\n)/, `$1${acceptance}\n`);
report = report.replace('לא שונו קוד שרת, הרשאות, hash, מפתחות, סכמות, CSS גלובלי או רכיבי העורך המרכזי.', 'לא שונו קוד שרת, הרשאות, hash, מפתחות, סכמות או CSS גלובלי. חיבור guard ההגדרות בסבב הקבלה מפורט לעיל; מבנה העורך המרכזי נשמר.');
report = report.replace('### קובצי הייצור שהשתנו במשימה זו', '### קובצי הייצור שהשתנו בביקורת הראשונית');
report = report.replace('## בדיקות שבוצעו', '## בדיקות הביקורת הראשונית — תוצאות היסטוריות');
report = report.replace('## גבולות האימות וההתנהגויות שנותרו', '## גבולות האימות שנותרו אחרי סבב הקבלה');
const start = report.indexOf('1. המצאי רחב;', report.indexOf('## גבולות האימות שנותרו'));
report = report.slice(0, start) + `1. המטריצה מבחינה בין מסלול שנבדק לבין כל צרכניו. אין כיסוי מלא של תפקידים, של כל שילובי הרשאות ושל כל הלוחות. D3, חלונות KPI וחלק מהמסננים נשארו בסקירת מקור/יחידות בלבד.
2. לא נבדקו Windows IME פיזי, autofill אמיתי, קורא מסך, Firefox/Safari או מכשיר נייד. בדיקות הסמן/composition/clipboard מהסבב הקודם נשמרו.
3. התאמה חיובית אלפאנומרית מול DB חסומה בחוזה היצירה המספרי הקיים; המגבלה המדויקת וראיית POST מופיעות לעיל. לא שונו זהויות כדי לעקוף אותה.
4. guard Settings אינו גיבוי דיסק. אישור יציאה בדפדפן, סגירת תהליך בכוח או קריסה עדיין עשויים לאבד טיוטה. retry בכשל אינו משנה precondition; אין מיזוג אוטומטי.
5. הפעלת SLA ושיוך ידני בפנייה חדשה אינם נגישים בממשק הקיים; ההחלטות והראיות מפורטות לעיל. סיכום סגירה כבר מקבל ולידציה מוקדמת תואמת שרת.
6. לא שונו שרת, זהות, הרשאות, backend contracts או רשומות אמיתיות; לא בוצעו push, deployment או migrations.
`;
const profiles = {
 A2: 'מאומת כמבקש ללא גישה: גבול סיבה, כשל/שימור, שליחה וביטול, tickets=403; אישור מנהל לא אומת',
 I1: 'מאומת בטופס/API/DB: קלט דו־תכליתי, visible=POST=fresh read ואפסים מובילים; לא כל תבניות הטופס',
 I3: 'מאומת גם בעריכת text במודאל האמיתי: ביטול, כשל/retry; multiselect וכל הסוגים לא אומתו בעריכה',
 C2: 'מאומת שמות, כשל ו־reload; guard משותף להגדרות; לא כל פריסת תצוגה',
 C3: 'מאומת כשל/pending ומעברי לשונית/חדר/מסך/reload, retry/discard/גרסה; כל בקרה נוספת אינה כיסוי מלא',
 H1: 'מאומת ריק/כשל/retry וביטול בממשק; API לשלושת הסוגים; טופס חדר נשמר ברענון רקע',
 H2: 'מאומת UI/API/DB: מקור, שם יעד ריק לפי fallback, כשל/retry וזהות חדשה; ניתוק תלות והרשאות מלאות לא אומתו ב־UI',
 L1: 'בחירת שדה ומשך ריק/0/1 אומתו בממשק; הפעלה בלתי נגישה עקב הערת JSX, כוונת ההשבתה אינה מתועדת',
 D1: 'מאומת באפליקציה: תאריכים/ניקוי, שבועי, SLA query; מיון/קטגוריות אינם כיסוי מלא',
 D2: 'חלון עומס אומת לחיפוש/ניקוי/מעבר וחזרה/ביטול; חלונות Inquiry/KPI ועריכת KPI לא אומתו',
 T1: 'מאומת client/server: NFKC+trim, גבולות 3–5000 ותווי בקרה; כשל משמר טקסט, סגירה אמיתית',
 T3: 'PUT assignees חיובי/שלילי אומת; UI חסום ללא ticketId לפני ואחרי פרסום, ולכן בחירה ושמירה ידנית לא אומתו',
 T4: 'TicketChatDrawer אומת ליצירה/כשל/retry/עריכה וביטול; InternalChatDrawer, מחיקה וקבצים לא אומתו',
 T5: 'UI/API: עריכת text/ביטול/כשל/retry ומזהה היסטורי; העברה מוקדמת/כשל/retry והעברה אמיתית; לא כל סוג והרשאה',
 T6: 'לוח פתוחות אומת לחיפוש/ניקוי/עדיפות ופתיחת פנייה; יתר לוחות, pins ובחירה מרובה לא אומתו'
};
report = report.split('\n').map(line => {
    const match = line.match(/^\| ([A-Z]\d) —/); if (!match || !profiles[match[1]]) return line;
    const columns = line.split('|'); columns[columns.length - 2] = ` ${profiles[match[1]]} `; return columns.join('|');
}).join('\n');
report = report.replace('העורך המרכזי נשמר ללא שינוי בייצור בריצה זו.', 'מבנה העורך המרכזי וסגנונותיו נשמרו; בסבב הקבלה נוסף חיבור guard משותף כמפורט לעיל.');
fs.writeFileSync(file, report);
console.log('Updated Hebrew acceptance report with preserved initial audit details.');
