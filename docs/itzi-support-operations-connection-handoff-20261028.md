# מסירת חיבור תמר — IT‑Zi Support / Operations

מהדורת מימוש 28.10.2026. מסמך זה משלים את מסירת הדוחות הניתנים להחלפה. חוזה המכונה: [OpenAPI](itzi-openapi.json). מצב הבדיקות והמועמד הסופי מתועדים בנפרד ב־`artifacts/itzi-connection-completion-20261028`; אין להסיק מהמסמך שהשרת הרגיל הופעל או שהחיבור הארגוני נבדק.

## הבסיס שנשמר

מועמד 08, חתימת מקור `d057b44cb7eef73196e9bd3b7535adfb3cccc7baa0c8256ec8a17b14d86ede99`, התקבל לפני השלמות אלה. נשמרו Intake ואישור אנושי, OU מדויק, LOW ביצירת פנייה, מספר תמר רגיל, ארבעת השדות המוגנים, `/me`, נוכחות, שני דוחות אופציונליים הניתנים להחלפה וסיכום סגירה חובה. גם תיקוני Dashboard/Excel/פאי/טוגל/מיקוד/טיוטות נשמרו. ראיות 08 הן בסיס, ולא ראיה לבדיקה של הקוד החדש.

ההשלמות החדשות הן חוזה ON_BEHALF, מקור המגיש והמחשבים, אימות ושינוי שיוך הפונה, תצוגת המידע בתמר, רשימה ופרטים מקצועיים וסגירה מקצועית בהרשאה נפרדת. הצעות `claim`, `assign`, `members`, `work-updates` אינן API חדש במסירה זו; אין מנגנון הקצאה חדש. מקצוען אינו נחשב לפונה, ונוכחות WORKING אינה מקצה אליו פנייה.

## הזדהות והרשאות

כל הנתיבים החיצוניים מתחילים ב־`/api/integrations/itzi/v2`. ברירת המחדל נשארת קליטה כבויה (`503 ITZI_DISABLED`). כאשר מופעל החיבור במפורש:

```http
Authorization: Bearer <integration-credential>
X-ITZI-User-Token: <signed-person-JWT>
```

JWT של אדם מאומת באמצעות issuer, audience, מפתח אסימטרי מאושר, exp, iat ו־sub. זהות פונה/מגיש דורשת `scope: itzi:self`. מקצוען דורש `scope: itzi:professional`, שם חתום `name` ורשימת מזהי סביבה פנימיים חתומה `itzi_environment_ids`. תחום המקצוען הוא החיתוך עם הסביבות המורשות ללקוח. אם קיימת זהות עובד מקומית תואמת, נאכפות גם הרשאות החדר והסגירה המקומיות. אין להחליף מזהה חתום בשם או במספר אישי מהגוף.

Windows/Kerberos יכול לשמש לכניסה בצד IT‑Zi. תמר אינה מקבלת Negotiate כאסימון האינטגרציה: נדרש ספק/מתווך ארגוני שמנפיק את ה־JWT לעיל לאחר אימות האדם, ותמר מאמתת אותו מול JWKS/issuer/audience שהוגדרו מראש. תצורת זהות חסרה נכשלת סגור; בדיקות עם מפתח סינתטי אינן מוכיחות חיבור ארגוני.

| scope של לקוח | סמכות |
|---|---|
| `intake:write` / `intake:read` | יצירת Intake / קריאת קבלה של הלקוח |
| `intake:on-behalf` | דיווח עבור אחר עם מגיש מאומת; מחייב גם `intake:write` |
| `intake:reports` | דוח תקלה בלבד דרך Intake שבבעלות לקוח המקור |
| `inquiries:self` | רשימה ופרטים אישיים על סמך שיוך מאומת |
| `inquiries:self:close` | סגירה עצמית; מחייב גם `inquiries:self` |
| `professional:inquiries` | רשימה ופרטים מקצועיים בתחום המורשה |
| `professional:inquiries:close` | סגירה מקצועית; מחייב גם `professional:inquiries` |
| `professional:activity` | נוכחות בלבד |
| `professional:reports` | דוחות מקצועיים בלבד |

אין הענקה אוטומטית ללקוחות קיימים. מנהל־על מורשה לכל סביבות הלקוח משתמש ב־`PUT /api/itzi/clients/{clientId}/scopes`, עם הזדהות תמר רגילה ו־`{expectedVersion,scopes}`. הפעולה מחליפה את **כל** הרשימה; יש לשלוח גם הרשאות קיימות שצריך לשמר. גרסה ישנה: `409 ITZI_VERSION_CONFLICT`.

## קליטה עבור עצמי או עבור אחר

`POST /intake-requests`, עם `Content-Type: application/json` ו־`Idempotency-Key` השווה בדיוק ל־`externalRequestId` (UUID באותיות קטנות). נשארים ב־v2 וב־`schemaVersion: 2`.

לכל בקשה חדשה `ou` הוא מחרוזת של 1–10 ספרות ASCII, ייחודית בתמר. `"0012345678"` שונה מ־`"12345678"`; אין נרמול, השלמת אפסים או ניתוב לפי environmentName. OU חסר/לא תקין מחזיר 422, לא מוכר 404, לא מורשה 403. סביבה מורשית ללא יעד מפורש נשמרת כ־PENDING/NEEDS_CONFIGURATION.

בקשה עצמית קיימת בלי `submission` נשארת SELF: אסימון פונה, אם נשלח, נקשר לפי המדיניות הקיימת ודורש `inquiries:self`; בלי אסימון אין שיוך מאומת. גוף ישן שכבר נקלט נשאר קפוא, לרבות בלי OU. אין לשדרג גוף של retry.

בדיווח עבור אחר שולחים `submission.mode: ON_BEHALF`, scope נוסף `intake:on-behalf` ואסימון **המגיש**. אין צורך להעניק ללקוח `inquiries:self` רק כדי לאמת מגיש. הפרטים ב־`requester` מתארים את האדם שהתקלה אצלו, אך אינם מקנים לו גישה עד אימות נפרד.

```json
{
  "schemaVersion": 2,
  "externalRequestId": "2f3bdfe0-ab8c-4f69-b7fb-64ddc180a728",
  "ou": "0012345678",
  "subject": "דיווח סינתטי עבור משתמש אחר",
  "description": "אין חיבור לרשת במחשב התקלה. הדיווח נשלח ממחשב אחר; לא בוצעו בדיקות מרוחקות ולא צורף קובץ.",
  "priority": "HIGH",
  "requester": { "claimedPersonalNumber": "0000123", "displayName": "פונה בדיקה ב", "phone": "0500000000" },
  "device": { "hostname": "SYNTHETIC-AFFECTED-PC", "appVersion": "Support 3.3.15" },
  "submission": {
    "mode": "ON_BEHALF", "deviceRelationship": "OTHER_DEVICE", "diagnosticsSource": "NOT_COLLECTED",
    "sendingDevice": { "hostname": "SYNTHETIC-SENDER-PC", "os": "Windows synthetic sender" }
  },
  "diagnostics": [{ "code": "REMOTE_NETWORK", "result": "not_run", "summary": "לא בוצעה בדיקה במחשב התקלה" }]
}
```

הדוגמה סינתטית ויש לבחור OU מוגדר ו־UUID חדש לפעולה חדשה. קובץ מלא: [דוגמת ON_BEHALF](itzi-on-behalf-example-request.json). דוגמאות תשובה מהרצות אמיתיות נמצאות בחבילת הראיות, ולא מוחלפות במספרי פנייה מומצאים כאן.

`deviceRelationship` חובה ב־ON_BEHALF: `SAME_DEVICE`, `OTHER_DEVICE`, `UNKNOWN`. `diagnosticsSource` חובה: `AFFECTED_DEVICE` או `NOT_COLLECTED`; במקרה השני מותרות רק תוצאות `not_run`. SAME_DEVICE עם hostname/OS סותרים בשתי הקבוצות נדחה. תמר מאמתת את המבנה והעקביות, ואינה טוענת שביצעה בדיקה מרחוק.

`device.hostname` ו־`device.os` שייכים למחשב התקלה. `device.appVersion` הוא גרסת היישום השולח. `submission.sendingDevice` מתאר בנפרד את מחשב השליחה; אין ממנו מילוי אוטומטי למחשב התקלה. טלפון requester שייך לפונה המדווח. נתון אופציונלי לא ידוע מושמט, ולא מוחלף בנתון ממחשב/אדם אחר.

תשובה חדשה 201 כוללת `intakeRequestId`, `externalRequestId`, `status:PENDING`, `routeStatus`, `receivedAt` וקישור/מספר פנייה null. עדיין אין Ticket. רק אישור מורשה יוצר פנייה אחת עם LOW, ו־createdBy הוא המאשר בתמר. 200 ב־retry זהה מחזיר את הקבלה הקיימת; שינוי גוף 409. ON_BEHALF שומר את זהות המגיש המקורית: retry עם מגיש אחר אינו משייך מחדש ומחזיר 404. גם retry נבדק מול הרשאות עדכניות.

## אימות הפונה והצגתו בתמר

א׳ מדווח עבור ב׳: המקור שומר את א׳ כ־submittedBy מאומת ואת ב׳ כפרטי requester מדווחים. לא א׳ ולא ב׳ מקבלים גישה אישית מעצם הדיווח או האישור. תמר מציגה אותם בנפרד, כולל מקור נתוני המחשבים ומצב האימות. שם תצוגה זהה, מספר אישי זהה וחיפוש AD אינם הוכחת בעלות.

מנהל־על מוסמך בסביבת המקור ובסביבה הנוכחית יכול לאמת את ב׳ באמצעות JWT חתום ונפרד שלו:

```http
PUT /api/itzi/intake-requests/{intakeId}/requester-binding
Authorization: Bearer <Tamar-admin-token>
X-ITZI-User-Token: <beneficiary-B-signed-JWT>
Content-Type: application/json

{"expectedVersion":3,"expectedTicketVersion":1}
```

`expectedVersion` הוא גרסת ה־Intake הנוכחית. לפני אישור משמיטים `expectedTicketVersion`; לאחר אישור חובה לשלוח את גרסת ה־Ticket הנוכחית. נדרשת הרשאת `inquiries:self` אצל לקוח המקור, בנוסף לתחום הסביבות שלו. אין הקלה להרשאת מנהל חדר שמאשר Intake.

הפעולה תקפה ל־ON_BEHALF לא דחוי; היא מעדכנת binding נפרד, audit וגרסאות באופן אטומי. אין שינוי ב־rawPayload, במגיש, בערכי הלקוח או במקור הפנייה. אפשר להחליף שיוך רק בהוכחת זהות חדשה ובגרסאות עדכניות. ביטול: `POST` לאותו נתיב בתוספת `/revoke`, בלי אסימון ב׳. החלפה/ביטול מסירים את גישת הפונה הקודם לקריאה ולסגירה ולרשימת Intake האישית.

התגובה היא מעטפת תמר `{success:true,data:RequestContext}`. GET פרטי Intake כולל `requestContext`; `GET /api/itzi/inquiries/{inquiryId}/request-context` מחזיר אותו למי שמורשה לראות את ה־Ticket, או data:null לפנייה שאינה מ־IT‑Zi. DTO זה **אינו** חלק מה־API האישי. הוא מספק `intakeVersion`, `ticketVersion`, מצב `VERIFIED|UNVERIFIED|REVOKED` ו־`canManageRequesterBinding` לצורך הממשק.

האסימון אינו נשמר בנתוני הפנייה או בדוחות. בממשק ניהול השיוך הוא מוזן בשדה סיסמה, נשלח בכותרת ונמחק לאחר ניסיון. גם פעולת CLI קיימת: `itzi-client-admin.js bind-requester|revoke-requester input.json`, כאשר input כולל intakeId והגרסאות, וההוכחה נמסרת דרך `ITZI_BINDING_USER_TOKEN`. אין להכניס tokens לקובצי דוגמה.

פניות ידניות ממשיכות להשתמש במסלול המורשה הקיים `/api/itzi/clients/{clientId}/manual-inquiries/{inquiryId}/binding`. הפניות ההיסטוריות ללא binding אינן מקושרות אוטומטית. אימות אדם אינו יצירת חשבון עובד בתמר.

## API אישי ומקצועי

| פעולה | נתיב חיצוני | תגובה |
|---|---|---|
| פניות שלי כפונה | `GET /me/inquiries` | `{items,pagination}` |
| פרטים אישיים | `GET /me/inquiries/{inquiryId}` | PublicInquiry ישירות |
| Intake של הפונה המאומת | `GET /me/intake-requests` | `{items,pagination}` |
| סגירה עצמית | `POST /me/inquiries/{inquiryId}/close` | PublicInquiry מעודכן |
| רשימה מקצועית | `GET /professional/inquiries` | `{items,pagination}` |
| פרטים מקצועיים | `GET /professional/inquiries/{inquiryId}/details` | ProfessionalInquiry ישירות |
| סגירה מקצועית | `POST /professional/inquiries/{inquiryId}/close` | ProfessionalInquiry מעודכן |

הנתיב המקצועי הקודם ללא `/details` נשאר נתיב מטא־דאטה של נוכחות/דוחות עם ההרשאות המקוריות שלו. אין להסיק ממנו הרשאת סגירה.

הרשימה המקצועית כוללת פניות IT‑Zi מאושרות ופניות ידניות עם binding פעיל, בתחום המאומת; אין כאן חשיפה של כל פניות תמר הבלתי מקושרות. פנייה ממתינה אינה Ticket לסגירה. אם binding ידני בוטל הוא יוצא מהתחום המקצועי; ביטול בעלות הפונה על פנייה שמקורה IT‑Zi אינו מוחק את המקור ואינו מבטל כשלעצמו סמכות מקצועית נפרדת.

סינון מקצועי: page חיובי, limit בין 1 ל־100 (ברירת מחדל25), status OPEN/CLOSED, search עד200, environmentId/roomId, sortBy createdAt/updatedAt/ticketNumber וברירת מחדל createdAt, sortDirection asc/desc וברירת מחדל desc. הספירה והעימוד נעשים אחרי בדיקת הרשאה. המיון יציב גם בשוויון באמצעות id. הרשימה האישית שומרת page/limit/status/search ומיון זמן יצירה יורד קיים.

ה־DTO המקצועי כולל id, ticketNumber, subject, description, status, priority, environmentId, roomId, createdAt, updatedAt, closedAt, source, version ו־canClose. אין בו rawPayload, chat, audit, זהויות או דוחות. כדי לקרוא דוח נדרש scope הדוחות. חדר/תת־סביבה מושבתים נשארים קריאים בתחום המורשה עם canClose:false. הרשאות נבדקות מחדש בזמן הפעולה; canClose הוא חיווי, לא הוכחת הרשאה שמורה.

גוף סגירה עצמית/מקצועית:

```json
{"expectedVersion":7,"closureSummary":"התקלה נפתרה לאחר טיפול"}
```

הגרסה להמחשה; יש להשתמש בגרסה שנקראה. סיכום מנורמל NFKC ו־trim, באורך 3–5000 יחידות UTF‑16 וללא תווי בקרה. קובץ אינו חובה ואינו תחליף לסיכום. `closureSummary` שונה מ־`fieldValues.treatment` ומ־treatmentMode. אפשר לכלול `treatmentReport:{id,version}` כאשר רוצים לקשור את הגרסה שנבחרה; השרת בודק גם מחזור ומרוץ מול החלפה. אין חובה להעניק גישת דוחות ל־/me כדי לסגור עם סיכום בלבד.

אין Idempotency-Key לסגירה. שומרים את כל גוף הפעולה והגרסה לפני שליחה; אחרי אובדן תשובה קוראים מצב ומנסים שוב **אותו גוף**. סגירה מקצועית חוזרת זהה של אותו אדם/לקוח מחזירה200 רק אם הפנייה עדיין באותה גרסת סגירה; שינוי סיכום, גרסה ישנה, שינוי מאוחר או פתיחה מחדש גוררים409. אין לרענן גרסה ולסגור אוטומטית לאחר409. הרשאת נוכחות/דוחות בלבד אינה מספיקה. 401 הזדהות; 403 scope/סמכות/תחום מושבת; 404 משאב לא חשוף או Intake במקום Ticket; 409 גרסה/מצב/העברה/דוח השתנו. לאחר200 מרעננים פרטים, רשימה וספירות.

הסגירה המקצועית עוברת בתהליך Ticket הרגיל, כולל SLA, היסטוריה וכוונת הודעה. המקור מסומן ITZI_PROFESSIONAL_CLOSE וייחוס חיצוני מקצועי, בלי לשנות createdBy או את מקור IT‑Zi. אין הבטחה למסירת דוא״ל בפועל מעצם יצירת outbox.

## ארבעת השדות — ללא שינוי מזהים

| JSON | sourceKey בתמר | תווית ברירת מחדל | fieldId |
|---|---|---|---|
| device.hostname | itzi.device.hostname | מחשב התקלה — IT‑Zi | ה־binding הקיים של החדר |
| device.os | itzi.device.os | מערכת הפעלה — IT‑Zi | ה־binding הקיים של החדר |
| device.appVersion | itzi.device.appVersion | גרסת IT‑Zi | ה־binding הקיים של החדר |
| diagnostics[] | itzi.diagnostics.summary | סיכום אבחון — IT‑Zi | ה־binding הקיים של החדר |

הנתיב הניהולי GET `/api/itzi/environments/{environmentId}/config` מחזיר fields עם sourceKey,fieldId,name,type. השמות `itzi.deviceHostname`, `itzi.deviceOs`, `itzi.appVersion`, `itzi.diagnosticsSummary` במסמך הלקוח הם כינויים מושגיים בלבד, ואינם aliases ב־JSON. אין ליצור שדה נוסף או לזהות לפי תווית. מזהים בפועל מהבדיקה מופיעים בקובץ mapping בחבילת הראיות; אין להעתיק מזהי חדר בדיקה לייצור.

תקציר אבחון נגזר ממספר הבדיקות ומ־code/result שלהן; summary המלא נשמר במערך המקור. שינוי description אינו משנה diagnostics. ארבעת השדות אופציונליים וממשיכים להופיע בטופס גם ריקים. `externalRequestId` ודחיפות מדווחת הם מטא־דאטה, ושני הדוחות הם קישורים — לא ארבעה שדות חדר נוספים.

בדיקת קריאה בלבד מ־28.10.2026, 10:49 שעון ישראל, מצאה בהגדרה השמורה של ראשית (`6ac514426aa993ff96ce042e`) יעד כללי (`6ac515bf14b50fd2b4a6b35f`) → ססזבה (`6ad7bdad57312c4ea6d5e655`), routingVersion1 ו־settingsVersion3. המזהים הבאים נשמרים כפי שהם; זו תמונת מצב של החדר הקיים, לא ערכים שיש לקודד בלקוח:

| sourceKey | fieldId בפועל |
|---|---|
| itzi.device.hostname | field-itzi-1de4b6cc-8657-4b8a-adb9-c97c5183fe6a |
| itzi.device.os | field-itzi-1122feac-a1bf-4cde-ae7e-626408d1b6aa |
| itzi.device.appVersion | field-itzi-db5da4b8-8bab-48f6-9268-8daa68eb8ac6 |
| itzi.diagnostics.summary | field-itzi-f85d4c09-df64-446d-bee2-a2e24a0330c1 |

לראשית עדיין אין OU שמור במופע הרגיל. לא הומצא ולא הוגדר OU במהלך הבדיקה. לפני קליטה חדשה יש להגדיר אותו במפורש בהרשאה המתאימה. הראיה המלאה: `artifacts/itzi-connection-completion-20261028/normal-field-mapping.json`.

## דוחות ונוכחות שנשמרו

החוזה המלא והמגבלות: [מסירת דוחות](itzi-replaceable-reports-client-handoff.md) ו־[נוכחות](itzi-operations-presence-reports-handoff.md), בשילוב OpenAPI העדכני. גוף העלאה הוא raw UTF‑8 `text/html`, ללא multipart; ברירת מחדל 5,242,880 בתים מקוריים, תקרה ניתנת להגדרה עד8,388,608. קוראים את maxOriginalBytes מהמטא־דאטה. הגודל אינו גודל gzip.

ISSUE_REPORT ו־TREATMENT_REPORT אופציונליים. `X-ITZI-Report-Id` הוא UUID חדש לפעולת החלפה ויציב ל־retry; `X-ITZI-Report-Version` הוא0 ליצירה או גרסה שנקראה. טיפול דורש גם `X-ITZI-Treatment-Cycle` מהשרת. שתי כתיבות מתחרות אינן דורסות בשקט. A→B→retry A מחזיר operation שלA ו־current שלB, בלי לשחזרA. קבלות מכילות מטא־דאטה בלבד; בכל מקום גוף gzip נוכחי אחד.

כתיבה חדשה של טיפול מתבצעת כשהפנייה פתוחה. אחרי reopen משתמשים במחזור העדכני; דוח ישן אינו מוצג כתוכן ששימש בסגירה חדשה. קישור צפייה/הורדה מוצמד לגרסה ונבדק בהרשאה עדכנית. תוכן ישן שהוחלף אינו זמין כארכיון. בממשק תמר נוספה גם הורדת מקור מאומתת לגרסה, לצד preview מוגן. אין קישור אם אין קובץ.

נוכחות נשארת enter/heartbeat/state/leave עם sessions ו־sequence קפואים ל־retry, VIEWING/WORKING, איחוד אותו אדם ומונה מצטבר. heartbeat ברירת מחדל15שניות, lease60שניות, sweep5שניות. פקודה ישנה אינה מחייה session סגור; נוכחות אינה משנה בעלות, הקצאה, מצב או SLA. שמות אינם נחשפים ב־DTO אישי.

## לקוחות דוגמה, מעבר והפעלה

Support: `node tamar-server/scripts/fake-itzi-client.js submit saved-body.json` עם `ITZI_TEST_BASE_URL`, `ITZI_TEST_CREDENTIAL`, `ITZI_TEST_USER_TOKEN` לסביבה מבודדת בלבד. אותו קובץ משמש retry. דוח נשלח בנפרד באמצעות `e2e/itzi/support-report-client.cjs`; כשל דוח אינו יוצר Intake חדש.

Operations: `e2e/itzi/operations-professional-client.cjs` מספק inquiries(query), inquiry(), closeInquiry(command), retryClose() בנוסף לנוכחות ודוחות. הוא שומר פקודת סגירה מלאה לפניI/O, ללא tokens בקובץ מצב, ואינו מחליף גרסה אוטומטית אחרי409.

אפשר לטעון רשימה **לפני בחירת פנייה**, בלי מזהה דמה ובלי קובץ מצב. הגדירו `TAMAR_OPERATIONS_URL`, ‏`ITZI_CREDENTIAL` בעל `professional:inquiries` ו־`ITZI_PROFESSIONAL_TOKEN` מאומת. כשלא נבחר יעד, השמיטו את שני משתני היעד:

```powershell
Remove-Item Env:ITZI_TARGET_TYPE, Env:ITZI_TARGET_ID, Env:ITZI_CLIENT_STATE_FILE -ErrorAction SilentlyContinue
node e2e/itzi/operations-professional-client.cjs inquiries
```

ב־JavaScript אפשר ליצור `OperationsProfessionalClient({baseUrl, credential, personToken})` ולקרוא `inquiries(query)`. לאחר שהמשתמש בוחר `items[].id` אמיתי, יוצרים מופע נפרד עם `type: 'inquiry'`, אותו מזהה וקובץ `stateFile` ייעודי לפנייה; ב־CLI מגדירים בהתאם `ITZI_TARGET_TYPE`, ‏`ITZI_TARGET_ID` ו־`ITZI_CLIENT_STATE_FILE`, ואז מפעילים `inquiry`, ‏`close` או פעולות היעד האחרות. אין לשנות יעד בתוך קובץ retry קיים. מצב ללא יעד מסרב לנוכחות, דוחות וסגירה לפני כתיבה או שליחת בקשה; אם מספקים לו קובץ מצב של יעד קיים, הוא דוחה אותו. Support ממשיך לדרוש מזהה Intake אמיתי וקובץ מצב משלו.

הסכמה מוסיפה שדות אופציונליים submittedBy/requesterBinding/requesterBindingActive וערכי scopes. לא נדרש backfill לזהויות ישנות. המיגרטור `tamar-server/scripts/migrate-itzi-v2.js` מתקין validators עדכניים באופן מוסיף, עם `ITZI_MIGRATION_URI` מפורש, dry-run כברירת מחדל, ו־`--apply --confirm-additive-itzi-schema` רק בחלון הפעלה מאושר. מיגרציית הדוחות הנפרדת עדיין נדרשת במופע שלא שודרג למדיניות ההחלפה; אין למחוק תוכן קיים או receipts. המיגרציות אינן מעניקות הרשאות, אינן משייכות היסטוריה ואינן מפעילות קליטה.

השרת הרגיל לא מופעל מחדש במסגרת בדיקות אלה. לפני חיבור אמיתי נדרשים בדיקת preflight, עדכון סכמה מפורש, טעינת הקוד החדש, OU ויעד שמורים, לקוח מצומצם, תצורת זהות ארגונית ובדיקת IT‑Zi האמיתי. ההפעלה החיצונית והפריסה לייצור נשארות מחוץ למשימה זו.
