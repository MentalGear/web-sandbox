import { test, expect, type MountConfig, buildOfMode } from './fixture';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

/**
 * Findings of R3 where the browser decides, on Chromium, Firefox and WebKit: what structured clone makes
 * of an error nested in a logged value (R3:C-3), when a custom element's lifecycle callbacks run during a move (R3:L-1), and
 * when structured clone runs an argument's getter (R3:L-2). The library's own logic is
 * unit-tested in test/unit/rpc-bounds-and-call-limits.test.ts. The guest's code is given before the mount
 * (sandbox.guest()): through execute() in the network modes, as the entry in sealed mode, which has no execute().
 */

const MODES: Record<string, MountConfig> = {
    cooperative: { mode: 'cooperative' },
    worker: { mode: 'worker' },
    strict: { mode: 'strict', scriptUnsafe: true },
    sealed: { mode: 'sealed', scriptUnsafe: true },
};

test.describe('C-3: an error nested in a logged value crosses as { name, message, stack }', () => {
    for (const [mode, config] of Object.entries(MODES)) {
        test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test(`${mode} mode: in an object, an array and Promise.allSettled results; no line says "byte budget"`, async ({ sandbox, page }) => {
            const guest = sandbox.guest();
            const logNested = guest.later(`Promise.allSettled([Promise.reject(new TypeError('t'))]).then(settled => console.log('NESTED', { error: new Error('boom') }, [new RangeError('r')], settled))`);
            expect(await guest.mount(config)).toBe('ready');
            await page.evaluate(() => {
                (window as any).details = [];
                document.querySelector('web-sandbox')!.addEventListener('sandbox-log', (event: any) => {
                    if (event.detail.args[0] === 'NESTED') (window as any).details.push(event.detail.args);
                });
            });
            await logNested();
            const args = await page.waitForFunction(() => (window as any).details[0]).then(handle => handle.jsonValue());
            expect(args).toEqual([
                'NESTED',
                { error: { name: 'Error', message: 'boom', stack: expect.any(String) } },
                [{ name: 'RangeError', message: 'r', stack: expect.any(String) }],
                [{ status: 'rejected', reason: { name: 'TypeError', message: 't', stack: expect.any(String) } }],
            ]);
        });
        });
    }
});

test.describe('L-1: moved from a terminated listener after a refused build, the element is terminated, not idle', () => {
    // a build the library refuses once it has begun (start() itself refuses what it can decide without a parse: an old
    // mode, an entry that names no file)
    for (const [name, app] of [
        ['an entry that calls import()', { entry: 'main.js', files: { 'main.js': "import('./other.js');" } }],
    ] as const) {
        test(name, async ({ sandbox, page }) => {
            expect(await sandbox.mount({ mode: 'cooperative' })).toBe('ready');
            const result = await page.evaluate(async (app) => {
                const el = document.createElement('web-sandbox') as any;
                const slot = document.createElement('div');
                document.body.appendChild(slot);
                const events: string[] = [];
                el.addEventListener('ready', () => events.push('ready'));
                el.addEventListener('terminated', (event: CustomEvent) => {
                    events.push('terminated');
                    slot.appendChild(el);
                });
                el.start(app, { mode: 'strict' });
                document.querySelector('web-sandbox')!.replaceWith(el);
                await new Promise(resolve => setTimeout(resolve, 300));
                const code = await el.call('anything').then(() => 'resolved', (error: any) => error.code);
                return { connected: el.isConnected, state: el.state, frames: el.shadowRoot.querySelectorAll('iframe').length, events, code };
            }, app as Record<string, unknown>);
            expect(result).toEqual({ connected: true, state: 'terminated', frames: 0, events: ['terminated'], code: 'TERMINATED' });
        });
    }
});

test.describe("L-2: a call whose argument's getter ends the environment settles", () => {
    for (const end of ['terminate', 'remove', 'reset']) {
        test(`${end}() in the getter: TERMINATED at once`, async ({ sandbox, page }) => {
            expect(await sandbox.mount({ mode: 'cooperative' })).toBe('ready');
            await sandbox.exposeGuest('echo', '(value) => value');
            const outcome = await page.evaluate(async (end) => {
                const el = document.querySelector('web-sandbox') as any;
                const call = el.callWithTimeout(0, 'echo', { get x() { el[end](); return 1; } });
                return Promise.race([
                    call.then(() => 'resolved', (error: any) => error.code),
                    new Promise(resolve => setTimeout(() => resolve('never settled'), 2000)),
                ]);
            }, end);
            expect(outcome).toBe('TERMINATED');
        });
    }
});

test.describe('M-2: callLimits, a lower budget than the default', () => {
    for (const [mode, config] of Object.entries(MODES)) {
        test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test(`${mode} mode: maxPerSecond 10: the guest's 11th call in one second is refused BUSY before it is sent; the host method ran 10 times`, async ({ sandbox, page }) => {
            await page.evaluate(() => { (window as any).hostRuns = 0; });
            await sandbox.exposeHost('count', '() => ++window.hostRuns');
            const guest = sandbox.guest();
            const read = guest.value(`
                const calls = [];
                for (let i = 0; i < 11; i++) calls.push(bridge.call('count').then(() => 'ok', (error) => error.code));
                return Promise.all(calls);
            `);
            expect(await guest.mount({ ...config, callLimits: { maxPerSecond: 10 } })).toBe('ready');
            const outcomes = await read();
            expect(outcomes).toEqual([...Array(10).fill('ok'), 'BUSY']);
            expect(await page.evaluate(() => (window as any).hostRuns)).toBe(10);
        });
        });
    }
});
