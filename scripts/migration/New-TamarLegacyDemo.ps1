#Requires -Version 5.1
<#
.SYNOPSIS
    Create a small synthetic legacy Tamar database on the local MongoDB server.
.EXAMPLE
    .\New-TamarLegacyDemo.ps1
.EXAMPLE
    .\New-TamarLegacyDemo.ps1 -Port 27018 -MongoUser demoWriter -AuthDatabase admin
.EXAMPLE
    .\New-TamarLegacyDemo.ps1 -DemoTag second
.NOTES
    Put beside the extracted Tamar V4 runtime or use -PythonPath for Python 3.9+
    with PyMongo 4.x. Requires an already running local MongoDB server.
    Writes only under TamarLegacyDemo[-tag]-3. An exact rerun verifies existing
    data; a partial or different database is left in place. Use a fresh tag to
    repeat an interrupted exercise. This file has a UTF-8 BOM for PowerShell 5.1.
#>
[CmdletBinding(SupportsShouldProcess=$true)]
param(
    [ValidateRange(1, 65535)][int]$Port = 27017,
    [ValidatePattern('\A[A-Za-z0-9]{1,20}\z')][string]$DemoTag,
    [string]$MongoUser,
    [ValidateNotNullOrEmpty()][string]$AuthDatabase = 'admin',
    [string]$PythonPath,
    [string]$LogDirectory = (Join-Path $PSScriptRoot 'demo-logs')
)
$ErrorActionPreference = 'Stop'
$database = if ($DemoTag) { "TamarLegacyDemo-$DemoTag-3" } else { 'TamarLegacyDemo-3' }
if (-not $PSCmdlet.ShouldProcess("127.0.0.1:$Port/$database", 'Create and verify legacy Tamar demo data')) { return }

function Resolve-DemoPython {
    if ($PythonPath) {
        $item = Get-Item -LiteralPath $PythonPath -ErrorAction Stop
        if ($item.PSIsContainer) { throw 'PythonPath must point to python.exe.' }
        return $item.FullName
    }
    foreach ($relative in @('runtime\python\python.exe', '.venv\Scripts\python.exe', 'venv\Scripts\python.exe')) {
        $path = Join-Path $PSScriptRoot $relative
        if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
    }
    $command = Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($command) { return $command.Source }
    throw 'Place this PS1 beside the extracted V4 runtime folder, or supply -PythonPath with Python and PyMongo.'
}

$engine = @'
import ipaddress
import json
import re
import socket
import sys
from datetime import datetime, timedelta, timezone

from bson import BSON, ObjectId
from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError
from pymongo.uri_parser import parse_host


def build_fixture():
    # Fixed synthetic identifiers and UTC dates keep repeat runs comparable.
    def oid(number):
        return ObjectId("67600000de00000000" + format(number, "06x"))

    environment = "תמר תרגול מקומי"
    sub = "שירותי הדגמה"
    established = datetime(2025, 1, 1, 7, 0, tzinfo=timezone.utc)
    day_one = datetime(2025, 2, 3, 8, 0, tzinfo=timezone.utc)
    room_names = ["מוקד ציוד", "מוקד תחזוקה"]
    user = "00007"
    priorities = ["גבוהה", "בינונית", "נמוכה"]
    field_specs = [
        ("נושא", "text", []), ("תיאור", "text", []),
        ("דחיפות", "select", priorities), ("גורם מטפל", "text", []),
        ("סיכום טיפול", "text", []),
    ]
    workspace = {"_id": oid(1), "spaceWork": environment, "subSpaceWorks": [sub],
                 "rooms": {}, "linkedUnit": "יחידת הדגמה", "created_at": established,
                 "description": "סביבה לתרגול המרה מקומית"}
    histories, chats = [], []
    for i, room in enumerate(room_names):
        fields = [
            {"_id": oid(100 + 10 * i + j), "label": label, "placeholder": "",
             "type": field_type, "options": list(options), "require": j == 0,
             "disable": False}
            for j, (label, field_type, options) in enumerate(field_specs)
        ]
        workspace["rooms"][room] = {
            "_id": oid(10 + i), "inputs": fields, "reportId": 3,
            "history": oid(20 + i), "muteSound": True,
            "description": "חדר הדגמה מקומי", "created_at": established,
        }
        histories.append({
            "_id": oid(20 + i), "spaceWork": environment, "subSpaceWork": sub,
            "room": room, "reports": {}, "closeReports": {}, "deletedHistory": [],
            "recivedReports": [], "forwardReports": [], "exceptionSLA": [],
        })

    # Room, start offset (hours), subject, description, priority, optional resolution.
    cases = [
        (0, 0, "המדפסת בעמדת ההדגמה מושהית", "מסמך הבדיקה ממתין בתור ההדפסה.", "בינונית", None),
        (0, 2, "מסך התצוגה מהבהב", "מדי כמה דקות מופיע הבהוב במסך הבדיקה.", "נמוכה", None),
        (1, 24, "חיווי הטמפרטורה חסר", "צג החיישן בחדר ההדגמה מציג קו במקום מספר.", "גבוהה", None),
        (1, 48, "מנורת שולחן ההדגמה כבתה", "המנורה בעמדת התרגול לא נדלקה.", "נמוכה",
         "הוחלפה הנורה ונבדקה התאורה בעמדת התרגול."),
    ]
    for i, (room_index, hours, subject, description, priority, resolution) in enumerate(cases):
        room = room_names[room_index]
        opened = day_one + timedelta(hours=hours)
        closed = opened + timedelta(hours=2) if resolution else None
        values = [("נושא", subject), ("תיאור", description), ("דחיפות", priority), ("גורם מטפל", room)]
        if resolution:
            values.append(("סיכום טיפול", resolution))
        chat_id = oid(40 + i)
        ticket = {
            "_id": oid(30 + i), "reportId": f"{int(opened.timestamp()) * 1000}-DTT-{i + 1:04d}",
            "problemTimeStart": opened, "problemTimeEnd": closed, "userOpenId": user,
            "userOpenName": "מפעיל הדגמה", "customerName": "לקוח תרגול", "reportOpen": closed is None,
            "deleteAt": None, "inputs": [{"name": label, "value": value} for label, value in values],
            "selectedUsers": [], "chatId": chat_id,
        }
        bucket = histories[room_index]["closeReports" if closed else "reports"]
        bucket.setdefault(opened.strftime("%d/%m/%Y"), []).append(ticket)
        messages = [
            {"_id": oid(50 + 2 * i), "createdAt": opened + timedelta(minutes=1),
             "author": {"directoryId": user}, "content": description, "replayMasseges": []},
            {"_id": oid(51 + 2 * i), "createdAt": closed or opened + timedelta(minutes=7),
             "author": {"directoryId": "00008"}, "content": resolution or "הפנייה התקבלה לבדיקה.",
             "replayMasseges": []},
        ]
        chats.append({"_id": chat_id, "spaceWork": environment, "subSpaceWork": sub,
                      "room": room, "masseges": messages})
    return {"spaceworks": [workspace], "histories": histories, "chats": chats}


class DemoError(Exception):
    pass


def known_member(endpoint):
    hostname, _ = parse_host(endpoint)
    hostname = hostname.casefold().rstrip(".")
    if hostname == "localhost" or hostname in {
            socket.gethostname().casefold().rstrip("."), socket.getfqdn().casefold().rstrip(".")}:
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


def check_local_server(client):
    try:
        hello = client.admin.command("hello")
    except OperationFailure as exc:
        if exc.code != 59:
            raise
        hello = client.admin.command("isMaster")
    if hello.get("msg") == "isdbgrid":
        raise DemoError("Use a local mongod, not a sharded-cluster router.")
    if not hello.get("isWritablePrimary", hello.get("ismaster", False)):
        raise DemoError("The selected local port does not lead to a writable MongoDB primary.")
    if hello.get("setName"):
        members = hello.get("hosts", []) + hello.get("passives", []) + hello.get("arbiters", [])
        if not members or not all(known_member(member) for member in members):
            raise DemoError("Replica set advertises other machines. Use an isolated local MongoDB.")


def tickets(history):
    for bucket in ("reports", "closeReports"):
        for day, entries in history.get(bucket, {}).items():
            for ticket in entries:
                yield bucket, day, ticket


def log_doc(emit, event, name, document):
    emit(event, collection=name, id=str(document["_id"]))
    if name.lower() == "histories":
        for bucket, day, ticket in tickets(document):
            emit("TICKET_" + event, collection=name, history=str(document["_id"]), bucket=bucket, day=day,
                 id=str(ticket["_id"]), report=ticket["reportId"],
                 status="OPEN" if ticket["reportOpen"] else "CLOSED")
    if name.lower() == "chats":
        for message in document["masseges"]:
            emit("MESSAGE_" + event, collection=name, chat=str(document["_id"]),
                 id=str(message["_id"]))


def wire_form(doc):
    # MongoDB places the root _id first when storing a new document.
    return BSON.encode({"_id": doc["_id"], **doc})


def verify(db, fixture, emit):
    actual_names = set(db.list_collection_names())
    if actual_names != set(fixture):
        raise DemoError("Collection set differs. Expected: " + ", ".join(sorted(fixture)) +
                        ". Found: " + (", ".join(sorted(actual_names)) or "(none)") + ".")
    for spec in db.list_collections():
        if spec.get("type") != "collection":
            raise DemoError("Expected a stored collection: " + spec["name"])
    for name, expected in fixture.items():
        expected_by_id = {doc["_id"]: doc for doc in expected}
        found = set()
        # Stop quickly even if the operator points at a populated database.
        for doc in db[name].find({}).limit(len(expected) + 1):
            key = doc["_id"]
            if not isinstance(key, ObjectId) or key not in expected_by_id:
                raise DemoError("Unexpected document in " + name + " (foreign to this demo).")
            if wire_form(doc) != wire_form(expected_by_id[key]):
                raise DemoError("Document differs in fields, values or BSON types: " + name + " / " + str(key))
            found.add(key)
            log_doc(emit, "VERIFIED", name, expected_by_id[key])
        missing = expected_by_id.keys() - found
        if missing:
            raise DemoError("Missing demo document(s) in " + name + ": " + ", ".join(sorted(map(str, missing))))
    if set(db.list_collection_names()) != set(fixture):
        raise DemoError("Collection set changed during verification.")


def seed_database(db, fixture, emit):
    # Existing namespaces are read-only in this tool, including interrupted seeds.
    if db.list_collection_names():
        emit("CHECK_EXISTING")
        verify(db, fixture, emit)
        return "ALREADY_VERIFIED"
    # Check each namespace again before creating it. insert_one never replaces a duplicate _id.
    for name, records in fixture.items():
        emit("CREATE_COLLECTION", collection=name)
        db.create_collection(name)
        for document in records:
            try:
                db[name].insert_one(document)
            except PyMongoError as exc:
                fields = {"collection": name, "id": str(document["_id"]), "cause": type(exc).__name__}
                if name.lower() == "histories":
                    fields["reportsInDocument"] = ",".join(str(t["reportId"]) for _, _, t in tickets(document))
                if name.lower() == "chats":
                    fields["messagesInDocument"] = ",".join(str(m["_id"]) for m in document["masseges"])
                emit("DOCUMENT_WRITE_UNCONFIRMED", level="ERROR", **fields)
                raise
            log_doc(emit, "INSERTED", name, document)
    verify(db, fixture, emit)
    return "CREATED_AND_VERIFIED"


def run(cfg, emit):
    name = cfg["database"]
    if not re.fullmatch(r"TamarLegacyDemo(?:-[A-Za-z0-9]{1,20})?-3", name):
        raise DemoError("Invalid demo database name.")
    port = cfg["port"]
    if type(port) is not int or not 1 <= port <= 65535:
        raise DemoError("Invalid port.")
    options = {}
    if cfg.get("user"):
        options.update(username=cfg["user"], password=cfg["password"], authSource=cfg["authDb"])
    emit("CONNECT", host="127.0.0.1", port=port, database=name)
    with MongoClient("127.0.0.1", port, directConnection=True, retryWrites=False,
                     appname="TamarLegacyDemoSeed", serverSelectionTimeoutMS=5500,
                     connectTimeoutMS=5500, socketTimeoutMS=30000,
                     w="majority", wTimeoutMS=15000, **options) as client:
        check_local_server(client)
        fixture = build_fixture()
        outcome = seed_database(client[name], fixture, emit)
        counts = {key: len(rows) for key, rows in fixture.items()}
        hist = next(rows for key, rows in fixture.items() if key.lower() == "histories")
        reports = [report for history in hist for _, _, report in tickets(history)]
        emit(outcome, database=name, collections=counts, tickets=len(reports),
             open=sum(t["reportOpen"] is True for t in reports),
             closed=sum(t["reportOpen"] is False for t in reports))


def main():
    cfg = json.load(sys.stdin)
    with open(cfg["logPath"], "x", encoding="utf-8") as log:
        def emit(event, level="INFO", **fields):
            row = {"utc": datetime.now(timezone.utc).isoformat(), "level": level, "event": event, **fields}
            log.write(json.dumps(row, ensure_ascii=False) + "\n")
            log.flush()
            print(json.dumps(row, ensure_ascii=True), flush=True)
        try:
            run(cfg, emit)
            return 0
        except DemoError as exc:
            emit("STOPPED", level="ERROR", detail=str(exc))
        except OperationFailure as exc:
            emit("MONGO_ERROR", level="ERROR", code=exc.code, cause=type(exc).__name__,
                 detail=str((exc.details or {}).get("codeName", "MongoDB rejected the command.")))
        except PyMongoError as exc:
            emit("CONNECTION_OR_WRITE_ERROR", level="ERROR", cause=type(exc).__name__,
                 detail="Check the local MongoDB service, port, login and write permission. Check the log for the last operation.")
        except Exception as exc:
            emit("FAILED", level="ERROR", cause=type(exc).__name__, detail=str(exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
'@

$tempFile = $null
$credential = $null
$request = $null
$resultCode = 1
$runLock = $null
$ownsLock = $false
try {
    $lockName = 'Local\TamarLegacySeed-' + $Port + '-' + $database.ToLowerInvariant()
    $runLock = [Threading.Mutex]::new($false, $lockName)
    try {
        $ownsLock = $runLock.WaitOne(0)
    } catch [Threading.AbandonedMutexException] {
        $ownsLock = $true
    }
    if (-not $ownsLock) { throw "Another demo seed for $database is running in this Windows session." }
    $python = Resolve-DemoPython
    $versionProbe = 'import sys, pymongo; print(sys.version.split()[0], pymongo.version); sys.exit(0 if sys.version_info >= (3, 9) and pymongo.version_tuple[0] == 4 else 1)'
    $versions = & $python -c $versionProbe
    if ($LASTEXITCODE -ne 0) {
        throw 'Python 3.9+ and PyMongo 4.x are required. Put this PS1 beside the runtime folder from Tamar V4 or specify -PythonPath.'
    }
    $logRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($LogDirectory)
    [void][IO.Directory]::CreateDirectory($logRoot)
    $runId = [guid]::NewGuid().ToString('N')
    $logFile = Join-Path $logRoot ("seed-{0}-{1}.jsonl" -f (Get-Date -Format yyyyMMdd-HHmmss), $runId)
    Write-Host "Python / PyMongo: $versions"
    Write-Host "Demo target: 127.0.0.1:$Port/$database"
    Write-Host "Log: $logFile"
    $request = @{
        database = $database
        port = $Port
        logPath = $logFile
    }
    if ($MongoUser) {
        $secure = Read-Host "MongoDB password for $MongoUser" -AsSecureString
        $credential = New-Object System.Management.Automation.PSCredential($MongoUser, $secure)
        $request.user = $MongoUser
        $request.authDb = $AuthDatabase
        $request.password = $credential.GetNetworkCredential().Password
    }
    # Only the fixed program is written to disk. Send configuration by UTF-8 stdin.
    $tempFile = [IO.Path]::GetTempFileName()
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText($tempFile, $engine, $utf8)
    $OutputEncoding = $utf8
    $request | ConvertTo-Json -Depth 3 -Compress | & $python -X utf8 -u $tempFile | ForEach-Object {
        $entry = $_ | ConvertFrom-Json -ErrorAction Stop
        $color = if ($entry.level -eq 'ERROR') { 'Red' } elseif ($entry.event -in @('CREATED_AND_VERIFIED','ALREADY_VERIFIED')) { 'Green' } else { 'Gray' }
        $parts = foreach ($p in $entry.PSObject.Properties) {
            if ($p.Name -notin @('utc','level','event')) {
                $v = if ($p.Value -is [System.Management.Automation.PSCustomObject]) { ConvertTo-Json $p.Value -Compress } else { $p.Value }
                '{0}={1}' -f $p.Name, $v
            }
        }
        Write-Host ('[{0}] {1} {2}' -f $entry.level, $entry.event, ($parts -join ' ')) -ForegroundColor $color
    }
    $resultCode = $LASTEXITCODE
} catch {
    Write-Host ("[ERROR] " + $_.Exception.Message) -ForegroundColor Red
    $resultCode = 1
} finally {
    if ($ownsLock) { $runLock.ReleaseMutex() }
    if ($runLock) { $runLock.Dispose() }
    if ($request) { $request.Remove('password') }
    if ($credential) { $secure.Dispose() }
    if ($tempFile -and [IO.File]::Exists($tempFile)) { [IO.File]::Delete($tempFile) }
}
exit $resultCode
