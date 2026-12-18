import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { waitInView } from './strict-view';
import { HOST_PRESENTATION_FACTS } from '@src/lib/engine-ledger';
import { covering } from './realistic-host';

/**
 * Class A, the row `hostPresentation` (INHERITED_CONTEXT, SEALED_REACH): the host page's own presentation state that an
 * engine hands an embedded document through the media features it evaluates, which a sealed guest reads back as layout
 * (`@media` rules of its own CSS, and the extent of a scroller of its own, which `set({ scroll })` makes the view report).
 * Documented, not handled (OR-2026-12-13-host-presentation): its colour scheme, its CSS `zoom` and its fullscreen are the
 * row's residuals `hostColorScheme`, `hostZoom` and `hostFullscreen`. This spec records each engine's cells, which are
 * HOST_PRESENTATION_FACTS (the ledger row `host-presentation`), so a change of an engine fails here and the row and the
 * warning in docs/API.md are measured again.
 */

/** Adds a style to the host page (or replaces the one with `id`), or the `<meta name="color-scheme">` `META_DARK` names. */
async function hostStyle(page: Page, css: string, id = 'presentation') {
    await page.evaluate(({ css, id, meta }) => {
        if (css === meta) {
            const element = document.createElement('meta');
            element.name = 'color-scheme';
            element.content = 'dark';
            document.head.appendChild(element);
            return;
        }
        let style = document.getElementById(id) as HTMLStyleElement | null;
        if (!style) {
            style = document.createElement('style');
            style.id = id;
            document.head.appendChild(style);
        }
        style.textContent = css;
    }, { css, id, meta: META_DARK });
}
const META_DARK = '<meta name="color-scheme" content="dark">';

/**
 * Mounts a sealed guest whose view holds a scroller `#sc` (100 px high, 50 px wide) with `#in` in it, sized by `css`, and
 * the readback: the guest moves the scroller every 150 ms and keeps the extent it last heard.
 */
async function mountReadback(sandbox: SandboxDriver, browserName: string, css: string) {
    const markup = `<style>html,body{margin:0}${css}</style><div id="sc" style="height:100px;width:50px;overflow:auto"><div id="in"></div></div><p id="ready" style="margin:0;width:20px">r</p>`;
    expect(await sandbox.registerFiles({
        'main.js': `
            let last = null, flip = 0;
            sandboxView.on('scroll', 'sc', (d) => { last = d.scroll.height; });
            setInterval(() => { flip = flip ? 0 : 1; sandboxView.set('sc', { scroll: { top: 1 + flip } }); }, 150);
            bridge.expose('last', () => last);
            sandboxView.render(${JSON.stringify(markup)});
        `,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
}

/** The extent of `#in` the guest last heard, read after several readbacks. */
async function heard(sandbox: SandboxDriver): Promise<number> {
    await sandbox.page.waitForTimeout(900);
    const extent = (await sandbox.call('last')) as number | null;
    expect(extent, 'the guest heard its scroller scroll').not.toBeNull();
    return extent!;
}

// ---- the colour scheme

const SCHEME_RULE = '#in{height:200px} @media (prefers-color-scheme: dark){#in{height:300px}}';
const SCHEME_HEARD = { light: 200, dark: 300 } as const;
type Scheme = keyof typeof SCHEME_HEARD;

/** Every lever by which the host page states a colour scheme that a frame stating none takes as its own, and that scheme. */
const HOST_SCHEMES: Readonly<Record<string, { css: string, states: Scheme | null }>> = {
    'no scheme (the control)': { css: '', states: null },
    ':root dark': { css: ':root{color-scheme:dark}', states: 'dark' },
    ':root only dark': { css: ':root{color-scheme:only dark}', states: 'dark' },
    'the element dark': { css: 'web-sandbox{color-scheme:dark}', states: 'dark' },
    '<meta name="color-scheme"> dark': { css: META_DARK, states: 'dark' },
    ':root light': { css: ':root{color-scheme:light}', states: 'light' },
};

/** The scheme the guest reads, as HOST_PRESENTATION_FACTS says: the host page's where the engine hands it on, else the user's. */
function schemeHeard(browserName: string, user: Scheme, host: Scheme | null): number {
    // ledger: host-presentation
    const facts = HOST_PRESENTATION_FACTS[browserName as 'chromium'];
    if (!facts.colorSchemeFollowsHost || host === null) return SCHEME_HEARD[user];
    return SCHEME_HEARD[host];
}

test.describe("hostPresentation: the guest's prefers-color-scheme follows the host page's scheme, or the user's, as HOST_PRESENTATION_FACTS says (the residual hostColorScheme)", () => {
    for (const user of ['light', 'dark'] as const) {
        for (const [lever, { css, states }] of Object.entries(HOST_SCHEMES)) {
            test(`the user prefers ${user}, the host page states ${lever}`, async ({ sandbox, page, browserName }) => {
                await page.emulateMedia({ colorScheme: user });
                if (css !== '') await hostStyle(page, css);
                await mountReadback(sandbox, browserName, SCHEME_RULE);
                expect(await heard(sandbox), covering('hostPresentation', "the scheme the view prefers: the user's, or the host page's where the engine hands it on")).toBe(schemeHeard(browserName, user, states));
            });
        }
    }

    test("a change of the host page's scheme or of the user's after the mount reaches the guest as at the mount", async ({ sandbox, page, browserName }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        await mountReadback(sandbox, browserName, SCHEME_RULE);
        const seen: Record<string, number> = { start: await heard(sandbox) };
        await hostStyle(page, ':root{color-scheme:dark}');
        seen.hostDark = await heard(sandbox);
        await page.emulateMedia({ colorScheme: 'dark' });
        seen.userDark = await heard(sandbox);
        await hostStyle(page, ':root{color-scheme:light}');
        seen.hostLight = await heard(sandbox);
        await page.emulateMedia({ colorScheme: 'light' });
        seen.userLight = await heard(sandbox);
        expect(seen, covering('hostPresentation', 'the scheme the view prefers, live, as at the mount')).toEqual({
            start: schemeHeard(browserName, 'light', null),
            hostDark: schemeHeard(browserName, 'light', 'dark'),
            userDark: schemeHeard(browserName, 'dark', 'dark'),
            hostLight: schemeHeard(browserName, 'dark', 'light'),
            userLight: schemeHeard(browserName, 'light', 'light'),
        });
    });
});

// ---- the residuals

/** The extent `RESOLUTION_RULE` gives `#in` at `dppx`: 100 px more for each threshold the view's resolution reaches. */
const RESOLUTION_THRESHOLDS = [1.5, 2.5, 3.5];
const RESOLUTION_RULE = '#in{height:200px}' + RESOLUTION_THRESHOLDS.map((dppx, index) => `@media (min-resolution: ${dppx}dppx){#in{height:${300 + 100 * index}px}}`).join('');
function resolutionHeard(dppx: number): number {
    let reached = 0;
    for (const threshold of RESOLUTION_THRESHOLDS) if (dppx >= threshold) reached++;
    return 200 + 100 * reached;
}

test.describe("hostPresentation's residuals: the host page's zoom and fullscreen, as each engine hands them on", () => {
    test("the host page's CSS zoom on the element or an ancestor scales the view's resolution, or not, as HOST_PRESENTATION_FACTS says (the residual hostZoom)", async ({ sandbox, page, browserName }) => {
        const dppx = await page.evaluate(() => devicePixelRatio);
        await mountReadback(sandbox, browserName, RESOLUTION_RULE);
        // ledger: host-presentation
        const facts = HOST_PRESENTATION_FACTS[browserName as 'chromium'];
        const zoomed = resolutionHeard(facts.zoomScalesResolution ? 2 * dppx : dppx);
        const seen: Record<string, number> = { none: await heard(sandbox) };
        await hostStyle(page, 'web-sandbox{zoom:2}');
        seen.element = await heard(sandbox);
        await hostStyle(page, 'body{zoom:2}');
        seen.ancestor = await heard(sandbox);
        await hostStyle(page, '');
        seen.removed = await heard(sandbox);
        expect(seen, covering('hostPresentation', "the view's resolution, at the device's ratio and as the engine scales it by the host page's zoom")).toEqual({
            none: resolutionHeard(dppx), element: zoomed, ancestor: zoomed, removed: resolutionHeard(dppx),
        });
    });

    test("the host page's fullscreen makes the view match display-mode: fullscreen, or not, as HOST_PRESENTATION_FACTS says (the residual hostFullscreen)", async ({ sandbox, page, browserName }) => {
        await mountReadback(sandbox, browserName, '#in{height:200px} @media (display-mode: fullscreen){#in{height:300px}}');
        const before = await heard(sandbox);
        await page.evaluate(() => {
            const button = document.createElement('button');
            button.id = 'fullscreen';
            button.textContent = 'fullscreen';
            button.onclick = () => void document.documentElement.requestFullscreen();
            document.body.prepend(button);
        });
        await page.click('#fullscreen');
        await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement), { message: 'the host page is fullscreen' }).toBe(true);
        const during = await heard(sandbox);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement), { message: 'the host page left fullscreen' }).toBeNull();
        const after = await heard(sandbox);
        // ledger: host-presentation
        const facts = HOST_PRESENTATION_FACTS[browserName as 'chromium'];
        expect({ before, during, after }, covering('hostPresentation', "the view's display mode, as the engine hands the host page's fullscreen on")).toEqual({ before: 200, during: facts.fullscreenDisplayMode ? 300 : 200, after: 200 });
    });
});
