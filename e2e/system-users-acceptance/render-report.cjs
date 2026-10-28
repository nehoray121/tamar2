'use strict';
// Reporting only: reads saved results and emits the requested Hebrew artifact.
const fs=require('fs'),path=require('path');
const run=JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER||path.join(__dirname,'active-run.json'))),out=run.output;
const r=JSON.parse(fs.readFileSync(path.join(out,'RESULTS.json')));
const link=(label,file)=>{const check=file.replace(/:\d+$/,'');return fs.existsSync(path.isAbsolute(check)?check:path.join(out,check))?`[${label}](${file.replaceAll('\\','/')})`:`${label} (טרם נוצר)`;};
const source=file=>link(file,path.join(run.root,file));
const find=(id)=>r.findings.find(f=>f.id===id);
const titles={
 'AUTH-F01':'יצירת SUPER_ADMIN עם scope מסוג ROOM מתקבלת ומומרת להרשאת SYSTEM',
 'UL-F01':'מחיקת כתובת הדוא״ל בפרופיל מחזירה הצלחה אך משאירה את הכתובת',
 'UL-F02':'חיפוש שם במרכז השליטה אינו מוצא משתמש מעבר ל־100 הראשונים',
 'UL-F03':'עדכון רקע מוחק טיוטת שם שטרם נשמרה',
 'UL-F04':'טופס יצירת משתמש חורג מהמסך ברוחב420 ובזום טבעי150%',
 'UL-F05':'כרטיס המשתמש החדש נעלם לאחר רענון העמוד הראשון',
 'ACCESS-F01':'בקשת גישה כפולה מציגה הודעת שגיאה לא קשורה ללוח',
 'CONSOLE-DUPLICATE-TICKET-KEY':'מפתח React זהה לשני רכיבים במסך פרטי פנייה'
};
const firstEvidence=f=>{const e=f?.evidence?.[0];return typeof e==='string'?e:e?.file||'agents/authorization-final-review.json';};
const latest=r.counts.latestRunner,notRun=r.browserCases.filter(c=>!c.attempts.length);
const groups=r.systemCoverage.flatMap(a=>a.groups||[]);
const count=rows=>rows.reduce((a,x)=>(a[x.status]=(a[x.status]||0)+1,a),{});
const stageRows=r.stages.map(s=>`| ${s.label} | ${s.status} | ${s.counts?.tests?s.counts.pass+'/'+s.counts.tests:'פקודה/אבחון'} | ${link('תוצאה',s.evidence)} |`).join('\n');
const findingRows=r.findings.map(f=>`| ${f.severity||'P2'} / ${f.id} | ${titles[f.id]||f.title||f.summary||'ראו ראיות'} | ${link('ראיה',firstEvidence(f))} |`).join('\n');
const coverageRows=r.systemCoverage.filter(a=>a.groups).map(a=>`| ${a.area} | ${a.groups.length} | ${JSON.stringify(count(a.groups))} | ${a.untestedVariants.join('; ')} |`).join('\n');
const actionRows=r.userActions.map(a=>`| ${a.id} | ${a.productOutcome} | ${a.coverageOutcome} | ${a.untestedVariants.length?a.untestedVariants.join('; '):a.justification||'ראו הראיות והיקף השחקנים במטריצה'} |`).join('\n');
const content=`# דוח קבלה — Tamar

**אין אישור קבלה כולל.** נמצאו ${r.findings.filter(f=>f.severity==='P2').length} תקלות מוצר בדרגת P2 ו־${r.findings.filter(f=>f.severity==='P3').length} ממצאי P3, ונשארו פערי כיסוי מהותיים. קוד המוצר נשאר ללא שינוי. ${r.reportPhase==='FINAL'?'הבדיקה והסקירה הושלמו בגבולות המפורטים להלן.':'זהו דוח ביניים; הריצה/הסקירה/סגירת התהליכים עדיין אינן כולן סופיות.'}

ריצה: \`${r.runId}\` · נוצר: \`${r.at}\`. מקור האמת המפורט: ${link('RESULTS.json','RESULTS.json')} — פעולות, תפקידים, ניסיונות, ראיות, פערים ותוצאות ביצוע נפרדות מתוצאות מוצר.

## ממצאים בעדיפות לטיפול

| דרגה / מזהה | התנהגות שנצפתה | ראיה |
|---|---|---|
${findingRows}

1. **AUTH-F01:** מנהל SUPER_ADMIN שכבר מורשה באותה מערכת שלח יצירת SUPER_ADMIN עם ROOM תקין. במקום400 ללא כתיבה התקבל201 ונשמרה חברות SYSTEM. הכשל שוחזר פעמיים. זהו כשל אימות role/scope; לא הוכחה הסלמת הרשאות של משתמש מוגבל או חדירה למערכת אחרת. מקור: ${source('tamar-server/src/services/users/UserManagementService.js:404')} ו־${source('tamar-server/src/services/memberships/ProtectedRoleAssignmentService.js:18')}.
2. **UL-F01:** SUPER_ADMIN רוקן דוא״ל אופציונלי ולחץ שמירה. PATCH עם מחרוזת ריקה החזיר200 וגרסה חדשה, אך API טרי, Mongo וטעינה מחדש שמרו את הכתובת הישנה. מקור: ${source('tamar-server/src/routes/users.routes.js:104')} ו־${source('tamar-server/src/services/users/UserManagementService.js:468')}.
3. **UL-F02:** אותו מנהל מצא משתמש מורשה מעבר לעמוד הראשון בניהול משתמשים, אך חיפוש שמו במרכז השליטה הציג רשימה ריקה. בשחזור האחרון היו376 משתמשים; המסנן המקומי פועל רק על100 שנמשכו. חיפוש מזהה הוא מסלול נפרד. מקור: ${source('tamar-front/src/features/users/hooks/useUserManagement.js:81')} ו־${source('tamar-front/src/features/superAdmin/components/UsersPermissionsTab.jsx:34')}.
4. **UL-F03:** מנהל אחד השאיר טיוטת שם פתוחה; מנהל אחר, בזהות מקומית נפרדת, שמר שם דרך API מורשה. רענון רקע200 החליף את הטיוטה בלי הודעת התנגשות. ה־DB תקין ומכיל את השמירה השנייה; התקלה היא אובדן הקלט המקומי. מקור: ${source('tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx:600')}. ניסיון ראשון עם אותה זהות בשני סשנים נפסל כתשתית ונשמר; שני השחזורים התקפים השתמשו בזהויות נפרדות.
5. **UL-F04:** ב־420×740, בהיר וכהה, גובה הכרטיס857.5 ומרכז כפתורי יצירה/ביטול מחוץ למסך. בזום Chrome טבעי150% נמדד גובה viewport510 ומרכזי הכפתורים שוב בלתי נגישים גם אחרי scrollIntoView רגיל. ב־125% יש חיתוך קל של כ־2px אך הכפתורים נגישים — לא נטען ש־125% מונע יצירה. נבדקו DPR ומידות חלון; לא נעשה CSS zoom. מקור: ${source('tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx:1104')}. ${link('צילום צר כהה','screenshots/ULC-13-420x740-dark-create-1791708012417-4960be.png')} · ${link('צילום150%','screenshots/ULC-14-native-1.5-create-1791708020591-dbac2b.png')}.
${find('UL-F05')?`6. **UL-F05:** לאחר יצירת משתמש בעל שם עברי ברשימה של יותר מ־100 משתמשים, כרטיס הפרטים נפתח ואז נעלם ברענון העמוד הראשון. החשבון נשמר, אך רשימת העמוד אינה מכילה אותו והמסך מבטל את בחירתו. בשלוש בדיקות נפסקו פעולות עריכה/שיוך/סטטוס בגלל ההיעלמות; אין לייחס הצלחה לשלבים שלא הגיעו אליהם. מקור: ${source('tamar-front/src/pages/UserManagementPage/UserManagementPage.jsx:1044')} ו־${source('tamar-front/src/features/users/hooks/useUserManagement.js:90')}. ${link('ממצא ושחזור ממוקד','agents/UL-F05-final-finding.json')}.\n`:''}${find('UL-F05')?'7':'6'}. **P3:** רכיבי SLA והודעות לקוח הם אחים בעלי אותו key ב־TicketModal. האזהרה נלכדה במספר תרחישים. לא הודגם שיבוש של פנייה, מצב UI או הודעת SMTP כתוצאה ממנה. מקור: ${source('src/pages/TicketListPage/TicketModal.jsx:495')} ו־${source('src/pages/TicketListPage/TicketModal.jsx:521')}.

צעדים מדויקים, השחקנים, התחום, הציפייה מול התוצאה והסתייגויות נמצאים ב־${link('ממצאי מחזור חיי משתמש','agents/user-lifecycle-final-findings.json')}, ${link('סקירת הרשאות','agents/authorization-final-review.json')} ו־${link('אבחון האזהרה','agents/console-duplicate-key-diagnosis.json')}.
${find('ACCESS-F01')?`\n**ACCESS-F01 / P3:** זהות מקומית ללא חברות הגישה בקשת גישה אמיתית ואז ניסתה להגיש בקשה נוספת לאותו יעד. השרת דחה את הכפילות והמסד נשאר תקין, אך ה־UI הציג הודעת תקלה בלוח במקום להסביר שכבר קיימת בקשה ממתינה. הטיוטה נשמרה. ${link('צעדים, בקשות, צילום ומסד','agents/ACCESS-F01-final-finding.json')}.\n`:''}

## מה הורץ וכיצד נספר

- ${r.counts.selectedRunnerEntries} רשומות דפדפן לפי file::title (${r.counts.distinctTitles} כותרות שונות); ${r.counts.executedRunnerEntries} קיבלו תוצאה סופית, ${notRun.length} טרם קיבלו תוצאה. התוצאה האחרונה: ${JSON.stringify(latest)}. נשמרו ${r.counts.attempts} ניסיונות כולל ריצות אבחון. בדיקת observer מסווגת כתשתית, ובדיקת חיפוש מאוחר מוכיחה ביטול בקשה בלבד.
- שרת:752 בדיקות ייחודיות. בריצה הראשונה734 עברו ו־18 נכשלו:17 בגלל מסמכי מקור שלא הועתקו לתמונת הבדיקה ואחת בגלל ציפייה ישנה לרשימת נתיבים. אחרי תיקון בדיקות בלבד עברו45 בדיקות בשמונת הקבצים המושפעים. אין לספור752+45 כ־797 בדיקות ייחודיות.
- לקוח:431/431; בדיקות תשתית:27/27; controlled:4/4; migration:9/9. שבע קבוצות API עם התחברות מקומית רגילה נספרות בנפרד מבדיקות דפדפן. build ובדיקות מבנה/אימות מפורטים בטבלה.
- ${r.counts.userActionGroups} קבוצות פעולות משתמש, כולל3 פעולות שאינן מוצגות במוצר; ${r.counts.roleEvidenceRows} שורות ראיות הרשאה אינן מספר פעולות או בדיקות ייחודיות.107 קבוצות היסטוריות משמשות מפת כיסוי בלבד. לא הועתק שום PASS היסטורי.

| שלב | מצב ביצוע | עברו/בדיקות כשקיים | פירוט |
|---|---|---|---|
${stageRows}

הריצה המלאה הראשונה נעצרה ב־09:20:37UTC בעקבות פער טיימר1371017ms והפעלת מגבלת חוסר ההתקדמות. נשמרו51 תוצאות (27עברו,24 כשלי ניווט).171 התרחישים שלא הסתיימו נבחרו להמשך מפורש; המערכת לא הורצה מחדש מתחילתה. רשימות הבחירה ותוצאות העצירה נמצאות ב־${link('תוצאת הריצה שנקטעה','results/browser-full.json')} וב־${link('בחירת המשך','manifests/browser-continuation-cases.json')}. הכשל לפני ההגעה למסך אינו מוכיח תקלה במוצר. ${link('אבחון כל24 הכשלים','agents/workflows-full-first-diagnosis.json')}.

## פעולות המשתמשים וגבולות הכיסוי

PASS בעמודת המוצר מתייחס לתצפיות שנבדקו. שלמות הפעולה והווריאציות החסרות מדווחות בנפרד; כישלון בחלק אחד של תרחיש אינו נכשל אוטומטית בכל הפעולות שבתוכו.

| פעולה | תצפית מוצר | כיסוי | פערים/הסבר |
|---|---|---|---|
${actionRows}

המטריצה המלאה כוללת surface→action→actor role/scope→target state/scope→success/denial→evidence. רשומות fixture מובחנות מראיות פעולה. מקור סמכות הוא role והתחום האפקטיבי, ולא שם תפקיד בתצוגה; מנהל גבוה אינו תחליף אוטומטי למנהל האחרון בתפקיד ובתחום המדויקים.

מסע חדש עבר דרך UI: יצירת משתמש וחברות → כניסה רגילה של המשתמש → מפעיל אחר מפרסם ומשייך פנייה → My Tasks וצ׳אט → מנהל מסיר חברות → הסשן הפתוח מאבד גישה. זהו מסע בסביבה אחת. מחיקה פיזית, היסטוריה, מזהה חלופי, JWT/refresh ישנים והעברות בין סביבות נבדקו גם בנפרד; הם אינם מוצגים כמסע UI רציף אחד.

## יתר המערכת ודוא״ל לקוחות

| תחום | קבוצות ייחוס | מצב תרחישים מקושרים | מגבלה |
|---|---|---|---|
${coverageRows}

מצב קבוצת ייחוס אינו אישור ממצה של כל הווריאציות. שדה requirementCompletion ב־RESULTS מונע קבלת דרישה רחבה על בסיס כותרת או תרחיש מוצלח יחיד.

שלושה תרחישי דוא״ל בדפדפן השתמשו בהתחברות המקומית הרגילה וב־SMTP לולאה אמיתי. בנוסף, רגרסיות השרת בדקו15 תרחישי lifecycle,5 אחסון ו־7 UNKNOWN; אלה בדיקות אינטגרציה עם אסימוני fixture ומסומנות בהתאם. נבדקו Publish, Publish and Close עם ולידציית טיפול וסגירה, rollback, אירוע סגירה חדש, snapshots, skip ללא משלוח רטרואקטיבי, תחרות עובדים, restart, הרשאות וקנוניזציה בין סביבות. הודעות MIME סינתטיות נבדקו לתוכן ולמניעת דליפת נתונים פנימיים. ${link('סקירת דוא״ל','agents/workflows-regression-review.json')} · ${link('בדיקת MIME עצמאית','agents/independent-qa-email-review.json')}.

UNKNOWN שוחזר: הוא חוסם הודעות מאוחרות יותר לאותה פנייה, בעוד פניות אחרות ממשיכות. אין פעולת פתרון תפעולית והודעת QUEUED עוקבת אינה מסבירה את החסימה. אלו מגבלות מתועדות; סדר המשלוח ומדיניות retry לא שונו. גם DDL לאחסון outbox בעת startup במצב disabled שוחזר. קבלת SMTP אינה הוכחת מסירה לתיבת דואר; SMTP ארגוני/TLS ו־SSO חיצוני מחוץ לתחום המאומת.

SLA שומר08:00 Asia/Jerusalem וקצב worker של300000ms. בדיקות גבול דטרמיניסטיות נפרדות מתצפיות מחזורי worker ומ־restart. הפסקת המארח גרמה לניתוק/חיבור Mongo ולשגיאות מחזור דוא״ל זמניות; אין להסיק מהן כשל משלוח ללקוח.

בבדיקות יצירת חדר נמדדה טעינת מקורות העתקת שדות של15.806 שניות עם יותר מ־150 חדרים סינתטיים. הבדיקה הישנה ניסתה לסמן שדה לפני שהטעינה הסתיימה. ההרצה המתקנת ממתינה לתגובה האמיתית בגבול60 שניות ומאמתת מזהי מקור, גרסה ושדות; זמן הטעינה נשמר כתצפית ביצועים. לא נקבעה דרישת latency ולא בוצע profiling. ציפיות הדוא״ל הישנות תוקנו תוך שמירת השוואות מדויקות. ${link('אבחון העתקת שדות','agents/workflows-room-copy-replay-diagnosis.json')}.
${r.finalEventClassification?.roomSourcePerformanceSummary?`\nגם בעשר טעינות המקורות בהרצות הסופיות נמדדו14.698–15.776 שניות (חציון15.258); כולן החזירו200. המתנת הבדיקה המתוקנת אפשרה לאמת את ההעתקה, אך אינה מבטלת את תצפית האיטיות. הנתונים המדויקים נמצאים בסיווג האירועים הסופי.\n`:''}

## מועמד, סביבה ושמירת העבודה

HEAD: \`${r.candidate.git.head}\`, ענף \`${r.candidate.git.branch}\`. נכללו שינויים קיימים שלא נרשמו ב־Git וקבצי מוצר חדשים, לרבות הדוא״ל ו־Publish and Close. ${link('מצב Git המקורי','manifests/git-before.json')}.

גרסה נוכחית של תמונת הבדיקה: **${run.revision}**, SHA-256 \`${run.aggregate}\`. ${link('יומן הגרסאות','manifests/revisions.jsonl')} כולל זהות קודמת/חדשה ובדיקות שהוצאו מתוקף.447 קובצי ייצור נבדקים מול ההתחלה; אף תיקון מוצר לא בוצע. שינויי הבדיקה כוללים המתנות למצב ממשי, תיקון זהויות מקומיות נפרדות, locator מדויק, מסמכי בדיקה חסרים, שני נתיבי דוא״ל בציפיית חוזה, תרחישים חדשים ובחירת המשך. תוצאות ישנות שומרות את hash הגרסה שבה בוצעו. build/font cache נשארים תקפים כי קובצי המוצר לא השתנו.

Node24.21.0, Mongo8.3.11, Playwright1.55.0, Windows11. רפליקות חדשות בבעלות הריצה:38323 ליישום,38523 לרגרסיות,38524 למיגרציה. שרת38325, אימות38324, frontend38326, production preview38327. אבחון אימות נפרד38528 נסגר. SMTP קולט ב־127.0.0.1 בלבד ללא relay. מקורות: ${link('סביבה','ENVIRONMENT.json')} · ${link('גרסאות ונעילות','manifests/versions.json')} · ${link('טופולוגיה סופית','database/final-topology.json')}.

${r.originalInputVerification?`השוואה נוספת בדקה ${r.originalInputVerification.nonTestFrozenInputsChecked} קובצי מקור/תצורה מחוץ לבדיקות מול התמונה המוקפאת, לרבות package וקובצי root. ההשוואה חזרה לאחר סגירת התהליכים; סריקת תוספות בתיקיות המוצר תועדה בנפרד לפני כן. תוצאה: ${r.originalInputVerification.status}. ${link('השוואה סופית','manifests/original-inputs-final-comparison-revision9.json')} · ${link('סריקת תוספות קודמת','manifests/original-inputs-final-comparison.json')}.`:''}

הסביבה הסינתטית מתחילה עם2Systems,3Environments ומספר Rooms; tamar_users מכיל4collections, tamar_management4 וכל Environment9 לפי registry ושמות עבריים. Mongo הרגיל בפורט27017/תהליך8676 לא שימש את הבדיקה. לא בוצע reset, שינוי חשבון1234567 רגיל, commit, push או deploy.
${r.physicalTopology?`\nבסוף הבדיקה נמצאו ${r.physicalTopology.systems} Systems ו־${r.physicalTopology.environments.length} Environments בעקבות תרחישי היצירה; ${r.physicalTopology.hebrewNamedEnvironments} שמות מסד כללו עברית. בדיקת התאמת כל המסדים ל־registry ולרשימות האוספים המדויקות: ${r.physicalTopology.status}.\n`:''}

מגבלת30 כניסות לדקה לא שונתה; המתנות quota נרשמו. ספק האימות המבודד בדק בפועל דחיית הכניסה31, התאוששות אחרי60 שניות, JWT שפג תוקפו, refresh ו־logout. TTL60 נתמך הוגדר רק בו; היישום הראשי נשאר1800 שניות ולא נצפתה בו תפוגת30 דקות מלאה דרך דפדפן. ${link('ראיית האבחון','assertions/isolated-local-auth-diagnostic.json')}.

## פקודות, שחזור, סקירה וסגירה

כל פקודה, cwd, זמני התחלה/סיום, hash ומגבלה נמצאים ב־stages של RESULTS ובקובצי results. שלבי הבסיס שהורצו דרך \`node e2e/system-users-acceptance/stage.cjs\`: build, frontend-all, backend-all, backend-focused, users-controlled, users-api, migration, harness-units, architecture, production-auth, real-data, local-auth-matrix, auth-diagnostic, browser.

דוגמת הפעלת שלב כפי שהורץ (ב־PowerShell מתוך תיקיית המאגר):

\`\`\`powershell
$env:TAMAR_E2E_RUN_POINTER = (Resolve-Path e2e/system-users-acceptance/active-run.json).Path
$env:TAMAR_STAGE_LABEL = 'browser-continuation'
$env:TAMAR_BROWSER_SELECTION = (Resolve-Path artifacts/system-users-acceptance/${run.runId}/manifests/browser-continuation-cases.json).Path
node e2e/system-users-acceptance/stage.cjs browser
\`\`\`

יש להשתמש בריצה חדשה לשחזור, עם pointer/output חדשים ופורט פנוי; המעטפות מסרבות לדרוס ראיות קיימות. ${source('e2e/system-users-acceptance/prepare.cjs')} מכין ומקפיא את העץ, ${source('e2e/system-users-acceptance/mongo-runtime.cjs')} יוצר רפליקות ריקות בבעלות הריצה, ו־${source('e2e/system-users-acceptance/runtime.cjs')} מפעיל seed סינתטי, שרת, אימות, worker, preview ו־SMTP. אין לכוון אותם למסד רגיל. הקבצים והמועמד שנבדקו נשמרו; לא נוצר ZIP.

${link('שינויי בדיקות בקבצים מנוהלים עד גרסה8','diffs/final-tracked-test-only.patch')} · ${link('תיקון טיוטה נקודתי בגרסה9','diffs/revision9-draft-contract.patch')} · ${link('מפתח סופי של קובצי הבדיקה וה־hash','diffs/final-test-changes-index.json')} · ${link('מצב Git לאחר הבדיקה','manifests/git-after.json')}. קובצי הבדיקות החדשים נשמרו גם בתיקיית העבודה וגם במועמד; patch מול HEAD לבדו אינו כולל קבצים שלא מנוהלים ב־Git. גיבויים ויומן הגרסאות מגדירים את גבולות התיקון ביחס למועמד המקורי.

הסוכנים הפעילים בפועל: user_lifecycle — בדיקות חיים וממשקים; authorization — סמכות ומטריצת תפקידים; workflows — דוא״ל וכיסוי מערכת; independent_qa — בדיקת ראיות, תמונות, מקור וספירה. המוביל ניהל הקפאה, תשתית ושלבים כבדים בטור. ${link('סקירה עצמאית סופית','agents/independent-final-review.json')} · ${link('סקירת פערים עצמאית באמצע הריצה','agents/independent-qa-current-gaps.json')} · ${link('סקירת אירועים','network/event-review.json')}. רשימת הפערים הסופית, כולל סגירת חלק מפערי האימות ואובדן תגובת המחיקה, נמצאת בשדה remainingGaps של ${link('RESULTS.json','RESULTS.json')}; מסמך הביניים המקורי נשמר ללא דריסה.

${r.finalEventClassification?`הסיווג הסמנטי הסופי נמצא ב־${link('סיווג אירועי דפדפן','network/final-event-classification.json')}. כשלי בדיקה, דחיות צפויות, תקלות מוזרקות, ביטולי בקשות ואזהרת המוצר נשמרים בנפרד. בודק האירועים הכללי מסרב לקבל הסבר לאירוע כשהתרחיש נכשל; מצב REVIEW_REQUIRED שלו אינו הופך את כשל המוצר ל־PASS, והסקירה הסמנטית מתעדת במפורש את המגבלה ואת האירועים שנותרו חלקיים.`:'סיווג האירועים הסופי טרם הושלם.'}

${r.processStop?`סיכום סגירת התהליכים: ${link('PROCESS-STOP.json','PROCESS-STOP.json')}. נעצרו רק תהליכים שנבדקה בעלותם; קובצי הנתונים והראיות נשמרו.`:'סגירת התהליכים עדיין לא אושרה בדוח ביניים זה.'}
`;
fs.writeFileSync(path.join(out,'REPORT.md'),content);
console.log(JSON.stringify({file:path.join(out,'REPORT.md'),phase:r.reportPhase||'INTERIM',bytes:Buffer.byteLength(content),groups:groups.length,notRun:notRun.length}));
