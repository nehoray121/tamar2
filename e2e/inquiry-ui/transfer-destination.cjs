const { expect } = require('@playwright/test');

async function dismissTamarWelcome(page) {
    const welcome = page.getByRole('dialog', { name: 'ברוכים הבאים לתמר!' });
    const dismiss = welcome.getByRole('button', { name: 'לא, תודה', exact: true });
    if (await dismiss.waitFor({ timeout: 2000 }).then(() => true, () => false)) await dismiss.click();
}

async function selectTransferDestination(modal, destination) {
    const page = modal.page();
    const targets = new Map();
    const collect = async response => {
        if (!response.ok() || !new URL(response.url()).pathname.endsWith('/transfer-targets')) return;
        const { data } = await response.json().catch(() => ({}));
        for (const room of data?.items || []) {
            targets.set(room.id, room);
            targets.set([room.environment.name, room.subEnvironment.name, room.name].join(' / '), room);
        }
    };
    page.on('response', collect);
    try {
        await modal.getByRole('button', { name: 'שליחת פנייה', exact: true }).click();
        await expect.poll(() => targets.has(destination)).toBe(true);
        const target = targets.get(destination);
        for (const [name, option] of [['סביבה', target.environment.name], ['תת-סביבה', target.subEnvironment.name], ['חדר', target.name]]) {
            const select = modal.getByRole('combobox', { name, exact: true });
            if (await select.evaluate(element => element.tagName) === 'SELECT') {
                await select.selectOption({ label: option });
            } else {
                await select.click();
                await page.getByRole('listbox').getByRole('option', { name: option, exact: true }).click();
            }
        }
        await expect(modal.getByRole('button', { name: 'שליחת הפנייה', exact: true })).toBeEnabled();
    } finally {
        page.off('response', collect);
    }
}

module.exports = { dismissTamarWelcome, selectTransferDestination };
