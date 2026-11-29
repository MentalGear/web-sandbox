import { test, expect, type SandboxDriver } from './fixture';
import type { Page } from '@playwright/test';
import { inView, waitInView } from './strict-view';
import { VIEW_MAX_CSS_DEPTH } from '@src/lib/in-sandbox-view';

/**
 * What the guest's CSS can cost the host page through the view's own handling of it, on every engine. Each test is a
 * start of a sealed app:
 *
 * 1. Nesting (BD9:LIM-2): CSS nested deeper than the engines' parsers survive (6 000 nested rules, and `@media` 20 000
 *    deep, which ended Chromium's renderer and the host page with it where they share one; `:is()` 20 000 deep, which
 *    ended WebKit's) reaches no parser of the view's. As a registered stylesheet, which the view admits at start-up
 *    whether or not it is linked, it gets no URL in the view and the element warns once; as a `<style>` the entry
 *    renders, it applies nothing. The host page lives and the app is ready. The same CSS at VIEW_MAX_CSS_DEPTH applies.
 */

const CAP = VIEW_MAX_CSS_DEPTH;
const NESTINGS: Record<string, { past: number; css: (depth: number) => string }> = {
    rules: { past: 6000, css: depth => 'a{'.repeat(depth) + 'color:red;' + '}'.repeat(depth) }, // Chromium's renderer died at 5 000
    is: { past: 20000, css: depth => ':is('.repeat(depth) + 'a' + ')'.repeat(depth) + '{color:red}' }, // WebKit's at 20 000
    media: { past: 20000, css: depth => '@media all{'.repeat(depth - 1) + 'a{color:red}' + '}'.repeat(depth - 1) }, // Chromium's at 20 000
};
// each form nests exactly `depth` deep, its innermost block included
const DEEP_MARK = '#m{color:rgb(1, 2, 3)}';
const CAP_MARK = '#n{color:rgb(4, 5, 6)}';

const render = (markup: string) => `sandboxView.render(${JSON.stringify(markup)});`;
const colorOf = (id: string) => `getComputedStyle(document.getElementById('${id}')).color`;

async function alive(page: Page, crashed: () => boolean, sandbox: SandboxDriver) {
    expect(crashed(), 'the host page crashed').toBe(false);
    expect(await page.evaluate(() => 1 + 1)).toBe(2);
    expect(await sandbox.terminations()).toEqual([]);
}

test.describe('1. CSS nested past VIEW_MAX_CSS_DEPTH reaches no parser of the view\'s (BD9:LIM-2)', () => {
    for (const [form, nesting] of Object.entries(NESTINGS)) {
        test(`${form} ${nesting.past} deep, registered and never linked: the stylesheet gets no URL, with one warning, and the app is ready; at the cap it applies`, async ({ page, sandbox, browserName }) => {
            test.setTimeout(120000);
            let crashed = false;
            page.on('crash', () => { crashed = true; });
            const warnings: string[] = [];
            page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
            const files = {
                'deep.css': DEEP_MARK + nesting.css(nesting.past),
                'cap.css': CAP_MARK + nesting.css(CAP),
                'main.js': render('<link rel="stylesheet" href="cap.css"><p id="m">m</p><p id="n">n</p>'),
            };
            expect(await page.evaluate(app => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: app }), files)).toBe('ready');
            await waitInView(page, browserName, `${colorOf('n')} === 'rgb(4, 5, 6)'`, 10000);
            await alive(page, () => crashed, sandbox);
            const deep = warnings.filter(text => text.includes('"deep.css"'));
            expect(deep.length, warnings.join('\n')).toBe(1);
            expect(deep[0]).toContain(`deeper than ${CAP}`);
            expect(warnings.some(text => text.includes('"cap.css"'))).toBe(false);
        });

        test(`${form} ${nesting.past} deep, in a <style> the entry renders: it applies nothing, the host page lives; at the cap it applies`, async ({ page, sandbox, browserName }) => {
            test.setTimeout(120000);
            let crashed = false;
            page.on('crash', () => { crashed = true; });
            const markup = `<p id="m">m</p><p id="n">n</p><p id="ready">ready</p><style>${DEEP_MARK}${nesting.css(nesting.past)}</style><style>${CAP_MARK}${nesting.css(CAP)}</style>`;
            expect(await page.evaluate(app => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: app }), { 'main.js': render(markup) })).toBe('ready');
            await waitInView(page, browserName, `${colorOf('n')} === 'rgb(4, 5, 6)'`, 10000);
            expect(await inView(page, browserName, colorOf('m'))).not.toBe('rgb(1, 2, 3)');
            await page.waitForTimeout(500);
            await alive(page, () => crashed, sandbox);
        });
    }
});
