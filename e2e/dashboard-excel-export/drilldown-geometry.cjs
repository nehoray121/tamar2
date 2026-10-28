'use strict';
// Real wheel/geometry assertions shared by responsive and export acceptance.
const { expect } = require('@playwright/test');

async function reachExpandedTargetWithWheel(page, locator, { actionable = false } = {}) {
    const observations = [];
    for (let attempt = 0; attempt < 16; attempt++) {
        const observation = await locator.evaluate(node => {
            const rect = node.getBoundingClientRect(), pack = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
            const clipping = [], owners = [], viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
            for (let parent = node.parentElement; parent; parent = parent.parentElement) {
                const style = getComputedStyle(parent), r = parent.getBoundingClientRect(), clip = { left: r.left + parent.clientLeft, top: r.top + parent.clientTop, right: r.left + parent.clientLeft + parent.clientWidth, bottom: r.top + parent.clientTop + parent.clientHeight };
                if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clipping.push({ className: parent.className, overflowX: style.overflowX, overflowY: style.overflowY, clip });
                if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) owners.push({ className: parent.className, rect: pack(r), clip, top: parent.scrollTop, extent: parent.scrollHeight, client: parent.clientHeight });
            }
            const outside = (bounds, axis) => axis === 'x' ? rect.left < bounds.left - 1 || rect.right > bounds.right + 1 : rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1;
            const contained = !outside(viewport, 'x') && !outside(viewport, 'y') && clipping.every(entry => (entry.overflowX === 'visible' || !outside(entry.clip, 'x')) && (entry.overflowY === 'visible' || !outside(entry.clip, 'y')));
            const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
            const hits = [[x, y], [x, rect.top + 2], [x, rect.bottom - 2], [rect.left + 2, y], [rect.right - 2, y]].map(([px, py]) => { const hit = document.elementFromPoint(px, py); return { x: px, y: py, hit: !!hit && (hit === node || node.contains(hit)), target: hit?.tagName }; });
            const owner = owners.find(entry => {
                const top = Math.max(0, entry.clip.top), bottom = Math.min(innerHeight, entry.clip.bottom);
                return rect.top < top - 1 && entry.top > 0 || rect.bottom > bottom + 1 && entry.top < entry.extent - entry.client - .5;
            });
            let wheel;
            if (owner) {
                const top = Math.max(0, owner.clip.top), bottom = Math.min(innerHeight, owner.clip.bottom), left = Math.max(0, owner.clip.left), right = Math.min(innerWidth, owner.clip.right);
                wheel = { x: right - 6, y: (top + bottom) / 2, delta: rect.top < top ? -Math.min(500, Math.max(80, top - rect.top + 8)) : Math.min(500, Math.max(80, rect.bottom - bottom + 8)), owner };
                if (right - left < 12 || bottom - top < 12) wheel = null;
            }
            return { rect: pack(rect), contained, clipping, owners, hits, wheel, disabled: node.disabled === true, htmlTop: document.documentElement.scrollTop, bodyTop: document.body.scrollTop };
        });
        observations.push(observation);
        if (observation.contained && (!actionable || observation.disabled || observation.hits.every(point => point.hit))) return { observations, result: observation, method: 'Actual mouse wheel through existing overflow owners; no scrollTop/style/DOM mutation' };
        if (!observation.wheel) throw Error('Target not fully reachable or is occluded: ' + JSON.stringify({ observations }));
        await page.mouse.move(observation.wheel.x, observation.wheel.y); await page.mouse.wheel(0, observation.wheel.delta);
        await page.evaluate(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); });
    }
    throw Error('Target exceeded finite sixteen-wheel reach budget: ' + JSON.stringify(observations));
}

async function drilldownSnapshot(page) {
    return page.locator('.tamar-claude-drilldown').evaluate(section => {
        const box = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const metrics = node => { const style = getComputedStyle(node); return { rect: box(node), clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, scrollLeft: node.scrollLeft, scrollTop: node.scrollTop, overflowX: style.overflowX, overflowY: style.overflowY, gutter: style.scrollbarGutter, reservedWidth: node.offsetWidth - node.clientWidth }; };
        const owner = section.querySelector('.tamar-claude-drilldown__scroll'), head = section.querySelector('.tamar-claude-drilldown__head'), body = section.querySelector('.tamar-claude-drilldown__body');
        return { owner: metrics(owner), head: metrics(head), body: metrics(body), headers: [...head.children].map(node => ({ text: node.textContent, ...box(node) })), rows: [...body.children].map(row => [...row.children].map(node => ({ text: node.textContent, title: node.title, ...box(node) }))), outer: [document.documentElement, document.body, document.querySelector('.dashboard-page-v4b')].map(metrics) };
    });
}

function assertDrilldownAlignment(state, rowCount) {
    expect(state.headers.map(cell => cell.text)).toEqual(['מזהה', 'נושא', 'דחיפות', 'זמן פתוח', 'נציג מטפל', 'סטטוס', 'פעולה']);
    expect(state.rows).toHaveLength(rowCount);
    expect(state.owner.overflowX).toBe('auto'); expect(state.owner.overflowY).toBe('hidden');
    expect(state.head.overflowX).toBe('hidden'); expect(state.body.overflowX).toBe('hidden'); expect(state.body.overflowY).toBe('auto');
    expect(state.head.gutter).toBe('stable'); expect(state.body.gutter).toBe('stable'); expect(state.head.reservedWidth).toBe(state.body.reservedWidth);
    for (const entry of [state.head, state.body]) { expect(entry.scrollLeft).toBe(0); expect(entry.scrollWidth).toBe(entry.clientWidth); }
    for (const row of state.rows) {
        expect(row).toHaveLength(7); expect(row[1].width).toBeGreaterThanOrEqual(224);
        for (let index = 0; index < 7; index++) for (const key of ['left', 'right', 'width']) expect(Math.abs(row[index][key] - state.headers[index][key])).toBeLessThanOrEqual(.02);
    }
    for (const entry of state.outer) { expect(entry.scrollWidth).toBe(entry.clientWidth); expect(entry.scrollLeft).toBe(0); }
    expect(state.owner.rect.width).toBeGreaterThanOrEqual(224);
}

async function wheelDrilldownTo(page, target) {
    const owner = page.locator('.tamar-claude-drilldown__scroll');
    const before = await owner.evaluate(node => ({ left: node.scrollLeft, max: node.scrollWidth - node.clientWidth }));
    const bounded = Math.max(-before.max, Math.min(0, target));
    if (Math.abs(before.left - bounded) > 1) {
        const head = await page.locator('.tamar-claude-drilldown__head').boundingBox(), rect = await owner.boundingBox();
        await page.mouse.move(rect.x + rect.width / 2, head.y + head.height / 2);
        await page.mouse.wheel(bounded - before.left, 0);
        await expect.poll(async () => Math.abs(await owner.evaluate(node => node.scrollLeft) - bounded), { timeout: 2000 }).toBeLessThanOrEqual(1);
    }
    return { before, target: bounded, after: await owner.evaluate(node => node.scrollLeft) };
}

async function reachDrilldownCell(page, locator, { actionable = false } = {}) {
    const observations = [];
    for (let attempt = 0; attempt < 12; attempt++) {
        const observation = await locator.evaluate(node => {
            const r = node.getBoundingClientRect(), owner = node.closest('.tamar-claude-drilldown__scroll'), o = owner.getBoundingClientRect();
            const clip = { left: Math.max(0, o.left + owner.clientLeft), right: Math.min(innerWidth, o.left + owner.clientLeft + owner.clientWidth), top: 0, bottom: innerHeight };
            const ancestors = [];
            for (let parent = node.parentElement; parent; parent = parent.parentElement) {
                const style = getComputedStyle(parent), b = parent.getBoundingClientRect(), current = { left: b.left + parent.clientLeft, right: b.left + parent.clientLeft + parent.clientWidth, top: b.top + parent.clientTop, bottom: b.top + parent.clientTop + parent.clientHeight };
                ancestors.push({ className: String(parent.className), overflowX: style.overflowX, overflowY: style.overflowY, clip: current });
                if (style.overflowX !== 'visible') { clip.left = Math.max(clip.left, current.left); clip.right = Math.min(clip.right, current.right); }
                if (style.overflowY !== 'visible') { clip.top = Math.max(clip.top, current.top); clip.bottom = Math.min(clip.bottom, current.bottom); }
            }
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            const hits = [[x, y], [r.left + 2, y], [r.right - 2, y], [x, r.top + 2], [x, r.bottom - 2]].map(([px, py]) => { const hit = document.elementFromPoint(px, py); return { x: px, y: py, hit: !!hit && (hit === node || node.contains(hit)), target: hit?.tagName }; });
            return { text: node.textContent, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }, clip, ancestors, hits, disabled: node.disabled === true, scrollLeft: owner.scrollLeft, contained: r.left >= clip.left - .02 && r.right <= clip.right + .02 && r.top >= clip.top - .02 && r.bottom <= clip.bottom + .02 };
        });
        observations.push(observation);
        if (observation.contained && (!actionable || !observation.disabled && observation.hits.every(point => point.hit))) return { method: 'Real horizontal wheel; full cell viewport/clip bounds and five action hits', observations, result: observation };
        expect(observation.rect.top).toBeGreaterThanOrEqual(observation.clip.top - .02); expect(observation.rect.bottom).toBeLessThanOrEqual(observation.clip.bottom + .02);
        const delta = observation.rect.left < observation.clip.left ? observation.rect.left - observation.clip.left - 2 : observation.rect.right - observation.clip.right + 2;
        if (observation.contained) throw Error('Drilldown action is occluded: ' + JSON.stringify(observation));
        await wheelDrilldownTo(page, observation.scrollLeft + delta);
    }
    throw Error('Drilldown cell exceeded twelve horizontal wheel attempts: ' + JSON.stringify(observations));
}

async function proveDrilldownScroll(page, record, rowCount) {
    const proof = { scope: rowCount === 3 ? 'Actual paginated application table' : 'Geometry-only twelve-row clone of actual rendered production markup; no business or click behavior claim', positions: [], cells: [] };
    record.push(proof);
    proof.verticalReach = await reachExpandedTargetWithWheel(page, page.locator('.tamar-claude-drilldown__scroll'));
    const initial = await drilldownSnapshot(page), max = initial.owner.scrollWidth - initial.owner.clientWidth;
    proof.initial = initial; assertDrilldownAlignment(initial, rowCount);
    if (page.viewportSize().width === 1208) expect(max).toBe(0);
    if (rowCount === 12) expect(initial.body.scrollHeight).toBeGreaterThan(initial.body.clientHeight + 1);
    for (const [name, target] of [['start', 0], ['middle', -max / 2], ['end', -max]]) {
        const wheel = await wheelDrilldownTo(page, target), state = await drilldownSnapshot(page);
        proof.positions.push({ name, wheel, state }); assertDrilldownAlignment(state, rowCount);
    }
    for (let index = 0; index < 7; index++) {
        proof.cells.push({ index, header: await reachDrilldownCell(page, page.locator('.tamar-claude-drilldown__head > *').nth(index)), row: await reachDrilldownCell(page, page.locator('.tamar-claude-drilldown__row').first().locator(':scope > *').nth(index), { actionable: index === 6 }) });
    }
    if (rowCount === 12) {
        const before = await drilldownSnapshot(page), owner = before.owner.rect, body = before.body.rect;
        await page.mouse.move((owner.left + owner.right) / 2, Math.min(body.bottom, page.viewportSize().height) - 8);
        await page.mouse.wheel(0, before.body.scrollHeight - before.body.clientHeight - before.body.scrollTop);
        await expect.poll(() => page.locator('.tamar-claude-drilldown__body').evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop), { timeout: 2000 }).toBeLessThanOrEqual(1);
        const after = await drilldownSnapshot(page); proof.vertical = { before, after }; assertDrilldownAlignment(after, rowCount);
        expect(after.body.scrollTop).toBeGreaterThanOrEqual(after.body.scrollHeight - after.body.clientHeight - 1);
        for (const key of ['left', 'right', 'top', 'bottom']) expect(Math.abs(before.head.rect[key] - after.head.rect[key])).toBeLessThanOrEqual(.02);
        expect(after.owner.scrollLeft).toBe(before.owner.scrollLeft);
        proof.lastAction = await reachDrilldownCell(page, page.locator('.tamar-claude-drilldown__row').last().getByRole('button', { name: 'צפייה', exact: true }), { actionable: true });
    }
    return proof;
}

module.exports = { reachExpandedTargetWithWheel, drilldownSnapshot, assertDrilldownAlignment, wheelDrilldownTo, reachDrilldownCell, proveDrilldownScroll };
