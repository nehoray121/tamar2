# אימות IIS ו־Active Directory עבור IT-Zi

הבדיקות מיועדות למנהל IIS ו־AD, באתר ניסוי ארגוני שמייצג את ההתקנה בפועל. התיקון הנוכחי משאיר את שער החתימה פעיל. הפקודות כאן קוראות תצורה בלבד. יש לתעד תוצאות ללא אסימונים, ערכי proof, כותרות מקור, סודות או שמות חשבון.

## 1. אימות התצורה האפקטיבית

1. ב־IIS Manager בחרו את יישום השרת של תמר. חזרו על הבדיקה בנתיב `api/integrations/itzi/v2` וביעד ה־Rewrite שלו בפועל. נדרש Windows Authentication פעיל ו־Anonymous Authentication כבוי לכל נתיב שיכול להגיע לנתיבי IT-Zi. תעדו את הקדימות של Negotiate ו־NTLM ואת מצב Extended Protection. בדקו binding של HTTPS, תעודה תקפה לפי כתובת הלקוח, והגדרות kernel mode, ‏App Pool ו־SPN בהתאם לחשבון השירות. אין לשנות ספקים או SPN משותפים ליישום תמר הרגיל על סמך הבדיקה בלבד. [IIS Windows Authentication](https://learn.microsoft.com/en-us/iis/configuration/system.webserver/security/authentication/windowsauthentication/) · [Extended Protection](https://learn.microsoft.com/en-us/iis/configuration/system.webserver/security/authentication/windowsauthentication/extendedprotection/)
2. ב־Configuration Editor בדקו את `system.webServer/security/authorization`. מסלול IT-Zi צריך להיות מוגבל לקבוצות ארגוניות מפורשות גם אחרי Rewrite. בדקו את כללי הירושה והברירות. חיבור פעיל ב־Tamar, scopes וקבוצות או תפקידי חדר נבדקים בנפרד ביישום. [IIS URL Authorization](https://learn.microsoft.com/en-us/iis/configuration/system.webserver/security/authorization/)
3. במיפוי ה־handler של iisnode בדקו את `promoteServerVars`, לרבות override של `iisnode.yml`. היעד הרצוי למשתני הזהות הוא `AUTH_USER,LOGON_USER,AUTH_TYPE`. בדקו ב־IIS שהכותרות השמורות נחסמות לפני ה־Rewrite או הקידום, כולל מופעים ריקים, כפולים ואיות באותיות שונות. הגבלת אורך בלבד מצריכה אימות נפרד של מקרה הערך הריק. בדקו ש־Rewrite חל לפני נתיבי ברירת המחדל, ושנתיב ה־handler, Virtual Directory, כלל Rewrite אחר, binding נוסף או כתובת ישירה אינם מאפשרים להגיע לאותו יעד במדיניות חלשה יותר. עיינו בכלל שמזריק הוכחה, אם קיים, במסוף מקומי בלבד. [IIS Request Filtering](https://learn.microsoft.com/en-us/iis/configuration/system.webserver/security/requestfiltering/) · [IIS URL Rewrite](https://learn.microsoft.com/en-us/iis/extensions/url-rewrite-module/url-rewrite-module-configuration-reference)

דוגמה לבדיקה מקומית ב־Windows PowerShell 5.1. החליפו את שם היישום ויעד ה־Rewrite לפי המיפוי שמצאתם. שימרו את הפלט אצל מנהל השרת.

```powershell
$appCmd = Join-Path $env:windir 'System32\inetsrv\appcmd.exe'
$apiConfigPath = 'Tamar/api/integrations/itzi/v2'
$rewriteConfigPath = 'Tamar/replace-with-actual-rewrite-target'
$sections = @(
    'system.webServer/security/authentication/windowsAuthentication',
    'system.webServer/security/authentication/anonymousAuthentication',
    'system.webServer/security/authorization',
    'system.webServer/security/requestFiltering',
    'system.webServer/security/access'
)
foreach ($location in @($apiConfigPath, $rewriteConfigPath)) {
    foreach ($section in $sections) {
        & $appCmd list config $location "/section:$section"
        if ($LASTEXITCODE -ne 0) { throw "Could not read $section from $location" }
    }
}
```

## 2. בידוד IIS ו־Node

- במופע הניסוי בדקו את קובץ האתחול שמופעל בפועל ואת יעד `server.listen`. תהליך iisnode צריך לקבל `process.env.PORT` בירושה ולהאזין ל־named pipe המתאים. תעדו רק את סוג המאזין. לפי PID של Node, בדקו באמצעות `Get-NetTCPConnection -State Listen -OwningProcess <PID>` שאין מאזין TCP עבור האינטגרציה. ודאו שהבדיקה נעשית לאחר HTTPS תקין שעובר דרך היישום. פעולה על העותק המקומי של `server.js` אינה מאמתת את מה שמותקן בשרת.
- בדקו את ה־DACL האפקטיבי על ה־pipe הפעיל בכל worker. מנהל Windows יכול להשתמש בכלי הארגוני המאושר לקריאת security descriptor דרך Windows API. ודאו שחשבון שאינו מורשה, לרבות pool אחר או כניסה מקומית רגילה, אינו יכול להתחבר ל־pipe ולכתוב אליו. בדקו גם גישה מרחוק לפי מדיניות SMB וחומת האש. שם pipe בצורת GUID וסגירת מאזין TCP אינם מחליפים בדיקת הרשאות. בדקו הרשאות קריאה וכתיבה לקוד ולתצורה של היישום, במיוחד לכללי הזרקת זהות ולקובצי אמון. [הרשאות Windows named pipe](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights) · [מימוש pipe ב־libuv](https://github.com/libuv/libuv/blob/v1.46.0/src/win/pipe.c#L486)
- אשרו שהלוגים, Failed Request Tracing וכלי Proxy אינם מקליטים כותרות אימות וערכי הוכחה. תעדו קוד HTTP, תת־סטטוס IIS, קוד אפליקציה ו־Request ID. כאשר יש מענה מתמר, `X-Tamar-ITZi-Layer: node` מציין שהבקשה הגיעה לשכבה זו. `stage=proof_headers` מסביר שהשער הגיע לבדיקת ההוכחה ולא מצא את כל רכיביה.

## 3. מה דרוש לשער עתידי ללא DLL חדש

1. בדיקה חיובית מול Windows אמיתי ובדיקה של דחייה בכל אחד מהתוואים החלופיים. בדיקת זכאות לפי קבוצת AD צריכה לחול על האינטגרציה בלבד.
2. מקור מאושר ל־SID הקשור ישירות לזהות שאומתה בבקשה, כדי לשמר את מפתחות הבעלות הקיימים. `AUTH_USER` מספק שם חשבון, ו־`objectSid` מחיפוש לפי שם מספק את ה־SID של רשומת הספרייה הנוכחית. ניתן לבדוק אם תשתית ארגונית קיימת יכולה למסור את ה־SID דרך ערוץ מוגן ולספק הוכחה שנקשרת לבקשה. מסלול אחר ידרוש החלטת אבטחה מפורשת על מדיניות שמות יציבים, בידוד והגנת Replay חלופית, ואימותם בסביבת הארגון.
3. בדיקת קריאה ל־AD תחת חשבון ה־App Pool או זהות השירות המאושרת. בצעו התאמה ל־SID המקורי של חשבון בדיקה ותיק, ובדקו גם חשבון עם אותיות ואפסים, קבוצות מקוננות, חשבון מושבת, הסרת קבוצה וניתוק מה־DC. אם מוסיפים Cache לאחר אישור הפתרון, הריצו את אותם תרחישים לפני פקיעה, אחרי פקיעה ובפעולת כתיבה שדורשת רענון.

## 4. בדיקות קבלה באתר הניסוי

| תרחיש | עדות נדרשת |
| --- | --- |
| Windows ללא אישורים, NTLM ו־Negotiate | דחייה ממחשב ללא אישורים. הצלחה מכל ספק בנפרד ממחשב דומיין. השתמשו באתרי בדיקה עם ספקים מבודדים או באימות האירוע בפועל. תשובת `WWW-Authenticate` מציינת את האתגר ואינה מזהה את הספק שהצליח. |
| סינון זהות וסודות | בקשות בדיקה עם כותרות שמורות סינתטיות שמגיעות מהלקוח נבלמות בסינון. כללו ערך ריק, מופע כפול, ושם בכמה וריאציות case. רשמו תוצאה בלבד. בקשה אנונימית ו־Bearer של תמר אינם מעניקים גישה. |
| מסלולים חלופיים | גישת HTTP ישירה ל־Node מהשרת ומתחנת בדיקה חסומה. בקשות ליעד Rewrite ישיר, לכתובת חלופית או לתוואי שגוי אינן זוכות לטיפול עסקי. |
| בעלות, קבוצה וביטול | חשבון מורשה קורא את הקבלות שקושרו ל־SID שלו לפני העדכון. חשבון אחר מקבל 404 במבחן בעלות, וחשבון דומיין מחוץ לקבוצה מקבל דחייה. ודאו שהשבתת חשבון ושינוי זכויות נכנסים לתוקף לפי מדיניות הארגון. |
| קליטה מהלקוח | ב־Support במצב Windows שלחו פנייה סינתטית עם OU מאושר. בדקו 201, אחר כך 200 לאותו גוף ומפתח ו־409 לגוף שונה באותו מפתח. חזרו עם OU שמתחיל באפס, OU חסר או לא ממופה ופונה שאין לו משתמש תמר. לאחר אישור פנימי בדקו מצב ומספר פנייה. |
| קטלוג ותפעול | Director עם הרשאה קורא קטלוג. ב־Operations בדקו חדרים, פניות פתוחות, חברי חדר כמנהל, משיכה כפולה במקביל, הקצאה ועדכון וסגירה. חזרו כמפעיל מחוץ לחדר וכמשתמש שאינו מוקצה. השתמשו גם בטכנאי עם מזהה אלפאנומרי כשהמדיניות אינה מצמצמת לספרות. |
| ניסיונות חוזרים ו־OPTIONS | בדקו שידור חוזר של פנייה, עבודה עם אותו `updateId`, שינוי תוכן באותו מפתח, סגירה כפולה ובידוד Replay בין workers. ‏IT-Zi משתמש ב־HttpWebRequest ואינו תלוי ב־CORS preflight. ודאו ש־OPTIONS אינה עוקפת אימות או מפעילה כתיבה. |
| התחברות תמר | בדקו ממשתמש תמר קיים את ה־SSO שכבר פועל, חידוש ושמירת JWT, גלישה ורענון, ופתיחה מחדש של Socket.IO. בדקו גם נתיבים רגילים ב־LOCAL. |

העברת קובצי תיקון תלויה בהכרעת האבטחה על מסלול IIS–Node. בבדיקה קריאה אין צורך ב־Recycle, Restart או Build. אם יוחל קוד Node לאחר אישור, נדרש לטעון אותו מחדש בשירות שמפעיל את היישום, בדרך כלל Recycle ל־App Pool המארח את iisnode. שינויי JavaScript אלה אינם דורשים בניית Frontend או התקנת חבילות.
