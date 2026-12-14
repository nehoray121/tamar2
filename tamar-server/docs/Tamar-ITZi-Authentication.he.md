# פריסת גשר ITZ עם שרת תמר עצמאי

התקנת קוד של תמר משתמשת ב־`OVERWRITE.ps1` שבתיקיית המוצר. עדכון קוד שוטף שומר את תצורת הגשר, קובץ המיפוי, קובץ האמון, התעודה, תיקיית Nonce וקובצי IIS של היעד. אם הגדרות ITZ חסרות או אינן תקינות, הגשר נסגר לבקשות אינטגרציה ותמר הרגילה ממשיכה לפעול.

## פריסת גשר חדשה או תיקון תשתית מאושר

השתמשו ב־Windows PowerShell ‏5.1 ב־64 סיביות כמנהל. נדרשים IIS, URL Rewrite, iisnode, Windows Authentication ו־.NET Framework 4, כולם קיימים ביעד מראש. צריך יישום IIS המצביע על הנתיב הפיזי של `tamar-server`, עם `web.config` קיים ו־pool ייעודי. השתמשו בשם האתר, בנתיב היישום, ב־SID של קבוצת AD ובמזהה החיבור הפעיל שכבר אושרו בארגון. שמרו את מדיניות האימות הארגונית, כולל NTLM. ודאו SPN, תעודה ותצורת Kerberos מול מנהל התשתית.

מתוך `tamar-server`, בסביבת קבלה מאושרת, הריצו תחילה:

```powershell
$params = @{
    ServerPath = (Get-Location).Path
    SiteName = '<IIS site>'
    ApplicationPath = '/'
    AllowedWindowsGroupSid = '<approved group SID>'
    ConnectionId = '<existing connection id>'
}
.\deployment\itzi-iis\Configure-Tamar-ITZi-IIS.ps1 @params -CheckOnly
```

התקנת גשר מאושרת בחלון תחזוקה משתמשת באותה הפקודה ללא `-CheckOnly`. הכלי מגבה את הקבצים שהתקנת הגשר משנה תחת `%ProgramData%\Tamar\ITZi-Authentication`, מקמפל את המודול מהמקור שבתיקיית הפריסה ומגדיר את נתיבי ITZ. לאחר שינוי תשתית בדקו את היישום, את השכתוב, ואת החשבון שמפעיל את ה־pool. לשחזור תשתית השתמשו ב־`Configure-Tamar-ITZi-IIS.ps1 -ServerPath <path> -RestoreBackup <backup-directory>`. לשחזור קוד המוצר השתמשו בגיבוי הנפרד של `OVERWRITE.ps1`.

## מיפוי חשבונות ובדיקות יעד

הכלי `Publish-Tamar-ITZi-WindowsDirectory.ps1` דורש קובץ מיפוי שעבר אישור, SHA-256 של הקובץ המוצע, ו־SHA-256 של הקובץ הקיים. הריצו `Get-Help` או `Get-Command` עם נתיב הכלי כדי לקבל את הפרמטרים. קובץ המיפוי מכיל נתונים ארגוניים. הכינו אותו ושמרו אותו בסביבה מוגנת.

בדקו קריאת ITZ ראשונה ללא אישורי Windows, ואז דרך אותו אתר HTTPS עם החשבון המורשה, באמצעות `Test-Tamar-ITZi-Connection.ps1`. בדקו בנפרד משתמש מחוץ לקבוצה, פנייה סינתטית, ניסיון חוזר עם אותו מזהה ואותו גוף, בידוד בין סביבות, והתנהגות תמר הרגילה לפני ואחרי הקריאות. בדיקות כתיבה מבצעים רק בסביבת קבלה עם נתונים סינתטיים. לאבחון בצעו התאמה בין מועד, מזהה בקשה וקוד תגובה של IIS ושל Node. הימנעו מרישום פרטי זיהוי, אישורים או תוכן פנייה.

החוזה ונתיבי האינטגרציה זמינים ב־[OpenAPI](itzi-openapi.json). תרחיש אמיתי של IIS ו־Kerberos מחייב גישה לסביבת היעד.
