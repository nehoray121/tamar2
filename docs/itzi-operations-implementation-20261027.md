# Operations — הפניות שלי וסגירה עצמית: מימוש ואימות 27.10.2026

הושלמו בצד תמר קריאה של פניות הפונה המאומת וסגירתן דרך API v2. המימוש נבדק בבקשות HTTP אמיתיות מול Express ו־Mongo replica מבודד, וניטען גם במופע הרגיל. השירות החיצוני במופע הרגיל נשאר כבוי; לא הוענקו הרשאות אוטומטית ולא שויכו פניות היסטוריות ללא הוכחת זהות.

## מה היה קיים ומה נוסף

כבר היו קיימים `GET /api/integrations/itzi/v2/me/inquiries`, פרטי פנייה ב־`/me/inquiries/{inquiryId}`, ורשימת בקשות קליטה ב־`/me/intake-requests`. הרשימה משלבת פניות IT‑Zi מאושרות ופניות ידניות שיש להן binding ציבורי מאומת. אלו פניות של האדם כלקוח/פונה, ולא משימות שהוקצו לו כנציג. הרשאות חדר או מספר אישי תואם אינם תחליף לבעלות הזאת.

נוספו:

- `POST /api/integrations/itzi/v2/me/inquiries/{inquiryId}/close` — סגירת Ticket רגיל בלבד.
- scope ממוקד `inquiries:self:close`, בנוסף ל־`inquiries:self`. נדרש גם JWT מאומת של האדם עם `itzi:self`.
- `PUT /api/itzi/clients/{clientId}/scopes` עם `{expectedVersion,scopes}` — הענקה מפורשת על ידי מנהל־על שמורשה בכל סביבות הלקוח. נשמרים מזהה הלקוח, credential, קישורים ומרחב מניעת הכפילויות. שליחה מחליפה את רשימת ההרשאות המלאה; אין הענקה או הרחבה אוטומטיות.
- שדות ציבוריים `version`, `closedAt`, `canClose` ברשימה, בפרטים ובתשובת הסגירה. שאר ה־DTO הקיים נשמר, ללא מקור גולמי, סיכום סגירה, ערכי חדר, פרטי זהות, audit, הערות או SLA.
- בדיקת הרשאות הן בסביבת המקור והן בסביבה הנוכחית של Ticket שעבר העברה, לפני הכללתו ברשימה ובספירות.
- פקודות `inquiry` ו־`close` בלקוח הבדיקה, ו־`scopes` ב־CLI הניהולי.

## הוכחת בעלות וקישור פניות ידניות

הזהות נקבעת מחתימת JWT, issuer, audience, subject ותוקף מאומתים. ה־binding הקיים שומר את זהות האדם המאומתת ונקשר למזהה לקוח האינטגרציה ול־Ticket. פנייה ידנית מפורסמת באמצעות `PUT /api/itzi/clients/{clientId}/manual-inquiries/{inquiryId}/binding` בלבד: מנהל־על מורשה, JWT של האדם, גרסאות Ticket ו־binding וטקסט ציבורי שאושר במפורש. הקישור המקורי וזהות האדם אינם ניתנים להחלפה לפי מספר אישי או שם בגוף הבקשה.

בבדיקה נוצרו פניות IT‑Zi ופניות ידניות, ובוצע binding דרך ה־HTTP המורשה. אותו אדם ראה את שני הסוגים וסגר אותם. אדם אחר עם אותם פרטי לקוח מדווחים לא קיבל גישה באמצעות החלפת מזהה. פנייה ידנית בלתי מקושרת ובקשת PENDING לא הוחזרו כפניות שלו. ביטול binding הסיר גישת קריאה וסגירה מיד.

בבדיקה לקריאה בלבד במופע הרגיל נמצאו ב„ראשית” **33 פניות ללא binding ציבורי מאומת**, ו־0 לקוחות אינטגרציה. פניות אלו **אינן כלולות בהוכחת השיוך הסינתטית ואינן זמינות למשתמש חיצוני מכוח השינוי**. לשיוך אמיתי דרושים לקוח מורשה, הוכחת זהות של הפונה ומנהל־על שמפעיל את מסלול ה־binding הקיים. לא ניחשנו בעלות ולא יצרנו שיוכים לפי מספר אישי.

## הסגירה, הגרסאות ותופעות הלוואי

גוף הבקשה הוא בדיוק `{expectedVersion,closureSummary}`. הגרסה היא integer חיובי בטווח 1–9007199254740990 מתוך `version` הציבורי. סיכום הסגירה עובר את האימות הרגיל של תמר: NFKC ו־trim, ואז 3–5000 יחידות UTF-16 ללא תווי בקרה. אין עדכון חופשי של מצב או שדות.

הסגירה משתמשת בפקודת הדומיין המשותפת לזרימת הסגירה הרגילה: מצב OPEN, גרסה נוכחית, ללא העברה פעילה, CAS ב־Ticket, נעילת עומס, היסטוריה, חישוב/עצירת SLA וכוונת הודעה באותה עסקת Mongo. ה־realtime מתפרסם לאחר commit. נתוני IT‑Zi המקוריים וזהות פותח הפנייה אינם משתנים.

הפונה החיצוני אינו מוצג כעובד תמר: `closedBy` ו־`actorUserId` נשארים null, ו־`closedByExternal`/`externalActor` מצביעים לזהות המאומתת בקישור הבלתי משתנה. מקור ההיסטוריה וה־SLA הוא `ITZI_SELF_CLOSE`; ה־DTO הציבורי אינו חושף מזהי זהות פנימיים. גם כשלאדם אין חשבון מקומי בתמר, זהותו מתועדת ללא יצירת חשבון או הרשאות חדר. פתיחה מחדש מנקה את ייחוס הסגירה הנוכחי ושומרת את ההיסטוריה.

אין צורך ב־Idempotency-Key לסגירה. `expectedVersion` הוא מנגנון המקביליות, ובקישור הקיים נשמרת קבלה מוגבלת לסגירה האחרונה. ניסיון חוזר עם אותו גוף מוחזר כ־200 רק כל עוד הפנייה עדיין CLOSED בגרסת התוצאה שנשמרה. שתי סגירות זהות במקביל החזירו 200/200 עם מעבר אחד בלבד; שתי סגירות עם סיכומים שונים באותה גרסה החזירו 200/409. ניסיון ישן לאחר פתיחה מחדש/שינוי גרסה נדחה 409 ולא סוגר שוב. בקשה מול CLOSED עם הגרסה הנוכחית מחזירה את המצב הקיים ללא סיכום או אירועים חדשים.

זהות האדם נבדקת מחדש בתוך העסקה תחת נעילת מחזור חיי המשתמש. כתיבה מגדרת ברשומת הלקוח מתחרה עם שינוי scopes, ביטול credential וביטול זהות; CAS ב־Link וב־Ticket מגן מפני ביטול binding והעברות מקבילות. הרשאות עדכניות נדרשות גם לניסיון חוזר מוצלח.

## דוגמאות ל־Operations

בכל קריאה יש להעביר `Authorization: Bearer <integration credential>` ו־`X-ITZI-User-Token: <signed person JWT>`. אלו placeholders בלבד; אין סודות בדוח.

```http
GET /api/integrations/itzi/v2/me/inquiries?page=1&limit=25&status=OPEN
GET /api/integrations/itzi/v2/me/inquiries/6ae08d850a55797008c2377b
```

הרשימה מחזירה `{items,pagination}`; הפרטים מחזירים DTO ישירות. אפשר לסנן גם `status=CLOSED`, להשתמש ב־`search` ולעבור בין עמודים. יש לשמור את סדר השרת; אין פרמטרי מיון ציבוריים חופשיים או selector של אדם אחר. `canClose: true` מאפשר להציג את הפעולה, אך השרת בודק שוב את התנאים בעת השליחה.

דוגמה אמיתית וסינתטית מהריצה:

```http
POST /api/integrations/itzi/v2/me/inquiries/6ae08d850a55797008c2377b/close
Content-Type: application/json

{"expectedVersion":1,"closureSummary":"  Resolved by verified requester  "}
```

תשובת HTTP 200:

```json
{
  "id": "6ae08d850a55797008c2377b",
  "ticketNumber": "ITZI3-00000001",
  "subject": "Public synthetic requester title",
  "description": "Public synthetic source description",
  "status": "CLOSED",
  "priority": "LOW",
  "createdAt": "2026-10-27T11:39:49.200Z",
  "updatedAt": "2026-10-27T11:39:49.332Z",
  "source": "ITZI",
  "version": 2,
  "closedAt": "2026-10-27T11:39:49.323Z",
  "canClose": false
}
```

לאחר הצלחה יש לעדכן את הפרטים ולרענן את הרשימה/הספירות. אחרי ניתוק יש לקרוא שוב את הפרטים או לשלוח את **אותו גוף שמור**. אין להחליף את הגרסה אוטומטית כדי לעקוף 409; יש להציג מצב נוכחי ולדרוש פעולה חדשה ומכוונת אם עדיין אפשר לסגור.

| HTTP / code | משמעות |
|---|---|
| 400 VALIDATION_ERROR / INVALID_VERSION | גוף, סיכום או גרסה לא תקינים |
| 401 | credential או הוכחת אדם חסרים/לא תקפים |
| 403 ITZI_SCOPE_FORBIDDEN | חסרה הרשאת קריאה/סגירה עצמית |
| 403 ITZI_CLIENT_ACCESS_CHANGED / ITZI_IDENTITY_REVOKED | הגישה השתנתה או בוטלה |
| 404 ITZI_INQUIRY_NOT_FOUND | אין גישה לפנייה, אין binding תקף, או שהמזהה שייך לבקשת קליטה |
| 409 VERSION_CONFLICT | הגרסה ישנה או ניסיון חוזר אינו תואם לתוצאה הנוכחית |
| 409 TICKET_CLOSE_BLOCKED | מצב אינו מאפשר סגירה, למשל העברה פעילה |
| 503 ITZI_DISABLED | השירות החיצוני כבוי |

[מסירת לקוח מפורטת](itzi-operations-client-handoff.md), [OpenAPI](itzi-openapi.json), [מסלול מלא ותגובות אמיתיות ללא סודות](../artifacts/itzi-requester-close-20261027/verified-operations-example.json).

## תוצאות הבדיקות

| בדיקה | תוצאה | ראיה |
|---|---|---|
| סגירה עצמית וקריאת הפונה | 11/11, 155 בקשות HTTP אמיתיות כולל ארבע דרך ה־CLI שנמסר | [QA](../artifacts/itzi-requester-close-20261027/qa-evidence.md), [טבלת תרחישים](../artifacts/itzi-requester-close-20261027/close-scenarios.md) |
| כלל API של IT‑Zi | 68/68, 425 בקשות, 30/30 פעולות מתועדות, בדיקת סכמת תגובות | [טבלה מלאה](../artifacts/itzi-requester-close-20261027/runs/2026-10-27T11-37-18-880Z-c0604d/scenario-table.md) |
| רגרסיית שרת/אינטגרציה/OU/חוזים | 89/89, ללא דילוגים | [לוג](../artifacts/itzi-requester-close-20261027/runs/2026-10-27T11-37-19-062Z-bc0216/test.log) |
| דומיין סגירה, התראות, פתיחה מחדש ו־SLA | 102/102, כולל עשר בדיקות חדשות | [לוג](../artifacts/itzi-self-close-20261027/backend-close-unit-first.log) |
| חוזה ו־CLI | 20/20 | [לוג](../artifacts/itzi-operations-20261027/client-contract-tests.log) |

הריצות כוללות מקור ITZI ו־MANUAL, שני אנשים עם פרטי לקוח דומים, אישור קליטה, השלמת binding מורשית, חסימת PENDING, הרשאות ingest/read בלבד, הענקת/ביטול scope, ביטול binding, היסטוריה/SLA/outbox פעם אחת, מקביליות זהה ושונה, גרסה ישנה, פתיחה מחדש, העברה פעילה/מחוץ לסקופ, CLI אמיתי, ו־rollback אחרי כתיבה אמיתית ל־outbox. ה־SLA הופעל באמצעות API אמיתי ונבדקו `closedAt`, ביטול `nextCheckAt` ותוצאת `met`.

בביקורת נמצאה תקלה חדשה ב־`canClose`: חדר/תת־סביבה מושבתים גרמו לקריאת הרשימה להיכשל ב־400. הטיפול תוקן כך שהפנייה נשארת קריאה עם `canClose:false`, ונוספה בדיקת HTTP שמכסה את שני המצבים ואת היעדר הכתיבות. הכשלים הראשונים בהרצת QA היו בהשוואת ObjectId לשדות טקסט באירוע SLA ובתצפית URL של Express; תוקנו בבדיקות, ללא שינוי נתוני המוצר כדי להתאים לציפייה שגויה.

## מקור שנבדק והמופע הרגיל

הריצה המקיפה השתמשה בשרת `http://127.0.0.1:53041` וב־Mongo מבודד. שרתי הבדיקה נסגרו. HEAD הוא `c37bff2b2009f224706e5dee3ceafa991467a5f6`, עם שינויים מקומיים קיימים; אין להסתמך על HEAD לבדו לתיאור הקוד שנבדק.

ריצת 11 התרחישים הושלמה ללא שינוי מקור, digest `cd5f57bad67d7b395a9a8b11968ad4a33ae49d1e1a796cbb137263d994bb1bdc`. במהלך הרגרסיה הרחבה נוסף רק מקרה הבדיקה האחרון לקובץ QA; קוד השרת והחוזה היו זהים לקוד הסופי. [מניפסט אימות](../artifacts/itzi-requester-close-20261027/final-verification.json) כולל השוואות hashes ושמירת קובצי lock ללא שינוי.

המופע הרגיל עודכן: backend `http://127.0.0.1:4000`, frontend `http://127.0.0.1:5173`, backend PID `12340`. טביעת הקוד שנטען בפועל: `e0cf0a5a124c6cb9ebc19f9a0e9eea1331d4c912c3776a9487b37498d238ce44`; אין הבדל מול הקבצים בדיסק. האימות הפיזי במונגו הורחב ל־scope החדש ולקבלת הסגירה המוגבלת, ללא אוסף נוסף. ברירת המחדל `ITZI_ENABLED=false` נשמרה; גם נתיב הסגירה החדש מחזיר 503. רשומות הפניות, המקור, ההיסטוריה, ההודעות, ההגדרות וה־bindings נשארו זהות לפני ואחרי, ולא נוספו לקוחות או scopes. [הוכחת המופע הרגיל](../artifacts/itzi-requester-close-20261027/normal-after.json).

## קבצים, הרצה חוזרת ומגבלות

[רשימת כל הקבצים ששונו עם SHA-256](../artifacts/itzi-requester-close-20261027/changed-files.json). הקבוצות העיקריות:

- IT‑Zi: שירות, routes, models, storageContract, אימות זהות ו־`scopes.js` חדש.
- סגירה משותפת: `TicketService`, סכמות Ticket/History, repository, DTO, `ticketClosureActor.js` חדש ותוספת ייחוס בלבד ל־`SlaService.forClose`.
- OpenAPI, מסירת Operations, מסירת IT‑Zi ותיעוד תפעול; CLI ציבורי וניהולי.
- בדיקת HTTP חדשה, בדיקות דומיין/CLI, והתאמת whitelists ובדיקת API קיימת לשדות ולנתיבים הנוספים.

מהשורש ב־PowerShell:

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT = 'artifacts/itzi-requester-close-20261027'
node e2e/itzi/run-isolated.cjs -- --test tamar-server/tests/itzi-requester-close.integration.test.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-http-audit.cjs
node --test tamar-server/tests/ticket-requester-close.unit.test.cjs tamar-server/tests/itzi-operations-clients.unit.test.cjs
```

נתוני QA סינתטיים נשמרים בדוחות; מסדי הסגירה המבודדים נוקו ב־teardown. נתוני ביקורת HTTP המקיפה נותרו בקובצי Mongo הזמניים לפי [המלאי המתועד](../artifacts/itzi-requester-close-20261027/runs/2026-10-27T11-37-18-880Z-c0604d/synthetic-records.json), והשרת כבוי. לא נוצרו נתוני בדיקה במופע הרגיל.

לא בוצע חיבור ל־IdP הארגוני, ליישום Operations/IT‑Zi האמיתי או שליחת SMTP. נבדקה שמירת כוונת הודעה אחת במסלול הרגיל, ולא מסירה לתיבת דואר. rollback בסגירה נבדק באמצעות כשל מוזרק לאחר כתיבה אמיתית, ולא באמצעות הריגת תהליך הסגירה. לא מומש UI בתוך Operations או שינוי C# — המסירה היא API בצד תמר וחוזה לקוח. פניות היסטוריות אמיתיות ללא הוכחת בעלות נשארות מחוץ ל־API האישי עד binding מורשה.
