# קבלת השלמות Support / Operations — תמר

הקבלה המקומית ו־API עם לקוח סינתטי: **PASS**. המועמד החדש: **attempt-04**, חתימת מקור `81b72e6b703c27620ae036537bf2dc1983deb9e1db32dd7a45fd5ee1eafe189b`. אין כאן פריסה או הפעלה במופע הרגיל.

## בסיס קיים לעומת השלמות חדשות

מועמד08 הקודם נשמר ללא שינוי, עם מקור d057b44cb7eef73196e9bd3b7535adfb3cccc7baa0c8256ec8a17b14d86ede99. נשמרו OU כמחרוזת מדויקת, Intake ואישור, LOW ומספר רגיל, ארבעה fieldIds מוגנים, /me, נוכחות ושני דוחות אופציונליים הניתנים להחלפה. אין גוף HTML היסטורי נוסף; סיכום הסגירה נשאר חובה.

נוספו: ON_BEHALF עם submittedBy מאומת נפרד, provenance למחשבים, binding מורשה לפונה עם CAS וביטול/החלפה; UI שמפריד דיווח מאימות; API רשימה/פרטים/סגירה מקצועיים והרשאות ייעודיות; ייחוס מקצוען בתמר; הורדת מקור דוח מאומתת לגרסה. תוקנה גם ספירת Intake אישית מאושרת לאחר העברה לסביבה שאינה מורשית. תוקן חוזה rawPayload לקריאת מקור ישן ללא OU/priority, בלי להקל על יצירה חדשה.

לא נבנה מנגנון claim/assign/members/work-updates חדש, ולא נוספו aliases לשמות שדות ממסמך IT‑Zi. המיפוי הקיים נמצא נכון. קיצור description אינו משנה diagnostics[]; תקציר השדה שומר count/code/result, בעוד summaries המלאים נשארים במקור.

| תחום | מצב ב־08 | השלמה ותוצאת המועמד החדש |
|---|---|---|
| פתיחה עבור אחר | חסרו הפרדה מפורשת וקישור פונה נפרד | PASS — submittedBy, provenance ו־binding מאומת; OB01–OB11 |
| צפייה וסגירה מקצועיות | היו דוחות ונוכחות, ללא רשימה וסגירה עסקית | PASS — scopes ייעודיים, DTO ציבורי, תהליך Ticket ו־CAS |
| מיפוי ארבעת שדות IT‑Zi | קיים ומוגן | PASS — אותם sourceKeys ומזהים, ערכים נשמרים; מיפוי מדויק במסמך החיבור |
| OU | קיים: מחרוזת ייחודית 1–10 ספרות | PASS — נשמר ללא שינוי; ניתוב מדויק ואפסים מובילים בבדיקות השרת |
| דוחות, סיכום חובה ונוכחות | התקבלו ב־08 | PASS — נשמרו ונבדקו מחדש במסלולים שהושפעו |
| Operations וספק זהות אמיתיים | חיבור חיצוני לא סופק | BLOCKED — לקוח דוגמה ו־JWT סינתטי אינם חיבור ארגוני |

## תוצאות המועמד הקפוא

| שער | PASS | FAIL | SKIP | exit |
|---|---:|---:|---:|---:|
| server | 1250 | 0 | 0 | 0 |
| front | 812 | 0 | 0 | 0 |
| node20 | 662 | 0 | 0 | 0 |
| build | הצלחה | 0 | — | 0 |
| connectionbrowser בדפדפן | 7 | 0 | 0 | 0 |
| browser בדפדפן | 8 | 0 | 0 | 0 |
| keyboard בדפדפן | 4 | 0 | 0 | 0 |
| ticketkeyboard בדפדפן | 6 | 0 | 0 | 0 |

אין לחבר ספירות של סוויטות חופפות. סוויטת השרת המלאה כוללת את בדיקות ON_BEHALF, הפעולות המקצועיות, המיגרציות ורגרסיות הזהות/הדוחות/SLA/ההרשאות. Node20 הוא runtime אמיתי v20.11.1; סוויטות השרת והדפדפן ב־v24.21.0. גרסת npm המתועדת נקראה דרך Node המארח. אזהרת chunk-size בבנייה נשמרה; אין כשל בנייה.

הרצת השרת: 2026-10-28T09:50:11.704Z → 2026-10-28T10:27:34.340Z, 74 בדיקות חתימה תקופתיות. מקור ו־build לא השתנו. הפקודות, פלט מלא, exit, Git לפני/אחרי, מניפסט תלויות וחתימות נמצאים ב־[candidate.json](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/candidate.json) ובקובצי *-command/result/log באותה תיקייה. בקשת מניעת שינה זמנית שוחררה; לא שונו הגדרות חשמל קבועות.

## מה הוכח בפועל

בדפדפן מול שרת ו־Mongo מבודדים: A מדווח עבור B עם אותו שם תצוגה; פרטי מחשבים נפרדים; אסימון לא תקין נדחה; אימות B לפני אישור; אישור בלי קובץ; רק B רואה ב־/me; ביטול ושיוך ל־C משנים בעלות ללא שינוי מקור; מנהל חדר אינו מקבל סמכות קישור; 503 מוצג עם רענון; כפתורים/Escape מוגנים בזמן שמירה; הורדת מקור שומרת bytes ו־BOM, וגרסה מוחלפת מחזירה409; מקצוען ללא חשבון עובד סוגר והייחוס/הזמן/הסיכום נשמרים בתמר לאחר רענון. נבדקו RTL, בהיר וכהה וחלון צר.

HTTP/Mongo: SELF וגוף קפוא ישן; OU/סביבה/תחום סמכות; א׳ אינו בעלים אוטומטי; מספר אישי או שם אינם proof; binding/rebind/revoke עם גרסאות; close מול revoke; /me והספירות אחרי העברה; מקצוען מול פונה; הרשאות דוח/נוכחות אינן close; שתי סגירות במקביל; אובדן תשובה ולקוח דוגמה ששומר גוף; ניסיון ישן אחרי reopen; reports CAS וסגירה; היסטוריה/SLA/outbox; rawPayload וה־fieldIds נשמרו. המיגרציה נבדקה dry-run/apply/repeat, ללא הענקת scopes או קישור היסטוריה.

ראיות השרת החדשות: [on-behalf-evidence.json](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/server-evidence/on-behalf-evidence.json), [professional-inquiries-http.json](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/server-evidence/professional-inquiries-http.json), [connection-migration-evidence.json](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/server-evidence/connection-migration-evidence.json). אלה בקשות HTTP אמיתיות וזהויות חתומות סינתטיות; אין tokens בדוח. כתובות השרתים, רשומות הבדיקה ונתיבי המסדים הזמניים מופיעים במניפסטים ובראיות. תהליכי Mongo המבודדים אינם פעילים עוד, וקובצי האחסון נשמרו בנתיבי ownership; חלק מהתרחישים מנקים את הרשומות שלהם. אין טענה שהרשומות זמינות כעת בשרת חי.

בדיקת תהליכים עצמאית מאשרת שכל חמשת תהליכי Mongo המבודדים הסתיימו. shutdown של סוויטת השרת תיעד exitCode:null, ולכן אין טענה ליציאת Mongo נקייה עם0; ארבע הרצות הדפדפן תיעדו exit0 יחד עם ECONNRESET בעת הסגירה. רצי הבדיקות עצמם יצאו0. הפרטים נשמרו ב־owned-process-absence.json ובקובצי shutdown.json; אלו הערות תשתית סגירה ולא כשל assertion או דילוג.

## ראיות קודמות והכשלים האבחוניים

47 קבצי מקור נבדקו במיפוי השינויים הכולל (המלאי הסמכותי הוא המניפסט): [baseline-comparison.json](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/baseline-comparison.json). השוואת חתימות מראה שקובצי Dashboard/פאי/טוגל/Excel שנכללו בקבוצה שנבדקה לא השתנו; ראיות08 נשארות בסיס להם. הרשאות משותפות ותהליך Ticket השתנו ולכן נבדקו שוב, ולא הוצגו כאילו הוכחו רק ב־08.

הרצת attempt-01 חשפה רגרסיית תאימות אמיתית: הוספת שם מאומת למגיש הרחיבה גם את DTO הזהות העצמית הישן. התיקון מגביל את השם למסלולי הדיווח עבור אחר והקישור שזקוקים לו; ה־assertion המקורי נשמר. אימות HTTP/Mongo ממוקד עבר 21/21 ולאחריו בוצעה הרצת המועמד הסופי המדווחת כאן. גם דוגמת הלקוח תוקנה כדי לטעון רשימה לפני בחירת מזהה פנייה. פלט attempt-01 נשמר כראיית כשל ולא כקבלה.

בדפדפן של attempt-03 נמצא מרוץ רענון אמיתי אחרי ביטול שיוך: רענון גרסת הפנייה פירק את רכיב הזהות וסגר את אזור השיוך בזמן הזנת proof חדש. התיקון שומר את אותו אזור בעת רענון אותה פנייה, חוסם פעולות עד להשלמתו, וממשיך להסתיר מידע בעת שינוי זהות או הרשאה. נוספה רגרסיה מבוקרת. ריצת Node20 שהגיעה למגבלת180שניות נשמרה בנפרד; רק הריצה המלאה שהושלמה בטבלה נספרת כ־PASS.

בשלב הפיתוח נמצאו שגיאות בריתמות: ציפייה לקוד scope כללי במקום ITZI_ON_BEHALF_FORBIDDEN; בדיקת מיגרציה שירשה אינדקס פגום בכוונה מבדיקה קודמת; הנחת createdBy ב־DTO במקום בדיקתו במסד; הכנת SLA ושדה kind במבחן מקצועי. הן תוקנו תוך שמירת assertions מהותיים. כלי בדיקת OpenAPI הורחב ל־if/then/else עם בדיקות חיוביות ושליליות. הרצת HTTP ממוקדת14/14 בזמן שינוי OpenAPI מסומנת כראיה ממוקדת בלבד; הרצת המועמד הסופי לעיל היא הראיה היציבה. כל פלטי הכשל הקודמים נשמרו.

## המופע הרגיל וההפעלה

המופע הרגיל: http://127.0.0.1:5173, שרת http://127.0.0.1:4000, PID 13668; חתימת הקוד הטעון `42c0f40fa4e0754baf14a2864533d6d7914d8e23ec7e5b4124b7bf4d7d5e1f50`. הוא עדיין מריץ את הקוד הטעון הישן. לא בוצעו restart/bootstrap/migration/יצירת לקוח/הענקת הרשאה/בחירת יעד או פריסה. בדיקת קריאה אחרי החתימה מאשרת שנתוני המופע והלקוחות נשמרו והחיבור מחזיר503 ITZI_DISABLED.

ראשית עדיין ללא OU שמור, ללא לקוח אינטגרציה, ו־33 פניות ללא binding. זהו פער בהפעלה/חשיפת היסטוריה, ולא סיבה לשיוך לפי מספר אישי. יעד הקליטה השמור נשאר כללי → ססזבה, מזהה6ad7bdad57312c4ea6d5e655, עם אותם ארבעה fieldIds. ראיה: normal-field-mapping.json. לפני הפעלה נדרשים חלון מאושר, dry-run ומיגרציות מוסיפות לפי הצורך, טעינת הקוד החדש ובדיקות עשן; לפני חיבור חיצוני גם OU/יעד, לקוח/scopes מצומצמים, issuer/audience/JWKS/provider אמיתיים ואישור מפורש להפעלת הקליטה.

## גבולות הקבלה

לאחר ההקפאה נוסף ב־checkout ארכיון לא מנוהל: tamar-server/src/modules.7z. חתימתו וסיווגו מתועדים ב־checkout-non-runtime-additions.json; לא נמצאה אליו הפניה בקוד/נקודות הכניסה/סקריפטי ההרצה. הוא נשמר ללא שינוי, אינו חלק מהמועמד שנבדק, ותוכנו לא נפרס ולא נבדק. יתר קובצי המקור ב־checkout תואמים למועמד. הקבלה מתייחסת לחתימת המועמד המפורשת, ולא לארכיון.
| תחום | מצב |
|---|---|
| תמר מקומית על המועמד החדש | PASS |
| HTTP/API עם לקוח בדיקה וזהויות סינתטיות | PASS |
| Operations / Support האמיתיים | BLOCKED — קוד וחיבור אמיתי אינם זמינים |
| ספק זהות ארגוני ושרשרת Windows/Kerberos → JWT | BLOCKED — נדרשת תצורה ובדיקה בארגון |
| פריסה/מיגרציה/הפעלה במופע הרגיל או בייצור | NOT RUN — לא בוצעו במשימה |
| שיוך היסטוריה ללא proof | NOT RUN — לא הומצאה בעלות |

כוונת הודעה שנשמרה ב־outbox ובדיקות SMTP סינתטיות אינן ראיה למסירת הודעות ארגונית בפועל. אין טענה שכל צירוף אפשרי של הרשאה, מסך וגודל נבדק; המטריצות והתרחישים המפורטים הם היקף הקבלה.

## מסירה וקבצים

[itzi-support-operations-connection-handoff-20261028.md](C:/Users/nehor/Desktop/tamar/docs/itzi-support-operations-connection-handoff-20261028.md) · [itzi-openapi.json](C:/Users/nehor/Desktop/tamar/docs/itzi-openapi.json) · [final-http-examples.md](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/final-http-examples.md)

קבצים ששונו לעומת08:
- added: docs/itzi-on-behalf-example-request.json
- modified: docs/itzi-openapi.json
- added: docs/itzi-support-operations-connection-handoff-20261028.md
- modified: e2e/itzi/http-audit-contract.cjs
- modified: e2e/itzi/operations-professional-client.cjs
- added: e2e/itzi/run-on-behalf-browser.cjs
- modified: tamar-front/src/features/inquiries/__tests__/inquiryNavigation.test.js
- added: tamar-front/src/features/itzi/__tests__/requestContext.test.js
- modified: tamar-front/src/features/itzi/api/itziApi.js
- modified: tamar-front/src/features/itzi/components/IntakeReviewDialog.jsx
- added: tamar-front/src/features/itzi/components/ItziRequestContext.jsx
- added: tamar-front/src/features/itzi/domain/requestContextPresentation.js
- modified: tamar-front/src/features/itzi/itzi.css
- modified: tamar-front/src/features/itzi/operations/OperationsReports.jsx
- modified: tamar-front/src/features/itzi/operations/operations.css
- modified: tamar-front/src/features/itzi/operations/operationsApi.js
- modified: tamar-front/src/features/tickets/__tests__/externalClosurePresentation.test.js
- modified: tamar-front/src/features/tickets/boards/api/authenticatedHttpClient.js
- modified: tamar-front/src/features/tickets/components/TicketClosureSummary.jsx
- modified: tamar-front/src/pages/TicketListPage/TicketModal.jsx
- modified: tamar-server/scripts/itzi-client-admin.js
- added: tamar-server/scripts/itzi-on-behalf-openapi.js
- modified: tamar-server/scripts/itzi-operations-openapi.js
- modified: tamar-server/scripts/write-itzi-openapi.js
- modified: tamar-server/src/api/controllers/ItziOperationsController.js
- modified: tamar-server/src/api/routes/itzi.routes.js
- modified: tamar-server/src/api/routes/itziOperations.routes.js
- modified: tamar-server/src/infrastructure/bootstrap/createServiceContainer.js
- modified: tamar-server/src/modules/analytics/AnalyticsService.js
- modified: tamar-server/src/modules/itzi/ExternalUserIdentityVerifier.js
- modified: tamar-server/src/modules/itzi/ItziService.js
- modified: tamar-server/src/modules/itzi/OperationsAccessService.js
- added: tamar-server/src/modules/itzi/OperationsInquiryService.js
- modified: tamar-server/src/modules/itzi/models.js
- modified: tamar-server/src/modules/itzi/scopes.js
- modified: tamar-server/src/modules/itzi/storageContract.js
- modified: tamar-server/src/modules/itzi/validation.js
- modified: tamar-server/src/modules/tickets/domain/ticketClosureActor.js
- modified: tamar-server/src/modules/tickets/models/TicketHistory.js
- modified: tamar-server/src/modules/tickets/services/TicketService.js
- modified: tamar-server/src/modules/tickets/services/ticketDto.js
- modified: tamar-server/tests/itzi-migration.integration.test.cjs
- added: tamar-server/tests/itzi-on-behalf-contract.unit.test.cjs
- added: tamar-server/tests/itzi-on-behalf-response-contract.unit.test.cjs
- added: tamar-server/tests/itzi-on-behalf.integration.test.cjs
- added: tamar-server/tests/operations-inquiries.integration.test.cjs
- modified: tamar-server/tests/operations-professional-client.unit.test.cjs

תצלום סגירה מקצועית בפועל:
![סגירה מקצועית בתמר](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/connectionbrowser-evidence/professional-closed-ticket.png)

תצלום זהויות בדיווח עבור אחר:
![הפרדת מגיש ופונה](C:/Users/nehor/Desktop/tamar/artifacts/itzi-connection-completion-20261028/attempt-04/connectionbrowser-evidence/on-behalf-unverified-light.png)
