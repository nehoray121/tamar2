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
└── package.json       # shared commands; Playwright dependency only
```

מריצים את הפקודות משורש המאגר.

| פעולה | פקודה |
|---|---|
| התקנת שלוש החבילות לפי קובצי הנעילה | `npm run install:all` |
| Frontend בלבד | `npm run dev:front` |
| Backend בלבד, עם הגדרות הסביבה של השרת | `npm run dev:server` |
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

להפעלה ראשונה יוצרים `tamar-server/.env` ו־`tamar-front/.env` לפי [מדריך משתני הסביבה](ENV-GUIDE.md). מפעילים את השרת ואת הממשק בשני חלונות נפרדים לפי [מדריך ההפעלה וההתחברות](docs/local-development-auth.md). בפרונט בוחרים `VITE_TAMAR_LOGIN_MODE=LOCAL` לפיתוח או `PROD` ל־SharePoint, ומגדירים את כתובת השרת ב־`VITE_API_BASE_URL`. לבניית ייצור נדרשות הגדרת `PROD` וכתובת HTTPS. קובצי הסביבה המקומיים מוחרגים מ־Git.

בדיקות השרת שמפעילות מסד נתונים דורשות replica זמני בבעלות הבדיקה,
`NODE_ENV=test`, `TEST_MONGODB_URI` ו־`TAMAR_TEST_OWNERSHIP` תואמים. אין להפנות אותן למסד העבודה הרגיל.
בדיקות E2E מחוברות משתמשות במנגנוני הבידוד וה־fixtures הקיימים בתיקיית `e2e`.

לפרטי ההעברה, האימותים והמגבלות ראו [דוח ההפרדה](docs/frontend-backend-restructure.md).
לפריסה ראו [הוראות הפריסה](docs/production-deployment.md).
