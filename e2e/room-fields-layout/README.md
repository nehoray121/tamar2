# Room Fields layout verification

Run from the repository root with Chrome and MongoDB 8.3 installed:

```powershell
node e2e/room-fields-layout/run.cjs
```

This reuses the owned replica-set/local-login runtime from the room creation
contract checks. It refuses occupied ports, uses synthetic data, preserves
existing evidence and stops only its own processes. Every invocation records
the current working sources before running the five browser cases.

Coverage: six viewport sizes (1920, 1600, 1366, 1280, 1024 and 390), light/dark,
long hierarchy labels and option text, all hierarchy dropdowns, exact picker
width, hover/selected/focus states, Tab/arrow/Enter/Escape, real hierarchy changes,
empty rooms, per-room drafts, submission values, and a touch context at 390×844.
The shared Settings preview is also checked for unchanged native presentation.
Long labels are a presentation fixture on isolated hierarchy API responses;
selection IDs and real hierarchy behavior remain unchanged.

The initial before/after acceptance was captured against the same owned runtime
in `artifacts/room-fields-layout/20261004T100126855Z`. Its `before-source` files
are evidence only; do not restore them over current manual CSS.
