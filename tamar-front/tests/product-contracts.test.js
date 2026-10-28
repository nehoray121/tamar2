import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isOwnMessage, senderHue } from '../src/features/tickets/chat/domain/senderPresentation.js';
const read = file => fs.readFileSync(new URL('../'+file, import.meta.url),'utf8');
test('R03 explicit product change: reviewer entry is hierarchy management, never room sidebar',()=>{
 const shell=read('src/components/layout/AppShell.jsx'),hierarchy=read('src/pages/HierarchyPage/HierarchyPage.jsx');
 const navigation=shell.slice(shell.indexOf('const navItemsBase'),shell.indexOf('const managerRoles'));
 assert.doesNotMatch(navigation,/access_requests/);assert.match(shell,/capabilities\.reviewAccessRequests \? \(\) => navigate\('access_requests'\)/);assert.match(hierarchy,/ניהול בקשות גישה/);assert.match(hierarchy,/onOpenAccessRequests/);
});
test('R04 ownership is canonical identity, color remains deterministic across observers',()=>{assert.equal(isOwnMessage('id1','id1'),true);assert.equal(isOwnMessage('id1','id2'),false);assert.equal(isOwnMessage(undefined,undefined),false);assert.equal(senderHue('id1'),senderHue('id1'));assert.notEqual(senderHue('id1'),senderHue('id2'));});
test('R05 post-publish reservation does not trigger settings/draft reload',()=>{const s=read('src/features/inquiries/hooks/useInquiryForm.js'),publish=s.slice(s.indexOf('const publishInquiry'),s.indexOf('const refreshAssignment'));assert.match(publish,/setReservationRevision/);assert.doesNotMatch(publish,/setLoadRevision/);});
test('R12 sample data has no write dependencies or live actions',()=>{const s=read('src/features/settings/components/LiveDisplayPreview.jsx');assert.doesNotMatch(s,/import.*(?:Repository|Api|useRoomSettings)/);assert.match(s,/InquiryFormCanvas/);assert.match(s,/InquiryListRow/);assert.match(s,/inert=""/);assert.doesNotMatch(s,/setSettings\(/);});
