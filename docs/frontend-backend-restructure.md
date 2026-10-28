# הפרדת Frontend ו־Backend בתמר — 22.10.2026

בוצעה הפרדה מלאה לחבילות עצמאיות. קוד הריצה של ה־Frontend ושל ה־Backend נשמר ללא שינוי בתוכן.
נשמרו השינויים שהיו בעץ העבודה בתחילת העבודה; לא בוצעו commit, reset או שחזור מ־Git.

## המבנה הנוכחי

```text
tamar/
├── tamar-front/
│   ├── src/                 # React, CSS, assets and colocated tests
│   ├── tests/               # 13 frontend-only test files + fixtures
│   ├── scripts/             # build-production, chart proof, test runner
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.js
│   ├── postcss.config.js
│   ├── tailwind.config.js
│   ├── README.md
│   ├── node_modules/
│   └── dist/
├── tamar-server/             # backend runtime unchanged
├── scripts/                 # orchestration, verification, release packaging
├── tests/                   # cross-package tests
├── e2e/                     # shared browser/integration suites and fixtures
├── docs/
├── deploy/
├── node_modules/            # Playwright only, 3 installed packages
├── package.json             # shared command entrypoint
├── package-lock.json
├── playwright.*.config.cjs
├── .env.tamar.local          # existing private shared settings
├── .editorconfig
└── existing backup folders, archives and shared evidence
```

לא נמצאו public, ESLint, TypeScript, Vitest, VS Code, Docker או CI בקבצי הפרויקט הפעילים בתחילת העבודה.
לכן לא נוצרו קבצים או תיקיות כאלה באופן מלאכותי. ה־assets הקיימים נמצאים בתוך src.

## מה הועבר

הועברו **323 קבצים**, עם אימות SHA-256 לפני ואחרי ההעברה עצמה:

- כל src, כולל קוד React, רכיבים, CSS, assets ובדיקות הצמודות לקוד.
- index.html, package.json, package-lock.json, vite.config.js, postcss.config.js ו־tailwind.config.js.
- scripts/build-production.mjs ו־scripts/prove-dashboard-charts.mjs.
- 13 בדיקות שעסקו ב־Frontend בלבד מתוך tests, וכן tests/fixtures.

[מניפסט ההעברה](frontend-backend-move-manifest.json) כולל את **כל הקבצים**, נתיב קודם, נתיב חדש,
חתימת התוכן המקורי ורשימת **183 הקבצים שתוכנם עודכן** לצורכי המבנה והתיעוד.

node_modules הותקנה מחדש בתוך tamar-front לפי קובץ הנעילה. הגרסאות של התלויות שנשמרו לא השתנו.
Playwright הופרד לחבילה המשותפת בשורש. root/node_modules מכילה כעת רק את שלוש החבילות של Playwright.
תיקיית dist החדשה נוצרת בתוך tamar-front. התלויות, ה־dist ולוגי Vite הישנים נשמרו ב־legacy-root בתיקיית הראיות.
לא נמחקו התלויות או תוצרי הבנייה הישנים, ולא שונו תיקיות הגיבוי וארכיוני 7z הקיימים.

## התאמות הנתיבים

- scripts/dev-tamar.cjs מפעיל את Vite מתיקיית tamar-front, וממשיך להפעיל את השרת מתוך tamar-server.
- מעטפת npm בשורש משמרת את פקודות ההפעלה הקיימות ומפנה לחבילות הנכונות. העברת ארגומנטים לפקודות dev/build/preview עובדת.
- Vite מגדיר root מתוך מיקום קובץ התצורה; PostCSS ו־Tailwind מאתרים את התצורה והתוכן גם כשהבדיקה הופעלה מהשורש.
- כלי בדיקה משותפים מאתרים את תלויות הממשק דרך scripts/frontend-dependencies.cjs או tamar-front/package.json.
- עודכנו נתיבי מקור, פקודות Vite, שרתי fixtures, תצוגות build, בדיקות Playwright, העתקת מועמדים לבדיקה וקישורי תלויות.
- בדיקות frontend שפונות לשרת, ל־docs או ל־e2e מתייחסות כעת לתיקיות אחיות. בשרת הותאמו רק הפניות בשתי בדיקות אל קובצי frontend.
- scripts/package-split-deployment.cjs אורז את חבילת הממשק מתוך tamar-front ומשמר את המבנה הפנימי של חבילות הפריסה העצמאיות.
- ה־API, הרשאות, סכמות, ניתוב האפליקציה וכתובות Socket.IO לא שונו. השרת אינו מגיש dist בעצמו; פריסת הממשק נשארת נפרדת.
- .env.tamar.local נשאר בשורש: הוא מגדיר את סביבת ההפעלה המשותפת, MongoDB והפורטים. לא היו קובצי סביבה פרטיים של Vite בשורש להעברה.
  קובצי סביבה עתידיים של Vite שייכים ל־tamar-front ומוחרגים מ־Git. ערכי סודות לא נכללו בדוח או במניפסט.

## בדיקות ותוצאות

| בדיקה | תוצאה |
|---|---|
| התקנה נקייה של frontend ושל החבילה המשותפת | הצליחה; גרסאות frontend נשמרו |
| npm run build | הצליח; כל 4 קובצי התוצר זהים בבתים ל־Build שלפני ההעברה |
| Frontend: כל בדיקות src ו־tests | 702 עברו מתוך 705; 3 כשלים שוחזרו לפני ההעברה |
| בדיקות משותפות לאחר ניקוי התלויות בשורש | 96/96 עברו |
| Backend מלא מול replica חדש ומבודד | 1,015 עברו; 27 נכשלו; 9 דולגו, מתוך 1,051 |
| שחזור קבוצות הכשל של Backend לפני ההעברה | אותם 27 כשלים בדיוק, מתוך 73 בדיקות בקבוצות האלה |
| Playwright: כל סוגי השדות וההגדרות הייחודיות שלהם | עבר |
| Playwright: שני מקרי ערכי הורה היסטוריים | נכשלו באותן בדיקות גם לפני ההעברה |
| verify:production-auth ו־verify:local-auth-matrix | עברו |
| בדיקת תחביר של JavaScript ששונה ו־git diff --check | עברו |
| בדיקת SHA-256 לקוד הריצה ולשימור קבצים | אין קבצים חסרים ואין שינוי בקוד הריצה |

בדיקת Chrome מחוברת לשרת האמיתי ולמסד זמני בדקה בפועל:

1. התחברות SUPER_ADMIN ומשתמש ROOM_USER, בחירת חדר ודאשבורד.
2. יצירת פנייה מהממשק וקריאת הפנייה שנשמרה דרך ה־API.
3. פתיחת פניות מתוך מדד בדאשבורד ופתיחת פרטי פנייה.
4. עריכת תיאור פנייה מהממשק, תשובת PATCH 200 ואימות הערך בקריאה חדשה.
5. מסכי פניות פתוחות, היסטוריה, המשימות שלי, הדאשבורד ומרכז השליטה.
6. ארבע לשוניות הגדרות, שמירה אוטומטית של תבנית ואימות השמירה אחרי רענון וכניסה מחדש למסך.
7. דחיית שינוי הגדרות בידי משתמש חדר באמצעות HTTP 403 אמיתי.
8. אירועי ticket:created, ticket:updated, settings:updated ו־dashboard:invalidate שהתקבלו ב־WebSocket.

לא נצפו שגיאות JavaScript או כשלים בטעינת קובצי JS/CSS/assets בתהליך המחובר.
בוצעה גם הפעלה חדשה של npm run dev:front ושל npm run preview, עם פורטים מפורשים,
בדיקת API proxy, טעינת נתיב פנימי וטעינת קובצי הבנייה. תהליך dev:tamar המקורי הפעיל את כל שלושת השירותים בהצלחה.
סביבת הבדיקה השתמשה בשני שרתי MongoDB חדשים ובתיקיות נתונים חדשות; מסד העבודה הרגיל לא שימש לבדיקות.

[תוצאות מובנות](frontend-backend-verification.json) כוללות את שמות בדיקות השרת שנכשלו,
התאמתן ל־baseline, חתימות Build ואת עשרת האימותים המחוברים.

## פקודות הפעלה

מהשורש:

```powershell
npm run install:all
npm run dev:front
npm run dev:server
npm run dev:tamar
npm test
npm run test:shared
npm run test:server
npm run build
npm run preview
```

להפעלה נפרדת: cd tamar-front ואז npm ci / npm run dev / npm test / npm run build.
לשרת: cd tamar-server ואז npm run dev או npm start, עם הגדרות הסביבה הקיימות.
אין להריץ בדיקות שרת מחוברות מול מסד העבודה; יש לספק TEST_MONGODB_URI ו־TAMAR_TEST_OWNERSHIP תואמים ל־replica בבעלות הבדיקה.
פרטים נוספים ודוגמת החלפת פורט נמצאים ב־[README](../README.md).

## מגבלות ונושאים קיימים

- אין טענה שכל בדיקות הפרויקט ירוקות. הכשלים שלעיל שוחזרו על המצב שנשמר לפני ההעברה.
  ב־Frontend: בדיקת real-data המסמנת נתוני דוגמה בתצוגה מקדימה, ושתי בדיקות קומפוננטה של עריכת טבלה.
  בשרת: קבוצות בדיקה של הודעות דוא״ל, runtime Node 20 והרשאות/היררכיה. פירוט מדויק נמצא ב־JSON.
- ארבעה מאמתי רגרסיה היסטוריים נוספים נכשלו גם לפני ההעברה: verify-no-default-handler,
  verify-transfer-autoaccept, verify-transfer-chain ו־verify-transfer-sla. הם עדיין מצפים לחוזים/רשימות תלות ישנים.
- נשארה אזהרת Build קיימת על bundles מעל 500 kB. לא שונתה חלוקת הקוד כחלק מההעברה.
- לא בוצעה פריסה, התחברות ל־SSO ארגוני או בדיקה ממצה של כל צירוף הרשאות/חלון בפרויקט.
- git mv נחסם בגלל .git/index.lock שהיה קיים לפני תחילת העבודה. בוצעה העברה ישירה עם אימות תוכן;
  לא נמחקה הנעילה ולא שונה האינדקס. Git יוכל לזהות שינויי שם בעת בדיקה/הוספה לאחר פתרון הנעילה.
- ניקוי תיקיית artifacts הריקה נחסם בבדיקת האישור האוטומטית; היא נשארה ללא מחיקה.

תמונת המצב, פלטי הבדיקות, צילומי המסך והתוצרים הישנים נשמרו מקומית:

```text
C:\Users\nehor\AppData\Local\Tamar\FrontMigration\2026-10-22T17-38-20-978Z
```
