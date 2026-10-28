# Tamar frontend

This directory is the independent React/Vite package. Run all commands here:

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

Build output is `dist/`. Application source, CSS and assets are in `src/`.
Frontend-only tests are under `src/**/__tests__` and `tests/`.
The test runner covers both directories. Some architecture tests also inspect the sibling backend and shared documentation.

The backend is `../tamar-server`; shared scripts and Playwright suites are at the project root.
Use `npm run dev:tamar` from that root for the combined local system and authentication service.
Vite proxies `/api` and `/socket.io` to `http://127.0.0.1:4000`, or the process environment's `VITE_API_PROXY_TARGET`.

Vite environment files belong here. Never store secrets in `VITE_*` values.
`npm run build:production` validates the production origins before building; see `../docs/production-deployment.md`.
