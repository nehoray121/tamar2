# הודעות דוא״ל ללקוחות — תוצאות בדיקות

תאריך: 10.10.2026. המימוש והבדיקות מקומיים; משלוח ארגוני אמיתי **מושבת ולא נבדק**. נעשה שימוש בלקוחות סינתטיים וב־SMTP שמאזין רק ל־127.0.0.1, ללא יכולת relay. כל ריצה הקימה תהליך MongoDB replica set חדש, אימתה בעלות ומסד ריק לפני כתיבה, ושמרה את 4/4/9 ושמות Environment בעברית. המסד הרגיל לא נפתח או אופס. תהליכי הבדיקה נסגרו; קובצי Mongo זמניים נשארו מחוץ לתיקיית הראיות.

## סקירת אימות נוספת — 10.10.2026, ‏21:50–21:55 שעון ישראל

זו הרצה חדשה של הבקשה לבחון את המימוש, ולא חזרה על תוצאות הסבב הקודם. בוצעה סקירת מקור ובדיקה עצמאית של סוכן QA אחד עם בעלות נפרדת על `customer-notification-storage-review.test.js`. לא נמצא `AGENTS.md` בנתיבי האב או במאגר. ה־working tree כבר היה מלוכלך; המחיקות של הארכיונים והשינויים האחרים נשמרו. בסבב זה נוספו בדיקות ועזרי בדיקה בלבד, ועודכן דוח זה; לא שונו קוד ייצור, מדיניות התראות, credentials או הגדרות המערכת הרגילה.

זהות הקוד: HEAD ‏`c37bff2b2009f224706e5dee3ceafa991467a5f6`, עם השינויים המקומיים של הפיצ׳ר. טביעת 468 קובצי מקור ייצור/build/lockfiles לפני ואחרי כל הרצה הייתה `02afa9a31715982894f13ccaa3c1eed1a7bff1c1fda07922b98f45c15182d749`, זהה לסבב הקודם. [מניפסט הזהות](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-identity.json) כולל גם hashes של 15 קובצי בדיקה, harness וכלי השדרוג. `.env.tamar.local` לא השתנה מאז 6.10.2026 ואין בו הגדרות דואר; `tamar-server/.env` אינו קיים, ו־`CUSTOMER_EMAIL_MODE` אינו מוגדר בתהליך, כך שברירת המחדל נשארה disabled.

### פקודות ותוצאות חדשות

כל הפקודות הבאות הורצו מתיקיית השורש, למעט אימות הארכיטקטורה. לכל runner יש תקרת שלב של 240 שניות; לבדיקות הקריסה/דפדפן החדשות יש deadlines של 10–45 שניות. לא הוגדלו timeouts ולא הוחלשו assertions כדי לעבור.

| פקודה/קבוצה | תוצאה חדשה |
|---|---|
| `node e2e/customer-email-notifications/run.cjs` | **15/15**, 0 דילוגים, exit 0, ‏68.970 שניות; [תוצאה](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/result.json) |
| `node e2e/customer-email-notifications/run.cjs tamar-server/tests/customer-notification-unknown-review.test.js` | **7/7**, 0 דילוגים, exit 0, ‏23.347 שניות; [תוצאה](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/result.json) |
| `node e2e/customer-email-notifications/run.cjs tamar-server/tests/customer-notification-storage-review.test.js` | **5/5**, 0 דילוגים, exit 0, ‏13.319 שניות; [QA עצמאי](../artifacts/customer-email-notifications/20261010T185253094Z-1b862746/result.json) |
| חמש רגרסיות שרת משולבות, הפקודה המלאה להלן | **51/51**, 0 דילוגים, exit 0, ‏100.804 שניות; [תוצאה](../artifacts/customer-email-notifications/20261010T185330358Z-bcd43f2f/result.json) |
| יחידות שרת ומתאם SMTP, הפקודה להלן | **53/53**, 0 דילוגים, exit 0, ‏1.220 שניות |
| יחידות/רינדור לקוח ותבניות, הפקודה להלן | **64/64**, 0 דילוגים, exit 0, ‏0.321 שניות; זו אינה בדיקת דפדפן מחוברת |
| `npm run build` | exit 0, ‏266 modules, ‏2.34 שניות; אזהרת chunk קיימת מעל 500 kB |
| בתיקיית `tamar-server`: ‏`npm run verify:architecture` | PASS, ‏300 קובצי CommonJS, exit 0 |
| `git diff --check` | exit 0; אזהרות CRLF בלבד |
| `node e2e/customer-email-notifications/verify-capture.cjs artifacts/customer-email-notifications/20261010T185023347Z-4537a68c` | שתי הודעות אמיתיות שנלכדו פוענחו ונבדקו; exit 0 |

```text
node e2e/customer-email-notifications/run.cjs tamar-server/tests/phase4-ticket-core.integration.test.js tamar-server/tests/phase4-ticket-http.integration.test.js tamar-server/tests/phase4-ticket-resilience.integration.test.js tamar-server/tests/phase6-ticket-transfers-http.integration.test.js tamar-server/tests/workload-assignment-http.integration.test.js

node --test tamar-server/tests/customer-notification-delivery.unit.test.js tamar-server/tests/customer-notification-delivery.smtp.test.js tamar-server/tests/customer-notification-lifecycle.unit.test.js tamar-server/tests/phase4-ticket-core.unit.test.js tamar-server/tests/reopen-ticket.unit.test.cjs tamar-server/tests/ticket-description.unit.test.cjs

node --test tamar-front/src/features/tickets/notifications/__tests__/customerNotifications.test.js tamar-front/src/features/inquiries/__tests__/inquiryRemediation.test.js tamar-front/src/features/inquiries/__tests__/inquiryRemediationComponents.test.js tamar-front/src/features/inquiries/__tests__/fakeRoomFields.test.js tamar-front/src/features/tickets/__tests__/inquiryView.v1.test.js tamar-front/src/features/tickets/__tests__/reopenInquiryArchitecture.test.js
```

פקודת 53 הבדיקות הורצה בפועל מתוך `tamar-server`, עם אותם שמות קבצים תחת `tests/`; למעלה מוצגת הצורה השקולה מתיקיית השורש. `npm test` ‏112/112, חוזי שדות 29/29 ו־provisioning בעברית 3/3 המופיעים בהמשך הם תוצאות **היסטוריות**, ולא הורצו שוב כקבוצות נפרדות בסבב זה.

### UNKNOWN — תוצאות שנמדדו מול SMTP ומסד אמיתיים

| נקודת כשל מוזרקת | מצב שנשמר | הודעות מלאות שנלכדו | תוצאה נוספת |
|---|---|---|---|
| חיבור ל־loopback port סגור לפני שידור | `RETRY/SMTP_CONNECTION_FAILED`, ובהמשך `ACCEPTED` | 1 לאחר הניסיון השני | זהות, Message-ID וצילום האירוע נשמרו |
| ניתוק לאחר תחילת DATA ולפני קבלת הודעה מלאה | `UNKNOWN/SMTP_OUTCOME_UNKNOWN` | 0 | retry רגיל נדחה ב־409; אין resend |
| השרת שמר הודעה מלאה וניתק בלי אישור סופי | `UNKNOWN/SMTP_OUTCOME_UNKNOWN` | 1 | אין resend אוטומטי; retry נדחה ב־409 |
| השרת שמר הודעה והחזיק את האישור עד deadline | `UNKNOWN/SMTP_OUTCOME_UNKNOWN` | 1 | כ־1.16 שניות עד סיום, אפס sockets ואפס פעולות transport פעילות |
| SIGKILL לתהליך worker אחרי claim ולפני SMTP | `IN_FLIGHT` ואז `UNKNOWN/SMTP_LEASE_EXPIRED` | 0 | worker אחר לא שולח שוב; attemptCount נשאר 1 |
| SIGKILL אחרי שהמתאם קיבל אישור SMTP, לפני כתיבת התוצאה | `IN_FLIGHT` ואז `UNKNOWN/SMTP_LEASE_EXPIRED` | 1 | worker אחר לא שולח שוב; attemptCount נשאר 1 |

הקריסות היו של תהליכים אמיתיים המריצים את מחלקות ה־worker וה־SMTP הקיימות. hooks בקוד הבדיקה עצרו בנקודות המוגדרות; לא הוסף hook ל־production `server.js`. ה־lease פג בזמן אמיתי בשתי בדיקות SIGKILL. [ראיות SMTP](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-smtp-failures.json), [ראיות תהליכים שנהרגו](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-killed-workers.json).

בנפרד, SMTP אמיתי אישר הודעה ונעצרה חזרת המתאם: לאחר recovery של הנעילה, כתיבת התוצאה המאוחרת לא החליפה את `UNKNOWN`. נבדקה גם הגנת בעלות מול leaseOwner חדש שהוזרק ישירות במסד הבדיקה; זהו **מבחן גבול של כתיבה מותנית**, לא מסלול עסקי נתמך ליצירת ניסיון חדש מתוך UNKNOWN. במקרה הראשון קוד הבדיקה קידם את שעון recovery; אין להציגו כפקיעה בזמן אמיתי. [ראיות fencing](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-stale-worker.json).

המונים, צילום הנמען/תוכן, eventId ו־Message-ID נשמרו בכל המקרים. עם זאת, אין במודל **היסטוריה מתמידה של כל ניסיון**: קיימים מונים, זמני ניסיון אחרון ושגיאה אחרונה. retry מוחק את האבחון האחרון ואינו שומר את זהות המפעיל. אין לטעון שאומתה היסטוריית ניסיונות מלאה; היא אינה קיימת. ההיסטוריה העסקית של יצירה/סגירה כן קיימת ונבדקה.

### חסימה והתקדמות של פניות אחרות

הורצה בדיוק שרשרת יצירה עם כתובת תקינה → פתיחה UNKNOWN → סגירה רגילה. הסגירה הוחזרה בהצלחה ונשמרה `CLOSED` עם היסטוריית סגירה; אירוע הסגירה נשמר `QUEUED`, אפס ניסיונות, ולא אבד.

הבדיקה חזרה על כך בחמש פניות ואז יצרה וסגרה פנייה נוספת באותו Environment ופנייה ב־Environment אחר. עם `batchSize=2`, ארבע ההודעות התקינות התקבלו ב־SMTP בתוך חמישה מחזורים. חמש הודעות הסגירה החסומות נשארו QUEUED. כך אומתה התקדמות גם כשהודעות חסומות מילאו את ה־batch הראשון. [מחזורים, סטטוסים ומסדי יעד](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-blocking-progress.json).

ב־`CustomerNotificationWorker.js:10,28–39` התנאי חוסם אירוע מאוחר כאשר קיים אירוע קודם באותה פנייה במצב `QUEUED`, `RETRY`, `IN_FLIGHT` או `UNKNOWN`; `FAILED`, `ACCEPTED` ו־`SKIPPED` אינם חוסמים. מעבר RETRY → FAILED ושחרור אירוע הסגירה אחריו נבדקו מול SMTP ‏450 ואז 550, ולא רק בקריאת קוד. לכן ניסיון ידני מאוחר של פתיחה שנכשלה עשוי להישלח אחרי אישור סגירה שכבר התקבל — זו תוצאת המדיניות הקיימת. אומת סדר **הגשה ל־SMTP** במסלול שבו שני האירועים זמינים; אין בכך הבטחה לסדר הגעה לתיבה.

דרך GET הסטטוס והממשק האמיתי אפשר לראות יחד פתיחה UNKNOWN וסגירה QUEUED; אין כפתור retry ל־UNKNOWN. [צילום הממשק](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-unknown-ui.png) ו[תוצאת דפדפן](../artifacts/customer-email-notifications/20261010T185420809Z-fe6a7fe6/review-unknown-ui.json) מראים שהאזהרה מסבירה אי־ודאות, אך הסגירה מסומנת רק „ממתינה לשליחה”. אין `blockedBy` או סיבת חסימה מפורשת ב־DTO; את הקשר מבינים משני הסטטוסים ומהתיעוד. זו מגבלת נראות תפעולית, לא אובדן הודעה.

### חוזה הפיצ׳ר והפערים התפעוליים

15 הבדיקות המחוברות הורצו מחדש על HTTP מאומת, MongoDB replica set ודפדפן מול build ייצור. הן אישרו יצירה אחת OPEN ואירוע פתיחה; פרסום וסגירה עם פנייה אחת CLOSED ושתי כוונות; rollback אחרי כשל בכוונה השנייה; סגירה/פתיחה מחדש/סגירה נוספת; replay ולחיצה כפולה; כתובת חסרה/פסולה ושימור טיוטה; disabled ללא שחרור backlog; צילום נמען אחרי עריכה; העברה וסגירה בין Environments באחסון המקור; הרשאות retry והפרדה מהמחזור העסקי. ה־UI וה־API של הדשבורד הסכימו על תוספת סגורה אחת ואפס תוספת פתוחות. [לוג חדש](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/integration.log), [תוצאות דפדפן חדשות](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/browser-results.json).

נבדקו הודעות לכודות עצמן: נמען envelope סינתטי נכון, From/To ו־Message-ID, subject עברי מפוענח, plain text ו־HTML ב־UTF-8/RTL, escaping וללא התיאור הפנימי, סיכום הסגירה או מספר הלקוח הסינתטי. [EML פתיחה](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/opening-synthetic.eml), [EML סגירה](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/closure-synthetic.eml), [תצוגה שנבדקה חזותית](../artifacts/customer-email-notifications/20261010T185023347Z-4537a68c/captured-email-preview.png).

ה־QA העצמאי הוסיף הוכחה לסירוב retry אנונימי/חדר אחר/אירוע מפנייה אחרת, סירוב שינוי נמען (400), race של שני retries עם תוצאות `[200,409]`, מגבלת שלושה retries ידניים וסירוב לרביעי. נשמרו אירוע/נמען/תוכן/Message-ID וההיסטוריה העסקית לא השתנתה. שינוי `publishAndClose` או `closureSummary` תחת אותו clientRequestId נדחה ב־409. [ראיות retry](../artifacts/customer-email-notifications/20261010T185253094Z-1b862746/independent-retry.json).

**לא הודגם כשל חדש במחזור העסקי, מניעת הכפילויות או שימור ההודעות בתרחישים שנבדקו.** חסימת UNKNOWN היא המגבלה המכוונת שכבר תועדה. הפער התפעולי אושר: **אין פקודה, endpoint או ממשק נתמך לפתרון UNKNOWN**, ואין audit מתמיד של מפעיל retry וכל הניסיונות. חיפוש הנתיבים/הפקודות וסקירת `CustomerNotificationService.js:74–86` מצאו status ו־FAILED-only retry בלבד. עריכת MongoDB ידנית אינה נוהל התאוששות נתמך ולא בוצעה לצורך „פתרון” UNKNOWN.

הצעת ההמשך המינימלית, **דורשת אישור ולא מומשה**: פעולת מנהל תחומה לפנייה ול־Environment הקנוני, עם נימוק והפניה לראיות relay, מזהה מפעיל/זמן ורשומת audit מתמידה, בדיקת מצב/גרסה אטומית ומניעת פעולה מקבילה. קבלה מאומתת ב־SMTP תתועד בלי לשלוח שוב ותשחרר אירועים מאוחרים; אי־קבלה מאומתת תאפשר בקשת ניסיון מפורשת באותו אירוע ונמען, בלי להסוות UNKNOWN כ־FAILED; אי־ודאות תישאר UNKNOWN. אין לשנות נמען, להבטיח מסירה לתיבה או לשחרר חסימה על סמך השערה. רצוי לצרף סיבת המתנה ומזהה אירוע חוסם, ו־Message-ID למנהל מורשה לצורך התאמה לראיות. מדיניות הסדר עצמה לא שונתה.

### שדרוג, startup ומוכנות להפעלה ארגונית

ב־QA העצמאי אומתו פיזית כל validators ואינדקסי החוזה ב־users/management ובשני Environments — **4/4/9/9**. שדרוג מחוזה runtime הקודם: check לא שינה metadata או מסמכים; חמש בקשות apply עם אישור תחזוקה/טביעה חסרים או טביעה לא תואמת סורבו ב־exit 1 ללא שינוי; אלה הגנות הפעלה, לא בדיקת הרשאת משתמש. apply תקין וחוזר שמרו hashes של כל המסמכים ויצרו אפס הודעות עבר. [אחסון חדש](../artifacts/customer-email-notifications/20261010T185253094Z-1b862746/independent-fresh-storage.json), [שדרוג והגנות](../artifacts/customer-email-notifications/20261010T185253094Z-1b862746/independent-upgrade.json).

**startup רגיל מבצע שינויי סכימה גם כשהמשלוח disabled.** תהליך `server.js` אמיתי החל על validator ישן ואינדקסי דואר חסרים, החליף/הוסיף אותם אוטומטית, יצא ב־0 ולא פתח אף חיבור SMTP. לא נמסרו לו fingerprint או maintenance acknowledgement. המסלול הוא `server.js:83` → `config/database.js:45–46` → `modelFactory.js:399–407` → `topology.js:88–90`. הגנות ה־CLI חלות על ה־CLI ואינן שער שמחייב כל startup. זהו ממצא התנהגות מאומת, ולא הוכחה לפגיעה בנתונים. [ראיות startup מושבת](../artifacts/customer-email-notifications/20261010T185253094Z-1b862746/independent-disabled-startup.json).

לפני התקנה רגילה יש להחליט במפורש אם DDL אוטומטי באתחול מקובל. אם נדרש שדרוג רק בחלון תחזוקה מאושר, נדרש שינוי נוסף שיפריד בדיקת מוכנות משינוי הסכימה; הוא לא בוצע בסקירה. יש לבצע גיבוי ושדרוג מתואם על היעד המאושר לפני העלאת הגרסה. בנוסף, `ready:true` של כלי השדרוג בודק validators ואינדקסים של Environment runtime בלבד; בשאר האוספים הוא בודק שמות ומספרים. אין להציגו כאישור גורף לכל חוזי המסד. הבדיקות שלנו בדקו את יתר החוזים בנפרד.

לפני SMTP ארגוני עדיין נדרשים שרת/פורט, `SMTP_FROM` מאושר, TLS או STARTTLS מחייב ומאומת, CA/servername ו־credentials לפי הצורך, כתובת בדיקה מאושרת, והפעלה מפורשת `CUSTOMER_EMAIL_MODE=smtp`. יש להכריע בפער ההתאוששות/המעקב ולבדוק מול ה־relay והתיבה בפועל. SMTP הבדיקות היה loopback plain capture בלבד: לא אומתו TLS ארגוני, הרשאות relay, סינון/הסגר או הגעה לתיבה. קבלת SMTP ו־Message-ID יציב אינם exactly-once inbox delivery. המסד הרגיל לא חובר ולא שודרג; אין להסיק שההתקנה הרגילה מוכנה רק מהצלחת המסד המבודד.

### כישלונות בדיקה שנשמרו והיקף השינויים

ניסיון UNKNOWN ראשון [`20261010T185236982Z-1980f34f`](../artifacts/customer-email-notifications/20261010T185236982Z-1980f34f/integration.log) הסתיים 4/6: שתי assertions השוו את כותרת Message-ID כשורה אחת, בעוד Nodemailer קיפל אותה כחוק. תוקן parser הבדיקה ל־unfolding והשוואה מדויקת של הערך, בלי שינוי בייצור; אחריו עברו 6/6, ולאחר הוספת בדיקת UI עברו 7/7. שני ניסיונות QA עצמאיים [`20261010T185205347Z-6f475fde`](../artifacts/customer-email-notifications/20261010T185205347Z-6f475fde/integration.log) ו־[`20261010T185228423Z-49b206de`](../artifacts/customer-email-notifications/20261010T185228423Z-49b206de/integration.log) תיעדו שגיאות harness בחתימת hook/בחירת native collection ובהשוואת שם אינדקס שנוצר אוטומטית. הן תוקנו בבדיקות בלבד. הזרקות SMTP/קריסה מתוכננות הן תרחישי הבדיקה, ולא תקלות בלתי צפויות ביישום.

קבצים חדשים בסבב: `tamar-server/tests/customer-notification-{unknown,storage}-review.test.js`; ‏`e2e/customer-email-notifications/review-capture.cjs`, ‏`review-worker-child.cjs`, ‏`review-unknown-browser.cjs`. ה־runner הקיים וקוד הייצור לא שונו. הראיות כוללות לוגים נבחרים, JSON מסונן, הודעות סינתטיות וצילומים; לא נוצר ZIP. קובצי shutdown של הריצות מאשרים סגירת Mongo שבבעלות הבדיקה; גם תהליכי child, preview ו־SMTP נסגרו. לא הורצה סוויטת E2E כלל־אתרית.

## תוצאות היסטוריות — סבב המימוש הקודם

| בדיקה | תוצאה |
|---|---|
| מסלול משולב API אמיתי, עסקאות Mongo, SMTP אמיתי ודפדפן מול production build | **15/15 עברו**, 0 דילוגים, exit 0, ‏71.64 שניות |
| השלמת דפדפן ממוקדת: לחיצה כפולה, סיכום לא תקין, התאמת דשבורד והיסטוריה | **1/1 עברה**, exit 0, ‏19.65 שניות |
| בדיקות backend ממוקדות סופיות: delivery unit/SMTP, lifecycle, core, reopen, description | **53/53 עברו**, 0 דילוגים, exit 0 |
| רגרסיות backend קיימות: phase4 core/HTTP/resilience, phase6 transfers HTTP, workload assignment HTTP | **51/51 עברו**, 0 דילוגים, exit 0, ‏109.14 שניות |
| provisioning קיים של Environment בעברית על replica נפרד | **3/3 עברו**, exit 0 |
| רגרסיית frontend הרגילה `npm test` | **112/112 עברו** |
| frontend/תבניות ממוקד | **64/64 עברו** |
| רגרסיית חוזי שדות אחרי עדכון רשימת השדה החדש | **29/29 עברו** |
| `npm run build` | exit 0, ‏266 modules, ‏2.63 שניות; CSS ‏413.29 kB, JS ‏838.40 kB; אזהרת chunk קיימת מעל 500 kB |
| אימות ארכיטקטורה | exit 0, ‏298 קובצי CommonJS |
| `git diff --check` | exit 0; אזהרות CRLF בלבד |

ריצה משולבת סופית: [`20261010T170045000Z-e2b61735`](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/result.json). השלמת דפדפן: [`20261010T170204166Z-478f2f76`](../artifacts/customer-email-notifications/20261010T170204166Z-478f2f76/result.json). בשתיהן טביעת 468 קובצי production source, build ו־lockfiles הייתה זהה לפני ואחרי:

`02afa9a31715982894f13ccaa3c1eed1a7bff1c1fda07922b98f45c15182d749`

## מה נבדק בפועל

- יצירה דרך HTTP מאומת יוצרת כוונה אחת ב־runtime ושולחת לנמען הלקוח, ללא fallback למפעיל; סטטוס `ACCEPTED` נקרא מחדש מה־API.
- בקשות יצירה וסגירה מקבילות וחוזרות, עריכה ופתיחה מחדש: אין כפילות; סגירה אחרי פתיחה מחדש מקבלת אירוע חדש.
- פרסום וסגירה אטומיים: פנייה אחת CLOSED, היסטוריית CREATED/CLOSED, שתי כוונות OPENED/CLOSED לפי סדר, replay לא משכפל. הזרקת כשל אחרי כתיבת כוונת הסגירה מבטלת את הפנייה ואת שתי הכוונות.
- כתובת חסרה נרשמת SKIPPED; כתובות מרובות ו־CR/LF נדחות. טיוטה, שגיאת לקוח, ביטול אישור והקצאת מספר אינם שולחים. שדה הדוא״ל נשמר בטיוטה אחרי reload.
- צילום כתובת/שם ותוכן נשמר אחרי עריכה מאוחרת. בדפדפן נערכה הכתובת דרך עריכה מורשית; reload הציג את הכתובת החדשה, אישור הפתיחה נשאר לישנה ואישור הסגירה נשלח לחדשה.
- שני workers אמיתיים לא שלחו אותו ניסיון פעמיים. כשל עסקה אינו משאיר פנייה או כוונה חלקית.
- העברה בין שני Environment וסגירה ביעד: שתי כוונות ב־Environment המקור בלבד, ללא עותקי פנייה/הודעה ביעד.
- אנונימי ומשתמש במערכת אחרת אינם קוראים סטטוס/מפעילים retry. ROOM_USER מורשה צפייה אינו רשאי retry; מנהל יכול לנסות שוב כל אחת משתי הודעות שנכשלו, תוך שמירת event ו־Message-ID.
- SMTP ‏550 יוצר FAILED; ‏450 יוצר RETRY ואז מיצוי ניסיונות; retry מורשה מצליח באותו אירוע. אובדן אישור אחרי DATA ו־DATA timeout יוצרים UNKNOWN, ללא resend אוטומטי או ידני. ACCEPTED אינו ניתן לשליחה חוזרת.
- SKIPPED עקב disabled אינו משתחרר בהפעלה; גם RETRY עתידי עובר ל־SKIPPED כאשר worker מושבת ולא משתחרר לאחר מכן.
- **שני תהליכי `server.js` אמיתיים** התחילו ונסגרו ב־exit 0: worker אוטומטי של startup שלח עבודה מתמידה לאחר restart; lease שפג נרשם UNKNOWN ללא resend. מחזור SLA לא שונה.
- provisioning חדש ושדרוג בפועל של runtime עם validator ישן וללא אינדקסי דוא״ל: CLI ‏check → apply עם fingerprint → check הצליח, נשמר 4/4/9; מסמכים חסרים/recordKind לא מוכר נדחו; לא נוצרו הודעות היסטוריות.
- בדפדפן לחיצה כפולה על אישור פרסום־וסגירה יצרה **POST אחד**, פנייה CLOSED אחת ושתי הודעות. סיכום קצר לא יצר POST. ההיסטוריה הציגה את הפנייה, ו־API וה־UI של הדשבורד הסכימו: total ו־closed עלו באחת; open לא השתנה.
- שתי הודעות SMTP שנלכדו פוענחו בפועל: נושאים בעברית, plain text UTF-8 עם שורות, HTML RTL, escaping של שם המכיל `< >`, זמן ישראל, והיעדר תיאור/סיכום פנימי ומספר אישי. ה־HTML נפתח בדפדפן ונבדק חזותית ללא חיתוך או חפיפה.

ראיות נבחרות: [לוג משולב](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/integration.log), [פתיחה EML](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/opening-synthetic.eml), [סגירה EML](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/closure-synthetic.eml), [תצוגת הודעות שנלכדו](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/captured-email-preview.png), [מצב סגירה אחרי reload](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/browser-closure-after-reload.png), [תוצאות דפדפן משלימות](../artifacts/customer-email-notifications/20261010T170204166Z-478f2f76/browser-results.json), [restart אמיתי](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/normal-server-restart.json), [טופולוגיה ושדרוג](../artifacts/customer-email-notifications/20261010T170045000Z-e2b61735/topology.json).

## כישלונות ראשונים ותיקונים

ההרצה הראשונה `20261010T165259437Z-6370b7e7` עברה 12 בדיקות backend ונכשלה בניווט Vite קר עם timeout של 15 שניות. ניסיונות הדפדפן הממוקדים הבאים הובילו לתיקוני harness בלבד: המתנה ל־auth ולהקצאת מספר, רישום origin של הדפדפן ב־CORS של ה־fixture, שימוש ב־production preview, ובדיקת כתובת בטקסט במצב קריאה. הבדיקה המיידית לשתי הודעות הותאמה ל־polling המוגבל של העובד; המימוש הוסיף עיבוד רציף של אירועי אותה פנייה. הריצה `20261010T165954793Z-4b97fa83` עברה לפני הריצה המשולבת הסופית. לוגי הניסיונות נשמרו בנפרד ולא הוחלפו בתוצאות הסופיות.

ב־QA נמצא גם parser של retry שדרש ObjectId למרות מזהה הודעה טקסטואלי; הוא תוקן לפני הריצה המשולבת הראשונה, ונבדק אחר כך בהצלחת retry אמיתי. חוזי שדות קיימים נכשלו תחילה 20/22 בגלל רשימת שדות ללא הדוא״ל החדש; הציפייה עודכנה ולאחר מכן 29/29 עברו. checkpoints מוקדמים של backend ‏36/36 ו־48/48 אינם מוצגים כתוצאה הסופית 53/53. פענוח MIME של הראיות תוקן כדי להתעלם מרווח בין encoded words כנדרש; בדיקת שתי ההודעות והתצוגה עברה.

## שחזור ומגבלות

לאחר build: `node e2e/customer-email-notifications/run.cjs`. לדפדפן בלבד: הוספת `--browser`. הדרישות הן MongoDB ‏8.3 מקומי ו־Chrome; הנתיב ל־mongod ניתן להחלפה ב־`TAMAR_QA_MONGOD`. ה־runner לא מקבל URI חיצוני ולא משתמש במסד רגיל. בדיקת MIME: `node e2e/customer-email-notifications/verify-capture.cjs artifacts/customer-email-notifications/<run-id>`.

לא נבדקה מסירה דרך relay ארגוני או תיבה אמיתית; אין אישור כזה ואין כתובת בדיקה מאושרת. אין הבטחת מסירה פעם אחת או סדר הגעה לתיבה. UNKNOWN נשאר לבירור ומעכב אירועים מאוחרים באותה פנייה. הבדיקה מכסה restart רגיל ו־lease שפג המדמה הפסקה בזמן ניסיון; כיבוי אלים ממש לאחר תשובת SMTP ובדיוק לפני כתיבת הסטטוס אינו מוזרק לתהליך production. לא הורצה שוב כל סוויטת האתר; בוצעו הרגרסיות הרלוונטיות והרצה משולבת על קוד יציב.
