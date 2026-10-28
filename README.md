# תמר

קוד הממשק וכלי הבנייה נמצאים ב־`tamar-front`. השרת נמצא ב־`tamar-server`.
בשורש נמצאים סקריפטי הפעלה משותפים, בדיקות אינטגרציה ודפדפן, ותיעוד ופריסה.

```text
tamar/
├── tamar-front/       # React, CSS/assets, Vite, npm, tests, dist
├── tamar-server/      # API, Socket.IO, MongoDB, server tests
├── scripts/           # shared development, verification and packaging
├── tests/             # cross-package and orchestration tests
├── e2e/               # Playwright and integration harnesses
├── docs/
├── deploy/
├── package.json       # shared commands; Playwright dependency only
└── .env.tamar.local   # private shared local configuration (ignored by Git)
```

כל הפקודות הבאות מיועדות ל־Terminal חדש בתיקייה `C:\Users\nehor\Desktop\tamar`.

| פעולה | פקודה |
|---|---|
| התקנת שלוש החבילות לפי קובצי הנעילה | `npm run install:all` |
| Frontend בלבד | `npm run dev:front` |
| Backend בלבד, עם הגדרות הסביבה של השרת | `npm run dev:server` |
| המערכת יחד, כולל מנגנון ההתחברות המקומי | `npm run dev:tamar` |
| בדיקות Frontend | `npm test` |
| בדיקות משותפות | `npm run test:shared` |
| בדיקות Backend | `npm run test:server` |
| בדיקות דפדפן קיימות | `npx playwright test --config=playwright.field-editor.config.cjs` |
| Build לתיקיית `tamar-front/dist` | `npm run build` |
| תצוגת ה־Build | `npm run preview` |
| Build לפריסה עם בדיקת כתובות Production | `npm run build:production` |

אפשר גם להריץ `npm ci`, `npm run dev`, `npm test` ו־`npm run build` ישירות מתוך `tamar-front`.
בתוך `tamar-server` אפשר להריץ `npm ci`, `npm run dev`, `npm start` ו־`npm test` כרגיל.
אין תלות ב־Terminal קודם או בפקודת `cd` שבוצעה בו.

`dev:tamar` ממשיך לקרוא את `.env.tamar.local` שבשורש. הוא דורש MongoDB עם ההגדרות הקיימות,
ומפעיל את Vite מתוך `tamar-front`. אין לבצע initialize, seed או reset כחלק משינוי מבנה תיקיות.
הפקודות ההיסטוריות שנחסמו בעבר לצורך הגנה על הנתונים נשארו חסומות.

הפורטים נקבעים באמצעות `TAMAR_DEV_FRONTEND_PORT`, `TAMAR_DEV_BACKEND_PORT` ו־`TAMAR_DEV_LOCAL_AUTH_PORT`.
למשל, אם 5173 תפוס, ניתן להגדיר ב־PowerShell `$env:TAMAR_DEV_FRONTEND_PORT='5174'` לפני `npm run dev:tamar`.
הסקריפט אינו עוצר תהליכים אחרים. בהפעלה עצמאית Vite משתמש כברירת מחדל בשרת `http://127.0.0.1:4000`;
ניתן לשנות אותו באמצעות משתנה התהליך `VITE_API_PROXY_TARGET`. גם `/api` וגם `/socket.io` עוברים לשרת.

קובצי `.env*` של Vite שייכים ל־`tamar-front`; הגדרות השרת נשארות ב־`tamar-server`.
ערכי `VITE_*` מגיעים לדפדפן ולכן אין לשים בהם סודות. תבנית Production נשארת ב־`deploy/frontend`.

בדיקות השרת שמפעילות מסד נתונים דורשות replica זמני בבעלות הבדיקה,
`NODE_ENV=test`, `TEST_MONGODB_URI` ו־`TAMAR_TEST_OWNERSHIP` תואמים. אין להפנות אותן למסד העבודה הרגיל.
בדיקות E2E מחוברות משתמשות במנגנוני הבידוד וה־fixtures הקיימים בתיקיית `e2e`.

לפרטי ההעברה, האימותים והמגבלות ראו [דוח ההפרדה](docs/frontend-backend-restructure.md).
לפריסה ראו [הוראות הפריסה](docs/production-deployment.md).
