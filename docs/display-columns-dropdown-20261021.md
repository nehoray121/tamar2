**תמר — גלילה וכפתור הוספת עמודה, 21.10.2026**

הושלם תיקון הפריסה בהגדרות תצוגה → פנייה בטבלה, כולל העדכון האחרון לאייקון פלוס משמאל לכיתוב „הוסף עמודה”.

**התוצאה**

- כפתור יחיד בכותרת „שדות בשורת פנייה”, לצד מונה העמודות. הכפתור פותח רשימת שדות; בחירה מוסיפה את השדה ושומרת באמצעות מנגנון השמירה האוטומטית הקיים.
- האייקון הוא פלוס בגודל 16×16 ובצבע הטקסט של הכפתור, משמאל לכיתוב ב־RTL. נשמרו גודל הכפתור, הרקע, המסגרת, הפינות וההתנהגות. אין כפתור פלוס נוסף או Select מקביל.
- כשנבחרו שש עמודות הכפתור מנוטרל. כשאין שדות זמינים, הרשימה נפתחת ומציגה הסבר.
- הכרטיסים קומפקטיים ואחידים, עם חיצי RTL ומחיקה. מספר העמודות בפריסת הכרטיסים מסתגל לרוחב הזמין, ללא הגדלת כרטיס בודד לרוחב האזור כולו.
- התפריט משתמש ב־PortalMenu הקיים, נשאר בגבולות המסך ותומך בחצים, Home/End, Enter, Escape, Tab ולחיצה מחוץ לתפריט. המיקוד חוזר לכפתור או לכרטיס החדש כשמגיעים למגבלה.

**הוכחת תיקון הגלילה**

בשחזור לפני התיקון, ב־1366×768 עם עמודה אחת או שלוש, התוכן היה בגובה 644 פיקסלים בתוך 626 פיקסלים זמינים. אזור עריכת העמודות עצמו תפס 344 פיקסלים. הגובה נבע מהכרטיסים, מרווחי האזור ושורת ההוספה הנפרדת; לא נמצא מינימום גובה כפוי באבות אזור העריכה.

לאחר התיקון, התוכן בגובה 497 פיקסלים בתוך 626 פיקסלים זמינים — עם עמודה אחת, שלוש או שש, בכהה ובהיר. אין אף אזור גלילה פעיל בתוכן במצבים האלה. ב־1024×640 גם עמודה אחת ושלוש נכנסות: 497 פיקסלים בתוך 498 זמינים. בשש עמודות ברוחב קטן, ובמסכים נמוכים או בזום מוגדל, נשמרת גלילה תקינה באזור התוכן כדי להגיע לכל הכרטיסים והפעולות.

לא נוספו `overflow:hidden`, הסתרת פסי גלילה או גובה קבוע לאזור העריכה. גובה העורך ירד לכ־202 פיקסלים בשורת כרטיסים אחת, ובוטלה שורת ההוספה הנפרדת בתחתית. [מדידות לפני](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/baseline.json), [מדידות פריסה לאחר התיקון](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/layout-results.json), [מדידות סופיות עם הפלוס](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-button-results.json).

**בדיקות שבוצעו**

- 24 בדיקות פריסה ב־Chrome: עמודה אחת, שלוש ושש; כהה ובהיר; 1560×1000, 1366×768, 1024×640 ו־390×720. אומתו גבולות התוכן, יישור הכרטיסים, כיווני החיצים והגעה לכל כפתור.
- 24 בדיקות בזום Chrome אמיתי: 125% ו־150%, חלונות 1366×900 ו־1280×720, שלוש כמויות העמודות ושתי ערכות הנושא. התפריט והפעולות נשארו נגישים. [מדידות](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/native-zoom-results.json).
- הוספה באמצעות מקלדת ועכבר, שינוי סדר פיזי ב־RTL, מחיקה, חסימת העמודה השביעית, התאמת התצוגה המקדימה, שמירה לשרת ורענון. נבדקו גם אפס עמודות, רשימה ריקה ורשימה של 35 שדות, כולל פתיחה במקלדת על הפריט האחרון כשהוא גלוי.
- לאחר החלפת החץ בפלוס: שש בדיקות נוספות בשתי ערכות הנושא אימתו את מיקום הפלוס, גודלו וצבעו, פתיחת הרשימה, הוספה, שמירה ורענון ומצב מנוטרל בשש עמודות.
- 83 בדיקות ממוקדות עברו. [יומן](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/unit-tests.log).
- שלוש בדיקות נסיגה עברו: שדות קיימים וחדשים בכהה ובהיר, טעינה לאחר רענון, תצוגה בפנייה אמיתית, סינון שדות שאינם זמינים ומגבלת שש עמודות. [תוצאות](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/browser-2026-10-21T18-00-06-813Z/results.json).
- הבנייה הסופית עברה, עם אזהרת גודל החבילות הקיימת. התוצר נכתב לתיקייה נפרדת ולא החליף את `tamar-front/dist`. [יומן](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/build-plus.log).

**צילומים סופיים של המסך המלא**

[עמודה אחת — כהה](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-dark-1-1366x768.png), [שלוש עמודות — כהה](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-dark-3-1366x768.png), [כפתור הפלוס והרשימה פתוחה](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-menu-dark-3.png), [שש עמודות — בהיר](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-light-6-1366x768.png), [רשימה פתוחה — בהיר](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/final-menu-light-3.png).

קוד הייצור שונה רק ב־[InquiryLayoutBuilder.jsx](C:/Users/nehor/Desktop/tamar/src/features/settings/components/InquiryLayoutBuilder.jsx), [TableColumnMenu.jsx](C:/Users/nehor/Desktop/tamar/src/features/settings/components/TableColumnMenu.jsx) ו־[liveDisplayPreview.css](C:/Users/nehor/Desktop/tamar/src/features/settings/components/liveDisplayPreview.css). בדיקות הדפדפן נמצאות ב־[display-columns-dropdown.cjs](C:/Users/nehor/Desktop/tamar/e2e/dashboard-settings-repair/display-columns-dropdown.cjs); בדיקות הבורר הקודמות עודכנו לכפתור ולתפריט החדש.

הבדיקות השתמשו בשרת האפליקציה וב־MongoDB מבודד עם נתונים סינתטיים. הקבצים העדכניים נקראו לפני עריכה; נשמרו השינויים המקבילים. לא הועברו תיקיות, לא נמחקו נתונים ולא בוצעו פעולות Git שמחזירות שינויים. תהליכי הבדיקה Node ‏25092 ו־MongoDB ‏24800 נסגרו לאחר אימות הבעלות, ולא נשארו מאזינים בפורטים 39421–39423. שרת הפיתוח הקיים נשאר פעיל. [אימות סגירה](C:/Users/nehor/Desktop/tamar-backup/artifacts/display-columns-dropdown-20261021/runtime-closed.json).
