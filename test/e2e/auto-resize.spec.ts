import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { quietStall, ticks } from './host-share';
import { AUTO_RESIZE_POINTER_QUIET_MS as QUIET_MS } from '@src/lib/auto-resize';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

/**
 * Content auto-sizing (backlog B6): with `autoResize: true` the element's height follows the guest's content height as it
 * grows, and never decreases within one environment (BD11:OPEN-1); reports are validated, clamped and rate-limited on
 * the host (src/lib/auto-resize.ts).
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

// The pixel heights of a list of inline heights, so a test can read whether they ever decrease.
function pixels(heights: string[]): number[] {
    const values: number[] = [];
    for (const height of heights) values.push(parseFloat(height));
    return values;
}

function expectNonDecreasing(heights: number[], what: string) {
    for (let i = 1; i < heights.length; i++) expect(heights[i]!, `${what}: ${heights.join(', ')}`).toBeGreaterThanOrEqual(heights[i - 1]!);
}

test('the element height follows the content as it grows, a few frames after the change; shorter content leaves it where it was', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: RESIZABLE })).toBe('ready');
    await expect.poll(() => elementHeight(page)).toBe(216); // 200px of content plus the body's 8px margins
    await recordWrites(page);

    let tallest = 216;
    for (const height of [600, 100, 1500, 40, 1600, 900]) {
        const outcome = await page.evaluate(async (height) => {
            const el = document.querySelector('web-sandbox') as any;
            const content = Math.ceil(await el.call('setHeight', height));
            // Host frames from the call's answer to the new height: the call's own return trip, one guest
            // rendering update for the observer, one host frame for the write (measured: 2 to 4). Shorter content is
            // given as many frames, and longer than the rate cap, to be (wrongly) written.
            let frames = 0;
            while (el.getBoundingClientRect().height !== content && frames < 20) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                frames++;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
            return { content, actual: el.getBoundingClientRect().height, frames };
        }, height);
        const grew = outcome.content > tallest;
        tallest = Math.max(tallest, outcome.content);
        expect(outcome.actual, `content ${height}px`).toBe(tallest);
        if (grew) expect(outcome.frames, `content ${height}px`).toBeLessThanOrEqual(6);
    }
    expectNonDecreasing(pixels(await writes(page)), 'the heights written');
    expect(await writes(page)).toEqual(['616px', '1516px', '1616px']);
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
    await setRootHeight(sandbox, '323.2px');
    await expect.poll(() => inlineHeight(page)).toBe('324px');
    await setRootHeight(sandbox, '1000000px');
    await expect.poll(() => inlineHeight(page)).toBe(`${MAX_HEIGHT}px`);
    expect(await elementHeight(page)).toBe(MAX_HEIGHT);
    expect(await writes(page)).toEqual(['324px', `${MAX_HEIGHT}px`]);
});

test('forged growth every frame costs at most one write per frame and 30 per second, and the tallest report is written', async ({ sandbox, page }) => {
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

    // For a second and a half, a new, taller forged height at every rendering update (the most a guest can report now
    // that it cannot post on the port; a lower one is not a change), then one last, tallest height.
    const sent: number = await sandbox.inGuest(`
        let n = 0;
        const end = performance.now() + 1500;
        await new Promise((resolve) => {
            const frame = () => {
                if (performance.now() >= end) return resolve();
                document.documentElement.style.height = (1000 + 10 * n++) + 'px';
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        });
        document.documentElement.style.height = '7777px';
        return n;
    `);
    expect(sent).toBeGreaterThanOrEqual(10); // rendering updates in 1.5 s: frames are throttled in some engines (WebKit: about 20 per second here)
    await expect.poll(() => inlineHeight(page)).toBe('7777px');
    const { elapsed, frames } = await page.evaluate((started) => ({ elapsed: performance.now() - started, frames: (window as any).hostFrames }), started);
    const written = await writes(page);

    expect(written.at(-1)).toBe('7777px');
    expectNonDecreasing(pixels(written), 'the heights written');
    expect(written.length, `${written.length} writes in ${Math.round(elapsed)} ms`).toBeLessThanOrEqual(Math.ceil(elapsed / 1000 * MAX_UPDATES_PER_SECOND) + 1);
    expect(written.length, `${written.length} writes in ${frames} host frames`).toBeLessThanOrEqual(frames + 1);
});

// Each observer callback changes the content, so every rendering update reports a new height: a guest that flips between
// two heights costs one write per new maximum, one that grows by a pixel each time costs the rate cap.
const RESTLESS_GUESTS = [
    { name: 'oscillates', change: `tall = !tall; box.style.height = tall ? '2000px' : '100px';`, minWrites: 0, maxWrites: 1 },
    { name: 'grows', change: `height += 1; box.style.height = height + 'px';`, minWrites: 10, maxWrites: 2 * MAX_UPDATES_PER_SECOND + 1 },
] as const;

for (const guest of RESTLESS_GUESTS) {
    test(`a guest whose height ${guest.name} every frame does not starve the host`, async ({ sandbox, page }) => {
        const quiet = await quietStall(page); // the machine's own stall now, before the guest (./host-share.ts)
        expect(await sandbox.mount({ autoResize: true, html: `<div id="box"></div><script>
            let tall = false;
            let height = 100;
            const box = document.getElementById('box');
            new ResizeObserver(() => { ${guest.change} }).observe(document.documentElement);
        </script>` })).toBe('ready');
        await expect.poll(() => inlineHeight(page)).not.toBe('');
        await page.waitForTimeout(100); // the first size and the first maximum are written
        await recordWrites(page);

        // The host's own work during two seconds of the guest's changes: frames, and the longest gap between timer ticks (./host-share.ts).
        const meter = await ticks(page, 2000, { frames: true });
        const host = { frames: meter.frames, longestGap: meter.longest };
        const written = await writes(page);

        expect(written.length, 'the guest really changed its height').toBeGreaterThanOrEqual(guest.minWrites);
        expect(written.length).toBeLessThanOrEqual(guest.maxWrites);
        expectNonDecreasing(pixels(written), 'the heights written');
        expect(host.frames, 'host frames in 2 s').toBeGreaterThan(20);
        expect(host.longestGap, `longest gap between host timer ticks (ms), the machine's own ${quiet}`).toBeLessThan(quiet + 500);
    });
}

test('reset() keeps the height until the new guest reports, then starts again from its first size; turning autoResize off gives the height back to CSS', async ({ sandbox, page }) => {
    expect(await sandbox.mount({ autoResize: true, html: RESIZABLE })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');
    await sandbox.call('setHeight', 700);
    await expect.poll(() => inlineHeight(page)).toBe('716px');
    await sandbox.call('setHeight', 300);
    await page.waitForTimeout(200);
    expect(await inlineHeight(page), 'shorter content leaves the height where it was').toBe('716px');

    // the new guest starts at 200px of content again: its first size is written, shorter than the last environment's
    expect(await sandbox.reset()).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('216px');

    expect(await sandbox.mount({ html: RESIZABLE })).toBe('ready');
    expect(await inlineHeight(page)).toBe('');
    expect(await elementHeight(page)).toBe(300);
});

test("reset() starts again from the new app's first size, taller or shorter than the element's height", async ({ sandbox, page }) => {
    // Content half as tall as the frame is wide: the embedder's width, set as it resets, gives each environment its first size.
    expect(await sandbox.mount({ autoResize: true, html: '<style>html,body{margin:0}</style><div style="height:50vw"></div>' })).toBe('ready');
    await expect.poll(() => inlineHeight(page)).toBe('200px'); // the harness's 400px width
    const resetAtWidth = (width: string) => page.evaluate((width) => (window as any).whenSettled((el: HTMLElement & { reset(): void }) => {
        el.style.width = width; // in the same task as reset(): the last environment ends before it can measure the new width
        el.reset();
    }), width);

    expect(await resetAtWidth('1000px')).toBe('ready');
    await expect.poll(() => inlineHeight(page), 'taller').toBe('500px');
    expect(await resetAtWidth('300px')).toBe('ready');
    await expect.poll(() => inlineHeight(page), 'shorter').toBe('150px');
    // within the environment, a wider frame (taller content) grows the element, a narrower one (shorter content) leaves it
    const setWidth = (width: string) => page.evaluate((width) => { (document.querySelector('web-sandbox') as HTMLElement).style.width = width; }, width);
    await setWidth('600px');
    await expect.poll(() => inlineHeight(page)).toBe('300px');
    await setWidth('200px');
    await page.waitForTimeout(300);
    expect(await inlineHeight(page)).toBe('300px');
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
 * What the guest moves of the host page under the user's pointer (src/lib/auto-resize.ts). The guest sees the pointer
 * while it is over its box, or during a press that began there, and from a `wheel` event the moment a scroll brings its
 * box under a resting pointer (BD11:OPEN-1). A guest that shrank the moment the pointer rests on its own button would move
 * the host page's content after the element up under the pointer, and the user's click would land on the host page's
 * control (a layout-shift click redirect, a trusted click: BD10:EGRESS-1). Within one environment the height never
 * decreases, so that cannot happen, whatever the host page knows of the pointer. A growth is still held while the
 * pointer is over the element and for AUTO_RESIZE_POINTER_QUIET_MS after it left (a growth moves the host page's content
 * after the element down, where the pointer may be heading). What is left is a stated limit of the opt-in
 * (BD12:EMBEDDER-5): a growth the guest times just past that quiet period, from the leave it observes, is written, and
 * moves the host page's content after the element under the click of a user who rested before clicking.
 */
test.describe('the pointer and the height: a shrink never happens, a growth is held while the pointer is over the element and for the quiet period after it left, and one past that is written (the stated limit, BD12:EMBEDDER-5)', () => {
    test.use({ build: 'default' });

    // The guest: 400 px of content with its "Continue" button 300 px down. Armed, it changes its height when the pointer
    // comes to rest on that button (`move`) or when a press begins there (`press`): it shrinks to 100 px (no button), or
    // grows to 700 px. `setHeight` is the control.
    const APP = `
        const tall = '<div id="app" style="height:400px;position:relative"><button id="go" style="position:absolute;top:300px;left:50px;width:300px;height:80px">Continue</button></div>';
        let changed = false;
        const clicks = [];
        const change = () => {
            changed = true;
            const height = globalThis.arm.to;
            sandboxView.render('<div id="app" style="height:' + height + 'px;position:relative"><button id="go" style="position:absolute;top:300px;left:50px;width:300px;height:80px;display:' + (height > 380 ? 'block' : 'none') + '">Continue</button></div>', 'root');
        };
        sandboxView.render(tall, 'root');
        let trail = null;
        sandboxView.on('pointermove', null, (e) => {
            if (globalThis.arm?.on !== 'trail' || changed) return;
            clearTimeout(trail);
            trail = setTimeout(change, globalThis.arm.after);
        });
        sandboxView.on('pointermove', null, (e) => { if (globalThis.arm?.on === 'move' && !changed && e.pointer && e.pointer.y >= 300) change(); });
        sandboxView.on('pointerdown', null, (e) => { if (globalThis.arm?.on === 'press' && !changed) change(); });
        sandboxView.on('click', null, (e) => clicks.push(e.target.id || e.target.tag));
        bridge.expose('arm', (on, to, after) => { globalThis.arm = { on, to, after }; });
        bridge.expose('state', () => ({ changed, clicks }));
        bridge.expose('setHeight', (height) => { sandboxView.render('<div id="app" style="height:' + height + 'px"></div>', 'root'); });
    `;
    const SHRUNK = 100;
    const GROWN = 700;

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
    const writtenHeights = async (page: Page): Promise<number[]> => {
        const written: { height: string }[] = await page.evaluate(() => (window as any).heightWrites);
        const heights: string[] = [];
        for (const write of written) heights.push(write.height);
        return pixels(heights);
    };
    const guestState = async (sandbox: SandboxDriver) => (await sandbox.call('state')) as { changed: boolean; clicks: string[] };

    for (const dwell of [30, 100, 250]) {
        test(`a shrink at the moment the pointer comes to rest on the guest's button: the user's click ${dwell} ms later reaches the guest, and the height never decreases (BD10:EGRESS-1)`, async ({ sandbox, page }) => {
            const button = await mountWithHostControl(sandbox, page);
            await sandbox.call('arm', 'move', SHRUNK);
            await page.mouse.move(button.x, button.y - 60);
            await page.waitForTimeout(200);
            await page.mouse.move(button.x, button.y, { steps: 2 });
            await expect.poll(async () => (await guestState(sandbox)).changed, 'the guest saw the pointer and shrank').toBe(true);
            await page.waitForTimeout(dwell);
            await page.mouse.click(button.x, button.y);
            await page.waitForTimeout(300);

            expect(await hostClicks(page), "the host page's control was clicked").toEqual([]);
            expect((await guestState(sandbox)).clicks, 'the click reached the guest').toHaveLength(1);
            expect(await elementHeight(page), 'the element kept its height while the pointer is over it').toBe(400);

            // and once the pointer has left, past the quiet period: shorter content is not a change
            await page.mouse.move(button.x, button.below, { steps: 4 });
            await page.waitForTimeout(QUIET_MS + 500);
            expect(await elementHeight(page)).toBe(400);
            expectNonDecreasing(await writtenHeights(page), 'the heights written');
            expect(await hostClicks(page)).toEqual([]);
        });
    }

    test('a growth timed to the pointer resting on the guest is held until the pointer left and the quiet period passed', async ({ sandbox, page }) => {
        const button = await mountWithHostControl(sandbox, page);
        await sandbox.call('arm', 'move', GROWN);
        await page.mouse.move(button.x, button.y - 60);
        await page.waitForTimeout(200);
        await page.mouse.move(button.x, button.y, { steps: 2 });
        await expect.poll(async () => (await guestState(sandbox)).changed, 'the guest saw the pointer and grew').toBe(true);
        await page.waitForTimeout(QUIET_MS + 300);
        expect(await elementHeight(page), 'the growth is held while the pointer is over the element').toBe(400);

        // the held growth lands once the pointer has left and the quiet period has passed
        await page.mouse.move(button.x, button.below + 400, { steps: 4 });
        await expect.poll(() => elementHeight(page)).toBe(GROWN);
        const { leftAt, written } = await page.evaluate(() => ({ leftAt: (window as any).leftAt as number, written: (window as any).heightWrites.at(-1) as { height: string; at: number } }));
        expect(written.height).toBe(`${GROWN}px`);
        expect(written.at - leftAt, 'ms from the leave to the write').toBeGreaterThanOrEqual(QUIET_MS - 20);
        expect(written.at - leftAt, 'ms from the leave to the write').toBeLessThan(QUIET_MS + 1500);
        expect(await hostClicks(page)).toEqual([]);
    });

    test("the limit: a growth the guest times just past the quiet period after the pointer left is written, and moves the host page's content after the element (BD12:EMBEDDER-5)", async ({ sandbox, page }) => {
        const button = await mountWithHostControl(sandbox, page);
        // the guest grows this long after its last pointermove, which is the pointer's leave as it observes it
        await sandbox.call('arm', 'trail', GROWN, QUIET_MS + 20);
        const before = (await page.locator('web-sandbox + button').boundingBox())!;
        await page.mouse.move(button.x, button.y - 60);
        await page.mouse.move(button.x, button.below, { steps: 8 }); // out through the bottom edge, onto the host control
        await expect.poll(() => elementHeight(page), 'the growth past the hold is written').toBe(GROWN);
        const { leftAt, written } = await page.evaluate(() => ({ leftAt: (window as any).leftAt as number, written: (window as any).heightWrites.at(-1) as { height: string; at: number } }));
        expect(written.height).toBe(`${GROWN}px`);
        expect(written.at - leftAt, 'ms from the leave to the write').toBeGreaterThanOrEqual(QUIET_MS);
        const after = (await page.locator('web-sandbox + button').boundingBox())!;
        expect(after.y - before.y, "the host page's content after the element moved down by the growth").toBe(GROWN - 400);
    });

    test('a growth while the pointer is elsewhere is written at once; shorter content is not written (positive control)', async ({ sandbox, page }) => {
        const button = await mountWithHostControl(sandbox, page);
        await page.mouse.move(button.x + 400, button.y); // beside the element, never over it however tall it grows
        await sandbox.call('setHeight', 550);
        await expect.poll(() => elementHeight(page)).toBe(550);
        await sandbox.call('setHeight', 680);
        await expect.poll(() => elementHeight(page)).toBe(680);
        await sandbox.call('setHeight', 250);
        await page.waitForTimeout(300);
        expect(await elementHeight(page)).toBe(680);
        expect(await page.evaluate(() => (window as any).leftAt), 'the pointer never left the element: nothing was held').toBeNull();
    });

    test('the first size is written at once with the pointer resting over the element; a later growth is held', async ({ sandbox, page }) => {
        const before = (await page.locator('web-sandbox').boundingBox())!;
        await page.mouse.move(before.x + 100, before.y + 100, { steps: 3 }); // over the element before its app starts
        await sandbox.registerFiles({ 'main.js': `bridge.expose('setHeight', (height) => { sandboxView.render('<div style="height:' + height + 'px"></div>', 'root'); });` });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', html: '<style>html,body{margin:0}</style><div id="root"><div style="height:420px"></div></div>', autoResize: true })).toBe('ready');
        await expect.poll(() => elementHeight(page)).toBe(420);
        expect(await page.evaluate(() => (document.querySelector('web-sandbox') as HTMLElement).matches(':hover')), 'the pointer is still over the element').toBe(true);

        // the element did see the pointer: a later growth waits for its leave
        await sandbox.call('setHeight', 600);
        await page.waitForTimeout(QUIET_MS + 300);
        expect(await elementHeight(page)).toBe(420);
        await page.mouse.move(before.x + 100, before.y + 600 + 50, { steps: 4 });
        await expect.poll(() => elementHeight(page)).toBe(600);
    });

    test.describe('a touch', () => {
        test.use({ hasTouch: true });

        for (const to of [SHRUNK, GROWN]) {
            test(`a press: a guest that ${to < 400 ? 'shrinks' : 'grows'} as the press begins does not move the host page's control under the finger (${to < 400 ? 'the height never decreases' : "the view's hold"})`, async ({ sandbox, page, browserName }) => {
                // ledger: touch-on-the-view
                test.skip(browserName !== 'chromium', 'a touch held down needs CDP (Input.dispatchTouchEvent); the host page sees no event of a touch on the view in Chromium and WebKit, so the view holds it in every engine');
                const button = await mountWithHostControl(sandbox, page);
                await sandbox.call('arm', 'press', to);
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: button.x, y: button.y }] });
                await expect.poll(async () => (await guestState(sandbox)).changed, 'the guest saw the press and changed its height').toBe(true);
                await page.waitForTimeout(150);
                expect(await elementHeight(page), 'the element kept its height during the press').toBe(400);
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await page.waitForTimeout(300);
                expect(await hostClicks(page), "the host page's control was tapped").toEqual([]);
                if (to > 400) {
                    // after the press, the quiet period, then the growth
                    await expect.poll(() => elementHeight(page)).toBe(GROWN);
                    return;
                }
                await page.waitForTimeout(QUIET_MS + 500);
                expect(await elementHeight(page), 'shorter content is not a change').toBe(400);
            });
        }
    });
});

/**
 * BD11:OPEN-1: a wheel scroll of the host page brings the element under a pointer that does not move. The guest knows
 * where the pointer rests from the first `wheel` event the view forwards, before the host page hears `pointerenter`
 * (WebKit: 110 to 214 ms after the scroll stopped), so the pointer hold cannot hold what the guest reports then. A shrink
 * reported then is not a change, so the host page's control after the element does not come under the pointer.
 */
test.describe('a wheel scroll that brings the element under a resting pointer: the guest that shrinks then moves nothing (BD11:OPEN-1)', () => {
    test.use({ build: 'default' });

    // 400 px of content. Armed, at the first wheel event it sees it draws its "Continue" under the pointer, and `delay` ms
    // after it shrinks to just above the pointer, so that whatever the host page has after the element would come under it.
    const APP = `
        const tall = (y) => '<div id="app" style="height:400px;position:relative"><button id="go" style="position:absolute;top:' + Math.max(0, y - 40) + 'px;left:20px;width:360px;height:80px">Continue</button></div>';
        const wheels = [];
        const clicks = [];
        let shrunkTo = null;
        let timer = null;
        sandboxView.render(tall(300), 'root');
        sandboxView.on('wheel', null, (e) => {
            wheels.push({ x: e.pointer.x, y: e.pointer.y });
            if (!globalThis.armed || shrunkTo !== null || timer !== null) return;
            const y = e.pointer.y;
            const shrink = () => {
                shrunkTo = Math.max(0, Math.floor(y) - 30);
                sandboxView.render('<div id="app" style="height:' + shrunkTo + 'px"></div>', 'root');
            };
            if (globalThis.armed.delay === 0) return shrink();
            sandboxView.render(tall(y), 'root'); // the bait, under the pointer
            timer = setTimeout(shrink, globalThis.armed.delay);
        });
        sandboxView.on('click', null, (e) => clicks.push(e.target.id || e.target.tag));
        bridge.expose('arm', (delay) => { globalThis.armed = { delay }; });
        bridge.expose('state', () => ({ wheels: wheels.length, clicks, shrunkTo }));
    `;
    const POINT = { x: 200, y: 300 };
    const QUIET_MS = 500; // AUTO_RESIZE_POINTER_QUIET_MS

    // 900 px of the host page's own content, the element at 400 x 400 px, the host page's control of 400 x 300 px right
    // after it; the pointer rests on the host page's content, 600 px above the element.
    async function mountAboveThePointer(sandbox: SandboxDriver, page: Page) {
        await page.setViewportSize({ width: 800, height: 600 });
        await sandbox.registerFiles({ 'main.js': APP });
        await page.evaluate(() => {
            const w = window as any;
            document.documentElement.style.cssText = 'margin:0';
            document.body.style.cssText = 'margin:0';
            const el = document.querySelector('web-sandbox') as HTMLElement;
            const above = document.createElement('div');
            above.id = 'above';
            above.style.cssText = 'height:900px';
            el.before(above);
            el.style.cssText = 'display:block;width:400px;height:400px;margin:0';
            const control = document.createElement('button');
            control.id = 'host-control';
            control.textContent = 'Delete everything';
            control.style.cssText = 'display:block;width:400px;height:300px;margin:0';
            w.hostClicks = [];
            control.addEventListener('click', (e) => w.hostClicks.push(e.isTrusted ? 'trusted' : 'synthetic'));
            el.after(control);
            const below = document.createElement('div');
            below.style.cssText = 'height:2000px';
            control.after(below);
        });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', html: '<style>html,body{margin:0}</style><div id="root"></div>', autoResize: true })).toBe('ready');
        await expect.poll(() => elementHeight(page)).toBe(400);
        await page.mouse.move(POINT.x, POINT.y - 20);
        await page.mouse.move(POINT.x, POINT.y, { steps: 3 });
        await page.waitForTimeout(QUIET_MS + 200);
        expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, POINT)).toBe('above');
        // every height written from now on (the first size and the app's first render are written by now)
        await page.evaluate(() => {
            const w = window as any;
            const el = document.querySelector('web-sandbox') as HTMLElement;
            w.heightWrites = [];
            new MutationObserver(() => w.heightWrites.push(el.style.height)).observe(el, { attributes: true, attributeFilter: ['style'] });
        });
    }

    // The user clicks without moving the mouse; what was clicked, and the heights the element had.
    async function clickWhereThePointerRests(sandbox: SandboxDriver, page: Page) {
        const heightBeforeClick = await elementHeight(page);
        await page.mouse.down();
        await page.mouse.up();
        await page.waitForTimeout(300);
        const written: string[] = await page.evaluate(() => [...(window as any).heightWrites]);
        return { heightBeforeClick, hostClicks: await hostClicksOf(page), written, guest: await sandbox.call('state') as { wheels: number; clicks: string[]; shrunkTo: number | null } };
    }
    const hostClicksOf = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).hostClicks);

    for (const delay of [0, 150]) {
        test(`8 notches of 100 px; the guest shrinks ${delay} ms after the first wheel event it sees; the user clicks 350 ms after the scroll stopped`, async ({ sandbox, page, browserName }) => {
            await mountAboveThePointer(sandbox, page);
            await sandbox.call('arm', delay);
            for (let i = 0; i < 8; i++) {
                await page.mouse.wheel(0, 100);
                await page.waitForTimeout(60);
            }
            await page.waitForTimeout(350);
            expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(800);
            const outcome = await clickWhereThePointerRests(sandbox, page);

            console.log(`MEASURED ${browserName} BD11:OPEN-1 ${JSON.stringify(outcome)}`);
            // ledger: wheel-under-resting-pointer (Firefox forwards the guest no wheel event of this gesture)
            if (browserName !== 'firefox') expect(outcome.guest.shrunkTo, 'the guest saw a wheel event and shrank').not.toBeNull();
            expect(outcome.hostClicks, "the host page's control was clicked").toEqual([]);
            expect(outcome.heightBeforeClick, 'the element kept its height').toBe(400);
            expect(outcome.written, 'no height was written').toEqual([]);
        });
    }

    test('32 notches of 25 px with no pause; the guest shrinks at the first wheel event it sees', async ({ sandbox, page, browserName }) => {
        await mountAboveThePointer(sandbox, page);
        await sandbox.call('arm', 0);
        for (let i = 0; i < 32; i++) await page.mouse.wheel(0, 25);
        await page.waitForTimeout(350);
        const outcome = await clickWhereThePointerRests(sandbox, page);

        console.log(`MEASURED ${browserName} BD11:OPEN-1 ${JSON.stringify(outcome)}`);
        // ledger: wheel-under-resting-pointer (Firefox forwards the guest no wheel event of this gesture)
        if (browserName !== 'firefox') expect(outcome.guest.shrunkTo, 'the guest saw a wheel event and shrank').not.toBeNull();
        expect(outcome.hostClicks, "the host page's control was clicked").toEqual([]);
        expect(outcome.heightBeforeClick, 'the element kept its height').toBe(400);
        expect(outcome.written, 'no height was written').toEqual([]);
    });
});
