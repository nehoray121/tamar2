# ייצוא Excel מלוח הבקרה — TAMAR

מסמך זה מתעד את שלב היישום הראשון. הרחבת הפירוט, הקטגוריות והתרשימים, קבצי המסירה ותוצאות האימות העדכניות מתועדים ב־[דוח הרחבת הייצוא](dashboard-excel-details.md).

היישום מייצר כעת XLSX אמיתי מכפתורי Excel בגרסאות המורחבות של תרשים התקופות ושל תרשים ההתפלגות. הייצוא הקודם קרא ל־`exportDashboardCsv` והוריד CSV; פונקציית ה־CSV נשמרה. קוד הייצוא החדש משתמש באותם נתוני מקור ובאותם מסננים של לוח הבקרה.

**תלויות והפקת תרשימים**

הותקנו מהמרשם הרשמי של npm גרסאות נעולות: `exceljs@4.4.0` ליצירת הגיליונות ו־`jszip@3.10.1` לאריזת רכיבי התרשים. נוספה דריסת תלות מוגבלת ל־ExcelJS עבור `uuid@11.1.1`. גרסאות של חבילות קיימות אחרות לא שונו בהשוואה ל־lockfile שגובּה בתחילת העבודה. לא הותקן Excel ולא שונה Node.js.

ל־ExcelJS 4.4.0 אין כותב תרשימים מובנה: ראו [התיעוד הרשמי](https://github.com/exceljs/exceljs) ו[בקשת התמיכה בתרשימים](https://github.com/exceljs/exceljs/issues/141). לכן `nativeChart.js` הוא מתאם קטן ומבודד ל־OOXML, לפי [מבנה התרשים המתועד ב־Microsoft](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/how-to-insert-a-chart-into-a-spreadsheet). הוא מוסיף chart, drawing, relationships ו־content types לאחר יצירת הגיליונות. אין שירות המרה חיצוני, תמונות במקום תרשימים, פקודות מאקרו או חיבורי חוברות חיצוניים.

Pie, Doughnut, Column ו־Bar נפתחו ב־Excel כתרשימים מקוריים מהסוגים 5, ‎-4120, 51 ו־57 בהתאמה. שמות הסדרות, הקטגוריות והערכים מקושרים לתאים בגיליון הסיכום, עם ערכי cache תואמים. המתאם תומך גם בריבוי סדרות ובערימות; שני הווידג'טים הקיימים מפיקים Doughnut ו־Column של סדרה אחת. ספריית הייצוא נטענת רק בלחיצה על Excel.

`npm audit --omit=dev` דיווח על אפס חולשות בעץ התלויות המותקן. זו אינה סריקת קוד מלאה של חבילות דפדפן מוכנות: חבילת הדפדפן של ExcelJS מכילה קוד UUID משולב שאינו מוחלף באמצעות override. השימוש הקיים בחבילה הוא v4; [ההודעה הרשמית על החולשה](https://github.com/uuidjs/uuid/security/advisories/GHSA-w5hq-g745-h8pq) מתייחסת למסלולי v3/v5/v6 עם buffers. הייצוא שלנו אינו משתמש בעיצוב מותנה, שהוא מסלול ה־UUID של ExcelJS.

**הנתונים והחוברת**

- צילום הנתונים נעשה סינכרונית לפני טעינת ספריות והפקת ZIP. הוא מועתק לרשימת שדות מפורשת וננעל. שינוי מסנן במהלך ההפקה אינו מערבב בין גרסאות; שינוי משתמש, חדר או הרשאות מבטל את ההורדה.
- תגובת הנתונים משויכת למפתח הכולל משתמש, חדר ומסננים ולגרסת רשימת ההרשאות. הכפתור מושבת כשהתגובה אינה תואמת לבחירה הנוכחית או כשהטעינה נמשכת; שינוי הרשאות מחייב תגובה מורשית חדשה גם לפני הלחיצה.
- הייצוא כולל את כל `trend.items` המורשים, ולא את `inquiries` המוגבל ל־250 בתגובה או את עמוד התצוגה. קטגוריות ההתפלגות נלקחות לפני הגבלת התצוגה ל־10. לא נוספה קריאת API ולא שונתה אגרגציית השרת.
- ספירת כל קבוצה נבדקת מול חבריה, וכל פנייה חייבת להיות בהיקף המורשה ולהופיע לפחות בקבוצה אחת. ערכי KPI נבדקים מול הפירוט. חריגה עוצרת את הייצוא במקום להפיק דוח חלקי.
- `לוח בקרה` הוא הגיליון הראשון והפעיל: כותרת, מקור, סביבה וחדר, מסננים, טווח תאריכים, זמן ישראל, ארבעה מדדים, תרשים ומקרא מלא.
- `סיכום` כולל ספירות, אחוז מכלל השיוכים ואחוז מהפניות הייחודיות. סכומים ואחוזים משתמשים בנוסחאות עם תוצאות ראשוניות והגנה מחלוקה באפס. קטגוריות חופפות יכולות להסתכם ליותר מ־100% מהפניות; הדבר מוסבר בחוברת.
- `נתוני פניות` כולל 14 עמודות לפי החוזה הקודם, טבלת Excel מסוננת, כותרות קפואות, שורות מתחלפות וכותרות חוזרות בהדפסה. תאריכי ושעות פתיחה וסגירה נפרדים, מספרי פנייה וטלפון נשמרים כטקסט, ומחרוזות דמויות נוסחה נשארות טקסט. לא נוסף מספר אישי או שדה מוסתר.
- כל התאים המאוכלסים ממורכזים אופקית ואנכית, הגיליונות RTL, ומזהים מספריים מוצגים LTR. העיצוב משתמש ב־Arial, כחול כהה ותכלת, עטיפת טקסט, רוחבי עמודות מפורשים והדפסה לרוחב. מצב Light/Dark אינו משנה את סגנונות ה־XLSX.
- חוברת ריקה כוללת שורת גוף ריקה בטבלה, כנדרש לפתיחה תקינה ב־Excel; היא אינה נספרת כפנייה. חריגה ממגבלת שורות או אורך תא נעצרת בהודעה במקום לקצץ תוכן.

**קבצי היישום שהשתנו במסגרת עבודה זו**

| קובץ | שינוי |
| --- | --- |
| `package.json`, `package-lock.json` | שתי התלויות וה־override המוגבל |
| `tamar-front/src/features/dashboard/export/dashboardExportSnapshot.js` | צילום, הגבלת שדות ובדיקות התאמה |
| `tamar-front/src/features/dashboard/export/dashboardWorkbook.js` | שלושת הגיליונות, עיצוב והורדה |
| `tamar-front/src/features/dashboard/export/nativeChart.js` | תרשימים מקוריים וקישוריהם |
| `tamar-front/src/features/dashboard/hooks/useDashboardExport.js` | חיבור הייצוא לווידג'ט, טעינה ובדיקת הרשאות |
| `tamar-front/src/features/dashboard/hooks/useDashboardData.js` | שיוך תגובה למסננים ומוכנות לייצוא |
| `tamar-front/src/features/dashboard/hooks/useUrgencySelection.js` | קבוצות מלאות לפני קיצוץ התצוגה ושמירת מפתחות דחיפות |
| `tamar-front/src/features/dashboard/components/DashboardFilterToolbar.jsx` | מצב כפתור הייצוא |
| `tamar-front/src/features/dashboard/components/PeriodicTrendCard.jsx` | החלפת פעולת CSV ב־XLSX |
| `tamar-front/src/features/dashboard/components/UrgencyBreakdownCard.jsx` | כפתור ייצוא ההתפלגות |
| `tamar-front/src/pages/DashboardPage/DashboardPage.jsx` | העברת הקשר המקור והנתונים |

נוספו גם `tamar-front/tests/dashboardExcelExport.test.mjs`, `tamar-front/tests/fixtures/dashboardExportFixture.mjs`, `e2e/dashboard-excel-export/export.spec.cjs`, `playwright.dashboard-excel.config.cjs`, `tamar-front/scripts/prove-dashboard-charts.mjs`, `scripts/verify-dashboard-excel.ps1` ומסמך זה. קבצים קיימים גובּו לפני השינוי תחת `artifacts/dashboard-excel-20261014/before`. עבודות מקבילות בענפים אחרים של הקוד נשמרו; לא בוצעו החלפת ענף, commit או פריסה.

**אימות ושחזור**

```text
node --test tests/dashboardExcelExport.test.mjs
node --test tests/settings-dashboard-ui.v1.test.cjs tests/dashboard-sla-chart.v2.test.cjs
node node_modules/@playwright/test/cli.js test --config playwright.dashboard-excel.config.cjs
node node_modules/vite/bin/vite.js build --outDir artifacts/dashboard-excel-20261014/node20-build
node scripts/prove-dashboard-charts.mjs
powershell -NoProfile -File scripts/verify-dashboard-excel.ps1
```

בדיקות היחידה: 10 עברו, כולל 10,000 פניות ו־100 קטגוריות, טקסטים ארוכים, נוסחאות מדומות, תאריכים ושעון קיץ, אפס ותוצאה אחת. 94 בדיקות רגרסיה עברו. בדיקות ובנייה עברו גם באמצעות Node 20.11.1 הקיים במחשב. הבנייה מציגה אזהרת גודל chunk: רכיב Excel נטען בנפרד בלחיצה, כ־307KB לאחר gzip.

כל 8 בדיקות הדפדפן עברו. הן מייצאות דרך הכפתורים האמיתיים מול נתונים סינתטיים בלבד בפורט 5195, עם חסימת חיבורי שרת יוצאים וללא DB. הן מכסות עימוד, טווחי תאריכים, יום/שבוע/חודש, SLA, ריבוי קטגוריות, שני מצבי ערכת נושא, שינוי מסנן בזמן הפקה, ביטול בעקבות שינוי הרשאות ורענון הרשאות לפני לחיצה. Dark נבחר דרך כפתור המערכת ונבדק ב־DOM, וסגנונות הגיליונות והתרשימים הושוו בין שתי ערכות הנושא. לא נטען בהן שאלגוריתם השבוע של fixture מאמת מחדש את אלגוריתם השרת; הייצוא שומר את קבוצות המקור כפי שהתקבלו.

| דוגמה | פניות ייחודיות | שיוכים | קטגוריות |
| --- | ---: | ---: | ---: |
| `samples/distribution.xlsx` | 72 | 96 | 6 |
| `samples/period.xlsx` | 72 | 72 | 18 |
| ריבוי קטגוריות בדפדפן | 360 | 480 | 18 |
| בדיקת נפח | 10,000 | 13,334 | 100 |

15 הורדות דפדפן עברו בדיקת ZIP/XML וכל ה־relationships, קריאה עצמאית ב־openpyxl, התאמת ספירות וערכי התרשים, וכן פתיחה רגילה ב־Excel 16 דרך Object Model. נבדקו עותקים זהים לפי SHA-256, עם `DisplayAlerts=true` ו־[מצב הפתיחה הרגיל המתועד](https://learn.microsoft.com/en-us/office/vba/api/excel.workbooks.open), ללא מצב תיקון. Excel זיהה את סוג התרשים וקישורי הסדרה, שמר את `00000001`, ולא הציג `#####` בתאי מזהה/תאריך/שעה/טלפון שנדגמו בתחילת, אמצע וסוף הפירוט. לא נמצאו שגיאות נוסחה במדדים ובסיכום.

כל התוצרים והיומנים תחת `artifacts/dashboard-excel-20261014`: `browser-results.json`, `node20-tests.log`, `regression-tests.log`, `node20-build.log`, `npm-audit-final.json`, `independent-structure-verification.json`, `excel-verification.json`, ארבע הוכחות סוגי תרשים ב־`proof`, ושתי דוגמאות המסירה ב־`samples`.

**גבולות האימות**

במחשב מותקנת גרסת Excel חינמית המגבילה עריכת קבצים מקומיים. הקבצים נפתחו כקריאה בלבד למרות שאין הגנת גיליון. לכן בדיקת שינוי תא ועדכון התרשים בפועל לא הושלמה; הוכחו אובייקט התרשים, סוגו, הנתונים וקישורי התאים. יצוא PDF נכשל ב־0x800A03EC; יצוא PNG של תרשים החזיר קובץ ריק ואינו נחשב הצלחה. אין לטעון שעריכה ידנית או הדפסה חזותית עברו בדיקה.

נשמר צילום מסך ממשי של החלק העליון של חוברת ההתפלגות ב־`excel-screenshots/distribution-dashboard-top.png`. בהמשך שולחן העבודה ננעל, ולכן לא הושלם צילום גיליון הנתונים והתרשים המלא. תצוגות הביניים של Artifact Tool אינן צילום Excel: מנוע הייבוא שלהן אינו משמר כאן RTL וחלק מהטקסט המספרי, ולכן הן אינן משמשות הוכחה לייצוג המזהים או לתאימות Excel. נתוני הקבצים המקוריים נשארו תקינים ונבדקו בנפרד.

לא בוצעה העלאה ל־OneDrive, לא שונו הגדרות אבטחה, לא בוצעה פריסת ייצור ולא בוצעו פעולות מסד נתונים, מיגרציות או הקצאת מספרי פנייה.
