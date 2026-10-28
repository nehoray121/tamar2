# ביקורת קלטי Tamar — עדכון 26.09.2026

## תיקון ממוקד בעקבות הבדיקה העצמאית — 24–26.09.2026

תוקן אובדן תוכן התבניות הריק, הוחלף צילום הדשבורד בזמן טעינה ונבדקו פעולות דיאלוג השינויים בזמן שהודעת הכשל עדיין גלויה. זהו המשך ממוקד באותו checkout, לא פתיחה מחדש של ביקורת האתר. **שני קובצי ייצור בלבד השתנו בסבב זה**; תשעת קובצי הקבלה הקודמת ו־166 קובצי השרת נותרו זהים לצילום תחילת הסבב. [הפרש ממוקד](../artifacts/field-input-audit/review-followup/production.patch), [קבצים וגיבובים](../artifacts/field-input-audit/review-followup/changed-files.json).

### שחזור לפני שינוי וחוזה השמירה

הפגם שוחזר בממשק **הגדרות כלליות** המקורי מול API ו־MongoDB סינתטיים אמיתיים, לא רק בתחליף תעבורה. נלכד גוף PUT, ואחריו בוצעו GET חדש וקריאה ישירה למסד. [תוצאות לפני](../artifacts/field-input-audit/review-followup/before-templates.json), [לוג שחזור](../artifacts/field-input-audit/review-followup/before-templates.log).

| פעולת עריכה לפני התיקון | מטען יוצא ותוצאה שנקראה מחדש |
|---|---|
| ריקון תוכן הראשונה מתוך שתיים | נשארה רק התבנית השנייה |
| ריקון תוכן התבנית היחידה | הוחלפה בשלוש תבניות ברירת המחדל |
| מחיקה מפורשת של התבנית האחרונה | `[]` הוחלף בשלוש ברירות מחדל |
| ריקון שם אופציונלי עם תוכן תקין | שתי התבניות נשמרו והשם נשאר ריק — ביקורת חיובית |

הגורם: `settingsRepository.js` ערבב אתחול עם עריכה. `normalizeTemplateContent` חתך רווחים והחזיר ריק; `normalizeIncidentDescriptionTemplates` התעלם ממערך ריק, סינן תוכן ריק/זהה וחזר לברירות מחדל אם האוסף התרוקן. `save` מפעיל `normalizeSettings` **לפני** `settingsApi.saveRoomSettings` וגם על התשובה. לכן המטען כבר היה שונה מהטיוטה לפני ההגעה לשרת. זה פגם קיים שנותר בכיסוי; הגיבוב של הקובץ לפני התיקון תואם לחבילה שנסקרה ולתחילת סבב תשעת הקבצים. [שיוך לגרסה שנבדקה](../artifacts/field-input-audit/review-followup/review-provenance.json); SHA256 של ה־ZIP הקודם: `9a8f01102dd594c6e99b3e074ff74cbdcddbee0072ed18c21a44082e64d3138d`.

החוזה המחייב נמצא ב־`tamar-server/src/services/settings/SettingsService.js` (`validateSafeValue` ו־`save`), ב־`settings.routes.js` וב־`OrganizationSetting.js`. זהו ערך JSON בטוח עם הרשאות ו־If-Match; **אין דרישת תוכן מינימלי לתבניות**, ומותר מערך ריק. מחרוזת `''`, רווחים עם שורה חדשה ו־`[]` נשלחו לשרת הקיים ונקראו בחזרה ללא שינוי גם ישירות מהמסד. [אימות חוזה אמיתי](../artifacts/field-input-audit/review-followup/template-server-contract.json). לא נוספה ולידציה או חסימה שאינן בחוזה, ולא שונה השרת.

### המימוש והבדיקות הממוקדות

| קובץ ייצור | השינוי המדויק |
|---|---|
| `tamar-front/src/features/settings/services/settingsRepository.js:72` | תוכן מחרוזת נשמר במלואו, לרבות ריק ורווחים. מערך מפורש, גם `[]`, גובר על מקורות legacy; ברירות מחדל נוצרות רק אם אין מערך שמור באף מקור מוכר. אין מחיקה לפי תוכן או איחוד תבניות שונות בעלות תוכן זהה. מזהים תקינים, סדר, שם אופציונלי ו־enabled נשמרים |
| `tamar-front/src/features/settings/styles/centralFieldEditor.css:99` | רק עד רוחב 640px, כשדיאלוג העורך עם פעולות פתוח, אזור ההתראות עובר ל־top:20px במקום bottom:20px. גובהו מוגבל ל־35dvh עם גלילה לפי צורך. לא השתנו גופנים, גובה כפתורים, עמודות או פריסת העורך |

קובצי הבדיקות: `templateContentReview.test.js` חדש (11 מקרים), `review-live.spec.cjs` חדש, `review.spec.cjs` חדש; `live-acceptance.spec.cjs` עודכן להמתנה לתוצאת הדשבורד, ו־`acceptance.spec.cjs` בודק הודעה פעילה ומקפיא את שעון הבדיקה רק בענף ביטול שמירה שטרם נשלחה. תצורת הדפדפן כוללת את הבדיקה החדשה. עודכנו מטריצת הכיסוי, הדוח וסקריפטי האריזה/הבדלי המקור; אלה אינם קובצי ייצור.

בדיקות הממשק עם שרת ומסד אמיתיים מכסות תבנית אחת ושתיים, ריקון, blur, רינדור בעקבות שינוי הגדרה אחרת, debounce, רווחים בלבד, החלפה בטקסט תקין, שם אופציונלי ריק ומחיקת האחרונה. הן משוות את כל האוסף היוצא, ה־ID והסדר, קריאת API חדשה, MongoDB וטעינה מחדש. כשל 503 מוזרק לתעבורה בלבד: הטיוטה נשמרת והמסד נשאר מקורי; retry מוצלח נשלח לשרת האמיתי עם אותו If-Match. שמירה מעוכבת נשלחת באמת לאחר שחרור השער, והתגובה הישנה אינה מוחקת החלפה שהוקלדה בינתיים.

ראיות: [תבנית אחת](../artifacts/field-input-audit/review-followup/templates-1-roundtrip.json), [שתי תבניות](../artifacts/field-input-audit/review-followup/templates-2-roundtrip.json), [מחיקת האחרונה](../artifacts/field-input-audit/review-followup/final-template-deleted.json), [כשל וניסיון חוזר](../artifacts/field-input-audit/review-followup/template-failure-retry.json), [החלפה בזמן שמירה](../artifacts/field-input-audit/review-followup/template-pending-replacement.json). היחידות משתמשות במודול repository המקורי עם תחליף תעבורה בלבד; הן אינן אימות DB. הן מכסות בנוסף אתחול נתונים חסרים, מקורות legacy, קדימות `[]` ושתי תבניות ריקות/זהות בעלות מזהים נפרדים.

### דיאלוג עם הודעה פעילה ודשבורד מרונדר

הגורם לחפיפה: `GlobalToastViewport.jsx:93` מגדיר fixed/bottom:20px ו־z-index:10000; `.tamar-ui-modal-layer` ב־`tamar-front/src/styles.css:6936` הוא z-index:100 ובמדיה הצרה (`:7321`) נצמד לתחתית. ב־420×740 ההודעה הייתה ב־y=640–720, והפעולות ב־y≈639–719. היא **כיסתה אותן חזותית**. לחיצה רגילה כן עברה אליהן דרך root שהדיאלוג מסמן inert; לא אומתה חסימת pointer ואין כאן טענה כזו. [מדידות לפני](../artifacts/field-input-audit/review-followup/before-toast-overlap.json), [צילום לפני](../artifacts/field-input-audit/review-followup/before-toast-overlap.png).

אחרי התיקון ההודעה ב־y=20–100, הפעולות נשארות ב־y≈639–719 ובגופן 16px. בכל אחד מ־6 תרחישים — שמירה, ביטול והמשך עריכה, בבהיר ובכהה — נבדקו היעדר חפיפה, נקודת לחיצה פנויה, היעדר גלישה אופקית ופעולות ב־viewport. הלחיצה רגילה עם timeout של 800ms, ללא force; **ההודעה חייבת להישאר גלויה גם אחרי הפעולה**. אין הסתרה או המתנה לפקיעה. [מדידות אחרי לדוגמה](../artifacts/field-input-audit/review-followup/active-toast-dark-save.json).

בדיקת הדשבורד ממתינה לתגובת GET הספציפית של הסינון האחרון: שבועי, תאריך סיום ביום הפנייה הסינתטית, ללא תאריך התחלה וללא מסנן SLA. לאחר מכן היא מאמתת את המסננים, היעדר מסך טעינה, את הפנייה בתגובה לפי `ticketId`, את העמודה הנראית ואת הספירה התואמת לתגובה. רק אז מצלמת. אין timeout שרירותי או שינוי בקוד הדשבורד. התאריך נגזר מהפנייה כדי שהבדיקה לא תתיישן. [תגובה ומצב סופי](../artifacts/field-input-audit/acceptance/board-dashboard.json). הצילום הקודם נשמר כ־[ראיית טעינה היסטורית בלבד](../artifacts/field-input-audit/review-followup/previous-dashboard-loading.png).

צילומי דפדפן ישירים, ללא שינוי גודל, zoom או transform: [תוכן ריק מבין שתיים — 1600×900](../artifacts/field-input-audit/review-followup/empty-content-2-templates.png), [תוכן היחידה ריק](../artifacts/field-input-audit/review-followup/empty-content-1-templates.png), [אחרי מחיקת האחרונה](../artifacts/field-input-audit/review-followup/final-template-deleted.png), [דשבורד אחרי הסינון — 1600×900](../artifacts/field-input-audit/acceptance/dashboard-filter-integration.png), [דיאלוג והודעה פעילה בהיר — 420×740](../artifacts/field-input-audit/review-followup/active-toast-light-save.png), [כהה — 420×740](../artifacts/field-input-audit/review-followup/active-toast-dark-save.png). בתמונות התבניות בוצעה גלילה רגילה למרכז שדה התוכן, לא שינוי פריסה. התמונות נפתחו ונבדקו חזותית בנוסף לאסרטים.

### הרצות בסבב הנוכחי בלבד

| פקודה | תוצאה | סוג ראיה ולוג |
|---|---|---|
| `node --test tamar-front/src/features/settings/__tests__/templateContentReview.test.js tamar-front/src/features/settings/__tests__/autosaveAcceptance.test.js tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js` | **19 עברו**, 0 נכשלו/דולגו | יחידות, לא DB; [focused-unit.log](../artifacts/field-input-audit/review-followup/focused-unit.log) |
| `npm test` | **112 עברו**, 0 נכשלו/דולגו | סוויטה קיימת; [existing-unit.log](../artifacts/field-input-audit/review-followup/existing-unit.log) |
| `npx playwright test --config=playwright.field-input-audit.config.cjs` | **26 עברו, 5 before דולגו**, 0 נכשלו | אפליקציה בדפדפן עם API מדומה; ששת מקרי ההודעה נכללים ב־26; [browser-regression.log](../artifacts/field-input-audit/review-followup/browser-regression.log) |
| `npx playwright test --config=playwright.field-editor.config.cjs` | **24 עברו**, 0 נכשלו | רגרסיות עורך, API מדומה; Save מפורש, תלויות, pagination, preview, טיוטות, גובה וערכות צבע; [central-regression.log](../artifacts/field-input-audit/review-followup/central-regression.log) |
| `npx playwright test --config=playwright.field-input-audit-live.config.cjs review-live.spec.cjs` | **6 עברו, 1 before דולגה**, 0 נכשלו | שרת ו־MongoDB אמיתיים ומבודדים; הזרקה רק לכשל/עיכוב; [templates-live.log](../artifacts/field-input-audit/review-followup/templates-live.log) |
| `npx playwright test --config=playwright.field-input-audit-live.config.cjs live-acceptance.spec.cjs -g 'actual board/dashboard'` | **1 עברה**, 0 נכשלו | דשבורד אמיתי מול API; [dashboard-live.log](../artifacts/field-input-audit/review-followup/dashboard-live.log) |
| `npm run build` | **עבר**, 251 מודולים | אזהרת chunk קיימת מעל 500KB; [build.log](../artifacts/field-input-audit/review-followup/build.log) |
| `e2e/field-input-audit/verify-packaged-template-unit.ps1` | **11 עברו** מתוך המקורות שחולצו מה־ZIP | חזרה על בדיקות repository בלבד, עם תחליף תעבורה וללא DB; אינה תוספת ל־19; [packaged-template-unit.log](../artifacts/field-input-audit/review-followup/packaged-template-unit.log) |

אין לחבר את המספרים לסך בדיקות ייחודיות או להציג הרצות קודמות כריצות חדשות. לפני שינוי הייצור הורצו שני שחזורי live בהצלחה (פגם התבניות ובירור החוזה), ובדיקת חפיפת toast אחת עם 6 מקרי אחרי שדולגו. צפיות before מיועדות למקור שלפני התיקון בלבד. הלוגים נשמרו. בריצות אבחון נמצאו race בבדיקת ביטול debounce ו־1px חיתוך בצילום textarea; תוקנו שעון הבדיקה וגלילה רגילה למרכז, ללא שינוי ייצור נוסף או הקלה בדרישות. [אבחון תזמון](../artifacts/field-input-audit/review-followup/diagnostic-browser-race.log), [אבחון צילום](../artifacts/field-input-audit/review-followup/diagnostic-template-capture.log). הריצות הסופיות בטבלה עברו.

### מסירה וגבולות

שחזור לפני התיקון, בדיקות התבניות הראשונות והדשבורד הורצו בסביבה המבודדת `5cc72366-91c5-41a3-a4b1-739e11af33ba` — [עצירה וניקוי](../artifacts/field-input-audit/review-followup/runtime-cleanup.json). בבדיקת התמונות זוהה צילום שהוקדם לטעינת הגופן; נוספה המתנה ל־document.fonts.ready. שש בדיקות התבניות וצילומיהן הסופיים הורצו שוב במסד חדש בבעלות `17f90c62-da70-4d91-badb-e6b54f2f9355` — [עצירה וניקוי הריצה הסופית](../artifacts/field-input-audit/review-followup/capture-runtime-cleanup.json). טבלת התוצאות מפנה ללוג הריצה הסופית, ולא סופרת את החזרה כתוספת. כל הכתיבות בוצעו בנתונים סינתטיים עם התחברות והרשאות רגילות. התהליכים נעצרו; התיקיות הזמניות נשארו מחוץ לארכיון. לא בוצע ניסיון חוזר לפעולת המחיקה שנחסמה, ולא בוצעו push, deployment, migrations, שינוי זהות או שינוי חדר אמיתי.

ה־[ZIP המעודכן](../artifacts/field-input-audit/field-input-audit-acceptance.zip) מכיל שלושה הפרשי ייצור עם baseline נפרד: הביקורת הראשונית, קבלת תשעת הקבצים והתיקון הנוכחי בשניים. המקורות המצורפים הם המצב הסופי; אין להחיל את שלושת ההפרשים כאילו כולם ביחס ל־HEAD. צורפו מקורות החוזה, תלויות בדיקת repository, `package.json`, תצורת Vite ושירות הטיוטות שהיו חסרים לבודק. המניפסט כולל גם את סקריפט האריזה PowerShell; רק המניפסט עצמו אינו מגבב את עצמו. כל גודל ו־SHA256 נבדקים מתוך ה־ZIP. זהו אוסף ראיות ומקורות רלוונטיים, **לא checkout מלא או חבילת הרצה עצמאית של האתר**; E2E/build דורשים את סביבת המקור והתלויות.

לא נבדקו מחדש כל 220 הבקרים, כל ההרשאות או דפדפנים נוספים. שמירת תבניות live נבדקה במצב הבהיר; הודעה פעילה נבדקה בשתי ערכות הצבע. הודעות מרובות ותצוגות קטנות יותר מ־420×740 אינן מאומתות בסבב הזה. guard אינו גיבוי לדיסק: יציאה מאושרת/קריסת תהליך יכולה לאבד טיוטה שלא נשמרה. חסמי SLA, שיוך ידני והתאמה אלפאנומרית מול DB נשארו כפי שתועדו בהמשך, ללא שינוי וללא פתיחת דיון SSO מחדש. קבלת שלושת התיקונים הממוקדים אינה סגירה מלאה של ביקורת האתר.

---

## סבב הקבלה הקודם — תיעוד היסטורי שנשמר

הסעיף הבא מתאר את סבב תשעת הקבצים הקודם. תוצאותיו אינן הרצות חדשות. פערי התבניות, צילום הטעינה וההמתנה לפקיעת toast תוקנו בסעיף העדכני לעיל; קובצי הדשבורד וה־guard הצר באותם נתיבי תמונה הוחלפו בראיות החדשות.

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
| tamar-front/src/features/settings/hooks/useRoomSettings.js | ניהול debounce, retry/discard וחשיפת dirty ל־guard |
| tamar-front/src/features/settings/services/settingsSaveQueue.js | ביטול snapshot שטרם נשלח, תוך שמירת ההמתנה לכתיבה פעילה |
| tamar-front/src/features/settings/hooks/useSettingsAutosaveGuard.js — חדש | פרוטוקול המעבר, שגיאות ו־beforeunload |
| tamar-front/src/features/settings/hooks/useFieldEditorDraft.js | beforeRequest שמחבר את ה־guard הקיים להגדרות |
| tamar-front/src/features/settings/components/FieldEditorDialog.jsx | הודעה מותאמת באותו דיאלוג משותף |
| tamar-front/src/pages/SettingsPage/SettingsPage.jsx | חיבור guard/dialog של autosave |
| tamar-front/src/features/tickets/domain/closureSummary.js — חדש | validator מוקדם תואם שרת |
| tamar-front/src/features/tickets/components/CloseInquiryDialog.jsx | הפעלת validator ושגיאה נגישה, ללא החלפת הטיוטה |
| tamar-front/src/pages/HierarchyPage/HierarchyPage.jsx | שימור טופס פתוח ברענון רקע |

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
| node --test tamar-front/src/features/settings/__tests__/autosaveAcceptance.test.js tamar-front/src/features/tickets/__tests__/closureSummary.test.js tamar-front/src/features/inquiries/__tests__/personalNumberInput.test.js tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js | 53 עברו: 17 חדשות ו־36 מהסבב הקודם | [focused-unit.log](../artifacts/field-input-audit/acceptance/focused-unit.log) |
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


בוצע באותו checkout, בענף `nehoray-dev`, תוך שימור העבודה הקיימת. ההבהרה האחרונה של המשתמש קובעת שהמרת האות הראשונה שייכת **לקלט ולשאילתת חיפוש מספר אישי**. היא אינה שינוי בחוזה SSO, ביצירת זהות או בעריכת מזהה קיים. לא שונו קוד שרת, הרשאות, hash, מפתחות, סכמות או CSS גלובלי. חיבור guard ההגדרות בסבב הקבלה מפורט לעיל; מבנה העורך המרכזי נשמר. לא בוצעו push או deployment.

הבנייה והבדיקות המפורטות להלן עברו. אין בכך אישור לכל התנהגות באתר: המטריצה מבחינה בין בדיקת דפדפן, API/DB אמיתי, בדיקות יחידה וסקירת מקור בלבד.

## הממצאים והתיקונים

| מסלול | שחזור לפני התיקון | הסיבה שאומתה | השינוי |
|---|---|---|---|
| Settings → תצוגה → שם קבוצת שדות | מחיקה החזירה מיד `מקטע 1`, גם לפני blur | `normalizeSections` הפעיל trim וברירת מחדל בכל שינוי; הנרמול הופעל שוב בעדכון המצב | מחרוזת ריקה נשמרת; ברירת מחדל משמשת רק כשלא סופקה מחרוזת |
| Settings → כללי → שם תבנית; טקסט מנחה בשדה | `תקלה חוזרת` או `בחר שכונה` חזרו אחרי שמירה/נרמול | `settingsRepository` ערבב בין מחרוזת ריקה מכוונת לערך חסר | `editableText` משמר מחרוזות ריקות בשדות האופציונליים בלבד |
| שם שדה בעורך המרכזי | **לא שוחזר המילוי מחדש בקוד הנוכחי**: `שכונה` ו־`תיאור תקלה` נשארו ריקים | העורך כבר משתמש בטיוטה מבודדת ובוולידציה מפורשת | לא הוחלף מימוש תקין; נוספה בדיקת רגרסיה: ריק/רווחים נשארים בטיוטה, Save מציג `יש להזין שם לשדה.` ולא כותב לשרת |
| Settings בשמירה אוטומטית שנכשלת | ערך שנערך הוחלף בערך מהשרת | callback של rollback החליף את כל המצב המקומי; תור השמירה גם אימץ גרסת שרת חדשה | הטיוטה והגרסה המקורית נשמרות. שינוי נוסף יכול לנסות שוב; conflict אינו הופך לדריסה שקטה של גרסה חדשה |
| `InquiryFormField` במצב עריכה | הבעלים איפס ל־`''`, אבל הבקר המשיך להציג `initial` | `defaultValue` יצר קלט לא מבוקר | שימוש ב־`value`; איפוס חיצוני משתקף בלי החלפת זהות הרכיב |
| פנייה חדשה: שינוי אב תלוי | בחירת בן `X` ונכד `G` נשארו כשלאב החדש אין מיפוי מתאים | ניקוי התלויות דילג על מיפוי ריק ולא טיפל בצאצאים | ניקוי רק צאצאי השדה שהשתנה לפי החוזה הקיים; אין שינוי במשמעות של מיפוי multi-select |
| חיפוש משתמשים | קלט עברי/אות גדולה נשלחו ללא ההמרה המבוקשת; במרכז השליטה חיפוש מספר מלא סונן מקומית מול מזהה מוסתר | לא היה גבול חיפוש משותף; סינון מקומי אינו יכול למצוא מספר מלא מוסתר | helper ורכיב קלט ייעודיים לחיפוש; מרכז השליטה משתמש ב־API החיפוש המורשה הקיים לשאילתות בצורת מספר אישי |
| תוצאת חיפוש ללא שיוך ראשי | רינדור תוצאה עם `primaryScope: null` קרס | ברירת המחדל `scope = {}` אינה חלה על `null` | optional chaining ב־`scopeLabel`; בדיקת תוצאה ובחירת רשומה ללא שיוך |

לא הוחלפו באופן גורף ביטויי fallback. כותרות תצוגה חלופיות, שדות מוגנים, ברירות מחדל ליצירה ושמות חובה נשארו לפי החוזה שלהם. שמות אפשרויות נבדקו לריק, כפילות, שינוי שם וזהות יציבה. `0` ו־`false` אינם נחשבים לערך חסר בבדיקות השדות הרלוונטיות.

### קובצי הייצור שהשתנו בביקורת הראשונית

ההשוואה היא למצב העבודה בתחילת המשימה, **לא** ל־HEAD: הקובץ המקורי כבר הכיל שינויים רבים. רשימת SHA256 התחלתית, עותקי מקור והפרש ממוקד נמצאים בתיקיית הראיות.

| קובץ | שינוי |
|---|---|
| `tamar-front/src/features/settings/components/InquiryLayoutBuilder.jsx` — `normalizeSections`, סביב שורה 42 | שימור שם קבוצה ריק |
| `tamar-front/src/features/settings/services/settingsRepository.js` — שורות 37, 98, 134, 172, 267 | שימור טקסט אופציונלי ריק בנרמול |
| `tamar-front/src/features/settings/hooks/useRoomSettings.js` — סביב שורה 45 | שימור טיוטה בכישלון autosave |
| `tamar-front/src/features/settings/services/settingsSaveQueue.js` — שורות 5, 39 | אפשרות לשמור precondition מקורי בכישלון; ברירת המחדל לקוראים אחרים אינה משתנה |
| `tamar-front/src/features/inquiries/layout/InquiryFormField.jsx` | ערך מבוקר בשדה העריך |
| `tamar-front/src/features/inquiries/domain/fieldDependencies.js` — שורה 24 | ניקוי צאצאים תלויים |
| `tamar-front/src/features/inquiries/hooks/useInquiryForm.js` — שורות 311, 369, 451 | שימוש בניקוי; נרמול שאילתות היסטוריה וכפילות |
| `tamar-front/src/features/inquiries/components/SystemFieldsCard.jsx` — סביב שורה 85 | קלט מספר הלקוח המשמש לחיפוש; תווית נגישה לבקר |
| `tamar-front/src/features/users/hooks/useUserManagement.js` | נרמול בגבול שאילתת המשתמשים ומעקב אחר השאילתה שתוצאותיה נטענו |
| `tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx` — שורות 65, 1027 | קלט חיפוש משותף; תמיכה בתוצאה ללא שיוך |
| `tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx` | חיפוש אישי דרך API, עם השהיה של 250ms; בחירה לפי המזהה שהוחזר |
| **חדש:** `tamar-front/src/utils/personalNumberSearch.js` | מיפוי ושירות נרמול לחיפוש בלבד |
| **חדש:** `tamar-front/src/components/ui/PersonalNumberSearchInput.jsx` | קלט מבוקר, composition, בחירה וסמן, undo/redo מקומיים |

`LocalDevelopmentAuthUi.jsx` ו־`RoomFieldsCard.jsx` זהים בעותק הסופי לעותקים שנשמרו בתחילת המשימה. השינויים שכבר היו בהם ב־Git אינם שייכים לתיקון זה. [רשימת 11 הקבצים הקיימים שהשתנו](../artifacts/field-input-audit/changed-existing-files.json), [הפרש הייצור](../artifacts/field-input-audit/production.patch).

## מספר אישי: גבולות החיפוש וחוזי הזהות

| משטח | נתיב הנתונים לאחר התיקון | אימות |
|---|---|---|
| ניהול משתמשים — חיפוש שם/מספר | קלט `mixed` → `useUserManagement.search/load` → `GET /api/users?search=...` | דפדפן עם API מדומה וגם API מורשה אמיתי |
| מרכז השליטה → משתמשים והרשאות | שאילתה בצורת מספר אישי → אותו API; תוצאות תואמות לשאילתה שנטענה. חיפוש שם רגיל ממשיך בסינון המקומי הקיים | דפדפן ברכיב האמיתי ובחירה לפי record ID; החוזה המשותף נבדק מול שרת אמיתי |
| פנייה חדשה — מספר לקוח | קלט ייעודי → טיוטת `personalId` → שאילתת היסטוריה/בדיקת כפילות עם `customerId` מנורמל | קלט, בקשה בפועל, יצירה וקריאה חוזרת ב־DB מבודד |
| אותו קלט בפנייה חדשה משמש גם ליצירה | יצירה שולחת את המחרוזת שהמשתמש רואה וערך בטיוטה. אין תהליך המרה של רשומות קיימות | נבדקו יצירה, אפסים מובילים ועריכת רשומה היסטורית בלי שינוי אוטומטי למזהה |
| יצירת משתמש, פרופיל, התחברות מקומית, claims חתומים | **ללא המרה חדשה**; לא משחזרים מזהה מתוך שאילתת חיפוש | בדיקות שליליות בדפדפן, בדיקות חוזה ו־API/DB אמיתי |
| שדות דינמיים ועריכת מספר לקוח קיים | **ללא המרה חדשה**; ערך הרשומה נשאר כפי שהוא עד עריכה מפורשת | בדיקות שליליות ו־round trip היסטורי |
| הקצאת מטפלים | החוזה הוא שם/תפקיד/דואר. השדה המכונה `personalId` במתאם מכיל דואר; אין הצדקה להמרה | סקירת מקור; לא סווג בטעות כחיפוש מספר אישי |
| חיפוש בדשבורד, לוחות, היררכיה ויומנים | טקסט כללי, ללא המרה | סקירת מקור; דוגמאות עבריות נבדקו בבקרים משותפים |

במסלולי החיפוש `ד001234`, `S001234`, `s001234` יוצרים אותה שאילתה `s001234`. `001234` נשאר מחרוזת זהה. בחירת תוצאה וה־PATCH שלאחריה משתמשים ב־`user.id` שהשרת החזיר, ולא ב־hash או בזהות שחושבו מהשאילתה.

המיפוי פיזי לפי [Microsoft Hebrew keyboard, KLID 0000040D](https://learn.microsoft.com/en-us/globalization/keyboards/kbdheb), ולא תעתיק:

```text
א→t  ב→c  ג→d  ד→s  ה→v  ו→u  ז→z  ח→j  ט→y  י→h
ך→l  כ→f  ל→k  ם→o  מ→n  ן→i  נ→b  ס→x  ע→g  פ→p
צ→m  ק→e  ר→r  ש→a
ף / ת / ץ: מקשי פיסוק באנגלית — נשארים ללא המרה מומצאת.
```

ה־helper ממיר רק תו עברי מוביל ומקטין אותיות ASCII גדולות בקלט שמזוהה כמספר אישי. הוא אינו ממיר למספר, מסיר פיסוק, מבצע NFKC או מנחש פורמט תקף. הוא דטרמיניסטי, שומר אורך ו־idempotent. `trim` בגבול הבקשה נשאר ההתנהגות הקיימת של המסלול, בנפרד מה־helper.

בחיפוש מעורב שם/מספר, ההמרה ממתינה לצורה חד־משמעית יחסית: ספרות בלבד, או אות אחת ואחריה ספרה אחת לפחות. לכן `ד` לבדה נשארת `ד` בזמן כתיבת שם, ו־`ד0` הופכת ל־`s0`. זו מדיניות זיהוי לקלט חיפוש מעורב, **לא** whitelist של קידומות ולא הרחבת ולידציה. שמות עבריים, דואר וטקסט חופשי אינם משתנים. רצפים עמומים אחרים נשארים ללא המרה; לא נוסף בורר מצב חדש.

הקלט תומך בהקלדה, הדבקה מהלוח, מחיקה והחלפת התו הראשון או קטע באמצע. שינוי במהלך composition נשמר גולמי עד commit. הסמן/בחירה משוחזרים גם כשההמרה מחזירה בדיוק את הערך הקודם. מכיוון שהחלפת ערך מבוקר פגעה ב־undo הילידי בשחזור, לרכיב יש היסטוריה מקומית של עד 100 עריכות, כולל redo ואירועי `beforeinput`; אין מאזין מקלדת גלובלי. שינוי חיצוני בערך מאפס את ההיסטוריה.

### החוזים שנמצאו ונשמרו

- יצירת משתמש: `personalNumber` עד 128 תווים, שם עד 200, דואר עד 320; החוזה והוולידציה בצד השרת נשארו ללא שינוי. חיפוש משתמשים מוגבל ל־120 תווים ומוגבל להרשאות הקורא.
- שירות הזהות הקיים משתמש ב־NFKC, trim, ביטוי תבנית מוגדר ו־HMACSHA256 רגיש לרישיות. `S001234` ו־`s001234` נותנים hash שונה. לא שונו פונקציות אלו ולא נעשה חיפוש case-insensitive.
- ההתחברות המקומית מקבלת 7 או 9 ספרות ASCII לפי החוזה הקיים; היא לא הורחבה לקידומת אות. בדיקת API אמיתית וידאה דחייה של קלט אות וקבלה של הדוגמאות המספריות הסינתטיות.
- מספר לקוח של פנייה הוא מחרוזת `fieldValues.customerId`, נפרדת מזהות התחברות. lookup מוגבל ל־128 ומשווה לפי החוזה המדויק הקיים. ערך היסטורי באות גדולה לא הופך לאות קטנה בעריכה של תיאור אחר.
- במסד המבודד של ההתחברות המקומית קיימות זהויות מספריות. שלוש השאילתות האלפאנומריות נתנו אותה תוצאה ריקה; התאמה חיובית אלפאנומרית נבדקה עם API מדומה. התאמה חיובית מספרית, כולל אפסים מובילים, בחירה לפי ID ו־hash שאינו משתנה נבדקו מול DB אמיתי. אין טענה שנבדקה זהות SSO חיצונית אלפאנומרית אמיתית.

מזהה היסטורי השמור באות גדולה עדיין כפוף לחיפוש המדויק הקיים. נרמול החיפוש אינו הבטחה למצוא אותו כגרסת אות קטנה. זו מגבלה קונקרטית של חוזה החיפוש הרגיש לרישיות, ולא חסם לביצוע השינוי המבוקש.

## מצאי ומטריצת כיסוי

נסרקו **95 קובצי JSX** באמצעות AST; נמצאו **220 הצהרות בקרים ב־51 קבצים**, כולל wrappers, בקרים מבוססי כפתורים ושדות דינמיים. זהו מספר הצהרות בקוד, לא מספר מופעים בזמן ריצה; רכיב דינמי עשוי להציג שדות רבים. הערות JSX אינן נחשבות לבקרים פעילים. לא נמצאו משטחי password, contentEditable או slider פעילים במצאי.

המצאי המלא כולל קובץ/שורה, בעל המצב, סוג, value/defaultValue, תוויות, required/disabled, אירועים וירושת props. לכל בקרה הוצמד פרופיל וסטטוס, ולא רק לקובץ:

- [מצאי מפורט לפי קובץ ושדה](../artifacts/field-input-audit/input-inventory.md), [JSON](../artifacts/field-input-audit/input-inventory.json).
- [מטריצת סטטוס לפי משטח](../artifacts/field-input-audit/field-coverage.md), [220 רשומות הכיסוי](../artifacts/field-input-audit/field-coverage.json).

מסלולי האפליקציה הם ערכי `currentView` ב־`AppRoutes`, לא בהכרח URL נפרד: `settings`, `new_complaint`, `user_management`, `hierarchy`, `access_requests`, `super_admin`, `dashboard`, `my_tasks`, `open_complaints`, `history`, `external`. ארבעת האחרונים משתמשים גם ברכיבי לוחות/פנייה משותפים. התחברות מוצגת לפני המסלולים המוגנים.

מפתח: **מאומת** = התנהגויות מפורטות נבדקו בפועל; **חלקי/לא אומת** = סקירת מקור ו/או בדיקות מוגבלות בלבד; **חסום** = פעולה אינה נגישה במקור הפעיל; **לא רלוונטי** = רכיב תצוגה או מעטפת ללא שמירה עצמאית. הכשלים ששוחזרו ותוקנו מופיעים בטבלת הממצאים; אין כשל פתוח בסוויטות שהורצו.

| פרופיל / מסלול ומשטח | זהות, סוג, אתחול וחובה/קריאה בלבד | בעל הטיוטה, ולידציה ושמירה | סטטוס מפורט |
|---|---|---|---|
| S1 — קלט חיפוש מספר אישי משותף | text מבוקר, ריק מותר, LTR למספר; טקסט מעורב auto | הבעלים מחזיק ערך; helper בגבול קלט/שאילתה; אינו שומר זהות | מאומת: מיפוי מלא, קלט, סמן, selection, composition ו־undo/redo |
| A1 — התחברות מקומית | מספר אישי מספרי; select של סביבת בדיקה לפי UI קיים | state של auth; חוזה 7/9 ספרות; שירות התחברות רגיל | מאומת בדפדפן ובשרת; ללא נרמול חדש |
| A2 — בקשת גישה | תפקיד, system/environment/sub-environment/room, סיבה; זהות חתומה לקריאה בלבד | טיוטה מקומית; בחירות לפי תפקיד; סיבה אופציונלית עד 1000; POST מורשה | מאומת כמבקש ללא גישה: גבול סיבה, כשל/שימור, שליחה וביטול, tickets=403; אישור מנהל לא אומת |
| I1 — פנייה חדשה / SystemFields | מספר לקוח, שם, טלפון, עדיפות, תיאור ותבנית, כפתור היסטוריה; שדות החובה והדרישה המותנית לתיאור נשמרו | `useInquiryForm`; טיוטה, ולידציה ו־POST ticket; חיפוש לקוח כמפורט לעיל | מאומת בטופס/API/DB: קלט דו־תכליתי, visible=POST=fresh read ואפסים מובילים; לא כל תבניות הטופס |
| I2 — RoomFields / DynamicField / CheckboxGroup | text, textarea, phone, date, time, select, multi-select, checkboxes, user/link; יעד פנייה; מצב התחלתי מהסכמה/טיוטה | state של הטופס; required לפי סכמה, בן מושבת ללא אב; HH:mm וסדר ערכי checkbox נשמרים; ערכים היסטוריים מטופלים לפי החוזה | מאומת בתרחישים מייצגים וב־API; לא כל הרשאות בוררי היעד |
| I3 — InquiryFormField / עריכת פנייה | שדה מבוקר או תצוגת read-only לפי `editable`; תאריך/שעה/בחירה/checkbox/text | ערך מהבעלים; callback לטיוטת הפנייה, PATCH עם version; ללא נרמול מזהה | מאומת גם בעריכת text במודאל האמיתי: ביטול, כשל/retry; multiselect וכל הסוגים לא אומתו בעריכה |
| I4 — Canvas ותצוגה מקדימה | רינדור שדות, label/sample/width/visibility | אינו שומר בעצמו; preview מקבל ערכי הדמיה נפרדים | מאומת ברגרסיות layout/preview; שמירה עצמאית לא רלוונטית |
| I5 — PublishActions | פרסום, טיוטה, ניקוי ואישורי כפילות | טיוטת `useInquiryForm` ו־draftAutosaver; מצב disabled בזמן שליחה | מאומת פרסום אמיתי ויחידות autosaver; יתר אישורים נסקרו במקור |
| C1 — עורך שדה ואפשרויות | שם חובה, טקסט מנחה אופציונלי, required/type מוגנים לפי שדה; tiles, מיפויים, אב, tabs ו־preview | טיוטה מבודדת; שמות אפשרויות/כפילות/תלויות; Save מפורש, version ו־guard; preview אינו משנה טיוטה | מאומת ב־24 בדיקות רגרסיה ובבדיקות שמות/DB |
| C2 — Settings / תצוגה | שם קבוצה אופציונלי, שדה/עמודה, רוחב, נראות וסדר | settings state → נרמול → autosave; ריק נשמר | מאומת שמות, כשל ו־reload; guard משותף להגדרות; לא כל פריסת תצוגה |
| C3 — Settings / כללי וקישורים | switches של שיוך/התנהגות, צליל סגירה, גודל עמוד, תבניות title/content/enabled/order; קישור label/url/type/style/new-tab | settings autosave; title/content יכולים להיות ריקים; `[]` נשמר; URL לפי validator הקיים; false נשמר | עדכון 25.09: תוכן ריק/רווחים ומחיקת האחרונה ב-payload/API/DB, debounce/כשל/retry/reload, זהויות וסדר; guard עם toast פעיל בשתי ערכות צבע; יתר בקרים אינם כיסוי מלא |
| U1 — ניהול משתמשים | חיפוש; יצירה עם שם/מספר/תפקיד/תחום חובה ודואר אופציונלי; פרופיל ושיוכים לפי capabilities | טיוטה מקומית; `/api/users`, profile PATCH עם version, IDs מהשרת; מספר היצירה ללא נרמול חיפוש | מאומת חיפוש/יצירה/שם/fresh read ו־ID; לא כל שילובי השיוכים |
| U2 — מרכז שליטה / משתמשים | חיפוש, תפקיד, סטטוס, עמוד ורשומה נבחרת | query מקומי; API לחיפוש אישי; מסננים מקומיים; drawer משתמש באותו ID | מאומת דפדפן ומסלול API משותף; מטריצת הרשאות מלאה לא נבדקה |
| H1 — יצירת היררכיה | שם חובה עד 120, תיאור אופציונלי עד 1000; טיוטה ריקה בפתיחה | state מקומי, trim בשליחה, חסימת כפילות שליחה; API לפי סוג ישות | מאומת ריק/כשל/retry וביטול בממשק; API לשלושת הסוגים; טופס חדר נשמר ברענון רקע |
| H2 — העתקת שדות חדר | checkboxes של מקור, שם יעד, ניתוק תלות לפי מצב | בחירות מקומיות וסנאפשוט/version; API העתקה והגנות קיימות | מאומת UI/API/DB: מקור, שם יעד ריק לפי fallback, כשל/retry וזהות חדשה; ניתוק תלות והרשאות מלאות לא אומתו ב־UI |
| H3 — מסכי היררכיה ובחירת סביבה | חיפוש שם ובחירת ישות | סינון מקומי ו־session store; בחירה אוטומטית יחידה קיימת נשמרה | חלקי: מקור, יחידות וכניסה מקומית; לא כל ניווט |
| L1 — Settings / SLA | משך מספרי 1–5270400, step=1; יחידה/מצב/שדה לפי מדיניות | טיוטה מקומית; חוזה preview/activate נפרד | בחירת שדה ומשך ריק/0/1 אומתו בממשק; הפעלה בלתי נגישה עקב הערת JSX, כוונת ההשבתה אינה מתועדת |
| L2 — SLA / מסננים ופרטים | זמן/מצב/bucket ופתיחת פרטים | state מסננים ושאילתות; ללא שמירת שדה עסקי | חלקי: מסנן משותף ויחידות; לא כל drilldown |
| D1 — מסנני דשבורד | תאריכי התחלה/סיום, קטגוריה, מיון, קיבוץ ו־SLA | state/query; תאריכים וערכי בחירה, ללא נרמול טקסט | עדכון 25.09: תגובה אחרונה ועמודה/ספירה תואמות לפני צילום; תאריכים/ניקוי, שבועי ו-SLA; מיון/קטגוריות אינם כיסוי מלא |
| D2 — חלונות/תרשימי דשבורד | חיפוש כללי, תקופה, trend וקטגוריה | בחירות וסינון מקומיים/read-only query | חלון עומס אומת לחיפוש/ניקוי/מעבר וחזרה/ביטול; חלונות Inquiry/KPI ועריכת KPI לא אומתו |
| D3 — יתר לשוניות מרכז שליטה | תחום ארגוני, שם/חיפוש כללי, תאריכים, פעולה/חומרה/קטגוריה/סטטוס | state של הלשונית/שאילתות; אין המרת מספר אישי | לא אומת בדפדפן בריצה זו; מקור ויחידות ארכיטקטורה |
| T1 — סגירת פנייה | textarea סיכום חובה; trim לפני שליחה | state מקומי, API דורש 3–5000; כישלון משאיר טקסט | מאומת client/server: NFKC+trim, גבולות 3–5000 ותווי בקרה; כשל משמר טקסט, סגירה אמיתית |
| T2 — קטגוריה וצבע | שם עד 100, תיאור עד 500, hex color | טיוטה בפתיחה, trim בשליחה, Cancel ו־save failure | מאומת שם/גבול/תיאור/כישלון/ביטול; צבע וארכוב לא אומתו מחדש |
| T3 — שיוך מטפלים | חיפוש שם/תפקיד/דואר ו־checkboxes משתמשים | בחירת IDs מקומית מול saved IDs; PUT assignees | PUT assignees חיובי/שלילי אומת; UI חסום ללא ticketId לפני ואחרי פרסום, ולכן בחירה ושמירה ידנית לא אומתו |
| T4 — צ׳אט | textarea הודעה/עריכת הודעה, read-only לפי capabilities | טיוטה מקומית; clientMessageId, API/socket וחוזי הודעות | TicketChatDrawer אומת ליצירה/כשל/retry/עריכה וביטול; InternalChatDrawer, מחיקה וקבצים לא אומתו |
| T5 — TicketModal | נושא, תיאור, עדיפות ושדות הסכמה; יעד/סיבת העברה | snapshot draft; PATCH/version, read-only לפי מצב/הרשאה; reason עד 5000 | UI/API: עריכת text/ביטול/כשל/retry ומזהה היסטורי; העברה מוקדמת/כשל/retry והעברה אמיתית; לא כל סוג והרשאה |
| T6 — לוחות פניות | חיפוש כללי, תאריכים, סטטוס/עדיפות/קטגוריות, pins, בחירה מרובה ושם לוח inline | hooks של הלוח, סינון/query ושמירה לפי הפעולה; ערכים מבוקרים | לוח פתוחות אומת לחיפוש/ניקוי/עדיפות ופתיחת פנייה; יתר לוחות, pins ובחירה מרובה לא אומתו |
| P1 — מעטפות ועיצוב/ערכת צבע | Input, Select, Checkbox, Switch, SearchInput, PageHeader, ThemeControl | props ובעל מצב אצל הקורא; אין חוזה persistence עצמאי | לא רלוונטי לשמירת שדה עצמאית; themes נבדקו בצילומים; כל קורא מקבל את הפרופיל העסקי שלו |

## בדיקות הביקורת הראשונית — תוצאות היסטוריות

כל הבדיקות הורצו מקומית. נתוני הדפדפן המדומים וסביבת השרת האמיתית משתמשים ברשומות סינתטיות. לא נקרא או אופס DB של המשתמש.

| פקודה מדויקת | תוצאה | סוג כיסוי / ראיה |
|---|---|---|
| `npm run build` | עבר, 249 מודולים | [build.log](../artifacts/field-input-audit/build.log); אזהרת chunk מעל 500KB נשארה |
| `npm test` | 112 עברו | [existing-unit.log](../artifacts/field-input-audit/existing-unit.log); אין להסיק מכך שכל API נבדק עם DB |
| `node --test tamar-front/src/features/inquiries/__tests__/personalNumberInput.test.js tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js` | 36 עברו | [focused-unit.log](../artifacts/field-input-audit/focused-unit.log); מיפוי, idempotence, תלויות, ריק/0/false, תור וחוזה זהות |
| `node --test tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js tamar-front/src/features/settings/__tests__/inquiryLayoutBuilder.test.js tamar-front/src/features/inquiries/__tests__/draftAutosaver.test.js tamar-front/src/features/sla/__tests__/sla-contracts.v1.test.js tamar-front/src/features/tickets/__tests__/inquiryView.v1.test.js` | 87 עברו | [existing-focused.log](../artifacts/field-input-audit/existing-focused.log); קיימת חפיפה ל־npm test — לא לחבר לסכום בדיקות ייחודיות |
| `node --test tamar-server/tests/phase2b-authentication.unit.test.js tamar-server/tests/local-auth.unit.test.js tamar-server/tests/user-search-regression.test.cjs tamar-server/tests/sla-core.v1.test.cjs tamar-server/tests/room-field-copy.unit.test.cjs` | 106 עברו | [backend-unit.log](../artifacts/field-input-audit/backend-unit.log); יחידות/stubs, לא מסד אמיתי |
| `npx playwright test --config=playwright.field-input-audit.config.cjs` | 16 עברו, 3 דולגו | [browser.log](../artifacts/field-input-audit/browser.log); Chrome עם רכיבי האפליקציה ו־API מבודד/מדומה. שלוש בדיקות ה־before דולגו במכוון אחרי התיקון |
| `npx playwright test --config=playwright.field-input-audit.config.cjs search.spec.cjs` | 3 עברו בריצה האחרונה | [final-search.log](../artifacts/field-input-audit/final-search.log); נכללות ב־16, לא תוספת לסכום |
| `npx playwright test --config=playwright.field-editor.config.cjs` | 24 עברו | [central-regression.log](../artifacts/field-input-audit/central-regression.log); האפליקציה האמיתית עם API מדומה |
| `npx playwright test --config=playwright.field-input-audit-live.config.cjs` | 6 עברו | [live-browser.log](../artifacts/field-input-audit/live-browser.log); התחברות רגילה, API ו־MongoDB מבודד אמיתיים |

בדיקות ה־before הופעלו לפני התיקון דרך `names.spec.cjs` עם `TAMAR_AUDIT_BEFORE=1` או `TAMAR_AUDIT_BEFORE_OTHER=1`; הראיות המקוריות נשמרו. אין להפעילן על קוד מתוקן ולצפות שהערכים השגויים הישנים יתקבלו.

סביבת ה־live הופעלה באמצעות `node e2e/field-editor/live-runtime.cjs`: תהליך Mongo נפרד ו־replica set חדש, תיקייה זמנית בבעלות run ID, auth/backend/Vite בפורטים 37224/37225/37226 ומסד בפורט 37223. שם DB התואם למימוש ההתחברות המקומית אינו הופך אותו ל־DB הקיים: זהו שרת Mongo חדש וריק שנבדק לפני seeding. מפתחות נוצרו לריצה בלבד; token/cookie/hash/מזהים אישיים אמיתיים לא נשמרו בראיות. הבדיקות נכנסות דרך שירות ההתחברות הרגיל, ללא עקיפת הרשאות.

שש בדיקות ה־live אימתו: Settings וערכים ריקים לאחר DB/fresh read; לקוח/היסטוריה/יצירת פנייה; חוזה auth מספרי; שדות time/checkboxes, required, סדר, `0`/`false`, conflict 409 וסגירה; חיפוש משתמש מורשה; יצירת היררכיה ומשתמש סינתטי עם אפסים מובילים, שם ריק שנדחה ו־hash שאינו משתנה בעדכון פרופיל. סיכומי תוצאות נטולי סודות: [live-search.json](../artifacts/field-input-audit/live-search.json), [live-management.json](../artifacts/field-input-audit/live-management.json), [live-types.json](../artifacts/field-input-audit/live-types.json), [live-customer-roundtrip.json](../artifacts/field-input-audit/live-customer-roundtrip.json).

סביבת הבדיקה הופסקה לאחר אימות הבעלות על התיקייה הזמנית. כל תהליכי הבדיקה שבבעלותה נסגרו; לא הופסקו תהליכים לפי שם או לפי פורט. מחיקת התיקייה `C:\Users\nehor\AppData\Local\Temp\tamar-field-editor-acceptance-2DCDt1` נדחתה על ידי מדיניות ההרצה (`blocked by policy`, ללא נימוק מפורט נוסף), ולכן מסד הבדיקה וקובצי הסשן הזמניים נשארו שם. הם אינם חלק מתיקיית הראיות. [סטטוס העצירה והניקוי](../artifacts/field-input-audit/runtime-cleanup.json).

## ראיות לפני/אחרי ובדיקות תצוגה

| תרחיש | לפני | אחרי |
|---|---|---|
| מחיקת שם קבוצה | [צילום ישיר](../artifacts/field-input-audit/before-section-name.png), [ערכים מדודים](../artifacts/field-input-audit/before-names.json): `מקטע 1` הוחזר | בדיקות דפדפן ו־DB מאשרות `''` גם אחרי blur/שמירה; [תבנית ריקה לאחר שמירה אמיתית](../artifacts/field-input-audit/live-blank-template.png) |
| שם שדה חובה ריק | נשאר ריק כבר בגרסה ההתחלתית | [Save שנדחה והטיוטה נשמרת](../artifacts/field-input-audit/after-empty-required-name.png); החלפה תקינה נשמרה ונטענה מחדש |
| שם תבנית אופציונלי | `תקלה חוזרת` הוחזר | [ריק אחרי התיקון](../artifacts/field-input-audit/after-empty-template-name.png) |
| טקסט מנחה ואיפוס מבוקר | [before-inputs.json](../artifacts/field-input-audit/before-inputs.json): טקסט מנחה חזר; ערך הבעלים `''` והקלט `initial` | [after-inputs.json](../artifacts/field-input-audit/after-inputs.json): הקלט ריק; placeholder ריק נשמר ב־DB |
| מספר אישי | [צילום לפני](../artifacts/field-input-audit/before-inputs.png): `ד001234` ללא המרה | [חיפוש כהה](../artifacts/field-input-audit/search-users-1600-dark.png), [חיפוש בהיר](../artifacts/field-input-audit/search-users-1600-light.png): `s001234`; נבדקה השאילתה בפועל |
| כישלון/התנגשות autosave | [תוצאת before](../artifacts/field-input-audit/before-autosave-failure.json): דריסת טיוטה | [הטיוטה נשמרת לצד כישלון](../artifacts/field-input-audit/after-autosave-conflict.png); לא נשלחת גרסה מעודכנת שמאפשרת דריסה |

כל ה־PNG הם צילומי Chrome ישירים ללא שינוי גודל, zoom או transform של האפליקציה. צילומי הרכיבים המבודדים מסומנים לפי הקשרם; הם אינם הוכחה שכל העמוד נבדק. בקובצי החיפוש האחרונים האנימציות הושלמו בזמן הצילום כדי שלא ללכוד מצב ביניים של החלפת theme.

| משטח | CSS viewport | typography/גובה בפועל | תוצאה |
|---|---|---|---|
| ניהול משתמשים, בהיר/כהה | 1600×900, 1280×900 | 14px, גובה קלט 40px, zoom=1 | אין גלישה אופקית; [1280 כהה](../artifacts/field-input-audit/search-users-1280-dark.png) |
| מרכז השליטה, בהיר/כהה | 1600×900, 1280×900 | 12px, גובה קלט 36px, zoom=1 | אין גלישה אופקית; [1280 בהיר](../artifacts/field-input-audit/search-admin-1280-light.png) |
| בקרי טופס משותפים, בהיר/כהה | 1600×900, 420×740 | טיפוגרפיה קיימת ללא שינוי | [420 בהיר](../artifacts/field-input-audit/after-input-420-light.png), [420 כהה](../artifacts/field-input-audit/after-input-420-dark.png) |

המידות והשאילתות נרשמו ב־[search-users.json](../artifacts/field-input-audit/search-users.json) וב־[search-admin.json](../artifacts/field-input-audit/search-admin.json). לא הוקטנו גופנים או מרווחים במשימה זו כדי לגרום לתוצאה להתאים.

מבנה העורך המרכזי וסגנונותיו נשמרו; בסבב הקבלה נוסף חיבור guard משותף כמפורט לעיל. 24 בדיקותיו מכסות קבוצות הורים בגודל חמש עבור 0/1/5/6/10/11/13 ערכים, קבוצות אחרונות חלקיות, גבולות, מיפויים לא שמורים, בחירה לפי זהות, RTL ומקלדת, drag ו־X נפרד, preview מבודד, אקורדיון בלעדי, גובה תלוי תוכן, themes/רוחב צר ו־30 הורים/50 אפשרויות. המדידות והתמונות הישירות של העבודה הקודמת נמצאות ב־[דוח tabs וגובה](central-field-editor-tabs-and-height.md), כולל dependency/collapsed/preview. אין טענה שהיעלמות פס גלילה לבדה מוכיחה קבלה חזותית.

## גבולות האימות שנותרו אחרי סבב הקבלה

1. המטריצה מבחינה בין מסלול שנבדק לבין כל צרכניו. אין כיסוי מלא של תפקידים, של כל שילובי הרשאות ושל כל הלוחות. D3, חלונות KPI וחלק מהמסננים נשארו בסקירת מקור/יחידות בלבד.
2. לא נבדקו Windows IME פיזי, autofill אמיתי, קורא מסך, Firefox/Safari או מכשיר נייד. בדיקות הסמן/composition/clipboard מהסבב הקודם נשמרו.
3. התאמה חיובית אלפאנומרית מול DB חסומה בחוזה היצירה המספרי הקיים; המגבלה המדויקת וראיית POST מופיעות לעיל. לא שונו זהויות כדי לעקוף אותה.
4. guard Settings אינו גיבוי דיסק. אישור יציאה בדפדפן, סגירת תהליך בכוח או קריסה עדיין עשויים לאבד טיוטה. retry בכשל אינו משנה precondition; אין מיזוג אוטומטי.
5. הפעלת SLA ושיוך ידני בפנייה חדשה אינם נגישים בממשק הקיים; ההחלטות והראיות מפורטות לעיל. סיכום סגירה כבר מקבל ולידציה מוקדמת תואמת שרת.
6. לא שונו שרת, זהות, הרשאות, backend contracts או רשומות אמיתיות; לא בוצעו push, deployment או migrations.
