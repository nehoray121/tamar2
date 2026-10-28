# חוזה שדות ביצירת חדר — תיקון ואימות

תאריך: 4 באוקטובר 2026. התיקון בוצע על עץ העבודה הקיים, כולל השינויים הלא־שמורים ב־Git. חדר חדש מתחיל עם אפס הגדרות שדה מותאמות; אם נבחרו שדות להעתקה, נשמרת בדיוק הקבוצה שנבחרה, במזהי יעד חדשים. שני שדות הדמה הוסרו מטופס פנייה חדשה ומאתחול הטיוטה. השדות הקבועים ממשיכים לפעול בנפרד.

## 1. השחזור לפני התיקון

השחזור בוצע בדפדפן Chrome מול שרת אמיתי ו־MongoDB חדש ומבודד, לפני שינוי קוד הייצור. הבקשה כללה `fieldCopies: []` ונוצר חדר `6ac2155ece2771601ee0ed48`. למרות הבחירה הריקה, גם GET ההגדרות וגם קריאה ישירה מ־`organizationSettings.value.fields` החזירו **13 הגדרות**; עורך ההגדרות הציג אותן.

| מזהה | שם שנשמר | סיווג |
|---|---|---|
| `priority` | דחיפות | פקד מערכת קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `customerId` | מ.א של הלקוח | פקד מערכת קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `treatment` | אופן טיפול בפנייה | פקד קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `description` | תיאור תקלה | פקד מערכת קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `location` | מיקום | פקד קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `phone` | טלפון | פקד מערכת קבוע קיים; יצירת הגדרת חדר נוספת אינה רצויה |
| `city` | עיר | הגדרה היסטורית שלא נבחרה |
| `neighborhood` | שכונה | הגדרה היסטורית שלא נבחרה |
| `network` | סוג רשת | הגדרה היסטורית שלא נבחרה |
| `extraNotes` | שדות נוספים | הגדרה היסטורית שלא נבחרה |
| `status` | סטטוס | הגדרה היסטורית שלא אמורה להיווצר בחדר חדש |
| `openDate` | תאריך פתיחה | הגדרה היסטורית שלא אמורה להיווצר בחדר חדש |
| `closingDate` | תאריך סגירה | הגדרה היסטורית שלא אמורה להיווצר בחדר חדש |

לא נבחר אף שדה מותאם. הערך ההיסטורי `scope: system` ברשומות אינו הוכחה שהן חלק מחוזה הפקדים הקבועים. כל 13 הרשומות נוצרו ללא בחירה מפורשת. בטופס פנייה חדשה הופיעו גם שני פקדי דמה שלא היו רשומות במסד: `extraRequired` — „שדה חדר נוסף (אופציונלי)”, ו־`extraOptional` — „שדה חדר נוסף 2 (אופציונלי)”.

ראיות: [בקשה, תגובה, API, מסד ושמות הפקדים לפני התיקון](../artifacts/room-creation-field-contract/20261004T085643725Z/assertions/before-zero.json), [צילום ההגדרות](../artifacts/room-creation-field-contract/20261004T085643725Z/screenshots/before-zero-settings.png), [צילום פנייה חדשה](../artifacts/room-creation-field-contract/20261004T085643725Z/screenshots/before-zero-inquiry.png), [ריצת השחזור](../artifacts/room-creation-field-contract/20261004T085643725Z/baseline/browser-retry.log).

הערת דיוק: `sourceRoomId` בקובץ השחזור הישן מציין את Room A הסינתטי שהוכן בסביבה, `6ac214ceff2497a04fe9c702`. לא נבחר מקור להעתקה בפועל; `selectedIds` ו־`fieldCopies` ריקים. בראיות הסופיות מקור הבחירה הריקה מתועד כ־`null`.

## 2. מקור התקלה והמסלול שתוקן

המסלול שנבדק: `CreateItemModal` ו־`RoomFieldCopyPicker` → `organizationHierarchyApi.createRoom` → נתיב יצירת חדר → `OrganizationHierarchyMutationService` → `RoomFieldCopyService.build` → `createDefaultRoomSettings` → שמירת `OrganizationSetting` → `settingsRepository.normalizeSettings` → `SettingsPage` → `useInquiryForm` ו־`RoomFieldsCard`.

נמצאו כמה מקורות נפרדים:

1. **כתיבה למסד:** `RoomFieldCopyService` התחיל מהגדרות ברירת המחדל של השרת, שכללו את 13 השדות, ואז הוסיף את השדות שנבחרו. הוסר המקור שמאתחל את ההגדרות האלה.
2. **יצירה בזמן קריאה ותצוגה:** ברירות המחדל בלקוח, `normalizeFields`, והבדיקות לפי `.length` בעמוד ההגדרות התייחסו ל־`[]` כאילו הנתון חסר. הן יכלו להחזיר את הרשימה ההיסטורית גם כשהמסד ריק. הוסר גם המסלול הזה; אין סינון UI שמסתיר רשומות עודפות.
3. **מסלול מנהל־על:** `OrganizationTab.createRoom` לא העביר את `fieldCopies` ואת `requestId` שקיבל מהחלון. כעת הוא מעביר אותם ל־API.
4. **פקדים מומצאים בטופס:** `RoomFieldsCard` הוסיף שני `TextInput` קשיחים למערך `fieldNodes`; `useInquiryForm.baseInitialFields` אתחל את הערכים שלהם. הוסרו הפקדים ואתחולם. שחזור טיוטה מוגבל כעת למפתחות הפקדים שקיימים בטופס הנוכחי.
5. **תלות ישירה בתצוגת פנייה קיימת:** `TicketModal` הסתמך על אותה רשימת ברירות מחדל להצגת פרטי המערכת. נוספה תצוגה נפרדת לפקדים הקבועים, כדי ששדות כמו תיאור, טלפון ודחיפות יישארו זמינים גם כשהגדרות החדר ריקות. התצוגה אינה נשמרת בהגדרות חדר ואינה יוצרת רשומות מותאמות.

לא נמצאה הזרקה נוספת שיש להסיר במודל החדר, ב־post-create hook או ב־seed ייצור. שמירת החדר והגדרותיו מתבצעת באותה טרנזקציה קיימת.

## 3. החוזה לאחר התיקון

| קלט או מצב | התנהגות |
|---|---|
| `fieldCopies` חסר בבקשת יצירה | אפס שדות מותאמים, לתאימות עם קוראים שאינם מבקשים העתקה |
| `fieldCopies: []` | בחירה ריקה מפורשת; אפס שדות מותאמים |
| `fieldCopies` הוא `null`, `false`, `0`, מחרוזת או אובייקט | שגיאת קלט; לא מומר לבחירה ריקה |
| `fields` חסר באובייקט הגדרות ישן | מנורמל לרשימה ריקה; לא נוצרת רשימת דוגמה |
| `fields: []` | נשמר בדיוק כרשימה ריקה |
| `fields` קיים ואינו מערך | שגיאת נרמול מפורשת |
| טעינת API נכשלה או `response.value` חסר/לא תקין | השגיאה מועברת למנגנון הטעינה הקיים; לא נוצרים שדות כתחליף לתשובה |
| `sections: []` או `tableFields: []` | נשמרים ריקים |
| הגדרות קיימות בחדר ישן | נשמרות; אין ניקוי המוני או מיגרציה |

הזהות הלוגית היא: **הבחירה = הגדרות החדר שנוצרו**. מזהי המקור מוחלפים במזהי יעד חדשים. טופס פנייה חדשה מציג את הקבוצה לפי דגלי התצוגה המפורשים שלה, בנוסף לפקדים הקבועים; שדה שנבחר עם `showInNewInquiry: false` נשאר מוסתר לפי תצורתו. אין תוספת אוטומטית לשם מילוי שטח ריק.

הפקדים הקבועים הקיימים הם מספר אישי, שם לקוח, טלפון, דחיפות, תיאור, אופן טיפול ומיקום. בחירת סביבה/תת־סביבה/חדר היא הקשר ארגוני. כולם נשארים נפרדים מאוסף השדות המותאמים. סטטוס ותאריכי פתיחה/סגירה אינם נוצרים כהגדרות חדר חדשות. רשימת `legacyInquiryFields` בלקוח משמשת רק להשלמת מטא־נתונים לרשומות ישנות שכבר קיימות, בלי להוסיף מזהים חסרים.

## 4. אפס בחירות והתאמה בין השכבות

הריצה הסופית: `20261004T094005012Z`. חדר ריק: `6ac21f0b66bed71807a93958`.

| שכבה | תוצאה שנבדקה |
|---|---|
| בקשת הדפדפן | `fieldCopies: []` |
| תשובת POST | `201`, מזהה החדר החדש; ה־DTO הקיים מחזיר חדר ולא אוסף הגדרות |
| GET טרי של הגדרות החדר | `value.fields: []` |
| קריאה ישירה מ־Mongo | `value.fields: []`, זהה ל־API |
| Settings | רשימת השדות הפעילים ריקה, אפס כפתורי פעולות שדה |
| New Inquiry | הפקדים הקבועים וההקשר הארגוני בלבד; אפס פקדים מותאמים |
| רענון הדפדפן | אותה קבוצה מדויקת |
| נרמול → PUT → GET → Mongo | הרשימה נשארת ריקה |

ראיות: [התאמה מלאה של החדר הריק](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/after-zero-6ac21f0b66bed71807a93958.json), [Settings](../artifacts/room-creation-field-contract/20261004T094005012Z/screenshots/after-zero-6ac21f0b66bed71807a93958-settings.png), [New Inquiry](../artifacts/room-creation-field-contract/20261004T094005012Z/screenshots/after-zero-6ac21f0b66bed71807a93958-inquiry.png).

## 5. תתי־קבוצות מדויקות ומזהי יעד

חדר המקור הסינתטי הסופי הוא Room A: `6ac21ef8a63d05cb2408afa7`. הוא מכיל A–E, אב וילד, שדה בלתי תלוי ושדות קבועים מוגנים לצורך הבדיקה. גם `customerName` מוגן מהעתקה כאשר `locked:false`; הדבר אומת ביחידה ובתיבת סימון מושבתת בדפדפן. כל שורה בטבלה נבדקה ב־API, ב־Mongo, ב־Settings ובטופס, כולל רענון ושמירת הגדרות מנורמלות. הבדיקות משוות קבוצה מלאה ולא רק הכלה.

| בחירה | חדר יעד | שמות השדות שנוצרו בלבד |
|---|---|---|
| `[]` | `6ac21f0b66bed71807a93958` | `[]` |
| `B` | `6ac21f1566bed71807a9395c` | Field B |
| `B, D` | `6ac21f2166bed71807a9395f` | Field B, Field D |
| `parent, child` | `6ac21f2d66bed71807a93962` | Parent A, Child B |
| `unrelated` | `6ac21f3666bed71807a93965` | Unrelated C |
| `child` עם ניתוק מפורש | `6ac21f4166bed71807a93968` | Child B |
| `A, B` | `6ac21f5766bed71807a93970` | Field A, Field B |

בתת־הקבוצה B,D:

| מקור | מזהה יעד | תצורה שנבדקה |
|---|---|---|
| `B` | `field-738b210a-13de-4cd7-a235-2944c0688629` | `select`, אפשרויות `Z,A,B` בסדר המקורי, חובה, רוחב מלא, `showInRow:false`, טקסט עזרה |
| `D` | `field-8f4e494e-ec7a-47a4-93f3-a72b8bdc40a3` | `multiselect`, אפשרויות `third,first,second` בסדר המקורי, רשות, שליש רוחב, `showInDetails:false` |

בבדיקות יחידה נבדקו גם שדה קישור, גבולות, טקסט placeholder ריק, `options: []` ודגלי `active/visible/showInNewInquiry: false`. ההעתקה שומרת תצורה נתמכת, ומחליפה זהות, scope, group ומזהי מקטעי יעד. קבוצות פריסה כלליות, הגדרות SLA ותשובות פניות מהמקור אינן מועתקות.

שינוי אפשרויות ביעד לא שינה את המקור; שינוי נוסף במקור לא שינה את היעד. אין קשר חי או אובייקטים פנימיים משותפים. ראיות: [B,D](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/after-subset-6ac21f2166bed71807a9395f.json), [אי־תלות המקור והיעד](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/source-independence-6ac21f2166bed71807a9395f.json), [כל מזהי היעד](../artifacts/room-creation-field-contract/20261004T094005012Z/final-review.json).

## 6. תלויות, חלון היצירה וכשל לאחר הכנסת החדר

החוזה הקיים לשדה מותאם תלוי דורש בחירה מפורשת של האב או `unlinkParent: true`. לא נוספו אבות אוטומטית. בחירת ילד בלבד נדחתה ב־400, הבחירה נשארה בחלון ולא נוצר חדר. לאחר סימון ניתוק מפורש נוצר רק הילד, ללא `parentId`. מפת ניתוק היא `{}` בזיכרון; Mongo עשוי להשמיט אותה באמצעות minimize של אובייקט ריק, והנרמול מחזיר מפה ריקה ללא שחזור תלות.

בבחירת אב וילד, מזהה האב החדש הוא `field-196ff94b-ebe8-4a91-a163-44d70de2deb0`, ומזהה הילד הוא `field-2c295a0f-4559-4596-8d16-7103b9150bce`. ה־`parentId` של הילד מצביע לאב ביעד; המיפוי נשאר `{P1: [], P2: ['X', 'Y']}`. שינוי האב ל־P2 בדפדפן אפשר רק X,Y בילד. [ראיית התלות](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/after-dependency-6ac21f2d66bed71807a93962.json).

התאמה הנובעת מהסרת הרשומות הקבועות: ילד היסטורי שתלוי ברשומת מערכת מוגנת אינו יכול להצביע לרשומה שכבר לא נוצרת ביעד. ה־UI מאפשר ומחייב ניתוק מפורש במקרה הזה; השדה המוגן אינו מועתק. אין ניתוק שקט.

נבדקו ביטול ופתיחה מחדש, רענון היררכיה ברקע, הסרת הבחירה ממקור A ובחירה ממקור B, ותיבת סימון מוגנת מושבתת. הממשק מאפשר בחירה מכמה מקורות במקביל; לכן אין בו בורר מקור יחיד שמבטל בחירות באופן אוטומטי. נבדקו הבחירות הנראות בפועל מול הבקשה, וכן איפוס לאחר ביטול. [ראיות ביטול/רענון/מקור](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/cancel-refresh-switch-6ac21f4c66bed71807a9396c.json).

הכתיבה אטומית: `Room` והגדרותיו נכתבים באותה טרנזקציית Mongo. בדיקת HTTP שילבה כשל ב־`RoomFieldCopyService.build` בתוך הטרנזקציה, לאחר הכנסת החדר; נספרו החדרים וההגדרות לפני ואחרי, ללא רשומות יתומות. ניסיון חוזר ו־replay יצרו חדר יחיד והגדרות יחידות. בדפדפן נבדק גם 503 מבוקר, שמירת הבחירה, לחיצה כפולה ו־replay של אותו `requestId`. [ראיית ניסיון חוזר](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/failure-retry-6ac21f5266bed71807a9396e.json).

## 7. הסרת שדות הדמה — מקור וכל ההפניות

מקור ההזרקה המדויק הוא `RoomFieldsCard.jsx`, בתוך מערך `fieldNodes`, שהוסיף `TextInput` עבור `extraRequired` ו־`extraOptional` ללא קשר להגדרות החדר. היסטוריית Git מייחסת את הכנסת `extraRequired` בקובץ לקומיט `97b3c5a8ac8a49cd50df6210e740c64148b5ce79`, מ־9 באוגוסט 2026, בשם `final but still not work`.

| קובץ/מיקום | מה הוסר או תוקן |
|---|---|
| `RoomFieldsCard.jsx` | `LABEL_EXTRA_REQUIRED`, `LABEL_EXTRA_OPTIONAL`, `PLACEHOLDER_VALUE`, שני אובייקטי `fieldNodes`, ה־JSX, המזהים, ה־keys, קריאות `fields.*` ו־`setField` של שני פקדי הדמה |
| `useInquiryForm.js` | שני ערכי ברירת המחדל ב־`baseInitialFields`; איפוס הטופס משתמש כעת באותו בסיס נקי |
| שחזור טיוטה ב־`useInquiryForm.js` | הוחלפה פריסת כל המפתחות הישנים ב־`restoreInquiryDraftValues`, שמחזיר רק מפתחות קיימים בטופס ושומר ערכים אמיתיים |
| `creation.spec.cjs` של מסלול האימות החדש | שתי תוויות הדמה הוסרו מרשימת הפקדים הצפויים של צילום הבסיס בעת מעבר לאסרטציות החוזה הסופי |

לא נמצאו מערכי fallback, הגדרות שדה במסד, כללי validation או ענפי בניית payload נוספים המיועדים לשני המזהים. בניית payload של פנייה כבר התבססה על שדות אמיתיים; היא אומתה מחדש ולא הוחלפה. לא הוסר רנדרר שדות כללי, מנגנון תלות או פריסה.

חיפוש ב־`tamar-front/src`, ב־`tamar-server/src`, בסקריפטים ובבדיקות מצא לאחר התיקון את המזהים/התוויות רק בבדיקות השליליות החדשות ובתרחיש שמזריק טיוטה ישנה בכוונה. ההפניות האלה נשארו כדי למנוע חזרה של התקלה. אין הפניה בייצור לאחד משני המזהים או התוויות; גיבויי שחזור, דוח זה וראיות היסטוריות נשמרו.

נבדק בדפדפן חדר A,B בלבד. הוזרקו שני מפתחות הדמה לטיוטה שמורה, בוצע רענון, הערכים האמיתיים נשמרו ומפתחות הדמה נעלמו. פנייה `6ac21f6166bed71807a93973` פורסמה בהצלחה. קבוצת מפתחות `fieldValues` בבקשה, ב־GET הטרי וב־Mongo הייתה זהה: `customerId`, `customerName`, `phone`, `treatment`, `location` ושני מזהי השדות האמיתיים. דחיפות ותיאור נשארו במאפייני הפנייה הקבועים. [ראיית השליחה והטיוטה](../artifacts/room-creation-field-contract/20261004T094005012Z/assertions/FAKE-ROOM-FIELDS-05-6ac21f5766bed71807a93970.json).

חלון פרטי הפנייה הציג בדיוק שבעה שדות קבועים ושני שדות אמיתיים, בלי שינוי הגדרות החדר. [צילום פרטי הפנייה](../artifacts/room-creation-field-contract/20261004T094005012Z/screenshots/fixed-details-6ac21f6166bed71807a93973.png).

## 8. קובצי הייצור ששונו במשימה

| קובץ | השינוי במשימה זו בלבד |
|---|---|
| `tamar-server/src/services/settings/defaultRoomSettings.js` | אתחול שדות, מקטעים ועמודות לריק; הסרת רשימת 13 ההגדרות |
| `tamar-server/src/services/organization/RoomFieldCopyService.js` | שמירת תצורת שדות נבחרים, רוחב ונראות; הגנה על מזהים קבועים/היסטוריים והעתקה על בסיס ריק |
| `tamar-server/src/services/organization/OrganizationHierarchyMutationService.js` | הפרדה בין `undefined` לקלט לא תקין במקום `fieldCopies || []`; הסרת import שאינו נחוץ |
| `tamar-front/src/features/settings/constants/settingsDefaults.js` | ברירת מחדל ריקה; מטא־נתוני רשומות ישנות תחת `legacyInquiryFields` |
| `tamar-front/src/features/settings/services/settingsRepository.js` | שמירת מערכים ריקים, הסרת הזרקת תיאור, כשל מפורש בטעינה/מערך לא תקין |
| `tamar-front/src/pages/SettingsPage/SettingsPage.jsx` | שש החלפות של fallback לפי אורך ל־`??` בלבד |
| `tamar-front/src/pages/HierarchyPage/RoomFieldCopyPicker.jsx` | הסבר הפקדים הקבועים וניתוק מפורש גם מאב מוגן |
| `tamar-front/src/features/superAdmin/components/OrganizationTab.jsx` | העברת `fieldCopies` ו־`requestId` |
| `tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx` | הסרת שני פקדי הדמה והקבועים שלהם בלבד |
| `tamar-front/src/features/inquiries/hooks/useInquiryForm.js` | הסרת ערכי הדמה וחיבור שחזור טיוטה מוגבל לפקדים קיימים |
| `tamar-front/src/features/inquiries/domain/inquiryDraftValues.js` — חדש | פונקציית שחזור טיוטה לפי מפתחות הטופס הנוכחי |
| `tamar-front/src/features/inquiries/layout/inquiryDetailLayout.js` — חדש | מודל תצוגה לשדות הקבועים בפרטי פנייה, בלי כתיבה להגדרות |
| `tamar-front/src/pages/TicketListPage/TicketModal.jsx` | שימוש במודל התצוגה הקבוע והעברת עריכת דחיפות למאפיין הקבוע שלה |

קובץ התיעוד `tamar-server/docs/room-field-copy.md` עודכן, ונוסף דוח זה. [תיקון הייצור המיוחס למשימה](../artifacts/room-creation-field-contract/20261004T094005012Z/OWN-PRODUCTION-CHANGES.patch) מבוסס על snapshots מתחילת העבודה, ולא על HEAD הישן. [המניפסט הסופי](../artifacts/room-creation-field-contract/20261004T094005012Z/final-review.json) כולל SHA-256; כל 13 הקבצים זהים לגרסה שנבדקה.

## 9. הבדיקות שנוספו או עודכנו

| קובץ | כיסוי |
|---|---|
| `tamar-server/tests/room-creation-field-contract.unit.test.cjs` — חדש | 8 בדיקות: ריק, אחד, B,D, תצורה, תלות, ניתוק, קלט לא תקין, מזהים מוגנים ועצמאות אובייקטים |
| `tamar-server/tests/room-field-copy.unit.test.cjs` | ציפייה לריק ללא בחירה; fixture מפורש של שדה מוגן |
| `tamar-server/tests/organization-hierarchy-http.integration.test.js` | שוויון קבוצה מדויק; חסר/ריק/קלט לא תקין; כשל לאחר insert, rollback וניסיון חוזר |
| `tamar-front/src/features/settings/__tests__/roomCreationFieldContract.test.js` — חדש | 6 בדיקות: ריק, קלט לא תקין, קבוצה מדויקת, שמירת רשומות ישנות ותצוגת מערכת נפרדת |
| `tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js` | fixture היסטורי מפורש במקום תלות בברירות מחדל חדשות |
| `tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js` | fixture היסטורי מפורש לבדיקת עריכה ושדות ישנים |
| `tamar-front/src/features/inquiries/__tests__/fakeRoomFields.test.js` — חדש | 5 בדיקות: ריק/אחד/כמה, שחזור טיוטה וסריקת הפניות ייצור |
| `tamar-front/tests/settings-dashboard-ui.v1.test.cjs` | fixture היסטורי מפורש; לא הוחלשו אסרטציות כדי להסתיר כשל |
| `e2e/room-creation-field-contract/creation.spec.cjs` — חדש | 10 תרחישי Chrome אמיתיים עם בקשות API וקריאות Mongo |

תשתית הבדיקה החדשה נמצאת באותה תיקיית E2E: `runtime.cjs`, `helpers.cjs`, `audit.config.cjs`, `run.cjs`, `tamar-front/vite.config.js` ו־`README.md`. היא נשענת על מנגנון הרצה ובעלות תהליכים הקיים, מפעילה רק תהליכים מבודדים שלה ושומרת ראיות בתיקייה חדשה בכל הפעלה.

| דרישת רגרסיה | ראיה |
|---|---|
| ROOM-FIELDS-01 | חדר ריק: יחידה, HTTP, דפדפן/API/Mongo/Settings/New Inquiry |
| ROOM-FIELDS-02 | העתקת B בלבד, השוואה מלאה |
| ROOM-FIELDS-03 | B,D בלבד ותצורה מלאה |
| ROOM-FIELDS-04 | אב/ילד, מיפוי מזהי יעד ובחירת אפשרויות בדפדפן |
| ROOM-FIELDS-05 | ילד ללא אב נדחה; ניתוק מפורש מעתיק ילד בלבד |
| ROOM-FIELDS-06 | ביטול ללא יצירה ופתיחה מחדש ללא בחירה ישנה |
| ROOM-FIELDS-07 | 503/ניסיון חוזר/לחיצה כפולה/replay ובדיקת rollback אמיתית |
| ROOM-FIELDS-08 | רענון היררכיה עם שם ובחירה שנשמרים |
| ROOM-FIELDS-09 | מעבר מבחירה במקור A לבחירה במקור B ללא שארית בבקשה |
| ROOM-FIELDS-10 | GET/Mongo/Settings ורענון, וכן normalize/save/read |
| ROOM-FIELDS-11 | קבוצה מדויקת של הפקדים הקבועים והשדות הנבחרים |
| ROOM-FIELDS-12 | אין הגדרות מערכת אוטומטיות; מזהים מוגנים אינם מועתקים; פרטי פנייה ללא כפילות |
| FAKE-ROOM-FIELDS-01 | ריק ללא אף אחד משני הפקדים |
| FAKE-ROOM-FIELDS-02 | פקד אמיתי יחיד, ללא תוספות |
| FAKE-ROOM-FIELDS-03 | A,B בדיוק; נוסף גם B,D בתרחיש ההעתקה |
| FAKE-ROOM-FIELDS-04 | חדר חדש עם בחירה ריקה נשאר ריק ברענון |
| FAKE-ROOM-FIELDS-05 | טיוטה ישנה, payload, GET ו־Mongo ללא מפתחות הדמה |
| FAKE-ROOM-FIELDS-06 | סריקת קוד ייצור ללא התוויות והמזהים |

## 10. תוצאות רגרסיה ומגבלות

כל התוצאות להלן הופקו במהלך העבודה הנוכחית; לא אומץ PASS מריצה ישנה. הספירות חופפות בחלקן ואין לחבר אותן לסכום יחיד.

| בדיקה | תוצאה | יומן |
|---|---|---|
| חבילת השרת המלאה, מול Mongo המבודד | 474/474, ללא דילוגים, גם לאחר ההגנה הסופית על `customerName` | [server-suite](../artifacts/room-creation-field-contract/20261004T094254716Z/server-suite.log) |
| אינטגרציית היררכיה ואתחול Settings | 13/13 | [server-integration](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/server-integration.log) |
| בדיקות יחידה של העתקת שדות וחוזה יצירה | 18/18 | [server-unit](../artifacts/room-creation-field-contract/20261004T094005012Z/server-unit.log) |
| חבילת frontend המוגדרת ב־npm | 112/112 | [frontend](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/frontend-complete.log) |
| בדיקות ממוקדות Settings/New Inquiry/שדות מטיפוסים שונים | 116/116 | [focused](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/focused-complete.log) |
| Chrome משולב בריצה חדשה וסופית | 10/10 | [browser](../artifacts/room-creation-field-contract/20261004T094005012Z/browser.log) |
| build לייצור | עבר, 261 מודולים | [build](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/build-complete.log) |
| חבילת Settings/dashboard ותיקה נוספת | 36 עברו, 12 נכשלו — אותם כשלים מול snapshot הבסיס | [נוכחי](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/legacy-dashboard-final.log), [בסיס לפני התיקון](../artifacts/room-creation-field-contract/20261004T090319018Z/logs/legacy-dashboard-baseline.log) |

12 הכשלים בחבילה הוותיקה קשורים ל־harness שאינו טוען את `CentralFieldEditor` הנוכחי/מצפה לעורכים פרטיים ישנים, ולציפיות CSS ישנות של toolbar ומצב עורך ריק. הם שוחזרו גם כאשר ה־loader קורא את עמוד ההגדרות ואת מקורות ההגדרות מגיבויי טרום התיקון. הם לא הוצגו כ־PASS ולא שונו רכיבי ייצור כדי להתאים אליהם. ה־build מדווח אזהרת chunk גדול מ־500KB; הוא מסתיים בהצלחה.

הריצה המלאה של השרת עברה גם עם קוד הזהות הנוכחי; אין כשל סופי שיוחס לעבודה ההיא. במהלך ריצת דפדפן קודמת Vite נעצר ב־EBUSY בעת צפייה בקובץ ZIP שנוצר בעבודה מקבילה. זו מתועדת כריצה שנכשלה. הוגדר להתקן בדיקות זה בלבד להתעלם מתיקיות ראיות/גיבויים/dist, והריצה הסופית ב־Mongo חדש עברה 10/10. קובצי הבדיקות והיומנים מהניסיונות הקודמים נשמרו.

בניסיון לשלב את חבילת השרת במפעיל החדש, בדיקות הדפדפן עברו אך הפעלת השרת נעשתה מתיקיית עבודה שגויה, לפני שבדיקותיו התחילו. המפעיל תוקן להריץ את חבילת השרת מתוך `tamar-server`, והיא הורצה בנפרד בסביבה מבודדת חדשה. יומן כשל ההפעלה נשמר בריצת `20261004T094005012Z`; אין לבלבל אותו עם תוצאות בדיקות השרת.

## 11. עבודה מקבילה, גבולות והרצה חוזרת

`RoomFieldsCard.jsx` נקרא מחדש לאחר ההרשאה המפורשת להסרת הדמה. נשמרו `HierarchySelect`, השימוש ב־`useId` ושינויי הפריסה העדכניים. לא שוחזר קובץ ישן. `SettingsPage.jsx` קיבל במקביל שינויי ניווט תבניות; השינוי שלנו בו מוגבל לשש החלפות ה־fallback, ושינויי התבניות נשמרו. גם קובצי dashboard השתנו במקביל ולא נערכו במסגרת משימה זו. ה־patch הסופי מפריד את שש ההחלפות שלנו משינויי התבניות; קובץ `PRODUCTION-REVIEW.patch` הישן מתעד הבדל מלא לעץ העבודה ולכן כולל גם שינוי מקביל ואינו רשימת שינויים בלעדית שלנו.

לא שונו במשימה זו קובצי משתמשים, מודלי זהות, אימות, מספר אישי או הרשאות בקשות גישה. לא בוצעו commit, push, פריסה, reset, מיגרציה או ניקוי חדרים קיימים. אין שינוי בחדרים אמיתיים.

לריצה הסופית הוקם MongoDB 8.3 בבעלות ההרצה, על פורט 38913, בנתיב זמני חדש `tamar-roomfields-BmYvKk`, עם replica set נפרד. פורטים 38914–38916 שימשו את שירות ההתחברות המקומית הקיים, השרת ו־Vite. שם המסד `tamar_dev` נדרש על ידי ההתחברות המקומית, אבל מופע Mongo ונתיב הנתונים שלו נפרדים לחלוטין ממסד הפיתוח הרגיל. נתוני הבדיקה סינתטיים. תהליכי ההרצה נסגרו בתום הבדיקה לפי בעלות מאומתת; הנתונים הזמניים והראיות נשמרו. [יומן הריצה והסגירה](../artifacts/room-creation-field-contract/20261004T094005012Z/runtime.log).

לבדיקת השרת החוזרת הוקם מופע מבודד חדש בנתיב `tamar-roomfields-xOqA1p`; חבילת השרת השתמשה במסד `tamar_test` שבתוכו. [יומן הסביבה החוזרת](../artifacts/room-creation-field-contract/20261004T094254716Z/runtime.log).

תיקיות הראיות: `20261004T085643725Z` לשחזור לפני השינוי; `20261004T090319018Z` לפיתוח, רגרסיות וגיבוי לפני הסרת הדמה; `20261004T092748064Z` לאימות משולב לפני השלמת ההגנה על מזהה שם הלקוח; `20261004T094005012Z` לדפדפן ולבדיקות היחידה הסופיים; `20261004T094254716Z` לחבילת השרת המלאה החוזרת. לא נדרסו ראיות קבלה קודמות.

להרצה חוזרת משורש המאגר:

```powershell
node e2e/room-creation-field-contract/run.cjs
```

ההפעלה יוצרת תיקיית ראיות חדשה ומסרבת להשתמש בפורטים תפוסים. פרטי ההרצה ובדיקות היחידה נמצאים ב־[README](../e2e/room-creation-field-contract/README.md).
