# הפעלה והתחברות של תמר

**דרך ההתחברות:** `VITE_TAMAR_LOGIN_MODE=LOCAL` או `PROD` בתוך `tamar-front/.env`.
**כתובת השרת:** `VITE_API_BASE_URL=http://127.0.0.1:4000` באותו קובץ. שתי ההגדרות עצמאיות.

## קבצים פעילים ומעבר מההגדרות הישנות

עורכים רק `tamar-front/.env` ו־`tamar-server/.env`. קבצי `.example` הם תיעוד. אין ליצור `.env.local`, `.env.development`, `.env.production` או וריאציות אחרות: טעינת הפרונט והשרת תעצור עם שמות הקבצים הנוספים כדי למנוע דריסה שקטה.

השרת טוען את `tamar-server/.env` מנתיב קבוע ביחס לקוד. ערכים שהוגדרו בקובץ קודמים לערכים באותו שם שהתקבלו מתהליך האב. הסקריפטים `start` ו־`dev` משתמשים באותו מנגנון טעינה.

ב־LOCAL משאירים `NODE_ENV=development` ו־`AUTH_MODE=personal_number`. ב־PROD מגדירים AUTH_MODE=sharepoint. הכניסה דורשת מקור זהות ארגוני מאומת בצד השרת. סביבת היעד טרם סיפקה מנגנון שמתאים לכניסת תמר. בשני המצבים משאירים את מפתח `IDENTITY_SIGNING_KEY` הקיים.

## מקומי

לעבודה רציפה פותחים שני מסופים. מריצים `npm start` מתוך `tamar-server` ו־`npm run dev` מתוך `tamar-front`, ומשאירים אותם פועלים. גם `npm run dev` בשרת מפעיל כעת תהליך קבוע. אחרי עדכון התקנה עוצרים פעם אחת את הפקודות הישנות במסופים שלהן ומפעילים מחדש. תהליך שכבר רץ עם `--watch` ממשיך להשתמש בהגדרות ההפעלה הישנות עד שעוצרים אותו.

בפיתוח שדורש טעינה אוטומטית בעקבות עריכת קוד אפשר לבחור `npm run dev:watch` בכל אחת מהתיקיות. במחשב שמארח שירות ארגוני, מנהל השירות צריך להפעיל את פקודת השרת מתוך תיקיית ההתקנה ולשמור את פלט השרת. `GET /api/health` מחזיר את זמן הריצה של התהליך. `GET /api/health/ready` בודק גם את החיבור למסד. אירוע `server.listening` בלוג כולל את הפורט ואת ה־PID.

בפריסה ל־SharePoint בונים מחדש עם `VITE_TAMAR_LOGIN_MODE=PROD` ו־`VITE_API_BASE_URL` בכתובת HTTPS שנגישה **מדפדפן המשתמש**, ללא `/api`. ה־API ו־Socket.IO משתמשים באותה כתובת. שרת ה־HTTPS או ה־proxy צריך להעביר את `/api/` וגם את `/socket.io/` כולל שדרוג WebSocket. את מקור עמוד SharePoint מוסיפים ל־`CLIENT_ORIGINS`. מפיצים את כל תוכן `dist` מאותה בנייה.

`tamar-front/.env`:

```env
VITE_TAMAR_LOGIN_MODE=LOCAL
VITE_API_BASE_URL=http://127.0.0.1:4000
```

הערכים הרלוונטיים ב־`tamar-server/.env`:

```env
NODE_ENV=development
PORT=4000
CLIENT_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
LOG_LEVEL=info
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DATABASE=tamar_management
AUTH_MODE=personal_number
PERSONAL_NUMBER_PATTERN=^[A-Za-z0-9]{1,10}$
IDENTITY_SIGNING_KEY=REPLACE_WITH_YOUR_EXISTING_PRIVATE_KEY_AT_LEAST_32_BYTES
```

אלה דוגמאות ללא סודות. בהתקנה קיימת שומרים את ה־URI האמיתי, המפתח הפרטי, הגדרות הדואר, ITZI ויתר הגדרות התפעול. אין להחליף מפתח קיים במציין המקום ואין לשנות את `tamar_management`. MongoDB הקיים ממשיך לפעול; אין seed, reset או יצירת משתמשים.

בחלון ראשון:

```powershell
Set-Location "$env:USERPROFILE\Desktop\tamar\tamar-server"
npm run dev
```

בחלון שני:

```powershell
Set-Location "$env:USERPROFILE\Desktop\tamar\tamar-front"
npm run dev
```

פותחים `http://127.0.0.1:5173`. הפרונט משתמש בפורט 5173 ועוצר אם הוא תפוס. השרת משתמש בפורט שב־ENV. נדרשים Node התואם לפרויקט (שרת: 20.11.1 ומעלה) והתלויות המותקנות הרגילות. הסקריפט אינו מתקין תלויות.

לאחר שינוי ENV בשרת מפעילים מחדש את השרת. לאחר שינוי בפרונט מפעילים מחדש את Vite ומרעננים את הדפדפן. משתני Vite שסותרים את הקובץ גורמים לעצירה עם שם המשתנה. ערכי ה־ENV של השרת נטענים לפני מודולי האפליקציה.

**LOCAL מוגבל ל־Vite development ולכתובת דפדפן loopback**, כגון `127.0.0.1` או `localhost`. LOCAL אינו נתמך בבנייה או ב־preview; ניסיון כזה נכשל בהודעה מפורשת. אפשר להשתמש ב־LOCAL מול שרת API לבחירתך, גם מרוחק. `PROD` מתאר את מקור הזהות SharePoint, בנפרד מ־NODE_ENV וממצב Vite: ניתן להפעיל Vite עם PROD, והכניסה תלויה באימות עצמאי בצד השרת.

## חוזה ההתחברות והמצב השמור

הלקוח המקומי שולח לשרת תמר:

```http
POST /api/auth/me
X-Tamar-Personal-Number: 0012345
Content-Type: application/json

{"personalNumber":"0012345"}
```

מספר אישי נשמר כמחרוזת מדויקת, לרבות אפסים מובילים ואותיות גדולות וקטנות. הלקוח שולח מזהי ASCII הניתנים להעברה ישירה ב־`X-Tamar-Personal-Number`. למזהים שדורשים קידוד הוא שולח `X-Tamar-Personal-Number-Encoded` עם `encodeURIComponent`. Socket.IO שולח את המחרוזת המקורית ב־`auth.personalNumber`.

ב־PROD פונקציית `getSharePointCurrentUser()` מחזירה את המספר מתוך `UserName`. הפרונט שולח אותו בגוף הבקשה ל־`POST /api/auth/me`. השרת דורש זהות מאומתת לפני איתור המשתמש במונגו. סביבת יעד שאין בה אימות כזה תציג חסימה.

הטופס המקומי מוצג גם כשה־API אינו פועל. כשל שליחה, CORS או דחיית גישה מוצגים בטופס. רק מספר שאושר בשרת נשמר תחת `tamar:local-personal-number:v2`, עם מצב הכניסה וכתובת השרת. גם מספר שמור נבדק מחדש בשרת לפני כניסה. מפתח האסימון הישן `tamar:local-persistent-session:v1` נמחק באופן ממוקד. שינוי מצב או כתובת מבטל שימוש בהקשר הקודם, ותגובות מאוחרות נבלמות בבדיקות דור הבקשה. אין מחיקה גורפת של אחסון, טיוטות או העדפות. יציאה מסיימת את ההקשר בדפדפן; אין session שרת לבטל במסלול זה.

## כתובות ו־CORS

כתובת הבסיס היא origin של השרת **ללא `/api` או נתיב אחר**. ההגדרה מרוכזת ב־`tamar-front/src/config/runtimeConfiguration.js`; כתובת עם `/api` נדחית כדי למנוע `/api/api`. HTTP ו־Socket.IO משתמשים בכתובת אחת. אין proxy שמחליף אותה ב־localhost. מימוש הגישה לפרופיל נמצא בפונקציית האינטגרציה של ההתקנה.

`CLIENT_ORIGINS` מכיל מקורות מדויקים מופרדים בפסיקים, ללא נתיב. ב־PROD מעבירים ב־proxy את `Authorization` ואת `If-Match` גם בפעולות כתיבה. Socket.IO משתמש באותה רשימת מקורות. בפרודקשן נדרשים מקורות HTTPS שאינם loopback. מקור הוא כתובת העמוד בדפדפן.

## פרודקשן

`tamar-front/.env`:

```env
VITE_TAMAR_LOGIN_MODE=PROD
VITE_API_BASE_URL=https://tamar-api.example.org
```

מחליפים את `https://tamar-api.example.org` בכתובת שרת תמר האמיתית. ב־`tamar-server/.env` מגדירים `NODE_ENV=production` ו־`AUTH_MODE=sharepoint` ומעדכנים את `CLIENT_ORIGINS` למקור SharePoint האמיתי, למשל `https://sharepoint.example.org`. שומרים URI, מפתח ונתונים קיימים; הפורט הוא 4000 או הפורט שבחרת. מבנה הקבצים, ערכי המצבים והגדרות החובה מפורטים ב[מדריך משתני הסביבה](../ENV-GUIDE.md).

מתוך `tamar-server`:

```powershell
npm start
```

מתוך `tamar-front`:

```powershell
npm run build
```

גם `npm run build:production` משתמש באותן בדיקות. מעלים את **תוכן `tamar-front/dist/`**, כולל `index.html` וכל `assets/`, למיקום ההפעלה הקיים ב־SharePoint, תוך שמירת המבנה. הבנייה משתמשת בנתיבי assets יחסיים. משמרים את חיבור עמוד האירוח הקיים לאפליקציה, את חיבור הפרופיל לעמוד ואת הניתוב; הבנייה אינה יוצרת עמוד ASPX או רישום ספריות חדש. שינוי משתני Vite מחייב **בנייה ופריסה מחדש**, ואז רענון. `npm run preview` מיועד לתצוגה מקומית של הבנייה בלבד ואינו מספק SharePoint.
