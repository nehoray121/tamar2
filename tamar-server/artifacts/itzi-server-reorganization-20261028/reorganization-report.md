# דוח סידור קבצי שרת IT-Zi / Operations

**PASS — סידור מבני בלבד, על מקור חדש לאחר ההעברה.** חתימת מקור: `782ceb68f4b0dbb2281171de59964626f461d0dc3b61d0ad3dc1b7451d5aebfb`; HEAD: `c37bff2b2009f224706e5dee3ceafa991467a5f6`.

## בסיס ותיאום

הבסיס הוא מועמד attempt-04 של השלמות החיבור, `81b72e6b703c27620ae036537bf2dc1983deb9e1db32dd7a45fd5ee1eafe189b`. שיחת ההשלמות היא שיחה זו (01a179d0-10f9-7a01-8223-58add3c85893); העבודה הקודמת הסתיימה לפני ההעברה. עץ העבודה תאם לבסיס, מלבד ארכיון modules.7z שנוסף אחריו. הארכיון נשמר בדיוק והועבר מחוץ ל־src. המועמד הקודם וראיות הקבלה הפונקציונלית נבדקו שוב ונשארו ללא שינוי.

## מבנה ואחריות

```text
tamar-server/src/modules/itzi/
  http/         נתיבי IT-Zi ו-Operations וה-controller הייעודי
  operations/   סמכות מקצועית, פניות מקצועיות, נוכחות ומודלי פעילות
  README.md
  ItziService.js, models.js, managedFields.js   ליבת קליטה ושדות
  ExternalUserIdentityVerifier.js, scopes.js, config.js
  validation.js, storageContract.js
  OperationsReport*.js, operationsReport*.js   דוחות משותפים גם לפניות ידניות
  migration.js, operationsMigration.js        מיגרציות קיימות ללא שינוי
  operationsActivityValidators.js            הפניית תאימות למיגרציה
```

## טבלת העברות

| נתיב קודם תחת tamar-server | נתיב חדש תחת tamar-server |
|---|---|
| src/api/routes/itzi.routes.js | src/modules/itzi/http/itzi.routes.js |
| src/api/routes/itziOperations.routes.js | src/modules/itzi/http/itziOperations.routes.js |
| src/api/controllers/ItziOperationsController.js | src/modules/itzi/http/ItziOperationsController.js |
| src/modules/itzi/OperationsAccessService.js | src/modules/itzi/operations/OperationsAccessService.js |
| src/modules/itzi/OperationsActivityService.js | src/modules/itzi/operations/OperationsActivityService.js |
| src/modules/itzi/OperationsInquiryService.js | src/modules/itzi/operations/OperationsInquiryService.js |
| src/modules/itzi/OperationsRealtimePublisher.js | src/modules/itzi/operations/OperationsRealtimePublisher.js |
| src/modules/itzi/operationsActivityModels.js | src/modules/itzi/operations/operationsActivityModels.js |
| src/modules/itzi/operationsActivityValidators.js | src/modules/itzi/operations/operationsActivityValidators.js |
| src/modules.7z | archives/modules.7z — אותם bytes ו־SHA256, ללא חילוץ או הפעלה |

## מה נשאר במקומו

תשתיות MongoDB, topology, modelFactory, טרנזקציות, הרשאות כלליות, תהליך Ticket, סגירה ופתיחה מחדש, היסטוריה, SLA, הודעות ו־Socket לא הועברו. ב־topology וב־createServiceContainer השתנו רק נתיבי החיבור. מודלי הפעילות נשארו באותו סדר ברישום העצֵל: 25 קובצי קטלוג, 35 רישומי מודלים ומעגל התלות הדחוי הקיים בלבד.

מימוש הדוחות נשאר בנתיביו משום שהוא משרת גם פניות ידניות וסגירה רגילה של עובדי תמר. לא פוצל או שונה המנגנון המשותף. ItziService והמאמת נשארו בנתיבים שהכלים מחוץ לשרת סורקים בפועל, ולא הוחלפו ב־wrappers שיפגעו בבדיקות המקור. models ו־managedFields נשארו תואמים לייבוא מתוך e2e.

## נקודות כניסה, מיגרציות ובדיקות

כל ה־URLs, methods, exports וסדר ה־middleware נשמרו. ההרכבה מתבצעת פעם אחת דרך src/api/routes/index.js. ה־controller והנתיבים הועברו בשלמותם; לא נוספו endpoints.

migration.js ו־operationsMigration.js, וכן פקודות migrate-itzi-v2.js, migrate-itzi-operations.js, migrate-environment-ou.js ו־upgrade-itzi-field-visibility.js נשמרו byte-for-byte. אלו כלים מפורשים ולא קבצים שהתגלו מחדש בשם או בסדר חדש. נשמר alias יחיד: operationsActivityValidators.js מפנה להגדרה הקנונית ב־operations, כדי לא לשכתב תלות של המיגרציה ההיסטורית. שני הנתיבים מחזירים את אותו אובייקט מודול.

נקודות הכניסה itzi-client-admin.js, fake-itzi-client.js, write-itzi-openapi.js ושני עזרי OpenAPI, run-tests.js ו־test-node20.js נשמרו. בדיקות CLI/HTTP/מיגרציות הופעלו במסד מבודד בסוויטות להלן. לא הוחלה מיגרציה במופע הרגיל.

מפת הצרכנים לפני ההעברה נשמרה ב־reference-map.json. בתשעת קובצי המימוש שהועברו לא נמצאו צרכני קוד מחוץ לשרת או שימושי __dirname. כלי scripts/verify-real-data-integration.cjs הורץ מתוך המועמד ועבר ללא עריכתו; נתיבי המקור שהוא סורק נשארו במקומם.

מלאי הבדיקות נשמר בשמות ובמספר: **146 קבצים** בסוויטה הכללית ו־**67 קבצים** ב־Node20. הבדיקות לא הועברו ולא נוספו קובצי test לתאימות. שלוש בדיקות קיבלו תיקון נתיבי ייבוא בלבד; השוואת התוכן מאשרת שה־assertions נשמרו.

## אימות המקור החדש

| שער | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| operations | 38 | 0 | 0 | 0 |
| server | 1250 | 0 | 0 | 0 |
| node20 | 662 | 0 | 0 | 0 |

אין לחבר ספירות חופפות. operations היא הרצה ממוקדת של HTTP, סמכות מקצועית, נוכחות, ON_BEHALF ומיגרציה. server היא הסוויטה המלאה החדשה. Node20 הופעלה באמצעות v20.11.1 אמיתי; שאר הרצות השרת ב־v24.21.0. הפקודות והפלט המלא נשמרו בקובצי *-command.json, *-result.json ו־*.log.

בדיקת המבנה: 15 השוואות תוכן הוכיחו שינוי נתיבים בלבד. טעינת 13 מודולים ונקודות חיבור עברה בתהליך חדש עם איסור התחברות למסד. בדיקות הארכיטקטורה מאמתות casing, imports, CommonJS, מעגלים ורישום יחיד. ההחרגה למיקום HTTP החדש מוגבלת לשלושת קובצי IT-Zi; שאר גבולות הארכיטקטורה ובדיקותיהם נשמרו.

שרת מלא: 2026-10-28T11:05:58.888Z → 2026-10-28T11:44:43.094Z; 77 בדיקות חתימה תקופתיות. המועמד, הבנייה והתלויות לא השתנו. בניית הפרונט הקודמת הועתקה רק למועמד הזמני בחתימה `2b33051bdc9e7c898b093390b70adb176cc75c5c34ca544e340fa0919eb242b6`, לצורך שימור מצב הבנייה ובדיקת חתימתה; לא הורצו מחדש בדיקות דפדפן ולא נערכו קובצי פרונט.

## שימור והתנהגות

כל עריכות הפרויקט שבוצעו במשימה נמצאות בתוך tamar-server. חזית, e2e, תיעוד שורש, קובצי תצורה משותפים, package.json וקובצי נעילה נשמרו. גם ארכיון המשתמש נשמר. הדוח הפונקציונלי הישן אינו משמש כהוכחה להרצה אחרי ההעברה; הוא נשאר תוצר נפרד ובסיס להשוואה בלבד.

לא נמצא שינוי בלתי צפוי בחוזה, בהרשאות, בסכמה, בהתנהגות העסקית או במלאי הבדיקות. נשמרו ON_BEHALF, הפרדת אנשים ומחשבים, binding והחלפתו/ביטולו, פעולות מקצועיות, תאימות זהות ישנה, OU, fieldIds, סיכום חובה, עד שני דוחות אופציונליים נוכחיים ונוכחות. ההוכחה היא שילוב של השוואת קוד, חוזה ותוצאות HTTP/Mongo על המקור החדש.

המופע הרגיל נשמר ב־http://127.0.0.1:4000, PID 13668, חתימה טעונה `42c0f40fa4e0754baf14a2864533d6d7914d8e23ec7e5b4124b7bf4d7d5e1f50`. הנתונים וההרשאות לא השתנו; הקליטה מחזירה 503 ITZI_DISABLED. לא בוצעו restart, migration, הפעלה חיצונית או פריסה. 33 הפניות ללא binding לא שויכו אוטומטית.

## מגבלות וראיות

זהו דוח סידור שרת, לא קבלה של Operations האמיתי או ספק זהות ארגוני. מגבלות החיבור האמיתיות מהדוח הפונקציונלי נשארות בעינן. מסדי הבדיקה סינתטיים; תהליכיהם אינם פעילים עוד, וקובצי האחסון נשמרו בנתיבי ownership. קודי סגירת Mongo והודעות shutdown מופיעים בנפרד להלן, ללא הנחה שקוד רץ הבדיקות הוא גם קוד יציאת Mongo.

| ריצה | Mongo exit | הערת shutdown | תהליך פעיל |
|---|---|---|
| server | null | — | false |
| operations | 0 | — | false |

[candidate.json](C:/Users/nehor/Desktop/tamar/tamar-server/artifacts/itzi-server-reorganization-20261028/attempt-01/candidate.json) · [structure-frozen.json](C:/Users/nehor/Desktop/tamar/tamar-server/artifacts/itzi-server-reorganization-20261028/attempt-01/structure-frozen.json) · [seal.json](C:/Users/nehor/Desktop/tamar/tamar-server/artifacts/itzi-server-reorganization-20261028/attempt-01/seal.json) · [normal-after.json](C:/Users/nehor/Desktop/tamar/tamar-server/artifacts/itzi-server-reorganization-20261028/normal-after.json) · [README.md](C:/Users/nehor/Desktop/tamar/tamar-server/src/modules/itzi/README.md)

הקבלה הפונקציונלית הקודמת: [acceptance-report.md](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/acceptance-report.md)

כל הנתיבים שהשתנו:

- added: tamar-server/archives/modules.7z
- modified: tamar-server/scripts/verify-architecture.js
- removed: tamar-server/src/api/controllers/ItziOperationsController.js
- modified: tamar-server/src/api/routes/index.js
- removed: tamar-server/src/api/routes/itzi.routes.js
- removed: tamar-server/src/api/routes/itziOperations.routes.js
- modified: tamar-server/src/infrastructure/bootstrap/createServiceContainer.js
- modified: tamar-server/src/infrastructure/database/topology.js
- removed: tamar-server/src/modules.7z
- removed: tamar-server/src/modules/itzi/OperationsAccessService.js
- removed: tamar-server/src/modules/itzi/OperationsActivityService.js
- removed: tamar-server/src/modules/itzi/OperationsInquiryService.js
- removed: tamar-server/src/modules/itzi/OperationsRealtimePublisher.js
- added: tamar-server/src/modules/itzi/README.md
- added: tamar-server/src/modules/itzi/http/ItziOperationsController.js
- added: tamar-server/src/modules/itzi/http/itzi.routes.js
- added: tamar-server/src/modules/itzi/http/itziOperations.routes.js
- added: tamar-server/src/modules/itzi/operations/OperationsAccessService.js
- added: tamar-server/src/modules/itzi/operations/OperationsActivityService.js
- added: tamar-server/src/modules/itzi/operations/OperationsInquiryService.js
- added: tamar-server/src/modules/itzi/operations/OperationsRealtimePublisher.js
- added: tamar-server/src/modules/itzi/operations/operationsActivityModels.js
- added: tamar-server/src/modules/itzi/operations/operationsActivityValidators.js
- removed: tamar-server/src/modules/itzi/operationsActivityModels.js
- modified: tamar-server/src/modules/itzi/operationsActivityValidators.js
- modified: tamar-server/tests/operations-activity.integration.test.cjs
- modified: tamar-server/tests/operations-activity.unit.test.cjs
- modified: tamar-server/tests/operations-reports.integration.test.cjs
