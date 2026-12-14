# פריסת Windows Authentication בתמר

## תנאי פתיחה

סטטוס הפריסה לייצור הוא **NO-GO** עד שקבלה בסביבת IIS, ‏AD ו־SharePoint הארגונית תושלם עם שני חשבונות שונים והרשאות שונות. את ההתקנה הראשונה יש לבצע בסביבת בדיקה מאושרת ובחלון תחזוקה.

שרת תמר צריך להיות יישום השורש באתר IIS ייעודי, על HTTPS, עם מיפוי פיזי לתיקיית `tamar-server`. פרונט SharePoint יכול להישאר באתר הקיים. הכינו עותק של החבילה וה־SHA-256 שלה, Node.js ‏20.11.1 ותלויות קיימות של תמר. אין שלב הורדה במתקין. בניית הפרונט משתמשת ב־`node_modules` שכבר הוכנה מה־lockfile הקיים.

## 1. זיהוי סביבת IIS

ב־Windows PowerShell מוגבה הריצו את בדיקות הקריאה הבאות. החליפו את הערכים בסוגריים זוויתיים בערכים בפועל.

```powershell
Get-WindowsFeature Web-Windows-Auth, Web-Asp-Net45
$appcmd = "$env:windir\System32\inetsrv\appcmd.exe"
$site = '<Tamar site name>'
$pool = '<Tamar application pool>'
& $appcmd list app "$site/"
& $appcmd list vdir "$site/"
& $appcmd list module "/app.name:$site/"
& $appcmd list apppool $pool
& 'C:\Path\To\node.exe' --version
```

ב־Windows Client ניתן לבדוק `Get-WindowsOptionalFeature -Online -FeatureName IIS-WindowsAuthentication`. בדקו שה־Role Service של Windows Authentication, ‏ASP.NET ‏4.x, ‏URL Rewrite, ‏iisnode ו־IIS CORS Module רשומים וזמינים לאתר. כאשר חסר רכיב, צוות IIS מתקין אותו ממדיה ארגונית מאושרת. CORS Module עונה ל־preflight לפני האימות של Windows, וכך רק OPTIONS יכול להיענות בלי זהות. [תיעוד IIS CORS](https://learn.microsoft.com/en-us/iis/extensions/cors-module/cors-module-configuration-reference)

בדקו שה־pool מוקדש לתמר, במצב Integrated, עם CLR ‏`v4.0`, ‏worker יחיד וזהות שירות דומיינית לקריאה מ־AD, למשל gMSA לפי נוהלי הארגון. ביישום ודאו `aspNetImpersonation=False`. הגשר קורא את אסימון המתקשר מ־`Request.LogonUserIdentity` אחרי `PostAuthenticateRequest`. זהות ה־pool משמשת לחיבור LDAPS. [אסימון הבקשה ב־IIS](https://learn.microsoft.com/en-us/dotnet/api/system.web.httprequest.logonuseridentity?view=netframework-4.8.1) [זהויות IIS](https://learn.microsoft.com/en-us/troubleshoot/iis/understanding-identities)

## 2. אימות מאפיין המספר האישי ב־AD

קבלו מצוות AD את שם הדומיין NetBIOS, כתובת FQDN של DC, את ה־default naming context ואת שם ה־LDAP display name של המאפיין. `name` הוא ערך ברירת המחדל של סקריפט ההכנה ויש לאשר אותו מול חשבון סינתטי. ודאו מהשרת גישה ל־TCP ‏636 וששרשרת ה־CA ושם ה־DC תואמים לתעודת LDAPS. החשבון שמריץ את ה־pool צריך יכולת חיפוש בכל ה־naming context של הדומיין וקריאה של `objectSid`, ‏`sAMAccountName`, ‏`userAccountControl`, המאפיין של המספר האישי, ושדות הפרופיל הנדרשים `displayName`, ‏`userPrincipalName`, ‏`givenName`, ‏`sn`, ‏`mail`. אין צורך בהרשאת כתיבה או האצלה לחשבון המתקשר.

בכלי RSAT מקומי עם חשבון בדיקה מאושר אפשר לבדוק מועמדים בלי להציג את ערכיהם. יש לבצע את אותה בדיקת קריאה בהקשר זהות ה־pool על חשבון סינתטי מוכר, כדי להבחין בין ערך חסר לבין ACL שמסתיר אותו. Active Directory יכול להשמיט מאפיין בלי להחזיר שגיאת הרשאה, ולכן תוצאת `WINDOWS_AD_PERSONAL_NUMBER_MISSING` לבדה אינה מבחינה בין שני המקרים.

```powershell
$dc = '<approved DC FQDN>'
$testSid = '<synthetic account SID>'
$candidates = @('name', '<approved LDAP attribute>')
$probe = Get-ADUser -Server $dc -Identity $testSid -Properties $candidates
foreach ($attribute in $candidates) {
    $value = $probe.$attribute
    [pscustomobject]@{
        Attribute = $attribute
        Present = ($value -is [string] -and -not [string]::IsNullOrWhiteSpace($value))
        Length = $(if ($value -is [string]) { $value.Length })
    }
}
```

אשרו מול צוות AD שהמאפיין הוא מחרוזת יחידה עם ערכים ייחודיים בין חשבונות פעילים ושמשתמשים רגילים אינם יכולים לשנות אותו. הגשר שומר אפסים מובילים, קושר את התשובה ל־SID ולדומיין המאומתים ודוחה מספור כפול. גישה ל־DC חלופי דורשת תקשורת ומפתחות DNS מאושרים. [חיפוש LDAP ב־.NET](https://learn.microsoft.com/en-us/dotnet/api/system.directoryservices.protocols.searchrequest)

## 3. העתקת קבצי הקוד והכנת IIS

בצעו בחלון תחזוקה. בדקו את רשימת הקבצים במניפסט ובדוח והשוו את הקבצים שעומדים להידרס למימוש בארגון. במחשב הארגוני שמרו גיבוי מוגן של `web.config`, של קובצי `.env`, של הגדרות ה־IIS בנתיבי תמר שמשנים ושל קובצי הפרונט המפורסם ב־SharePoint.

```powershell
$root = '<absolute Tamar source root>'
$zip = '<absolute path to the transfer zip>'
$sha = '<SHA-256 recorded before transfer>'
.\Install-Tamar-Windows-OVERWRITE.ps1 -Action Verify -TamarPath $root -Package $zip -PackageSha256 $sha
$target = '<TARGET SHA-256 printed by Verify after review>'
.\Install-Tamar-Windows-OVERWRITE.ps1 -Action Apply -TamarPath $root -Package $zip -PackageSha256 $sha -ExpectedTargetSha256 $target
```

רשמו את `BACKUP ID` והפעילו `Verify` שוב. המתקין מגבה את קובצי הקוד ובודק SHA-256 לפני ואחרי השינוי. גיבוי קוד נשמר בתיקיית `.tamar-windows-overwrite` בשורש. ההכנה הבאה מייצרת DLL ו־`web.config` למיזוג מתוך הקובץ הקיים, עם SHA-256. היא מייצרת מפתח ייעודי בספרייה מוגנת מחוץ לאתר וקובץ הגדרות AD נפרד. הנתיב והערכים צריכים להתאים לאותה סביבת שרת.

```powershell
$stage = '<new protected staging path outside all IIS roots>'
$trust = '<new protected trust path outside all IIS roots>'
$sharePoint = '<approved SharePoint HTTPS origin>'
& "$root\deployment\tamar-windows-iis\Prepare-Tamar-Windows-IIS.ps1" `
    -TamarPath $root -SiteName $site -StagingPath $stage -TrustDirectory $trust `
    -AdDomain '<approved NetBIOS domain>' -DirectoryHost '<approved DC FQDN>' `
    -DirectoryBaseDn '<approved default naming context>' -AllowedOrigin $sharePoint `
    -PersonalNumberAttribute '<verified LDAP attribute>'
```

בדקו שהמיזוג שומר את `handlers`, ‏`rewrite`, ‏`requestFiltering`, ‏`hiddenSegments` ואת יעד `src/server.js`. השוו כל הגדרת IT-Zi, לרבות ה־alias וה־rewrite שלה אם הוגדרו. העתיקו את ה־DLL ל־`tamar-server\bin\Tamar.WindowsAuthentication.dll` ואת `web.config` הממוזג ל־`tamar-server\web.config`. צמצמו הרשאות NTFS על עץ ה־trust למנהלים, SYSTEM ו־SID של ה־pool, עם קריאה בהגדרות ובמפתח וכתיבה רק ב־`nonce`. בדקו חסימת גישה HTTP לתיקיות `bin`, ‏`src`, קובצי `.env`, יומני iisnode והספרייה המוגנת. מפתח זה מיועד לגשר המשתמשים של תמר בלבד.

### הגדרות Native Authentication באתר

הגדירו **רק** את הנתיבים שמופיעים ב־`iis-scopes.txt`. הגדרות Native Authentication יכולות להיות נעולות ב־`web.config`. השתמשו ב־Configuration Editor ב־IIS Manager או ב־Microsoft.Web.Administration דרך Windows PowerShell ‏5.1 כדי לשמור location ספציפי ב־`applicationHost.config`. אין לפתוח delegation באופן גלובלי. לפני commit שמרו גיבוי והציגו diff של השינויים באתר הנבחר בלבד. `src/server.js` הוא יעד ה־rewrite הרגיל. כאשר IT-Zi פונה ל־alias משלה, בדקו בפועל שסדר ה־rewrite ו־location של IT-Zi נשמרים. בדיקת קבלה חייבת לכלול את שני המסלולים.

```powershell
Add-Type -Path "$env:windir\System32\inetsrv\Microsoft.Web.Administration.dll"
$manager = [Microsoft.Web.Administration.ServerManager]::new()
try {
    $config = $manager.GetApplicationHostConfiguration()
    foreach ($path in Get-Content -LiteralPath "$stage\iis-scopes.txt") {
        $scope = "$site/$path"
        $prefix = 'system.webServer/security/authentication/'
        foreach ($mode in @('anonymousAuthentication','basicAuthentication','digestAuthentication')) {
            $config.GetSection($prefix + $mode, $scope).SetAttributeValue('enabled', $false)
        }
        $windows = $config.GetSection($prefix + 'windowsAuthentication', $scope)
        $windows.SetAttributeValue('enabled', $true)
        $providers = $windows.GetCollection('providers')
        $providers.Clear()
        $provider = $providers.CreateElement('add')
        $provider.SetAttributeValue('value','Negotiate')
        $providers.Add($provider)
    }
    $manager.CommitChanges()
} finally { $manager.Dispose() }
```

רק אם NTLM מאושר, הפעילו את כלי ההכנה עם `-AllowNtlm` והוסיפו provider יחיד של `NTLM` אחרי `Negotiate` בכל scope של תמר. הגשר בודק גם את המנגנון שבו נוצר אסימון הבקשה. השאירו את מצב kernel-mode, ‏Extended Protection ו־`useAppPoolCredentials` לפי תצורת הארגון וה־SPN, בתיאום עם צוות התשתיות. [ספקי Windows Authentication](https://learn.microsoft.com/en-us/iis/configuration/system.webserver/security/authentication/windowsauthentication/providers/)

הגדרת `promoteServerVars="LOGON_USER,AUTH_USER,AUTH_TYPE"` מעבירה משתנים ככותרות `x-iisnode-*`. תמר קוראת משתני IIS בתוך הגשר לצורכי התאמה לאסימון, ומקבלת ב־Node רק הוכחה חתומה שנוצרה מהאסימון. אין צורך להוסיף את ההגדרה לתצורה. הגשר פועל רק ב־HTTPS. Windows mode מחייב named pipe מקומי שהוגדר ל־Node על ידי iisnode, ולכן פורט TCP ב־`.env` לבדו אינו מפעיל מאזין. ודאו שבשרת אין תהליך אחר שמגיש את תמר ב־TCP, ושהגישה המקומית וקובצי המפתח מוגבלים. [תצורת iisnode](https://github.com/tjanczuk/iisnode/blob/master/src/samples/configuration/iisnode.yml) [אופן העברת URL ל־Node](https://github.com/tjanczuk/iisnode/blob/master/src/iisnode/cprotocolbridge.cpp)

## 4. ENV ובניית הפרונט

מזגו ידנית ל־`tamar-server\.env` רק את הערכים מתוך `server-env-values.txt`. השאירו את `MONGODB_URI`, ‏`MONGODB_DATABASE`, ‏`IDENTITY_SIGNING_KEY`, ‏`LOG_LEVEL`, ‏`PORT` המספרי ואת הגדרות IT-Zi המאושרות. מפתח `IDENTITY_SIGNING_KEY` משמש את תמר לשיוכי Socket.IO ומובחן מקובץ `WINDOWS_AUTH_KEY_PATH`. `CLIENT_ORIGINS` צריך להכיל בדיוק את ה־origins המאושרים, כולל origin של ה־API אם גם שם מוגש לקוח. המספר האישי מוגדר באמצעות `PersonalNumberAttribute` ב־`directory.json`. אפשר להשאיר `TAMAR_AUTH_MODE=organizational-sso` אם קיים. יש להסיר ערך local ולוודא ש־`WINDOWS_AUTH_DEBUG_SID` ריק או חסר.

```dotenv
NODE_ENV=production
AUTH_MODE=windows
AD_DOMAIN=<approved NetBIOS domain>
WINDOWS_AUTH_KEY_PATH=<absolute path to bridge.key>
WINDOWS_AUTH_REPLAY_DIRECTORY=<absolute path to nonce directory>
CLIENT_ORIGINS=<comma-separated approved HTTPS origins>
```

ב־`tamar-front\.env` הגדירו `VITE_TAMAR_LOGIN_MODE=PROD` וודאו ש־`VITE_API_BASE_URL` הוא origin ה־HTTPS של היישום ב־IIS, בלי `/api`. הפעילו מתוך `tamar-front` את `node scripts/build-production.mjs --outDir dist-windows-auth` עם Node ‏20.11.1. פרסמו את התוצר באותו אתר SharePoint אחרי הצלחת קבלה. במידת הצורך בדקו CSP של SharePoint כדי לאפשר `connect-src` אל ה־API המאושר. הריצו מתוך `tamar-server` את `node scripts/check-deployment.js` עם אותה גרסת Node. נדרשת הרצה בזהות בעלת הרשאת קריאה למפתח. הפקודה בודקת תצורה מקומית ואינה מתחברת ל־DB.

## 5. בדיקת קבלה ואבחון

בצעו Recycle ממוקד אחרי אימות קבצים. הריצו עם חשבון הבדיקה מהתחנה הארגונית. כל התוצאות שמוצגות להלן מתייחסות לתרחיש הצפוי. הגדירו את `$api` ואת `$sharePoint` לפי הכתובות שסוכמו.

```powershell
& $appcmd recycle apppool "/apppool.name:$pool"
$api = '<IIS API HTTPS origin>'
$allowed = @{ Origin = $sharePoint }
$preflight = @{
    Origin = $sharePoint
    'Access-Control-Request-Method' = 'POST'
    'Access-Control-Request-Headers' = 'x-tamar-request'
}
(Invoke-WebRequest "$api/api/auth/me" -Method Options -Headers $preflight -UseBasicParsing).Headers
Invoke-RestMethod "$api/api/me" -UseDefaultCredentials -Headers $allowed
Invoke-RestMethod "$api/api/auth/me" -Method Post -UseDefaultCredentials -Headers @{
    Origin = $sharePoint
    'X-Tamar-Request' = '1'
}
```

צפו ל־2xx ב־preflight בלי אימות, עם origin זהה ל־SharePoint, ‏`Access-Control-Allow-Credentials: true` והכותרת המבוקשת. מ־origin אחר אין הרשאת CORS. בהתחברות מוצלחת בדקו `Cache-Control: no-store` ותשובה עם חשבון הבדיקה. בקשה בלי Windows credentials לנתיב מוגן צריכה להחזיר אתגר Windows או 401. בקשת POST בלי `X-Tamar-Request: 1` צריכה להידחות. ב־GET ‏`/api/me` צריך לקבל רק את חמשת שדות הפרופיל. ב־POST ‏`/api/auth/me` בדקו שה־body ריק ב־DevTools ושגם אחרי reload, החלפת חדר או Recycle קיים actor נכון.

בדקו ב־SharePoint שני חשבונות סינתטיים לפחות, עם Windows logon נפרד בפועל. בדקו משתמש רגיל, מנהל חדר, מנהל סביבה, מנהל תת־סביבה ו־Super Admin לפי המטריצה של תמר. בדקו פתיחה, סגירה, העברה, קריאת פנייה, Dashboard, הגדרות וניהול משתמשים. אמתו polling של Socket.IO וחיבור מחדש, חסימת origin זר, הסרת הרשאה בזמן שהמשתמש מחובר והיעדר גישה לאחר הסרה. בדקו משתמש חסר או לא פעיל במונגו, חשבון ללא הרשאות, חסר או כפול ב־AD, חשבון מדומיין אחר, DC בלתי זמין ושגיאת קריאה. בדקו עבור IT-Zi תרחישי החיבור, הקטלוג, קליטה, דיווח והרשאות הקיימים אצלכם.

| סימן | בדיקה |
|---|---|
| 401.1 | בדקו IIS W3C ‏`sc-status/sc-substatus/sc-win32-status`, תוקף חשבון, ה־SPN ‏`HTTP/<api-fqdn>`, ‏Kerberos ticket ו־DNS. `klist` ו־`setspn -Q HTTP/<api-fqdn>` הן בדיקות קריאה. |
| 401.2 | בדקו Authentication ב־scope המקורי וביעד rewrite, את ההגדרות האפקטיביות, את זמינות Windows Authentication ואת סדר ה־providers. בדקו את ה־preflight בנפרד. |
| 403 | הבחינו בין CORS/CSRF, ‏Windows protocol/domain, ‏AD disabled/missing, חשבון תמר כבוי והרשאת משאב חסרה. קוד JSON ו־`X-Request-Id` מסייעים כשהבקשה הגיעה לגשר או ל־Node. |
| 500.19 | בדקו HRESULT ו־Config Source ב־IIS מרחוק באמצעות יומנים. `0x80070021` מתאים לרוב לסעיף נעול, `0x800700b7` לכפילות, `0x8007000d` ל־XML או section לא מזוהה. תקנו את ה־scope המקומי בלבד. |
| Windows proof ‏401 | בדקו אם iisnode קיבל את כתובת ה־URL המקורית אחרי rewrite, כולל query ו־encoding. הוכחה שחוברה לכתובת אחרת תידחה. בדקו גם התאמת הדומיין והמפתח בלי להדפיס אותם. |
| AD ‏503 | בדקו LDAPS, שעת שרת, אמון תעודה, זהות ה־pool והרשאות קריאה. הצלחה מול DC עם חשבון מנהל אינה מעידה שה־pool יכול לקרוא. |

ב־Edge בדקו `edge://policy` ואת `AuthServerAllowlist`, וב־Windows את שיוך ה־API ל־Local Intranet כאשר אין מדיניות מפורשת. שמרו מדיניות אימות מנוהלת קיימת. ודאו ש־Kerberos בשימוש כאשר NTLM כבוי, וששם השירות תואם לחשבון שמקבל את הכרטיס. צוות AD מחליט אם לשנות SPN, ובודק שאין כפילות לפני שינוי. [מדיניות AuthServerAllowlist של Edge](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/AuthServerAllowlist)

באבחון iisnode, הפעילו זמנית `loggingEnabled="true"` והגדירו `logDirectory` בספרייה מוגנת עם כתיבת ה־pool וחסימת HTTP ב־request filtering. השאירו `debuggingEnabled="false"` ו־`devErrorsEnabled="false"`. בדקו גם Event Viewer ו־IIS W3C. שמרו את `requestId` ושמות השלבים בלבד. בסביבת בדיקה, עם `NODE_ENV=test`, ‏`AUTH_MODE=windows` ו־`WINDOWS_AUTH_DEBUG_SID` של חשבון סינתטי מאושר, אפשר לפתוח `GET /api/me/debug`. הנתיב מציג חיוויי אמת ושגיאת AD כללית. אם IIS עצר לפני Node, השתמשו בלוג IIS. הסירו את ערך האבחון אחרי הבדיקה.

## 6. חזרה לגרסה הקודמת

בחלון תחזוקה החזירו את קובצי הקוד עם `Rollback` ואת תצורת תמר מהגיבויים. הסירו רק את הגדרות ו־location שנוספו לתמר, החזירו את `web.config`, ‏`.env` ותוצר SharePoint הקודמים, והוציאו את ה־DLL לאחר הסרת רישומו. אל תשחזרו באופן גורף `applicationHost.config` אם השרת מארח אתרים אחרים או אם נוספו שינויים מאז הגיבוי. הפעילו Recycle ל־pool של תמר ובדקו התחברות ו־IT-Zi. ספריית האמון נשמרת מחוץ לשורש הפריסה בהתאם לנוהלי הצוות.

```powershell
.\Install-Tamar-Windows-OVERWRITE.ps1 -Action Rollback -TamarPath $root -BackupId '<BACKUP ID>'
& $appcmd recycle apppool "/apppool.name:$pool"
```
