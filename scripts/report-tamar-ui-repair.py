from pathlib import Path
import difflib
import hashlib
import html
import json
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / 'artifacts/tamar-ui-repair-20261101'
files = json.loads((out / 'source-files.json').read_text())
results = json.loads((out / 'browser-results.json').read_text())
assert results['stats']['expected'] == 10 and results['stats']['unexpected'] == 0
ps = json.loads((out / 'powershell-results.json').read_text())
assert len(ps) == 16 and all(r['passed'] for r in ps)
zoom = json.loads((out / 'native-zoom-results.json').read_text())
assert len([r for r in zoom if 'baseline' in r]) == 6 and not any('error' in r for r in zoom)
assert 'pass 839' in (out / 'frontend-tests-final.log').read_text(encoding='utf-8-sig')
assert 'built in' in (out / 'build-final.log').read_text(encoding='utf-8-sig')

diff = []
for name in files:
    before = (out / 'before' / name).read_text(encoding='utf-8-sig')
    after = (root / name).read_text(encoding='utf-8-sig')
    diff.extend(difflib.unified_diff(before.splitlines(True), after.splitlines(True), fromfile='a/' + name, tofile='b/' + name))
(out / 'Tamar-UI-Repair.patch').write_text(''.join(diff), encoding='utf-8')
hashes = {name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in files}
hashes['Repair-Tamar-UI.ps1'] = hashlib.sha256((root / 'Repair-Tamar-UI.ps1').read_bytes()).hexdigest()
(out / 'delivery-sha256.json').write_text(json.dumps(hashes, indent=2), encoding='utf-8')

app_files = ''.join(f'<li><code dir="ltr">{html.escape(name)}</code></li>' for name in files)
support = sorted([p.relative_to(root).as_posix() for p in (root / 'e2e/tamar-ui-repair').glob('*.cjs')])
support += ['Repair-Tamar-UI.ps1'] + sorted(p.relative_to(root).as_posix() for p in (root / 'scripts').glob('*tamar-ui-repair.py'))
support_files = ''.join(f'<li><code dir="ltr">{html.escape(name)}</code></li>' for name in support)
key_images = [
  ('settings-selected-long-dark-1920x1080.png', 'הגדרות — שדה נבחר, 45 שדות ו־60 אפשרויות; כהה 1920×1080'),
  ('settings-empty-light-2560x1440.png', 'הגדרות — ללא שדה נבחר; בהיר 2560×1440'),
  ('dashboard-empty-light-1366x768.png', 'דאשבורד ריק — מרכוז ההודעה ושמירת צירי הגרף'),
  ('dashboard-empty-expanded-dark-1920x1080.png', 'דאשבורד ריק — כרטיס מוגדל, כהה'),
  ('settings-general-dark-1366x768.png', 'לשונית כללית ומתגים פעיל/כבוי — כהה'),
  ('settings-selected-long-dark-1366x768-native125.png', 'עורך השדות בזום Chrome אמיתי 125% — פריסה אנכית במסך קטן'),
  ('shared-switch-states-dark.png', 'מתג משותף: פעיל עם מיקוד, פעיל מושבת וכבוי מושבת — סביבת רכיב מבודדת'),
]
figures = ''.join(f'<figure><a href="{f}"><img loading="lazy" src="{f}" alt="{html.escape(label)}"></a><figcaption>{label}</figcaption></figure>' for f,label in key_images)
gallery = ''.join(f'<li><a href="{p.name}">{p.name}</a></li>' for p in sorted(out.glob('*.png')))
document = '''<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><title>תמר — דוח תיקוני ממשק</title>
<style>body{margin:32px auto;padding:0 24px;max-width:1200px;font:17px/1.65 Arial,sans-serif;background:#f5f7fb;color:#172033}h1,h2{line-height:1.3}section{background:white;padding:24px;margin:20px 0;border:1px solid #d3dbea;border-radius:12px}code,pre{direction:ltr;unicode-bidi:embed}pre{overflow:auto;text-align:left;background:#172033;color:#f5f7fb;padding:18px;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere}li{margin:8px 0}a{color:#1554bb}img{width:100%;height:auto;border:1px solid #b7c3d8}figure{margin:25px 0}figcaption{margin:8px 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d3dbea;padding:10px;text-align:right}.gallery{direction:ltr;text-align:left;font-size:13px;columns:2}summary{cursor:pointer;font-weight:bold}</style>
<h1>תמר — תיקוני ממשק, 1 בנובמבר 2026</h1>
<p>התיקונים הוחלו בקוד המקומי ונארזו בסקריפט עצמאי. שינויים קודמים בפרויקט נשמרו. קובץ ה־Patch המצורף מציג רק את השינויים שבוצעו במשימה זו, ביחס לצילום המקור שנלקח בתחילתה.</p>
<section><h2>הגורמים והתיקונים</h2><ol>
<li><b>הגדרות:</b> רוחב מרבי של 1460px, גובה צדדים של 560px ועמודות קשיחות השאירו שטח לא מנוצל. מדידת גובה נפרדת ב־JavaScript סיבכה את חלוקת הגלילה. הוחלפו בפריסת Grid לפי רוחב התוכן בפועל: רשימות צד ברוחב מוגבל ושימושי ומרכז גמיש. באזור רחב ובגובה מספיק כל אזור גולל את תוכנו; במסך צר או נמוך יש זרימה אנכית וגלילת עמוד. אזורי הכותרת והפעולות נשארים נגישים. סדר RTL: תבניות מימין, עורך במרכז ושדות משמאל; במסך צר תבניות, עורך ושדות.</li>
<li><b>דאשבורד:</b> המקרא הריק המשיך לתפוס עמודה, ובמצב מוגדל נשארו אזורי פירוט שאינם נחוצים. מצב ריק מקבל את מלוא גוף הכרטיס מתחת לכותרת ולפקדים, באמצעות Flex ו־Grid. מצב עם נתונים נשמר. הגרף התקופתי ממשיך להציג מסגרת וצירים גם בלי נתונים.</li>
<li><b>מתגים:</b> מתג תצוגת הדאשבורד השתמש במשתנה לא מוגדר <code>--color-surface-base</code> עם ברירת מחדל לבנה. הוא משתמש כעת במשתני הנושא הקיימים. מתגי ההגדרות חלקו צבעים ומיקומים קשיחים; הם משתמשים כעת באותם כללי מסילה וידית של המתג המשותף, עם צבעי ערכת הנושא, מיקוד מקלדת, hover, disabled ותנועה לוגית ב־RTL. שינוי הנושא אינו משנה ערך או מפעיל שמירה.</li>
</ol></section>
<section><h2>בדיקות שבוצעו בפועל</h2>
<table><tr><th>בדיקה</th><th>תוצאה</th></tr>
<tr><td>Build</td><td>עבר. נשארה אזהרת Vite על חבילות גדולות מ־500KB.</td></tr>
<tr><td>בדיקות Frontend קיימות</td><td>839 עברו, 0 נכשלו, 0 דולגו. שתי בדיקות מקור שציפו לפריסה הישנה עודכנו.</td></tr>
<tr><td>בדיקות דפדפן</td><td>10 בדיקות עברו: פריסה, שמירה וטעינה מחדש, אזהרת שינויים שלא נשמרו, החלפת נושא בלי כתיבת הגדרות, מיקוד, hover, disabled, RTL ושינוי גודל.</td></tr>
<tr><td>רזולוציות</td><td>1366×768, 1920×1080, 2560×1440; בהיר וכהה. נבדקו שדה נבחר/לא נבחר, רשימה של 45 שדות ו־60 אפשרויות, כל לשוניות ההגדרות, דאשבורד עם 310 פניות/חדר ריק/סינון ללא תוצאות וכרטיס רגיל/מוגדל.</td></tr>
<tr><td>זום דפדפן</td><td>אותה מטריצה ב־125% דרך הגדרת Page zoom של Chrome. פרופילים זמניים, viewport:null; אומתו DPR=1.25 ו־visualViewport.scale=1. לדוגמה 1366×768 הופך לשטח CSS של 1093×614. אין CSS zoom או pinch zoom.</td></tr>
<tr><td>מדידות</td><td>אפס גלישה אופקית באזורים הנבדקים. ההגדרות מנצלות את כל רוחב התוכן; במצב רחב אין גלילה עודפת במעטפת. סטיית מרכז הטקסט בכרטיס הריק קטנה מפיקסל במדידות הרזולוציות הרגילות.</td></tr>
<tr><td>PowerShell</td><td>5.1.26100.9711 ו־7.6.5: 8 תרחישים בכל מנוע — החלה, הרצה חוזרת עם נתיב frontend ישיר, חסימת שחזור מעל שינוי מאוחר, שחזור, שחזור חוזר, גרסה לא תואמת, קובץ חסר ומצב שהוחל חלקית. כל ההשוואות עברו.</td></tr>
</table>
<p>הבדיקות נערכו ב־Chrome מקומי במצב headless, עם צילומים שנבדקו חזותית ומדידות DOM. שרת האפליקציה ובסיס הנתונים היו מבודדים עם נתוני בדיקה. מצב ״אין נציגים משויכים לחדר״ נבדק גם באמצעות תגובת API ייעודית לבדיקות; המתג המשותף במצב מושבת נבדק ברתמת רכיב. שאר בדיקות הפריסה והשמירה השתמשו ב־API ובמסד המקומיים האמיתיים.</p>
<p><b>לא נבדק:</b> Firefox/Safari/Edge, שרת הייצור, SSO ארגוני ומחשב פיזי נוסף. הסקריפט נבדק על שני עותקי מקור של הפרויקט לפני התיקון באותו מחשב, ללא תלויות רשת בזמן ההחלה. חבילת בדיקות השרת המלאה לא הורצה; לא שונה קוד שרת.</p>
</section>
<section><h2>הפעלה ושחזור</h2><p>הורידו את <code>Repair-Tamar-UI.ps1</code>. נתיב הפרויקט יכול להיות תיקיית תמר או <code>tamar-front</code> עצמה. הסקריפט מכיל את מלוא העדכונים. הוא בודק מראש את כל תשעת הקבצים ואת גרסתם; קובץ שונה יעצור את ההחלה בלי לדרוס שינויים. הוא אינו מנסה למזג אוטומטית גרסאות אחרות.</p>
<pre>powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\\Users\\nehor\\Downloads\\Repair-Tamar-UI.ps1" -TamarPath "C:\\Projects\\tamar"

# PowerShell 7:
pwsh.exe -NoProfile -File "C:\\Users\\nehor\\Downloads\\Repair-Tamar-UI.ps1" -TamarPath "C:\\Projects\\tamar"

# Build using the project's installed dependencies:
npm --prefix "C:\\Projects\\tamar\\tamar-front" run build</pre>
<p>מיקום הגיבוי מודפס לאחר בדיקת ההתאמה ולפני השינוי, תחת <code>tamar-front/.tamar-ui-backups</code>. לשחזור, החליפו בדוגמה הבאה את תיקיית הגיבוי בנתיב המדויק שהודפס:</p>
<pre>powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\\Users\\nehor\\Downloads\\Repair-Tamar-UI.ps1" -TamarPath "C:\\Projects\\tamar" -RestoreFrom "C:\\Projects\\tamar\\tamar-front\\.tamar-ui-backups\\20261101-180000-abc12345"</pre>
<p>השחזור מחזיר את הבתים המקוריים ובודק שלא בוצעו מאז שינויים נוספים. גם שחזור חוזר בטוח. לאחר שחזור, הריצו שוב את ה־Build הרגיל אם כבר נבנתה גרסה מתוקנת.</p></section>
<section><h2>קבצים ששונו במקור</h2><ul>__FILES__</ul><p>שמונה קובצי יישום ובדיקת רגרסיה קיימת אחת. בנוסף נוספו כלי אריזה, בדיקה ותוצרים:</p><ul>__SUPPORT__</ul>
<p><a href="Tamar-UI-Repair.patch">Patch של השינוי בלבד</a> · <a href="delivery-sha256.json">חתימות קבצי המסירה</a> · <a href="browser-results.json">תוצאות דפדפן</a> · <a href="native-zoom-results.json">מדידות זום אמיתי</a> · <a href="powershell-results.json">תוצאות PowerShell</a> · <a href="frontend-tests-final.log">839 בדיקות Frontend</a> · <a href="build-final.log">Build</a></p></section>
<section><h2>צילומי התוצאה</h2>__FIGURES__<details><summary>כל צילומי המסך</summary><ul class="gallery">__GALLERY__</ul></details></section></html>'''
document = document.replace('__FILES__',app_files).replace('__SUPPORT__',support_files).replace('__FIGURES__',figures).replace('__GALLERY__',gallery)
(out / 'Tamar-UI-Repair-Report.html').write_text(document, encoding='utf-8')
with zipfile.ZipFile(root / 'Tamar-UI-Repair-Evidence.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
    archive.write(root / 'Repair-Tamar-UI.ps1', 'Repair-Tamar-UI.ps1')
    wanted = ['Tamar-UI-Repair-Report.html','Tamar-UI-Repair.patch','delivery-sha256.json','browser-results.json','native-zoom-results.json','powershell-results.json','frontend-tests-final.log','build-final.log','general-loaded.log']
    for name in wanted:
        archive.write(out / name, name)
    for file in out.glob('*.png'):
        archive.write(file,file.name)
    for file in out.glob('geometry-*.json'):
        archive.write(file,file.name)
print('Created report, source-only patch, checksums and evidence ZIP.')
