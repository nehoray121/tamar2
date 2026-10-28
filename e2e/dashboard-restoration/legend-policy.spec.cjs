'use strict';
const {test,expect}=require('@playwright/test'),L=require('./legend.cjs');
test('full legend glyph policy rejects ellipsis and overlapping text',async({page})=>{
 await page.setViewportSize({width:600,height:400});
 const markup=width=>`<style>body{margin:20px}.row{display:grid;grid-template-columns:12px ${width}px 42px 26px;gap:10px;width:250px;height:44px;align-items:center}.row span:nth-child(2){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}span,strong{font:16px Arial}</style><button class="row"><span>●</span><span>בינונית</span><span>33%</span><strong>12</strong></button>`;
 await page.setContent(markup(80));L.assertLegendRow(await page.locator('.row').evaluate(L.inspectLegendRow));
 await page.setContent(markup(0));const zero=await page.locator('.row').evaluate(L.inspectLegendRow);expect(()=>L.assertLegendRow(zero)).toThrow();
 await page.setContent(markup(24));const clipped=await page.locator('.row').evaluate(L.inspectLegendRow);expect(()=>L.assertLegendRow(clipped)).toThrow();
 await page.setContent(markup(80));await page.locator('strong').evaluate(e=>e.style.transform='translateX(-35px)');const overlapping=await page.locator('.row').evaluate(L.inspectLegendRow);expect(()=>L.assertLegendRow(overlapping)).toThrow();
});
