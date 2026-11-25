const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const React = require('react');
const { buildSync } = require('esbuild');

const componentPath = path.resolve(__dirname, '../src/features/superAdmin/components/SuperAdminPrimitives.jsx');
const source = fs.readFileSync(componentPath, 'utf8');
const compiled = buildSync({
    stdin: { contents: source, resolveDir: path.dirname(componentPath), loader: 'jsx' },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react']
}).outputFiles[0].text;

function descendants(element, type) {
    if (!element || typeof element !== 'object') return [];
    if (Array.isArray(element)) return element.flatMap((child) => descendants(child, type));
    return [...(element.type === type ? [element] : []), ...descendants(element.props?.children, type)];
}

function fixture(data, initialWidth = 318, theme = 'light') {
    let width = initialWidth;
    let cursor = 0;
    let updates = 0;
    let props = { data, title: 'מגמת פעילות' };
    const hooks = [];
    const pending = [];
    const observers = [];
    const element = { getBoundingClientRect: () => ({ width }) };
    class Observer {
        constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
        observe(target) { assert.equal(target, element); }
        disconnect() { this.disconnected = true; }
    }
    const react = {
        ...React,
        useContext: () => ({ resolvedTheme: theme }),
        useMemo: (compute) => compute(),
        useState(initial) {
            const index = cursor++;
            if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
            return [hooks[index], (next) => {
                const value = typeof next === 'function' ? next(hooks[index]) : next;
                if (!Object.is(value, hooks[index])) { hooks[index] = value; updates += 1; }
            }];
        },
        useRef(initial) {
            const index = cursor++;
            if (!(index in hooks)) hooks[index] = { current: initial };
            return hooks[index];
        },
        useLayoutEffect(effect, dependencies) {
            const index = cursor++;
            const previous = hooks[index];
            if (!previous || dependencies.some((value, i) => value !== previous.dependencies[i])) {
                pending.push(() => {
                    previous?.cleanup?.();
                    hooks[index] = { dependencies, cleanup: effect() };
                });
            }
        }
    };
    const loaded = { exports: {} };
    const localRequire = createRequire(componentPath);
    new Function('module', 'exports', 'require', 'ResizeObserver', compiled)(
        loaded, loaded.exports, (name) => name === 'react' ? react : localRequire(name), Observer
    );
    function render() {
        for (let pass = 0; pass < 5; pass += 1) {
            cursor = 0;
            const before = updates;
            const tree = loaded.exports.MiniLineChart(props);
            const svg = descendants(tree, 'svg')[0];
            if (svg?.ref) svg.ref.current = element;
            for (const ref of hooks.filter((hook) => hook && Object.hasOwn(hook, 'current'))) {
                if (!svg) ref.current = null;
            }
            while (pending.length) pending.shift()();
            if (before === updates) return tree;
        }
        throw new Error('Chart did not settle within five renders');
    }
    return {
        render,
        resize(nextWidth) {
            width = nextWidth;
            for (const observer of observers.filter((item) => !item.disconnected)) {
                observer.callback([{ target: element, contentRect: { width } }]);
            }
            return render();
        },
        setData(nextData) { props = { ...props, data: nextData }; return render(); },
        get updates() { return updates; },
        get observers() { return observers; },
        close() { for (const hook of hooks) hook?.cleanup?.(); }
    };
}

function series(count) {
    return Array.from({ length: count }, (_, index) => ({
        label: `2026-09-${String(index + 1).padStart(2, '0')}`,
        opened: index + 1, closed: index % 4
    }));
}

const dateLabel = value => value.split('-').reverse().join('/');

// The date labels use 11px type.
// This conservative 60px advance checks tick geometry, not browser font rendering.
function tickBounds(text, advance = 60) {
    const { x, textAnchor } = text.props;
    return { left: x - (textAnchor === 'end' ? advance : textAnchor === 'middle' ? advance / 2 : 0),
        right: x + (textAnchor === 'start' ? advance : textAnchor === 'middle' ? advance / 2 : 0) };
}

test('full endpoint dates stay inside the measured SVG with explicit LTR anchoring', () => {
    for (const theme of ['light', 'dark']) {
        const chart = fixture(series(2), 318, theme);
        try {
            for (const width of [318, 921]) {
                const tree = width === 318 ? chart.render() : chart.resize(width);
                const svg = descendants(tree, 'svg')[0];
                assert.equal(svg.props.viewBox, `0 0 ${width} 240`);
                assert.equal(svg.props.style.aspectRatio, '720 / 240', 'retain the original natural plot proportions');
                const texts = descendants(svg, 'text');
                assert.deepEqual(texts.map((text) => text.props.textAnchor), ['start', 'end']);
                for (const text of texts) {
                    assert.equal(text.props.direction, 'ltr');
                    assert.equal(text.props.unicodeBidi, 'isolate');
                    assert.equal(text.props.fontSize, '11');
                    assert.ok(tickBounds(text).left >= 0);
                    assert.ok(tickBounds(text).right <= width);
                }
            }
        } finally { chart.close(); }
    }
});

test('7/14/30-day ticks resize without overlap while preserving every point and date/value title', () => {
    for (const count of [7, 14, 30]) {
        const data = series(count);
        const chart = fixture(data);
        try {
            let narrowCount;
            for (const width of [318, 720, 921, 1500, 318]) {
                const tree = chart.resize(width);
                const svg = descendants(tree, 'svg')[0];
                const ticks = descendants(svg, 'text');
                assert.equal(ticks[0].props.children, dateLabel(data[0].label));
                assert.equal(ticks.at(-1).props.children, dateLabel(data.at(-1).label));
                assert.equal(new Set(ticks.map((tick) => tick.props.children)).size, ticks.length);
                if (width === 318) {
                    if (narrowCount === undefined) narrowCount = ticks.length;
                    assert.equal(ticks.length, narrowCount);
                    assert.ok(ticks.length < count);
                } else if (width === 1500) assert.ok(ticks.length > narrowCount);
                for (let i = 0; i < ticks.length; i += 1) {
                    const bounds = tickBounds(ticks[i]);
                    assert.ok(bounds.left >= 0 && bounds.right <= width);
                    if (i) assert.ok(bounds.left - tickBounds(ticks[i - 1]).right >= 8, 'date labels need a readable gap');
                }
                assert.equal(descendants(svg, 'circle').length, count * 2);
                assert.deepEqual(descendants(svg, 'title').map((title) => title.props.children),
                    data.map((point) => `\u2066${dateLabel(point.label)}\u2069: נסגרו ${point.closed}, נפתחו ${point.opened}`));
            }
        } finally { chart.close(); }
    }
});

test('series domain, normalized points and line paths remain unchanged by viewport width', () => {
    const data = [{ label: '2026-09-01', opened: 2, closed: 0 }, { label: '2026-09-02', opened: 4, closed: 3 }, { label: '2026-09-03', opened: 1, closed: 1 }];
    const chart = fixture(data);
    try {
        let expected;
        for (const width of [318, 921]) {
            const svg = descendants(chart.resize(width), 'svg')[0];
            const plot = descendants(svg, 'g').find((group) => group.props.transform);
            assert.equal(plot.props.transform, `scale(${width / 720} 1)`);
            const actual = {
                paths: descendants(plot, 'path').map((item) => item.props.d),
                circles: descendants(plot, 'circle').map((item) => [item.props.cx, item.props.cy])
            };
            if (!expected) expected = actual;
            else assert.deepEqual(actual, expected);
            assert.deepEqual(actual.circles.slice(0, 3), [[18, 206], [360, 22], [702, 144.66666666666669]]);
            assert.equal(actual.paths[1], 'M 18 114 L 360 22 L 702 160');
            assert.equal(actual.paths[2], 'M 18 206 L 360 22 L 702 144.66666666666669');
        }
    } finally { chart.close(); }
});

test('one active point has one contained start label and empty data creates no observer', () => {
    const chart = fixture([{ label: '2026-10-12', opened: 1, closed: 0 }]);
    try {
        const texts = descendants(chart.render(), 'text');
        assert.equal(texts.length, 1);
        assert.equal(texts[0].props.textAnchor, 'start');
        assert.ok(tickBounds(texts[0]).left >= 0);
        const existing = chart.observers[0];
        assert.equal(descendants(chart.setData([]), 'svg').length, 0);
        assert.equal(existing.disconnected, true);
        assert.equal(chart.observers.length, 1);
        assert.equal(descendants(chart.setData(series(2)), 'text').length, 2);
        assert.equal(chart.observers.length, 2);
    } finally { chart.close(); }
    const empty = fixture([]);
    try { empty.render(); assert.equal(empty.observers.length, 0); }
    finally { empty.close(); }
});

test('owned resize observation ignores invalid/unchanged widths and disconnects on cleanup', () => {
    const chart = fixture(series(2));
    chart.render();
    const updates = chart.updates;
    for (const width of [318, 318, 0, -1, NaN]) chart.resize(width);
    assert.equal(chart.updates, updates);
    assert.equal(chart.observers.length, 1);
    chart.close();
    assert.equal(chart.observers[0].disconnected, true);
});

test('active decorative guide cannot steal pointer input from the marker or its tooltip', () => {
    const data = series(7);
    const chart = fixture(data);
    try {
        for (const index of [0, data.length - 1]) {
            const svg = descendants(chart.render(), 'svg')[0];
            const marker = descendants(svg, 'circle').filter((circle) => descendants(circle, 'title').length)[index];
            marker.props.onMouseEnter();
            const active = chart.render();
            const guide = descendants(active, 'line').filter((line) => line.props.strokeDasharray === '4 8');
            assert.equal(guide.length, 1);
            assert.equal(guide[0].props.pointerEvents, 'none', 'the guide paints over the marker and must not participate in hit testing');
            const tooltip = descendants(active, 'div').find((div) => String(div.props.className).includes('right-4 top-4'));
            assert.ok(tooltip);
            assert.equal(tooltip.props.children[0].props.children.props.value, data[index].label);
            assert.equal(tooltip.props.children[1].props.children[1].props.children, data[index].closed);
            assert.equal(tooltip.props.children[2].props.children[1].props.children, data[index].opened);
            marker.props.onMouseLeave();
            const inactive = chart.render();
            assert.equal(descendants(inactive, 'line').filter((line) => line.props.strokeDasharray === '4 8').length, 0);
            assert.equal(descendants(inactive, 'div').filter((div) => String(div.props.className).includes('right-4 top-4')).length, 0);
        }
    } finally { chart.close(); }
});

test('coincident opened decoration cannot intercept the interactive date marker', () => {
    const data = series(30).map((point, index) => ({ ...point, closed: index % 3 }));
    const chart = fixture(data);
    try {
        const svg = descendants(chart.render(), 'svg')[0];
        const circles = descendants(svg, 'circle');
        const interactive = circles.filter((circle) => descendants(circle, 'title').length).at(-1);
        const decoration = circles.filter((circle) => !descendants(circle, 'title').length).at(-1);
        assert.deepEqual([decoration.props.cx, decoration.props.cy], [interactive.props.cx, interactive.props.cy]);
        assert.equal(decoration.props.pointerEvents, 'none', 'later-painted decoration must not capture the shared point');
        assert.equal(interactive.props.pointerEvents, undefined);
        assert.equal(typeof interactive.props.onMouseEnter, 'function');
        interactive.props.onMouseEnter();
        const tooltip = descendants(chart.render(), 'div').find((div) => String(div.props.className).includes('right-4 top-4'));
        assert.ok(tooltip);
        assert.equal(tooltip.props.children[0].props.children.props.value, data.at(-1).label);
        assert.equal(tooltip.props.children[1].props.children[1].props.children, 2);
        assert.equal(tooltip.props.children[2].props.children[1].props.children, 30);
        assert.equal(circles.length, 60);
    } finally { chart.close(); }
});
