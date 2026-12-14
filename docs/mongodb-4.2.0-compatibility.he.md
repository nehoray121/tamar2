# תמר על MongoDB Server 4.2.0 — דוח תיקון והפעלה

3 בנובמבר 2026 | Windows | בסיס הקוד שנבדק הוא עותק העבודה של תמר על גבי `0822a3a`, כולל השינויים המקומיים שהיו בו בתחילת הבדיקה.

התקלות שוחזרו מול `mongod.exe` בגרסה **4.2.0 בדיוק**. התיקון מכסה את לוחות הפניות וההעברות, ספירות וסינון בדאשבורד, שאילתות SLA, הגדרות חדר, בדיקות זהות של הרפליקה והעברת מסד סביבה לשם עברי. השינויים הוחלו על השרת ונארזו בקובץ `Repair-Tamar-MongoDB-4.2.0.ps1`. המחשב השני עצמו לא נבדק.

## הפעלה במחשב השני

נדרש להעביר את קובץ ה־PS1 בלבד להחלת התיקון. הדוגמאות משתמשות בנתיב לדוגמה. אפשר למסור ב־`-TamarPath` את שורש הפרויקט או ישירות את תיקיית השרת המכילה את `package.json` של `tamar-server`.

```powershell
$repair = 'D:\התקנות תמר\Repair-Tamar-MongoDB-4.2.0.ps1'
$tamar  = 'D:\מערכות מידע\תמר'

# 1. תצוגה מקדימה. אפשר להריץ כשהשרת פועל.
powershell.exe -NoProfile -NonInteractive -File $repair -TamarPath $tamar -Mode Plan

# 2. לעצור את תהליך ה-API ואת עובדי תמר החיצוניים, ואז להחיל.
powershell.exe -NoProfile -NonInteractive -File $repair -TamarPath $tamar -Mode Apply

# 3. שחזור לפי המזהה המדויק שהודפס בשורת BackupId בהחלה.
#    גם כאן עוצרים תחילה את תהליכי תמר. הערך למטה הוא דוגמה.
powershell.exe -NoProfile -NonInteractive -File $repair -TamarPath $tamar -Mode Restore -BackupId 20261103T120000Z-0123456789ab
```

מפסיקים תהליך אינטראקטיבי באמצעות Ctrl+C. בהתקנת שירות משתמשים במנהל השירותים הקיים לעצירה ולהפעלה מחדש של אותם שירותי תמר. MongoDB יכול להמשיך לפעול. לאחר החלה או שחזור, בהתקנה שמופעלת משורת פקודה אפשר להפעיל כך מתיקיית השרת.

```powershell
Set-Location -LiteralPath 'D:\מערכות מידע\תמר\tamar-server'
npm.cmd start
# רק בהתקנה שהוגדרה TAMAR_SLA_WORKER_MODE=external, בחלון נפרד מאותה תיקייה
npm.cmd run start:sla
```

ה־API קורא את `tamar-server/.env`. בודקים את `GET /api/health/ready` בכתובת ובפורט המוגדרים. בדיקת המוכנות מאשרת `ping`. בדיקת ה־replica set והגרסאות בהמשך בודקת גם את תנאי הפריסה.

**גיבוי ושחזור.** כל הקבצים נבדקים לפני הכתיבה הראשונה. במצב Apply נשמרים העותקים המקוריים ו־`manifest.json` עם נתיבי הקבצים וגיבובי SHA-256 תחת `tamar-server/.tamar-mongo42-backups/<BackupId>`. בכל הרצה אפשר לעיין במזהים הקיימים באמצעות `Get-ChildItem -LiteralPath '.\.tamar-mongo42-backups' -Directory` מתוך תיקיית השרת. החלפה מתבצעת מקובץ זמני באותה תיקייה, ונבדקת בקריאה חוזרת. אם כתיבה נכשלת, הסקריפט מנסה לשחזר בסדר הפוך את הקבצים שכבר כתב ומדווח על כל כשל בשחזור. אחרי הפסקת חשמל אפשר להפעיל Restore עם המזהה שבגיבוי. שחזור מסיר קובץ שנוצר באותה החלה ומשחזר בדיוק את הבתים של קובץ שהיה קיים. שינוי מקומי מאוחר עוצר את השחזור לפני כתיבה.

**הבדלים בין התקנות.** הסקריפט מזהה תוכן מוכר באמצעות SHA-256 ותומך ב־LF, ב־CRLF וב־BOM. בקובץ שעבר עריכה מקומית הוא מחפש קטע מקור או קטע מתוקן עם הקשר חד־משמעי, בלי להסתמך על מספר שורה. אם יש התאמה הוא שומר את יתר הקובץ ובודק את תקינות התחביר באמצעות `node.exe --check`, ללא הרצת קוד היישום. אם קטע נדרש נערך או מופיע ביותר ממקום אחד, מתקבלת רשימת התנגשויות וכל ההחלה נעצרת. לנתיב המקור המוכר די ב־Windows PowerShell 5.1 וב־.NET המותקן איתו. אין פעולת רשת, התקנת npm, גישה ל־Git או צורך ב־Python. קוד יציאה שאינו אפס מציין כשל. בהרצה חוזרת תקינה מוצג `Planned=0`.

**גבול הפעולה.** ה־PS1 פועל על קובצי קוד בלבד. אין בתיקון שלב להפעלה של מיגרציית מסד או בנייה מחדש של אינדקסים. בעת הפעלה רגילה תמר ממשיך בתהליך האתחול הקיים שלו, הכולל יצירה או אימות של האוספים, ה־validators והאינדקסים. במסד עם אינדקסים סותרים או נתונים כפולים יש לטפל בהודעת האתחול הספציפית.

לבדיקה מפורטת של הקבצים אפשר להוסיף `-Verbose` לפקודת Plan ולקבל גיבובי SHA-256 לפני ואחרי. המניפסט ממפה את שמות הגיבוי הקצרים לנתיבים המקוריים. בשחזור מוחזרות התיקיות למצב הקודם ככל שהן ריקות. קובץ מקומי שהתווסף בתיקייה נשמר.


**שחזור אחרי שימוש במפתחות מיוחדים.** ההחלה עצמה אינה משנה רשומות. אם תמר שמר לאחר מכן הגדרות או מדיניות עם מפתח שמתחיל ב־`$` או ב־`__tamarKey_`, קוד ישן עלול להציג את השם המקודד או לחשב SLA לפי מפתח אחר אחרי Restore. במקרה כזה משאירים את הקורא התואם פעיל עד להכנת שחזור נתונים מבוקר. לפני חזרה לגרסה ישנה אפשר לבדוק בקריאה בלבד בכל מסד סביבה המופיע ב־`tamar_management.organizationRegistry`. באותו מסד, הפקודות הבאות ב־Mongo shell מחזירות מספר רשומות מסומנות (כולל רשומות שסומנו בכתיבה קודמת).

```javascript
db.settings.countDocuments({ valueKeyEncoding: 1 })
db.slaPolicies.countDocuments({ policyKeyEncoding: 1 })
db.events.countDocuments({ recordKind: 'SLA_EVENT', detailsKeyEncoding: 1 })
```

## סביבת הרצה ותלויות

| רכיב | תוצאה |
|---|---|
| Node.js | `tamar-server/package.json` דורש `>=20.11.1`. כלי בדיקת הפריסה `scripts/check-deployment.js` דורש בסביבת הייצור את `20.11.1` בדיוק. בדקנו גם עם הבינארי הזה וגם עם Node ‏`24.21.0` שב־PATH במחשב הפיתוח. |
| Mongoose | הצהרה נעולה ל־`8.24.5`, אותה גרסה ב־`package-lock.json` ובהתקנה בפועל. טבלת התאימות הרשמית כוללת Mongoose 8 ושרת 4.2.x. [Mongoose 8](https://mongoosejs.com/docs/8.x/docs/compatibility.html) |
| MongoDB Node.js Driver | לשרת אין תלות ישירה מוצהרת ב־`mongodb`. Mongoose דורש `~6.20.0`. קובץ הנעילה והעץ המותקן מכילים `6.20.0`. הקריאה הישירה מהשרת והקריאה מתוך Mongoose נפתרות לאותו עותק תחת `tamar-server/node_modules/mongodb`. בגרסה זו סף התאימות הוא שרת 4.2 ו־wire version ‏8. [קוד הדרייבר ל־6.20.0](https://raw.githubusercontent.com/mongodb/node-mongodb-native/v6.20.0/src/cmap/wire_protocol/constants.ts) |
| מסד הפיתוח המוגדר | קריאה בלבד מצאה `8.3.11`, ‏FCV ‏`8.3`, ‏wire ‏28 ו־primary של replica set. לא הרצנו עליו בדיקות כתיבה. |
| מסד הבדיקה | MongoDB Community ל־Windows x86_64, ‏`4.2.0`, ‏gitVersion ‏`a4b751dcf51dd249c5865812b390cfd1c0129c30`. נבדקו גם `mongod --version` וגם `buildInfo` מהתהליך שאליו התחבר הדרייבר. WiredTiger, ‏FCV ‏`4.2`, ‏wire ‏8, replica set חדש בעל חבר אחד, פורט זמני ו־dbPath נפרד. SHA-256 של הארכיון תאם למקור. [חתימת הארכיון הרשמי](https://fastdl.mongodb.org/win32/mongodb-win32-x86_64-2012plus-4.2.0.zip.sha256) |
| standalone | בבדיקת ביקורת על 4.2.0 נפתח חיבור, אך כתיבה בעסקה נכשלה בקוד 20 ונשמרו אפס רשומות. תמר זקוק ל־replica set עם primary זמין עבור אישורים, קבלת בקשות ופעולות בין מסדים. כלי הפריסה בודק גם `replicaSet` ב־URI. [עסקאות וטופולוגיה](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/) |

גרסת השרת, FCV, שם הרפליקה, הרשאות היישום וגרסאות החבילות במחשב השני טרם אומתו. הבדיקה הבאה משתמשת במפורש ב־URI מתוך קובץ ההגדרות של אותו שרת ומבצעת פקודות קריאה בלבד. היא אינה מדפיסה את ה־URI. אם החשבון אינו מורשה לקרוא FCV, מתקבל קוד שגיאה ואפשר לבקש ממנהל המסד להריץ `db.adminCommand({ getParameter: 1, featureCompatibilityVersion: 1 })`. כאשר `singleDriver` מחזיר false, יש להשוות את שני העותקים בפלט של npm. קוד תמר מייבא את הדרייבר גם ישירות וגם דרך Mongoose.

```powershell
Set-Location -LiteralPath 'D:\מערכות מידע\תמר\tamar-server'
node --version
npm.cmd ls mongoose mongodb --all
@'
const fs = require('node:fs');
const { createRequire } = require('node:module');
const m = require('mongoose');
const installed = require('dotenv').parse(fs.readFileSync('.env'));
async function inspect() {
  const client = new m.mongo.MongoClient(installed.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const db = client.db('admin');
    const build = await db.command({ buildInfo: 1 });
    const status = await db.command({ isMaster: 1 });
    const driver = createRequire(require.resolve('mongoose'));
    console.log(JSON.stringify({ server: build.version, node: process.version, mongoose: m.version,
      driver: driver('mongodb/package.json').version, directDriver: require('mongodb/package.json').version,
      singleDriver: require.resolve('mongodb/package.json') === driver.resolve('mongodb/package.json'),
      replicaSet: status.setName || null, primary: status.ismaster, wire: status.maxWireVersion }));
    console.log(JSON.stringify((await db.command({ getParameter: 1, featureCompatibilityVersion: 1 })).featureCompatibilityVersion));
  } finally { await client.close(); }
}
inspect().catch(e => { console.error(e.code || e.name); process.exitCode = 1; });
'@ | node -
```

קובצי `package.json` ו־`package-lock.json` לא השתנו. להתקנת תמר שכבר כוללת את עץ התלויות שנבדק אין צורך להעביר חבילות. אם במחשב השני חסרות תלויות, אפשר להעביר ממחשב Windows תואם את עץ `tamar-server/node_modules` המאומת עם אותו lockfile וגרסת Node מתאימה. כדי להריץ את **כל** בדיקות הפיתוח נדרשים גם התלויות לפיתוח וקבצי הבדיקות המשותפים של המאגר.

## ממצאים ותיקונים

הנתיבים בטבלה יחסיים ל־`tamar-server`. קובצי הבדיקה המפורטים בסוף הדוח מאפשרים לחזור על האימות.

| קובץ ופונקציה | הכשל וההשפעה | תיקון | אימות על 4.2.0 ומקור |
|---|---|---|---|
| `src/modules/tickets/boards/services/TicketBoardQueryService.js`, ‏`stateStages` ו־`transferPipeline` | שלוש קריאות `$first` כביטוי למערך שהחזיר `$lookup`. לוחות פניות והעברות נכשלים בזמן פענוח הצינור, גם כשאין התאמות. | `$arrayElemAt` באינדקס אפס. נשמרו סינון החדר והמשתמש, סדר, הצמדה, קטגוריה ומקרה שאין מצב שמור. | הביטוי הישן נדחה בקוד 168. נבדקו חיפוש, שוויון במפתח מיון, דפים נפרדים, ספירה ומצב חסר. `$first` ו־`$last` כמצטברים ב־`$group` נשארו תקינים. [חידושי MongoDB 4.4](https://github.com/mongodb/docs/blob/v4.4/source/release-notes/4.4.txt#L663-L706) |
| `src/modules/analytics/dashboardMetrics.js`, ‏`dashboardMetricExpressions` | ‏`$dateTrunc` נכנס ב־5.0. בדאשבורד המדד ״נפתחו היום״ ודף הפירוט שלו משתמשים באותו ביטוי. | משווים שני תאריכים לפי `%Y-%m-%d` ב־`Asia/Jerusalem` באמצעות `$dateToString`. מסמכי המקור נשארים עם תאריכי BSON. | הביטוי הישן נדחה בקוד 168. נבדקו לפני ואחרי חצות, ימים של 23 ו־25 שעות, `null` ושדה חסר. [תיעוד $dateTrunc](https://www.mongodb.com/docs/manual/reference/operator/aggregation/datetrunc/) |
| `src/modules/analytics/dashboardSource.js`, ‏`sourceStages` | ‏`$lookup` עם `localField`, ‏`foreignField` ו־`pipeline` יחד דורש 5.0. סינון מקור תמר/IT-Zi נכשל בדאשבורד ובדוחות SLA. | חיבור שוויון מקומי לפי `ticketId` באמצעות האינדקס הייחודי הקיים ואז בדיקת `source` במסד. לכל פנייה מתקבלת לכל היותר רשומת מקור אחת. | התחביר הישן נדחה בקוד 9. נבדקו פנייה ידנית, פנייה מקושרת והיעדר קישור, ספירות, פירוט והרשאות חדר. [תחביר $lookup](https://www.mongodb.com/docs/v8.0/reference/operator/aggregation/lookup/#correlated-subqueries-using-concise-syntax) |
| `src/infrastructure/database/distributedAggregate.js`, ‏`plan` | הבונה שמחשב ממוצע משוקלל בין סביבות הזריק `$isNumber` לתוכנית המקומית. פעולת `$avg` עצמה נתמכת. | מונים קלט מספרי בעזרת `$type` ו־`$in` עבור `double/int/long/decimal`. ההפחתה נשארת בשרת Mongo. | הביטוי הישן נדחה בקוד 168. נבדקו סוגי המספרים של BSON ומכנה עם `null`, מחרוזת, מערך ושדה חסר. [חידושי MongoDB 4.4](https://github.com/mongodb/docs/blob/v4.4/source/release-notes/4.4.txt#L663-L706) |
| `src/infrastructure/database/readReplicaStatus.js` והקוראים המפורטים בהמשך | תשעה אתרים הפעילו `hello`. ב־4.2.0 הפקודה נכשלת בקוד 59. היא הגיעה לענף 4.2 רק ב־**4.2.10**. נפגעו bootstrap מקומי, כלי מיגרציה ושדרוג, smoke ובדיקות בעלות על מסד הבדיקה. | פונקציה משותפת קוראת `isMaster` וממפה `ismaster` ל־`isWritablePrimary`. כל קורא ממשיך לאמת את שם הרפליקה, ה־primary ופרטי הבעלות הנדרשים לו. | שוחזר `CommandNotFound`. זיהוי הרפליקה נבדק גם ב־4.2.0 וגם ב־8.3.11. עברו bootstrap, שדרוג אחסון, מיגרציות ו־smoke. [רשומת השינוי של MongoDB](https://jira.mongodb.org/browse/SERVER-49986) |
| `src/infrastructure/database/migrations/environmentDatabase.js`, ‏`inventory` ו־`migrateEnvironmentDatabase` | ‏`listIndexes` ב־4.2.0 מחזיר `ns` בכל מפרט אינדקס. בהעתקת מסד סביבה, שם המסד שבמפרט משתנה, והשוואת המקור והעותק חוסמת את החלפת הניתוב. | מאמתים ש־`ns` שייך לאוסף ולמסד הנקרא, ומשמיטים את המטא־נתון הפיזי רק ממפרט ההעתקה וההשוואה. נשמרים המפתחות, הייחודיות ויתר האפשרויות. | הושוו שני אוספים זהים עם `ns` שונה. מיגרציה למסד בשם עברי עברה עם אימות BSON, אינדקסים, validators והחלפה אטומית של הניתוב. [פלט listIndexes ב־4.2](https://raw.githubusercontent.com/mongodb/docs/v4.2/source/reference/command/listIndexes.txt) |
| `src/modules/settings/models/OrganizationSetting.js`, ‏`src/modules/sla/slaSchemas.js`, והעוזר `src/infrastructure/database/settingsKeyEncoding.js` | ב־`SettingsService.save`, בהכנת שדות IT-Zi וב־`SlaService.activate`, שם אפשרות כמו `$price` הופך למפתח במפת התלויות. ב־4.2.0 הוספה עם מפתח מקונן כזה הצליחה, אך עדכון הערך הקיים נכשל בקוד 52. | המודלים מקודדים בעת כתיבה מפתח המתחיל ב־`$` או בקידומת השמורה `__tamarKey_`. סימון נפרד ברשומה מבדיל בין פורמט חדש לישן. בקריאה מפוענחים השמות ומוסר הסימון לפני החזרה ללקוח. נשמרו עדכוני הגרסה והעסקה המקוריים. | נבדקו רשומות ישנות, התנגשות שמות בקידומת, כתיבה וקריאה ב־HTTP, שמירה מקבילה (200/409), ערך BSON ותחת־שדה שמעדכן IT-Zi. בדיקת SLA הפעילה מדיניות תלויה והחזירה את מועד היעד הצפוי. [מגבלות שמות שדות](https://www.mongodb.com/docs/manual/core/dot-dollar-considerations/) |

הקידוד למפתחות מיוחדים עובר על הערך של הרשומה שנכתבת או על הערך שנקרא מרשומה מסומנת. גודל גוף הגדרות החדר מוגבל בקוד ל־256 KiB. קריאה מרשומה ישנה ללא סימון מדלגת על הפענוח. סינון מקור הפנייה והקיבוץ המקומי מתבצעים ב־MongoDB. בשאילתה החוצה סביבות, היישום ממשיך למזג את תוצאות המחיצות ולבחור את העמוד הגלובלי באמצעות המנגנון הקיים.

במהלך האימות התגלו גם שתי תקלות באתחול ובבידוד הבדיקות. ב־`src/infrastructure/bootstrap/createServiceContainer.js` הקריאה ל־`config.auth.mode` הפילה את כלי IT-Zi שמאתחל שירותים ללא תצורת HTTP. הוחזרה התמיכה בקריאה הזו באמצעות גישה אופציונלית להגדרה. שמונה בדיקות של קטגוריות לוח, מיגרציית OU ומיגרציית IT-Zi עברו בריצה נקייה לאחר השינוי. ב־`scripts/smoke-test.js` תהליך השרת הבן עלול היה לטעון את `.env` של ההתקנה למרות שההורה אימת URI של רפליקה זמנית. ה־smoke מפעיל כעת את העוזר הקיים `tests/helpers/isolatedServer.cjs` עם קובץ הגדרות סינתטי ומבודד. נבדקו התחברות HTTP ו־Socket.IO, תשובות 200/401/403/503 וכיבוי תקין.

## היקף הסקירה

- נסקרו 257 קובצי JavaScript שהיו ב־`src` לפני התיקון, 27 קובצי `scripts`, שלושת כלי הבדיקה בשורש השרת והקוד המשותף שנקרא מהם. המיפוי כלל את `api`, ‏`config`, ‏`infrastructure`, ‏`modules` ו־`shared`. קטלוג המודלים הדינמי ב־`topology.loadModelCatalog` נטען מרשימת קבצים ידועה. נבדקו גם העזרים ב־`scripts/local-auth` המיובאים מהיישום. ארכיוני גיבוי, פלטי בנייה והפרונט אינם חלק מקוד השרת הפעיל.
- נבדקו הנתיבים מ־routes, controllers, middleware ושירותים דרך repositories ו־Mongoose עד שמות האוספים הפיזיים. הסקירה כללה גם `mongoose.mongo`, ייבוא ישיר של `mongodb`, תכנון שאילתות ב־`modelFactory` וב־`distributedAggregate`, לולאות רקע, bootstrap, ‏seed, ‏SLA, דוא״ל, בקשות גישה, דוחות, רשימות משתמשים, שדות דינמיים ו־IT-Zi.
- נבדקו ששת מופעי `$ifNull`, כולם בעלי שני ארגומנטים, ששת בוני `$lookup` ו־11 מופעי `$count` כשלבי צינור. ב־19 אפשרויות `projection` המפורשות בדרייבר נמצאו הכללות והחרגות רגילות. נבדקו גם `select`, מפתחות קיבוץ ומיון דינמיים, שאילתות regex, ‏skip/limit וספירה. ‏`$let` בביטוי ו־`let` בתוך צירוף מתואם משמשים בהקשרים הנתמכים. ‏`allowDiskUse` נמצא על aggregate של תור בקשות הגישה. לא נמצא שימוש ב־Stable API, ב־hint על כתיבות, ב־let כאפשרות פקודה או ב־change streams. [תחביר $ifNull](https://www.mongodb.com/docs/manual/reference/operator/aggregation/ifnull/)
- נבדקו `createIndexes`, ‏`listIndexes`, ‏`createCollection`, ‏`collMod`, ‏validators, פעולות היחיד והאצווה וה־transactions שמשתמשים באותו client בין מסדים. ב־4.2.0 הוכנו פעמיים 29 אוספים עם ה־validators ו־112 מפרטי אינדקס, מלבד `_id` האוטומטי. החלוקה היא 5 אוספים ו־11 אינדקסים למשתמשים, 8 ו־25 לניהול, 16 ו־76 לסביבה. יש 44 אינדקסים ייחודיים, 58 חלקיים ו־3 TTL. מסנני האינדקסים החלקיים הפעילים מבוססים על שוויון, צירוף תנאים ו־`$type`. לא נדרש תיקון במפרטי האינדקסים או ביטול עסקאות.

## בדיקות ותוצאות

**חבילת השרת הסופית עברה במלואה.** כל 153 הקבצים שהחזיר `node scripts/run-tests.js --list` הופעלו, כל אחד פעם אחת, ב־Node ‏20.11.1. בדיקות האינטגרציה פעלו מול MongoDB ‏4.2.0 עם FCV ‏4.2. כל קבוצה השתמשה ב־replica set טרי משלה ו־`--test-concurrency=1`. עברו **1,322 מתוך 1,322**. לא היו כישלונות, דילוגים, ביטולים או בדיקות TODO. כל חמש ההרצות הסתיימו בקוד 0. גיבובי 453 קובצי מקור, סקריפטים ובדיקות שנמדדו נשארו זהים לאורך ההרצה.

| רפליקת בדיקה | קובצי בדיקה | בדיקות שעברו | כישלונות |
|---|---:|---:|---:|
| 1 | 82 | 707 | 0 |
| 2 | 18 | 160 | 0 |
| 3 | 17 | 146 | 0 |
| 4 | 18 | 141 | 0 |
| 5 | 18 | 168 | 0 |

הרצת אבחון מוקדמת מצאה שתי בדיקות Unicode שנעצרו בגלל תצורת האתחול החסרה. היא הוחלפה בהרצה הסופית של כל הקבצים אחרי התיקון. בדיקת הארכיטקטורה עברה עם 259 קובצי מקור, 837 ייבואים יחסיים ו־37 רישומי מודלים.

הקוד שהפיק ה־PS1 בעותק נפרד עבר **6/6** בדיקות תאימות ייעודיות מול 4.2.0. בדיקה נוספת מול replica set מבודד של 8.3.11 עם FCV ‏8.3 על Node ‏24.21.0 עברה ב־5/5 בדיקות התנהגות. המקרה השישי, שמשחזר במכוון שגיאות של 4.2.0, דולג שם כמתוכנן. [פלט הבדיקות וחלוקת הקבצים](../artifacts/mongodb-4.2.0/verification.zip)


| בדיקה ממוקדת | תוצאה שנמדדה |
|---|---|
| לוחות HTTP, השאילתות המתוקנות ואובדן תגובה של IT-Zi, על Node ‏20.11.1 | 10/10 בסבב הראשון. שוחזרו גם ארבעת כשלי הפענוח המקוריים. |
| קבלה ואישור מקבילים ב־IT-Zi, שחזור אחרי כשל, מניעת כפילויות והרשאות לוח | 27/27 על 4.2.0. |
| חיפוש והגבלת משתמשים, סביבות בעברית ודוחות HTTP | 16/16. נבדקו סינון לפני חלוקה לעמודים, סיכום מעבר לגודל עמוד ודחיית גישה לחדר זר. |
| הקמה ושדרוג אחסון / מיגרציה רב־מסדית | 5/5 ו־9/9 בהתאמה. נבדקו הרצה חוזרת ושחזור אחרי העתקה חלקית. |
| דאשבורד HTTP עם נתונים סינתטיים | לפני ההכנסה נספרו 0 פניות. לאחר פנייה ידנית ופניית IT-Zi מאושרת נספרו 2 ובהן 1 מכל מקור. שני עמודי הפירוט החזירו מזהים שונים, ופירוט IT-Zi החזיר את מזהה הפנייה שאושרה. בקשה מחדר זר החזירה 403. |
| חבילה ייעודית ל־Node ‏20.11.1 | 681/681 בריצה ללא מסד. בדיקות החיבור האמיתיות מופיעות בנפרד. |
| בדיקות משותפות בשורש המאגר על Node ‏24.21.0 | 91/95. ארבע בדיקות של המשגר הישן `scripts/dev-tamar.cjs` מצפות למילה `legacy` במקום `old` בהודעת הסירוב. השינוי במשגר קדם למשימה והוא אינו ניגש למסד. |
| סקריפט ההחלה ב־Windows PowerShell ‏5.1.26100.9711 | על עותק נקי מלפני התיקון עברו Plan ללא כתיבה, החלה, הרצה חוזרת ושחזור. כל 23 יעדי החבילה, כולל העוזר שכבר היה תקין, תאמו בית־לבית לקובצי הפיתוח שנבדקו. נבדקו גם עברית, רווחים וסוגריים מרובעים בנתיב, שמירת BOM ו־CRLF, שמירת שינוי מקומי, יצירת עוזר חסר, התנגשות לפני Apply ולפני Restore ונעילת קובץ באמצע כתיבה עם rollback מוצלח. `.env` נשאר זהה. |

בניסוי נוסף עברו החלה ושחזור של קוד מקור מוכר כאשר Node, npm, Git ו־Python לא היו ב־PATH. בעותק מתוך `tamar-server (3).7z` הוחלו כל 23 יעדי החבילה, כולל עוזר שהיה חסר. בהרצה השנייה לא השתנה דבר, והשחזור אומת מול המצב המקורי של כל נתיב. בהתקנה מצומצמת ללא תיקיית בדיקות הושלמו גם התיקיות החסרות. השחזור שמר קובץ מקומי שהתווסף והסיר רק תיקיות חדשות וריקות.

הקבוצות בטבלה חופפות לחבילת השרת, ולכן אין לחבר את המספרים. לא נבדקו במחשב השני הרשאות DDL, ביצועי אמת בעומס, TLS, כשלי רשת בין חברי רפליקה או מעבר primary מרובה חברים.

### שחזור בדיקות האינטגרציה במחשב נוסף

מתוך `tamar-server`, עם `mongod.exe` מקומי בגרסה **4.2.0** ותלויות השרת מותקנות. נדרש עותק של הבינארי רק לבדיקת האינטגרציה המבודדת. הכלי בוחר פורט loopback ו־dbPath חדשים, מאמת PID, נתיב, גרסה ורפליקה, ומנקה את מסד הבדיקה הזמני שלו. פקודת הבדיקה הממוקדת מתאימה גם לעותק שרת שאין לצדו מאגר e2e מלא.

```powershell
$mongod = 'C:\Program Files\MongoDB\Server\4.2\bin\mongod.exe'
node .\scripts\verify-mongodb-4.2.0.js $mongod
# על עותק המאגר המלא עם תלויות הפיתוח
node .\scripts\verify-mongodb-4.2.0.js $mongod -- scripts/run-tests.js
node .\scripts\verify-mongodb-4.2.0.js $mongod -- scripts/smoke-test.js
```

## קבצים ששונו ונוספו

| נתיב ביחס לתיקיית השרת | שינוי ביחס לעותק העבודה בתחילת הסקירה |
|---|---|
| `scripts/bootstrap-local-installation.js` | שונה |
| `scripts/migrate-environment-database.js` | שונה |
| `scripts/smoke-test.js` | שונה |
| `scripts/upgrade-customer-email-storage.js` | שונה |
| `scripts/verify-mongodb-4.2.0.js` | חדש |
| `src/infrastructure/bootstrap/createServiceContainer.js` | שונה |
| `src/infrastructure/database/distributedAggregate.js` | שונה |
| `src/infrastructure/database/migrations/engine.js` | שונה |
| `src/infrastructure/database/migrations/environmentDatabase.js` | שונה |
| `src/infrastructure/database/readReplicaStatus.js` | חדש |
| `src/infrastructure/database/settingsKeyEncoding.js` | חדש |
| `src/modules/analytics/dashboardMetrics.js` | שונה |
| `src/modules/analytics/dashboardSource.js` | שונה |
| `src/modules/settings/models/OrganizationSetting.js` | שונה |
| `src/modules/sla/slaSchemas.js` | שונה |
| `src/modules/tickets/boards/services/TicketBoardQueryService.js` | שונה |
| `tests/customer-notification-storage-review.test.js` | שונה |
| `tests/helpers/testDatabase.js` | שונה |
| `tests/mongodb-4.2-queries.integration.test.cjs` | חדש |
| `tests/multi-db-distributed-aggregate.unit.test.js` | שונה |
| `tests/multi-db-migration.integration.test.js` | שונה |
| `tests/plaintext-personal-number-migration.integration.test.js` | שונה |

קובץ ההחלה בשורש הפרויקט ודוח זה תחת `docs` הם תוצרי המסירה הנוספים. הסקריפט כולל גם את העותק המאומת של `tests/helpers/isolatedServer.cjs` כדי שיוכל להשלים עוזר חסר. קובץ זה כבר היה קיים בעותק הפיתוח.


SHA-256 של קובץ ה־PS1 שנבדק הוא `f6e83b68e898c5b1b3b8907780580ca4611bfd24bac6ce4425b700b07058410b`.
