# בדיקת API מעשית של IT‑Zi — 27.10.2026

**67/67 תרחישים עברו, עם 417 בקשות HTTP אמיתיות. כל 28 הפעולות המתועדות הופעלו בהצלחה; 388 תגובות IT‑Zi נבדקו גם מול סכמת OpenAPI.** 29 הבקשות הנוספות הן פעולות תמר רגילות/הגדרות ובדיקת נתיב שאינו קיים. בנוסף עברו 40/40 בדיקות רגרסיה ו־26/26 בדיקות של בודק החוזה. אין שימוש ב־mock לתשובות עסקיות או למסד.

## כתובות, מקור וגבולות

- המופע הרגיל: `http://127.0.0.1:4000`; פרונט: `http://127.0.0.1:5173`. נבדק לפני ואחרי טעינת התיקונים. בכל פעם ששת הנתיבים החיצוניים החזירו 503 ITZI_DISABLED, והמסד, היעדים והגדרות החדרים נותרו ללא שינוי.
- שרת הבדיקה שאיפשר קליטה: `http://127.0.0.1:63805`, עם Mongo replica ייעודי ופעיל בזמן הבדיקה. השינויים ביעדים, הרשאות ושדות בוצעו רק שם.
- מזהה הרצה: `2026-10-27T08-58-51-926Z-c1ef81`.
- Git HEAD: `c37bff2b2009f224706e5dee3ceafa991467a5f6`, עם שינויים קיימים ב־checkout. גיבוב המקור המלא שנבדק: `ff4af59ef1019c968d92c68144b6f367c853d43953ea779b052172688eb5c95b`; המקור נשאר זהה לפני ואחרי ההרצה הסופית.
- גיבוב המודולים שנטענו בפועל במופע הרגיל לאחר ההפעלה מחדש: `872902178d774e3bbbfe66e7e1704137123d530e2bdd6b63aa9af084c52f3e75`. כל המודולים שנמדדו תואמים לקבצים על הדיסק; PID השרת: 14732. Node v24.21.0.
- זהויות הבדיקה חתומות ומאומתות באמצעות מפתחות בדיקה מקומיים; אין כאן אימות מול ספק הזהות הארגוני או יישום IT‑Zi האמיתי. credentials מוגבלים לסביבות הבדיקה ול־scopes שנבדקו. אין בדוח tokens, סיסמאות או credential שימושי.

[אימות סופי ומקורות](../artifacts/itzi-http-20261027/final-verification.json) · [בדיקת המופע הרגיל](../artifacts/itzi-http-20261027/normal-disabled-http.json) · [טבלת כל התרחישים: צפוי, תשובה וראיות DB](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/scenario-table.md) · [כל הבקשות והתשובות המלאות ללא סודות](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/http-audit-report.json).

## תוצאות התרחישים המרכזיים

| תרחיש | HTTP ותוכן בפועל | בדיקת מסד | תוצאה |
|---|---|---|---|
| קליטת HIGH תקינה | 201, PENDING, RESOLVED | מקור זהה לגוף שנשלח; effectivePriority=LOW; קליטה אחת וללא Ticket/Link/מספר/דוא״ל/SLA | PASS |
| אישור וקריאה חוזרת | 200, APPROVED, ITZI1-00000001; /me מחזיר OPEN ו־LOW | פנייה אחת וקישור אחד; createdBy הוא המאשר; מספר אישי 000012345 נשאר מחרוזת; ארבעת fieldId המקוריים מכילים את הערכים הנכונים | PASS |
| דחייה | 200, REJECTED; שליחה חוזרת 200 עם אותו מצב | ללא פנייה או קישור | PASS |
| Idempotency ומרוצים | אותה בקשה 200; גוף שונה 409; שתי קליטות במקביל 201+200 | Intake אחד ו־Directory אחד; שני אישורים יוצרים Ticket אחד ו־Link אחד | PASS |
| שליחה חוזרת אחרי אישור/שינוי דחיפות | 200 עם אותו קישור | שינוי מורשה ל־HIGH נשמר בפנייה ואינו נדרס | PASS |
| /me וזהויות נפרדות | שתי זהויות חתומות, עימוד/ספירה/חיפוש/מצב; החלפת מזהה נדחית | בעלות לפי זהות מאומתת; שם/מספר אישי בגוף אינם מעניקים בעלות; אין זליגת מקור, שדות פנימיים, צ׳אט או audit | PASS |
| קישור ידני וניהול credentials | יצירה/קריאה/עדכון ציבורי/ביטול; rotation/revoke/revoke-identity | ביטול גישה מיידי; זהות מקור לא ניתנת להחלפה; הטקסט המקורי של הפנייה נשמר | PASS |
| ללא יעד, כולל סביבה עם חדר פעיל יחיד | 201, PENDING + NEEDS_CONFIGURATION | אין בחירה אוטומטית; בחירה מפורשת מכינה שדות ומעבירה את הממתינות | PASS |
| שינוי יעד והגנות שדות | שינוי מפורש 200; גרסה ישנה 409; מחיקת שדה 403 גם למנהל־על | כל הממתינות מועברות באותם IDs, המקור נשמר; פניות מאושרות אינן עוברות; אין כפילות שדות | PASS |
| טיוטות, קטגוריות ונעיצות | GET/PATCH/POST בפועל, כולל CAS, מיון וסינון | תיקוני תוכן נשמרים בנפרד מ־rawPayload; state נשמר; ארכוב מסיר שיוך קטגוריה | PASS |
| שגיאות חוזה והרשאות | 400/401/403/404/409/413/422/429/503 בהתאם למקרה | ספירות ונתוני הרשומות נשארים ללא כתיבה לא רצויה | PASS |
| כשל יזום לאחר הכנסת Ticket בטרנזקציה | 500 INTERNAL_ERROR, ואז אישור חוזר 200 | rollback מלא של פנייה, קישור, מונה/שמירת מספר ומצב הקליטה; החזרה יוצרת פנייה אחת | PASS |

פרטי מבקש, device, diagnostics ו־reportedAt הם אופציונליים בזמן קליטה לפי החוזה. schemaVersion, externalRequestId, environmentName, subject, description ו־priority נדרשים. פרטי לקוח ושדות חדר רלוונטיים נבדקים לפני אישור; חסרונם אינו פוסל את עצם שמירת הבקשה כ־PENDING. לא הומצאו נתוני מחשב או אבחון.

אין במימוש endpoint נפרד לפעולות מרובות. ממשק המשתמש מבצע אותן באמצעות הפעולות הרגילות לכל פריט; נבדקו פעולות אלו וההרשאות שלהן. לא הומצא נתיב bulk נוסף.

## כל הפעולות

E = /api/integrations/itzi/v2; I = /api/itzi. הטבלה להלן מסכמת קודים. טבלת התרחישים המקושרת לעיל כוללת גם ציפיות, תוכן תשובות וראיות שמירה לכל תרחיש.

| פעולה | הצלחה צפויה | קודים שהתקבלו בפועל | תוצאה |
|---|---|---|---|
| `POST E/intake-requests` | 201 / 200 בשליחה חוזרת | 200, 201, 400, 401, 403, 409, 413, 422, 503 | PASS |
| `GET E/intake-requests/{intakeRequestId}` | 200 | 200, 401, 404, 429 | PASS |
| `GET E/intake-requests/by-external/{externalRequestId}` | 200 | 200, 404 | PASS |
| `GET E/me/inquiries` | 200 | 200, 400, 401, 403, 422 | PASS |
| `GET E/me/intake-requests` | 200 | 200, 400, 401, 403, 422 | PASS |
| `GET E/me/inquiries/{inquiryId}` | 200 | 200, 400, 401, 403, 404 | PASS |
| `GET I/environments/{environmentId}/config` | 200 | 200, 400, 401, 403 | PASS |
| `PUT I/environments/{environmentId}/config` | 200 | 200, 400, 403, 409 | PASS |
| `GET I/environments/{environmentId}/unresolved` | 200 | 200, 400, 403 | PASS |
| `GET I/rooms/{roomId}/availability` | 200 | 200, 403 | PASS |
| `GET I/rooms/{roomId}/items` | 200 | 200, 400, 401, 403 | PASS |
| `GET I/intake-requests/{intakeId}` | 200 | 200, 404 | PASS |
| `PATCH I/intake-requests/{intakeId}` | 200 | 200, 400, 404, 409 | PASS |
| `POST I/intake-requests/{intakeId}/approve` | 200 | 200, 400, 401, 404, 409, 500 | PASS |
| `POST I/intake-requests/{intakeId}/reject` | 200 | 200, 404 | PASS |
| `GET I/rooms/{roomId}/categories` | 200 | 200, 400, 403 | PASS |
| `POST I/rooms/{roomId}/categories` | 201 | 201, 403, 409 | PASS |
| `PATCH I/rooms/{roomId}/categories/{categoryId}` | 200 | 200, 409 | PASS |
| `POST I/rooms/{roomId}/categories/{categoryId}/archive` | 200 | 200, 400 | PASS |
| `GET I/rooms/{roomId}/items/{intakeId}/state` | 200 | 200 | PASS |
| `PATCH I/rooms/{roomId}/items/{intakeId}/state` | 200 | 200, 400, 403, 404, 409 | PASS |
| `GET I/environments/{environmentId}/clients` | 200 | 200, 403 | PASS |
| `POST I/clients` | 201 | 201, 400, 401, 403 | PASS |
| `POST I/clients/{clientId}/rotate` | 200 | 200, 400, 403, 409 | PASS |
| `POST I/clients/{clientId}/revoke` | 200 | 200, 403 | PASS |
| `POST I/clients/{clientId}/revoke-identity` | 200 | 200, 400, 403 | PASS |
| `PUT I/clients/{clientId}/manual-inquiries/{inquiryId}/binding` | 200 | 200, 400, 401, 403, 409 | PASS |
| `POST I/clients/{clientId}/manual-inquiries/{inquiryId}/binding/revoke` | 200 | 200, 403, 409 | PASS |

## דוגמה מלאה ותגובות שגיאה

[הדוגמה המלאה: בקשת קליטה → תשובת PENDING → בקשת אישור ותשובתה → מספר תמר → /me](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/full-example.md).

בדוגמה זו הבקשה 6ae067d23a92fea6df0e60f2 יצרה את הפנייה **ITZI1-00000001**, מזהה 6ae067d33a92fea6df0e619b. הקידומת ITZI1 היא קידומת מערכת הבדיקה, והמספר הוקצה במנגנון המספור הרגיל של תמר. [צילום הנתונים שנשמרו](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/full-example-approval.json).

| קוד HTTP | קוד שגיאה בפועל | מסלול הדוגמה |
|---|---|---|
| 400 | `INVALID_IDEMPOTENCY_KEY` | `POST /api/integrations/itzi/v2/intake-requests` |
| 401 | `AUTHENTICATION_REQUIRED` | `POST /api/itzi/clients` |
| 403 | `ITZI_CONFIGURATION_FORBIDDEN` | `POST /api/itzi/clients` |
| 404 | `ITZI_INTAKE_NOT_FOUND` | `GET /api/integrations/itzi/v2/intake-requests/000000000000000000000001` |
| 409 | `IDEMPOTENCY_CONFLICT` | `POST /api/integrations/itzi/v2/intake-requests` |
| 413 | `PAYLOAD_TOO_LARGE` | `POST /api/integrations/itzi/v2/intake-requests` |
| 422 | `UNSUPPORTED_SCHEMA_VERSION` | `POST /api/integrations/itzi/v2/intake-requests` |
| 429 | `ITZI_RATE_LIMITED` | `GET /api/integrations/itzi/v2/intake-requests/6ae067d23a92fea6df0e60f2` |
| 500 | `INTERNAL_ERROR` | `POST /api/itzi/intake-requests/6ae067d53a92fea6df0e6653/approve` |
| 503 | `ITZI_DISABLED` | `POST /api/integrations/itzi/v2/intake-requests` |

[גופי השגיאה המלאים מההרצה](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/error-examples.json). 500 נוצר באמצעות hook בדיקה פנימי בשרת המבודד אחרי יצירת Ticket בתוך הטרנזקציה; אי אפשר להפעיל אותו מגוף HTTP רגיל. 429 נבדק עם סף נמוך זמני בשרת הבדיקה ו־Retry-After: 60. אלו בדיקות כשל מכוונות, לא כשלים שנותרו פתוחים.

## תקלות שתוקנו

1. **חיפוש בקשות ללא יעד התעלם מהחיפוש.** בקשת GET החזירה שתי רשומות כשאחת התאימה. כעת אותו מסנן מוחל על הרשומות ועל הספירה לפני העימוד. נבדקו גם חיפוש מילולי הכולל תווי regex ודחיית פרמטרים שאינם נתמכים.
2. **ארכוב קטגוריה שינה גם שם וצבע.** בקשה עם metadata אסור החזירה 200 ושינתה את הרשומה. כעת גוף הארכוב חייב להיות {}: הבקשה האסורה מחזירה 400 ואינה משנה את המסד.
3. **פערי OpenAPI.** הופרדו DraftInput ו־ReviewInput; reviewDraft נדרש לשמירת טיוטה. הוגדרה סכמה למקור היסטורי שמותר לו להיות ללא priority. תבנית ObjectId תואמת גם אותיות A–F. תועדו includeArchived ומיון קטגוריות; המיון מיושם לפי name והכיוון שנשלח, וערכים לא תקינים נדחים. ההתנהגות תואמת גם לפרמטרים ששולח הממשק הקיים.

קובצי מוצר: [ItziService.js](../tamar-server/src/modules/itzi/ItziService.js), [מחולל OpenAPI](../tamar-server/scripts/write-itzi-openapi.js), [OpenAPI מעודכן](itzi-openapi.json). קובצי הבדיקה החדשים: run-http-audit.cjs, http-audit-core.cjs, http-audit-identity.cjs, http-audit-internal.cjs, http-audit-contract.cjs ו־probe-normal-http.cjs תחת e2e/itzi.

הרצות הכשל נשמרו: internal-contract-probes.log מתעד את שתי התקלות לפני התיקון. בהרצה ראשונית נוספת תוקנה הנחת בדיקה שגויה על גרסת state ראשונית: מעבר מחדר לא מוגדר לחדר מעלה את גרסתה, ולכן משתמשים בגרסה שנקראה. בודק הסכמה הותאם לדלג על התאמת operation רק עבור בדיקת 404 מכוונת לנתיב שאינו קיים. אף אחד משני תיקוני הבדיקה הללו אינו עוקף שגיאה עסקית.

## נתונים שנוצרו ושחזור

בהרצה הסופית נוצרו 9 סביבות בדיקה, 7 לקוחות אינטגרציה מוגבלים, 24 בקשות קליטה, 12 פניות ו־5 קטגוריות. [מלאי מלא של מזהי רשומות, מספרים, סטטוסים וסביבות](../artifacts/itzi-http-20261027/runs/2026-10-27T08-58-51-926Z-c1ef81/synthetic-records.json). זהויות וסביבות ההכנה סינתטיות; אין מידע של משתמשים אמיתיים.

מסד ההרצה הסופית ומסדי הרצות התחקור נשמרו על הדיסק לצורך חקירה; נתוני חבילת הרגרסיה נוקו במסד המבודד שלה כרגיל. תהליכי שרתי הבדיקה ו־Mongo שלהם נסגרו. הרשומות זמינות בקובצי JSON; פתיחת המסד מחדש מחייבת להפעיל מחדש את ה־replica השמור. נתיב האחסון של ההרצה הסופית: `C:\Users\nehor\AppData\Local\Temp\tamar-itzi-3Sx5br\mongo`. רשימת תהליכים שנסגרו ומצב הנתונים מופיעה באימות הסופי. לא נמחקו נתונים מהמופע הרגיל, ונתוני הבדיקות החדשות לא נכתבו אליו.

הרצה חוזרת מה־checkout הנוכחי ב־PowerShell:

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT='artifacts/itzi-http-20261027'
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-http-audit.cjs
node e2e/itzi/probe-normal-http.cjs
```

הפקודה הראשונה יוצרת replica חדש עם פורט ומזהה הרצה ייחודיים ומאמתת בעלות לפני ההפעלה והסגירה. אין צורך לספק סוד. הפקודה השנייה בודקת רק את המופע הרגיל הכבוי ואת העדר הכתיבות. [סקריפט הבדיקה](../e2e/itzi/run-http-audit.cjs) · [רגרסיה 40/40](../artifacts/itzi-http-20261027/regression.log).

## מה לא נבדק

- ספק הזהות הארגוני, לקוח IT‑Zi אמיתי, TLS/רשת ייצור ותעודות חיצוניות. זהו אימות HTTP/Mongo מקומי עם חתימות בדיקה אמיתיות.
- עומס ממושך או עומס ייצור. נבדקו מרוצי שליחה ואישור ממוקדים וסף rate-limit, לא מבחן קיבולת.
- מסירת דוא״ל אמיתית. כל נתוני הלקוחות סינתטיים וללא כתובת דוא״ל; נבדקו גם העדר side effects ו־rollback.
- לא הורצה כל חבילת הבדיקות של הפרויקט. הורצו 40 בדיקות רגרסיה הנוגעות למסלולים האלה ועוד ההרצה המאוחדת. בדיקת סכמה אינה מחליפה בדיקות אבטחה/DB; אלה נבדקו בנפרד בתרחישים.

בהפעלת המופע הרגיל לאחר התיקון אירעו שני timeouts במגבלת מוכנות קיימת של 20 שניות, תחילה לשרת ואחר כך לתגובה הראשונה של Vite. ניסיון נוסף הצליח; קוד ההפעלה וה־timeout לא שונו. המופע הרגיל פעיל בסיום, קוד התיקון נטען והקליטה החיצונית כבויה.
