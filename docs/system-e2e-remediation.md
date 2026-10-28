# Tamar — תוצאת אימות המערכת הנוכחית

## אימות מלא חדש — 20261001T104437757Z-5139cc05

**שני תיקוני הקטגוריות אומתו; אין אישור קבלה גורף למערכת.** הריצה המלאה כללה 168 תרחישי דפדפן ללא סינון: 167 עברו ואחד נכשל. כל 107 קבוצות המקור קיבלו ראיות טריות, כולל כל 79 שלא הורצו במעקב הקודם: 46 PASS, 56 PARTIAL, 1 FAIL, 2 BLOCKED ו־2 NOT_APPLICABLE. נוספו 46 בדיקות מעבר לקטלוג המקורי, כמפורט במיפוי.

[דוח מלא](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/REPORT.md) · [כיסוי](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/COVERAGE.json) · [תוצאות ויציאות](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/RESULTS.json) · [מטריצת סגירה](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/CLOSURE.json) · [ממצאים](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/FINDINGS.md) · [אינדקס ראיות](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/EVIDENCE-INDEX.md).

השוואת השינויים היא לעץ העבודה המלא בתחילת המשימה, כולל קבצים לא שמורים וחדשים. רק שני קובצי מוצר השתנו: `InquiryCategoryDialog.jsx` ו־`InquiryCategoriesDropdown.jsx` תחת `tamar-front/src/features/tickets/components/`. העורך המרכזי, PortalMenu, חוזי הזהות, השרת ו־SLA נשמרו.

**VIS-01:** כלל whitespace-nowrap בסרגל האב עבר בירושה אל input/textarea ברוחב מלא. האיפוס הקודם הוגבל ל־max-sm, ולכן ב־1600×900 נותרה חריגה של כ־49px/61px מעבר לשמאל הפאנל. איפוס מקומי בכל הרוחבים, גלילה אנכית ורגישות לשטח ההתראות תיקנו את ההכלה והנגישות, בלי לשנות גופן או רוחב פאנל. 14 בדיקות עברו בשני themes וברוחבי 420/639/640/767/768/1280/1600, כולל עריכה, שגיאות, ערכים ארוכים ו־focus.

**תפריט ארוך:** הבעיה שוחזרה עם 50 ו־100 פריטים. כעת הגובה נגזר מהמרחב סביב העוגן; הרשימה נגללת וכפתור היצירה נשאר זמין. כל 16 בדיקות התפריט עברו, עם לחיצות רגילות, ראשון/אחרון, מקלדת, יצירה/עריכה ושמירה. אין forced click או הקטנת fixture.

צילומים ישירים: [420 בהיר](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/screenshots/VIS-01-420-light-edit-validation.png), [420 כהה](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/screenshots/VIS-01-420-dark-edit-validation.png), [1600 בהיר](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/screenshots/VIS-01-1600-light-edit-validation.png), [1600 כהה](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/screenshots/VIS-01-1600-dark-edit-validation.png), [תפריט 100 פריטים](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/screenshots/VIS-MENU-100-420-dark.png). [מדידות לפני/אחרי](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/VIS-01-VERIFICATION.json).

| בדיקה טרייה | תוצאה |
|---|---|
| Frontend |112/112, exit0|
| Server |426/426, exit0|
| בדיקות שרת נוכחיות נוספות |112/112, exit0|
| ממוקדות ויתר בדיקות קיימות |335/347; 12 כשלים ישנים, exit1|
| תשתית בריצה הראשית |15/15, exit0|
| בניית production מבודדת |PASS, 255 modules, 2.33s, אזהרת bundle נשמרה|
| דפדפנים מלאים |167/168; כשל Unicode כפול, exit1; ללא retries/skip|
| תשתית מתוקנת בנפרד |17/17 ומניית אותם168, exit0|

הריצה הראשית A: `c3b8f5fc36044ee5e4ca819c69daa31d84bdf4f3beeab6841b3e1a381730999b`. כל 692 קובציה נשארו זהים עד הסיום; dist נשמר וכל תהליכי הריצה נסגרו. אחריה תוקן פגם דיווח at/kind ברוויזיית תשתית B: `df6f98d6e54bca1a135eae622f1f2819399721bb00d197531c6b49d5b5f12704`. ארבעה קובצי תשתית בלבד שונים; קוד המוצר, כל תרחישי הדפדפן והתצורה נשארו זהים. A נשמרה בשלמותה ואין טענה להרצת דפדפן מלאה חוזרת על B. [provenance](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/TEST-REVISION-1.json).

F-01–F-07, R-01/R-02 ו־IR-01–IR-04 נבדקו מחדש ונסגרו להיקף הליקויים המדווחים; לא הודגמה רגרסיה בהם. המסע המקושר כלל אותה פנייה לאורך הגדרה, יצירה, הקצאה, משימות/צ׳אט אצל משתמש אחר, העברה, קבלה, סגירה ודשבורד/CSV אמיתי. גם smoke על הבנייה, מחזור עובד SLA אמיתי ו־startup catch-up עברו.

RES-03 נשאר PARTIAL עם 215 מופעי דף (166 ראשיים ו־49 נוספים), כולם סגורים וללא הצמדה מאוחרת של context. אירועי lifecycle מוקדמים של popup אחד נשארים מחוץ לכיסוי; APIRequestContext/socket שאינם ערוצי דף, internals ו־service workers אינם מכוסים. לזוג ביטולי Settings הנוכחי יש ראיית ניקוי יישום/סגירת חלון ושימור טיוטה; הסיבה לזוג ההיסטורי נשארת UNKNOWN. שגיאות מוצר, דחיות צפויות והזרקות כשל מפורטות בנפרד.

54 ביטולי בקשות נוכחיים נוספים נשארים עם סיבה לא מוכחת; אין blanket-ignore של ERR_ABORTED. פירוט כל אירוע מופיע בסקירה הסופית, לצד שני הביטולים הטבעיים ושני הביטולים המבוקרים שסיבתם נתמכת. אין שגיאות page או unhandled rejection לא סינתטיות. בדיקות מקור ישנות כוללות חלונות תצפית של650ms/100ms לאימות היעדר שמירה מוקדמת; אין טענה שכל הסוויטה נטולת השהיות קבועות.

VIS-03 נשאר BLOCKED: ניסיונות Chrome/Edge לא שינו DPR2 או viewport, ולכן native125%/150% לא אומתו בחמשת המסכים. USER-07 נשאר BLOCKED: המסלול המקומי הנתמך דורש7/9 ספרות; בדיקה שלילית טרייה מחזירה401 IDENTITY_CLAIMS_INVALID. אין שינוי SSO, hashing, מזהים או validation.

נותרו כשל מוצר של500 במקום409 בשינוי לשם קטגוריה Unicode כפול, 12 כשלי בדיקות legacy, סיבת abort צ׳אט שלא הוכחה במדויק (השמירה עצמה אומתה בקריאת מסד), ווריאציות הכיסוי המפורטות לכל קבוצה. אלה אינם מוסתרים ואינם PASS כולל. החבילה היא evidence-only: [ארכיון](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/tamar-category-layout-system-e2e-20261001T104437757Z-5139cc05.zip), [SHA256](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/SHA256SUMS.txt), [אימות כל הקבצים](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/ARCHIVE-VERIFICATION.json), [כל הקבצים ששונו](../artifacts/system-e2e-revalidation/20261001T104437757Z-5139cc05/SOURCE-SCOPE.json).

---

## הרשומות הבאות היסטוריות

כל התוכן שלהלן נשמר מהדוח הקודם. כותרות “Current” ותוצאות PASS בו מתייחסות להרצות ההיסטוריות המזוהות שם, ולא מחליפות את התוצאה החדשה לעיל.

# תיקוני Tamar — אימות מערכת משולב

## Current scoped follow-up — 2026-10-01

**VIS-01 is closed for the reported 420×740 physical-edge overflow. RES-03 has stronger direct evidence and remains PARTIAL. VIS-03 and USER-07 remain BLOCKED. F-01–F-07 and R-01/R-02 retain their accepted closures; no regression was demonstrated.** This is a scoped follow-up on the same integrated working-tree candidate, not a new full-system acceptance claim. The September 27 record below remains historical evidence.

Final run: `20261001T080141949Z-39a59f25`. All 568 candidate file hashes stayed unchanged during verification and were rechecked before packaging. Aggregate SHA256: `a417df3bffcb26e898d31547c5c66802cefae9bd0d9a548b3ee29093098b5c1a`.

[Current closure matrix](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/CLOSURE.json) · [Current 107-group coverage, including NOT_RERUN](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/COVERAGE.json) · [Results](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/RESULTS.json) · [Evidence and direct screenshot index](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/EVIDENCE-INDEX.md).

### VIS-01 measured cause and scoped fix

The actual winning rule was the toolbar's Tailwind `.whitespace-nowrap { white-space: nowrap; }`, inherited by the nested category dialog from `TicketListPage.jsx:255`. Its full-width inline name input and textarea could not break after their labels. At 420×740, the name input started at **−30.898px** and the description at **−42.992px**, despite a dialog left edge of 18px and 350px available input width. This was reproduced in both themes, with computed inheritance and physical rectangles recorded, rather than inferred from root `scrollWidth` (which did not expose RTL left-edge clipping).

The production change is one responsive class: **`max-sm:whitespace-normal` on the category dialog panel**, resetting inherited whitespace below 640 CSS pixels. At 420×740 both inputs now span **x=35–385px**, inside the 384px-wide panel. No font size, zoom, transform, global CSS, portal, navigation, identity or persistence behavior changed.

Four live category cases cover light/dark at 420×740 and 1600×900: create and edit, real duplicate-name validation, 100-character names, 500-character descriptions, keyboard traversal to archive/save, ordinary clicks, fresh API readback and focus return to the menu anchor. Narrow controls, labels, errors and footer buttons are physically contained and reachable, including while the validation toast is active. F-06's four original variants and all six narrow toast/guard cases also passed.

Desktop geometry and all measured control fonts compare exactly with the before measurements. The existing desktop inline arrangement, including its pre-existing protrusion beyond the panel while remaining inside the viewport, is deliberately preserved under the requested desktop-layout constraint; this closure is for the reported narrow physical-edge defect, not a desktop redesign or exhaustive visual certification. [Measured before/after and font comparison](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/VIS-01-VERIFICATION.json).

Direct screenshots: [before light](../artifacts/system-e2e-remediation/20261001T074656396Z-vis-followup-before/screenshots/VIS-01-before-420-light-create.png), [before dark](../artifacts/system-e2e-remediation/20261001T074656396Z-vis-followup-before/screenshots/VIS-01-before-420-dark-create.png), [fixed light with validation](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/screenshots/VIS-01-420-light-validation.png), [fixed dark edit and focus](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/screenshots/VIS-01-420-dark-edit.png), [desktop light](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/screenshots/VIS-01-1600-light-create.png), [desktop dark](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/screenshots/VIS-01-1600-dark-create.png). The index includes direct screenshots of the approved editor, inquiry form, dashboard and ticket modal in both themes and sizes; these are default-zoom screenshots.

### RES-03 observed scope and exclusions

The test-only collector now attaches at context/page creation, before navigation, including same-context auxiliary tabs, additional browser contexts, the connected journey's three sessions, role probes and the production-build page. It records console errors, `pageerror`, an observation-only `unhandledrejection` listener, failed requests, API responses and HTTP errors. The listener neither prevents default handling nor changes product requests. Exact expected page/method/path/status denials are separated from other failures; correlated browser resource-error messages remain present. Older intentional faults are reviewed separately with raw event-file/index references.

The frozen run recorded **51 pages: 36 primary and 15 auxiliary**, all attached before navigation. One auxiliary page deliberately emits synthetic console/rejection/request failures to test the collector; those events are explicitly excluded from product-error claims. Every auxiliary page has its own console, rejection, request-failure and expected/unexpected arrays in [RES-03-REVIEW.json](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/RES-03-REVIEW.json). The connected journey's three auxiliary pages and the production-build page each recorded zero console errors, unhandled rejections and failed requests. Expected role denials and chat conflicts remain visible. Two `net::ERR_ABORTED` settings requests in REM-F04 are retained as **cause unproven**, not silently labeled harmless. No other unclassified product error was found in the observed window.

RES-03 remains **PARTIAL_IMPROVED**. Exclusions: the manual Windows native-zoom probe, historical auxiliary pages from scenarios not rerun, browser internals/service-worker console/server logs, and primary-context teardown after the fixture snapshot. Supplemental editor screenshots were captured on four additional primary pages with identical source hashes and zero error events ([capture result](../artifacts/system-e2e-remediation/20261001T081239944Z-editor-capture/CAPTURE-RESULT.json), [event coverage](../artifacts/system-e2e-remediation/20261001T081239944Z-editor-capture/EVENT-COVERAGE.json)). These four pages are separate from the 51-page suite count. One earlier screenshot-only attempt failed after collapsing an already-open section; its single primary page is explicitly excluded because its in-memory event snapshot was not persisted. That failure and screenshot are retained, and the corrected capture is not presented as an additional passed test. The historical exploratory suite was not rerun or relabeled as current coverage.

### Blockers and unchanged contracts

| Finding | Current status | Evidence / precise boundary |
|---|---|---|
| VIS-01 | CLOSED_FOR_REPORTED_DEFECT | Narrow physical-edge overflow fixed; desktop layout and fonts preserved. |
| RES-03 | PARTIAL_IMPROVED | 51 directly observed pages; page-level arrays, classifications and exclusions retained. |
| VIS-03 | BLOCKED | Installed Chrome baseline measured at DPR 2, CSS viewport 1442×822, outer window 1455×915, visual scale 1. Windows Computer Use stopped before native input because it could not determine the current browser URL confidently enough to enforce policy. Neither 125% nor 150% was achieved or claimed. All five requested surfaces remain unverified at those native zooms. [Exact blocker](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/VIS-03.json). |
| USER-07 | BLOCKED | Existing local login and seed require seven or nine digits. The real API again returned `401 IDENTITY_CLAIMS_INVALID` for an alphanumeric identity. Production's configurable SSO pattern and unit-test signing helpers do not provide an already-supported fixture on this integrated local runtime. [Path review](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/USER-07-PATH-REVIEW.json). |

No SSO, hashing, identity normalization, stored IDs, local-auth validation or auth configuration changed. No CSS zoom, transforms, emulated viewport, DPR override or OS scaling is represented as native zoom. Computer Use was not retried through a bypass after its policy stop.

### Exact final verification

Command: `node e2e/system-e2e-remediation/run.cjs --visual-followup`, **exit 0**. All runs use fresh owned temporary MongoDB storage and synthetic rooms, never real room data.

| Check | Result |
|---|---|
| Existing frontend `node --test` suite from package.json | **112/112**, 0 failed, skipped or cancelled; exit 0 |
| Focused remediation/editor/input tests | **170/170**, 0 failed, skipped or cancelled; exit 0; overlaps frontend coverage, not additive unique business scenarios |
| Production Vite build with local login UI disabled | **exit 0**, 255 modules, 2.60s; existing >500kB bundle warning retained |
| Selected browser scenarios | **37/37**, 0 failed/skipped, retries=0, one worker, 5.6 minutes; includes one labeled collector self-test |
| Connected lifecycle JOURNEY-02 | **PASS**: creation, assignment, second-user tasks/chat, transfer, acceptance, closure, reload, history and dashboard |
| Production-build smoke JOURNEY-03 | **PASS**: real issued token, backend data, fresh reload and no local-reset UI |
| Full server regression suite | **NOT RERUN**: source-hash gate proves only the category dialog changed in production; no shared/server code touched. Historical 426/426 is not claimed as a new run. |

[Exact command argument arrays](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/attempts/commands.jsonl), [all browser attempts](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/attempts/browser.jsonl), and [unchanged accepted production sources](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/PRESERVED-SOURCE.json) are preserved. The F/R production fixes and the approved central editor are hash-identical to the accepted candidate. F-03 and the dedicated R cases were not rerun as separate historical scenarios; their closures remain supported by the prior record, unchanged source and the focused/connected verification. No new independent-review agent is claimed.

Pre-freeze test failures remain in the preliminary attempt log. They exposed an invalid new test XPath, accumulated synthetic categories making the unchanged unbounded menu exceed the narrow viewport, and a collector report counting a correlated console message as a second denied request. Those harness issues were corrected without weakening assertions. Large-category-menu clipping is an observed pre-existing limitation outside this narrow dialog fix; PortalMenu is unchanged. The original failed evidence remains, and the final cases use fresh per-test rooms.

### Changed files and delivery

Relative to the recorded follow-up baseline, the exact 11 files are:

- `tamar-front/src/features/tickets/components/InquiryCategoryDialog.jsx` — the only production edit.
- `e2e/system-e2e-remediation/event-collector.cjs`, `helpers.cjs`, `collector-coverage.spec.cjs`, `qa-auth-matrix.spec.cjs` — page coverage and explicit denial evidence.
- `e2e/system-e2e-remediation/category-layout.spec.cjs`, `visual-surfaces.spec.cjs` — direct layout/validation/focus and screenshot checks.
- `e2e/system-e2e-remediation/run.cjs`, `README.md` — bounded follow-up selection, source-preservation gate and reproduction instructions.
- `scripts/package-system-remediation.py` — include current evidence, preserve prior ZIP, verify archived bytes and emit SHA256/manifest sidecars.
- `docs/system-e2e-remediation.md` — this current report above the retained historical record.

[Machine-readable changed files](../artifacts/system-e2e-remediation/20261001T080141949Z-39a59f25/FOLLOWUP-CHANGED-FILES.json). Generated evidence, matrices and supplemental capture scripts live under `artifacts/system-e2e-remediation/` and are not product changes.

The acceptance ZIP is regenerated only after the candidate is frozen and final verification completes. The prior ZIP is preserved by its hash. `MANIFEST.json` lists every archive member's SHA256 and size except itself; hashes and CRC are reread from ZIP bytes. The external `SHA256SUMS.txt` and `ARCHIVE-VERIFICATION.json` identify the final archive without a self-reference. Source and acceptance-document hashes are distinct: this report is written after the run and included in the archive manifest. No push, deployment, migration, destructive Git action or real-room edit occurred.

## Historical remediation record — 2026-09-27

The remainder records the earlier candidate and its then-open gaps. The current statuses, scoped results and limitations above supersede only the corresponding findings; historical failures and evidence are retained.

**F-01–F-07 ו־R-01/R-02 תוקנו ועברו רגרסיות משולבות על המועמד הקפוא. אין אישור קבלה גורף לכל המערכת.** הריצה המלאה הסתיימה ב־120/122: שתי בדיקות נקטעו בשתי כניסות מתועדות של Windows לשינה. ניסיון ידני נפרד בסביבה חדשה, על אותו קוד ואותו build, עבר 2/2. הכשלים המקוריים ויציאת הפקודה ב־1 נשמרו. פירוט הכיסוי והחריגות להלן.

בוצעה עבודה באותו checkout, בענף `nehoray-dev`, מעל HEAD `625805aba251f2c3e605fc889e6a4cd092820876`, כולל העבודה המקומית שהייתה קיימת. נקודת ההתחלה היא מצב עץ העבודה ולא HEAD בלבד. ההרצה `20260927T103537005Z-44453fdf` שמרה 643 קובצי מקור/בדיקות/תיעוד ו־3,287 רשומות במצאי השינויים. כל 588 hashes של מועמד הביקורת המקורית התאימו לקוד בתחילת העבודה. הראיות המקוריות לא הוחלפו.

## תחום ותשתית

המשימה מתקנת F-01–F-07 ואת R-01/R-02, ושומרת על עורך השדות המאושר, שמירה מפורשת, טיוטות, תבניות ריקות, ניווט האב בחמישיות והזדהות קיימת. לא בוצעו push, deployment, commit, migration או שינוי נתונים בחדר אמיתי.

כל הרצה משתמשת ב־MongoDB replica set חדש וריק בתיקייה זמנית בבעלותה, פורטים 38323–38327, seed מספרי במסלול ההזדהות המקומי הקיים, backend אמיתי ו־worker SLA אמיתי במחזור של 300000ms. `tamar_dev` הוא שם שהמסלול המקומי דורש; מדובר ב־instance פרטי חדש, ולא במסד הפיתוח הרגיל. חבילת בדיקות השרת משתמשת ב־`tamar_test` על אותו instance מבודד. מזהים נוצרים ונקראים מחדש בכל הרצה. לא נעשה ניסיון חוזר למחיקה שנחסמה; האחסון הזמני נשמר.

פקודת השחזור היא `node e2e/system-e2e-remediation/run.cjs`. הוראות ותנאים מוקדמים נמצאים ב־[README של הרץ](../e2e/system-e2e-remediation/README.md). הרץ שומר hashes לפני/אחרי, תוצאות פקודות, כל ניסיון בדפדפן, בקשות ללא credentials, קריאות DB עם projection מפורש וצילומי דפדפן ישירים. ההרצה אינה מסתמכת על IDs או קובצי assertions מהרצה קודמת.

## סיבות ותיקונים

| ממצא | סיבה שאומתה | תיקון ובעלות |
|---|---|---|
| F-01 | עריכה שלחה את גרסת ההודעה המתעדכנת בזמן אמת, במקום את הגרסה שהמשתמש התחיל לערוך | סוכן Chat: snapshot בלתי משתנה של בסיס העריכה; 409 שומר את הטקסט; טעינה מפורשת סורקת את המסלול המורשה עד להודעה המדויקת, כולל מעבר לחלון 200 ההודעות. השרת האטומי הקיים לא שונה. |
| F-02 | איפוס השדות לאחר יצירה איפס גם את מזהה הפנייה הדרוש לשיוך ידני | סוכן Inquiry: הפרדה בין איפוס קלט לבין הקשר הרשומה שנוצרה; מזהה וחדר מקור מדויקים, guards לטיוטה חדשה/החלפת חדר/תגובה מאוחרת, retry לשיוך ללא יצירה נוספת. |
| F-03 | פעולות התצוגה המקדימה וההפעלה לא הוצגו למנהל | סוכן SLA: פעולות ממשק אמיתיות דרך השירותים הקיימים, אישור מפורש, snapshot/token/גרסאות, דחיית תצוגה שהתיישנה והתאוששות. כללי הזמן ומחזור ה־worker נשמרו. |
| F-04 | View לא חובר לפרטי פנייה, ומיפוי ההיסטוריה החליף את ID הרשומה במספר התצוגה | סוכן Inquiry: ID מוחזר קנוני ו־TicketModal הקיים, תוך השארת טיוטת הפנייה החדשה; מצבי טעינה, חסימת גישה ורשומה חסרה. |
| F-05 | ילד חובה ללא אפשרויות נשאר בוולידציית החובה אף שהקלט מושבת | החלטת המשתמש: `[]` מפורש משמעו ילד שאינו ישים כעת. סוכן Inquiry החיל זאת ברינדור, requiredness, ניקוי צאצאים ובוולידציה ממוקדת של שרשרת שהשתנתה בשרת. חובת הילד חוזרת כאשר קיימות אפשרויות. אין בחירה אוטומטית או fallback. |
| F-06 | כפתור איפוס מקומי במיקום fixed כיסה את לשונית הפניות שנשלחו | סוכן Local UI: סרגל מקומי בזרימת ה־layout, תחת תנאי הפיתוח הקיים. מבנה ההזדהות בייצור/SSO לא שונה. |
| F-07 | התוויות פרסמו קיצורים שלא חוברו למאזין פעיל | סוכן Inquiry: Slash, Ctrl+Enter ו־Ctrl+S משתמשים באותם handlers, אישורים ושומרי פרסום; קלט טקסט, composition, dialog ופרסום ממתין מוגנים; המאזין מוסר ביציאה. |
| R-01 | בדיקה המשיכה עם `const created = {}` ללא יצירה מוכחת | סוכן QA: המתנה ל־201 האמיתי, לכידת ID מוחזר, קריאת API/DB ורענון; מסלול חסום מאמת שאין כתיבה. |
| R-02 | assertion מוקדם לפני תוצאת הקיצור | סוכן QA: listener נרשם לפני הפעולה, והבדיקה מחכה לתוצאת הממשק/הבקשה. התיקון חשף תקלה אמיתית נוספת בתיאור רב־שורי. |

### ממצאים מהסקירה העצמאית

IR-01: טעינה מפורשת של עריכת הודעה ישנה השתמשה בתחילה ברענון מוגבל ויכלה להחזיר cache ישן. הסוקר העצמאי דרש קריאה חדשה של ההודעה המדויקת. נוסף מסלול סריקה מפוג'נת מורשה, ללא fallback ל־cache, עם guards לביטול/הרשאה/גרסה חדשה יותר שכבר נצפתה, ונוסף תרחיש חי מעל 200 הודעות.

IR-02: בחירת תבנית לתיאור קיים מוסיפה מעבר שורה, אך create/update הפעילו validator חד־שורי שדחה LF/CR. חוזה OpenAPI, מודל Ticket, textarea ופעולת בחירת התבנית תומכים בתיאור רב־שורי. helper ייעודי לתיאור מאפשר LF/CR בלבד מתוך תווי הבקרה, ושומר NFKC/trim, אי־ריקנות ומגבלת 20000. שדות חד־שורתיים, validator משותף, מזהים והזדהות לא שונו. תרחיש הקיצור הראשי חוזק לפרסום תוכן התבנית עצמו, ללא החלפתו לפני השמירה.

IR-03: בדיקת F-06 במסך צר גילתה שתפריט הקטגוריות הקיים נשאר פתוח מעל dialog חדש. ה־portal שלו בגובה שכבה 9999 חסם Cancel, ובשולחן עבודה החזרת focus מאוחרת שיבשה Tab. המשלב יישם את הצעת Local UI, לאחר סקירה נפרדת של QA: סגירת התפריט ומיקוד העוגן הקבוע לפני פתיחת חלון יצירה/עריכה. לא שונו PortalMenu, שכבות גלובליות או CSS.

IR-04: שמירת `[]` לתבניות כבר עבדה, אך בורר התבניות בפנייה חדשה פירש את המערך הריק כנתון חסר והציג defaults. תנאי בחירת המקור ב־`useInquiryForm` מכבד כעת כל מערך מפורש, כולל ריק; רק נתון חסר מאותחל. בדיקה חיה נפרדת מאמתת `[]`, תבנית בעלת תוכן ריק ותבנית מושבתת, מול API/DB ובורר לאחר reload.

## קובצי ייצור ששונו ביחס לעץ העבודה ההתחלתי

21 קבצים, ולא החלפה של המימוש המאושר כולו:

- `tamar-front/src/features/tickets/chat/components/TicketChatDrawer.jsx`, `hooks/useTicketMessages.js`, `domain/ticketMessageEdit.js` — בסיס עריכה, שימור draft ופתרון עימות.
- `tamar-front/src/features/inquiries/hooks/useInquiryForm.js`, `domain/inquiryWorkflow.js`, `domain/inquiryShortcuts.js`, `domain/dependentRequiredness.js`, `components/CustomerHistoryDrawer.jsx`, `components/PublishActions.jsx`, `components/RoomFieldsCard.jsx` — הקשר פרסום/שיוך, היסטוריה, תלות וקיצורים.
- `tamar-front/src/pages/NewInquiryPage/NewInquiryPage.jsx`, `tamar-front/src/pages/TicketListPage/TicketModal.jsx` — חיבור המנגנונים למסך ולפרטי הפנייה הקיימים.
- `tamar-front/src/features/sla/SlaSettingsCard.jsx` — פעולות SLA וה־guards שלהן.
- `tamar-front/src/features/auth/local/LocalDevelopmentAuthUi.jsx`, `tamar-front/src/components/layout/AppShell.jsx` — הכלת כפתור הפיתוח בזרימה המקומית.
- `tamar-front/src/features/tickets/components/InquiryCategoriesDropdown.jsx` — מעבר מתפריט לחלון, יצירה ועריכה.
- `tamar-server/src/modules/tickets/domain/dependentFieldValidation.js`, `domain/typedFieldValidation.js`, `services/TicketService.js` — חוזה הילד שאינו ישים, בשינוי השרשרת הרלוונטית בלבד.
- `tamar-server/src/modules/tickets/domain/ticketDescription.js`, `validation/ticketValidation.js` — תיאור רב־שורי ביצירה/עדכון.

קובצי הבדיקות החדשים והשינויים ל־`form-chain.spec.cjs` ול־`utility-bulk.spec.cjs` מפורטים ב־`SOURCE-SCOPE.json` שבחבילה. ה־diffs נפרדים לייצור ולבדיקות ומשווים לצילום עץ העבודה שנשמר בתחילת המשימה. אין diff מול HEAD שמייחס לתיקון הזה עבודה מקומית קודמת.

## ניסיונות ושחזור כשלים

- ראיות המקור: ZIP הביקורת המקורית, SHA256 `2cc91d0b8b0a886a180b5c1194b1430a9c932c5678722b2656cf8d6fb75d3e8b`, גודל 29,352,069 בתים, נשמר ללא שינוי. ב־ZIP שסופק אין קובץ בשם `tamar-system-e2e-independent-review-he.md`; R-01/R-02 טופלו לפי הטקסט המפורש בבקשה, ונוספה סקירה עצמאית אמיתית של הסוכן.
- תיקיית `before` מריצה את צילום קוד ההתחלה מול סביבת בדיקה נפרדת. F-01 הוכיח שהעריכה הישנה מתקבלת ב־200 עם precondition שהתקדם ל־2; שאר הממצאים תועדו דרך הממשק וקריאות API/DB לפי הצורך. כישלון צפוי של regression על קוד התקלה מסומן כשחזור, ולא כבדיקה ירוקה.
- ניסיון QA ראשון: 49/58 עברו. שמונה כשלים היו בחוזי fixtures/בוררים/סנכרון; FORM-10 חשף את כשל מעברי השורה האמיתי. התיקונים לא שינו את ההרשאות או החליפו הצלחות במוקים.
- הרצה מלאה `20260927T112413882Z-7003f4ce`: 104/113 בדיקות דפדפן עברו. ארבעת כשלי F-06 נבעו מתפריט הקטגוריות שנשאר פתוח; יתר הכשלים היו fixtures חסרי הפניות לשדות ב־layout, צורת אובייקטים ריקים ביצירת מסמך ראשונה, לחיצה בתוך guard יצירה קיים של 350ms, וציפיית 403 במקום חוזה 404 של העברה לא נראית. לא הוחלשו assertions של persistence. הקוד נשאר קפוא לכל אורך ההרצה.
- הרצה ממוקדת מסביבה חדשה `20260927T114304181Z-2b1f7ba0-triage`: 19/20 עברו. ההמלצה שהתיישנה כבר קיבלה 409 נכון, אך הבדיקה ציפתה לטקסט השרת במקום למחרוזת העברית הקיימת בממשק; לאחר תיקון הציפייה אותו תרחיש עבר בניסיון נפרד. תוצאות הניסיון הכושל נשמרו.

לא הוספו retries או skips אוטומטיים. השהיית 400ms בלחיצת יצירת שדה מדמה לחיצת עכבר מוחזקת החוצה את guard הלחיצה הכפולה הקיים; היא אינה timeout רחב או תחליף להמתנה לשדה החדש. המתנות SLA משתמשות בשעון וב־worker האמיתיים; בדיקת שוויון מדויק למילישנייה משתמשת בפרמטר זמן של predicate ייצור מול רשומה אמיתית ומסומנת כתוספת, לא כבקשת HTTP שתוזמנה בדיוק מלאכותי.

## סוכנים וסקירה

הופעלו חמישה סוכנים בפועל דרך כלי sub-agent: Chat, Inquiry workflows, SLA, Local UI ו־Independent QA. קשיי תשתית והרצות כבדות תוזמנו בסדרה. לכל סוכן הוגדרו קבצים בבעלותו; helpers, runner, הגדרות ותוצרי המסירה באחריות המשלב הראשי. QA לא שינה קוד ייצור ולא מאשר את מימושו שלו. דוחות החזרה, OWNERSHIP והסקירה העצמאית נשמרו לצד הראיות.

## פירוש ראיות וקבלה

בדיקות unit/component, source assertions ו־fault injection מסומנות כתוספת; הן אינן תחליף למסע חי. מסעות הצלחה עוברים דרך דפדפן → API מורשה אמיתי → persistence → קריאה חדשה/רענון → UI. מספר בדיקות, ניסיונות, assertions וקבוצות עסקיות נספרים בנפרד. מקור המכנה הוא 107 קבוצות הביקורת המקורית; אין העתקה של PASS היסטורי להרצה החדשה. וריאנטים שלא הורצו יישארו מפורשים במטריצת הכיסוי.

יש להבחין בין חסם fixture אלפאנומרי במסלול ההזדהות המקומי המספרי לבין נרמול שאילתת חיפוש. לא שונו SSO, hashing, uniqueness או מזהים שמורים כדי לעקוף את החסם.

צילומי המסך הם PNG ישירים מהדפדפן, ללא צילום מציג תמונות, הקטנת תמונה או CSS zoom. בדיקת native zoom מדווחת לפי שינוי מדוד ב־DPR וב־CSS viewport; משלוח קיצור שלא משנה אותם אינו נספר כבדיקת zoom מוצלחת.

## תוצאת המועמד הסופי

הרצה מלאה: `20260927T114854051Z-e15a6269`. ניסיון תשתית משלים: `20260927T145428296Z-host-replay`. [RESULTS](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/RESULTS.json) כולל ספירות נפרדות, וה־[EVIDENCE-INDEX](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/EVIDENCE-INDEX.md) מקשר לראיות לפני/אחרי, צילומים, לוגים ובעלות תהליכים.

| פקודה / חבילה | תוצאה מדויקת |
|---|---|
| `node e2e/system-e2e-remediation/run.cjs` | ריצה מלאה; exit 1 בגלל שתי ההפרעות המתועדות; קוד המועמד לא השתנה |
| חבילת frontend הקיימת, באמצעות רשימת `node --test` שב־package.json | 112/112; אפס כישלונות, דילוגים וביטולים |
| `node scripts/run-tests.js` מתוך `tamar-server`, עם `TEST_MONGODB_URI` של ההרצה | 426/426; אפס כישלונות, דילוגים וביטולים |
| בדיקות ממוקדות ושימור field-editor/input, באמצעות `node --test` | 170/170; אפס כישלונות, דילוגים וביטולים; חלקן חופפות לחבילות אחרות ולכן אין לחבר לספירת תרחישים ייחודיים |
| `node node_modules/vite/bin/vite.js build --outDir <run>/private/build` עם `VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN=false` | exit 0; תוצר הייצור נבדק מול backend אמיתי |
| `node node_modules/@playwright/test/cli.js test --config=e2e/system-e2e-remediation/audit.config.cjs` | 120 passed, 2 timedOut מתוך122; workers=1, retries=0, ללא skips |
| אותה פקודת Playwright עם `--grep 'SET-10-width\|JOURNEY-03'`, דרך wrapper מתועד בסביבה חדשה | 2/2, exit 0; SET-10-width ב־15.2 שניות, JOURNEY-03 ב־4.2 שניות; סה״כ22.8 שניות |

רשימות הארגומנטים המלאות, כולל כל קובצי `node --test`, נמצאות ב־[commands.jsonl](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/attempts/commands.jsonl). פקודת הניסיון המשלים והפלט נשמרו ב־[commands](../artifacts/system-e2e-remediation/20260927T145428296Z-host-replay/attempts/commands.jsonl) וב־[לוג](../artifacts/system-e2e-remediation/20260927T145428296Z-host-replay/logs/manual-replay.log). אין retries אוטומטיים ואין שינוי timeout, assertions, מקור או בדיקות בין הניסיון הראשי למשלים.

יומן Kernel-Power אימת שתי הפרעות: כניסה לשינה עקב מכסה ב־15:05:24 וחזרה ב־17:26:28; כניסה נוספת ב־17:33:23 וחזרה ב־17:51:27, שעון ישראל. הראשונה חלה בתוך SET-10-width; השנייה בתוך צילום JOURNEY-03 לאחר assertions של נתוני ה־build והרענון. ה־[ראיות העצמאיות](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/qa-host-interruption.json) כוללות זמנים והצלבה עם הניסיונות. גם הניסיון המשלים בודק את התרחישים המלאים, ולא רק משלים צילום חסר. [BUILD-REUSE](../artifacts/system-e2e-remediation/20260927T145428296Z-host-replay/BUILD-REUSE.json) מאמת העתקה זהה של bytes מכל קובץ בתוצר הייצור המקורי; לא בוצע rebuild שונה.

## מטריצת סגירה וראיות ישירות

כל תשעת הממצאים נסגרים עבור התקלה המדווחת; בדיקותיהם עברו בהרצה הראשית עצמה. [CLOSURE.json](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/CLOSURE.json) מכיל בעלים, תרחישי חובה, משכים וראיות לפני/אחרי. סגירת F-06 אינה סגירת כל ליקוי חזותי ב־VIS-01.

| ממצא | תרחישים תלויים | ראיה נוכחית |
|---|---|---|
| F-01 | CHAT-02/03/04 | [200→409→200, DB וטיוטות](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/F-01-CHAT-03.json); [הודעה מעבר לחלון200](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/F-01-old-edit-reload.json) |
| F-02 | FORM-07, TICKET-02, JOURNEY-02 | [יצירה אחת ושיוך retry לאותו ID](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/REM-F02-6ab903d05173018c0a55ecb8.json) |
| F-03 | SLA-01/02/04/05/06, DASH-07 | [preview, activation, worker וקריאות חדשות](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/SLA-F03.json) |
| F-04 | FORM-04, TICKET-01 | [View לרשומה המוחזרת ושמירת הטיוטה](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/REM-F04-6ab903d85173018c0a55ecc2.json) |
| F-05 | FORM-03, SET-06, JOURNEY-01 | [תלות ריקה, ניקוי צאצאים ופרסום](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/REM-F05-6ab903dd5173018c0a55ecc9.json) |
| F-06 | BOARD-04, VIS-01/02 | [מקלדת/עכבר/איפוס במסך צר כהה](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/F06-narrow-dark.json), ושלושת הווריאנטים הנוספים ב־CLOSURE |
| F-07 | FORM-10 | [קיצורים, תבנית ופרסום אמיתי](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/REM-F07-6ab903e45173018c0a55ecd1.json) |
| R-01 | FORM-03 | [ID אמיתי, API/DB ורענון](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/FORM-03-6ab905bc5173018c0a55ee72.json) |
| R-02 | FORM-10 | [תגובה מתוזמנת ותיאור התבנית נשמר](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/FORM-10-6ab905cc5173018c0a55ee78.json) |

ה־[מסע המחובר JOURNEY-02](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/assertions/JOURNEY-02-6ab904ba5173018c0a55edb9.json) כולל יצירה, שיוך, My Tasks אצל משתמש אחר, הודעה, העברה, קבלה, סגירה והתאמה לדשבורד ולהיסטוריה, סביב ID קנוני אחד. הוא אינו צירוף של החלפות API בלבד למסכים שלא נבדקו.

## צילומים ושימור ההתנהגות המאושרת

ה־[סקירה החזותית](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/VISUAL-REVIEW.md) מתעדת מה נראה ומה נשאר פגום. צילומים ישירים לדוגמה: [עימות צ׳אט](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/screenshots/F-01-conflict-retains-draft.png), [עורך כהה ושלושה ערכי אב](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/adapted-live/corrected-reference-default-dark.png), [קבוצה6–10](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/screenshots/SET-04-thirteen-group-1.png), [קבוצה11–13](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/screenshots/SET-04-thirteen-group-2.png), [דשבורד מסונן לאחר רינדור סופי](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/adapted-live/dashboard-filter-integration.png).

בדיקות השימור כוללות explicit Save, טיוטות ושמות ריקים, תבנית בעלת תוכן ריק ומערך `[]`, חמישיות אב וסדר/מיפוי, גרירת אריח בעכבר ומחיקה עצמאית, preview, narrow/light/dark וששת שילובי פעולות dialog בזמן toast פעיל ב־420×740. המדידות בארבעת שילובי המסך/ערכה מאשרות גוף עורך בגובה557 ללא overflow; CSS ופונטים של העורך לא שונו. [27 קובצי החוזים](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/PRESERVED-CONTRACTS.json) נבדקו מול נקודת ההתחלה ונשארו זהים, לרבות editor/settings persistence, helper החיפוש והזדהות/זהות.

## כיסוי107 הקבוצות ומגבלות שנותרו

ה־[מטריצה העצמאית](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/COVERAGE.json) משאירה את107 הקבוצות המקוריות ואת ההשמטות בכל שורה. סטטוסים:100 PASS למחלקות שבוצעו,2 PASS_AFTER_INFRASTRUCTURE_REPLAY, אחת PARTIAL, שתיים BLOCKED ושתיים NOT_APPLICABLE. PASS אינו אומר שכל וריאנט עסקי בקבוצה נבדק. 45 קבוצות כוללות כיסוי ממוקד ללא השמטה רשומה; 56 כוללות מחלקות חלקיות; RES-03 הוא תצפית חלקית; VIS-01 כולל ליקוי פתוח; שתי קבוצות חסומות ושתי יכולות אינן זמינות ולכן אינן ישימות. אין להציג זאת כ־107/107 קבלה מלאה.

- VIS-01: שדות השם/תיאור בחלון קטגוריה חורגים שמאלה ב־420×740. הכפתורים שנחסמו ב־F-06 כעת נלחצים ללא force; גלישת הקלט הנפרדת נשארה פתוחה. `InquiryCategoryDialog.jsx` וה־CSS הרלוונטי זהים לבסיס. לא בוצע עיצוב מחדש מחוץ לתיקון.
- VIS-03: Chrome ו־Edge המותקנים נטענו, אך קיצורי zoom לא שינו DPR או CSS viewport. native zoom של125%/150% לא אומת; emulation אינו מוצג כתחליף.
- USER-07: מסלול seed/login המקומי הנתמך דוחה prefix אלפאנומרי עם `401 IDENTITY_CLAIMS_INVALID`. נרמול שאילתות החיפוש נבדק, כולל leading zeros ו־ID מוחזר; הזדהות של משתמש אלפאנומרי אינה מוכחת. לא שונה חוזה זהות כדי לעקוף זאת.
- HIER-07 ו־CHAT-07: יכולות שאינן זמינות במוצר הנוכחי נשארו NOT_APPLICABLE; לא נוספו כדי לשנות את תוצאת הבדיקה.
- RES-03: איסוף האירועים האוטומטי מכסה את עמודי הבדיקה הראשיים; דפי auxiliary נבדקים במסעותיהם אך אינם מכוסים במלואם באוסף המרכזי. יתר ההשמטות הממוקדות מפורטות בשורות COVERAGE, ולא מוסתרות מאחורי בדיקה קשורה.

## Hashes, בעלות וחבילת מסירה

- aggregate של643 קובצי הבסיס: `1ebf44cb403a0ae04971c8d366d08b1750e3b7e5ae55276cfb0c3b5918dbd79f`.
- SHA256 של `BASELINE.json` המקורי: `9f5228c89c7e8cfdc20b8231cb8651a41dec20f733a83832cdf338d19f4531e0`.
- aggregate סופי של564 קובצי מקור/בדיקה/config/packager: `58f8ee4a8aad35a745719c743e6938a0a40782d1303a49ba2ff2b865b720488a`. מספר הקבצים שונה מהבסיס בגלל גבולות האוסף המפורשים; אין להשוות aggregate של אוספים שונים כאילו הם אותה רשימת קבצים.

הריצה הראשית והמשלימה אימתו את הקבצים לפני/אחרי. המסמך וראיות הקבלה נכתבו לאחר הריצה ואינם חלק מקוד המועמד; bytes שלהם נכללים ב־manifest של החבילה. כל תהליכי ההרצות בבעלותנו נעצרו; תיקיות האחסון נשמרו ולא נמחקו. פירוט PID ויציאות נמצא ב־OWNED-PROCESSES ובסוף runtime.log לכל הרצה.

חבילה: `artifacts/system-e2e-remediation/tamar-system-e2e-remediation-acceptance.zip`. היא כוללת diffs נפרדים מול עץ העבודה ההתחלתי,21 קובצי ייצור, מקור/בדיקות רלוונטיים, הוראות שחזור, כל הניסיונות הרלוונטיים, צילומים ישירים וראיות בקשות/persistence מסוננות. `MANIFEST.json` מפרט גודל ו־SHA256 לכל entry אחר; כתיבת ה־ZIP ו־CRC/hash נבדקים מחדש מתוך bytes של ה־ZIP. תוצאת האימות ו־SHA256 של ה־ZIP נשמרים לצדו ב־`ARCHIVE-VERIFICATION.json` כדי להימנע מהפניה עצמית בחבילה. credentials, sessions, identity hashes, DB גולמי, private directories ותלויות אינם חלק מהמסירה.

קישורי הדוח הזה יחסיים ל־checkout. בתוך ה־ZIP יש לפתוח `evidence/20260927T114854051Z-e15a6269/EVIDENCE-INDEX.md`; קישוריו ניידים בתוך תיקיות החבילה, כולל הסקירה העצמאית והניסיון המשלים.

מסקנת המשלב: התיקונים המדווחים והרגרסיות שלהם מאושרים בתחום שהוכח, עם שתי הפרעות תשתית ששוחזרו בהצלחה בניסיון נפרד. [סקירת QA העצמאית](../artifacts/system-e2e-remediation/20260927T114854051Z-e15a6269/independent-review.md) מתייחסת לאותו מועמד ולראיות המשולבות. אין הצהרת קבלה מערכתית/חזותית מלאה מעבר לכיסוי ולמגבלות המפורטים.
