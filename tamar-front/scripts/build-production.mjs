import { fileURLToPath } from 'node:url';
import { recordBuild } from './build-provenance.mjs';

// Both build commands use the same .env validation and address configuration.
const root = fileURLToPath(new URL('..', import.meta.url));
process.env.NODE_ENV = 'production';
const { build } = await import('vite');
await build({ root, mode: 'production' });
await recordBuild(root);
