import { test, expect, buildOfMode, type SandboxDriver } from './fixture';
import type { Page } from '@playwright/test';
import { lag, quietStall, startLag, STALL_MARGIN } from './host-share';
import { waitInView } from './strict-view';
import { VIEW_MAX_CSS_DEPTH } from '@src/lib/in-sandbox-view';
import { reasonText } from '@src/lib/reasons';

/**
 * What the guest's CSS can cost the host page through the view's own handling of it, on every engine:
 *
 * 1. Nesting (BD9:LIM-2): CSS nested deeper than the engines' parsers survive (6 000 nested rules, and `@media` 20 000
 *    deep, which ended Chromium's renderer and the host page with it where they share one; `:is()` 20 000 deep, which
 *    ended WebKit's) reaches no parser of the view's, and the app is refused, never run with that CSS left out: in sealed
 *    and strict mode, a registered stylesheet nested past VIEW_MAX_CSS_DEPTH, linked or not, or a `<style>` or `style`
 *    attribute of `html`, ends the build with the reason `cssTooDeep` before the guest's entry runs (its first statement,
 *    a call of a host method, is never heard); a `<style>` a render brings, a `style` attribute, a text() into a `<style>`
 *    or a set({ css }) value past it ends the running sandbox with the same reason. The host page lives. The same CSS at
 *    VIEW_MAX_CSS_DEPTH applies, and its entry runs.
 * 2. Imports (BD9:LIM-3): a linked stylesheet of IMPORTS `@import`s of a URL that names no file, or of `""` (each of
 *    which would resolve to the importing sheet, and which the view's cut removes whole), applies its rule, and its start
 *    costs within IMPORT_FACTOR times that of the same number of imports of a registered stylesheet, plus the machine's
 *    own stall and STALL_MARGIN: the host page's longest stall over each start, measured in the same run
 *    (test/e2e/host-share.ts).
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
// a declaration value nested `depth` deep: calc( and depth - 1 parentheses
const deepValue = (depth: number) => 'calc(' + '('.repeat(depth - 1) + '1px' + ')'.repeat(depth - 1) + ')';
const TOO_DEEP = reasonText('cssTooDeep');

const IMPORTS = 32768;
// the start with the imports of nothing took 7 to 28 times the other on Chromium and WebKit where the view kept them as
// `url("")` (9 316 against 330 ms, 1 803 against 260); 5 leaves the load room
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
// the entry's first statement: a call the host page hears only if the entry ran
const RAN = "bridge.call('ran');";

/**
 * A start of `mode` on a fresh element, whose host method `ran` records that the entry ran: how it settled. `html`, when
 * given, is the app's initial view.
 */
async function startApp(page: Page, mode: string, files: Record<string, string>, html?: string) {
    return page.evaluate(async ({ mode, files, html }) => {
        (window as any).entryRan = false;
        const config: Record<string, unknown> = { mode, entry: 'main.js' };
        if (html !== undefined) config.html = html;
        return startFresh(config, { files, methods: { ran: () => { (window as any).entryRan = true; return true; } } });
    }, { mode, files, html });
}
const entryRan = (page: Page) => page.evaluate(() => (window as any).entryRan === true);

/** The host page lives: it did not crash, and its thread answers. */
async function alive(page: Page, crashed: () => boolean) {
    expect(crashed(), 'the host page crashed').toBe(false);
    expect(await page.evaluate(() => 1 + 1)).toBe(2);
}

/** The reasons of the terminations recorded since `from` of them. */
const reasonsSince = async (sandbox: SandboxDriver, from: number) => (await sandbox.terminations()).slice(from).map(record => record.reason);

/** `start` ends its build with `cssTooDeep` and never runs the entry: no `ready`, no call of the entry's heard. */
async function refusedAtStart(page: Page, sandbox: SandboxDriver, start: () => Promise<string>) {
    const from = (await sandbox.terminations()).length;
    const settled = await start();
    expect(settled, `terminations: ${JSON.stringify(await sandbox.terminations())}`).toBe('terminated');
    expect(await reasonsSince(sandbox, from)).toEqual([TOO_DEEP]);
    await page.waitForTimeout(500);
    expect(await entryRan(page), 'the entry ran').toBe(false);
}

/** A running sandbox ended with `cssTooDeep`, once. */
async function endedAfterReady(sandbox: SandboxDriver) {
    await expect.poll(() => reasonsSince(sandbox, 0), { timeout: 20000 }).toEqual([TOO_DEEP]);
}

for (const mode of ['sealed', 'strict'] as const) {
    test.describe(`1. ${mode} mode: CSS nested past VIEW_MAX_CSS_DEPTH reaches no parser of the view's, and the app is refused (BD9:LIM-2)`, () => {
        test.use({ build: buildOfMode(mode) });

        for (const [form, nesting] of Object.entries(NESTINGS)) {
            test(`${form} ${nesting.past} deep, registered and never linked: the build ends with cssTooDeep before the entry runs, and the host page lives`, async ({ page, sandbox }) => {
                test.setTimeout(120000);
                let crashed = false;
                page.on('crash', () => { crashed = true; });
                const files = {
                    'deep.css': DEEP_MARK + nesting.css(nesting.past),
                    'main.js': RAN + render('<p id="m">m</p>'),
                };
                await refusedAtStart(page, sandbox, () => startApp(page, mode, files));
                await alive(page, () => crashed);
            });

            test(`${form} ${nesting.past} deep, in a <style> the entry renders: the sandbox ends with cssTooDeep, and the host page lives`, async ({ page, sandbox }) => {
                test.setTimeout(120000);
                let crashed = false;
                page.on('crash', () => { crashed = true; });
                const markup = `<p id="m">m</p><style>${DEEP_MARK}${nesting.css(nesting.past)}</style>`;
                const files = { 'main.js': RAN + render('<p id="ready">ready</p>') + `setTimeout(() => { ${render(markup)} }, 300);` };
                expect(await startApp(page, mode, files)).toBe('ready');
                await endedAfterReady(sandbox);
                await alive(page, () => crashed);
            });
        }

        test("the control: each form at the cap, registered and linked, in a <style>, and html's at the cap: it applies, and the entry runs", async ({ page, sandbox, browserName }) => {
            test.setTimeout(120000);
            const files: Record<string, string> = { 'main.js': RAN };
            let link = '';
            let styles = '';
            let marks = '';
            for (const [form, nesting] of Object.entries(NESTINGS)) {
                files[`${form}.css`] = `#l-${form}{color:rgb(7, 8, 9)}` + nesting.css(CAP);
                link += `<link rel="stylesheet" href="${form}.css">`;
                styles += `<style>#s-${form}{color:rgb(4, 5, 6)}${nesting.css(CAP)}</style>`;
                marks += `<p id="l-${form}">l</p><p id="s-${form}">s</p>`;
            }
            files['main.js'] += render(`${link}${styles}${marks}<p id="w" style="width: ${deepValue(CAP)}">w</p>`);
            expect(await startApp(page, mode, files, `<style>${CAP_MARK}${NESTINGS.rules!.css(CAP)}</style><p id="n">n</p>`)).toBe('ready');
            for (const form of Object.keys(NESTINGS)) {
                await waitInView(page, browserName, `${colorOf(`l-${form}`)} === 'rgb(7, 8, 9)' && ${colorOf(`s-${form}`)} === 'rgb(4, 5, 6)'`, 20000);
            }
            await expect.poll(() => entryRan(page)).toBe(true);
            expect(await sandbox.terminations()).toEqual([]);
        });

        test("html's <style> or style attribute past the cap: the build ends with cssTooDeep before the entry runs", async ({ page, sandbox }) => {
            test.setTimeout(120000);
            const files = { 'main.js': RAN };
            for (const html of [`<p id="m">m</p><style>${DEEP_MARK}${NESTINGS.rules!.css(CAP + 1)}</style>`, `<p id="m" style="width: ${deepValue(CAP + 1)}">m</p>`]) {
                await refusedAtStart(page, sandbox, () => startApp(page, mode, files, html));
            }
        });

        const later: Record<string, { markup: string; then: string }> = {
            'a style attribute a render brings': { markup: '<p id="c">c</p>', then: render(`<p id="d" style="width: ${deepValue(CAP + 1)}">d</p>`) },
            'a text() into a <style>': { markup: '<style id="s">#c{color:rgb(4, 5, 6)}</style><p id="c">c</p>', then: `sandboxView.text('s', ${JSON.stringify(`#c{color:rgb(1, 2, 3)}${NESTINGS.is!.css(CAP + 1)}`)});` },
            'a set({ css }) value': { markup: '<p id="c">c</p>', then: `sandboxView.set('c', { css: { '--shallow': 'x', '--deep': ${JSON.stringify('('.repeat(CAP + 1))} } });` },
        };
        for (const [what, operation] of Object.entries(later)) {
            test(`${what} past the cap ends the running sandbox with cssTooDeep`, async ({ page, sandbox }) => {
                test.setTimeout(60000);
                let crashed = false;
                page.on('crash', () => { crashed = true; });
                const files = { 'main.js': RAN + render(operation.markup) + `setTimeout(() => { ${operation.then} }, 300);` };
                expect(await startApp(page, mode, files)).toBe('ready');
                await endedAfterReady(sandbox);
                await alive(page, () => crashed);
            });
        }
    });
}

test.describe('2. no stylesheet the view makes holds an @import of nothing (BD9:LIM-3)', () => {
    test(`${IMPORTS} imports of a URL that names no file, or of "": the sheet applies, and its start costs within ${IMPORT_FACTOR} times that of as many imports of a registered stylesheet`, async ({ page, sandbox, browserName }) => {
        test.setTimeout(240000);
        await page.evaluate(() => startFresh({ mode: 'sealed', entry: 'main.js' }, { files: { 'main.js': '1' } }));
        const main = render('<link rel="stylesheet" href="a.css"><p id="k">k</p>');
        const applied = `${colorOf('k')} === 'rgb(4, 5, 6)'`;
        const sheet = (target: string) => `@import url(${target});`.repeat(IMPORTS) + '\n#k{color:rgb(4, 5, 6)}';
        const registered = await startStall(page, { 'main.js': main, 'a.css': sheet('b.css'), 'b.css': 'p{margin:1px}' }, applied, browserName);
        const quiet = await quietStall(page);
        const nothing = await startStall(page, { 'main.js': main, 'a.css': sheet('zz') }, applied, browserName);
        const empty = await startStall(page, { 'main.js': main, 'a.css': sheet('""') }, applied, browserName);
        const bound = IMPORT_FACTOR * registered.stall + quiet + STALL_MARGIN;
        console.log(`MEASURED ${browserName} ${IMPORTS} imports: of b.css ${registered.stall} ms, of a URL that names no file ${nothing.stall} ms, of "" ${empty.stall} ms, quiet ${quiet} ms; bound ${bound} ms`);
        expect(registered.settled).toBe('ready');
        expect(nothing.settled, `terminations: ${JSON.stringify(await sandbox.terminations())}`).toBe('ready');
        expect(empty.settled, `terminations: ${JSON.stringify(await sandbox.terminations())}`).toBe('ready');
        expect(nothing.stall).toBeLessThan(bound);
        expect(empty.stall).toBeLessThan(bound);
    });
});
