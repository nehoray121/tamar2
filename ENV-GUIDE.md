# הגדרות הסביבה של תמר

תמר קוראת לשני קובצי הגדרות פעילים. צור או ערוך את `tamar-front/.env` עבור הממשק ואת `tamar-server/.env` עבור השרת. כל קובץ נמצא ליד `package.json` של היישום שלו. Git מתעלם מקובצי ENV. אחסן גיבויים מחוץ לתיקיות היישום והעבר ערכים סודיים דרך ערוץ ההגדרות המאושר של סביבת הפריסה.

## מעבר בין LOCAL ל־PROD

| הגדרה | LOCAL | PROD |
| --- | --- | --- |
| `VITE_TAMAR_LOGIN_MODE` | `LOCAL` | `PROD` |
| `VITE_API_BASE_URL` | מקור שרת תמר המקומי, למשל `http://127.0.0.1:4000` | מקור השרת ב־HTTPS שאושר לפריסה |
| `NODE_ENV` | `development` | `production` |
| `AUTH_MODE` | `personal_number` | `verified_personal_number` עבור Windows ו־JWT, או `windows` בפריסה עם Cookie |
| `CLIENT_ORIGINS` | מקורות הממשק המקומי, כולל הפורט | מקורות HTTPS ארגוניים מורשים |

שנה את הערכים בקבצים הראשיים והפעל מחדש את השרת. לפרונט, ‏`npm run dev` משמש ל־LOCAL. פקודת `npm run build:production` דורשת `PROD` וכתובת API ב־HTTPS. בנייה במצב LOCAL נחסמת כדי להשאיר את מסך הפיתוח מחוץ לחבילה הארגונית. שינוי כתובת השרת לאחר בניית הפרונט דורש בנייה חוזרת.

ב־PROD כתובת ה־API חייבת להיות באותו מקור HTTPS של הממשק, כולל הפורט. במסלול `verified_personal_number` הדפדפן שולח בקשת POST ריקה ל־`/api/auth/me`. אין צורך בפרופיל SharePoint או בשאילתת AD נוספת של תמר לצורך כניסה רגילה.

שמרו על המימוש הארגוני ב־`tamar-server/src/shared/auth/getVerifiedWindowsPersonalNumber.js`. מספיק לייצא פונקציית CommonJS שמקבלת `req` ומחזירה מחרוזת, באופן ישיר או אסינכרוני. אין צורך להוסיף לה מאזין. אם מודול ישן כבר מייצא גם `createIisWindowsIdentityListener`, בדיקותיו נשמרות. תשתית תמר ב־`iisWindowsLogin.js` בודקת את ה־Named Pipe של iisnode, הוכחת IIS ומשתני הזיהוי לפני קריאה לפונקציה בכניסה ובחידוש. המזהה הוא 1–32 אותיות לטיניות או ספרות, עם שמירה על רישיות ואפסים מובילים.

IIS צריך לבצע Windows Authentication ולקדם את `AUTH_USER,LOGON_USER,AUTH_TYPE`. שני שמות החשבון חייבים להתאים לדומיין ולמזהה, וסוג האימות צריך להיות Negotiate, Kerberos או NTLM. נדרשת גם כותרת פנימית יחידה `X-Tamar-IIS-Identity-Key` שתואמת ל־`TAMAR_IIS_IDENTITY_KEY`. על IIS לחסום עותקים חיצוניים של הכותרות השמורות לפני הוספתן ולהגביל גישה ישירה למאזין. אין לחשוף את המפתח לדפדפן או ללקוחות IT‑Zi. העברת שלושת המשתנים לבדה אינה מספיקה. IT‑Zi משתמש בשער אימות נפרד ובבדיקות הרשאות משלו.

## תאימות שרת היסטורית לבדיקות מבודדות בלבד

ממשק PROD הנוכחי דורש אימות Windows. לבדיקות שרת היסטוריות בלבד אפשר להפעיל תאימות בשרת באמצעות `AUTH_MODE=sharepoint_personal_number` ו־`NODE_ENV=test`. מקור הפרונט, `VITE_API_BASE_URL` ו־`CLIENT_ORIGINS` צריכים להיות מקומיים. `MONGODB_URI` צריך להצביע על שרת MongoDB סינתטי יחיד ב־loopback עם `directConnection=true`. המופע מאזין ל־`127.0.0.1`. השמט את `TAMAR_AUTH_MODE` במצב זה. אין צורך במשתני `SSO_*` או ב־`SHAREPOINT_IDENTITY_SOURCE`.

המספר האישי במסלול זה הוא הצהרת דפדפן. תגובת האימות מסומנת `client-asserted`. מי שיכול לשלוח בקשה עם מספר חשבון אחר יכול לקבל את הרשאות אותו חשבון. הפרונט מקבל הצהרה כזו רק כשגם הוא וגם כתובת ה־API מקומיים והשרת מחזיר במפורש את מצב התאימות. בפריסה רגילה יש להשתמש באימות המאומת.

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
| `PORT` | כן | פורט TCP בין `1` ל־`65535` בפיתוח. במסלולי Windows מתקבל named pipe מתהליך iisnode |
| `CLIENT_ORIGINS` | כן | רשימת מקורות מופרדת בפסיקים. ב־PROD מקורות HTTPS שאינם loopback |
| `LOG_LEVEL` | כן | `error`, ‏`warn`, ‏`info`, ‏`debug` |
| `MONGODB_URI` | כן | מחרוזת החיבור הקיימת ל־MongoDB. יש לשמור באופן סודי, כולל פרטי החיבור אם הם קיימים |
| `MONGODB_DATABASE` | כן | `tamar_management` |
| `AUTH_MODE` | כן | `personal_number` לפיתוח. ב־production מותרים רק `verified_personal_number` ו־`windows` |
| `IISNODE_VERSION` | iisnode | מתקבל מהתהליך בעת הפעלת השרת. אין לדמות אותו בקובץ |
| `TAMAR_WINDOWS_AUTH_DOMAIN`, `TAMAR_IIS_IDENTITY_KEY` | Windows עם JWT | במימוש הפיתוח נדרשים שם דומיין Windows ומפתח סודי בן 64 תווי הקסדצימל באותיות קטנות. שמרו על ההגדרות המאושרות של הארגון |
| `TAMAR_SESSION_SIGNING_KEY` | Windows עם JWT | מפתח קיים בן 32 בתים בקידוד Base64 |
| `TAMAR_SESSION_TTL_SECONDS`, `TAMAR_SESSION_MAX_SECONDS` | לא | חיי JWT וחיי הפעלה מרביים, ברירות המחדל הן 300 ו־28800 שניות בהתאמה |
| `AD_DOMAIN`, `WINDOWS_AUTH_KEY_PATH`, `WINDOWS_AUTH_REPLAY_DIRECTORY`, `WINDOWS_AUTH_TRUST_BOUNDARY_VERIFIED` | Windows עם Cookie | שמרו על תצורת שער האימות המאושרת של התקנה זו |
| `SHAREPOINT_IDENTITY_SOURCE` | מותנה | `gateway` לצד `AUTH_MODE=sharepoint` כאשר השער הארגוני מספק הוכחה חתומה. בהיעדר הערך, אימות SharePoint נשאר חסום |
| `IDENTITY_SIGNING_KEY` | כן | השתמש במפתח הקיים. לפחות 32 בתי UTF‑8 |
| `PERSONAL_NUMBER_PATTERN`, `SSO_PERSONAL_NUMBER_PATTERN` | לא | ביטויים רגולריים לצורכי תאימות של מסלולי זהות קיימים. אין מגבלת 10 תווים במזהי חשבונות במסלול LOCAL הנוכחי |
| `TAMAR_AUTH_MODE` | מותנה | בורר תאימות למסלול החתום. `organizational-sso` או `local-personal-number`. אינה חלק מתצורת `personal_number` |
| `AUTH_CLOCK_TOLERANCE_SECONDS`, `AUTH_TOKEN_MAX_LENGTH` | לא | סבילות שעון ואורך מרבי של הוכחת זהות במסלול החתום |
| `SSO_ISSUER`, `SSO_JWKS_URI`, `SSO_AUDIENCE`, `SSO_PROVIDER_KEY`, `SSO_ALLOWED_ALGORITHMS`, `SSO_PERSONAL_NUMBER_CLAIM` | מותנה | חובה במסלול החתום `access_token` ובמסלול SharePoint עם שער |
| `SSO_SUBJECT_CLAIM`, `SSO_DISPLAY_NAME_CLAIM`, `SSO_EMAIL_CLAIM`, `SSO_TOKEN_TYPE`, `SSO_SCOPE_CLAIM`, `SSO_REQUIRED_SCOPES` | לא | מיפוי תביעות וסינון במסלול החתום הקיים. זוג הגדרות ה־scope נכתב יחד |
| `LIVE_DASHBOARD_MODE` | לא | `OPEN_ONLY` או `PENDING_APPROVALS` |
| `TAMAR_SLA_WORKER_MODE` | לא | `embedded` או `external` |
| `TAMAR_EMAIL_DOMAIN` | לא | סיומת `@domain` לכתובת הנגזרת בפרופילי משתמשים |
| `ITZI_ENABLED`, `ITZI_SUPPORT_V22_ENABLED` | לא | `true` להפעלה, `false` לכיבוי |
| `ITZI_RATE_LIMIT_PER_MINUTE` | לא | `1` עד `10000` |
| `ITZI_PRESENCE_HEARTBEAT_SECONDS`, `ITZI_PRESENCE_TTL_SECONDS`, `ITZI_PRESENCE_SWEEP_SECONDS` | לא | תזמון פעימה, תפוגה וסריקה של IT‑Zi בשניות |
| `ITZI_REPORT_MAX_BYTES` | לא | נפח מסמך בין 1 KB ל־8 MB |
| `ITZI_IDENTITY_ISSUER`, `ITZI_IDENTITY_JWKS_URI`, `ITZI_IDENTITY_AUDIENCE`, `ITZI_IDENTITY_PROVIDER` | מותנה | ארבע הגדרות יחד במסלול IT‑Zi שמשתמש במאמת נפרד |

שרת תמר קורא את `tamar-server/.env` לפי מיקום היישום. ערכים שכבר קיימים בתהליך, כולל ערכים שהגיעו מ־IIS, נשמרים גם כאשר יש בקובץ ערך ריק או שונה. רק משתנים חסרים נטענים מהקובץ. ערך ריק שכבר הוגדר בתהליך נשמר ועלול להיכשל בבדיקת שדה חובה. אם קיים `TAMAR_AUTH_MODE` ישן בעת הפעלת `personal_number`, יש לבדוק גם את סביבת ההפעלה. השרת אינו מוחק משתנים מהתהליך.
