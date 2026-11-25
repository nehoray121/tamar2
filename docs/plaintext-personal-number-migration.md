# התקנה והסבה מקומית לחוזה הזהות הסופי

`User.personalNumber is the canonical plaintext String identity field.`

זהו הנוהל הפעיל. דוח המעבר הקודם נשמר בראיות ההיסטוריות תחת `artifacts/plaintext-personal-number/20261004T082445Z/` ובצילום הבסיס של הריצה הסופית. מצב הביניים, השלמה בזמן login ו־`legacy_missing` אינם נתמכים באפליקציה הנוכחית.

## התקנה חדשה

התקינו dependencies בשורש וב־`tamar-server`, הפעילו MongoDB replica set מקומי, ואז `npm run dev:tamar`. ה־seed כותב מספרים סינתטיים כמחרוזות בלבד ובודק את האינדקסים המוצהרים. הוא אינו דורש סוד של גיבוב מספר אישי. `IDENTITY_SIGNING_KEY` נוצר מקומית לצורך חתימת חדרי realtime ואישורי מחיקה בלבד; ב־SSO יש להגדיר מפתח חתימה באורך 32 בתים לפחות לפי [מדריך משתני הסביבה](../ENV-GUIDE.md). אין לשנות חשבון אצל ספק זהות כחלק מהתקנה זו.

מסד ישן עם מספר חסר או בעל סוג שגוי חוסם startup ו־seed. יש לבחור באחד המסלולים הבאים. אין הסבה אוטומטית בזמן הפעלת האפליקציה.

## א — שימור מידע מקומי

עצרו את שרת Tamar ואת ספק ההזדהות המקומי בזמן ההסבה; קחו גיבוי מקומי פרטי לפי הצורך. אין להפעיל כותבים אחרים במהלך dry-run, apply ו־finalize. הכלי מחוץ ל־`tamar-front/src`, תחת `tamar-server/migrations/`, ונקרא רק בפקודת מנהל מפורשת.

הכינו קובץ JSON פרטי ממקור מוסמך: `version:1`, תיאור `source`, ומערך `users` של `{userId, personalNumber, externalIdentity:{provider,subject}}`. שמרו את מזהי הרשומות הקיימות ואת המספר המלא המדויק כמחרוזת. אין להשלים מספר מתוך ארבע ספרות או להמציא מספר חסר. אם בקשה ראשונית ישנה טרם יצרה User, אפשר לצרף `requests` של `{requestId, personalNumber, externalIdentity:{provider,subject}}` ממקור מוסמך לאותה זהות.

```powershell
# URI מפורש; הוא אינו נטען אוטומטית מ־.env.
$env:PERSONAL_NUMBER_MIGRATION_URI = 'mongodb://127.0.0.1:27017/?replicaSet=rs0'
node tamar-server/scripts/migrate-personal-numbers.js --database=tamar_dev --source=C:/private/trusted-identities.json --local-format --dry-run --finalize

# רק אחרי dry-run תקין; פעולה מפורשת שמשמרת מזהים ומידע עסקי.
node tamar-server/scripts/migrate-personal-numbers.js --database=tamar_dev --source=C:/private/trusted-identities.json --local-format --apply --confirm-database=tamar_dev --finalize
```

אם נדרשת הוכחה מול hash ישן, הגדירו את המפתח הישן באופן פרטי במשתנה סביבה והוסיפו `--hmac-key-env=TAMAR_LEGACY_HMAC_KEY` לשתי הפקודות. סוד זה נקרא רק בפקודת ההסבה, ואינו משמש שום תהליך runtime. כאשר כל המשתמשים כבר קנוניים, ניקוי אינו דורש מקור או מפתח. לפורמט ארגוני אחר השתמשו ב־`--pattern=...` במקום `--local-format`; פורמט מקומי נשאר שבע או תשע ספרות.

ה־dry-run בודק את כל המשתמשים, סוגי הנתונים, חסרים, כפילויות מספרים, provider/subject והתנגשויות מקור. חוסר במקור או הוכחה שגויה חוסמים את כל הכתיבות. Apply ברירת מחדל טרנזקציונית; היא אינה ממירה Number ל־String, משנה מספר שכבר קנוני או כותבת דגל מעבר. הסרת האינדקס הישן נעשית רק עם `--finalize`, אחרי commit ובדיקה טרייה שכל הרשומות הושלמו. אין `syncIndexes()`.

הניקוי כולל הסרת `personalNumberLookupHash`, `personalNumberLast4`, `personalNumberMigrationState` מ־Users ומ־snapshots ישנים של בקשות גישה. בקשה ראשונית ממתינה מקבלת רק מקור מאומת; בקשה של משתמש קיים או החלטה סופית אינה שומרת עותק מספר מיותר. מפתחות בקשות מומרים ל־provider/subject ובקשות כפולות חוסמות הסבה. cutoffs ישנים שמפתחם היה hash של מספר מוסרים; cutoffs של provider/subject נשמרים. הדבר מיועד למסד מקומי לפני פריסה ראשונה, ללא credentials ישנים בפרודקשן. יש להתחבר מחדש לאחר ההסבה; אין לייבא sessions ישנים לסביבה החדשה.

הכלי מאמת את שני אינדקסי הזהות ומשמר אינדקסים אחרים. הרצה חוזרת על מסד סופי כותבת אפס שינויים. הפלט כולל ספירות, מזהי רשומות וקודי בעיה בלבד; אינו מדפיס מקור, מספרים, URI, מפתחות או שגיאות MongoDB גולמיות.

## ב — איפוס מקומי מפורש

**הפקודה הבאה מוחקת את כל המידע המקומי ב־`tamar_dev` ומזריעה נתונים סינתטיים מחדש.** היא אינה מוחקת קוד או הגדרות. אין להריץ אותה כשנדרש לשמר מידע מקומי.

```powershell
npm run reset:tamar-dev
```

הפקודה מפעילה את `scripts/dev-tamar.cjs --seed-only --reset --confirm-reset=tamar_dev`. ה־seed דורש development, מצב הזדהות מקומי, שרת MongoDB ב־loopback, שם מסד `tamar_dev` ואישור זהה לשם המסד. לא הופעלה פקודה זו נגד המסד הרגיל כחלק מעבודת הקבלה. בדיקות אוטומטיות משתמשות בתהליך MongoDB חדש, ספרייה זמנית ופורטים נפרדים.

ראו [הדוח הסופי](final-plaintext-identity-contract.md) למצב האימות, הקבצים והראיות.
