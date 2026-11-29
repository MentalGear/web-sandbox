import { test, expect, type SandboxDriver } from './fixture';
import type { Page } from '@playwright/test';
import { lag, quietStall, startLag, STALL_MARGIN } from './host-share';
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
 * 2. The admission's text (BD9:LIM-1): a registered stylesheet of rules whose serialization is hundreds of times their
 *    source (`all` with a substitution and one longhand), with one rule the admission leaves out, applies its other
 *    rules, and its start costs the host page within ADMITTED_FACTOR times the start of the same stylesheet with
 *    nothing left out (whose text the view admits as it is), plus the machine's own stall and STALL_MARGIN: the host
 *    page's longest stall over each start, measured in the same run (test/e2e/host-share.ts).
 * 3. Imports (BD9:LIM-3): a linked stylesheet of IMPORTS `@import`s of a URL that names no file (which the view's cut
 *    makes `url("")`, which resolves to the importing sheet) applies its rule, and its start costs within IMPORT_FACTOR
 *    times that of the same number of imports of a registered stylesheet, plus the machine's stall and STALL_MARGIN.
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

// `all` with a substitution and a longhand after it: every engine writes each longhand of `all` back (7 500 to 13 400
// characters from 25, measured: BD9:LIM-1)
const ALL_RULE = 'a{all:var(--x);color:red}';
const LEFT_OUT = 'a:autofill{color:blue}\n';
const ADMITTED_BYTES = 256 * 1024;
// the start with one rule left out took 5 to 9.6 times the other on the three engines while the view wrote the rules
// back (1 839 against 205 ms on Chromium, 1 057 against 207 on Firefox, 2 595 against 269 on WebKit); 3 leaves the load room
const ADMITTED_FACTOR = 3;

const IMPORTS = 32768;
// the start with the empty imports took 7 to 28 times the other on Chromium and WebKit while the view kept them (9 316
// against 330 ms, 1 803 against 260); 5 leaves the load room
const IMPORT_FACTOR = 5;

/** A sealed start of `files` from a fresh element, with the host page's longest stall over it, the start-up included. */
async function startStall(page: Page, files: Record<string, string>, applied: string, browserName: string) {
    await startLag(page);
    const settled = await page.evaluate(app => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: app }), files);
    if (settled === 'ready') await waitInView(page, browserName, applied, 20000);
    await page.waitForTimeout(300);
    return { settled, stall: await lag(page) };
}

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

test.describe("2. the admission's text is never longer than the stylesheet (BD9:LIM-1)", () => {
    test(`${ADMITTED_BYTES / 1024} KiB of rules whose serialization is hundreds of times their text, one rule left out: they apply, and the start costs within ${ADMITTED_FACTOR} times that of the same stylesheet with none left out`, async ({ page, sandbox, browserName }) => {
        test.setTimeout(180000);
        await page.evaluate(() => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: { 'main.js': '1' } })); // the view's code compiled once
        const rules = ALL_RULE.repeat(Math.floor(ADMITTED_BYTES / ALL_RULE.length));
        const main = render('<link rel="stylesheet" href="a.css"><a id="x">x</a>');
        const applied = `${colorOf('x')} === 'rgb(255, 0, 0)'`;
        const whole = await startStall(page, { 'main.js': main, 'a.css': rules }, applied, browserName);
        const quiet = await quietStall(page);
        const admitted = await startStall(page, { 'main.js': main, 'a.css': LEFT_OUT + rules }, applied, browserName);
        const bound = ADMITTED_FACTOR * whole.stall + quiet + STALL_MARGIN;
        console.log(`MEASURED ${browserName} ${ADMITTED_BYTES} B of ${JSON.stringify(ALL_RULE)}: none left out ${whole.stall} ms, one left out ${admitted.stall} ms, quiet ${quiet} ms; bound ${bound} ms`);
        expect(whole.settled).toBe('ready');
        expect(admitted.settled, `terminations: ${JSON.stringify(await sandbox.terminations())}`).toBe('ready');
        expect(admitted.stall).toBeLessThan(bound);
    });
});

test.describe('3. no @import of the view\'s names a URL that is no stylesheet it made (BD9:LIM-3)', () => {
    test(`${IMPORTS} imports of a URL that names no file: the sheet applies, and its start costs within ${IMPORT_FACTOR} times that of as many imports of a registered stylesheet`, async ({ page, sandbox, browserName }) => {
        test.setTimeout(240000);
        await page.evaluate(() => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: { 'main.js': '1' } }));
        const main = render('<link rel="stylesheet" href="a.css"><p id="k">k</p>');
        const applied = `${colorOf('k')} === 'rgb(4, 5, 6)'`;
        const sheet = (target: string) => `@import url(${target});`.repeat(IMPORTS) + '\n#k{color:rgb(4, 5, 6)}';
        const registered = await startStall(page, { 'main.js': main, 'a.css': sheet('b.css'), 'b.css': 'p{margin:1px}' }, applied, browserName);
        const quiet = await quietStall(page);
        const nothing = await startStall(page, { 'main.js': main, 'a.css': sheet('zz') }, applied, browserName);
        const bound = IMPORT_FACTOR * registered.stall + quiet + STALL_MARGIN;
        console.log(`MEASURED ${browserName} ${IMPORTS} imports: of b.css ${registered.stall} ms, of a URL that names no file ${nothing.stall} ms, quiet ${quiet} ms; bound ${bound} ms`);
        expect(registered.settled).toBe('ready');
        expect(nothing.settled, `terminations: ${JSON.stringify(await sandbox.terminations())}`).toBe('ready');
        expect(nothing.stall).toBeLessThan(bound);
    });
});
