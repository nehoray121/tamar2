# חיבור ITZ לתמר — Windows Negotiate בלבד

עדכון 05.11.2026 לפי ההבהרה האחרונה. מסמך זה מחליף את הוראות ההתקנה הקודמות שהמירו Windows למפתח אינטגרציה.

## המימוש

ITZ שולחת את הזדהות Windows הקיימת שלה. IIS מאמת Negotiate/Kerberos ואת קבוצת החיבור שהוגדרה. אין הנפקת אסימון לתוכנת ITZ, אין מפתח `itzi_` בתחנות או בגשר, ואין מסלול Bearer חלופי. גם מפתח ישן שהיה תקף אינו מתקבל בנתיבי האינטגרציה.

פרטי הפונה נשמרים מהשדות הקיימים `requester.claimedPersonalNumber`, `displayName`, `phone`. אין דרישת משתמש תואם בתמר, אין מיפוי חשבון Windows לפונה, אין חיפוש AD לקביעת קוד הפונה, ואין יצירת משתמש. זהות Windows של החיבור אינה מחליפה את נתוני הפונה ואינה מקנה לו גישה לממשק תמר או ל־`/me`.

Node אינו סומך על כותרת שם משתמש שהלקוח יכול לזייף. אחרי אימות Windows, גשר IIS מוחק כותרות הוכחה שהגיעו מהלקוח ומצרף חתימת שרת המכסה את המתודה, הנתיב, מזהה מדיניות החיבור, SID החיבור, זמן, nonce, SHA-256 של הבתים המקוריים ו־Idempotency-Key. Node בודק את החתימה מול מפתח ציבורי שהותקן מקומית, חלון של 30 שניות ו־nonce שלא שומש. ITZ אינה מייצרת או מקבלת חתימה זו. מפתח החתימה הפרטי נוצר אוטומטית בשרת, מוצפן DPAPI ומוגבל ב־ACL; זהו מנגנון אמון פנימי בין IIS ל־Node, ללא הגדרת סוד ב־ITZ.

רשומת החיבור הקיימת נשמרת כמדיניות הרשאות: `active`, `scopes`, `environmentIds` ו־`version`, וכן מזהה קבוע לקישור בקשות. תוקף המפתח הישן ו־credentialHash אינם משתתפים באימות Windows. יצירת מדיניות חדשה מחזירה רק פרטי מדיניות ומזהה; פעולות הנפקה/החלפה/חידוש מפתח בוטלו. השדה ההיסטורי במסד נשמר לצורך תאימות לסכמה ולאינדקס הקיימים, ובמדיניות חדשה מקבל hash של מזהה ציבורי — ללא יצירת סוד וללא מיגרציה.

נשמרו `schemaVersion: 2`, נתיבי Intake, קוד `ou` כמחרוזת, הרשאות הסביבות, PENDING ואישור אנושי, עדיפות LOW לפנייה שנוצרת, ו־replay לפי אותו חיבור + externalRequestId. הגוף המוקפא אינו נערך. בעת ניסיון HTTP חוזר IIS מייצר הוכחת חיבור חדשה; מזהי הבקשה והגוף ב־ITZ נשארים המקוריים.

נתיבי ITZ החיצוניים הפעילים הם POST Intake ושני נתיבי GET receipt. מסלולי מקצוען, דוחות, קטלוג ו־`/me` אינם נפתחים באמצעות Windows או נתוני הגוף; הם מושהים עד להגדרת הפרוטוקול שלהם. לא נשאר בהם מסלול Bearer עוקף. ה־API הפנימי של תמר, האימות הרגיל והרשאות האישור נשארו נפרדים.

## IIS והיקף ההגדרה

הסקריפט מוסיף כלל rewrite ראשון עבור `api/integrations/itzi/v2` אל `itzi-windows-entry/server.js`. ה־virtual directory הזה מצביע לאותה תיקיית `src` ולאותו קובץ `server.js` פיזי. iisnode מזהה את היישום לפי הנתיב הפיזי. כללי תמר הרגילים נשמרים.

Windows Authentication מופעל ו־Anonymous כבוי **במרחב ITZ וביעד השכתוב הייעודי בלבד**. הגדרת האימות של אתר/יישום תמר הרגיל אינה מוחלפת. נדרש pool ייעודי ב־Integrated/CLR v4, תהליך worker אחד ו־nodeProcessCountPerApplication=1. המודול המנוהל פועל רק במרחב נתיבי ITZ. קוד הפונה אינו חלק מבדיקת החברות בקבוצה.

הגשר קורא את גוף הבקשה לצורך החתימה ומחזיר את אותם בתים ל־iisnode באמצעות `InsertEntityBody()`. יש לבדוק בשרת היעד שגם לאחר השכתוב והמעבר ממודול מנוהל ל־iisnode הגוף, הנתיב והכותרות מגיעים כפי שנשלחו.

## התקנה ללא הורדות

השתמשו ב־`Repair-Tamar-ITZi-Authentication.ps1` המעודכן, ולא בעותק מהתשובה הקודמת. הקובץ עצמאי וכולל את קובצי המקור, התיעוד והבדיקות. ברירת המחדל מעדכנת מקור בלבד; `-ConfigureIis` מגדיר גם את IIS בשרת היעד. נדרש Node קיים לבדיקת תחביר. אין npm install, גישה לאינטרנט, שינוי ENV, שינוי משתמשים או שינוי מסד אוטומטי.

המתקין תומך ב־Windows PowerShell 5.1 וב־PowerShell 7, ב־64 ביט. מתוך PS7 ניהול IIS רץ ב־Windows PowerShell המובנה בחלון מוסתר, עם פרמטרים ציבוריים בלבד. המקור מוחל רק על hash מוכר; שינויים אחרים נשמרים ומדווחים כ־CONFLICT. נתמכות גרסת P0 שנבדקה וגם גרסת תיקון האימות הקודמת — אין צורך להתקין קודם את גשר האימות הקודם. השחזור מחזיר את הבתים שהיו בפועל לפני ההתקנה. אין להכריח דריסה של גרסת שרת אחרת.

1. שמרו את מזהה **מדיניות החיבור הקיימת** מתמר, את קבוצת ה־AD המורשית לפי SID, ואת שם אתר IIS. את המדיניות אפשר לראות דרך `GET /api/itzi/environments/{environmentId}/clients` בהרשאת מנהל־על קיימת. אין להפיק מפתח. אם זו התקנה ראשונה, `POST /api/itzi/clients` עם `name`, `environmentIds`, `scopes` יוצר מדיניות בלבד.
2. ודאו `ITZI_ENABLED=true`, חיבור פעיל עם `intake:write` ו־`intake:read`, וסביבות `ou` מורשות וממופות. אין להוסיף הרשאות אוטומטית. קוד מורשה בלי יעד יישאר `PENDING + NEEDS_CONFIGURATION`.
3. נדרשים IIS, iisnode, URL Rewrite, Windows Authentication ו־.NET Framework 4 מותקנים, HTTPS ותעודה תקפה. אין התקנת רכיבים מהאינטרנט. הסקריפט מסרב ל־Shared Configuration ול־pool משותף.
4. בדקו SPN מסוג `HTTP/<FQDN>` בהתאם לחשבון השירות, kernel mode ו־useAppPoolCredentials. אין ניחוש/שינוי SPN אוטומטי. החיבור משתמש ב־Negotiate עם Kerberos; NTLM אינו מסלול נוסף במימוש זה.
5. בזמן חלון התחזוקה הוציאו את תמר מתעבורה, הריצו בדיקה ואז התקנה, והפעילו מחדש את תהליך Node בתהליך הפריסה הרגיל. שינוי תצורת IIS עשוי למחזר את היישום; אין `iisreset` לכל השרת. אין שינוי frontend המחייב build.

```powershell
.\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\Tamar' -CheckOnly

.\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\Tamar' -ConfigureIis `
  -SiteName 'Tamar' -ApplicationPath '/' `
  -AllowedWindowsGroupSid 'S-1-5-21-111-222-333-444' `
  -ConnectionId '0123456789abcdef01234567'
```

החליפו את ערכי הדוגמה בערכים האמיתיים. ConnectionId הוא מזהה מדיניות פנימי, אינו קוד הפונה, אינו `ou` ואינו סוד. **שמרו את אותו מזהה חיבור** כדי שהבקשות הקיימות יהיו באותו תחום replay ו־receipt. אין לבקש מ־ITZ לשנות externalRequestId או ליצור מזהים חדשים.

גיבוי המקור ולוג/JSON נשמרים תחת TamarPath. גיבוי IIS וקובץ החתימה המוצפן נשמרים תחת `%ProgramData%\Tamar\ITZi-Authentication\backup-*` בהרשאות מוגבלות. המפתח הציבורי נכתב אל `tamar-server\itzi-iis-public.json`. הגשר נועל את מפתח החתימה הפרטי ל־SYSTEM, Administrators ו־SID של pool לקריאה בלבד. חידוש התקנת הגשר מייצר זוג חתימה חדש; מבצעים זאת בחלון תחזוקה.

## ITZ ובדיקת יעד

ITZ נשארת במצב `windows`, עם `HttpWebRequest.UseDefaultCredentials`, מול כתובת HTTPS האמיתית עד לפני `/api`. אין מצב מעבר `auto` נדרש, אין התקנת מפתח ואין `/api/auth/me` לצורך אישור הפונה. בקשות ממתינות נשלחות שוב באותם בתים ועם אותם מזהים.

בדיקת קריאה ללא יצירת פנייה:

```powershell
$probe='C:\Tamar\deployment\itzi-iis\Test-Tamar-ITZi-Connection.ps1'
& $probe -BaseUrl 'https://tamar.example.org' -Authentication None
& $probe -BaseUrl 'https://tamar.example.org' -Authentication Windows
```

הבדיקה הראשונה אמורה לקבל 401/Negotiate; השנייה, אם החיבור מורשה לקריאה, אמורה להגיע ל־Node ולקבל 404 עבור מזהה receipt לא קיים. זה אינו מוכיח קליטת POST. הכלי אינו עוקב אחרי redirects ואינו עוקף אימות תעודה.

לבדיקת הקבלה המרכזית, הפעילו ITZ ללא מפתח עם פונה תקין שאינו במסד תמר: 201, PENDING ונתונים שמורים; שליחה חוזרת זהה: 200 ואותו intakeRequestId. אפשר להשתמש בכלי עם `-FrozenBodyPath 'C:\Private\original-request.json'` — זה מבצע POST אמיתי של הבתים המקוריים עם המזהה המקורי. אין לשתף את קובץ הפונה ביומן האבחון.

בדקו גם קוד לא תקין → 422; משתמש חיבור מחוץ לקבוצה/ללא אימות → 401/403; קוד `ou` זר → 403; חיבור מבוטל → 403 גם ב־replay; receipt של חיבור אחר אינו נחשף; התחברות רגילה לתמר ואישור בקשה ממשיכים לעבוד. בדקו שהבקשה דרך IIS מכילה את אותם בתים ושאין worker נוסף שנוצר בגלל alias. כאשר תמר מותקנת בנתיב יישום ולא בשורש האתר, יש לאמת גם את נתיב הבקשה המקורי לאחר rewrite.

## אבחון והיקף הבדיקה בפועל

הצילום הקודם והחוזה תיארו Windows, בעוד הקוד הקודם דרש Bearer; אי־התאמה זו הוסרה. מקור ה־401 המסוים שבצילום עדיין לא הוכח: לא זמינים כתובת IIS, לוגים ארגוניים או שרת IIS מקומי. בהגדרות המקומיות נמצאה רק כתובת loopback. אין טענה שהגשר נפרס או שה־handshake הארגוני הצליח.

`X-Tamar-ITZi-Layer: node` מציין הגעה ל־Node; `iis-bridge` מציין דחייה במודול. `X-Tamar-ITZi-Gateway: iis-windows` מציין מעבר בגשר. 401 ללא סמנים דורש התאמה ללוגי IIS/שכבת הביניים; כותרת Server לבדה אינה הוכחה. 401 ראשוני במהלך Negotiate עשוי להיות challenge תקין — בודקים את התגובה הסופית.

אוספים רק תאריך/שעה UTC, method, uri-stem, sc-status, sc-substatus, sc-win32-status, time-taken ו־request ID רלוונטי. אין להדפיס Authorization, כרטיס Windows, כותרות חתימה, גוף בקשה, שמות או טלפונים. הסקריפט והכלי אינם מדפיסים סודות או תוכן פונים.

**מקומית:**

| בדיקה | תוצאה |
| --- | --- |
| HTTP ומסד Mongo מבודד | 9/9; פונה שאינו קיים → 201/PENDING, replay → 200, שמירת פרטים, אישור וללא יצירת משתמש; ולידציה, הרשאות OU/receipt, דחיית Bearer וזיופים, rate limit וביטול חיבור |
| חוזה ואימות תמר הרגיל | 50/50 בדיקות יחידה |
| דפדפן Edge מול היישום | 1/1; קוד, שם וטלפון מופיעים במסך האישור; צילום שמור |
| מודול C# בקומפילציה מקומית | 18/18 בדיקות מדיניות; התאמת הבתים בעברית ואימות חתימת C# ב־Node עברו |
| מתקין מקור ושחזור | 24/24: שישה תרחישים, שתי גרסאות PowerShell, ושתי גרסאות מקור נתמכות |
| שינוי XML של web.config | עבר ב־PS5.1 וב־PS7; האימות וכללי תמר הרגילים נשמרים, והתקנה חוזרת אינה מכפילה כללים |
| העברת הפקודה מ־PS7 ל־PS5.1 | עברה עם נתיב/שם בעברית ופרמטרים ציבוריים, ללא IIS |

תרחישי המתקין: CheckOnly ללא שינוי מקור, התקנה מלאה, התקנה חוזרת, שחזור, סירוב לדרוס שינוי לא מוכר ו־rollback לאחר כשל כתיבה. גרסאות המעטפת שנבדקו: Windows PowerShell 5.1.26100.9711 ו־PowerShell 7.6.9. בדיקות HTTP משתמשות בהוכחת IIS סינתטית, ולא ב־Kerberos. בדיקת הדפדפן כוללת התחברות מנהל תמר רגילה; קריאת `/api/auth/me` שם אינה חלק מקליטת הפונה מ־ITZ. אין גישה למסד הארגוני, והמסדים המבודדים הופסקו בסיום.

התוצאות, צילום הדפדפן, מניפסט הקבצים ו־SHA-256 של המתקין נמצאים תחת `artifacts/itzi-windows-only`, ובפרט `verification-summary.json`. ההרצות שנכשלו במהלך הפיתוח נשמרו בנפרד מההרצות הסופיות; הרצת הדפדפן הראשונה לא השלימה טעינת מסך בזמן, והרצה חוזרת עם אבחון עברה. משאבי גופן חיצוניים נחסמו במכוון בבדיקה המקומית.

**בשרת היעד:** עדיין נדרשים handshake Windows אמיתי, קבוצה/SPN, ACL/DPAPI תחת זהות ה־pool, מעבר הגוף דרך InsertEntityBody ו־iisnode, בדיקות rewrite והבדיקות החיוביות/שליליות לעיל. אין להסיק מבדיקות Node שהגדרת IIS הוכחה.

## שחזור וקבצים

משחזרים IIS לפני המקור. אם תצורת IIS השתנתה מאז ההתקנה, השחזור מסרב לדרוס אותה ויש לבצע השוואה ושחזור ממוקד:

```powershell
.\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\Tamar' `
  -RestoreIisBackup 'C:\ProgramData\Tamar\ITZi-Authentication\backup-RUNID'
.\Repair-Tamar-ITZi-Authentication.ps1 -TamarPath 'C:\Tamar' `
  -RestoreBackup 'C:\Tamar\.tamar-itzi-authentication-backup-RUNID'
```

המתקין כולל 21 קבצים; ה־hash של כל קובץ מופיע ב־`artifacts/itzi-windows-only/installation-manifest.json`:

```text
tamar-server/src/app.js
tamar-server/src/api/routes/index.js
tamar-server/src/modules/itzi/ItziService.js
tamar-server/src/modules/itzi/http/windowsConnection.js
tamar-server/src/modules/itzi/http/itzi.routes.js
tamar-server/src/modules/itzi/http/externalErrorHandler.js
tamar-server/scripts/write-itzi-openapi.js
tamar-server/scripts/itzi-authentication-openapi.js
docs/itzi-openapi.json
deployment/itzi-iis/TamarItziAuthenticationModule.cs
deployment/itzi-iis/Configure-Tamar-ITZi-IIS.ps1
deployment/itzi-iis/Test-Tamar-ITZi-Connection.ps1
tamar-server/tests/itzi-authentication.integration.test.cjs
tamar-server/tests/itzi-windows-contract.unit.test.cjs
deployment/itzi-iis/AuthenticationPolicyTests.cs
e2e/itzi/run-authentication-browser.cjs
e2e/itzi/fixture.cjs
e2e/itzi/windows-fixture.cjs
e2e/itzi/acceptance-browser-runtime.cjs
docs/Tamar_Contract_Support_v2.1.md
docs/Tamar-ITZi-Authentication.he.md
```

כלי האריזה והאימות עודכנו ב־`scripts/package-itzi-authentication.cjs`, `scripts/test-itzi-authentication-installer.cjs`, `scripts/test-itzi-authentication-host.ps1`, ונוסף `scripts/test-itzi-windows-rewrite.ps1`. המתקין העצמאי נוצר מחדש בשורש: `Repair-Tamar-ITZi-Authentication.ps1`. קובצי המשתמש ב־Downloads לא שונו. מחולל החוזה הקודם הוסר כדי שלא יחזיר הוראות אימות מיושנות. בדיקות ישנות שציפו להנפקת מפתח או לגישת Bearer אינן חוזה הקבלה של המסלול החדש.

פער נפרד: בחוזה הישן צוינו גבולות רחבים יותר לקוד הפונה ולטלפון. לפי הדרישה לשמר את כללי התקינות הקיימים, נשמרו במימוש הגבולות הקיימים של תמר והם מפורטים בחוזה המעודכן. הרחבתם, קטלוג הסביבות/החדרים ורשימת פניות המשתמש אינם כלולים בתיקון האימות.

מקורות התשתית: [שלבי URL Rewrite](https://learn.microsoft.com/en-us/iis/extensions/url-rewrite-module/url-rewrite-module-configuration-reference), [החזרת גוף הבקשה ל־IIS](https://learn.microsoft.com/en-us/dotnet/api/system.web.httprequest.insertentitybody?view=netframework-4.8.1), [זיהוי יישום iisnode לפי נתיב הקובץ הפיזי](https://github.com/Azure/iisnode/blob/master/src/iisnode/cnodeapplicationmanager.cpp). אלה תומכים בתכנון; בדיקת הפריסה הארגונית עדיין נדרשת.
