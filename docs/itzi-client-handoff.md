# הודעת מסירה ללקוח IT‑Zi

מומש בתמר חוזה HTTP v2, עם `schemaVersion: 2` ו־Field set 2. דיווח נרשם תחילה כ־`PENDING`; רק אישור של מנהל תמר מורשה יוצר פנייה רגילה, בדחיפות `LOW`. הדחיפות שדווחה נשמרת במקור. אין שינוי בקוד C# במסגרת המסירה הזאת.

1. שליחה: `POST /api/integrations/itzi/v2/intake-requests`, עם `Authorization: Bearer <integration credential>`, סוג תוכן JSON, ו־`Idempotency-Key` זהה ל־`externalRequestId` בגוף. [גוף מלא לדוגמה](itzi-example-request.json) כולל מידע סינתטי בלבד. **עדכון חוזה 27.10.2026:** בבקשות חדשות חובה לשלוח `ou` כמחרוזת של 1–10 ספרות ASCII, למשל `"0012345678"`, לפי הקוד שמנהל הסביבה הגדיר. אין המרה למספר, ריפוד או הסרת אפסים/רווחים. ההתאמה מדויקת לקוד השמור; `environmentName` אופציונלי ותיאורי בלבד. גרסת הנתיב נשארת v2 ו־`schemaVersion` נשאר 2.
2. בקבלה מתקבלים `intakeRequestId`, `externalRequestId`, `status: PENDING`, `routeStatus`, `receivedAt`; השדות `linkedInquiryId` ו־`linkedInquiryNumber` הם `null`. גם `NEEDS_CONFIGURATION` הוא אישור קליטה אמיתי, הממתין להגדרת יעד.
3. מצב: `GET /api/integrations/itzi/v2/intake-requests/:intakeRequestId`. אחרי אישור מתקבלים `status: APPROVED` והקישור לפנייה: `linkedInquiryId` וגם `linkedInquiryNumber` — זהו מספר תמר הרגיל. `REJECTED` הוא מצב בקשת קליטה בלבד.
4. אם תשובת הקבלה אבדה, שולחים שוב **אותו גוף ואותו UUID**, או קוראים `GET /api/integrations/itzi/v2/intake-requests/by-external/:externalRequestId`. תוכן שונה תחת אותו UUID מוחזר כ־409. אין להמציא UUID חדש בגלל timeout. בקשה שכבר נקלטה בחוזה הישן נשלחת שוב עם ה־FrozenBody המקורי **גם אם אין בו OU**; אין להוסיף או לעדכן OU בניסיון חוזר. גם לאחר שינוי OU של הסביבה, ניסיון חוזר זהה חוזר לרשומה ולסביבה המקוריות. הרשאות החיבור הנוכחיות נבדקות מחדש לפי מזהה אותה סביבה. בקשה שלא נקלטה בעבר חייבת לעמוד בחוזה המעודכן.
5. הפניות האישיות: `GET /api/integrations/itzi/v2/me/inquiries?page=1&limit=25`, ופרט ב־`/me/inquiries/:inquiryId`. נדרשים scope של `inquiries:self` בחיבור וגם כותרת `X-ITZI-User-Token` עם JWT של האדם מספק הזהות המוסכם, כולל scope `itzi:self`. המספר האישי המדווח אינו ראיית זהות. חיבור ingest-only אינו מקבל גישה לפניות אישיות.
6. הבקשות האישיות לפני אישור: `GET /api/integrations/itzi/v2/me/intake-requests?page=1&limit=25`. הן נפרדות מרשימת Tickets, שבה הסטטוסים הם `OPEN`/`CLOSED`. בכל רשימה יש לעבור על כל העמודים לפי `pagination`; רשימה ריקה אינה שגיאת שירות.
7. הרחבת Operations לסגירת פנייה עצמית: רשימה, פרט ותשובת סגירה כוללים כעת `version`, `closedAt` ו־`canClose`. הפעולה היא `POST /api/integrations/itzi/v2/me/inquiries/:inquiryId/close` עם גוף `{ "expectedVersion": 7, "closureSummary": "The issue is resolved." }`. נדרשים שני scopes בחיבור — `inquiries:self` ו־`inquiries:self:close` — וכן אותו JWT חתום של האדם. הרשאת הסגירה אינה ניתנת אוטומטית לחיבורים קיימים. מנהל־על מורשה יכול להוסיף אותה במפורש באמצעות `PUT /api/itzi/clients/:clientId/scopes` בלי להחליף את הלקוח או את השיוכים הקיימים.

בסגירה אין כותרת idempotency: גרסת הפנייה היא מנגנון מניעת ההתנגשות. ניסיון חוזר אחרי אובדן תשובה משתמש באותו גוף שמור. שינוי פנייה/פתיחה מחדש או תקציר שונה תחת גרסה ישנה מחזירים `409 VERSION_CONFLICT`; אין לטעון גרסה חדשה ולשלוח שוב אוטומטית. החוזה המלא, מגבלות התקציר, שגיאות ופקודות לקוח הבדיקה מפורטים ב[מסירת Operations](itzi-operations-client-handoff.md). גם פניות ידניות יכולות להופיע ולהיסגר רק עם שיוך ציבורי מפורש לזהות המאומתת; אין שיוך אוטומטי של היסטוריה לפי מספר אישי.

נתיבי `/me` והחזרת `linkedInquiryNumber` הם הרחבות לתיאום עם הלקוח. אין הנחה שהגרסה הפרוסה של IT‑Zi כבר תומכת בהן. [OpenAPI מלא](itzi-openapi.json) מפרט גופים, required/optional, אימות, עימוד ושגיאות. [תיעוד התפעול](itzi-configuration.md) מסביר הגדרת יעד, scopes, הנפקה/סיבוב/ביטול חיבור וזהות.

שגיאות OU מוחזרות במבנה `{ "success": false, "error": { "code": "...", "message": "..." } }` (ייתכנו גם `fieldErrors` ו־`requestId`):

| HTTP | code | משמעות |
|---|---|---|
| 422 | ITZI_OU_REQUIRED | OU חסר בבקשה חדשה |
| 422 | INVALID_ITZI_OU | OU אינו מחרוזת של 1–10 ספרות ASCII בלבד |
| 404 | ITZI_OU_NOT_FOUND | אין סביבה זמינה עם קוד זהה; אין מעבר לזיהוי לפי שם |
| 403 | ITZI_ENVIRONMENT_FORBIDDEN | הסביבה זוהתה אך אינה בסקופ של החיבור |
| 409 | IDEMPOTENCY_CONFLICT | גוף שונה תחת אותו לקוח ומזהה חיצוני, כולל שינוי OU בניסיון חוזר |

OU אינו מעניק הרשאה. סביבה ללא OU אינה ניתנת לזיהוי בבקשה חדשה. כאשר OU תקין ומורשה אך טרם נשמר יעד קליטה מפורש, הבקשה נשמרת כ־`PENDING` עם `NEEDS_CONFIGURATION`.

הפעלת הקליטה החיצונית כבויה כברירת מחדל (`ITZI_ENABLED=false`); זה מחזיר שגיאת השבתה מפורשת. לקוח הבדיקה המקומי הוא `tamar-server/scripts/fake-itzi-client.js`, והוא מוגבל לשרת loopback ולנתונים סינתטיים. דוגמה אמיתית שנוצרה בבדיקה המקומית, מקבלה דרך אישור ועד `/me`, מקושרת בדוח [ראיות הבדיקות](itzi-test-evidence.md).

**NOT VERIFIED AGAINST ORGANIZATIONAL IDP / REAL IT-Zi.** יש לתאם את issuer/audience/JWKS, פריסת התעודות ואת שילוב ההרחבות ב־C# לפני חיבור ארגוני. לא בוצעה פריסה לייצור.
