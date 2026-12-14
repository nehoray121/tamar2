async function pickTime(scope, label, value) {
    const name = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const trigger = scope.getByRole('button', { name: new RegExp(`^${name}(?: \\(חובה\\))? ·`) });
    await trigger.click();
    const page = scope.page?.() ?? scope;
    const menu = page.getByRole('dialog', { name: `בחירת שעה עבור ${label}`, exact: true });
    const [hours, minutes] = value.split(':');
    await menu.getByRole('listbox', { name: 'שעות' }).getByRole('option', { name: hours, exact: true }).click();
    await menu.getByRole('listbox', { name: 'דקות' }).getByRole('option', { name: minutes, exact: true }).click();
    await menu.getByRole('button', { name: 'אישור', exact: true }).click();
}
module.exports = { pickTime };
