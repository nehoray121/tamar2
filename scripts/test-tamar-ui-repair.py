"""Exercise the standalone repair in both installed PowerShell runtimes."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from datetime import datetime

root = Path(__file__).resolve().parents[1]
output = root / 'artifacts/tamar-ui-repair-20261101'
targets = json.loads((output / 'source-files.json').read_text())
results = []
digest = lambda b: hashlib.sha256(b).hexdigest()
normal = lambda b: b.decode('utf-8-sig').replace('\r\n', '\n')
script = root / 'Repair-Tamar-UI.ps1'
run_id = datetime.now().strftime('%H%M%S')

def snapshot(project):
    return {p: digest((project / p).read_bytes()) if (project / p).exists() else None for p in targets}

for executable in ['powershell.exe', 'pwsh.exe']:
    engine = shutil.which(executable)
    assert engine, executable
    project = output / ('copy-before-' + executable.removesuffix('.exe') + '-' + run_id)
    assert not project.exists(), f'Keep prior evidence intact: {project}'
    # Complete frontend source copy, excluding dependencies/builds and local
    # archives/secrets. Baseline snapshots restore every changed source file.
    for directory, dirs, files in os.walk(root / 'tamar-front'):
        dirs[:] = [d for d in dirs if d not in ['node_modules', '.git', 'artifacts', '.tamar-ui-backups'] and not d.startswith(('dist', '.vite'))]
        relative = Path(directory).relative_to(root)
        for name in files:
            if name.endswith(('.7z', '.zip', '.log', '.bak')) or name.startswith('.env'):
                continue
            dest = project / relative / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(Path(directory) / name, dest)
    shutil.copy2(root / 'package.json', project / 'package.json')
    for p in targets:
        shutil.copy2(output / 'before' / p, project / p)
    before = snapshot(project)
    unrelated = project / 'tamar-front/src/ui-repair-unrelated.txt'
    unrelated.write_text('שינוי מקומי שאינו חלק מהתיקון\n', encoding='utf-8')
    def invoke(label, extra=None, expected=0, direct=False):
        proc = subprocess.run([engine, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(script), '-TamarPath', str(project / 'tamar-front' if direct else project), *(extra or [])], capture_output=True)
        (output / f'{executable}-{label}.log').write_bytes(proc.stdout + proc.stderr)
        assert proc.returncode == expected, (label, proc.returncode, proc.stdout.decode(errors='replace'), proc.stderr.decode(errors='replace'))
        results.append({'engine': executable, 'check': label, 'exitCode': proc.returncode, 'passed': True})

    invoke('apply')
    for p in targets:
        assert normal((project / p).read_bytes()) == normal((root / p).read_bytes()), p
    after = snapshot(project)
    backup_dirs = list((project / 'tamar-front/.tamar-ui-backups').iterdir())
    assert len(backup_dirs) == 1
    backup = backup_dirs[0]
    for p in targets:
        saved = backup / 'files' / p.removeprefix('tamar-front/')
        assert digest(saved.read_bytes()) == before[p]
    invoke('repeat-direct-front', direct=True)
    assert snapshot(project) == after
    assert len(list((project / 'tamar-front/.tamar-ui-backups').iterdir())) == 1
    # A restore must refuse to discard edits made after repair.
    last = project / targets[-1]
    good = last.read_bytes(); last.write_bytes(good + b'\n// unrelated later edit\n')
    changed = snapshot(project)
    invoke('restore-refuses-new-edit', ['-RestoreFrom', str(backup)], expected=1)
    assert snapshot(project) == changed
    last.write_bytes(good)
    invoke('restore', ['-RestoreFrom', str(backup)])
    assert snapshot(project) == before
    invoke('restore-repeat', ['-RestoreFrom', str(backup)])
    assert snapshot(project) == before
    # Put the conflict in the final entry, ensuring no earlier file is patched.
    good = last.read_bytes(); last.write_bytes(good + b'\n// unknown version\n')
    conflicted = snapshot(project)
    invoke('preflight-mismatch', expected=1)
    assert snapshot(project) == conflicted
    assert len(list((project / 'tamar-front/.tamar-ui-backups').iterdir())) == 1
    last.unlink()
    missing = snapshot(project)
    invoke('preflight-missing', expected=1)
    assert snapshot(project) == missing
    last.write_bytes(good)
    # Mixed repaired/original files are handled without repeating any content.
    shutil.copy2(root / targets[0], project / targets[0])
    invoke('partial-repair')
    for p in targets:
        assert normal((project / p).read_bytes()) == normal((root / p).read_bytes())
    assert unrelated.read_text(encoding='utf-8') == 'שינוי מקומי שאינו חלק מהתיקון\n'
    print(f'PASS {executable}: apply, hashes, backup, repeat, restore, conflicts, missing and mixed files')

(output / 'powershell-results.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
