# בדיקה מקומית של מסלול SharePoint ההיסטורי

הבדיקה משחזרת את התנהגות הכניסה של `c19d682` עם פרופיל JSOM סינתטי שממלא את `UserName`. היא מפעילה דפדפן, שרת HTTP ו־Socket.IO ומסד MongoDB טרי שהוקם בבעלות ה־runner. כל השרתים מאזינים ב־loopback. הבדיקה משתמשת בחשבונות בדיקה בלבד.

תוסף Vite ב־`run-browser.cjs` מספק לפונקציית ההתקנה פרופיל JSOM סינתטי. טעינת ההרשאות והעברת המספר ל־REST ול־Socket.IO משתמשות בקוד המוצר.

## הרצה ידנית

מתיקיית השורש של הפרויקט, הפעל ב־PowerShell עם התלויות הקיימות, Edge ו־MongoDB מקומי.

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT = 'artifacts/sharepoint-history-lab/browser'
node e2e/itzi/run-isolated.cjs -- e2e/sharepoint-history/run-browser.cjs

$env:TAMAR_ITZI_ARTIFACT_ROOT = 'artifacts/sharepoint-history-lab/server'
node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 tamar-server/tests/personal-number-only.integration.test.cjs
```

`TAMAR_ITZI_ARTIFACT_ROOT` קובע את תיקיית הדוחות. אם קובץ ההפעלה `mongod.exe` נמצא בנתיב אחר, אפשר להגדיר `TAMAR_ITZI_MONGOD` לנתיב המוחלט שלו. ברירת המחדל של ה־runner היא MongoDB 8.3 ב־Program Files. אפשר לבחור Chrome עם `TAMAR_TEST_BROWSER_CHANNEL=chrome`. אלה משתני הבדיקות הקיימים של ה־runner.

אין צורך לערוך או להעתיק `.env`. סביבת ה־runner היא `NODE_ENV=test`. שרת ה־fixture בוחר `AUTH_MODE=sharepoint_personal_number`. Vite של הבדיקה בוחר `VITE_TAMAR_LOGIN_MODE=PROD` ומגדיר כתובת API מקומית זמנית. ה־runner קובע בעצמו את כתובת MongoDB הטרי ואת סימון הבעלות. דוח הדפדפן הוא `sharepoint-history-browser.json` ודוח השרת הוא `test.log` תחת תיקיות הריצה.

## מגבלת האבטחה

המסלול מחזיר `identityAssurance: client-asserted`. המספר האישי משמש לבחירת חשבון. מאחר שהדפדפן מספק את המספר בעצמו, הוא יכול לבחור מספר של חשבון אחר ולקבל את ההרשאות שלו. מסלול הבדיקה מיועד ל־loopback ולנתונים סינתטיים. השרת הרגיל ממשיך לחסום `AUTH_MODE=personal_number` עם `NODE_ENV=production`.

כניסה תקפה ל־SharePoint מאפשרת לשירות SharePoint למסור פרופיל למשתמש המחובר. בפריסה שבה Node מקבל רק את תוצאת הפרופיל מהדפדפן, חסרה הוכחה עצמאית לשרת תמר. שימוש שקוף בזהות קיימת אפשרי אם בארגון כבר יש חיבור מאושר בצד השרת שמעביר לתמר את זהות המשתמש או מאפשר לתמר לאמת אותה בשם המשתמש. חיפוש פרופיל לפי מספר או לפי חשבון באמצעות זהות שירות בלבד לא קושר את הבקשה למשתמש בדפדפן.
