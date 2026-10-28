# תיקון הצגת שדות IT‑Zi — אימות במופע הרגיל, 27.10.2026

התיקון הוחל ונבדק ב־Chrome מול `http://127.0.0.1:5173/` ושרת תמר הרגיל. ארבעת השדות הקיימים מופיעים בטופס יצירה, בפרטים ובעריכה גם כשהם ריקים. שדות הרשות נשארו רשות, ומונה שדות החובה נשאר 5. שם החדר ויעד הקליטה לא שונו.

## זיהוי לפי ההגדרה השמורה

| פריט | ערך מאומת |
|---|---|
| סביבה | ראשית — `6ac514426aa993ff96ce042e` |
| תת־סביבה | כללי — `6ac515bf14b50fd2b4a6b35f` |
| חדר הקליטה השמור | ססזבה — `6ad7bdad57312c4ea6d5e655` |
| מצב יעד הקליטה | `READY`, גרסת יעד 1 |
| גרסת הגדרות החדר | 2 לפני התיקון; 3 אחריו |

הזיהוי נעשה מקריאת רשומת `itziRouting` השמורה ומקשרי `organizationNodes`, לפני שינוי כלשהו. המזהה המלא תואם לחדר שאישר המשתמש. אין הסתמכות על שם החדר בלבד או על קיומם של ארבעה שדות. [מצב לפני](../artifacts/itzi-fields-20261027/normal-room-before.json), [מצב סופי](../artifacts/itzi-fields-20261027/normal-room-final.json).

## סיבת השורש והמסלול שנבדק

1. `managedFields.js` יצר את ארבעת השדות עם `showInNewInquiry:false`. גם בחדר הקיים היו ארבעת הדגלים false. תשובת `GET /api/settings/rooms/:roomId` העבירה את הערך הזה לפרונט.
2. `settingsRepository.load(roomId)` טוען את הגדרות החדר; הנרמול שומר על המזהים והמטא־דאטה. `useInquiryForm` מסנן לפי `showInNewInquiry`, ולכן השדות הוסתרו בהתאם להגדרת השרת. לא נמצאה החרגה נוספת לפי managed/integration בטופס היצירה.
3. בפרטי פנייה היה ב־`inquiryDetailLayout.js` תנאי נוסף, `hasManagedValues`, שהעלים שדות מנוהלים ללא ערך. הוא הוסר; הגדרות החדר והפריסה קובעות את התצוגה גם כשהערך ריק.
4. `RoomFieldsCard` והרכיב הדינמי הקיים מרנדרים את סוגי השדות וסדרם. לא נוספו ארבעה שדות קשיחים ב־JSX. הרשאת עריכת הגדרה נפרדת מהרשאת עריכת ערך בפנייה.
5. בבדיקת מעבר חדרים נרשמו טעינות API נפרדות למזהים המדויקים. לחדר הקליטה נטענה גרסה 3; לחדר הראשי נטענה התצורה שלו. אין cache משותף לחדרים, ותגובה מאוחרת של חדר קודם נבלמת גם בבדיקות hook ממוקדות.

„אופן טיפול בפנייה” הוא שדה קיים ב־`RoomFieldsCard`, מפתח טופס `treatmentMode`, שנשמר ב־`fieldValues.treatment`. הוא אינו אחד מארבעת שדות IT‑Zi ואינו נובע מכפילות בתצורת החדר. הוא נשמר כפי שהיה.

## תיקון החדר הקיים

כלי התיקון הופעל תחילה ב־dry-run ואחר כך בעדכון ממוקד, עם מזהי הסביבה והחדר המלאים וגרסה צפויה 2. הוחל שינוי של ארבעה דגלי `showInNewInquiry` בלבד, false→true, לצד עדכון גרסה וחותמת זמן. [דוח ההפרש המדויק](../artifacts/itzi-fields-20261027/normal-repair-diff.json), [תוצאת ההחלה](../artifacts/itzi-fields-20261027/normal-display-repair-applied.json).

| sourceKey | fieldId שנשמר ללא שינוי |
|---|---|
| `itzi.device.hostname` | `field-itzi-1de4b6cc-8657-4b8a-adb9-c97c5183fe6a` |
| `itzi.device.os` | `field-itzi-1122feac-a1bf-4cde-ae7e-626408d1b6aa` |
| `itzi.device.appVersion` | `field-itzi-db5da4b8-8bab-48f6-9268-8daa68eb8ac6` |
| `itzi.diagnostics.summary` | `field-itzi-f85d4c09-df64-446d-bee2-a2e24a0330c1` |

המיפוי, התוויות, הסדר, הפריסה, ההגנות ויתר הגדרות המשתמש נשארו ללא שינוי. לא נוצרו שדות, חדרים או יעדי קליטה נוספים. כלי התיקון משתמש בטרנזקציה, בדיקת הרשאה, גרסה צפויה ותיעוד audit; הרצה חוזרת אינה משנה דבר. הגנות המחיקה ושינוי המיפוי נשארו בשרת, גם מול מנהל־על.

## בדיקות במופע הרגיל

| תרחיש | תוצאה בפועל |
|---|---|
| פתיחת טופס חדש | ארבעה פקדים ריקים מוצגים באזור „שדות חדר”; שלושה שדות טקסט ושדה סיכום ארוך; מונה חובה 1/5 בגלל דחיפות ברירת המחדל. |
| מילוי ופרסום | `TAMAR-00000038`, מזהה `6ae05231b1a74b4be6b6ea69`, נוצרה ב־HTTP201 עם ארבעת הערכים תחת המזהים המקוריים. |
| פתיחה, עריכה ורענון | ארבעת הערכים הופיעו בפרטים ובעריכה. הסיכום שונה דרך הממשק, נשמר ב־HTTP200, גרסה 2, והופיע אחרי רענון מלא. |
| שדות אופציונליים ריקים | `TAMAR-00000039`, מזהה `6ae0532cb1a74b4be6b6fadc`, נוצרה ב־HTTP201 כשכל ארבעת הערכים ריקים. בפרטים מופיעים ארבעה כרטיסים עם „—”. |
| מעבר חדר וחזרה | מעבר ל„חדר ראשי” הציג את שדותיו ללא שדות IT‑Zi; חזרה ל„ססזבה” החזירה את ארבעת הערכים המדויקים של הטיוטה. |
| RTL, בהיר וכהה | נבדקו בפועל ב־Chrome, עם שדות וכפתורי פרסום גלויים וללא חפיפה; הצילומים להלן. מצב בהיר הוחזר בסיום. |
| נגישות בסיסית | לכל ארבעת השדות שם נגיש, `tabIndex:0`, והם אינם disabled או readOnly. מעבר Tab ממחשב התקלה הגיע למערכת ההפעלה. אין כאן טענה לביקורת נגישות מלאה. |

נתוני הבדיקה מסומנים כסינתטיים, ללא כתובת דוא״ל וללא פרטי אדם אמיתי. שתי הפניות נשארו במופע כדי שניתן יהיה לבדוק אותן. הטופס נשאר פתוח בחדר הנכון, עם שדות ריקים. בדיקת Mongo לקריאה בלבד מאמתת את הערכים לאחר השמירה ואת העדר השינויים במיפוי וביעד. [ראיות השמירה](../artifacts/itzi-fields-20261027/normal-ticket-persistence.json), [תקציר תשובות HTTP](../artifacts/itzi-fields-20261027/normal-http-summary.json), [מעבר לחדר אחר](../artifacts/itzi-fields-20261027/live-room-switch-away.json), [חזרה ושחזור הטיוטה](../artifacts/itzi-fields-20261027/live-room-switch-back.json), [נגישות](../artifacts/itzi-fields-20261027/normal-accessibility.json).

יומן Chrome שנקרא בסיום הכיל 0 שגיאות console. רישום תשובות HTTP זמני הוגבל להגדרות שני החדרים ולפניות הבדיקה, ללא headers, cookies או tokens; הוא כובה בסיום. [יומן console](../artifacts/itzi-fields-20261027/normal-console-errors.json).

## בדיקות אוטומטיות ומגבלות ההרצה

| בדיקה | תוצאה |
|---|---|
| בדיקות שרת ואינטגרציה ממוקדות | **35/35 PASS**: 22 תרחישי קבלה קיימים, 4 בדיקות תיקון/שמירה, 9 בדיקות מדיניות ו־CLI. |
| בדיקות פרונט סופיות | **72/72 PASS**: 69 בדיקות השדות והטפסים, ועוד 3 בדיקות דחיפות שנוספו במקביל. |
| דפדפן אמיתי עם API ו־Mongo מבודד | **3/3 PASS**: יצירה ריקה, מילוי/עריכה, קליטת IT‑Zi → עריכת נתוני בדיקה → אישור → פנייה רגילה. |
| בניית פרונט סופית | **PASS**, 302 מודולים, 21.43 שניות; נותרה אזהרת גודל bundle קיימת. |

בקשת IT‑Zi הסינתטית והגנת המחיקה נבדקו מול שרת אמיתי במסד בדיקה מבודד, עם אותו קוד יישום. כל ארבעת הערכים עברו מהבדיקה לפנייה המאושרת. `rawPayload`, טביעת המקור ורשומות האבחון המקוריות נשארו ללא שינוי; תיקון הסיכום נשמר בנפרד. ניסיונות הסרת שדה דרך API, כמנהל וכמנהל־על, נדחו ב־403. קליטה חיצונית במופע הרגיל נשארה כבויה; לא שונו הרשאות או פרטי התחברות כדי לבצע בדיקה זו. [דוח הבדיקות המפורט](itzi-managed-fields-evidence-20261027.md).

בסיום זוהו שלושה קבצים שנערכו במקביל בתיקון דחיפות: `InquiryFormField.jsx`, `ticketListAdapter.js`, `priorityEdit.test.cjs`. השינויים נשמרו, והבדיקות הממוקדות, הבנייה ושלושת תרחישי הדפדפן הורצו מחדש על המצב המשולב. מקורות השרת לא השתנו מאז 35 הבדיקות שעברו. אין כאן טענה להרצה מחודשת של כל בדיקות הפרויקט.

ההרצה הסופית היא `2026-10-27T07-37-48-436Z-1664b2`. טביעת המקור לפני ואחרי הבדיקות זהה: `8728836be62d3cf528cf6266980cefeb94fa8870e099ed577b594883b9db6946`. שלושת קובצי הנעילה נשארו זהים לתחילת העבודה. [אימות סופי](../artifacts/itzi-fields-20261027/final-verification.json), [72 בדיקות](../artifacts/itzi-fields-20261027/frontend-recheck.log), [build](../artifacts/itzi-fields-20261027/frontend-build-recheck.log), [דפדפן](../artifacts/itzi-fields-20261027/fields-browser-recheck.log).

## קבצים ששונו בתיקון זה

- [managedFields.js](../tamar-server/src/modules/itzi/managedFields.js): ברירת מחדל גלויה וכלי תיקון ממוקד לשדות קיימים.
- [ItziService.js](../tamar-server/src/modules/itzi/ItziService.js): הרשאה, טרנזקציה ו־audit לפעולת התיקון.
- [upgrade-itzi-field-visibility.js](../tamar-server/scripts/upgrade-itzi-field-visibility.js): CLI מפורש, dry-run וגרסה צפויה.
- [inquiryDetailLayout.js](../tamar-front/src/features/inquiries/layout/inquiryDetailLayout.js): ביטול הסתרת שדות מנוהלים ריקים.
- בדיקות שרת: [unit](../tamar-server/tests/itzi-managed-fields.unit.test.cjs), [integration](../tamar-server/tests/itzi-managed-fields-visibility.integration.test.cjs).
- בדיקות פרונט: [intake](../tamar-front/src/features/itzi/__tests__/intake.test.js), [fixtures](../tamar-front/src/features/itzi/__tests__/managedFieldFixtures.js), [visibility](../tamar-front/src/features/itzi/__tests__/managedFieldVisibility.test.js), [navigation](../tamar-front/src/features/inquiries/__tests__/inquiryNavigation.test.js).
- [בדיקת דפדפן](../e2e/itzi/run-fields-browser.cjs).
- תיעוד: [configuration](itzi-configuration.md), [contract](itzi-implementation-contract.md), [implementation report](itzi-implementation-report.md), [QA](itzi-managed-fields-evidence-20261027.md), ודוח זה.

## צילומים מהמופע הרגיל

![פנייה חדשה — ססזבה, ארבעת שדות IT‑Zi ריקים](../artifacts/itzi-fields-20261027/live-new-final-light.jpg)

[טופס בכהה — שדות IT‑Zi ריקים ומונה חובה 5/5](../artifacts/itzi-fields-20261027/live-new-empty-dark.jpg) · [טופס מלא בכהה](../artifacts/itzi-fields-20261027/live-new-filled-dark.jpg) · [פרטים אחרי עריכה ורענון](../artifacts/itzi-fields-20261027/live-details-edited-after-reload.jpg) · [ארבעת השדות הריקים בפרטי פנייה](../artifacts/itzi-fields-20261027/live-details-empty-dark.jpg)
