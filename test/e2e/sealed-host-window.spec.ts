import { deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { HOST_WINDOW_FACTS } from '@src/lib/engine-ledger';
import { covering } from './realistic-host';

/**
 * Two rows of class A that are documented, not handled (the owner's rulings in CONTRIBUTING.md, "The review board's rule"; INHERITED_CONTEXT, SEALED_REACH):
 *
 *   - `hostWindow` (BD12:EMBEDDER-2, BD12:EMBEDDER-4): which part of the sandbox's own box is inside the window is the
 *     frame's own knowledge. A guest reads it back as layout, by a lazy image that loads or a `content-visibility: auto`
 *     element that is laid out when the host page scrolls near it. Each engine's behaviour is HOST_WINDOW_FACTS (the
 *     ledger row `host-window-lazy-rendering`): a change of an engine fails here, loudly, and the row is re-measured.
 *     The readback is a scroller of the guest's own, 100 px high, whose scroll extent the guest hears (`set({ scroll })`
 *     raises a trusted `scroll` event that carries it).
 *   - `cursorImage` (BD12:EMBEDDER-6): a registered image is admitted as `cursor` only through a registered stylesheet
 *     the guest links; a `<style>`, a style attribute and `set({ css })` keep none. What an engine draws of it past the element's edge needs a headed X server and is no part of this spec (the
 *     ledger row `custom-cursor-image`).
 */

/** A solid RGBA PNG of `size` x `size` px, as base64. */
function png(size: number): string {
    const table = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (bytes: Buffer) => {
        let c = 0xffffffff;
        for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE(crc(body));
        return Buffer.concat([length, body, sum]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;
    header[9] = 6;
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 4, 0xff)]);
    const pixels = Buffer.concat(Array.from({ length: size }, () => row));
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

/** Gives the element a size of the host page's own, so that the host page scrolls past the box. */
async function sizeElement(page: Page, css: string) {
    await page.evaluate((css) => {
        const style = document.createElement('style');
        style.textContent = `body{margin:0} ${css}`;
        document.head.appendChild(style);
    }, css);
}

/** What the guest last heard of its scroller `#sc`'s extent. */
interface Extent { h: number; w: number }

/**
 * Mounts a sealed guest whose view holds a scroller `#sc` (100 px high) with `inner` and a 200 px spacer in it, and
 * the readback: the guest toggles the scroller's position every 150 ms and keeps the extent it last heard.
 */
async function mountReadback(sandbox: SandboxDriver, browserName: string, inner: string, css: string, files: Parameters<SandboxDriver['registerFiles']>[0] = {}) {
    const markup = `<style>html,body{margin:0}${css}</style><div id="sc" style="height:100px;overflow:auto">${inner}<div style="height:200px"></div></div><p id="ready">r</p>`;
    expect(await sandbox.registerFiles({
        ...files,
        'main.js': `
            let last = null, flip = 0;
            sandboxView.on('scroll', 'sc', (d) => { last = { h: d.scroll.height, w: d.scroll.width }; });
            setInterval(() => { flip = flip ? 0 : 1; sandboxView.set('sc', { scroll: { top: 1 + flip } }); }, 150);
            bridge.expose('last', () => last);
            sandboxView.render(${JSON.stringify(markup)});
        `,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
}

async function extentNow(sandbox: SandboxDriver): Promise<Extent> {
    await sandbox.page.waitForTimeout(900); // several readbacks after the host page's scroll
    const heard = (await sandbox.call('last')) as Extent | null;
    expect(heard, 'the guest heard its scroller scroll').not.toBeNull();
    return heard!;
}

test.describe('hostWindow: the part of its own box the window comes near is the frame\'s own knowledge (BD12:EMBEDDER-2, BD12:EMBEDDER-4)', () => {
    test('an image with loading="lazy" far down the box loads, or not, as HOST_WINDOW_FACTS says, when the host page scrolls near it (the residual lazyImage)', async ({ sandbox, page, browserName }) => {
        await sizeElement(page, 'web-sandbox{display:block;width:400px;height:9000px}');
        await mountReadback(sandbox, browserName,
            '<img loading="lazy" src="pic.png" alt="" style="display:block">',
            '#sc{position:absolute;top:7000px;left:0;width:200px}',
            { 'pic.png': { base64: png(100), type: 'image/png' } });
        // the scroller holds a 200 px spacer, and 100 px more once the image has loaded
        const atTop = await extentNow(sandbox);
        expect(atTop.h, 'the image has not loaded with the host page at its top').toBe(200);
        await page.evaluate(() => window.scrollTo(0, 6600));
        const near = await extentNow(sandbox);
        // ledger: host-window-lazy-rendering
        const facts = HOST_WINDOW_FACTS[browserName as 'chromium'];
        expect(near.h, covering('hostWindow', 'the image loads once the host page scrolls near it, on the engines that defer it by the window')).toBe(facts.lazyImageLoads ? 300 : 200);
    });

    test('an element with content-visibility: auto far down the box is laid out, or not, as HOST_WINDOW_FACTS says, when the host page scrolls near it (the residual contentVisibility)', async ({ sandbox, page, browserName }) => {
        await sizeElement(page, 'web-sandbox{display:block;width:400px;height:9000px}');
        await mountReadback(sandbox, browserName,
            '<div style="content-visibility:auto;contain-intrinsic-size:auto 10px"><div style="height:100px">x</div></div>',
            '#sc{position:absolute;top:7000px;width:300px}');
        // the element skips its content (10 px) until it is laid out (110 px): the scroller's extent is 210, then 300
        const atTop = await extentNow(sandbox);
        await page.evaluate(() => window.scrollTo(0, 6700));
        const near = await extentNow(sandbox);
        // ledger: host-window-lazy-rendering
        const facts = HOST_WINDOW_FACTS[browserName as 'chromium'];
        expect([atTop.h, near.h], covering('hostWindow', 'the element is laid out once the host page scrolls near it, on the engines that defer it')).toEqual(facts.contentVisibilityLaysOut ? [210, 300] : [near.h, near.h]);
    });
});

test.describe('cursorImage: the view admits a registered image as the guest\'s cursor, through a registered stylesheet (BD12:EMBEDDER-6)', () => {
    const CURSOR = 'url(cur.png) 127 127, auto';

    test('a linked registered stylesheet gives the element the image the view minted, with its hot spot; a <style>, a style attribute, set({ css }) and a URL that is no registered file keep no image (the residual imageAcrossEdge)', async ({ sandbox, page, browserName }) => {
        await sizeElement(page, 'web-sandbox{display:block;width:400px;height:300px;margin:150px}');
        const markup = `<link rel="stylesheet" href="app.css"><div id="sheet" class="big">a</div>`
            + `<style>#element{cursor:${CURSOR}}</style><div id="element">b</div>`
            + `<div id="attr" style="cursor:${CURSOR}">c</div><div id="set">d</div>`
            + `<div id="foreign" style="cursor:url(https://cursor.invalid/c.png) 1 1, crosshair">e</div><p id="ready">r</p>`;
        expect(await sandbox.registerFiles({
            'app.css': `.big{cursor:${CURSOR}}`,
            'cur.png': { base64: png(128), type: 'image/png' },
            'main.js': `
                sandboxView.render(${JSON.stringify(markup)});
                sandboxView.set('set', { css: { cursor: ${JSON.stringify(CURSOR)} } });
            `,
        })).toBe('ok');
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        // ledger: custom-cursor-image (the view admits the image on every engine; what an engine draws of it is the row's)
        await waitInView(page, browserName, `!!document.getElementById('ready') && getComputedStyle(document.getElementById('sheet')).cursor.includes('blob:')`);
        const cursors = (await inView<Record<string, string>>(page, browserName, `Object.fromEntries(['sheet', 'element', 'attr', 'set', 'foreign'].map(id => [id, getComputedStyle(document.getElementById(id)).cursor]))`)) as Record<string, string>;
        expect(cursors.sheet, covering('cursorImage', 'the image the view minted, with the hot spot the guest gave')).toMatch(/^url\("?blob:[^")]+"?\)\s*127 127, auto$/);
        for (const id of ['element', 'attr', 'set'] as const) expect(cursors[id], `${id}: no URL the view minted for it`).not.toContain('blob:');
        expect(cursors.foreign, 'a URL that is no registered file is not kept (keepsUrl)').not.toContain('cursor.invalid');
    });

    // The 128 px bound is the engines': each refuses a cursor image of 256 px and falls back to the next value, which no
    // page can read (computed style keeps the URL, and the pointer's drawing is outside the page), so a headless spec
    // cannot assert the refusal. It asserts what the view does with such an image: it admits it like a 128 px one, so the
    // bound rests on the engine and on the registered file being the 256 px one the engine refuses (ledger: custom-cursor-image).
    test('a registered 256 × 256 image is admitted as `cursor` by the view like a 128 × 128 one: the bound of 128 px is the engines\' to apply (the residual imageAcrossEdge)', async ({ sandbox, page, browserName }) => {
        await sizeElement(page, 'web-sandbox{display:block;width:400px;height:300px;margin:150px}');
        const markup = `<link rel="stylesheet" href="app.css"><div id="small" class="small">a</div><div id="large" class="large">b</div><p id="ready">r</p>`;
        expect(await sandbox.registerFiles({
            'app.css': '.small{cursor:url(small.png) 64 64, auto}.large{cursor:url(large.png) 128 128, auto}',
            'small.png': { base64: png(128), type: 'image/png' },
            'large.png': { base64: png(256), type: 'image/png' },
            'main.js': `sandboxView.render(${JSON.stringify(markup)});`,
        })).toBe('ok');
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        // ledger: custom-cursor-image
        await waitInView(page, browserName, `!!document.getElementById('ready') && getComputedStyle(document.getElementById('large')).cursor.includes('blob:')`);
        const cursors = (await inView<Record<string, string>>(page, browserName, `Object.fromEntries(['small', 'large'].map(id => [id, getComputedStyle(document.getElementById(id)).cursor]))`)) as Record<string, string>;
        expect(cursors.small, 'the 128 px image').toMatch(/^url\("?blob:[^")]+"?\)\s*64 64, auto$/);
        expect(cursors.large, covering('cursorImage', 'the 256 px image is the engine\'s to refuse: the view mints it as it does the 128 px one')).toMatch(/^url\("?blob:[^")]+"?\)\s*128 128, auto$/);
        const minted = (cursor: string) => /url\("?([^")]+)"?\)/.exec(cursor)![1];
        expect(minted(cursors.large!), 'each file has a URL of its own').not.toBe(minted(cursors.small!));
    });
});
