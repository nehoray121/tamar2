# חוזה הזהות הסופי של Tamar

ריצה: `20261004T094858Z`, ‏4 באוקטובר 2026. **קבלת מסלול הזהות: PASS. קבלה מלאה של המאגר: אינה ירוקה**, בשל 12 כישלונות חזית קיימים ולא קשורים, המפורטים בהמשך. בהתאם להנחיה המפורשת, הם `PRE_EXISTING` ו־`OUT_OF_SCOPE_FOR_IDENTITY` ואינם חוסמים את קבלת הזהות.

העבודה התחילה מעץ העבודה המלא, כולל שינויים לא מחויבים, בענף `codex/tamar-dashboard-chart-and-new-inquiry-room-ui-fix`, ב־HEAD ‏`625805aba251f2c3e605fc889e6a4cd092820876`. לפני העריכה נבדקו משימות Codex אחרות: לא נמצאה בעלות פעילה חופפת על קובצי הזהות. נשמרו מצב Git, hashes וצילום בסיס. לא בוצעו commit, push, deployment, reset של Git, שינוי חשבון ספק חיצוני או איפוס של מסד הפיתוח הרגיל.

ראיות הריצה נמצאות ב־[`artifacts/final-plaintext-identity/20261004T094858Z/`](../artifacts/final-plaintext-identity/20261004T094858Z/). צילום המקור הפרטי משמש להרצה בלבד ואינו נכלל ב־ZIP.

## 1. סכמת User הסופית

`User.personalNumber is the canonical plaintext String identity field.`

```js
personalNumber: {
  type: String,
  cast: [false, 'Personal number must be a string'],
  required: true,
  select: false,
  validate: /* String לא ריק, עד 128 תווים, ללא תווי בקרה */
}
externalIdentity: {
  provider: String,
  subject: String
}
```

המספר נשמר ישירות ב־MongoDB. אין המרה למספר, ולכן אפסים מובילים נשמרים. פורמט הקלט המקומי נותר שבע או תשע ספרות; ולידציית אחסון ופורמט קלט הם חוזים נפרדים. נרמול החיפוש המאושר נשמר, בלי שינוי ערך הזהות במסד. גם claim מאומת חייב להיות String; ערך מספרי נדחה.

השדות `personalNumberLookupHash`, ‏`personalNumberLast4`, ‏`personalNumberMigrationState` הוסרו מהסכמה הפעילה ומהקוראים והכותבים הרגילים. אין מצב `legacy_missing`. ‏`select:false` והסרת המספר ב־serialization כללי נשמרו לצמצום חשיפה, בלי לשנות את האחסון כטקסט גלוי. API ניהול מורשה ממשיך לקבל את המספר המלא.

## 2. אינדקסים וקריאה טרייה מ־MongoDB

| שם | מפתח | חוזה |
|---|---|---|
| `_id_` | `{_id:1}` | מזהה MongoDB |
| `uniq_user_personal_number` | `{personalNumber:1}` | unique גלובלי, partial על String |
| `uniq_user_external_identity` | `{'externalIdentity.provider':1,'externalIdentity.subject':1}` | unique על הצמד, partial כששניהם String |

ה־partial filter הקיים נשמר בהתאם לחוזה המאושר. כל משתמש רגיל חייב במספר בסכמה; startup ו־seed מסרבים למסד עם מספר חסר, ריק או מסוג שגוי. ייחודיות המספר אינה תלויה בחדר, בתפקיד או בסביבה. רישום האינדקסים משתמש בהצהרות המודלים; אין `syncIndexes()` גורף.

בקריאה ישירה לאחר הדפדפן: **7/7 משתמשים עם String**, אפס חסרים/ריקים, אפס כפילויות, אפס מופעים של כל אחד משלושת השדות הישנים. האינדקס `uniq_user_personal_number_lookup` אינו קיים. אין שדות ישנים ב־snapshots של בקשות גישה; אין מספר מלא בבקשה שהושלמה. רשומת revocation אחת נשמרה במפתח provider/subject, ואפס מפתחות revocation ישנים.

הבדיקה מתייחסת למסד הקבלה המבודד והסופי. מסד הפיתוח הרגיל לא שונה. ראיות: [DB-VERIFICATION.json](../artifacts/final-plaintext-identity/20261004T094858Z/DB-VERIFICATION.json), ‏[FRESH-INSTALL.json](../artifacts/final-plaintext-identity/20261004T094858Z/FRESH-INSTALL.json).

## 3. הסרת קוד המעבר מה־runtime

נמחק `tamar-server/src/auth/LegacyPersonalNumberCompatibility.js`. ב־UserRepository הוסרו lookup לפי hash, ‏`findLegacyByPersonalNumberLookupHash`, ‏`backfillPersonalNumber`, בדיקת legacy בלתי פתור והאפשרויות הישנות. AuthenticatedIdentityService פותר רק לפי מספר קנוני וזהות חיצונית, ובודק שהן מצביעות על אותו User ועל אותו מספר; אין hydrate או fallback.

AccessRequestRepository ו־AccessRequestService אינם משלימים snapshots ישנים בזמן פעולה רגילה. בקשה שאינה מכילה זהות קנונית תקינה נדחית. הוסרו פרמטרי מפתח ההגנה הישנים, הקריאות אליהם, שגיאת frontend מיושנת ותלות שירות שכבר אינה נדרשת. ה־seed יוצר זהות קנונית בלבד.

`PersonalNumberService.protect` כבר לא היה בחוזה הבסיס הפעיל; כעת הוסרה גם שכבת התאימות שנותרה סביבו. `PersonalNumberService` מבצע נרמול, מיסוך וחתימת חדר realtime בלבד. ‏`IDENTITY_LOOKUP_HMAC_KEY` הוחלף בתצורה הפעילה ב־`IDENTITY_SIGNING_KEY`, בהתאם לתפקידו שנותר. לא נכתב dual-write.

הכלי `tamar-front/src/migrations/personalNumberMigration.js` הועבר ל־`tamar-server/migrations/personalNumberMigration.js`; נוסף לידו `relatedIdentityCleanup.js`. רק פקודת ההסבה המפורשת והבדיקות טוענות אותם. התחלה, login, יצירת משתמש, חיפוש ואישור בקשה אינם טוענים כלי הסבה.

## 4. כל ההפניות שנותרו וסיווג HMAC

סריקת טקסט מלאה עם `rg --hidden --no-ignore` כללה קוד, בדיקות, תיעוד, artifacts וגיבויים מוסתרים. הוחרגו Git פנימי, dependencies, bundles/caches ותיקיית ראיות הריצה הנוכחית המכילה עותקי בסיס ומועמד. הסריקה שלפני כתיבת דוח זה מצאה 4,298 שורות ב־498 קבצים: **אפס הפניות פעילות בחוזה ה־runtime ואפס הפניות ללא סיווג**. הדוח הנוכחי נוסף למלאי כתיעוד סופי, בנפרד מספירת הסריקה הראשונית.

כל הופעה מופיעה עם נתיב, שורה וסמל ב־[LEGACY-REFERENCES.json](../artifacts/final-plaintext-identity/20261004T094858Z/LEGACY-REFERENCES.json). אין שם ערכי זהות או תוכן קובצי גיבוי. הסיבות לשימור הן:

| קבוצה | סיבה |
|---|---|
| שני קובצי `tamar-server/migrations/` | הוכחה ממקור מוסמך, ניקוי שדות ואינדקסים בפקודת מנהל חד־פעמית |
| בדיקות זהות, הודעות ו־HTTP; harness דפדפן | בדיקות היעדרות ופרטיות, fixtures של מסד ישן לבדיקת הסבה, ואימות הפעלה ללא המפתחות הישנים |
| מדריך ההסבה הנוכחי | שמות השדות שיש להסיר והסבר שימוש מבודד במפתח הישן |
| `docs/user-management-delete-create.md` | דוח היסטורי של עבודת המחיקה; התיאור האדריכלי הקובע הוא דוח זה ומדריך ההסבה החדש |
| `scripts/package-*.py`, ‏`e2e/system-e2e/package-prep.cjs` | מסננים שמוחקים ערכים רגישים מארכיונים היסטוריים |
| `artifacts/`, ‏`.tamar-backups/`, ‏`.tamar2-backups/` | צילומי מקור, דוחות ו־diffs קודמים; אינם חלק ממסלול הריצה ולא שוכתבו |
| ראיות הריצה הנוכחית | manifests, שמות של קבצים שנמחקו, בדיקות היעדרות, צילום הבסיס ו־diffs; מחוץ למסלול הריצה |

HMAC נשאר ל־provider/subject בחדרי realtime, לאישורי מחיקה ולחתימת הצעות שיוך פנייה. אימות המפתח ב־env שייך לחתימה הנוכחית. HMAC של מספר אישי קיים רק בכלי ההסבה לצורך הוכחת המקור הישן. fixtures מכילים מפתחות סינתטיים לבדיקה בלבד. סיווג ברמת שורה: [HMAC-CLASSIFICATION.json](../artifacts/final-plaintext-identity/20261004T094858Z/HMAC-CLASSIFICATION.json).

SHA-256 של provider/subject ב־revocation נשמר. גם יצירת subject הדטרמיניסטי של ספק הפיתוח נשמרה כחוזה הספק; היא אינה lookup ב־User ואינה משמשת חיבור מחדש להיסטוריה לפי מספר אישי.

## 5. התקנה חדשה ללא סודות legacy

הופעל MongoDB חדש בספרייה זמנית וב־replica set ייעודי, עם פורטים 38923–38926. הבעלות על התהליך, הריקנות והפורטים נבדקו לפני כתיבה. שרת האימות וה־backend הופעלו **לפני seed**, כאשר מספר המשתמשים היה אפס; שני אינדקסי הזהות כבר היו קיימים. שני שמות מפתח ה־legacy הוסרו מסביבת הילדים. רק מפתח החתימה הנוכחי נוצר לסביבה המבודדת.

לאחר מכן נזרעו 6 משתמשים סינתטיים ו־6 memberships, בוצע login, ונבדקו תהליכי המשתמשים והבקשות בדפדפן אמיתי. הבדיקה השתמשה ב־dependencies המותקנים ובמסד חדש לחלוטין; אינה טענה להרצת התקנת npm מחדש. [OWNERSHIP-BEFORE-SEED.json](../artifacts/final-plaintext-identity/20261004T094858Z/OWNERSHIP-BEFORE-SEED.json) ו־[FRESH-INSTALL.json](../artifacts/final-plaintext-identity/20261004T094858Z/FRESH-INSTALL.json) מתעדים זאת.

## 6. שדרוג מסד מקומי או איפוס מפורש

הנוהל המלא נמצא ב־[מדריך ההסבה](plaintext-personal-number-migration.md).

**שימור מידע:** עוצרים כותבים; מספקים מקור מוסמך של מספרים מלאים כמחרוזות; מפעילים dry-run; מתקנים חסרים/התנגשויות; מפעילים apply עם אישור שם המסד ו־`--finalize`. חסר אחד או התנגשות חוסמים את התוכנית כולה. אין המצאת מספרים, המרת Number או backfill בזמן login. apply טרנזקציוני כברירת מחדל; finalize מאמת מחדש את הנתונים ואת שני האינדקסים ומסיר במפורש רק את אינדקס ה־lookup הישן. אינדקסים אחרים נשמרים.

ההסבה מטפלת גם בבקשות ישנות וב־revocations. בקשה ראשונית ממתינה דורשת מקור מלא ואמין; בקשה שהושלמה או שייכת ל־User קיים אינה שומרת עותק מספר מיותר. cutoffs של provider/subject נשמרים, ו־cutoffs מקומיים ישנים לפי hash מוסרים בתהליך המפורש שלפני הפריסה הראשונה.

**איפוס מקומי:** `npm run reset:tamar-dev` מפעיל `scripts/dev-tamar.cjs --seed-only --reset --confirm-reset=tamar_dev`. הפקודה מוחקת מידע מקומי ומזריעה מחדש, ולכן מופעלת במפורש בלבד. נדרשים מצב development, הזדהות מקומית, loopback ושם מסד תואם. בקבלה הופעלה רק נגד ה־MongoDB החדש שבבעלות הריצה; marker סינתטי הוסר ו־6 משתמשים ו־6 memberships נוצרו מחדש. [EXPLICIT-RESET.json](../artifacts/final-plaintext-identity/20261004T094858Z/EXPLICIT-RESET.json).

בדיקות ההסבה מכסות מסד קנוני, שדות ישנים, חסר מקור, הוכחה לא תקינה, כפילויות מספר וזהות חיצונית, rollback, ניקוי מפורש, שימור אינדקס לא קשור והרצה חוזרת. dry-run אחרון על מסד הדפדפן הסופי מצא 7 משתמשים קנוניים, אפס diagnostics ואפס כתיבות מתוכננות: [MIGRATION-FINAL-DRY-RUN.json](../artifacts/final-plaintext-identity/20261004T094858Z/MIGRATION-FINAL-DRY-RUN.json).

## 7. יצירה, חיפוש, auth, בקשות ומחיקה

| זרימה | תוצאה מאומתת |
|---|---|
| יצירה דרך UI ו־POST | String עם אפסים מובילים נשמר; שגיאת פורמט מחזירה 422 ושומרת טיוטה; כפילות 409; User ו־membership באותה טרנזקציה; rollback/retry אינם משאירים משתמש חלקי |
| קריאה וחיפוש | reload ו־GET טריים מציגים את הנתונים; חיפוש במספר מלא משתמש בשדה הקנוני; אין last4/hash fallback ואין שינוי במספר המאוחסן |
| עריכה ו־membership | עריכת המשתמש והוספת שיוך עוברות דרך API אמיתי; הרשאות scope והתפקיד נשמרו |
| הזדהות | login מקומי למשתמש החדש מצליח ללא שדות legacy; claim מספרי נדחה; conflict במספר או provider/subject נדחה |
| בקשות גישה | בקשה ראשונית ובקשה של משתמש קיים, approve/deny/cancel, מניעת כפילות, reload ויצירת User באישור נבדקו; ההחלטה הסופית מסירה עותק מספר שאינו נדרש |
| מחיקה קבועה | User, מספרו וה־memberships נמחקים; השיוכים הפעילים מסתיימים לפי המדיניות; retry של מחיקה idempotent |
| היסטוריה | פנייה ורשומות עסקיות נשארות עם המזהה ההיסטורי וייצוג משתמש שנמחק; יצירה מחדש באותו מספר מקבלת מזהה חדש ואינה מחברת היסטוריה ישנה |
| חשיפה | מספר מלא זמין בניהול מורשה; auth כללי ממוסך; APIs של פניות, realtime, שגיאות ולוגים נבדקו ללא חשיפה מיותרת |

שני תרחישי Playwright מורכבים כיסו את כל 14 צעדי הדפדפן שהתבקשו מול Edge, backend ו־MongoDB אמיתיים, בלי mock לזרימות. שבעה screenshots של נתונים סינתטיים בלבד נשמרו; שדות זיהוי מסוימים ממוסכים. קריאת DB בוצעה בנפרד מה־UI. בדיקות API משלימות את פעולות deny/cancel והרשאות שאינן חלק משני מסלולי ה־UI.

בדיקת הלוגים של backend/auth/worker לא מצאה אף מספר סינתטי מלא שנבדק או JWT; בדיקות logger ייעודיות עברו. הראיה היא [LOG-PRIVACY.json](../artifacts/final-plaintext-identity/20261004T094858Z/LOG-PRIVACY.json).

## 8. sessions ו־revocation

לאחר מחיקה, session קיים מקבל 401, refresh מקומי מקבל 401, socket מחובר מתנתק ו־reconnect נכשל. הזדהות חדשה אינה משחזרת חשבון שנמחק: מתקבל מצב `ACCESS_REQUIRED` עד יצירה או אישור מפורשים.

revocation מבוסס provider/subject בלבד. הטוקן המקומי נושא `auth_time` חתום, וזמן תחילת ה־session המקורי נשמר גם ברענון; כך refresh שהונפק מאוחר יותר אינו יכול לעקוף מחיקה של session ישן. קיימת בדיקה נוספת לאחר חתימת refresh למניעת מרוץ מול מחיקה. אין lookup של cutoff לפי hash אישי, ואין tombstone המשמש שיוך היסטורי מחדש.

בדיקות socket של הסרת הרשאה עודכנו לספק מנהל נוסף באותו scope כאשר מטרתן היא הסרה מוצלחת. נוסף תרחיש שמוודא שהסרת המנהל האחרון עדיין נדחית ב־403 והגישה נשמרת. לא שונתה הגנת המנהל האחרון בקוד המוצר.

## 9. קבצים שהשתנו וגבולות העבודה

52 קובצי מקור/בדיקה/תיעוד השתנו מול צילום עץ העבודה בתחילת המשימה, בנוסף לדוח זה ולראיות. הרשימה המלאה, סוג הפעולה ו־SHA-256 לפני/אחרי נמצאים ב־[IDENTITY-CHANGES.json](../artifacts/final-plaintext-identity/20261004T094858Z/IDENTITY-CHANGES.json), ו־diffs ממוקדים נמצאים בתיקיית `diffs/` וב־ZIP. הרשימה המפורשת מופיעה בנספח להלן.

שינויי ה־harnesses הקודמים של field-editor, room-creation ו־system מסתכמים בהתאמת שם מפתח החתימה לחוזה האימות החדש. `fieldInputAudit.test.js` הותאם לפרמטר החתימה החדש. לא נערכו רכיבי Settings, עורך השדות, dashboard או CSS כדי לשנות את תוצאות 12 הבדיקות.

עריכות אחרות נצפו בזמן העבודה בקובצי דשבורד, room-fields ו־NewInquiryPage. הן נשמרו ללא התערבות ואינן חלק מ־diff/ZIP הזהות. [UNRELATED-WORK.json](../artifacts/final-plaintext-identity/20261004T094858Z/UNRELATED-WORK.json) ו־[SOURCE-VERIFICATION.json](../artifacts/final-plaintext-identity/20261004T094858Z/SOURCE-VERIFICATION.json) מפרידים אותן מהשינוי שלנו. מספר קבצים לא קשורים השתנו אחרי צילום המועמד; לכן תוצאות הבדיקות מתייחסות בדיוק לצילום הקפוא, ולא מעידות על מצב העבודה המשתנה של משימות אחרות.

## 10. תוצאות הבדיקות והבנייה

כל התוצאות בטבלה הן מהמועמד הסופי revision 2, לאחר הקפאתו. הבדיקות הרציפות של השרת השתמשו במסד בדיקות מבודד ובוצעו בזו אחר זו כדי למנוע מחיקות הדדיות בין suites. אין skipped או cancelled.

| בדיקה | עברו | נכשלו | תוצאה |
|---|---:|---:|---|
| כל קובצי backend test, כולל מעבר לפקודת package | 595 | 0 | PASS |
| פקודת בדיקות backend המוגדרת בפרויקט | 469 | 0 | PASS |
| suite זהות ממוקד: auth, חיפוש, יצירה, בקשות, מחיקה, sessions, logging, migration וחזית | 178 | 0 | PASS |
| פקודת בדיקות frontend המוגדרת בפרויקט | 112 | 0 | PASS |
| כל קובצי frontend תחת src ו־tests | 412 | 12 | כישלונות בסיס לא קשורים בלבד |
| דפדפן אמיתי, שני מסלולים מורכבים | 2 | 0 | PASS |
| build ייצור | — | 0 | PASS; אזהרת bundle מעל 500 KB נשארה |
| בדיקת ארכיטקטורה | — | 0 | PASS |
| בדיקת הגדרת auth לבניית ייצור | — | 0 | PASS |
| fresh DB startup לפני seed; reset מבודד; DB assertions | — | 0 | PASS |
| no-legacy runtime וסריקת לוגים | — | 0 | PASS |

קובצי `results/*.json` שומרים command, זמני הרצה, exit code וספירות. `logs/final-*.log` שומרים את פלט הריצות; ב־ZIP יש עותקים מסוננים. הרצות פיתוח ו־revision 1 אינן בסיס הקבלה: ה־snapshot הראשון החסיר קובצי OpenAPI YAML ונמצאו בו fixtures ישנים של בדיקות socket. כל קובצי המקור הנדרשים נכללו ב־revision 2, ה־fixtures הותאמו להגנת המנהל האחרון, וכל בדיקות השרת הורצו מחדש בהצלחה.

### Known pre-existing unrelated failures

קובץ הבדיקות הוא `tamar-front/tests/settings-dashboard-ui.v1.test.cjs`. ה־SHA-256 שלו זהה בבסיס, במועמד ובעץ העבודה: `c393ba421d91a939d5fe4d30150113e55d0385dc0675f2ec25b4f5ed15e66f7d`.

| היקף | בסיס לפני שינויי הזהות | מועמד סופי |
|---|---|---|
| אותו קובץ בדיקות Settings/dashboard | 48 בדיקות: 36 עברו, 12 נכשלו | אותן 48 בדיקות: 36 עברו, אותן 12 נכשלו במסגרת הריצה המורחבת |
| כלל בדיקות frontend שנאספו | לא הורץ כבסיס מלא; אין טענה לתוצאה היסטורית כזו | 424 בדיקות: 412 עברו, 12 נכשלו |

עבור כל כישלון הושוו השם והודעת/פרטי הכישלון אחרי הסרת נתיב הצילום ו־stack frames. **כל 12 חתימות הכישלון זהות**, לרבות תוכן ה־assertion, ולא רק מספר הכישלונות. פרטים וחתימות: [PRE-EXISTING-FAILURES.json](../artifacts/final-plaintext-identity/20261004T094858Z/PRE-EXISTING-FAILURES.json).

קוד A: ה־harness הישן דוחה את תלות `CentralFieldEditor.jsx` כ־`Unreviewed test dependency`. קוד B: assertion ישן מצפה ל־`repeat(auto-fit` ב־CSS. קוד C: assertion מחפש את סימון footer הישן בתוך SettingsPage.

| שם הבדיקה המדויק | בסיס | סופי | סיבה זהה |
|---|---|---|---|
| first settings visit has no automatically selected field or save | FAIL | FAIL | A |
| empty editor contains the requested exact caption and dashed-state wrapper | FAIL | FAIL | A |
| selecting an existing field opens it without editing settings | FAIL | FAIL | A |
| creating a field through a template selects only the new field | FAIL | FAIL | A |
| switching rooms resets selection without changing fields | FAIL | FAIL | A |
| delete selected field returns to empty editor and preserves other fields | FAIL | FAIL | A |
| editor key is stable across saves but distinct across field selections | FAIL | FAIL | A |
| dependency add/remove events preserve the currently chosen parent and other rows | FAIL | FAIL | A |
| reselecting same parent does not erase the mapping | FAIL | FAIL | A |
| new toolbar stylesheet is scoped and controls share 40px geometry | FAIL | FAIL | B |
| empty editor is dashed without touching the current field footer | FAIL | FAIL | C |
| active compiler preserves default and exposes the actual private settings editors | FAIL | FAIL | A |

כל השורות מסווגות `PRE_EXISTING` ו־`OUT_OF_SCOPE_FOR_IDENTITY`. הבדיקות לא שונו ולא הושתקו. הן נשארות פתוחות למסלול המשך נפרד ומונעות הצהרה שכל המאגר ירוק; הן אינן כישלון של מימוש הזהות.

## 11. הקפאה, hashes וחבילת קבלה

המועמד הסופי הוקפא ב־`2026-10-04T10:11:11.705Z`. ‏`CANDIDATE.json` מכיל 1,016 קובצי מקור ותיעוד, גודל ו־SHA-256 לכל קובץ. hash המצטבר הוא SHA-256 של `JSON.stringify(files)` באותו סדר מפתחות:

```text
0e24971df17167fb1a7ee25fc565520a0edfc378536eb91be8e0f97196842b2a
```

המקור הקפוא נבדק שוב לאחר ההרצות: אפס שינויים בקובצי המועמד. כל קובצי יישום הזהות בעץ העבודה תואמים למועמד. הדוח וראיות האריזה נוצרו לאחר הקפאת המקור ומתועדים ב־manifest נפרד; הם אינם משנים בדיעבד את hash המועמד.

ה־ZIP המסונן, `tamar-final-plaintext-identity-20261004T094858Z.zip`, כולל דוח, שינויים ממוקדים, קובצי קבלה רלוונטיים, manifests, תוצאות, לוגים מסוננים ו־screenshots סינתטיים. אינו כולל `.env` אמיתי, credentials, טוקנים, sessions, מפתחות פרטיים, dependencies, DB גולמי, צילום מלא של המאגר או קוד לא קשור. ערכי fixture בקוד הבדיקה הם סינתטיים בלבד. SHA של הארכיון ואימות כל רשומותיו נמצאים ב־`ZIP-VERIFICATION.json`; רשימת הקבצים וה־hashes היא `ACCEPTANCE-MANIFEST.json`.

## 12. מצב קבלה וחסמים

**מסלול הזהות הושלם והוקפא.** מסד ריק מתחיל ללא סוד גיבוב אישי ישן; היצירה, החיפוש, האימות, הבקשות והמחיקה משתמשים בחוזה קנוני יחיד. בדיקות הזהות, backend, frontend הרלוונטי, build, הדפדפן, המסד וההסבה עברו. אין חסם זהות פתוח שנמצא בבדיקות אלה.

**המאגר כולו אינו ירוק:** 12 כישלונות הבסיס הלא קשורים נשארים פתוחים, ובנוסף קיימת עבודה מקבילה מחוץ לצילום הקבלה. אין כאן קבלת repository מלאה או אישור deployment. מעבר של מסד הפיתוח הרגיל דורש בחירה מפורשת של בעל הסביבה במסלול שימור או איפוס; הוא לא בוצע אוטומטית. התהליכים המבודדים של הקבלה נעצרו בסיום.

## נספח: רשימת קובצי הזהות המדויקת

| פעולה | קובץ |
|---|---|
| MODIFIED | `docs/local-development-auth.md` |
| MODIFIED | `docs/plaintext-personal-number-migration.md` |
| MODIFIED | `e2e/field-editor/live-runtime.cjs` |
| MODIFIED | `e2e/plaintext-personal-number/runtime.cjs` |
| MODIFIED | `e2e/room-creation-field-contract/runtime.cjs` |
| MODIFIED | `e2e/system-e2e-remediation/runtime.cjs` |
| MODIFIED | `e2e/system-e2e/runtime.cjs` |
| MODIFIED | `e2e/user-management-delete-create/runtime.cjs` |
| MODIFIED | `scripts/dev-tamar.cjs` |
| MODIFIED | `tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js` |
| MODIFIED | `tamar-front/src/features/users/api/userManagementErrors.js` |
| MODIFIED | `tamar-server/README.md` |
| MODIFIED | `tamar-server/docs/identity-data-protection.md` |
| MODIFIED | `tamar-server/scripts/local-auth/seed.js` |
| MODIFIED | `tamar-server/scripts/local-auth/server.js` |
| MODIFIED | `tamar-server/scripts/local-auth/sessionRevocation.js` |
| MODIFIED | `tamar-server/scripts/migrate-personal-numbers.js` |
| MODIFIED | `tamar-server/scripts/smoke-test.js` |
| MODIFIED | `tamar-server/src/auth/AuthenticatedIdentityService.js` |
| MODIFIED | `tamar-server/src/auth/DeletedIdentityRevocation.js` |
| MODIFIED | `tamar-server/src/auth/IdentityClaimsMapper.js` |
| DELETED | `tamar-server/src/auth/LegacyPersonalNumberCompatibility.js` |
| MODIFIED | `tamar-server/src/auth/PersonalNumberService.js` |
| MODIFIED | `tamar-server/src/config/database.js` |
| MODIFIED | `tamar-server/src/config/env.js` |
| DELETED | `tamar-server/src/migrations/personalNumberMigration.js` |
| MODIFIED | `tamar-server/src/models/AccessRequest.js` |
| MODIFIED | `tamar-server/src/models/DeletedUserIdentity.js` |
| MODIFIED | `tamar-server/src/models/User.js` |
| MODIFIED | `tamar-server/src/repositories/AccessRequestRepository.js` |
| MODIFIED | `tamar-server/src/repositories/UserRepository.js` |
| MODIFIED | `tamar-server/src/services/accessRequests/AccessRequestService.js` |
| MODIFIED | `tamar-server/src/services/createServiceContainer.js` |
| MODIFIED | `tamar-server/src/services/users/UserDeletionService.js` |
| MODIFIED | `tamar-server/src/services/users/UserManagementService.js` |
| MODIFIED | `tamar-server/tests/helpers/authFixture.js` |
| MODIFIED | `tamar-server/tests/local-auth.unit.test.js` |
| MODIFIED | `tamar-server/tests/p1-realtime-revocation.integration.test.js` |
| MODIFIED | `tamar-server/tests/phase2b-authentication.unit.test.js` |
| MODIFIED | `tamar-server/tests/phase2b-http-access.integration.test.js` |
| MODIFIED | `tamar-server/tests/plaintext-personal-number-migration.integration.test.js` |
| MODIFIED | `tamar-server/tests/plaintext-personal-number-qa.integration.test.js` |
| MODIFIED | `tamar-server/tests/user-management-plaintext.unit.test.cjs` |
| MODIFIED | `tamar-server/tests/user-search-regression.test.cjs` |
| MODIFIED | `tamar-server/.env.example` |
| ADDED | `e2e/final-plaintext-identity/acceptance.config.cjs` |
| ADDED | `e2e/final-plaintext-identity/acceptance.spec.cjs` |
| ADDED | `e2e/final-plaintext-identity/helpers.cjs` |
| ADDED | `e2e/final-plaintext-identity/runtime.cjs` |
| ADDED | `e2e/final-plaintext-identity/verify.cjs` |
| ADDED | `tamar-server/migrations/personalNumberMigration.js` |
| ADDED | `tamar-server/migrations/relatedIdentityCleanup.js` |
| ADDED | `docs/final-plaintext-identity-contract.md` — דוח לאחר הקפאת המקור |

