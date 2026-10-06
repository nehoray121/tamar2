# Room creation field contract

Run from the repository root on Windows with Chrome and MongoDB 8.3 installed:

```powershell
node e2e/room-creation-field-contract/run.cjs
```

The runner creates a fresh temporary MongoDB replica set on port 38913 and
starts the supported local-login service, backend and Vite on ports 38914–38916.
It refuses occupied ports and verifies the owned dbPath before seeding synthetic
data. It never uses the ordinary development MongoDB. The database name
`tamar_dev` is required by the local-login implementation, but belongs exclusively
to the fresh mongod process. Every invocation writes a new artifact directory.

`creation.spec.cjs` covers zero/one/non-contiguous selections, dependencies,
explicit unlink, source independence, cancellation, background refresh, choosing
from another source, protected checkboxes, failure/retry and double submission.
API payloads, raw settings definitions, direct DB reads and screenshots are
correlated by destination room ID. `ROOM_FIELDS_BASELINE=1` runs the original
13-field reproduction assertion and is intended only for the saved pre-fix code.
The browser cases also remove obsolete draft keys, publish real field values,
check fixed inquiry details, and verify the super-admin creation route.
Set `ROOM_FIELDS_FULL_SERVER=1` to run the entire server suite against the same
owned MongoDB process after the browser cases (the suite uses `tamar_test`).
Set `ROOM_FIELDS_SUITE=server` to run only the full server suite in a fresh
owned runtime.

Focused unit regressions:

```powershell
node --test tamar-server/tests/room-field-copy.unit.test.cjs tamar-server/tests/room-creation-field-contract.unit.test.cjs
node --test src/features/settings/__tests__/roomCreationFieldContract.test.js
```

The two `ROOM-FIELDS` cases in
`tamar-server/tests/organization-hierarchy-http.integration.test.js` additionally
verify invalid payloads and an injected post-insert copy failure inside a real
MongoDB transaction. Run them with `NODE_ENV=test` and `TEST_MONGODB_URI` pointing
to a fresh owned replica set; the existing test helper creates/drops `tamar_test`.
