# קבלת תמר ו־IT-Zi / Operations — 27.10.2026

**עדכון סגירת קבלה:** הושלמה כעת [הרצת שרת מלאה על מועמד סופי יציב](itzi-local-acceptance-closeout-20261027.md): **1,169 PASS, אפס FAIL/SKIP**, בנוסף ל־635 בדיקות Node20 ו־768 בדיקות פרונט. נוספו 13 קבוצות UI למשתמשים, לוחות ותבניות ותוקן מיפוי הרשאת ניהול קטגוריות. הדוח להלן שומר את ראיות סבב הקבלה הראשון; זהות המועמד המעודכן והחלטת הקבלה העדכנית נמצאות בדוח ההשלמה.

בדיקת הקבלה בוצעה על ה־checkout הקיים, עם דפדפן Edge אמיתי, שרתי HTTP ומסדי Mongo replica מבודדים. Operations האמיתי אינו נגיש; בהתאם להבהרת המשתמש נבדק החוזה שלו באמצעות לקוח HTTP מדומה. לא בוצעה פריסה לייצור.

## החלטת קבלה והיקף

| תחום | מצב | מסקנה |
|---|---|---|
| זרימות תמר המקומיות שנבדקו | PASS | מתאימות לקבלה מקומית לאחר התיקונים; הראיות מפורטות להלן |
| חוזה IT-Zi / Operations מול HTTP ו־Mongo | PASS | לקוח מדומה וזהויות בדיקה חתומות; אינו אישור ללקוח Operations עצמו |
| מחזור SLA אמיתי לאחר התיקון | PASS | מחזור לאחר 300,009 מילישניות, השלמה לאחר הפעלה מחדש וללא אירוע כפול |
| לקוח Operations האמיתי | BLOCKED | קוד/מאגר טרם נמסרו; המשתמש אישר להמשיך בתמר וב־HTTP |
| ספק הזהות הארגוני | BLOCKED | לא סופקו סביבת SSO/JWKS/חשבונות ארגוניים לבדיקת השילוב |
| פניות היסטוריות אמיתיות | BLOCKED לחשיפה חיצונית | 33 פניות ללא binding, ללא הוכחת בעלות או לקוח אינטגרציה |
| מועמד בנוי בבדיקת loopback | PASS | assets, proxy, HTTP, דפדפן, הפעלה מחדש ושחזור למסד נפרד |
| מועמד בתצורת הייצור האמיתית | BLOCKED | origins, TLS, proxy, IdP ויעד SMTP ארגוניים לא אומתו |

**GO מוגבל לזרימות המקומיות ולחוזה שנבדקו. החיבור הארגוני והעלייה לייצור: BLOCKED.** זו אינה הודעת פריסה או אישור גורף לכל תצורת יעד.

## זהות המקור והסביבה בסבב הקבלה הראשון

- פרויקט: `C:\Users\nehor\Desktop\tamar`; רכיבים `tamar-front` ו־`tamar-server`.
- HEAD: `c37bff2b2009f224706e5dee3ceafa991467a5f6`, עם שינויים מקומיים רבים שהיו קיימים. לא בוצעו reset, commit, push או שינוי שיוכים אמיתיים.
- המקור הסופי מזוהה ב־[מניפסט המקור](../artifacts/itzi-e2e-acceptance-20261027/final-source.json), [קובצי המוצר](../artifacts/itzi-e2e-acceptance-20261027/final-product.json) ו־[מצב Git](../artifacts/itzi-e2e-acceptance-20261027/git-state-final.json). חתימת המקור של הרצת ה־API האחרונה: `3883426064f0c179b5dc8af7d54f0f02626360e2d22fbf3de9eef22d5e8a0e81`.
- המופע הרגיל: frontend `http://127.0.0.1:5173`, backend `http://127.0.0.1:4000`. בדיקות הכתיבה השתמשו במופעים מבודדים עם פורטים ומזהי ריצה נפרדים; הכתובות המדויקות רשומות בכל ראיה.
- כל בדיקת Mongo מאמתת ownership ו־replica set ייעודיים. אין הסתמכות על mocks בבדיקות HTTP/UI המסומנות כך. בדיקות יחידה וסוויטת התאימות המדויקת ל־Node מצוינות בנפרד.
- בניית הפרונט: 305 מודולים. Edge: `156.0.4314.42`. Node ‎20.11.1 נבדק גם באמצעות executable רשמי שהורד לתיקיית הבדיקה ונבדק מול SHA256 רשמי; לא הוחלפה התקנת Node המקומית.

## מטריצת הקבלה

| מזהים / תחום | מצב ותוצאה | ראיה |
|---|---|---|
| AUTH01–06: כניסה, refresh, איפוס, החלפת משתמש, פקיעת JWT וביטול session | PASS — 6/6, ספק מקומי אמיתי; ללא הזרקת token לזרימת ההתחברות | [דוח התחברות ובנייה](../artifacts/itzi-e2e-acceptance-20261027/deployment/REPORT.md) |
| U01–07: קליטה ואישור בממשק, סגירה חיצונית, פרטים, היסטוריה, SLA, מונים, סגירת עובד ופתיחה מחדש | PASS — 7/7, כולל סוגר חיצוני ללא חשבון עובד | [דוח UI](../artifacts/itzi-e2e-acceptance-20261027/ui/ui-acceptance-evidence.md) |
| ITZI-FIELDS: ארבעת השדות ריקים/מלאים, יצירה ידנית, עריכה, reload, טיוטת סקירה ואישור | PASS — 3/3; אותם fieldId, רשות נשארת רשות, rawPayload לא משתנה | [דוח UI והראיות](../artifacts/itzi-e2e-acceptance-20261027/ui/ui-acceptance-evidence.md) |
| S01–06: הגדרות, שמירה/ביטול, שני עורכים, מעברי חדר, הרשאות, טקסט/תאריך חובה/בחירה תלויה | PASS — 6/6; שימור השדות המוגנים ושמירת ערכים בפנייה | [דוח UI](../artifacts/itzi-e2e-acceptance-20261027/ui/ui-acceptance-evidence.md) |
| OU01–04 בממשק | PASS — 4/4; קלט פסול, כפילות, אפסים מובילים, עריכה ורענון; סביבה ישנה נשארת ללא OU | [דוח UI](../artifacts/itzi-e2e-acceptance-20261027/ui/ui-acceptance-evidence.md) |
| SYS01–06: חיפוש מעבר לעמוד ראשון, נעיצה, צ׳אט, Excel, הרשאות מדדים והחלפת זהות | PASS — דפדפן ו־HTTP; 12 פניות סינתטיות, pageSize 7; קריאת פנייה מחדר זר נדחית | [תוצאות SYS](../artifacts/itzi-e2e-acceptance-20261027/system-ui-final/runs/2026-10-27T12-23-06-052Z-ecd61f/system-browser-report.json) |
| SYS07: טיוטת עריכה בזמן שינוי נציג אחר ורענון realtime | PASS אחרי תיקון — 409, טיוטה נשמרת, העדכון האחר לא נדרס | [ראיית גרסאות ומסד](../artifacts/itzi-e2e-acceptance-20261027/system-ui-final/runs/2026-10-27T12-23-06-052Z-ecd61f/concurrent-edit-evidence.json) |
| SYS08: העברה מחדר וקבלה בחדר יעד | PASS — פעולות בשני דפדפנים מורשים, reload, currentRoomId במסד ו־activeTransferId ריק | [תוצאות SYS](../artifacts/itzi-e2e-acceptance-20261027/system-ui-final/runs/2026-10-27T12-23-06-052Z-ecd61f/system-browser-report.json) |
| SYS09: הפעלת מדיניות SLA דרך UI ושינוי LOW→CRITICAL | PASS — preview, אישור, reload, יעד חדש לפי createdAt המקורי, השוואת UI/API/Mongo | [תוצאות SYS](../artifacts/itzi-e2e-acceptance-20261027/system-ui-final/runs/2026-10-27T12-23-06-052Z-ecd61f/system-browser-report.json) |
| HTTP-ITZI: כל מלאי הנתיבים | PASS — 68/68, 425 קריאות HTTP, 30/30 פעולות, על המקור לאחר תיקון SLA | [טבלת endpoint/צפוי/בפועל/מסד](../artifacts/itzi-e2e-acceptance-20261027/api-audit-final/runs/2026-10-27T12-30-06-845Z-df6062/scenario-table.md) |
| SC/RC: סגירה, בעלות, מקביליות, הרשאה שהשתנתה ואובדן תשובה אחרי commit | PASS — 18/18; 266 ניסיונות ובהם 6 ניתוקי תשובה מכוונים | [דוח HTTP והתאוששות](../artifacts/itzi-e2e-acceptance-20261027/qa-final-evidence.md) |
| SLA-HTTP: קדימויות, יחידות זמן, 08:00 בישראל ו־DST, 6/2 שעות, שינוי יעד, העברה, סגירה ופתיחה מחדש | PASS — 9/9 קבוצות עם HTTP ומסד אמיתיים | [תוצאות](../artifacts/itzi-e2e-acceptance-20261027/sla-live/integration-results.json), [HTTP](../artifacts/itzi-e2e-acceptance-20261027/sla-live/http-evidence.json) |
| SLA-BACKGROUND: מחזור אמיתי, הפעלה מחדש ומניעת כפילות | PASS — 300,009 מילישניות בין מחזורים, אירוע חריגה נשמר, catch-up אחרי restart ואירוע יחיד | [ראיה סופית וניקוי התהליכים](../artifacts/itzi-e2e-acceptance-20261027/sla-live/final-evidence.json) |
| התראות | PASS בתחומי הבדיקה — intent אטומי, SMTP loopback, MIME, ניתוק/UNKNOWN, retry מוגבל, worker שנקטע | [71/71 וסוג הראיה לכל קבוצה](../artifacts/itzi-e2e-acceptance-20261027/qa-final-evidence.md) |
| מועמד בנוי והפעלה מחדש | PASS — 5/5; UI בנוי, deep-link ו־reload, proxy, auth/CORS, הפעלה מחדש ללא אובדן מידע | [דוח המועמד](../artifacts/itzi-e2e-acceptance-20261027/deployment/REPORT.md) |
| מיגרציה ושחזור | PASS — בדיקות legacy/apply חוזר; snapshot BSON ושחזור למסדים אחרים: 4 stores, 36 collections, 40 מסמכים, hashes ואינדקסים/validators | [דוח המועמד](../artifacts/itzi-e2e-acceptance-20261027/deployment/REPORT.md) |
| נגישות ופריסה | PASS בהיקף שנבדק — RTL, בהיר/כהה, מקלדת, desktop/mobile, פקדים נגישים | [UI](../artifacts/itzi-e2e-acceptance-20261027/ui/ui-acceptance-evidence.md), [סקירה עצמאית](../artifacts/itzi-e2e-acceptance-20261027/root-system-ui-review.md) |

בדיקת Excel הורידה קובץ אמיתי, פתחה אותו ב־ExcelJS ובדקה גם את OOXML: 5 גיליונות RTL, 12 מזהי פניות, תאריכים מספריים, אפסים מובילים בטלפון, עברית ותווים מיוחדים, סיכומים ותרשים native. פתיחה וחישוב מחדש ביישום Excel השולחני: **NOT RUN**. [הקובץ שנבדק](../artifacts/itzi-e2e-acceptance-20261027/system-ui-final/runs/2026-10-27T12-23-06-052Z-ecd61f/synthetic-dashboard.xlsx).

## תקלות שאומתו ותוקנו

| מזהה | חומרה לפני התיקון | סיבה ותיקון | אימות חוזר |
|---|---|---|---|
| DEF-01 | P1 — דריסת מידע בעריכה מקבילה | TicketModal שמר טיוטה ישנה עם גרסה חדשה שהגיעה ב־realtime. נוסף editBaseVersion שנקבע בתחילת העריכה | SYS07: קודם 200 ודריסת HIGH; אחרי התיקון 409, HIGH וערכי השרת נשמרים, הטיוטה נשארת זמינה |
| DEF-02 | P1 — דילוג מחזור SLA | הטיימר תוכנן לפי תחילת cycle, לפני claim/model I/O; התעוררות לפני nextRunAt גרמה לדילוג של מחזור שלם. התזמון משתמש במועד שנשמר גם אחרי הצלחה וגם אחרי כשל | שתי בדיקות scheduler נכשלו לפני התיקון; 65 בדיקות SLA עברו אחריו. מחזור אמיתי לאחר 300,009 מילישניות, restart ו־dedup עברו מול Mongo |
| DEF-03 | P2 — ייחוס סגירה חסר | הנתונים הגיעו ב־DTO אך לא רונדרו; נוסף אזור סגירה, ותוקן fallback של closedAt במתאמים | U01–07, כולל משתמש ללא User מקומי, light/dark, reopen והיסטוריית מנהל־על |
| DEF-04 | P2 — אירוע חיצוני מוצג כ״לא זמין״ במרכז השליטה | formatAuditActor הסתמך רק על actorUserId; נוסף ייחוס בטוח ל־externalActor תקף | 4 יחידות ו־U07 ב־HTTP ובמגירת audit אחרי reload |
| DEF-05 | P2 — אי אפשר לשמור שדה רגיל בחדר IT-Zi | נרמול הפרונט הוסיף מפות ריקות להגדרות מוגנות שהמסד השמיט; שתי שכבות הנרמול משמרות כעת את אובייקט השדה המוגן | כשל 403 מקורי נשמר; S01/S03/S06 שומרים בהצלחה, בלי שינוי מיפויים ובלי הקלה בהגנת השרת |
| DEF-06 | P2 — אין יציאה מקומית נגישה | כפתור האיפוס המקומי תועד אך רונדר כרכיב ריק; הוחזר callback קיים רק במצב פיתוח מקומי | AUTH03–06: ניקוי זהות/חדר, ביטול handle, מעבר משתמש וכניסה מחדש |
| DEF-07 | פער מסירה/ארכיטקטורה | החבילה השמיטה כלי IT-Zi/OU ותיעוד; route factory היה מחוץ לתיקייה הקנונית | אריזה כוללת כלים ומסמכים; factory הועבר ל־api/routes; בדיקות אריזה ו־9 בדיקות ארכיטקטורה עברו |

לא נותר כשל מוצר ידוע פתוח מתוך התרחישים שהושלמו. אין פירוש הדבר שכל צירוף אפשרי של הרשאות, שדות, דפדפן וזום נבדק.

## בדיקות אוטומטיות והכשל המקורי

- פרונט סופי: **768/768 PASS**, ללא skips. שלושת כשלי הפרונט ההיסטוריים עברו בגרסה הנוכחית. הכשל היחיד בסיבוב הראשוני הנוכחי היה ציפיית תווית ישנה ל־HIGH/CRITICAL; היא הותאמה לדרישת SLA המתועדת, תוך שימור בדיקות ערכי enum.
- שרת, הרצה מלאה ראשונית: **1,177 בדיקות — 1,117 PASS, 60 FAIL, אפס skipped**. משך כ־26.9 דקות. המקור השתנה במהלך ההרצה, ולכן אין טענה שזו הרצה מלאה ירוקה על snapshot סופי.
- **כל 60 הכשלים המקוריים הותאמו להרצות ממוקדות שהסתיימו ב־PASS**. נשמרו שמות הבדיקות, חתימות הכשל, הסיבה, קבצי התיקון וקישורי ההרצות. שדות לקוח חובה הושלמו רק בנתוני הכנה חיוביים; assertions של הרשאות, MIME, אטומיות ופרטיות נשמרו. מבנה 4/4/9 ישן עודכן ל־4/6/13 רק במקום שבו נבדקת הטופולוגיה העדכנית; תרחישי מיגרציה היסטורית נשארו היסטוריים. [מיפוי מלא](../artifacts/itzi-e2e-acceptance-20261027/server-failure-reconciliation.md).
- סוויטת Node המדויקת הורצה ב־**Node ‎20.11.1 אמיתי**: **19/19 PASS** לאחר תיקון SLA. ה־runner הכללי אינו מציג אותה כצלחה ב־Node 24; הוא מפנה במפורש לפקודת `test:node20`.
- בעת מסירת הדוח המקורי הסוויטה המלאה של השרת לא הורצה שוב בשלמותה. פער זה **נסגר כעת** בהרצה מלאה יציבה של 1,169/1,169; ראו [דוח ההשלמה](itzi-local-acceptance-closeout-20261027.md). אין לחבר ספירות חופפות לסכום בדיקות ייחודיות.

## חוזה Operations שנבדק

בקריאות אישיות נשלחו שני headers: credential של האינטגרציה ו־JWT חתום של האדם. נבדקו `inquiries:self`, `inquiries:self:close` ו־`itzi:self`; מספר אישי תואם אינו מעניק בעלות.

```http
GET /api/integrations/itzi/v2/me/inquiries?page=1&limit=25&status=OPEN
GET /api/integrations/itzi/v2/me/inquiries/6ae0995e0937391083133631
Authorization: Bearer <integration credential>
X-ITZI-User-Token: <signed person JWT>
```

הרשימה מחזירה `{items,pagination}`; הפרטים DTO ישירות, עם `version`, `closedAt`, `canClose`. השיוך הידני הופעל דרך מסלול binding מורשה עם הוכחת אדם וגרסאות. בוטל binding ונבדקה הסרת הגישה. קריאה וסגירה נבדקו גם לאחר שינוי scopes, העברה, השבתת חדר ותת־סביבה.

```http
POST /api/integrations/itzi/v2/me/inquiries/6ae0995e0937391083133631/close
Authorization: Bearer <integration credential>
X-ITZI-User-Token: <signed person JWT>
Content-Type: application/json

{"expectedVersion":3,"closureSummary":"The requester confirms the issue is resolved."}
```

הטקסט האחרון הוא דוגמת לקוח; ההרצה המדויקת, כולל גוף הקליטה המלא עם OU `8000000020`, תשובת PENDING, האישור, מספר תמר `ITZI2-00000001`, פרטי `/me` וגוף הסגירה שנשלח בפועל, נמצאת ב־[דוגמת זרימה מתועדת ללא סודות](../artifacts/itzi-e2e-acceptance-20261027/verified-flow-example.json).

הסגירה אינה דורשת Idempotency-Key. אחרי ניתוק חוזרים על אותו גוף שמור; אחרי 409 אין להחליף expectedVersion אוטומטית. הניתוקים בבדיקה אירעו **לאחר** שה־proxy קיבל 200 מהשרת ואימת את ה־commit במסד, ולפני שהחזיר bytes ללקוח. בדיקות retry הוכיחו היסטוריה/SLA/outbox יחידים. retry ישן אחרי reopen נדחה. 401/403/404/409/429/503, ולידציה, idempotency של קליטה וכשלים אטומיים מתועדים בטבלת ה־HTTP.

## המופע הרגיל, נתונים וחסמים

בדיקות לפני ואחרי הוכיחו שאין שינוי ב־Tickets, intake, bindings, routing, settings, events וכוונות המייל שנבדקו. השירות החיצוני נשאר כבוי; הקריאות מחזירות `503 ITZI_DISABLED`. לסביבה ״ראשית״ אין OU, יש 33 פניות ללא binding ציבורי מאומת ו־0 לקוחות אינטגרציה. לא בוצע שיוך היסטורי לפי מספר אישי, לא הומצא OU ולא נבחר יעד חדש. [בדיקת שימור והמקור הטעון](../artifacts/itzi-e2e-acceptance-20261027/normal-after.json).

לאחר תיקון ה־SLA האחרון בוצעה הפעלה מחדש מבוקרת של מופע הפיתוח הרגיל. השרת הפעיל חזר ל־health 200, כל חתימות המודולים הטעונים תואמות לקבצים הנוכחיים (`diskDifferences: []`), והשוואת הנתונים לצילום המקורי עברה שוב. supervisor החדש הוא 21556 וה־backend הוא 13668; [רישום ההפעלה](../artifacts/itzi-e2e-acceptance-20261027/normal-restart-final.json). אין שינוי בברירת המחדל הכבויה של הקליטה החיצונית.

הנתונים הסינתטיים מזוהים בכל run ובקובצי `synthetic-records.json`, `fixtures.json` ודוחות הדפדפן. אין שרת בדיקה שנשאר זמין למשתמש בסיום. תשתיות UI מוחקות את מסד הבדיקה בסגירה; חלק מרצי ה־HTTP משאירים dbPath זמני לאחר עצירת Mongo, כפי שמפורט ב־shutdown.json. הראיות, הצילומים וקובץ Excel נשארים בפרויקט. אין נתוני ייצור חדשים שנוצרו במסגרת הבדיקות.

לפני שחרור השילוב האמיתי נדרשים: קוד Operations ובדיקת הזרימה וה־FrozenBody בתוכו; הגדרת trust ארגוני ובדיקת login/refresh/revocation; OU אמיתי, לקוח עם הרשאות מפורשות וגרסת scopes תקפה; binding מאומת לפניות ההיסטוריות הרלוונטיות; origins/TLS/proxy ו־SMTP אמיתיים; וקבלה במופע היעד. מסירת הודעה לשרת SMTP של בדיקה אינה הוכחת קבלה בתיבה ארגונית. גיבוי/שחזור BSON שנבדק אינו אימות כלי mongodump/mongorestore שלא הותקנו.

## קבצים והרצה חוזרת

[רשימת הקבצים ששונו וחתימותיהם](../artifacts/itzi-e2e-acceptance-20261027/changed-files.json) כוללת מוצר, כלים ובדיקות; שינויים קודמים שאינם קשורים נשמרו. [דוח האריזה](../artifacts/itzi-e2e-acceptance-20261027/deployment/REPORT.md) מפנה לחבילת `release-sla-final` שנבדקה, ללא פריסה.

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT='artifacts/itzi-e2e-rerun'
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-http-audit.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-system-acceptance-browser.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-external-close-browser.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-fields-browser.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-settings-acceptance-browser.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-ou-browser.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-local-auth-acceptance.cjs
node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 tamar-server/tests/itzi-requester-close.integration.test.cjs tamar-server/tests/itzi-e2e-recovery.integration.test.cjs
npm run test:front
npm run build
```

לבדיקת SLA מתמשכת משתמשים ב־`e2e/sla-audit/runtime.cjs` עם תיקיית output חדשה ו־`TAMAR_SLA_EMPTY_ROOMS=true`, ואז ב־`e2e/sla-priority/audit.cjs` ו־`background.cjs`. יש לוודא שהפורטים הייעודיים פנויים ולהפסיק רק את התהליכים שבבעלות אותה הרצה. אלו כלי בדיקה מקומיים; אין להריצם מול מסד רגיל.
