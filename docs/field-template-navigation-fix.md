# תיקון ניווט בין תבניות בעורך השדות

תאריך: 4 באוקטובר 2026. מזהה ריצה: `20261004-template-nav`.

## 1. שורש התקלה והשחזור לפני השינוי

השחזור בוצע על קוד העורך בעץ העבודה הנוכחי, בדפדפן Chrome ובאמצעות לחיצות רגילות בממשק. שש התבניות שנחשפו בפועל הן שעה (`time`), קבוצת תיבות סימון (`checkboxes`), טקסט חופשי (`longtext`), בחירת אפשרות (`select`), טקסט קצר (`text`) ותאריך (`date`).

| תרחיש לפני התיקון | התוצאה שנצפתה |
| --- | --- |
| שדה קיים נקי ← כל אחת משש התבניות | המעבר הצליח ללא אישור, אך הכותרת הייתה ״עריכת שדה: שדה חדש״. לא שוחזר אישור מיותר בשדה קיים נקי. |
| שדה קיים ששונה ← תבנית ← המשך עריכה | הטיוטה נשמרה בעורך, ללא כתיבה. |
| שדה קיים ששונה ← תבנית ← ביטול | התבנית הנכונה נפתחה בקצב רגיל, בכותרת השגויה. |
| שדה קיים ששונה ← תבנית ← שמירה והמשך | כתיבה אחת והתבנית הנכונה נפתחה בקצב רגיל. |
| כשל שמירה | החלון נשאר פתוח, הטיוטה נשמרה ולא בוצע מעבר. |
| טיוטת טקסט חדשה שלא נערכה ← תאריך | הופיע אישור מיותר. |
| טקסט ← תאריך ← ביטול בתוך חלון חסימת היצירה | הטיוטה הקודמת הוסרה, אך העורך נותר ריק במקום לפתוח תאריך. |

התרחיש האחרון שוחזר בנפרד עם שעון דפדפן נשלט שמונע מטיימר 350 המילישניות לפוג, ולחיצות UI רגילות ללא `force`. בקצב רגיל המעבר הצליח; התקלה תלויה בתזמון.

תיעוד: [תצפיות השחזור](../artifacts/field-template-navigation-fix/20261004-template-nav/before-observations.jsonl), [12 בדיקות השחזור](../artifacts/field-template-navigation-fix/20261004-template-nav/before-results.json), [שחזור אובדן היעד בתזמון נשלט](../artifacts/field-template-navigation-fix/20261004-template-nav/timer-repro/before-observations.jsonl).

## 2. מדוע הופיע אישור מיותר

`open(newField, true)` הוסיף את השדה רק ל־`value.fields`, בעוד בדיקת השינויים השוותה אותו ל־`base.fields` שמכיל רק שדות שמורים. לכן עצם בחירת התבנית הפכה את הטיוטה ל״מלוכלכת״, עוד לפני שינוי משתמש.

כעת `base` נשאר בסיס ההתמדה, ו־`initialFields` מכיל את נתוני הטיוטה לאחר אתחול התבנית. זיהוי השינויים משווה את הנתונים העסקיים ל־`initialFields`. אפשרויות, שם, חובה ומיפויי תלות עדיין נבדקים; קלט אפשרות שטרם הושלם ותצורת תלות לא תקינה ממשיכים להפעיל את ההגנה. אקורדיונים ותשובות התצוגה המקדימה אינם חלק מנתוני הטיוטה.

טיוטה חדשה נקייה עדיין ניתנת לשמירה מפורשת באמצעות `canSave`, בלי לסמן אותה כמשתנה רק כדי לאפשר את כפתור השמירה.

## 3. מדוע יעד המעבר אבד לאחר אישור

היעד המקורי אכן נשמר ב־callback, אבל `createField` כלל `createLockRef` וטיימר של 350 מילישניות. פעולת הביטול ניקתה את הטיוטה וקראה ליעד, אך `createField` חזר מוקדם כשהנעילה עדיין הייתה פעילה. כך האישור הסתיים בלי להפעיל את התבנית.

הטיימר הוסר. לחיצה חוזרת על התבנית הפעילה היא פעולה ללא שינוי, גם כאשר הטיוטה נערכה. מעבר לתבנית אחרת עובר דרך ההגנה הרגילה. `pendingRef` שומר באופן סינכרוני את הפעולה הראשונה, ו־`finishing` מונע פתרון כפול. שמירה כושלת אינה משחררת את היעד; שמירה מוצלחת או ביטול מפעילים אותו פעם אחת. מעבר שנדחה בגלל שמירת הגדרות אחרות בודק את מצב העורך העדכני.

רענון הגדרות לאחר שמירה מטפל רק במושב עריכה של שדה שמור. הוא אינו מוחק טיוטת יצירה נקייה שהופעלה כיעד המעבר.

## 4. ייצוג יצירה, עריכה, שמירה ומחיקה

| מצב | מזהה נבחר קיים | תבנית | כותרת |
| --- | --- | --- | --- |
| `edit` | מזהה השדה הקנוני | `null` | `עריכת שדה: <שם>` |
| `create` | `null` | סוג התבנית שנלחצה | `יצירת שדה חדש` |

ליצירה מוקצה מזהה פנימי במרחב `draft-*`, לצורך בידוד רכיבי העריכה והתצוגה המקדימה. המזהה אינו נכנס לרשימת השדות השמורים, ל־URL או להיסטוריית הניווט. סוג השדה מופיע במקום הקיים מתחת לכותרת, והתבנית הפעילה מסומנת חזותית וב־`aria-pressed`. השם ניתן לעריכה ושומר על ברירת המחדל הקיימת ״שדה חדש״.

בשמירה הראשונה נקבע מזהה `field-<type>-<uuid>` בהתאם לחוזה ההגדרות הקיים, שבו הלקוח שולח את מזהה השדה כחלק ממסמך ההגדרות. אותו מזהה נשמר בניסיון חוזר. לאחר תשובה מוצלחת העורך משתמש בשדה מתוך ההגדרות שהוחזרו, עובר ל־`edit` ונעשה נקי. נעילת השמירה הסינכרונית מונעת כתיבה כפולה, ושמירה חוזרת של המצב שאושר אינה יוצרת רשומה נוספת.

ביצירה מוצג ״ביטול יצירת שדה״, שמשליך את הטיוטה דרך מנגנון הניווט. אין פעולת מחיקת שרת לטיוטה שלא נשמרה. כללי המחיקה וההגנה של שדות קיימים נשארו כפי שהיו.

אין במימוש הקיים נתיב `#field=<id>`. ניווט בתוך היישום משתמש בהגנת הטיוטה הקיימת, ויציאה למסמך אחר באמצעות Back משתמשת ב־`beforeunload`. נבדקו ביטול Back עם טיוטה מלוכלכת, Back לאחר השלכתה ו־Forward.

## 5. קובצי הייצור ששונו במשימה זו

- `tamar-front/src/pages/SettingsPage/SettingsPage.jsx` — הסרת חסימת הזמן, בחירת תבנית, מזהה זמני וסימון הבחירה.
- `tamar-front/src/features/settings/hooks/useFieldEditorDraft.js` — מצבי יצירה/עריכה, בסיס נקי, יעד ממתין, שמירה ואישור מזהה קנוני.
- `tamar-front/src/features/settings/services/fieldEditorDraft.js` — אתחול מושב טיוטה, זיהוי שינוי והכנת טיוטת יצירה לשמירה.
- `tamar-front/src/features/settings/components/CentralFieldEditor.jsx` — כותרת מותאמת למצב, ביטול יצירה וכפתור שמירה.

השינויים המדויקים ביחס לעותקים שנשמרו מיד לפני התיקון נמצאים ב־[patches](../artifacts/field-template-navigation-fix/20261004-template-nav/patches/). טביעות הקבצים נמצאות ב־[production-manifest.json](../artifacts/field-template-navigation-fix/20261004-template-nav/production-manifest.json).

לא בוצעו במשימה שינויים בקובצי משתמשים, הזדהות או שרת. שינויים מקבילים בעץ העבודה, ובכללם ברירת המחדל של חדר ריק, נשמרו. לא בוצעו push, פריסה או איפוס Git.

## 6. בדיקות שנוספו או עודכנו

- `tamar-front/src/features/settings/__tests__/fieldTemplateNavigation.test.js` — שלוש בדיקות לבסיס נקי, שינוי והחזרה, יצירה עם מזהה קנוני והיעדר זליגת תצורה.
- `e2e/field-template-navigation/navigation.spec.cjs` — תרחישי `TEMPLATE-NAV-01` עד `TEMPLATE-NAV-14`, שש התבניות, תזמון נשלט, כשל וניסיון חוזר, לחיצות כפולות וארבע תצורות תצוגה.
- `e2e/field-template-navigation/baseline.spec.cjs` — שחזור ותיעוד לפני התיקון.
- `e2e/field-template-navigation/support.cjs` — API מבודד עם שדות מוגדרים במפורש, מעקב כתיבות והדמיית כשל.
- `e2e/field-template-navigation/vite.config.js` ו־`playwright.field-template-navigation.config.cjs` — הרצה מקומית נפרדת; התעלמות מארכיוני תוצרים שננעלים ב־Windows בעבודות מקבילות.
- `e2e/field-editor/field-editor.spec.cjs` — אתחול מפורש של נתוני השדות לבדיקות הרגרסיה הקיימות, בעקבות ברירת המחדל החדשה של חדר ריק.
- `tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs` — התאמת בדיקת כפתור השמירה ל־`canSave`.

## 7. ראיות דפדפן

נבדק עמוד ההגדרות האמיתי, כולל רכיבי העורך האמיתיים, ב־Chrome. הבקשות ל־API נענו בנתוני בדיקה מבודדים; זו אינה בדיקה מול מסד נתונים חי. כל הפעולות בעורך בוצעו בלחיצות רגילות, ללא לחיצות כפויות וללא רענון כתחליף לניווט.

נשמרו 24 צילומים ישירים: ששת המצבים המבוקשים בכל שילוב של בהיר/כהה ורוחב 1600/1000, בגובה 900. ברוחב הצר נבדקה גלילה אל העורך ונשלל גלילה אופקית של העמוד.

| מצב | צילום לדוגמה |
| --- | --- |
| עריכת שדה קיים | [01-existing](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/light-1600/01-existing.png) |
| יצירת טקסט קצר | [02-new-short-text](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/light-1600/02-new-short-text.png) |
| יצירת בחירה עם עורך אפשרויות פתוח | [03-new-select-options](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/light-1600/03-new-select-options.png) |
| חלון שינויים שלא נשמרו | [04-unsaved-dialog](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/dark-1000/04-unsaved-dialog.png) |
| תאריך לאחר ביטול השינויים | [05-discard-destination](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/dark-1000/05-discard-destination.png) |
| בחירת אפשרות לאחר שמירה והמשך | [06-save-destination](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/dark-1000/06-save-destination.png) |

כל הצילומים נמצאים ב־[screenshots](../artifacts/field-template-navigation-fix/20261004-template-nav/screenshots/).

## 8. תוצאות הרגרסיה

- 23 בדיקות יחידה וחוזי מבנה עברו: טיוטות, תבניות, אפשרויות, מיזוג, שדות מוגנים, תלויות ופריסה.
- 23 בדיקות דפדפן ממוקדות עברו, כולל כל 14 תרחישי הקבלה וארבע תצורות הצילום.
- 24 בדיקות הדפדפן הקיימות של העורך עברו: שמירה מפורשת, ללא שמירה אוטומטית בעורך, גרירה ב־RTL, X עצמאי, קבוצות של חמישה ערכי אב, אפשרויות רבות, מיפויים ריקים, תצוגה מקדימה מבודדת, הגנת ניווט, שדות מוגנים ומידות העורך.
- `npm run build` עבר. נותרה אזהרת Vite על גודל חבילת JavaScript.

תוצאות מכונה: [הבדיקות הממוקדות](../artifacts/field-template-navigation-fix/20261004-template-nav/after-results.json), [רגרסיות העורך](../artifacts/field-template-navigation-fix/20261004-template-nav/editor-regressions.json), [סיכום אימות](../artifacts/field-template-navigation-fix/20261004-template-nav/validation-summary.json).

ריצות ביניים נשמרו בנפרד: הראשונה הצריכה התאמת ציפיות הבדיקה להודעת השגיאה הקיימת ולהמתנת Playwright לאחר ביטול ניווט; השנייה נקטעה עקב נעילת ZIP חיצונית ב־Vite. תוצאות הריצה הסופית מופיעות ב־`after-results.json`.

פקודות שחזור:

```powershell
node --test tamar-front/src/features/settings/__tests__/fieldTemplateNavigation.test.js tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs tamar-front/src/features/settings/__tests__/settingsContentFill.v4aq.test.cjs
npx playwright test --config playwright.field-template-navigation.config.cjs
npx playwright test --config playwright.field-editor.config.cjs
npm run build
```
