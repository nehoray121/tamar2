const fs = require('node:fs');
const { within } = require('./supervision.cjs');

// Playwright's explicit clip uses CSS viewport dimensions with the baseline
// Windows scale after native Chrome zoom. A clip-free CDP surface capture keeps
// the complete actual viewport. Masks cover existing rectangles without reflow.
async function captureNativeScreenshot(page, mask, options) {
    const rectangles = [];
    for (const locator of mask) rectangles.push(...await locator.evaluateAll(nodes => nodes.filter(node => node.checkVisibility()).map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return { x, y, width, height };
    })));
    const overlay = await page.evaluateHandle(rectangles => {
        const root = document.createElement('div');
        root.setAttribute('aria-hidden', 'true');
        root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden';
        for (const rectangle of rectangles) {
            const box = document.createElement('div');
            box.style.cssText = `position:absolute;left:${rectangle.x}px;top:${rectangle.y}px;width:${rectangle.width}px;height:${rectangle.height}px;background:#ff00ff`;
            root.appendChild(box);
        }
        document.documentElement.appendChild(root);
        return root;
    }, rectangles);
    let session;
    try {
        session = await page.context().newCDPSession(page);
        const capture = await within(session.send('Page.captureScreenshot', { format: 'png', fromSurface: true }), options.timeout || 15000, 'Native masked screenshot');
        const bytes = Buffer.from(capture.data, 'base64');
        if (options.path) fs.writeFileSync(options.path, bytes);
        return bytes;
    } finally {
        await overlay.evaluate(node => node.remove());
        await overlay.dispose();
        if (session) await session.detach();
    }
}

module.exports = { captureNativeScreenshot };
