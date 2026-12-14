# תמר — אימות HashRouter וכניסה אוטומטית

תאריך: 08.11.2026. תיקיית העבודה: `C:\Users\nehor\Desktop\tamar`.

## מצב התיקון

בוצע מעבר מניתוב ידני ל־`HashRouter` יחיד של React Router 6.30.6. המערכת הקודמת לא השתמשה כלל ב־React Router: `main.jsx` הרכיב את App ישירות, ה־store כתב `pushState/replaceState`, ומרכז השליטה קרא את `location.pathname` ונרשם בנפרד ל־popstate. רוב מסכי החדר נשמרו בזיכרון בלבד ורענון החזיר לדאשבורד. קישורים דינמיים פנימיים נכתבו כעוגני HTML רגילים.

נוסף גם תיקון הכניסה האוטומטית המבוקש; פירוט ב־[דוח Startup Retry](Tamar-Startup-Retry-Verification.he.md). שני סקריפטי התיקון הם עותקים עצמאיים של אותה חבילה משולבת. אין צורך להריץ את שניהם.

## קבצים ששונו במסגרת העבודה

הנתיבים בטבלה יחסיים לתיקיית העבודה לעיל. שינויים מקומיים שהיו קיימים לפני העבודה נשמרו. לא שונו קוד השרת, חוזה ITZ, הרשאות, נתוני MongoDB, עיצוב, Vite או הגדרות IIS.

| קובץ | שינוי |
|---|---|
| `tamar-front/src/main.jsx` | HashRouter יחיד וחיבור lifecycle לניווט. |
| `tamar-front/src/app/AppRoutes.jsx` | Routes/Route לכל המסכים, לאחר אישור ה־store וההרשאות הקיימות. |
| `tamar-front/src/app/routing/tamarNavigation.js` | מיפוי כתובות, פרמטרים, תאימות לקריאת קישורים ישנים וחיבור ל־useNavigate בלבד. |
| `tamar-front/src/app/routing/HashNavigationBridge.jsx` | קליטת שינוי כתובת, Back/Forward, בדיקת גישה ושמירת היסטוריה כאשר טיוטה מונעת מעבר. |
| `tamar-front/src/store/session.store.js` | החלפת כתיבות history בניווט דרך React Router, שחזור המסך המדויק, שמירת בחירה קנונית והרשאות; שילוב Retry וביטול עבודה ישנה. |
| `tamar-front/src/features/superAdmin/hooks/useSuperAdminScope.js` | טאבים והיקף הניהול דרך useLocation/useNavigate, ללא מאזין ניתוב נפרד. |
| `tamar-front/src/components/layout/AppShell.jsx` | שמירת מצב הדאשבורד הרץ ב־`display=live`. |
| `tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx` | קישור פנימי מוכר באמצעות Link; קבצים, API וקישורים חיצוניים נשארים עוגנים רגילים. |
| `tamar-front/package.json`, `tamar-front/package-lock.json` | React Router והתלויות הישירות הנדרשות בלבד. |
| `tamar-front/src/features/auth/startupRetry.js` | Retry סדרתי, השהיות, jitter, סיווג שגיאות וביטול. |
| `tamar-front/src/features/auth/organizationalAuthentication.js` | ביטול פרופיל ממתין ללא מחיקת זהות שאושרה בעת עבודה ברקע. |
| `tamar-front/src/features/rooms/services/runtimeOrganizationApi.js` | מניעת התראות שגיאה חוזרות מהבקשות האוטומטיות; timeout וביטול קיימים נשמרו. |
| `tamar-front/src/features/rooms/__tests__/environmentRoomNavigation.test.js` | התאמת בדיקות ההיסטוריה ל־Hash תוך שמירת תרחישי הרשאות, הקשר וטיוטות. |
| `tamar-front/src/features/auth/__tests__/organizationalSessionInvalidation.test.js` | בדיקות ביטול וזהות עם Retry ו־AbortController. |
| `tamar-front/src/features/tickets/boards/__tests__/boardSocketLifecycle.cjs` | התאמת סביבת בדיקת AppShell ל־useSearchParams. |
| `tamar-front/tests/settings-dashboard-ui.v1.test.cjs` | התאמת סביבת הבדיקה ל־Link. |
| `tamar-front/tests/hashRouter.test.js`, `tamar-front/tests/startupRetry.test.js` | רגרסיות ניתוב ו־Retry ממוקדות. |
| `e2e/hashrouter.cjs` | בדיקת מסכים, F5, היסטוריה, טיוטות, הרשאות ותצוגה רצה. |
| `e2e/startup-retry.cjs` | תקלות בתחילת כניסה, כולל 30 שניות ושלוש דקות בזמן אמת. |
| `e2e/hashrouter-production-local.cjs` | Production, אירוח בתת־נתיב, LOCAL, יצירת פנייה ו־Socket.IO. |
| `scripts/hashrouter-repair.template.ps1`, `scripts/package-hashrouter.py` | מקור ובניית חבילת התיקון העצמאית. |
| `scripts/test-hashrouter-repair.cjs` | בדיקת התקנה, שימור שינויים, הרצה חוזרת, התנגשות, rollback ושחזור בשתי גרסאות PowerShell. |
| `Repair-Tamar-HashRouter.ps1`, `Repair-Tamar-Startup-Retry.ps1` | מתקין משולב ללא רשת עם גיבוי, לוג, מיזוג ממוקד ושחזור. |

## כתובות והתנהגות

נשמרו מזהי המסכים הקיימים: `/#/`, `/#/dashboard`, `/#/new_complaint`, `/#/my_tasks`, `/#/open_complaints`, `/#/intake_requests`, `/#/history`, `/#/external`, `/#/settings`, `/#/user_management`, `/#/access_requests`. כתובות הניהול הן `/#/super-admin/overview`, `organization`, `operations`, `users`, `control`, `audit`.

למסך שתלוי בחדר יש לצרף `?roomId=<ID>` בתוך ה־Hash. הסביבה ותת־הסביבה נבדקות מול ההיררכיה שהשרת התיר; מזהה זר או לא תקין אינו מעניק גישה. כתובת ללא חדר משתמשת במדיניות בחירת הסביבה/חדר הקיימת. כתובת לא מוכרת מופנית בבטחה למסך ההיררכיה.

דוגמאות:

```text
http://localhost:5173/#/settings?roomId=<ID>
https://host/tamar/#/dashboard?roomId=<ID>&display=live
https://host/tamar/#/super-admin/organization?environment=<ID>
```

פרמטרים קיימים נשמרים בתוך ה־Hash. פרמטרים בכתובת המארחת לפני ה־Hash אינם נמחקים, כדי לא לפגוע בעמוד SharePoint או בפרמטרי הזדהות. נתיבי API ו־Socket אינם מקבלים Hash. הורדות וקישורים חיצוניים לא הומרו. תהליך ההדרכה ממשיך להציג את צעדי ההדרכה הזמניים בלי להחליף את כתובת העבודה השמורה, כפי שהתנהג קודם; הוא אינו Router נוסף.

Vite כבר מוגדר עם `base: './'`, ולכן נכסים נטענים יחסית לתיקיית האירוח. לא נמצא בפרויקט `web.config` קיים שדורש שינוי. סקריפטי IIS הקיימים של ITZi לא שונו. קישור ישן מסוג `/super-admin/...` ניתן לקריאה אם השרת כבר הגיש את האפליקציה; HashRouter אינו יכול לתקן 404 שקורה בשרת לפני טעינת React. יש להפיץ את הקישורים החדשים עם `/#/`.

## בדיקות שהורצו

- 103 בדיקות ממוקדות של ניתוב, הרשאות, ביטול התחברות ו־Retry עברו; לוג: `artifacts/hashrouter-retry-targeted.log`.
- אומת שקישור כניסה ישן `/?roomId=...` מומר ל־Hash עם בקשת `/api/auth/me` אחת בדיוק; המרת הכתובת אינה מתחילה בדיקת הרשאה כפולה.
- בדיקת Edge אוטומטית עם שרת Node ו־MongoDB מבודד עברה: מעבר ורענון של כל מסכי החדר, טאבי מרכז השליטה, Back/Forward, ביטול ואישור מעבר עם guard, מעבר בין חדרים ושימור טיוטה, משתמש רגיל מול מנהל, קישור לא מוכר, חדר אסור ותצוגה רצה. תוצאות: `artifacts/itzi-20261026/runs/2026-11-08T12-45-06-609Z-ab8cad/hashrouter-result.json`.
- בניית Production עברה באמצעות סקריפט הבנייה של הפרויקט בעותק מבודד עם `.env` של PROD ו־API ב־HTTPS. ההגדרה המקומית הפעילה לא שונתה. נבדק הקוד הבנוי בשורש וב־`/tamar/` על שרת קבצים שמחזיר 404 לנתיבי React רגילים ואין בו SPA Rewrite. נבדקו גם התחברות LOCAL, F5, יצירת פנייה, פתיחת פנייה קיימת ואירוע Socket.IO. תוצאות: `artifacts/itzi-20261026/runs/2026-11-08T12-38-19-540Z-5f6a24/hashrouter-production-local-result.json`.
- בדיקת ניתוק והפעלה מחדש אמיתית של שרת הבדיקה עברה, כולל שלושה תהליכי שרת עוקבים, שחזור מסך, logout ושלילת הרשאות: `artifacts/itzi-20261026/runs/2026-11-08T12-12-11-466Z-6a6581`.
- בריצת כלל בדיקות ה־Frontend: 853 בדיקות, 846 עברו ו־7 נכשלו. כל שבעת הכישלונות שוחזרו בעותק המקור שלפני התיקון: שניים באימות דוא״ל בפניות, אחד בבדיקה הסטטית של `credentialExpiry.js`, אחד בשדה דוא״ל בהקמת סביבה, ושלושה בניהול משתמשים. לוגים: `artifacts/hashrouter-startup-all-tests.log`, `artifacts/hashrouter-baseline-failures.log`. אין טענה שכל הסוויטה הכללית ירוקה.
- Startup Retry עבר בדפדפן, כולל 23 ניסיונות כושלים במשך שלוש דקות מלאות ולאחריהם אישור אוטומטי של העמוד המבוקש; נבדקו גם 30 שניות ניתוק, Timeout, JSOM מאוחר, 401/403, F5 וטיוטה בזמן התאוששות ברקע. תוצאות: `artifacts/itzi-20261026/runs/2026-11-08T12-30-39-401Z-6c426a/startup-retry-result.json`.
- המתקין עבר ב־Windows PowerShell 5.1 וב־PowerShell 7: התקנה ללא רשת, שימור הערה בעברית ושינוי package.json מקומיים, הרצה חוזרת ללא שינוי בתים, שחזור מדויק, עצירה בהתנגשות, השלמת תיקון חלקי, הגנה על עריכה לאחר התקנה ושחזור מפורש, ו־rollback מלא כשקובץ נוסף מכיל BrowserRouter. תוצאות: `artifacts/hashrouter-installer-F1WOtE/result.json`.
- פקודת `npm run build` הורצה גם במפורש בעותק ה־PROD ועברה: `artifacts/hashrouter-production-build.log`. מזהה build: `1c2fcf961119903326d80292c58c0e0dd324c072800ad6ef6b0ac78d32337599`.
- לא נרשמו שגיאות JavaScript לא מטופלות בבדיקות הדפדפן שעברו. בריצת הניווט האחרונה נבדקו גם הודעות Console ולא נמצאו שגיאות אפליקציה חדשות; שגיאות משאב של בקשות סירוב מכוונות מוחרגות בבדיקה. בבנייה קיימת אזהרת Vite על bundles מעל 500KB; הבנייה לא נכשלה.

## מה לא אומת בסביבת ייצור

לא בוצעה פריסה או בדיקה מול IIS הארגוני ומול tenant SharePoint אמיתי. בדיקות PROD השתמשו ב־JSOM מדומה המוסר זהות סינתטית ובשרת ההרשאות האמיתי של תמר מול מסד מבודד. אין גישה ללוגי IIS של משתמשי הייצור, ולכן מקור התקלה הראשונית אצלם אינו מוכח. תשתית reverse proxy, TLS ו־WebSocket ב־IIS עצמו מחייבת בדיקת פריסה בסביבה זו. נתוני המשתמש לא שונו.

## התקנה ללא אינטרנט

יש לסגור שרתי פיתוח ותהליכי build שכותבים בקוד, ואז להריץ אחד מהקבצים:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\nehor\Desktop\tamar\Repair-Tamar-HashRouter.ps1" -ProjectPath "C:\Path\To\Tamar"
# או PowerShell 7:
pwsh -NoProfile -File "C:\Users\nehor\Desktop\tamar\Repair-Tamar-Startup-Retry.ps1" -ProjectPath "C:\Path\To\Tamar"
```

הקובץ עצמאי וכולל את קוד התיקון ואת שלוש חבילות React Router עם רישיונות MIT שלהן. אין הורדה, `npm install` או שינוי `web.config`. נדרשים Node והתלויות הקיימות של הפרויקט. הסקריפט מזהה את קובצי המקור, בודק את כל השינויים לפני כתיבה, שומר UTF-8 ועברית, משמר שינויים מחוץ למקטעי התיקון, מגבה כל קובץ לפני שינוי ומאמת כתיבה. שינוי מקומי חופף שאי אפשר למזג בבטחה גורם לעצירה עם קוד יציאה 1; אינו נמחק ואינו מדווח כהצלחה. פעולות `HASHROUTER` ו־`STARTUP-RETRY` מסומנות בלוג.

לאחר ההתקנה אפשר להריץ `npm --prefix tamar-front test` ולבנות עם `npm --prefix tamar-front run build` תחת `.env` תקין של PROD. `.env` של LOCAL נחסם בבנייה בכוונה לפי כללי הפרויקט הקיימים.

## שחזור

כל הרצה כותבת לוג וגיבוי בתוך `<ProjectPath>\.tamar-backups\hashrouter-startup-<timestamp>-<id>`. הנתיב המדויק מודפס בסוף ההרצה. לשחזור:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Repair-Tamar-HashRouter.ps1 -ProjectPath "C:\Path\To\Tamar" -RestoreFrom "C:\Path\To\Tamar\.tamar-backups\hashrouter-startup-<timestamp>-<id>"
```

השחזור מאמת checksum ושייכות לפרויקט, מגבה את המצב הנוכחי, מחזיר קבצים קודמים ומסיר רק קבצים שהמתקין הוסיף. אם קובץ שונה לאחר ההתקנה, השחזור נעצר לפני כתיבה; ניתן להשתמש ב־`-ForceRestore` לאחר בדיקת השינוי. כשל באמצע התקנה גורם ל־rollback אוטומטי ומודפס באדום. גיבוי קובצי העבודה לפני העריכה נמצא ב־`C:\Users\nehor\Desktop\tamar\.tamar-hashrouter-backup-20261108-140555`.

## הרצת בדיקות ממוקדות מחדש

```powershell
Set-Location C:\Users\nehor\Desktop\tamar\tamar-front
node --test --import ./tests/helpers/vite-test-env.mjs tests/hashRouter.test.js tests/startupRetry.test.js src/features/rooms/__tests__/environmentRoomNavigation.test.js src/features/auth/__tests__/organizationalSessionInvalidation.test.js
Set-Location ..
node e2e/itzi/run-isolated.cjs -- e2e/hashrouter.cjs
node e2e/itzi/run-isolated.cjs -- e2e/startup-retry.cjs
node e2e/itzi/run-isolated.cjs -- e2e/hashrouter-production-local.cjs
```

בדיקות הדפדפן דורשות את סביבת הבדיקה הקיימת: Edge, Playwright ותוכנת MongoDB המקומית שמאושרת ב־runner. ה־runner מוודא בעלות על תהליך ועל מסד זמני לפני אתחול/סגירה.

לשחזור קוד המקור של תיקיית העבודה הנוכחית למצב שלפני העבודה נוצר גם manifest תואם למתקין ב־`C:\Users\nehor\Desktop\tamar\.tamar-backups\hashrouter-startup-original-source`. הוא משחזר את קובצי המקור המקוריים ושומר את הספריות המותקנות; ספריות מיותרות שאינן בשימוש אינן מוסרות בו. ניתן להעביר נתיב זה ל־`-RestoreFrom`. גיבויי התקנות רגילות כוללים גם את קובצי התלויות שהסקריפט שינה.

תיעוד הספרייה ששימש ליישום: [HashRouter](https://reactrouter.com/6.30.3/router-components/hash-router), [useNavigate](https://reactrouter.com/6.30.3/hooks/use-navigate).
