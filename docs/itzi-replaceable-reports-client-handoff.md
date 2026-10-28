# חיבור IT‑Zi / Support / Operations — דוחות רשות, החלפה וסגירה

עודכן ב־27.10.2026. זהו חוזה ההחלפה החדש ב־API v2, ללא שינוי ב־`schemaVersion: 2` של Intake. הוא מחליף את מדיניות הדוחות הבלתי ניתנים להחלפה ואת העלאת דוח הטיפול לאחר הסגירה. [OpenAPI](itzi-openapi.json) מתאר את הנתיבים והסכמות. בדיקות ישנות של המדיניות הקודמת אינן ראיה למדיניות החדשה.

## החלטות המוצר

יש לכל היותר שני מקומות לוגיים: `ISSUE_REPORT` ו־`TREATMENT_REPORT`. שניהם רשות. Intake, אישור וסגירה אינם דורשים קובץ; אין ליצור קובץ ריק. סיכום הסגירה `closureSummary` נשאר חובה: נרמול NFKC, הסרת רווחים בקצוות, 3–5,000 יחידות UTF‑16 וללא תווי בקרה. שדה החדר `fieldValues.treatment` אינו תחליף לסיכום הזה.

בכל מקום נשמר גוף HTML נוכחי אחד, ב־gzip. החלפה מכוונת מחליפה את הגוף הקודם; אין ארכיון HTML. קבלות פעולות והיסטוריית סגירה שומרות מטא־דאטה בלבד. גוף המקור של Intake ו־FrozenBody אינם משתנים.

`ISSUE_REPORT` ניתן לכתיבה כשה־Intake ממתין, או כשהפנייה שאושרה ממנו פתוחה. `TREATMENT_REPORT` ניתן לכתיבה רק כשהפנייה הרגילה פתוחה, במחזור הטיפול הנוכחי. אין כתיבת דוח חדשה לאחר סגירה. ניסיון חוזר מדויק של פעולה שכבר התקבלה יכול להחזיר קבלה גם לאחר הסגירה, לאחר בדיקת הרשאה עדכנית וללא כתיבה חדשה.

## שלוש זהויות נפרדות

| לקוח / אדם | הזדהות | הרשאה ותחום |
|---|---|---|
| Support | `Authorization: Bearer <integration credential>` | `intake:reports`: דוח תקלה בלבד, ל־Intake שנוצר על ידי אותו לקוח, לרבות אחרי אישורו. אין צורך ואין הרשאה אוטומטית לזהות מקצוען. |
| מקצוען Operations | אותו credential וגם `X-ITZI-User-Token: <signed professional JWT>` | `professional:reports`, וב־JWT ‏`itzi:professional`, שם חתום ו־`itzi_environment_ids`. נדרשת גישה לסביבת המקור ולסביבה הנוכחית וקישור תקף. |
| עובד תמר | טוקן המשתמש הרגיל של תמר | צפייה לפי הרשאת הפנייה; כתיבה לפי הרשאת עריכה/סקירה. אפשר לעבוד גם בפנייה ידנית ללא binding, וגם כשהקליטה החיצונית כבויה. |

המסלולים האישיים `/me` ממשיכים לדרוש זהות פונה מאומתת, binding והרשאות `inquiries:self` / `inquiries:self:close`. הרשאת קבצים או נוכחות אינה מעניקה זכות לסגור פנייה של אדם אחר. מספר אישי, שם או role בגוף אינם הוכחת זהות.

הוספת scope ניהולית משתמשת ב־`expectedVersion` וברשימה המלאה הרצויה של scopes. יש לשמר הרשאות קיימות; המיגרציה אינה מעניקה הרשאות אוטומטית.

## כתובות בפועל

| פעולה | נתיב |
|---|---|
| Support קורא מטא־דאטה של דוח התקלה | `GET /api/integrations/itzi/v2/intake-requests/{id}/reports` |
| Support מעלה/מחליף דוח תקלה | `POST /api/integrations/itzi/v2/intake-requests/{id}/reports/ISSUE_REPORT` |
| מקצוען קורא מצב, גרסאות ומחזור | `GET /api/integrations/itzi/v2/professional/intake-requests/{id}` או `.../inquiries/{id}` |
| מקצוען מעלה/מחליף | `POST /api/integrations/itzi/v2/professional/intake-requests/{id}/reports/{kind}` או `.../inquiries/{id}/reports/{kind}` |
| עובד תמר קורא מטא־דאטה | `GET /api/itzi/operations/{type}/{id}/reports` |
| עובד תמר מעלה/מחליף | `POST /api/itzi/operations/{type}/{id}/reports/{kind}` |
| צפייה בטוחה בגרסה הנוכחית | `GET /api/itzi/operations/{type}/{id}/reports/{reportId}/view?version={version}` |
| הורדת המקור הנוכחי | אותו נתיב עם `source` במקום `view` |
| סגירה אישית | `POST /api/integrations/itzi/v2/me/inquiries/{inquiryId}/close` |
| סגירת עובד | `POST /api/tickets/{id}/close` עם `If-Match` |

`type` הוא `intake` או `inquiry`. התשובות החיצוניות הן DTO ישיר. הנתיבים הפנימיים מחזירים `{success:true,data:...}`, למעט תוכן HTML/הורדת המקור. מטא־דאטה של דוחות אינה כוללת גוף קובץ או מזהי זהות פרטיים, ואינה מתווספת ל־DTO הציבורי של `/me`.

## איך פותחים ומאשרים ללא קובץ

שלחו Intake רגיל עם OU כמחרוזת ושאר שדות החוזה, עם `Idempotency-Key`. לאחר תשובת PENDING שמרו את מזהה ה־Intake ואת הגוף הקפוא. אפשר לאשרו ללא דוח. אם רוצים דוח תקלה, מעלים אותו בפעולה נפרדת לאותו מזהה.

כשל בהעלאה אינו מוחק Intake ואינו מחייב Intake חדש. אפשר לנסות שוב את פעולת הקובץ, או להמשיך ללא קובץ. אישור במקביל להעלאה/החלפה משמר את אותו משאב `intake:<originalId>`, את אותו מקום דוח ואת מזהה הקובץ; אין העתקת תוכן לפנייה המאושרת.

## העלאה ראשונה, החלפה וניסיון חוזר

יש להבחין בין:

1. מקום: משאב וסוג דוח; `current.id` נשאר יציב בהחלפות.
2. גרסת תוכן: `current.version`, מתחילה ב־1 ועולה רק בכתיבת דוח חדשה.
3. מזהה פעולת כתיבה: UUID בכותרת `X-ITZI-Report-Id`. כל החלפה מכוונת מקבלת UUID חדש. Retry שומר את UUID הפעולה ואת כל בתיה וכותרותיה המקוריות.

כותרות ההעלאה:

```http
Content-Type: text/html; charset=utf-8
X-ITZI-Report-Id: 9f9b1d36-98e5-4be2-89dc-5820db24c559
X-ITZI-Report-Version: 0
```

גוף הבקשה הוא בתים מקוריים של HTML ב־UTF‑8, לדוגמה:

```html
<!doctype html><html lang="he" dir="rtl"><body><h1>תקלה סינתטית</h1><p>מחשב QA-01 בלבד</p></body></html>
```

`0` מצפה למקום פנוי. כדי להחליף גרסה 1 שולחים UUID **חדש**, `X-ITZI-Report-Version: 1` ובתים חדשים. אין multipart, JSON/Base64 או gzip בבקשת ההעלאה. השרת דוחס, מחשב SHA‑256 ומבצע CAS וכתיבת קבלה באותה טרנזקציה. כשל משאיר את הקובץ הקודם. שתי החלפות מאותה גרסה מסתיימות בהצלחה אחת וב־409 לשנייה.

תשובת כתיבה חדשה היא `201`; Retry מדויק הוא `200`. המבנה:

```json
{
  "operation": {
    "id": "9f9b1d36-98e5-4be2-89dc-5820db24c559",
    "reportId": "0123456789abcdef01234567",
    "kind": "ISSUE_REPORT",
    "version": 1,
    "sha256": "<SHA-256 of A>",
    "originalBytes": 123,
    "storedBytes": 110,
    "treatmentCycle": null,
    "acceptedAt": "2026-10-27T22:00:00.000Z"
  },
  "current": { "id": "0123456789abcdef01234567", "version": 2, "sha256": "<SHA-256 of B>", "kind": "ISSUE_REPORT" },
  "replayed": true,
  "superseded": true
}
```

זוהי המחשת מבנה מקוצרת עם ערכי דמה, לא תשובה מלאה. סכמת `current` המלאה ב־OpenAPI כוללת גדלים, תאריכים, מקור, מחזור וקישור לסגירה. התרחיש המוצג הוא Retry של א׳ אחרי שב׳ החליף אותו: `operation` מאשר את א׳ שהתקבל בעבר; `current` מתאר את ב׳ בלבד; ב׳ נשאר נוכחי. קבלת א׳ אינה מכילה גוף HTML. שימוש ב־UUID של א׳ עם תוכן/יעד/סוג/גרסה/מחזור שונים מחזיר 409. הרשאות נבדקות מחדש גם ב־Retry.

קבלות נשמרות ללא TTL בשלב זה, עם מטא־דאטה בלבד. המרחב החיצוני הוא לקוח האינטגרציה; המרחב הפנימי הוא העובד המאומת. אין לעדכן גרסה אוטומטית בעקבות 409 ולשלוח שוב תוכן ישן.

## הכנת דוח טיפול וסגירה מפורשת

קראו תחילה מטא־דאטה. היא מחזירה `items`, ‏`currentCycle`, ‏`status`, ‏`canWrite`, ‏`maxOriginalBytes` ו־`replacedClosures`. `currentCycle` נקבע בשרת: 0 במחזור הראשון, ולאחר פתיחה מחדש גרסת אירוע הפתיחה מחדש. זה אינו מספר סגירה עתידי.

להעלאה/החלפה של `TREATMENT_REPORT` הוסיפו:

```http
X-ITZI-Treatment-Cycle: 0
```

השתמשו בערך שקיבלתם בפועל. `X-ITZI-Closure-Version` מהחוזה הישן נדחה. העלאת הדוח אינה סוגרת את הפנייה. אפשר לכתוב סיכום ואז להעלות, או להעלות ואז לכתוב סיכום. אם ביטלתם את הסגירה, הפנייה נשארת פתוחה והדוח שהתקבל נשאר נגיש וניתן להחלפה.

סגירה אישית ללא קובץ, עם הרשאות וזהות `/me` הרגילות:

```http
POST /api/integrations/itzi/v2/me/inquiries/{inquiryId}/close
Authorization: Bearer <integration credential with both self scopes>
X-ITZI-User-Token: <signed requester JWT with itzi:self>
Content-Type: application/json

{"expectedVersion":3,"closureSummary":"נבדק ותוקן בסביבת בדיקה"}
```

סגירה עם קובץ שנבחר במפורש:

```json
{
  "expectedVersion": 3,
  "closureSummary": "נבדק ותוקן בסביבת בדיקה",
  "treatmentReport": { "id": "0123456789abcdef01234567", "version": 2 }
}
```

השתמשו בגרסאות שנקראו בפועל, ולא במספרים שבדוגמה. בסגירת עובד תמר נשלח `If-Match: "3"`; הגוף מכיל `closureSummary` ו־`treatmentReport` האופציונלי, ללא `expectedVersion` בגוף.

כאשר `treatmentReport` אינו נשלח, הסגירה אינה משייכת בשקט קובץ קיים. כאשר הוא נשלח, השרת דורש גרסה נוכחית באותו מחזור. החלפה מקבילה אינה משנה את התוכן שהמשתמש אישר: אם ההחלפה ניצחה, הסגירה הישנה נדחית; אם הסגירה ניצחה, כתיבה חדשה נדחית. היסטוריית הסגירה מכילה מזהה, גרסה, hash, מחזור וגדלים בלבד.

ממשק הלקוח צריך לחסום סגירה בזמן העלאה שהוא מתכוון לצרף, ולהציג הצלחה רק לאחר תשובת שמירה. יש לשמר את הסיכום במקרה של כשל. בכשל החלפה הקובץ הקודם נשאר; ב־409 המשתמש חייב לבדוק ולבחור מחדש במפורש. סיכום חסר נדחה גם כשיש קובץ.

Retry של סגירה אישית משתמש בגוף המקורי המלא וב־`expectedVersion` המקורי. אין Idempotency-Key לסגירה. אחרי 409 אין להחליף גרסה אוטומטית. בניתוק קראו שוב את מצב הפנייה; Retry זהה מותר בהתאם לקבלה הקיימת, אך ניסיון ישן לאחר reopen נדחה. סגירת עובד חוזרת שומרת על התנהגות השרת הקיימת: `409 TICKET_ALREADY_CLOSED`; קריאה חוזרת מבררת אם הסגירה נשמרה. לא נוצר אירוע סגירה כפול.

## פתיחה מחדש, קישורים וגרסאות שהוחלפו

לאחר reopen קראו `currentCycle` חדש. הדוח הישן אינו הופך אוטומטית לדוח למחזור החדש. אפשר לסגור עם סיכום בלבד, או להחליף באותו מקום עם גרסה ומחזור נכונים ואז לבחור לצרפו.

כל קישור תצוגה/מקור חייב לכלול `?version=N`. גרסה שהוחלפה מחזירה 409 ולא את התוכן החדש. השרת בודק גרסה והרשאה גם לאחר הפענוח. הלקוח מרענן מטא־דאטה וקישור לאחר הצלחת החלפה, בלי לייחס לתצוגה הישנה תוכן חדש.

קישור קיים בפנייה היסטורית תלוי בהרשאת הצפייה ובקיום הדוח, לא בכך שהחדר עדיין יעד Intake. עובד מורשה יכול לצפות גם לאחר ביטול binding חיצוני; הביטול עדיין מסיר גישה חיצונית. בהיסטוריית תמר `metadata.treatmentReport.contentAvailable:false` מציין שהתוכן המקורי כבר הוחלף. `replacedClosures` מספק עד 20 ייחוסים אחרונים לתצוגת ההודעה; היסטוריית הפנייה המלאה נשארת בעימוד הרגיל.

## מגבלות, שגיאות ובטיחות

ברירת המחדל היא 5 MiB לפני דחיסה; `ITZI_REPORT_MAX_BYTES` מאפשר התאמה עד תקרה קשיחה של 8 MiB. ערך התצורה המדויק מוצג ב־`maxOriginalBytes`. נשמרים gzip ו־SHA‑256 של הבתים המקוריים. אין שינוי במדיניות גיבוי/רפליקציה.

| קוד HTTP | משמעות |
|---|---|
| 400 | כותרת חסרה/כפולה, גרסה/מחזור לא תקינים, `OBSOLETE_REPORT_CLOSURE_VERSION`, סיכום סגירה חסר או לא תקין |
| 401/403/404 | הזדהות, הרשאה או יעד לא נגישים; אין לעקוף באמצעות גוף הבקשה |
| 409 `REPORT_VERSION_CONFLICT` | מקום/גרסה השתנו או שהתוכן שהתבקש כבר הוחלף |
| 409 `EXTERNAL_REPORT_ID_CONFLICT` | אותו מזהה פעולה עם פקודה שונה |
| 409 `REPORT_TREATMENT_CYCLE_CONFLICT` | הדוח/הפקודה שייכים למחזור אחר |
| 409 `REPORT_RESOURCE_STATE_CONFLICT` | כתיבה חדשה אינה מותרת במצב הנוכחי |
| 413/415/422 | גוף גדול מדי, סוג/דחיסה לא נתמכים או HTML ריק/UTF‑8 לא תקין |
| 503 `REPORT_MIGRATION_REQUIRED` | קובץ ישן נשמר, אך דרוש שדרוג מטא־דאטה לפני החלפתו |
| 503 `ITZI_DISABLED` | הנתיב החיצוני כבוי; אין לשנות את הגדרת ההפעלה מתוך הלקוח |

התצוגה משתמשת ב־`xss@1.0.17`, רשימת תגיות מצומצמת ללא מאפייני המקור, iframe מבודד ו־CSP. סקריפטים, טפסים, iframes פנימיים, ניווט אוטומטי ומשאבים חיצוניים אינם מורצים/נטענים. אין fetch בשרת לכתובות בדוח. המקור להורדה מוגש כ־attachment. אותה הגנה חלה על העלאה ראשונה ועל החלפה.

## מיגרציה והפעלה

`tamar-server/scripts/migrate-itzi-operations.js` פועל כברירת מחדל ב־dry-run, עם URI מפורש ב־`ITZI_OPERATIONS_MIGRATION_URI`. החלה דורשת `--apply --confirm-additive-operations-schema`.

המיגרציה מוסיפה את אוסף הקבלות `operationsReportReceipts`, מעדכנת validators, משדרגת רק את האינדקס הישן הידוע למפתח חלקי, ומוסיפה version=1, ייחוס וקבלה לקבצים קיימים. בקובצי טיפול ישנים היא מסיקה מחזור מהיסטוריה ממשית וממשיכה לשמור את ייחוס הסגירה הישן. מזהים, תוכן gzip, hashes וגדלים נשמרים. אי־התאמה עוצרת את ה־preflight; אין מחיקה גורפת או המצאת מקור/קישור.

יש לתאם החלה תפעולית בנפרד, לרבות חלון לשדרוג האינדקס. העבודה והבדיקות משתמשות במסדים סינתטיים מבודדים בלבד. אין במסמך הרשאה למיגרציה, הפעלה מחדש, שינוי OU/יעד/scopes או הפעלת קליטה במופע הרגיל.

## דוגמאות לקוח וגבולות האימות

לקוח המקצוען: [operations-professional-client.cjs](../e2e/itzi/operations-professional-client.cjs). הוא שומר פקודות retry ומטא־דאטה, בלי טוקנים ובלי עותק HTML נוסף; החלפה היא כוונה חדשה עם UUID חדש. יש להשתמש בעותק המקור המדויק של הפעולה לניסיון חוזר ולסרב לשלוח קובץ ששונה תחת UUID ישן.

הגדירו בסביבת התהליך `TAMAR_OPERATIONS_URL`, ‏`ITZI_CREDENTIAL`, ‏`ITZI_PROFESSIONAL_TOKEN`, ‏`ITZI_TARGET_TYPE`, ‏`ITZI_TARGET_ID` ו־`ITZI_CLIENT_STATE_FILE`. דוגמאות לפעולות נפרדות — לא רצף סגירה אוטומטי:

```powershell
node e2e/itzi/operations-professional-client.cjs detail
node e2e/itzi/operations-professional-client.cjs report ISSUE_REPORT issue-a.html --expected-version 0
node e2e/itzi/operations-professional-client.cjs replace-report ISSUE_REPORT issue-b.html --expected-version 1
node e2e/itzi/operations-professional-client.cjs retry-report <original-operation-uuid>
node e2e/itzi/operations-professional-client.cjs report TREATMENT_REPORT treatment.html --expected-version 0 --treatment-cycle 0
```

המספרים בדוגמה תקפים רק אם זה המצב שנקרא והמשתמש אישר אותו. לניסיון חוזר לאחר תוצאה לא ידועה השתמשו ב־UUID המקורי; אל תפעילו שוב את פקודת ההחלפה כפעולה חדשה. `prepare-report` מכין ושומר מזהה פעולה לפני שליחתה; מחלקת הלקוח מספקת `sendReport(operationId)` לשליחת הפקודה השמורה.

לקוח Support: [support-report-client.cjs](../e2e/itzi/support-report-client.cjs), עם אותם משתני כתובת/credential/מזהה Intake/קובץ מצב, וללא טוקן אדם:

```powershell
node e2e/itzi/support-report-client.cjs metadata
node e2e/itzi/support-report-client.cjs create ISSUE_REPORT issue-a.html
node e2e/itzi/support-report-client.cjs replace ISSUE_REPORT issue-b.html 1
node e2e/itzi/support-report-client.cjs retry <original-operation-uuid>
```

כל קובץ מצב שייך למשאב ולמופע לקוח אחד; אין להריץ תהליכים מתחרים מול אותו קובץ. שמרו קובץ מקור נפרד לכל פעולה שעדיין ייתכן שתידרש לה Retry. אין להכניס credentials לקובץ המצב, לפקודת URL או למסמך מסירה.

בדיקות HTTP/Mongo ודפדפן משתמשות בלקוחות וזהויות סינתטיים. קוד Operations האמיתי וספק הזהות הארגוני אינם זמינים, ולכן לא נטען שנבדקו התחברות ארגונית, הנפקת claims אמיתית, ביטול הרשאה אצל ספק הזהות או מסירת דוא״ל אמיתית. נוכחות מקצועית ממשיכה להיות נפרדת מסטטוס הפנייה, מהקצאת מטפל ומה־SLA.

ראיות הריצה הסופית, חתימות המועמד ומטריצת הקבלה מתועדות ב־[דוח קבלת ההחלפה](../artifacts/itzi-report-replacement-20261027/acceptance-report.md). [דוגמאות HTTP שנמדדו בפועל](../artifacts/itzi-report-replacement-20261027/http-examples.md) כוללות העלאה, החלפה, Retry של פעולה שהתיישנה וסגירה עם קובץ ובלעדיו; כותרות ההזדהות הן מצייני מקום בלבד. המזהים שם שייכים לנתוני בדיקה בלבד, ואינם יעד לשימוש במערכת רגילה.
