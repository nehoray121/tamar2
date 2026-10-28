"""Signal only the established owned Linux process pinned by a pidfd."""
import json
import os
import signal
import sys

pid, expected_start, action = int(sys.argv[1]), sys.argv[2], sys.argv[3]
if pid <= 0 or not expected_start.isdecimal() or action not in ("SIGTERM", "SIGKILL"):
    raise ValueError("Invalid owned process signal request")

try:
    descriptor = os.pidfd_open(pid)
except ProcessLookupError:
    print(json.dumps({"pid": pid, "status": "ALREADY_EXITED"}))
    sys.exit(0)

try:
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8") as source:
            text = source.read()
    except FileNotFoundError:
        print(json.dumps({"pid": pid, "status": "ALREADY_EXITED"}))
        sys.exit(0)
    fields = text[text.rfind(")") + 1:].split()
    if fields[19] != expected_start:
        raise RuntimeError("Owned process start ticks changed; signal refused")
    try:
        signal.pidfd_send_signal(descriptor, getattr(signal, action))
        print(json.dumps({"pid": pid, "startTicks": expected_start, "status": "SIGNALLED_OWNED_PIDFD"}))
    except ProcessLookupError:
        print(json.dumps({"pid": pid, "status": "ALREADY_EXITED"}))
finally:
    os.close(descriptor)
