# IT-Zi — verification of the ordinary development instance

## Proven root cause and repair

The original Chrome administration screen at `http://127.0.0.1:5173/super-admin/organization` was reproduced with environment `6ac514426aa993ff96ce042e` (ראשית). The running backend was **stale**: PID **8160**, started at `2026-10-26T15:14:58Z`, had compiled the old route registry and service container, and its module attestation contained **zero IT-Zi modules**. The current files on disk already registered both the internal and external routes. This was not a missing environment, an authorization-filtered Intake record, or a legitimate unconfigured-state response.

The Vite `/api` proxy correctly targeted `http://127.0.0.1:4000`. The same paths returned the same generic `404 NOT_FOUND` directly on port 4000 and through port 5173. No route-prefix rewrite was needed. The evidence is [before HTTP probes](../artifacts/itzi-revalidation-20261026/http-before-unauthenticated.json), [before screenshot](../artifacts/itzi-revalidation-20261026/live-before.jpg), and [compiled module comparison](../artifacts/itzi-revalidation-20261026/runtime-compiled-comparison.json). The pre-restart full HTTP bodies were captured by explicitly unauthenticated probes; the authenticated browser failure was separately reproduced visually. They are not misrepresented as a DevTools HAR export.

After verifying the runtime manifest, executable command, parent ownership and creation times, the coordinator wrote the supervisor's documented stop file for PID **7636**. Its owned backend, local-auth bridge and Vite children shut down gracefully. `node scripts/dev-tamar.cjs` then started hidden under supervisor **31060**, with backend **35908**, Vite **30916** and local-auth **20616**. MongoDB service PID **5556** was not restarted. No user database was reset. `ITZI_ENABLED=false` was explicitly preserved for the new process; the local env file was previously unset, which also means disabled.

The new backend attestation contains eight IT-Zi modules. Its compiled route registry, service container, IT-Zi service and IT-Zi routes exactly match current disk SHA-256 values. In particular, `ItziService.js` is `88c100923489f2a1541462794081d1ec24f2e791508d873c77e383fded13ddf5`. See [restart](../artifacts/itzi-revalidation-20261026/normal-restart.json), [before process ownership](../artifacts/itzi-revalidation-20261026/normal-process-before.json), [after supervisor manifest](../artifacts/itzi-revalidation-20261026/supervisor-after.json), and the complete [after runtime attestation](../artifacts/itzi-revalidation-20261026/loaded-runtime-after.json).

## Actual browser HTTP responses after restart

A temporary development-only response observer in the Vite process recorded the exact method, loopback URL, status and JSON response for the relevant IT-Zi endpoints. It did not record Authorization headers, cookies, request bodies or unrelated responses. Its source and output are retained in the evidence folder. This observes the real HTTP responses used by the ordinary Chrome page, not mocks or an isolated replacement API. The observer was disabled after collection by removing its enable marker.

The full JSON bodies, timestamps and request IDs are in [normal HTTP evidence](../artifacts/itzi-revalidation-20261026/normal-browser-http.jsonl). All URLs below begin with `http://127.0.0.1:5173`.

| Method / path | Before | After | Meaning |
|---|---|---|---|
| GET `/api/itzi/environments/6ac514426aa993ff96ce042e/config` | 404 `NOT_FOUND` | 200 | `success:true`, `readiness:NOT_CONFIGURED`, null destination, version 0, pending/unresolved counts 0. |
| GET `/api/itzi/environments/6ac514426aa993ff96ce042e/unresolved?page=1&limit=10` | 404 `NOT_FOUND` | 200 | `items:[]`; pagination totalItems 0. This is a successful empty list. |
| GET `/api/itzi/rooms/6ac5160414b50fd2b4a6b360/availability` | 404 `NOT_FOUND` | 200 | `enabled:false`, `pendingCount:0`, authorized capabilities. The room has no configured destination. |
| GET `/api/integrations/itzi/v2/me/inquiries` without a credential | 404 `NOT_FOUND` | 503 `ITZI_DISABLED` | External feature remains disabled; the route exists. |
| GET original internal config without an access token | 404 `NOT_FOUND` | 401 `AUTHENTICATION_REQUIRED` | The internal route now exists and enforces authentication. |

The last two after-restart requests were explicit diagnostic probes, separately recorded in [unauthenticated after probes](../artifacts/itzi-revalidation-20261026/http-after-unauthenticated.json). They are expected failures, not browser defects. Internal routing is mounted independently of the external feature flag in `tamar-server/src/api/routes/index.js`.

The original environment panel was reloaded and returned to its initial environment after testing. It now visibly shows the real unconfigured state and a successful empty administrative queue:

![Original normal administration screen after repair](../artifacts/itzi-revalidation-20261026/live-after.jpg)

## Real UI save, database persistence and room navigation

Only newly created, explicitly labeled synthetic entities were changed:

| Entity | Name | ID |
|---|---|---|
| Environment | בדיקת IT-Zi סינתטית 2026-10-26 | `6adfc33069d94c990cb80e3a` |
| Sub-environment | בדיקת קליטה סינתטית | `6adfc34a69d94c990cb811c8` |
| Room | חדר IT-Zi סינתטי | `6adfc35369d94c990cb81493` |

All three were created through the existing administration UI. Although there was exactly one sub-environment and one room, neither Intake selector selected its value automatically. The coordinator explicitly selected both and clicked Save. The actual PUT `/api/itzi/environments/6adfc33069d94c990cb80e3a/config` returned 200 READY, version 1. Reloading, reselecting the synthetic environment, and a new browser tab using the existing authenticated session showed the saved destination and prepared fields again. This new-tab check is not described as a fresh login; independent verified-session login is covered by the isolated browser suite.

A read-only native Mongo client independently checked the newly provisioned database `tamar_env_בדיקת_it_zi_סינתטית_2026_10_26_6adfc330`: one READY route, version 1, the selected IDs, one settings document, exactly four distinct managed integration fields and template bindings, zero Tickets and zero Intake requests. It used no bootstrap, migration, seed or write call. The original environment still has no route document. See [read-only evidence](../artifacts/itzi-revalidation-20261026/normal-persistence.json) and its [reproduction script](../artifacts/itzi-revalidation-20261026/read-normal-persistence.cjs).

The configured room returned `200 enabled:true`, pendingCount 0, and the existing navigation displayed **קבלת בקשות**. Opening it loaded a real successful empty Intake list with search, state filter, sorting, selection and pagination controls. See [configuration after reload](../artifacts/itzi-revalidation-20261026/live-synthetic-config-after-reload.jpg) and [normal Intake page](../artifacts/itzi-revalidation-20261026/live-synthetic-intake.jpg). The captured normal admin/room Console error arrays were both empty: [console evidence](../artifacts/itzi-revalidation-20261026/live-browser-console.json).

The labeled synthetic environment, sub-environment and room remain available for review; no client credential was created and no external ingestion was enabled in the ordinary instance. The original business rooms, Tickets and destination settings were not edited. The empty synthetic environment contains no customer records.

## Scope and limits

| Scenario | Result | Evidence boundary |
|---|---|---|
| Original normal Chrome failure reproduced and resolved | PASS | Before screenshot/probes, compiled runtime proof, after screenshot and actual response bodies. |
| Correct proxy and current backend route registration | PASS | Same direct/proxied old response; new compiled hashes equal disk and mounted routes answer. |
| Internal management with external feature disabled | PASS | Config/unresolved 200; external 503 `ITZI_DISABLED`. |
| Explicit sole-room choice, save, persistence and prepared fields | PASS | Actual UI PUT, reload, independent read-only Mongo evidence. |
| Configured room Intake navigation and valid empty state | PASS | Ordinary Chrome page and room availability 200. |
| Unauthorized internal request | PASS | Actual no-token 401; role-specific denials are additionally tested in isolation. |
| Normal-instance real external ingest/approve/reject | NOT TESTED | Deliberately disabled in this instance. Full synthetic HTTP/browser/persistence workflow is verified in owned isolated replicas. |
| New normal-instance logout/login | NOT TESTED | Existing session was refreshed and reused. A new verified session is exercised in isolation. |
| Organizational identity provider and real IT-Zi workstation | NOT TESTED | Requires deployment configuration and the real external systems; local synthetic identity coverage is separate. |

The full scenario matrix, exact test commands and source digests are in [revalidation evidence](itzi-revalidation-evidence.md) and [frontend audit](itzi-frontend-revalidation-20261026.md). The concurrent SLA work confirmed by the user is preserved and explicitly distinguished from IT-Zi source changes.
