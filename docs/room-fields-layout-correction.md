**תיקון פריסת שדות חדר ותפריטי בחירה — 4 באוקטובר 2026**

במסך „פנייה חדשה”, בגודל 2048×1088, שישה שדות קצרים מוצגים כעת בשלוש עמודות ובשתי שורות. לפני התיקון הם הוצגו בשתי עמודות ובשלוש שורות. רוחב הפקד ירד מ־547.69px ל־361.13px — צמצום של כ־34% — תוך שמירה על גובה 36px והמרווח הידני הקיים של 12px.

הסבב הקודם לא השיג את התוצאה משום שהחלוקה הבסיסית נותרה שתי עמודות. שינוי ריווח וגובה לא שינה את מספר השדות בשורה. הפעם שונתה חלוקת העמודות עצמה, ותפריט האפשרויות במחשב מוחלף ברכיב נגיש ומעוצב של Tamar.

**מדידה לפני ואחרי**

אותו viewport, אותו רוחב כרטיס ואותם שדות סינתטיים שהוגדרו בהגדרות החדר: אופן טיפול בפנייה, מיקום, עיר, שכונה, סוג רשת ועמדת שירות. „פרטי התקלה” הוא longtext ברוחב מלא. אין שדות ברירת מחדל מדומים.

| מדד ב־2048×1088 | לפני | אחרי |
|---|---:|---:|
| רוחב הכרטיס | 1149.38px | 1149.38px |
| רוחב תוכן הכרטיס, במדידת clientWidth | 1115px | 1115px |
| רוחב רשת השדות | 1107.38px | 1107.38px |
| עמודות קצרות | 2 | 3 |
| רוחב פקד קצר | 547.69px | 361.13px |
| גובה פקד | 36px | 36px |
| מרווח עמודות | 12px | 12px |
| שורות עבור 6 שדות קצרים | 3 | 2 |
| סך שורות כולל longtext | 4 | 3 |
| שורות היררכיה | 1 | 1 |
| overflow אופקי בדף ובכרטיס | אין | אין |

צילומים בגודל זהה: [before-current.png](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/before-current.png), [after-current.png](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/after-current.png). הצילומים נבדקו חזותית והשינוי במספר העמודות והשורות נראה בהם. שדה המספר האישי ממוסך בצילומים המלאים; אימות היישור שלו מצולם בנפרד למטה.

הנתונים המלאים: [לפני](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/before-current-geometry.json), [אחרי](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/after-current-geometry.json).

כלל הפריסה הקודם היה שתי עמודות, ורק מתחת לרוחב container של 340px עמודה אחת. הכלל הסופי מבוסס על רוחב תוכן כרטיס `inquiry-room`: מתחת ל־520px עמודה אחת, מ־520px שתי עמודות, ומ־720px שלוש. שדות קצרים נשארים בתא אחד; `data-field-type="longtext"` מקבל `grid-column: 1 / -1`. הפריסה נקבעת לפי הסוג הקנוני ולא לפי שם השדה.

| viewport | תוכן הכרטיס | עמודות | רוחב פקד קצר | שורות קצרות |
|---|---:|---:|---:|---:|
| 2048×1088 | 1115px | 3 | 361.13px | 2 |
| 1920×1080 | 1033px | 3 | 333.81px | 2 |
| 1600×900 | 829px | 3 | 265.53px | 2 |
| 1366×768 | 679px | 2 | 329.42px | 3 |
| 1280×720 | 624px | 2 | 301.91px | 3 |
| 1024×768 | 460px | 1 | 451.92px | 6 |
| 390×844 | 316px | 1 | 308px | 6 |

בכל שבע המידות נבדקו היעדר overflow, פקד אחד לכל שדה, longtext ברוחב מלא ותפריט פתוח בתוך גבולות המסך. בנוסף, באותו viewport של 2048px שונה רק רוחב תוכן הכרטיס ל־500/600/760px, והתקבלו 1/2/3 עמודות בהתאמה. [כל המדידות](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/responsive-geometry.json).

**תפריטי הבחירה**

נבדק הרכיב הקיים `PortalMenu`. הוא מספק מעטפת תפריט, אך אינו מספק חוזה select של ערך נבחר, אפשרות פעילה וניווט מקלדת. נוסף `RoomFieldSelect`, מקומי למסך הפנייה: כפתור `role="combobox"` עם `aria-expanded`, `aria-controls` ו־`aria-activedescendant`, ו־listbox המורכב ב־portal ישירות תחת body. לא נוספה ספריית צד שלישי.

הרכיב תומך בפתיחה בלחיצה, חצים, Home/End, Enter/Space, חיפוש בהקלדה, Escape, Tab ולחיצה מחוץ לתפריט. בחירה מחזירה את המיקוד לכפתור; Tab ממשיך לשדה הבא; לחיצה חיצונית משאירה מיקוד בפקד שנלחץ. קיימים מצבי disabled, selected, hover ומיקוד מקלדת. הערכים מועברים למטפלי השינוי הקיימים; מעבר חדר ממשיך להפעיל את טעינת הטופס הקיימת.

התפריט משתמש במשתני הצבע של Tamar, RTL, גבול, radius וצל, ורוחבו כרוחב הכפתור. טקסט ארוך נשבר לשורות. הגובה מוגבל ל־288px עם גלילה פנימית. המיקום מתעדכן לפי הכפתור והמסך ובוחר פתיחה כלפי מעלה כשצריך. ה־portal ו־z-index של 10000 מונעים חיתוך בכרטיס או מאחורי אזור הפעולות.

נמצאה התנגשות ב־`useHierarchyDropdownPolish`: המטפל הישן החיל עיצוב inline כהה על כל listbox. נוסף בו חריג ספציפי למחלקה `inquiry-room-listbox`, כדי שהרכיב החדש ינהל את צבעיו ומידותיו. תפריטים אחרים נשארו במסלול המקורי.

במכשיר עם pointer גס מופיע select טבעי יחיד בגובה 44px. אין שתי גרסאות DOM במקביל. התצוגה המקדימה ב־Settings ממשיכה להשתמש ב־select הטבעי הקיים.

צילומי תפריטים פתוחים שנבדקו חזותית:

- [בחירת היררכיה פתוחה](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/hierarchy-open.png).
- [אפשרות ארוכה ומיקוד מקלדת](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/custom-open-long-keyboard-focus.png).
- [אפשרות נבחרת](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/custom-open-selected.png).
- [מצב hover](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/custom-open-hover.png).
- [מצב כהה דרך כפתור ערכת הנושא](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/custom-open-dark.png).

**יישור המספר האישי**

בקריאת עץ העבודה נמצאה כבר העקיפה המקומית `style={{ textAlign: 'right' }}` בשימוש של `PersonalNumberSearchInput` בתוך `SystemFieldsCard`. היא נשמרה ללא שינוי נוסף. מקור ההתנגשות הוא `textAlign: 'left'` inline ברכיב המשותף, שגובר על מחלקת `text-right`; ה־style המקומי נפרס אחריו ומכריע רק עבור שדה הלקוח הזה.

בדפדפן נבדקו שדה ריק ושדה עם ערך סינתטי, והצילומים נבדקו חזותית: [placeholder מימין](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/customer-number-empty-right.png), [ערך מוקלד מימין](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/screenshots/customer-number-filled-right.png). בשניהם `text-align: right`, גם ב־`::placeholder`. האזור נשאר RTL; כיווניות הספרות נשארה LTR כדי לשמור על סדר המספר. התווית נשארה, ושדות שם וטלפון נשארו ללא inline style חדש. [מדידות](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/customer-number-alignment.json).

`SystemFieldsCard` זהה ב־hash לצילום המקור בתחילת העבודה הזו. אין שינוי לרכיב המשותף, חיפוש, שמירה, ולידציה או קוד זהות.

**קבצים ושימור עבודת המשתמש**

- [RoomFieldsCard.jsx](C:/Users/nehor/Desktop/tamar/src/features/inquiries/components/RoomFieldsCard.jsx): חיבור ה־select החדש להיררכיה ולשדות החדר בלבד.
- [RoomFieldSelect.jsx](C:/Users/nehor/Desktop/tamar/src/features/inquiries/components/RoomFieldSelect.jsx): הרכיב החדש.
- [roomFieldsCard.css](C:/Users/nehor/Desktop/tamar/src/features/inquiries/components/roomFieldsCard.css): חלוקת עמודות ותפריט האפשרויות המקומי.
- [useHierarchyDropdownPolish.js](C:/Users/nehor/Desktop/tamar/src/features/inquiries/hooks/useHierarchyDropdownPolish.js): חריג עיצוב למחלקה החדשה בלבד.
- [correction.spec.cjs](C:/Users/nehor/Desktop/tamar/e2e/room-fields-correction/correction.spec.cjs), [audit.config.cjs](C:/Users/nehor/Desktop/tamar/e2e/room-fields-correction/audit.config.cjs), מצביע הריצה והראיות: אימות בדפדפן.

הערכים הידניים הקיימים — gap של 12px, גובה 36px, גופן 12px בפקדים, padding הכרטיס והכותרת, והיררכיה בשורה — נשמרו. לא שונה `tamar-front/src/styles.css`. לוגיקת `useInquiryForm`, תלויות, required והסרת שדות מדומים נשארו זהות ב־hash. ההפרש המקומי נמצא ב־[THIS-WORKSTREAM.diff](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/THIS-WORKSTREAM.diff), וההשוואה ב־[FINAL-SOURCES.json](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/FINAL-SOURCES.json). עותקי המקור משמשים כראיות בלבד; לא שוחזרו לעץ העבודה.

השינוי הנפרד ל־Settings נעשה בהמשך לבקשה המפורשת לתקן את 12 הבדיקות, ומתועד ב־[דוח תיקון הבדיקות](C:/Users/nehor/Desktop/tamar/docs/settings-dashboard-test-repair.md).

**תוצאות הקבלה**

| בדיקה | תוצאה |
|---|---|
| בדיקות ממוקדות New Inquiry, שדות חדר, טיוטות ותלויות | 63/63 PASS |
| בדיקות Chrome למסך, שבע מידות, מקלדת, dropdown, מגע, תלויות ויישור מספר | 6/6 PASS |
| כל בדיקות frontend תחת `tamar-front/src` ו־`tests` לאחר תיקון Settings | 424/424 PASS |
| `npm test` | 112/112 PASS |
| `npm run build` | PASS; אזהרת bundle מעל 500KB בלבד |

הדפדפן אימת שמיפוי `[]` משבית ילד ומסיר required, החלפת אב מנקה ערך ילד ישן, טיוטה נשמרת במעבר חדר ובטעינה מחדש, וחדר ללא שדות מותאמים אינו מקבל שדות מדומים. פרסום פנייה אמיתי החזיר 201 עם אותם מזהי שדות וערכים צפויים, כולל השוואה מדויקת של מפתחות payload. נבדקו גם picker במגע והמשך עבודה של preview ב־Settings.

ראיות: [בדיקות ממוקדות](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/focused-tests.log), [דפדפן סופי](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/final-browser.log), [תלויות, טיוטה ושליחה](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/behavior-contract.json), [חוזה dropdown](C:/Users/nehor/Desktop/tamar/artifacts/room-fields-correction/20261004T103553358Z/assertions/dropdown-contract.json), [רגרסיה סופית](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/frontend-all.log), [build סופי](C:/Users/nehor/Desktop/tamar/artifacts/settings-dashboard-test-repair/20261004T104612464Z/build.log).

הקבלה נשענת גם על מדידות וצילומים שנבדקו, ולא רק על מספר בדיקות שעברו. הבדיקה נעשתה ב־Chrome עם סביבת שרת ומסד מבודדת; לא נטענת כאן קבלת כל הדפדפנים או קבלה כלל־מערכתית חדשה של Tamar.
