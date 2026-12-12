import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { WATCHDOG_MIN_TIMEOUT_MS } from '@src/lib/watchdog';

/**
 * A termination holds until reset() (S107, BD10:EMBEDDER-4): an app that terminate() or the library ended (here the
 * watchdog) stays `terminated` when its element is only moved in the DOM (a framework reordering keyed nodes, a panel
 * moved into a modal), removed and inserted again, or adopted into another document and back. Its entry does not run
 * again and no host method is called; reset() builds it again, once. A running element that is moved is built again, as
 * a removal and an insertion build it (docs/API.md, Lifecycle). Sealed mode, at its default configuration.
 */

// The entry announces each of its runs through the host method `hello`, and exposes a method the host can call.
const ENTRY = `bridge.call('hello', 'entry ran').catch(() => {}); bridge.expose('peek', () => 'alive');`;
const LOOPING_ENTRY = `bridge.call('hello', 'entry ran').then(() => { setTimeout(() => { for (;;) {} }, 200); });`;

test.describe('sealed mode: a termination holds until reset()', () => {
    test.beforeEach(async ({ sandbox, page }) => {
        await page.evaluate(() => { (window as any).hellos = 0; });
        await sandbox.exposeHost('hello', '() => { window.hellos++; return "ok"; }');
    });

    // Every move the element can make, each checked right after it: the state, the frames and the `ready` events; then
    // a wait in which a build, had one started, would have run the entry. What a call gets then.
    async function moveAround(page: Page) {
        return page.evaluate(async () => {
            const el = document.querySelector('web-sandbox') as any;
            const box = document.createElement('div');
            document.body.appendChild(box);
            let readies = 0;
            el.addEventListener('ready', () => readies++);
            const seen: string[] = [];
            const look = (label: string) => seen.push(`${label}: ${el.state}, ${el.shadowRoot.querySelectorAll('iframe').length} frame(s)`);
            box.appendChild(el);
            look('moved into another container');
            el.remove();
            look('removed');
            await new Promise(resolve => setTimeout(resolve, 200));
            document.body.appendChild(el);
            look('inserted again');
            document.implementation.createHTMLDocument('').body.appendChild(el);
            look('adopted into another document');
            box.appendChild(el);
            look('back');
            await new Promise(resolve => setTimeout(resolve, 1500));
            look('1.5 s later');
            const call = await el.call('peek').then((value: unknown) => `resolved ${String(value)}`, (error: any) => `rejected ${error?.code}`);
            return { seen, readies, call, hellos: (window as any).hellos as number };
        });
    }

    const STAYS_TERMINATED = {
        seen: ['moved into another container', 'removed', 'inserted again', 'adopted into another document', 'back', '1.5 s later'].map(label => `${label}: terminated, 0 frame(s)`),
        readies: 0,
        call: 'rejected TERMINATED',
        hellos: 1,
    };

    // reset() builds the app again: one more run of its entry, once it is ready
    async function resetRunsItOnce(sandbox: SandboxDriver, page: Page) {
        expect(await sandbox.reset()).toBe('ready');
        await page.waitForFunction(() => (window as any).hellos === 2);
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => (window as any).hellos)).toBe(2);
    }

    test('terminate(), then moves: terminated, the entry does not run again, no host method is called; reset() runs it once', async ({ sandbox, page }) => {
        await sandbox.registerFiles({ 'main.js': ENTRY });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        await page.waitForFunction(() => (window as any).hellos === 1);
        await page.evaluate(() => (document.querySelector('web-sandbox') as any).terminate('the embedder ended this app'));
        expect(await moveAround(page)).toEqual(STAYS_TERMINATED);
        expect((await sandbox.terminations()).map(record => record.reason)).toEqual(['the embedder ended this app']);
        await resetRunsItOnce(sandbox, page);
        expect(await sandbox.call('peek')).toBe('alive');
    });

    test("the library's own termination (the watchdog), then moves: terminated, the entry does not run again; reset() runs it once", async ({ sandbox, page }) => {
        await sandbox.registerFiles({ 'main.js': LOOPING_ENTRY });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', watchdogTimeout: WATCHDOG_MIN_TIMEOUT_MS })).toBe('ready');
        await page.waitForFunction(() => (document.querySelector('web-sandbox') as any).state === 'terminated', null, { timeout: 15_000 });
        expect((await sandbox.terminations()).map(record => record.reason)).toEqual(['the guest stopped responding (watchdog)']);
        expect(await moveAround(page)).toEqual(STAYS_TERMINATED);
        expect(await sandbox.terminations()).toHaveLength(1);
        await resetRunsItOnce(sandbox, page);
    });

    test('terminate() while the element is out of the document: its insertion builds nothing', async ({ sandbox, page }) => {
        await sandbox.registerFiles({ 'main.js': ENTRY });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        await page.waitForFunction(() => (window as any).hellos === 1);
        const report = await page.evaluate(async () => {
            const el = document.querySelector('web-sandbox') as any;
            el.remove();
            const removed = el.state;
            el.terminate('ended while out of the document');
            document.body.appendChild(el);
            const inserted = el.state;
            await new Promise(resolve => setTimeout(resolve, 1500));
            return { removed, inserted, later: el.state, frames: el.shadowRoot.querySelectorAll('iframe').length, hellos: (window as any).hellos };
        });
        expect(report).toEqual({ removed: 'idle', inserted: 'terminated', later: 'terminated', frames: 0, hellos: 1 });
        await resetRunsItOnce(sandbox, page);
    });

    test('a running element that is moved is built again: loading at once, then ready, its entry run and its host method called a second time', async ({ sandbox, page }) => {
        await sandbox.registerFiles({ 'main.js': ENTRY });
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        await page.waitForFunction(() => (window as any).hellos === 1);
        const report = await page.evaluate(async () => {
            const el = document.querySelector('web-sandbox') as any;
            const box = document.createElement('div');
            document.body.appendChild(box);
            const ready = new Promise(resolve => el.addEventListener('ready', () => resolve(el.state), { once: true }));
            box.appendChild(el);
            const moved = el.state;
            return { moved, atReady: await ready };
        });
        expect(report).toEqual({ moved: 'loading', atReady: 'ready' });
        await page.waitForFunction(() => (window as any).hellos === 2);
        expect(await sandbox.call('peek')).toBe('alive');
        expect(await sandbox.terminations()).toEqual([]);
    });
});
