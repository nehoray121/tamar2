// Plain node:test does not perform Vite's import.meta.env transformation.
import { register } from 'node:module';
register('./vite-test-loader.mjs', import.meta.url);
