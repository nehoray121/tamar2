**תיקון בדיקות Settings / Dashboard — 4 באוקטובר 2026**

הקובץ `tamar-front/tests/settings-dashboard-ui.v1.test.cjs` עבר מ־36 PASS / 12 FAIL ל־48 PASS / 0 FAIL. תשעה מקרים סווגו `STALE_HARNESS`, שניים `STALE_ASSERTION`, ואחד `REAL_PRODUCT_BUG`. כל 48 הבדיקות נשמרו, ללא skip או todo. זו עבודת המשך נפרדת מעבודת הזהות; קוד identity, auth ומספרים אישיים לא השתנה במסגרתה.

תיקיית הראיות: [20261004T104612464Z](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z). הבדיקות בוצעו בעץ העבודה הנוכחי, עם Chrome, שרת האפליקציה ו־MongoDB מקומיים ומבודדים, ונתוני בדיקה סינתטיים. לא בוצעו commit, push, פריסה או איפוס למסד הפיתוח הרגיל.

**שחזור הבסיס וחתימות הכשל**

לפני העריכה הורץ `node --test tests/settings-dashboard-ui.v1.test.cjs`. התוצאה הייתה בדיוק 48 בדיקות, 36 הצלחות ו־12 כישלונות. כל השמות וסיבות הכשל תואמים לבסיס ההיסטורי המתועד בעבודת הזהות. SHA-256 המקורי של קובץ הבדיקות: `c393ba421d91a939d5fe4d30150113e55d0385dc0675f2ec25b4f5ed15e66f7d`.

הודעות השגיאה וה־stack traces המלאים נשמרו ב־[baseline.log](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/baseline.log). [FAILURE-COMPARISON.json](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/FAILURE-COMPARISON.json) מציג לכל שם את החתימה המקורית המלאה מול PASS סופי, כולל אימות התאמה לבסיס. [BEFORE-SOURCES.json](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/BEFORE-SOURCES.json) ו־[FINAL-SOURCES.json](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/FINAL-SOURCES.json) מתעדים hashes לפני ואחרי.

חתימת A, בעשרת המקרים שחסמה רתמת הבדיקה:

```text
Error: Unreviewed test dependency: tamar-front/src/pages/SettingsPage/SettingsPage.jsx -> ../../features/settings/components/CentralFieldEditor.jsx
```

חתימת B:

```text
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /grid-template-columns:\s*repeat\(auto-fit/. Input:
```

חתימת C:

```text
AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:
assert.ok(read('tamar-front/src/pages/SettingsPage/SettingsPage.jsx').includes('tamar-settings-field-editor-footer-v4ao'))
```

| שם הבדיקה המקורי | חתימה בבסיס | סיווג | ההתנהגות שנבדקת כעת | סופי |
|---|---|---|---|---|
| first settings visit has no automatically selected field or save | A | STALE_HARNESS | אין שדה או בחירה פעילה ואין כתיבה | PASS |
| empty editor contains the requested exact caption and dashed-state wrapper | A | STALE_HARNESS | הכותרת המדויקת „בחר תבנית”, מצב ריק וללא פעולות שדה | PASS |
| selecting an existing field opens it without editing settings | A | STALE_HARNESS | אותו מזהה במצב edit, שמירה לא זמינה ואפס כתיבות | PASS |
| creating a field through a template selects only the new field | A | STALE_HARNESS | מצב create וטיוטה מבודדת; רק Save מוסיף שדה אחד ומשאיר את האחרים זהים | PASS |
| switching rooms resets selection without changing fields | A | STALE_HARNESS | הבחירה מתאפסת ללא כתיבה; בדפדפן גם השוואת הנתונים שנשמרו | PASS |
| delete selected field returns to empty editor and preserves other fields | A | STALE_HARNESS | מחיקת השדה היחיד, השוואה עמוקה של האחרים וחזרה למצב ריק | PASS |
| editor key is stable across saves but distinct across field selections | A | STALE_HARNESS | key יציב אחרי Save אמיתי של הטיוטה ושונה במעבר לשדה אחר | PASS |
| dependency add/remove events preserve the currently chosen parent and other rows | A | STALE_HARNESS | הוספה והסרה דרך המטפלים הנוכחיים, שמירת האב והשוואת שורות אחרות | PASS |
| reselecting same parent does not erase the mapping | A, ובהמשך `1 !== 0` | REAL_PRODUCT_BUG | בחירה חוזרת אינה משנה דבר; ניתוק אמיתי עדיין משנה אב ומאפס מיפוי | PASS |
| new toolbar stylesheet is scoped and controls share 40px geometry | B | STALE_ASSERTION | כללי CSS תחומים, גובה 40px, grid ו־container queries; מדידה בדפדפן | PASS |
| empty editor is dashed without touching the current field footer | C | STALE_ASSERTION | מצב ריק ללא footer, פעולות edit/create שונות ו־Save במצב הנכון | PASS |
| active compiler preserves default and exposes the actual private settings editors | A | STALE_HARNESS | רכיבי העורך המרכזי האמיתיים, export תקין ודחיית תלויות לא מאושרות | PASS |

**השינוי ברתמה ובבדיקות**

בקטגוריה A הרתמה הכירה עורך ישן שהיה בבעלות `SettingsPage`, ולא את העורך המרכזי המאושר. נוספה רשימת תלויות מפורשת עבור `CentralFieldEditor`, `FieldOptionTiles`, `FieldEditorDialog`, `useFieldEditorDraft`, שירות הטיוטה, הגנת הניווט והתצוגה המקדימה. נטענים המימושים האמיתיים של ההתנהגות הנבדקת; חיבור הרשת, רכיבי מעטפת גרפיים ו־React hooks מבודדים ברתמת היחידה. בדיקות הדפדפן משלימות אימות React ורשת אמיתיים.

הרתמה מריצה effects עד התייצבות, עם תקרה של 25 סבבים וכשל מפורש אם אינם מתייצבים. instrumentation נכתב ל־`module.exports` הסופי ומכיר את `DependencyConfiguration`, `DependencyPreview` ו־`ParentValues`. נוסף מונה כתיבות והופעלה לוגיקת יצירה ושמירה אמיתית של טיוטה.

לא נפתח resolver כללי. להפך: הוסר הפטור הגורף לכל קובץ CSS; כל stylesheet נרשם במפורש. הבדיקה האחרונה מוכיחה ש־`node:fs`, רכיב JSX לא מאושר וגם CSS לא מאושר נכשלים. שתי בדיקות export הקיימות נשמרו.

בקטגוריה B הוחלפה הציפייה ל־`repeat(auto-fit)` בניתוח CSS באמצעות PostCSS שכבר מותקן בפרויקט. נבדקים כל ה־selectors, מידות הכללים התחומים, יכולת הצטמצמות, focus ושלוש שאילתות container קיימות. לכך נוספו מדידות בדפדפן, ללא שינוי CSS של הדשבורד.

בקטגוריה C פעולות השדה נמצאות כעת ב־`CentralFieldEditor`. הבדיקה מרנדרת מצב ריק, עריכת שדה ויצירת שדה, ובודקת היעדר/נוכחות footer, מחיקה מול ביטול יצירה, מצב Save ואפס כתיבות בביטול. הבדיקה למסגרת המקווקוות נשמרה.

**תיקון המוצר היחיד בעבודת Settings**

אחרי התאמת הרתמה ולפני תיקון קוד המוצר התקבלה תוצאה 47/48. בדיקת בחירה חוזרת באותו אב נכשלה ב־`1 !== 0`, משום שנקרא `onChange` שאיפס את המיפוי. בדפדפן אמיתי אותו אירוע הפך מיפוי מסומן ללא מסומן: expected `true`, received `false`. הראיות: [בדיקת היחידה לפני התיקון](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/harness-updated-before-product-fix.log), [בדיקת הדפדפן לפני התיקון](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/browser-before-product-fix.log), [צילום לפני](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/same-parent-before.png), [צילום אחרי](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/same-parent-after.png).

ב־[CentralFieldEditor.jsx](C:/Users/nehor/Desktop/tamar/src/features/settings/components/CentralFieldEditor.jsx:119) נוסף בתחילת מטפל החלפת האב:

```js
if (event.target.value === (field.parentId || '')) return;
```

שינוי אמיתי של האב או ניתוקו ממשיכים לעבור במטפל המקורי. לא השתנו save, required, protected fields, גרירת אפשרויות, מחיקת X, pagination של ערכי האב, preview, isolation או משמעות `[]`.

**אימות בדפדפן**

כל חמש בדיקות Settings/Dashboard עברו, ללא forced clicks, retries או השהיות שרירותיות. כל סבב מתחיל בשדות סינתטיים בתצורה מלאה ומנורמלת, ולכן ההשוואות לאחר שמירה הן השוואות עמוקות של כל השדות האחרים, ללא השמטת תכונות.

| תרחיש | תוצאה וראיות |
|---|---|
| ביקור ראשון | אין בחירה ואין footer; [צילום](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/01-initial-empty.png) |
| שדה קיים, טיוטה ושמירה | אין PUT בבחירה/הקלדה, GET נשאר זהה; רק Save שולח PUT אחד ומעדכן את השם; [guard](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/02-unsaved-draft-guard.png), [אחרי שמירה](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/03-existing-saved.png) |
| תבנית חדשה | create, תבנית יחידה פעילה, ללא כתיבה עד Save; ביטול אינו יוצר שדה; [צילום](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/04-create-mode.png) |
| מעבר חדר | בחירה מתאפסת ונתוני החדר הקודם זהים; [צילום](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/05-room-switch-empty.png) |
| מחיקה | PUT מוצלח, רק השדה המבוקש נמחק, האחרים זהים; [צילום](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/06-deleted-empty.png) |
| תלות | הוספה והסרה בשורה ב׳, שורה א׳ נשמרת, ג׳ נשארת `[]`; מעבר בין קבוצות של 5 ו־2 ערכי אב; [מיפוי](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/07-dependency-empty-mapping.png), [preview](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/08-interactive-preview.png) |
| דשבורד | הרחבה/מזעור, 8 אפשרויות SLA, כל 7 הפקדים בגובה 40px, ללא overflow או גלילה פנימית בגרף; [צילום 2048](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/09-dashboard-2048.png), [צילום 390](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/screenshots/09-dashboard-390.png) |

הדשבורד נמדד ברוחבי viewport של 2048, 1366, 1024 ו־390. בכל אחד: גובה כל פקד 40px, overflow אופקי בדף/toolbar ובגרף 0px, overflow אנכי בגרף 0px. העמודה היחידה נראית ממורכזת בצילום. בדיקות הדשבורד הממוקדות מכסות גם פריסה, pagination, מצבי גרף ו־SLA. רכיבי הגרף וה־CSS נשארו זהים בבדיקת hashes. [המדידות](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/assertions/dashboard-geometry.json), [לוג הדפדפן](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/browser-after.log).

**רגרסיה ותחום הקבלה**

| פקודה / תחום | תוצאה |
|---|---|
| `node --test tests/settings-dashboard-ui.v1.test.cjs` | 48/48 PASS |
| `npm test` | 112/112 PASS |
| כל `*.test.js` ו־`*.test.cjs` תחת `tamar-front/src` ו־`tests`, דרך `node --test` | 424/424 PASS |
| `fieldEditorDraft`, `fieldTemplateNavigation`, `templateContentReview`, `dashboard-sla-chart.v2` | 71/71 PASS |
| Chrome: Settings/Dashboard | 5/5 PASS |
| `npm run build` | PASS, 262 מודולים; אזהרת bundle מעל 500KB בלבד |

הלוגים המלאים: [48 הבדיקות](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/final-48-tests.log), [npm test](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/frontend-package.log), [כל ה־frontend](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/frontend-all.log), [בדיקות ממוקדות](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/focused-regression.log), [build](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/build.log).

קבצי המקור ששונו בעבודה זו: [קובץ הבדיקות](C:/Users/nehor/Desktop/tamar/tests/settings-dashboard-ui.v1.test.cjs) ו־`CentralFieldEditor.jsx` בלבד. נוספו [בדיקות הדפדפן](C:/Users/nehor/Desktop/tamar/e2e/settings-dashboard-test-repair/repair.spec.cjs), [תצורתן](C:/Users/nehor/Desktop/tamar/e2e/settings-dashboard-test-repair/audit.config.cjs), מצביע הריצה והראיות. [THIS-WORKSTREAM.diff](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/THIS-WORKSTREAM.diff) מציג את ההפרש מול עץ העבודה בתחילת משימה זו, ולא מול HEAD הישן.

לא הוחזרו קבצים ישנים ולא נדרס CSS ידני. `SettingsPage`, `FieldOptionTiles`, שירותי הטיוטה/הניווט, CSS של Settings ושל הדשבורד ורכיבי הדשבורד שנדגמו נשארו זהים. תיקון פריסת שדות החדר שבוצע לפי הבקשה הנפרדת מתועד ב־[דוח שדות החדר](C:/Users/nehor/Desktop/tamar/docs/room-fields-layout-correction.md).

הוכחת איכות הבדיקות כוללת את הכשל האמיתי שהמשיך להופיע לאחר תיקון הרתמה, אפס כתיבות לפני Save, השוואות עמוקות של נתונים, מסלולים חיוביים ושליליים, דחיית תלויות לא מוכרות וראיות דפדפן. אין שינוי למספר הבדיקות ואין בדיקה שהוחלפה באישור סתמי.

עבודת Settings/Dashboard מתקבלת וה־frontend שנבדק ירוק במלואו. 12 הכשלים ההיסטוריים נפתרו בעבודת המשך זו; דוח הזהות הקפוא נשאר תיעוד נכון לזמן שבו נוצר. בדיקות backend וקבלה כלל־מערכתית חדשה לא הורצו מחדש כאן, ולכן אין בדוח זה טענה לקבלה מלאה חדשה של כל מאגר Tamar.
