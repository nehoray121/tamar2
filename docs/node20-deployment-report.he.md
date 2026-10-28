# Tamar — דוח תאימות ופריסה, 12.10.2026

עדכון אבטחת Backend מאוחר יותר באותו יום: ארבע התלויות שדווחו למטה תוקנו ב־lockfile הנוכחי — proxy-addr 2.0.8, engine.io 6.6.10, socket.io-parser 4.2.7 ו־qs 6.16.0. התקנת ייצור מבודדת על Node 20.11.1 החזירה אפס התראות; 510 בדיקות Backend, ‏25 בדיקות Socket lifecycle ו־10 בדיקות אבטחת רשת עברו. מקור P1 הסופי נכלל בבדיקה. [דוח התיקון והראיות](../artifacts/backend-security-remediation/20261012T102500Z/REPORT.md). ה־node_modules המשותף וחבילות ה־ZIP ההיסטוריות לא עודכנו; נדרשת התקנה מה־lockfile הסופי בתיקייה המאושרת. חסמי MongoDB, תשתית ואישור סיכון runtime עדיין פתוחים. יתר הדוח להלן מתעד את ריצת התאימות המקורית.

**היעד המאושר הוא Node.js 20.11.1 ב־Backend בלבד. עבודת התאימות המקומית והכנת החבילות הושלמו; המערכת עדיין אינה מאושרת לפריסת ייצור.** ה־Frontend נשאר על השרת המודרני הנפרד. פרטי Node.js 18 מהבקשה הראשונית הוחלפו בפרטים המאומתים שסופקו בהמשך.

## תלויות ותיקונים מדויקים

נבדקו גם package-lock וגם package.json של החבילות המותקנות. חמש החבילות הבאות דרשו Node.js לפחות 20.19.0 ולכן אינן מתאימות ל־20.11.1:

| חבילה | לפני | אחרי |
|---|---|---|
| mongoose | 9.7.4 | 8.24.5 |
| mongodb | 7.2.0 | 6.20.0 |
| bson | 7.3.1 | 6.10.4 |
| mongodb-connection-string-url | 7.0.1 | 3.0.2 |
| mquery | 6.0.0 | 5.0.0 |

Mongoose היא התלות הישירה היחידה שגרסתה שונתה. נעילת הגרסאות שלה גררה גם kareem ‏3.3.0→2.6.3, ‏@types/whatwg-url ‏13.0.0→11.0.5, ‏@mongodb-js/saslprep ‏1.4.12→1.6.0 והסרת @standard-schema/spec. אין שינוי בשאר התלויות הישירות: jose ‏6.2.3, ‏nodemailer ‏10.1.0, ‏socket.io ‏4.8.3, ‏express ‏5.2.1, ‏cors ‏2.8.6, ‏dotenv ‏17.4.2 ו־helmet ‏8.3.0. לכל דרישות engines המוצהרות בעץ הסופי נמצאה התאמה ל־20.11.1.

`jose` נשאר בגרסתו: ב־Node.js 20.11.1 טעינת `require('jose')` אינה נתמכת, ולכן ה־fixture, ה־smoke ובדיקת CommonJS הותאמו ל־`await import('jose')`. קוד האימות בייצור כבר השתמש בטעינה הזאת. דרישת 20.19 ל־require אינה דרישה לשימוש ב־import. [תיעוד הגרסה](https://github.com/panva/jose/blob/v6.2.3/README.md).

תיקונים נוספים: engines של השרת עודכן ל־`>=20.11.1`; בדיקת התאימות ו־preflight דורשות **בדיוק** 20.11.1; נוספה אכיפת engines להתקנה. נשמרה דחיית מזהים מספריים בבדיקות ההרשאות והניתוב, לאחר שהודגם ש־Mongoose 8 מרחיב את קבלתם לעומת 9. ב־CORS נחשפים ETag ו־X-Request-Id שהלקוח כבר קורא, ונדרשים origins של HTTPS שאינם loopback בייצור. לא שונו סכמות, אינדקסים או תהליכי provisioning.

## Frontend

package.json ו־package-lock.json של ה־Frontend נשארו **זהים ברמת הבתים** למצב תחילת העבודה. React/React DOM ‏18.3.1, ‏Vite ‏6.4.3, ‏plugin-react ‏4.7.0 ו־Socket.IO client ‏4.8.3 נשמרו. לא נערך קוד Frontend קיים במסגרת משימה זו; נוספו רק קובצי הכנה לפריסה ו־build עם בדיקת תצורה.

## בדיקות ותוצאות

| בדיקה | תוצאה וגבולות הכיסוי |
|---|---|
| Runtime אמיתי | Node.js **v20.11.1**, ‏Windows x64, ארכיון רשמי עם SHA-256 תואם; npm ‏10.2.4. לא הוחלף runtime במחשב או בשרת הארגוני. |
| סוויטת Backend | **406/406 עברו**, ללא דילוגים, עם חסימה מפורשת של חיבורי MongoDB. |
| HTTP ואימות | JWT חתום, JWKS דרך HTTP מקומי, middleware אמיתי, דחיית טוקנים חסרים/פגי תוקף, CORS ו־preflight. repositories סינתטיים. |
| Socket.IO | WebSocket ו־polling עברו; origins לא מורשים, query tokens ומשתמש מושבת נדחו; נבדקו חדרי הרשאה וחיבור מחדש לאחר הפעלת מאזין Backend מחדש. |
| התחלה וסיום | src/server.js התחיל ונסגר בהצלחה בתהליך Node 20.11.1, **עם החלפת גבול ההתמדה ב־stub**. תזמון וכיבוי SLA/email נבדקו גם בנפרד; אין הוכחה להפעלה מלאה מול DB אמיתי. |
| SMTP | בדיקות adapter וקליטה ב־loopback בלבד; אין relay חיצוני והמצב הרגיל נשאר disabled. |
| התקנת ייצור נקייה | `npm ci --omit=dev --ignore-scripts` עברה ב־20.11.1; 110 חבילות, ללא Vite או כלי Frontend. טעינת מודולי השרת עברה. |
| בדיקות אריזה | 201 קובצי JS עברו syntax check ב־20.11.1; שמונה בדיקות preflight לתצורה/TLS עברו; בודק הארכיטקטורה עבר. |
| Frontend | **39/39 בדיקות עברו** ב־Node 24.21.0; התקנה ובנייה נקיות עברו. build בדיקה עם כתובות סינתטיות נשמר בנפרד ואינו חבילת ייצור. נשארה אזהרת Vite על chunk מעל 500KB. |

ראיות: [סוויטת Node 20](../artifacts/node20-deployment/verification/node20-tests.log), [בדיקת חבילות](../artifacts/node20-deployment/verification/package-verification.json), [עץ engines](../artifacts/node20-deployment/verification/engines.json), [התקנה נקייה](../artifacts/node20-deployment/verification/backend-install.log), [בדיקות Frontend](../artifacts/node20-deployment/verification/frontend-tests.log).

## תצורה וחבילות נפרדות

ב־Frontend יש להגדיר `FRONTEND_PUBLIC_ORIGIN`, ‏`VITE_API_BASE_URL` ללא `/api`, ו־`VITE_SOCKET_URL` כ־origin של HTTPS. ‏VITE_* מתקמפל בזמן build; שינוי מחייב בנייה ופריסה מחדש, וכל ערך כזה גלוי לציבור. אין לשים בו סודות.

ב־Backend יש למלא `CLIENT_ORIGINS`, ‏`MONGODB_URI`, פרטי SSO ומפתח `IDENTITY_SIGNING_KEY`. ‏`MONGODB_DATABASE=tamar_management`, ‏`CUSTOMER_EMAIL_MODE=disabled`. תבניות ריקות ובטוחות נמסרו ללא דומיינים מומצאים. אין במערכת endpoint של OAuth callback או משתנה redirect מובנה: צריך להשלים זאת באינטגרציית SSO הקיימת, שמספקת `__TAMAR_AUTH__.getAccessToken()`.

נמסרו שתי חבילות מקור עצמאיות: Frontend עם תהליך build על השרת המודרני; Backend עם lockfile, מודולי HTTP/Socket/עובדים, startup, preflight ותבניות. אין בהן Node runtime, ‏node_modules או סודות. מאחר שאין כתובות סופיות, חבילת Frontend דורשת הגדרה ובנייה לפני שימוש בייצור. [הוראות פריסה מלאות](production-deployment.md), [תבנית Frontend](../deploy/frontend/.env.production.example), [תבנית Backend](../tamar-server/.env.production.example).

## MongoDB וחסמי אינטגרציה

לפי המידע שסופק קיים replica set. נשמרו tamar_users עם 4 collections, ‏tamar_management עם 4, ומסד Environment בשם עברי עם 9 לכל סביבה, כולל registry ו־cross-database transactions. הנהג 6.20.0 תומך במנגנוני session/transaction; העברת אותו session וסגירתו נבדקו עם stub. **לא נבדקו commit/rollback אמיתיים, נתונים, schema או חיבור למסד הארגוני.** Mongoose מפרסם התאמה של ענף 8 למספר גרסאות MongoDB, אך התאמה לשרת בפועל מחייבת את גרסתו ו־FCV שלו. [מטריצת התאימות](https://mongoosejs.com/docs/compatibility.html).

עדיין חסרים: גרסת MongoDB ו־FCV, host ו־setName, TLS/CA והרשאות למסדי הנתונים; מערכת ההפעלה ומנהל השירות בשרת; URLs, פרטי proxy ותעודות; אינטגרציית SSO והפניות/רענון טוקנים. חסרה גם סביבת MongoDB מבודדת ומאושרת. Windows Application Control לא נעקף. בדיקות מסד סינתטיות, תהליכי משתמשים ופניות מול DB אמיתי, התאוששות עובדים אחרי קריסה ו־WSS/refresh דרך ה־proxy האמיתי נשארו פתוחות.

## סיכון אבטחה ומוכנות

Node.js 20 הגיע ל־EOL ב־**30.4.2026**; הגרסה 20.11.1 ישנה גם בתוך הענף. נדרש אישור סיכון ארגוני מתועד, בעל אחריות, בקרות מפצות ומועד לבחינה מחדש. [לוח התמיכה הרשמי](https://github.com/nodejs/Release/blob/main/schedule.json).

`npm audit --omit=dev` דיווח על ארבע תלויות פגיעות: proxy-addr ‏2.0.7 — קריטית; engine.io ‏6.6.9 ו־socket.io-parser ‏4.2.6 — גבוהות; qs ‏6.15.3 — בינונית. אלה תוצאות הסריקה, לא הוכחת ניצול במערכת. למשל, התראת proxy-addr תלויה בתצורת trust proxy, שאינה מופעלת כאן; עדיין נדרשת בחינת אבטחה של תצורת הייצור. לא הורצו audit fix או שדרוגים שאינם קשורים לאי־תאימות runtime. [הסריקה המלאה](../artifacts/node20-deployment/verification/npm-audit.json), [התראת proxy-addr](https://github.com/advisories/GHSA-jqcg-44mw-7w3h).

**סטטוס: מוכן לסקירת קוד וחבילות ולבדיקות בסביבה מאושרת; לא מוכן לשחרור ייצור.** נדרשים טיפול/החלטת אבטחה בהתראות, אישור EOL, השלמת פרטי התשתית ובדיקות הקבלה הפתוחות, ואישור נפרד לפריסה ולפעולות האתחול שעשויות לשנות storage. לא בוצעו deploy, commit, push, שינוי בשרת הארגוני, שינוי במסד הרגיל או הפעלת SMTP ארגוני.
