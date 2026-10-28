# תיקון גרף הדשבורד ואזור שדות החדר בפנייה חדשה

תאריך: 04.10.2026 · מזהה ריצה: `20261004-ui`

ענף: `codex/tamar-dashboard-chart-and-new-inquiry-room-ui-fix`

שתי הבעיות שוחזרו ותוקנו באפליקציה המקומית. כרטיס הגרף מתאים את התוכן לגובה הזמין ללא גלילה פנימית. אזור החדרים כולל כותרת ומונה נפרדים, ושלושה בוררים עם תוויות גלויות, יישור RTL ורוחב מותאם לכרטיס.

## סיבת הגלילה בדשבורד והתיקון

הגרף הוא רכיב HTML/CSS מקומי, ללא Recharts. הגובה המוקצה לכרטיס נגזר משורות הגריד של הדשבורד. בתוך הכרטיס היו כותרת בגובה מינימלי 74px ומעטפת גרף עם `min-height: 160px`, שעלתה ל־210px בנוכחות עימוד. במקביל הכרטיס הוגבל ל־`height/max-height: 100%` וקיבל `overflow-y: auto`.

השחזור עם 13 קבוצות נתונים המחיש את הסתירה:

| תצוגה רגילה | גובה פנימי | גובה התוכן לפני | גובה התוכן אחרי |
| --- | ---: | ---: | ---: |
| 1366×768 | 252px | 284px | 252px |
| 1280×720 | 250px | 278px | 250px |
| 390×844 | 268px | 278px | 268px |

הוסרו גובהי המינימום הסותרים במעטפת. הכותרת מקבלת 64px, והתוויות והעימוד שומרים על גובה התוכן שלהם; שטח השרטוט מקבל את היתרה. נשמר מרווח אמיתי מעל השרטוט לתוויות הערכים, גם כשהעמודה מגיעה למקסימום הציר. הכרטיס משתמש ב־`overflow: visible`, ובדיקות הגאומטריה מוודאות שהתוכן אכן נכנס אליו.

מספר העמודות בעמוד מותאם לרוחב שנמדד באמצעות `ResizeObserver`, עד לתקרות הקיימות של 6/12. כל הנתונים נשארים זמינים דרך העימוד. עמודה יחידה ממורכזת בשטח השרטוט, הרווחים בין מספר עמודות שווים, ותוויות הקטגוריות יכולות להישבר לשורות. רוחב ציר Y מותאם למספר הספרות.

בתצוגה מורחבת, הכותרת והמסננים תופסים שורות לפי גובה התוכן והגרף מקבל שורה של לפחות 220px. במסך קצר וצר במיוחד, למשל 320×667, העמוד המורחב כולו גולל כדי לאפשר גישה למסננים ולגרף. אין גלילה בתוך כרטיס הגרף. נבדקה גם הגעה בפועל לתוויות ולעימוד בתחתית באמצעות גלילת העמוד.

## סיבת הבעיה באזור החדרים והתיקון

הכותרת, שלושה בוררים ומונה שדות החובה הוכנסו לשורת flex אחת בגובה 44px. לבוררים היו רוחבים קשיחים יחסית ו־`shrink-0`; יחד עם הכותרת והמונה הם חרגו מרוחב הכרטיס. ב־1366×768 המונה נחתך בגבול הכרטיס.

בכל בורר, התווית הפנימית והחץ צמצמו עוד את מקום הערך. הערך הוצג בשכבת טקסט מודגשת עם `truncate`, ומעליה היה select שקוף שלא נקשר לתווית גלויה. לכן גם שמות רגילים כגון Environment E1 נקטעו.

כעת הכותרת והמונה נמצאים בשורה משלהם. מונה החובה מציג הושלמו/סך הכול, לפי הנתונים שהטופס כבר מספק. שלושת הבוררים נמצאים ברשת שוות עמודות, עם תוויות מקושרות באמצעות `htmlFor/useId`, select גלוי, חץ יחיד ומיקוד מקלדת. כאשר רוחב התוכן בכרטיס הוא עד 560px, הבוררים נערמים אנכית. ההיררכיה נמצאת בתוך אזור התוכן הגולל של הטופס, כך שאינה דוחקת את השדות אל מחוץ למסך.

לא שונו לוגיקת יצירת הפנייה, מנגנון בחירת החדרים, השמירה האוטומטית או קובצי משתמשים/הזדהות/זהות.

## קבצים ששונו במשימה

| קובץ production | שינוי |
| --- | --- |
| `tamar-front/src/features/dashboard/components/PeriodicBarChart.jsx` | מדידת רוחב, עימוד מותאם ורוחב ציר Y |
| `tamar-front/src/features/dashboard/components/dashboardPeriodLayout.css` | חלוקת הגובה, מרווחי הגרף והתנהגות התצוגה המורחבת |
| `tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx` | מבנה הכותרת והבוררים, תוויות מקושרות ומונה חובה |
| `tamar-front/src/features/inquiries/components/roomFieldsCard.css` | קובץ חדש לעיצוב הממוקד וההתאמה לרוחב הכרטיס |
| `tamar-front/src/pages/NewInquiryPage/NewInquiryPage.jsx` | ייבוא סגנונות אזור החדרים |

בנוסף, `tests/dashboard-sla-chart.v2.test.cjs` עודכן בשורה אחת: נוספה תמיכת `useRef` להדמיית React הקיימת. לא הוסרו או הוחלשו assertions. כלי הבדיקה וצילומי המסך נמצאים בתיקיית הראיות.

העבודה התחילה בעץ עבודה עם שינויים קיימים רבים, כולל בקבצים הרלוונטיים. עותקי תחילת המשימה נמצאים ב־[`before-source`](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/before-source/), והפרש המשימה בלבד נמצא ב־[`task-changes.patch`](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/task-changes.patch).

## בדיקות ותוצאות

| בדיקה | תוצאה | לוג |
| --- | --- | --- |
| `npm run build` | עבר; Vite מציג אזהרת chunk גדול מ־500kB | [build.log](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/build.log) |
| `npm test` | 112/112 עברו | [frontend-tests.log](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/frontend-tests.log) |
| `node --test tests/dashboard-sla-chart.v2.test.cjs tamar-front/src/features/inquiries/__tests__/*.test.js` | 98/98 עברו | [dashboard-inquiry-tests.log](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/dashboard-inquiry-tests.log) |
| אותו סט ממוקד בתוספת `tamar-front/tests/settings-dashboard-ui.v1.test.cjs` | 134/146 עברו; 12 כשלים קיימים גם בקוד הבסיס | [אחרי](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/focused-tests.log), [בסיס](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/baseline-focused-tests.log) |
| `node artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/verify.cjs` | 109 תרחישים ורשומות אימות; ללא כשלים וללא שגיאות JavaScript | [verification.json](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/verification.json) |
| `node artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/edges.cjs` | שמות ארוכים, אפשרויות חסרות, שדות מושבתים ובחירת חדר עברו; נבדק חזותית ציר עם ערך 10000 | [edge-verification.json](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/edge-verification.json) |
| `git diff --check` עבור קובצי ה־JSX ששונו | עבר | ללא שגיאות whitespace |

מטריצת הדפדפן כוללת 96 שילובי גרף: ריק, עמודה אחת, שתי עמודות ו־13 עמודות; מצב רגיל ומורחב; בהיר וכהה; בגדלים 1920×1080, 1366×768, 1280×720, 1024×768, 390×844 ו־320×667. בכל שילוב נבדקו גובה התוכן לעומת הכרטיס, היעדר גלילה אופקית, גבולות התוויות והערכים, גובה השרטוט ומרכוז/ריווח העמודות.

נוסף לכך נבדקו 12 שילובי גודל/ערכת נושא של אזור החדרים, וכן פעולות: מעבר בכל 13 קבוצות העימוד, חזרה לעמוד קודם, פתיחת פירוט מעמודה, בחירת סביבה ועדכון תת־הסביבה והחדר בעקבותיה, מעבר Room A → Room B → Room A עם שחזור טיוטה, וסדר Tab עם מיקוד גלוי. בחירת תת־סביבה מתוך כמה אפשרויות נבדקה גם ברכיב production עם נתוני בדיקה מקומיים, כולל עדכון אפשרויות החדר ואימות outline של 2px. צילומי המסך המרכזיים נבדקו גם חזותית.

12 כשלי ההגדרות נובעים מהדמיית תלויות שאינה מכירה `CentralFieldEditor.jsx` ומציפיות CSS ישנות במסך ההגדרות. ההשוואה לקוד הבסיס נעשתה באמצעות `baseline-overlay.cjs`, המפנה קריאות source לעותקי תחילת המשימה בלי להחליף את הקבצים הפעילים. אותה רשימת 12 כשלים מופיעה לפני ואחרי; היא לא תוקנה במסגרת שינוי UI זה.

## ראיות לפני ואחרי

כל הראיות נמצאות ב־[`artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/`](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/).

| תרחיש | לפני | אחרי |
| --- | --- | --- |
| גרף עם עימוד, 1366×768 | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/before-multi-1366-compact.png) | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/after-multi-1366-compact.png) |
| גרף מורחב, 1366×768 | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/before-multi-1366-expanded.png) | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/after-multi-1366-expanded.png) |
| אזור החדרים, 1366×768 | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/before-inquiry-1366-light.png) | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/after-inquiry-1366-light.png) |
| אזור החדרים, 1024×768 | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/before-inquiry-1024-light.png) | [צילום](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/after-inquiry-1024-light.png) |

דוגמאות משלימות: [גרף ריק](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-empty-1366-compact-light.png), [עמודה אחת](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-one-1366-compact-light.png), [מורחב כהה](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-multi-1366-expanded-dark.png), [גרף במסך קטן לאחר גלילה](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-multi-320-expanded-light.png), [חדרים במובייל](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-inquiry-390-light.png), [חדרים בכהה](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-inquiry-1366-dark.png), [מיקוד מקלדת](../artifacts/dashboard-and-new-inquiry-room-ui-fix/20261004-ui/screenshots/verified-inquiry-keyboard-focus.png).

## מגבלות האימות

- הבדיקות רצו ב־Chrome מקומי מול `http://127.0.0.1:5173`, באמצעות חשבון פיתוח. לא בוצעה בדיקת דפדפנים נוספים או התקנה בסביבת production.
- מקרי הקצה של נתוני הגרף סופקו באמצעות החלפת תגובת dashboard בתוך פרופיל בדיקה פרטי. מעבר החדרים והטיוטה נבדק באפליקציה המקומית עצמה. לא פורסמו פניות חדשות במסגרת הבדיקה.
- שמות ארוכים במיוחד עדיין יכולים להתקצר בתוך select חד־שורי; השם המלא נשאר זמין בתפריט הבחירה וב־`title`. שמות ההיררכיה הרגילים ששוחזרו נראים כעת במלואם.
- סט בדיקות ההגדרות הוותיק עדיין כולל את 12 הכשלים המתועדים לעיל.
