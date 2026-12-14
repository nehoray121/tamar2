#requires -Version 5.1
<#
Start-TamarMigration-Guided.ps1. Windows x64 / Windows PowerShell 5.1.
Run from the same folder as Convert-TamarLegacy-V4.ps1 and runtime.
Only Y / YES / כן approves a stage. Enter stops. No target MongoDB import.
Exit 0 = verified local target; 2 = waiting; 10 = stopped; 3 = failure.
#>
[CmdletBinding()] param([ValidateSet('contains','suffix')][string]$DatabaseSelectorMode = 'contains')
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$engine = Join-Path $PSScriptRoot 'Convert-TamarLegacy-V4.ps1'
$python = Join-Path $PSScriptRoot 'runtime\python\python.exe'
$hostName = if ($PSVersionTable.PSEdition -eq 'Desktop') { 'powershell.exe' } else { 'pwsh.exe' }
$hostExe = Join-Path $PSHOME $hostName
$verifiedEngine = 'd427f53d8570434d8dd682b060db5553c707c21617261d93fbb08cfd75495154'
$guidedFile = $null
$rc = 3
try {
    foreach ($p in @($engine,$python,$hostExe)) {
        if (-not (Test-Path -LiteralPath $p -PathType Leaf)) {
            throw 'חסר קובץ. חלץ את כל ה-ZIP והשאר את הסקריפטים ואת runtime יחד.'
        }
    }
    if ((Get-FileHash -LiteralPath $engine -Algorithm SHA256).Hash -ne $verifiedEngine) {
        throw 'קובץ המנוע אינו גרסת V4 שעבורה נבדק האשף.'
    }
    Write-Host 'תמר | כל שלב דורש אישור; הפלט הוא קבצים מקומיים בלבד.'
    $answer = Read-Host '[SelfTest] לבצע בדיקה מקומית ללא מונגו? כן/Y להמשך; Enter לעצירה'
    if ($null -eq $answer -or $answer.Trim() -notin @('Y','YES','כן')) {
        Write-Host 'נעצר לבקשתך. לא הופעל שלב.' -ForegroundColor Yellow
        exit 10
    }
    $session = Join-Path $env:TEMP ('TamarGuided-' + [guid]::NewGuid().ToString('N'))
    Write-Host ('SelfTest: ' + $session)
    & $engine -Stage SelfTest -OutputDirectory $session -PythonPath $python -ConsoleDetail Summary
    $testCode = $LASTEXITCODE
    if ($testCode -ne 0) { throw ('SelfTest נכשל. קוד: ' + $testCode) }
    $proof = Join-Path $session 'selftest-result.json'
    $report = Get-Content -Raw -LiteralPath $proof -Encoding UTF8 | ConvertFrom-Json
    if ($report.status -cne 'LOCAL_RUNTIME_AND_LOG_TESTS_PASSED' -or
        $report.exitCode -ne 0 -or $report.testsRun -ne 96 -or
        $report.failures -ne 0 -or $report.errors -ne 0 -or
        $report.databaseContacted -ne $false -or $report.synthetic -ne $true) {
        throw 'דוח SelfTest חסר או אינו מאשר שכל הבדיקות עברו.'
    }
    Write-Host 'SelfTest עבר: 96 בדיקות. לא נוצר חיבור למונגו.' -ForegroundColor Green
    $guidedFile = Join-Path $session 'guided-controller.py'
    $source = @'
# Guided stages. This source is embedded verbatim in the PS1 and its Word copy.
import ctypes
import getpass
import hashlib
import json
import os
import re
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

SELECTOR_MODE = sys.argv[4]
ENGINE_SHA = "d427f53d8570434d8dd682b060db5553c707c21617261d93fbb08cfd75495154"
ROLES = ["chats", "histories", "spaceworks"]

class GateError(Exception):
    pass

def require(ok, why):
    if not ok:
        raise GateError(why)

def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def local(value):
    raw = str(value)
    require(raw.strip() and not raw.startswith(("//", "\\\\")) and "://" not in raw,
            "יש לבחור נתיב מקומי.")
    p = Path(os.path.abspath(raw))
    for part in (p, *p.parents):
        require(not part.is_symlink() and not getattr(part, "is_junction", lambda: False)(),
                "קישור או junction אינם מותרים בנתיב העבודה.")
        if os.name == "nt" and part.exists():
            require(not (part.stat(follow_symlinks=False).st_file_attributes & 1024),
                    "נדרש נתיב מקומי ללא נקודות ניתוב.")
    if os.name == "nt":
        require(ctypes.windll.kernel32.GetDriveTypeW(p.anchor) in (2,3,6)
                and ":" not in str(p)[len(p.anchor):], "נדרש כונן מקומי.")
    return p

def separate(a, b):
    a, b = local(a), local(b)
    require(not a.is_relative_to(b) and not b.is_relative_to(a),
            "יש להפריד בין נתיבי הקלט, הקוד ותיקיית הריצה.")

def read(folder, name):
    p = local(folder / name)
    require(p.is_file(), "חסר דוח: " + str(p))
    with p.open(encoding="utf-8-sig") as f:
        r = json.load(f)
    require(isinstance(r, dict), "הדוח אינו תקין: " + str(p))
    return r

def expect(r, **wanted):
    for k, v in wanted.items():
        require(type(r.get(k)) is type(v) and r[k] == v,
                "תוצאת השלב אינה תואמת לדרישה: " + k)

def names(folder, summary, is_new=False):
    if is_new:
        config = read(folder, "config.used.json")
        expect(config["databaseSelector"], mode=SELECTOR_MODE, value="-3")
        require(config["collectionRoles"] == ROLES, "תחולת האוספים שונה.")
    cap = read(folder, "capture.json")
    expect(cap["scope"]["databaseSelector"], mode=SELECTOR_MODE, value="-3")
    require(cap["scope"]["collectionRoles"] == ROLES, "תחולת הייצוא הקיים אינה תואמת.")
    found = []
    for db in cap["databases"]:
        name = db["name"]
        require(isinstance(name, str) and ("-3" in name if SELECTOR_MODE == "contains" else name.endswith("-3"))
                and not any(ord(c) < 32 for c in name), "המסד מחוץ למסנן שנבחר.")
        found.append(name)
        cols = db["collections"]
        require(sorted(x["role"] for x in cols) == ROLES and
                all(x["name"].casefold() == x["role"] for x in cols),
                "רשימת האוספים אינה זו שאושרה.")
    require(found and len(found) == len(set(found)) == summary["databasesSelected"],
            "רשימת המסדים ריקה, כפולה או שונה מהסיכום.")
    return sorted(found)

def exported(folder, is_new=False):
    r = read(folder, "summary.json")
    expect(r, stage="Export", captureComplete=True, exportedCollectionsComplete=True,
           readOnly=True, sourceWriteCommands=0, targetDatabaseContacted=False)
    if is_new:
        expect(r, status="EXPORT_COMPLETE_NEEDS_MAPPING", exitCode=2)
    expect(read(folder, "run-state.json"), stage="Export", state="SEALED")
    return r, names(folder, r, is_new)

def audits(folder):
    return {p.name for p in folder.parent.iterdir() if
            p.name.startswith(folder.name + ".audit-") and p.is_dir()}

def converted(folder):
    r = read(folder, "summary.json")
    expect(r, stage="Convert", status="EXPORT_FILES_CONVERTED_PENDING_REHEARSAL",
           exitCode=2, conversionComplete=True, captureComplete=True, databaseContacted=False,
           targetDatabaseContacted=False, migrationReady=False)
    require((folder/"target").is_dir() and type(r.get("targetDocumentsCreatedInFiles")) is int
            and r["targetDocumentsCreatedInFiles"] > 0, "אין קובצי יעד מאומתים להמשך.")
    return r

def main_flow(api, root, mode, capture=None, decisions=None, server=None, result=None):
    require(mode in ("new", "existing", "review", "verify"), "מסלול לא מוכר.")
    root = local(root)
    for p in (capture, decisions, server, result):
        if p is not None:
            separate(root, p)
    def ask(key, desc):
        yes = api.confirm(key, desc)
        api.journal("approved" if yes else "stopped", key)
        return yes
    def run(stage, out, ok, **kw):
        if stage != "Verify":
            require(not out.exists(), "תיקיית השלב כבר קיימת: " + str(out))
        api.emit("תיקיית השלב: " + str(out))
        label = "ReviewedPlan" if stage == "Plan" and kw.get("decisions") is not None else stage
        api.journal("started", label)
        rc = api.run(stage, out, **kw)
        api.journal("engine-exited", label, rc)
        require(rc in ok, f"{stage}: קוד {rc}. אין המשך. עיין בלוג audit הסמוך.")
        return rc

    if mode == "new":
        inspected, capture = root/"Inspect", root/"Export"
        if not ask("Inspect", "חיבור לקריאה לישן, בדיקת מסדים לפי המסנן המפורש -3 וספירות"):
            return 10
        secret = api.uri()
        try:
            run("Inspect", inspected, {0}, uri=secret)
            r = read(inspected, "summary.json")
            expect(r, stage="Inspect", status="READ_ONLY_SCOPE_INSPECTED", exitCode=0,
                   metadataInspectionComplete=True, readOnly=True, sourceWriteCommands=0)
            selected = names(inspected, r, True)
            api.emit("מסדים שנמצאו — בדוק לפני הייצוא:")
            for name in selected:
                api.emit("  " + name)
            if not ask("Export", "ייצוא כל מסדי המקור לפי המסנן המפורש -3. עברת על הרשימה?"):
                return 10
            run("Export", capture, {2}, uri=secret)
        finally:
            secret = None
        r, actual = exported(capture, True)
        require(actual == selected, "רשימת המסדים השתנתה מאז האישור. הייצוא נשמר לבדיקה; אין המשך.")
        api.emit("מסמכי מקור שנשמרו: " + str(r["sourceDocumentsPreserved"]))
        api.emit("אפשר להמשיך בעתיד מתיקיית Export זו: " + str(capture))

    if mode in ("new", "existing", "review"):
        require(capture is not None, "בחר תיקיית Export מלאה.")
        capture = local(capture)
        exported(capture)
        if mode != "review":
            if not ask("Plan", "ניתוח מקומי של הייצוא. אין חיבור למונגו"):
                return 10
            first = root/"Plan"
            run("Plan", first, {2}, capture=capture)
            r = read(first, "plan-summary.json")
            expect(r, status="PLAN_NEEDS_DECISIONS_OR_TARGET", canAttemptConversion=False,
                   decisionsSupplied=False, exitCode=2, databaseContacted=False)
            require((first/"structure.share.json").is_file(), "דוח המבנה חסר.")
            api.emit("דוח המבנה לשיתוף בהתאם למדיניות: " + str(first/"structure.share.json"))
            api.emit("תבנית החלטות לעבודה מקומית: " + str(first/"decisions.template.ejson"))
            if decisions is None or server is None:
                pair = api.next_inputs() if hasattr(api, "next_inputs") else None
                if not pair:
                    api.journal("awaiting-decisions", "Plan", 2)
                    return 2
                decisions, server = pair
        require(decisions is not None and server is not None, "נדרשים החלטות וקוד השרת החדש.")
        decisions, server = local(decisions), local(server)
        require(decisions.is_file() and (server/"src").is_dir(),
                "בחר קובץ החלטות מלא ותיקיית שרת המכילה src.")
        separate(root, decisions)
        separate(root, server)
        separate(capture, decisions)
        args = dict(capture=capture, decisions=decisions, server=server)
        if not ask("ReviewedPlan", "בדיקת ההחלטות מול הייצוא וקוד השרת החדש"):
            return 10
        reviewed = root/"ReviewedPlan"
        rc = run("Plan", reviewed, {0, 2}, **args)
        r = read(reviewed, "plan-summary.json")
        if rc == 2:
            expect(r, status="PLAN_NEEDS_DECISIONS_OR_TARGET", canAttemptConversion=False,
                   databaseContacted=False, exitCode=2)
            api.emit("המיפוי עדיין חסום: " + str(reviewed/"plan-summary.json"))
            return 2
        expect(r, status="PLAN_READY_FOR_CONVERT", exitCode=0, canAttemptConversion=True,
               decisionsSupplied=True, targetCodeMatches=True, blockingCount=0, databaseContacted=False)
        pin, decision_pin = r["sourceManifestSha256"], r["decisionsSha256"]
        map_pin = sha(reviewed/"mapping.proposal.ejson")
        result = root/"Converted"
        if not ask("Convert", "המיפוי עבר את הבדיקות. ליצור קובצי יעד מקומיים?"):
            return 10
        require(pin == sha(capture/"manifest.json") and decision_pin == sha(decisions),
                "הייצוא או ההחלטות השתנו מאז האישור. נדרשת בדיקה חדשה.")
        require(sha(reviewed/"mapping.proposal.ejson") == map_pin,
                "הצעת המיפוי השתנתה מאז הבדיקה. נדרשת בדיקה חדשה.")
        before_convert = audits(result)
        run("Convert", result, {2}, **args)
        after_convert = audits(result) - before_convert
        require(len(after_convert) == 1, "לא זוהה audit יחיד של ההמרה.")
        audit_root = result.parent / after_convert.pop()
        latest = read(audit_root, "result.json")
        if latest.get("status") == "CONVERSION_BLOCKED_NEEDS_MAPPING_OR_TARGET":
            api.emit("ההמרה נחסמה: " + str(audit_root/"planning"/"plan-summary.json"))
            return 2
        check = read(audit_root/"planning","plan-summary.json")
        expect(check, canAttemptConversion=True, sourceManifestSha256=pin, decisionsSha256=decision_pin)
        require(sha(result/"mapping.used.ejson") == map_pin,
                "המיפוי שהופעל שונה מהמיפוי שאושר. אין להמשיך עם הפלט.")
        converted(result)
        api.emit("הקבצים נכתבו. השלב הבא יבדוק אותם מקומית.")

    require(result is not None, "בחר תיקיית תוצאה מלאה של Convert.")
    result = local(result)
    stored = converted(result)
    if not ask("Verify", "אימות חתימות, ספירות וקשרים בקובצי היעד המקומיים"):
        return 10
    before = audits(result)
    run("Verify", result, {0})
    new = audits(result) - before
    require(len(new) == 1, "לא נמצא דוח אימות יחיד וחדש מההרצה הנוכחית.")
    receipt = read(result.parent/new.pop(), "result.json")
    expect(receipt, status="LOCAL_EXPORT_FILES_VERIFIED", runId=read(result,"manifest.json")["runId"],
           sourceCaptureComplete=True, engineMatches=True, databaseContacted=False, migrationReady=False)
    expect(receipt["targetVerification"], status="SUPPORTED_TARGET_GRAPH_AND_BYTES_VERIFIED",
           targetDocumentsVerified=stored["targetDocumentsCreatedInFiles"], targetCompatibilityProven=False)
    api.journal("local-files-verified", "Verify", 0)
    api.emit("האימות המקומי עבר. תיקיית קובצי היעד: " + str(result/"target"))
    api.emit("לא בוצע ייבוא לתמר החדש.")
    return 0

def approved(value):
    return value.strip().casefold() in ("כן", "y", "yes")

def typed_path(prompt, default=None):
    s = input(prompt + (f" [{default}]" if default else "") + ": ").strip()
    if len(s) >= 2 and s[0] == s[-1] == '"':
        s = s[1:-1]
    require(s or default, "לא הוזן נתיב.")
    return local(s or default)

class Console:
    def __init__(self, engine, host, session):
        self.engine, self.host = engine, host
        self.log = session/"guided-events.jsonl"
        with self.log.open("x", encoding="utf-8") as f:
            f.write(json.dumps({"event":"bootstrap-selftest-verified","code":0})+"\n")
    def emit(self, msg):
        print(msg, flush=True)
    def journal(self, event, stage, code=None):
        record = {"timeUTC":datetime.now(timezone.utc).isoformat(), "event":event,
                  "stage":stage, "code":code}
        with self.log.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record)+"\n")
            f.flush()
            os.fsync(f.fileno())
    def confirm(self, stage, desc):
        return approved(input(f"\n[{stage}] {desc}\nלהמשיך? הקלד כן או Y. כל תשובה אחרת עוצרת: "))
    def uri(self):
        require(sys.stdin.isatty(), "נדרש חלון אינטראקטיבי להזנת URI מוסתר.")
        value = getpass.getpass("OLD MongoDB read-only URI (hidden): ")
        require(value.startswith(("mongodb://","mongodb+srv://")), "מחרוזת החיבור אינה תקינה.")
        return value
    def next_inputs(self):
        if not approved(input("כבר יש קובץ החלטות מלא וקוד השרת? כן/Y להמשך; Enter לשמירה ועצירה: ")):
            return None
        return self.review_paths()
    def review_paths(self):
        return (typed_path("נתיב לעותק החלטות מלא מחוץ לתיקיית הריצה"),
                typed_path("תיקיית קוד השרת החדש, המכילה src"))
    def run(self, stage, output, *, capture=None, decisions=None, server=None, uri=None):
        require(sha(self.engine) == ENGINE_SHA, "מנוע V4 שונה. יש לחלץ את החבילה המקורית מחדש.")
        cmd = [str(self.host), "-NoLogo", "-NoProfile", "-File", str(self.engine),
               "-Stage", stage, "-OutputDirectory", str(output), "-ConsoleDetail", "Summary"]
        for flag, p in (("-CaptureDirectory", capture), ("-DecisionsPath", decisions),
                        ("-TargetCodeDirectory", server)):
            if p is not None:
                cmd += [flag, str(p)]
        env = os.environ.copy()
        env.pop("TAMAR_SOURCE_URI", None)
        if stage in ("Inspect", "Export"):
            require(uri, "חסר URI למקור.")
            env["TAMAR_SOURCE_URI"] = uri
            cmd += ["-DatabaseSelectorMode", SELECTOR_MODE, "-DatabaseSelectorValue", "-3"]
        return subprocess.run(cmd, env=env, shell=False).returncode

def interactive(engine, host, session):
    api = Console(Path(engine), Path(host), Path(session))
    try:
        rc = drive(api, session)
    except (KeyboardInterrupt, EOFError):
        api.journal("interrupted", "Guided", 10)
        raise
    except Exception:
        api.journal("failed", "Guided", 3)
        raise
    api.journal("wizard-exited", "Guided", rc)
    return rc

def drive(api, session):
    api.emit("יומן שלבי האשף: " + str(api.log))
    api.emit("1. התחלה מהישן: בדיקת מסדים, ייצוא ותכנית ראשונה")
    api.emit("2. יש ייצוא מלא: הכנת תכנית ללא חיבור למונגו")
    api.emit("3. יש ייצוא, החלטות מלאות וקוד השרת: בדיקה, המרה ואימות")
    api.emit("4. יש תיקיית Converted: אימות קבצים בלבד")
    choice = input("בחר 1–4, או Enter ליציאה: ").strip()
    if choice not in ("1","2","3","4"):
        return 10
    mode = {"1":"new","2":"existing","3":"review","4":"verify"}[choice]
    capture = typed_path("תיקיית Export שמכילה manifest.json ו-source") if choice in ("2","3") else None
    decisions, server = api.review_paths() if choice == "3" else (None,None)
    result = typed_path("תיקיית Converted שמכילה summary.json ו-target") if choice == "4" else None
    run_label = "Run-" + datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:10]
    if choice == "4":
        root = Path(session)/run_label
    else:
        default = Path(os.environ["LOCALAPPDATA"])/"TamarGuided"
        base = typed_path("תיקיית בסיס מקומית עם מקום פנוי לפלט", default)
        require(not any((p/"manifest.json").is_file() or (p/"run-state.json").is_file()
                        for p in (base,*base.parents)), "אין לכתוב בתוך חבילת נתונים או ריצה קודמת.")
        root = base/run_label
        require(not root.exists(), "תיקיית הריצה קיימת.")
        api.emit("הפלט החדש יישמר תחת: " + str(root))
    rc = main_flow(api,root,mode,capture,decisions,server,result)
    if rc == 2:
        api.emit("ממתין להחלטות. אחרי השלמתן פתח שוב ובחר 3; אין צורך לייצא שוב.")
    return rc

if __name__ == "__main__":
    try:
        status = interactive(*sys.argv[1:4])
    except (KeyboardInterrupt, EOFError):
        status = 10
    except GateError as exc:
        print("ERROR: " + str(exc), flush=True)
        status = 3
    except Exception as exc:
        print("ERROR: " + type(exc).__name__ + " — הפעולה נעצרה. בדוק את נתיבי הפלט ואת הלוג של V4.")
        status = 3
    sys.exit(status)
'@
    [IO.File]::WriteAllText($guidedFile,$source,(New-Object System.Text.UTF8Encoding($false)))
    & $python -I -B -X utf8 $guidedFile $engine $hostExe $session $DatabaseSelectorMode
    $rc = $LASTEXITCODE
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    $rc = 3
} finally {
    if ($guidedFile -and (Test-Path -LiteralPath $guidedFile -PathType Leaf)) {
        try { [IO.File]::Delete($guidedFile) } catch { Write-Warning 'לא ניתן להסיר קוד זמני.' }
    }
}
if ($rc -eq 10) { Write-Host 'נעצר לבקשתך. קבצים שכבר הופקו נשארו במקומם.' -ForegroundColor Yellow }
if ($rc -eq 2) { Write-Host 'המיפוי ממתין להשלמה.' -ForegroundColor Yellow }
if ($rc -notin @(0,2,10)) { Write-Host 'האשף נעצר בגלל כשל; אין לעבור לשלב הבא.' -ForegroundColor Red }
exit $rc
