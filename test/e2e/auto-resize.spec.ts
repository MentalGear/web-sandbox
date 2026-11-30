import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { quietStall, ticks } from './host-share';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

/**
 * Content auto-sizing (backlog B6): with `autoResize: true` the element's height follows the guest's content
 * height; reports are validated, clamped and rate-limited on the host (src/lib/auto-resize.ts).
 * Reports are guest-influenced, so the refusals below forge them from inside the guest. Guest code cannot reach
 * the port to post a RESIZE of its own (AR:B2), and it cannot replace what the
 * bootstrap measures either (R2:C-1; the root's getBoundingClientRect and scroll and client heights, captured before guest code
 * ran): it forges by giving its root element the height it wants reported, which the bootstrap's observer measures.
 */

const MAX_HEIGHT = 100000;
const MAX_UPDATES_PER_SECOND = 30;

// A guest whose content height the host can set through the bridge; answers the root's resulting height.
const RESIZABLE = `<div id="box" style="height:200px"></div><script>
bridge.expose('setHeight', (h) => { document.getElementById('box').style.height = h + 'px'; return document.documentElement.getBoundingClientRect().height; });
</script>`;

// A guest that reports once and then stays put: with no scrollbars, a forged height cannot change its
// root's box, so its own observer stays quiet and every later write comes from a forged report.
const STILL = `<style>html { overflow: hidden }</style><div style="height:200px"></div>`;

const elementHeight = (page: Page) => page.evaluate(() => (document.querySelector('web-sandbox') as HTMLElement).getBoundingClientRect().height);
const inlineHeight = (page: Page) => page.evaluate(() => (document.querySelector('web-sandbox') as HTMLElement).style.height);

// Tries to make the bootstrap measure `height` (a JS expression) by replacing Element.prototype.getBoundingClientRect, then
// changes the body's width (never its height, so nothing overflows for real) so the observer fires. The
// guest cannot post RESIZE frames on the port itself (AR:B2; asserted by the first call), and the replaced method is
// not what the bootstrap measures: it measures with the one it captured (R2:C-1).
async function forgeReport(sandbox: SandboxDriver, height: string) {
    expect(await sandbox.inGuest(`
        if (!globalThis.__forger) {
            globalThis.__port = null;
            const original = MessagePort.prototype.postMessage;
            MessagePort.prototype.postMessage = function (...args) { globalThis.__port = this; return original.apply(this, args); };
            console.log('trying to catch the port');
            globalThis.__forger = { box: document.body, flip: false };
        }
        Element.prototype.getBoundingClientRect = () => ({ height: ${height} });
        globalThis.__forger.flip = !globalThis.__forger.flip;
        globalThis.__forger.box.style.width = globalThis.__forger.flip ? '50%' : '51%';
        return globalThis.__port;
    `)).toBeNull();
}

// Gives the guest's root element a height of `css` (a CSS length), which the bootstrap measures and reports.
async function setRootHeight(sandbox: SandboxDriver, css: string) {
    await sandbox.run(`document.documentElement.style.height = ${JSON.stringify(css)}`);
}

// Records every inline height the host writes on the element, from now on.
async function recordWrites(page: Page) {
    await page.evaluate(() => {
        const el = document.querySelector('web-sandbox') as HTMLElement;
        (window as any).heightWrites = [];
        new MutationObserver(() => (window as any).heightWrites.push(el.style.height)).observe(el, { attributes: true, attributeFilter: ['style'] });
    });
}
const writes = (page: Page): Promise<string[]> => page.evaluate(() => [...(window as any).heightWrites]);

test('the element height follows the content as it grows and shrinks, a few frames after the change', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: RESIZABLE })).toBe('ready');
    await expect.poll(() => elementHeight(page)).toBe(216); // 200px of content plus the body's 8px margins

    for (const height of [600, 100, 1500, 40, 900]) {
        const outcome = await page.evaluate(async (height) => {
            const el = document.querySelector('web-sandbox') as any;
            const expected = Math.ceil(await el.call('setHeight', height));
            // Host frames from the call's answer to the new height: the call's own return trip, one guest
            // rendering update for the observer, one host frame for the write (measured: 2 to 4).
            let frames = 0;
            while (el.getBoundingClientRect().height !== expected && frames < 60) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                frames++;
            }
            return { expected, actual: el.getBoundingClientRect().height, frames };
        }, height);
        expect(outcome.actual, `content ${height}px`).toBe(outcome.expected);
        expect(outcome.frames, `content ${height}px`).toBeLessThanOrEqual(6);
    }
});

test('off by default: the element keeps its CSS height, and a forged report does nothing', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ html: '<div style="height:2000px"></div>' })).toBe('ready');
    await recordWrites(page);
    await forgeReport(sandbox, '1234');
    await page.waitForTimeout(300);

    expect(await writes(page)).toEqual([]);
    expect(await inlineHeight(page)).toBe('');
    expect(await elementHeight(page)).toBe(300); // the harness CSS
});

test('the guest cannot replace what the bootstrap measures (C-1); fractions round up and huge heights are clamped', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: STILL })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');
    await recordWrites(page);

    // One at a time, each given longer than the rate cap and a few frames to be (wrongly) written: a replaced
    // getBoundingClientRect changes nothing the bootstrap measures, so nothing is reported, malformed or not (the host
    // refuses malformed reports anyway: src/lib/auto-resize.test.ts).
    const malformed = [`-1`, `NaN`, `Infinity`, `-Infinity`, `-1e12`, `'x'`, `undefined`, `5000`];
    for (const value of malformed) {
        await forgeReport(sandbox, value);
        await page.waitForTimeout(150);
    }
    expect(await writes(page), 'a replaced measure was reported').toEqual([]);

    // positive control: heights the guest's root really has are written, validated
    await setRootHeight(sandbox, '123.2px');
    await expect.poll(() => inlineHeight(page)).toBe('124px');
    await setRootHeight(sandbox, '1000000px');
    await expect.poll(() => inlineHeight(page)).toBe(`${MAX_HEIGHT}px`);
    expect(await elementHeight(page)).toBe(MAX_HEIGHT);
    expect(await writes(page)).toEqual(['124px', `${MAX_HEIGHT}px`]);
});

test('forged reports every frame cost at most one write per frame and 30 per second, and the last report wins', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: STILL })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');
    await forgeReport(sandbox, '216');
    await recordWrites(page);
    await page.evaluate(() => {
        (window as any).hostFrames = 0;
        const tick = () => { (window as any).hostFrames++; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
    });
    const started = await page.evaluate(() => performance.now());

    // For a second and a half, a new forged height at every rendering update (the most a guest can report now
    // that it cannot post on the port), then one last height.
    const sent: number = await sandbox.inGuest(`
        let n = 0;
        const end = performance.now() + 1500;
        await new Promise((resolve) => {
            const frame = () => {
                if (performance.now() >= end) return resolve();
                document.documentElement.style.height = (1000 + (n++ % 4000)) + 'px';
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        });
        document.documentElement.style.height = '777px';
        return n;
    `);
    expect(sent).toBeGreaterThanOrEqual(10); // rendering updates in 1.5 s: frames are throttled in some engines (WebKit: about 20 per second here)
    await expect.poll(() => inlineHeight(page)).toBe('777px');
    const { elapsed, frames } = await page.evaluate((started) => ({ elapsed: performance.now() - started, frames: (window as any).hostFrames }), started);
    const written = await writes(page);

    expect(written.at(-1)).toBe('777px');
    expect(written.length, `${written.length} writes in ${Math.round(elapsed)} ms`).toBeLessThanOrEqual(Math.ceil(elapsed / 1000 * MAX_UPDATES_PER_SECOND) + 1);
    expect(written.length, `${written.length} writes in ${frames} host frames`).toBeLessThanOrEqual(frames + 1);
});

test('a guest whose height oscillates every frame does not starve the host', async ({ sandbox, page }) => {
    const quiet = await quietStall(page); // the machine's own stall now, before the guest (./host-share.ts)
    // Each observer callback flips the content between two heights, so every rendering update reports a new one.
    expect(await sandbox.mount({ autoResize: true, html: `<div id="box"></div><script>
        let tall = false;
        const box = document.getElementById('box');
        new ResizeObserver(() => { tall = !tall; box.style.height = tall ? '2000px' : '100px'; }).observe(document.documentElement);
    </script>` })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).not.toBe('');
    await recordWrites(page);

    // The host's own work during two seconds of oscillation: frames, and the longest gap between timer ticks (./host-share.ts).
    const meter = await ticks(page, 2000, { frames: true });
    const host = { frames: meter.frames, longestGap: meter.longest };
    const written = await writes(page);

    expect(written.length, 'the guest really oscillated').toBeGreaterThan(10);
    expect(written.length).toBeLessThanOrEqual(2 * MAX_UPDATES_PER_SECOND + 1);
    expect(host.frames, 'host frames in 2 s').toBeGreaterThan(20);
    expect(host.longestGap, `longest gap between host timer ticks (ms), the machine's own ${quiet}`).toBeLessThan(quiet + 500);
});

test('reset() keeps the height until the new guest reports; turning autoResize off gives the height back to CSS', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: RESIZABLE })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');
    await sandbox.call('setHeight', 700);
    await expect.poll(() => inlineHeight(page)).toBe('716px');

    // the new guest starts at 200px of content again
    expect(await sandbox.reset()).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');

    expect(await sandbox.mount({ html: RESIZABLE })).toBe('ready');
    expect(await inlineHeight(page)).toBe('');
    expect(await elementHeight(page)).toBe(300);
});

test('worker mode: autoResize has no effect, with one warning per instance', async ({ sandbox, page }) => {
    const warnings: string[] = [];
    page.on('console', m => { if (m.type() === 'warning' && m.text().includes('autoResize')) warnings.push(m.text()); });
    await recordWrites(page);

    expect(await sandbox.mount({ mode: 'worker', autoResize: true })).toBe('ready');
    expect(await sandbox.reset()).toBe('ready');
    expect(await sandbox.inGuest(`return typeof document`)).toBe('undefined');
    await page.waitForTimeout(300);
    expect(warnings).toHaveLength(1);
    // a second element is another instance: it warns once of its own
    expect(await sandbox.mount({ mode: 'worker', autoResize: true })).toBe('ready');
    expect(await sandbox.inGuest(`return typeof document`)).toBe('undefined');
    await page.waitForTimeout(300);

    expect(await writes(page)).toEqual([]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('worker mode');
    expect(warnings[1]).toBe(warnings[0]);
});

/**
 * The pointer hold (src/lib/auto-resize.ts): the guest sees the pointer only while it is over its box, or during a
 * press that began there. Without the hold, a guest whose own button the pointer rests on shrinks at that moment, the
 * host page's content after the element moves up under the pointer, and the user's click lands on the host page's
 * control instead (a layout-shift click redirect, a trusted click). Held, a change lands only once the pointer has
 * left and AUTO_RESIZE_POINTER_QUIET_MS has passed.
 */
test.describe('the pointer hold: a change the guest times to the pointer does not move the host page under it', () => {
    test.use({ build: 'default' });

    // The guest: 400 px of content with its "Continue" button 300 px down; it shrinks to 100 px (no button) when the
    // pointer comes to rest on that button (`move`) or when a press begins there (`press`). `setHeight` is the control.
    const APP = `
        const tall = '<div id="app" style="height:400px;position:relative"><button id="go" style="position:absolute;top:300px;left:50px;width:300px;height:80px">Continue</button></div>';
        let shrunk = false;
        const clicks = [];
        const shrink = () => { shrunk = true; sandboxView.render('<div id="app" style="height:100px"></div>', 'root'); };
        sandboxView.render(tall, 'root');
        sandboxView.on('pointermove', null, (e) => { if (globalThis.arm === 'move' && !shrunk && e.pointer && e.pointer.y >= 300) shrink(); });
        sandboxView.on('pointerdown', null, (e) => { if (globalThis.arm === 'press' && !shrunk) shrink(); });
        sandboxView.on('click', null, (e) => clicks.push(e.target.id || e.target.tag));
        bridge.expose('arm', (how) => { globalThis.arm = how; });
        bridge.expose('state', () => ({ shrunk, clicks }));
        bridge.expose('setHeight', (height) => { sandboxView.render('<div id="app" style="height:' + height + 'px"></div>', 'root'); });
    `;
    const QUIET_MS = 500; // AUTO_RESIZE_POINTER_QUIET_MS

    // Mounts the guest at its 400 px, with the host page's own control right after the element, as an embedder lays out a
    // "Publish" under a plugin; records the host control's clicks, every height written and the host page's leave.
    async function mountWithHostControl(sandbox: SandboxDriver, page: Page) {
        await sandbox.registerFiles({ 'main.js': APP });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', html: '<style>html,body{margin:0}</style><div id="root"></div>', autoResize: true })).toBe('ready');
        await page.evaluate(() => {
            const w = window as any;
            const el = document.querySelector('web-sandbox') as HTMLElement;
            w.hostClicks = [];
            w.leftAt = null;
            w.heightWrites = [];
            const control = document.createElement('button');
            control.textContent = 'Delete everything';
            control.style.cssText = 'display:block;width:400px;height:300px;margin:0';
            control.addEventListener('click', (e) => w.hostClicks.push(e.isTrusted ? 'trusted' : 'synthetic'));
            el.after(control);
            el.addEventListener('pointerleave', () => { w.leftAt = performance.now(); });
            new MutationObserver(() => w.heightWrites.push({ height: el.style.height, at: performance.now() })).observe(el, { attributes: true, attributeFilter: ['style'] });
        });
        await expect.poll(() => elementHeight(page)).toBe(400);
        const box = (await page.locator('web-sandbox').boundingBox())!;
        return { x: box.x + 200, y: box.y + 340, below: box.y + box.height + 150 }; // the middle of "Continue"; a point past the host control
    }
    const hostClicks = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).hostClicks);

    for (const dwell of [30, 100, 250]) {
        test(`the user's click ${dwell} ms after the pointer comes to rest on the guest's button reaches the guest, never the host page's control`, async ({ sandbox, page }) => {
            const button = await mountWithHostControl(sandbox, page);
            await sandbox.call('arm', 'move');
            await page.mouse.move(button.x, button.y - 60);
            await page.waitForTimeout(200);
            await page.mouse.move(button.x, button.y, { steps: 2 });
            await expect.poll(async () => ((await sandbox.call('state')) as { shrunk: boolean }).shrunk, 'the guest saw the pointer and shrank').toBe(true);
            await page.waitForTimeout(dwell);
            await page.mouse.click(button.x, button.y);
            await page.waitForTimeout(300);

            expect(await hostClicks(page), "the host page's control was clicked").toEqual([]);
            expect(((await sandbox.call('state')) as { clicks: string[] }).clicks, 'the click reached the guest').toHaveLength(1);
            expect(await elementHeight(page), 'the element kept its height while the pointer is over it').toBe(400);

            // the held change lands once the pointer has left and the quiet period has passed
            await page.mouse.move(button.x, button.below, { steps: 4 });
            await expect.poll(() => elementHeight(page)).toBe(100);
            const { leftAt, written } = await page.evaluate(() => ({ leftAt: (window as any).leftAt as number, written: (window as any).heightWrites.at(-1) as { height: string; at: number } }));
            expect(written.height).toBe('100px');
            expect(written.at - leftAt, 'ms from the leave to the write').toBeGreaterThanOrEqual(QUIET_MS - 20);
            expect(written.at - leftAt, 'ms from the leave to the write').toBeLessThan(QUIET_MS + 1500);
            expect(await hostClicks(page)).toEqual([]);
        });
    }

    test('a change while the pointer is elsewhere is written at once (positive control)', async ({ sandbox, page }) => {
        const button = await mountWithHostControl(sandbox, page);
        await page.mouse.move(button.x, button.below); // never over the element
        await sandbox.call('setHeight', 250);
        await expect.poll(() => elementHeight(page)).toBe(250);
        await sandbox.call('setHeight', 380);
        await expect.poll(() => elementHeight(page)).toBe(380);
        expect(await page.evaluate(() => (window as any).leftAt), 'the pointer never left the element: nothing was held').toBeNull();
    });

    test('the first size is written at once with the pointer resting over the element; the next change is held', async ({ sandbox, page }) => {
        const before = (await page.locator('web-sandbox').boundingBox())!;
        await page.mouse.move(before.x + 100, before.y + 100, { steps: 3 }); // over the element before its app starts
        await sandbox.registerFiles({ 'main.js': `bridge.expose('setHeight', (height) => { sandboxView.render('<div style="height:' + height + 'px"></div>', 'root'); });` });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', html: '<style>html,body{margin:0}</style><div id="root"><div style="height:420px"></div></div>', autoResize: true })).toBe('ready');
        await expect.poll(() => elementHeight(page)).toBe(420);
        expect(await page.evaluate(() => (document.querySelector('web-sandbox') as HTMLElement).matches(':hover')), 'the pointer is still over the element').toBe(true);

        // the element did see the pointer: a later change waits for its leave
        await sandbox.call('setHeight', 150);
        await page.waitForTimeout(QUIET_MS + 300);
        expect(await elementHeight(page)).toBe(420);
        await page.mouse.move(before.x + 100, before.y + 420 + 50, { steps: 4 });
        await expect.poll(() => elementHeight(page)).toBe(150);
    });

    test.describe('a touch', () => {
        test.use({ hasTouch: true });

        test("a press: a guest that shrinks as the press begins does not move the host page's control under the finger (the view's hold)", async ({ sandbox, page, browserName }) => {
            // ledger: touch-on-the-view
            test.skip(browserName !== 'chromium', 'a touch held down needs CDP (Input.dispatchTouchEvent); the host page sees no event of a touch on the view in Chromium and WebKit, so the view holds it in every engine');
            const button = await mountWithHostControl(sandbox, page);
            await sandbox.call('arm', 'press');
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: button.x, y: button.y }] });
            await expect.poll(async () => ((await sandbox.call('state')) as { shrunk: boolean }).shrunk, 'the guest saw the press and shrank').toBe(true);
            await page.waitForTimeout(150);
            expect(await elementHeight(page), 'the element kept its height during the press').toBe(400);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await page.waitForTimeout(300);
            expect(await hostClicks(page), "the host page's control was tapped").toEqual([]);
            // after the press, the quiet period, then the newest height
            await expect.poll(() => elementHeight(page)).toBe(100);
        });
    });
});
