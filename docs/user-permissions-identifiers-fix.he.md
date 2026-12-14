# תיקון הרשאות פרופיל ומזהי משתמש חופשיים — 21.11.2026

תוקן פער ההרשאות של חשבון בעל כמה תפקידים: שינוי שם או פעילות דורש כעת שיוך ניהולי שמעניק גם את יכולת הפעולה וגם כיסוי לתחום של כל שיוכי משתמש היעד. תפקיד מנהל תת־סביבה בסביבה אחרת אינו מאפשר לעקוף את חסימת מנהל החדר. הבדיקה נעשית בשרת בתוך טרנזקציית העדכון; הממשק מקבל יכולת עריכה ספציפית למשתמש היעד ומשאיר את השדה וכפתור השמירה נעולים עד שהיכולת הזו מתקבלת.

בהתאם לבקשת המשתמש, הוסרו מגבלות האורך והדרישה לאותיות אנגליות וספרות מהמספר האישי של חשבון תמר. שדה היצירה שומר את הטקסט המדויק, כולל עברית, סימנים, רווחים, רישיות ואפסים מובילים. נדרש ערך מסוג מחרוזת שאינו ריק או מורכב מרווחים בלבד. עודכנו גם השמירה במסד, חיפוש המשתמש, ההתחברות וה־Socket. מזהים שאינם אותיות/ספרות ASCII מועברים ב־HTTP בקידוד מפורש כדי לשמור על Unicode ועל הרווחים; כותרת הזיהוי הישנה ממשיכה לעבוד עבור חשבונות קיימים. זהות כפולה או קידוד פגום נדחים.

המספר האישי של לקוח וטלפון הלקוח בטופס פנייה הם שדות נפרדים ממזהה החשבון; השינוי המבוקש חל על חשבונות המשתמשים.

## הסקריפט הדורסני

[Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1](C:/Users/nehor/Desktop/tamar/Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1) הוא קובץ עצמאי שמכיל את התוכן המלא של 22 קובצי המוצר הנדרשים. הוא דורס את הקבצים האלה גם כשהתוכן שלהם שונה, ומוסיף את שלושת קובצי העזר החדשים. לפני כתיבה נשמרים גיבוי מדויק ומניפסט בתיקיית `.tamar-user-fix-backups` בתוך פרויקט היעד. המטען וקובצי התוצאה מאומתים ב־SHA256. הסקריפט אינו משנה קובצי env או נתוני מסד.

להתקנה מתיקיית הפרויקט:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1 -Root "C:\Users\nehor\Desktop\tamar"
```

לעותק אחר של המערכת יש להחליף את Root בנתיב שלו. אם הקבצים כבר תואמים, מתקבלת `ALREADY_INSTALLED` ללא גיבוי או כתיבה נוספים.

לצפייה ברשימת הקבצים שתידרס, ללא כתיבה:

```powershell
.\Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1 -Root "C:\Tamar" -CheckOnly
```

לפריסה שמגישה פרונט בנוי יש לבנות את הפרונט ולהפעיל מחדש את שרת תמר. אפשר לכלול את הבנייה בהרצת הסקריפט באמצעות `-Build`, כאשר התלויות מותקנות ותצורת הפרונט הקיימת מוגדרת ל־PROD ולכתובת API של HTTPS:

```powershell
.\Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1 -Root "C:\Tamar" -Build
```

הסקריפט אינו משנה את הגדרות הסביבה כדי לעקוף את בדיקות הבנייה ואינו מפעיל מחדש שירותים אוטומטית. אם הבנייה נכשלת אחרי התקנת הקוד, מופיעה הודעה מפורשת שהקוד הותקן ונתיב הגיבוי נשמר.

לשחזור, השתמש בנתיב `backupPath` שהוחזר בהתקנה:

```powershell
.\Repair-Tamar-User-Permissions-And-Identifiers-FORCE.ps1 -Root "C:\Tamar" -Rollback -BackupPath "C:\Tamar\.tamar-user-fix-backups\RUN-ID"
```

שחזור רגיל מסרב לדרוס קובץ ששונה אחרי ההתקנה. לשחזור דורסני מפורש אפשר להוסיף `-Force`. השחזור מחזיר את קובצי המקור המקוריים ומסיר רק קבצים חדשים שנוצרו בהתקנה. לאחר שחזור קוד שכבר נפרס יש לבנות שוב את הפרונט ולהפעיל מחדש את השרת.

## אימות שבוצע

| בדיקה | תוצאה |
|---|---|
| שרת: הרשאות משתמשים, זהות, HTTP, Socket ומיגרציות | 172 עברו, 0 נכשלו, 0 דולגו |
| צד לקוח: משתמשים, התחברות, בידוד סשנים ולוחות | 195 עברו, 0 נכשלו, 0 דולגו |
| הסקריפט ב־Windows PowerShell | 7 עברו: בדיקה ללא כתיבה, דריסת קוד שונה, גיבוי, הרצה חוזרת, שחזור, מטען פגום והתנגשות נתיבים |
| דפדפן אמיתי, LOCAL | 17 בדיקות עברו בשלושה תרחישים, ללא שגיאות דף |
| בניית ייצור דרך הסקריפט עם ‎-Build | עברה בעותק מבודד עם תצורת PROD סינתטית |

בדפדפן שוחזרו תנאי פער ההרשאות: מנהל חדר בעל תפקיד גבוה בסביבה אחרת רואה כעת פרופיל נעול, וניסיונות שינוי שם והשבתה דרך ה־API מוחזרים ב־403 ללא שינוי מסמך או גרסה. במקביל מנהל מורשה עדיין יוצר משתמש, מעדכן שם ומוסיף שיוך נוסף בלי למחוק את השיוך הראשון.

נוצרו חשבונות עם מזהה מספרי בן 512 תווים ועם מזהה ארוך בעברית הכולל סימנים ורווחים. המזהים נשמרו ונמצאו בחיפוש ללא שינוי; שני החשבונות התחברו דרך טופס LOCAL ויצרו חיבור Socket. החשבון בעברית יצר פנייה ושלח הודעת צ׳אט שנראתה בסשן של מנהל חדר. [צילום פרופיל נעול](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/mixed-roles-profile-result.png), [חיפוש המזהה החופשי](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/free-identifier-created-0.png), [צ׳אט חי מהחשבון החדש](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/free-identifier-live-chat.png).

אימות התקנת הסקריפט כלל תיקיית יעד עם רווחים ועברית, קבצים עם תוכן לא מוכר, שמירת env וקובץ לא קשור, חתימות הגיבויים, סירוב שחזור מעל שינויים מאוחרים ושחזור מפורש עם Force. בניית הפרונט הפיקה גם את מזהה הבנייה והקבצים הצפויים. כל הבדיקות מול מסד נעשו ב־MongoDB מבודד; נתוני העבודה לא שימשו בניסוי.

ההרצות בוצעו ב־Node ‏24.21.0, MongoDB ‏8.3.11 ו־Edge ‏158.0.4370.33. תוצאות ההתחברות הן LOCAL ובדיקות מתאם/טוקן סינתטיות; לא בוצעה כניסה ארגונית אמיתית ב־SharePoint או ב־IIS.

ראיות מפורטות: [אימות קבצים וספירות בדיקות](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/verification.json), [תוצאות דפדפן](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/browser/results.json), [בדיקות הסקריפט](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/installer-tests.json), [תוצאת הבנייה](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/production-build.json), [סגירת תהליכי הבדיקה](C:/Users/nehor/Desktop/tamar/docs/audit/user-permissions-identifiers-fix-2026-11-21/cleanup.json).

מקורות לשחזור הסקריפט: [build.cjs](C:/Users/nehor/Desktop/tamar/scripts/user-permissions-identifiers/build.cjs), [תבנית PowerShell](C:/Users/nehor/Desktop/tamar/scripts/user-permissions-identifiers/Repair.template.ps1), [בדיקות התקנה ושחזור](C:/Users/nehor/Desktop/tamar/scripts/user-permissions-identifiers/test.cjs). בדיקות הרגרסיה הקבועות כוללות [בדיקת שרת למקרה ההרשאות ולמזהים](C:/Users/nehor/Desktop/tamar/tamar-server/tests/user-profile-scope-and-identifiers.integration.test.cjs) ו־[בדיקת צד לקוח למזהים](C:/Users/nehor/Desktop/tamar/tamar-front/src/features/users/__tests__/unrestrictedIdentifiers.test.js).
