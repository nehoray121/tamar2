# הגדרות הסביבה של תמר

תמר קוראת לשני קובצי הגדרות פעילים. צור או ערוך את `tamar-front/.env` עבור הממשק ואת `tamar-server/.env` עבור השרת. כל קובץ נמצא ליד `package.json` של היישום שלו. Git מתעלם מקובצי ENV. אחסן גיבויים מחוץ לתיקיות היישום והעבר ערכים סודיים דרך ערוץ ההגדרות המאושר של סביבת הפריסה.

## מעבר בין LOCAL ל־PROD

| הגדרה | LOCAL | PROD |
| --- | --- | --- |
| `VITE_TAMAR_LOGIN_MODE` | `LOCAL` | `PROD` |
| `VITE_API_BASE_URL` | מקור שרת תמר המקומי, למשל `http://127.0.0.1:4000` | מקור השרת ב־HTTPS שאושר לפריסה |
| `NODE_ENV` | `development` | `production` |
| `AUTH_MODE` | `personal_number` | `sharepoint` |
| `CLIENT_ORIGINS` | מקורות הממשק המקומי, כולל הפורט | מקורות HTTPS ארגוניים מורשים |

שנה את הערכים בקבצים הראשיים והפעל מחדש את השרת. לפרונט, ‏`npm run dev` משמש ל־LOCAL. פקודת `npm run build:production` דורשת `PROD` וכתובת API ב־HTTPS. בנייה במצב LOCAL נחסמת כדי להשאיר את מסך הפיתוח מחוץ לחבילה הארגונית. שינוי כתובת השרת לאחר בניית הפרונט דורש בנייה חוזרת.

מצב `personal_number` נועד לפיתוח. במצב `sharepoint`, תמר מקבלת פרופיל בצד הדפדפן ודורשת הוכחת זהות מהימנה בצד השרת לפני פתיחת גישה. אינטגרציות הארגון ומנגנון האימות הארגוני דורשים בדיקת פריסה נפרדת.

## פרונט

| משתנה | חובה | ערכים ותפקיד |
| --- | --- | --- |
| `VITE_TAMAR_LOGIN_MODE` | כן | `LOCAL` או `PROD` |
| `VITE_API_BASE_URL` | כן | כתובת מקור HTTP או HTTPS ל־API. בפרודקשן HTTPS. אין להוסיף `/api` |

אל תכניס סודות לקובץ הפרונט. ערכי שני המשתנים מיועדים להופיע בבנייה ולשמש את הדפדפן. Vite מסרב לערכים ציבוריים נוספים ולערכים יורשים שסותרים את הקובץ.

## שרת

| משתנה | חובה | ערכים ותפקיד |
| --- | --- | --- |
| `NODE_ENV` | כן | `development`, ‏`test`, ‏`production` |
| `PORT` | כן | פורט TCP בין `1` ל־`65535` |
| `CLIENT_ORIGINS` | כן | רשימת מקורות מופרדת בפסיקים. ב־PROD מקורות HTTPS שאינם loopback |
| `LOG_LEVEL` | כן | `error`, ‏`warn`, ‏`info`, ‏`debug` |
| `MONGODB_URI` | כן | מחרוזת החיבור הקיימת ל־MongoDB. יש לשמור באופן סודי, כולל פרטי החיבור אם הם קיימים |
| `MONGODB_DATABASE` | כן | `tamar_management` |
| `AUTH_MODE` | כן | `personal_number` לפיתוח, `sharepoint` למסלול הארגוני או `access_token` לתשתית החתומה הקיימת |
| `IDENTITY_SIGNING_KEY` | כן | השתמש במפתח הקיים. לפחות 32 בתי UTF‑8 |
| `PERSONAL_NUMBER_PATTERN`, `SSO_PERSONAL_NUMBER_PATTERN` | לא | ביטויים רגולריים לצורכי תאימות של מסלולי זהות קיימים. אין מגבלת 10 תווים במזהי חשבונות במסלול LOCAL הנוכחי |
| `TAMAR_AUTH_MODE` | מותנה | בורר תאימות למסלול החתום. `organizational-sso` או `local-personal-number`. אינה חלק מתצורת `personal_number` |
| `AUTH_CLOCK_TOLERANCE_SECONDS`, `AUTH_TOKEN_MAX_LENGTH` | לא | סבילות שעון ואורך מרבי של הוכחת זהות במסלול החתום |
| `SSO_ISSUER`, `SSO_JWKS_URI`, `SSO_AUDIENCE`, `SSO_PROVIDER_KEY`, `SSO_ALLOWED_ALGORITHMS`, `SSO_PERSONAL_NUMBER_CLAIM` | מותנה | הגדרות התשתית הקיימת עבור `access_token` |
| `SSO_SUBJECT_CLAIM`, `SSO_DISPLAY_NAME_CLAIM`, `SSO_EMAIL_CLAIM`, `SSO_TOKEN_TYPE`, `SSO_SCOPE_CLAIM`, `SSO_REQUIRED_SCOPES` | לא | מיפוי תביעות וסינון במסלול החתום הקיים. זוג הגדרות ה־scope נכתב יחד |
| `LIVE_DASHBOARD_MODE` | לא | `OPEN_ONLY` או `PENDING_APPROVALS` |
| `TAMAR_SLA_WORKER_MODE` | לא | `embedded` או `external` |
| `TAMAR_EMAIL_DOMAIN` | לא | סיומת `@domain` לכתובת הנגזרת בפרופילי משתמשים |
| `ITZI_ENABLED`, `ITZI_SUPPORT_V22_ENABLED` | לא | `true` להפעלה, `false` לכיבוי |
| `ITZI_RATE_LIMIT_PER_MINUTE` | לא | `1` עד `10000` |
| `ITZI_PRESENCE_HEARTBEAT_SECONDS`, `ITZI_PRESENCE_TTL_SECONDS`, `ITZI_PRESENCE_SWEEP_SECONDS` | לא | תזמון פעימה, תפוגה וסריקה של IT‑Zi בשניות |
| `ITZI_REPORT_MAX_BYTES` | לא | נפח מסמך בין 1 KB ל־8 MB |
| `ITZI_IDENTITY_ISSUER`, `ITZI_IDENTITY_JWKS_URI`, `ITZI_IDENTITY_AUDIENCE`, `ITZI_IDENTITY_PROVIDER` | מותנה | ארבע הגדרות יחד במסלול IT‑Zi שמשתמש במאמת נפרד |

קובץ השרת נקרא לפי מיקום היישום גם כשמפעילים אותו מתיקייה אחרת. הגדרות חופפות בקובץ גוברות על ערכים יורשים. הפעלת IIS בסביבת הארגון עדיין צריכה להשתמש במקורות ובכתובות של הפריסה המאושרת.
