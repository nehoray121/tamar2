const path = require('node:path');
const { defineConfig } = require('@playwright/test');
const phase = process.env.TAMAR_TOOLBAR_PHASE || 'after';
if (!['before', 'after'].includes(phase)) throw Error('Invalid toolbar evidence phase');
process.env.TAMAR_EXCEL_OUTPUT = path.resolve(process.env.TAMAR_TOOLBAR_OUTPUT || `artifacts/dashboard-toolbar-20261014/${phase}`);
const base = require('./playwright.dashboard-excel.config.cjs');
module.exports = defineConfig({ ...base, testDir: './e2e/dashboard-toolbar' });
