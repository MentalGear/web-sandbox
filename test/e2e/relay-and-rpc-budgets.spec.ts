import { test, expect, type SandboxDriver, buildOfMode } from './fixture';
import type { MountConfig } from './fixture';
import { useRecorder } from './recorder';
import { busyShare, describeShare, MARGIN } from './host-share';
import { VIEW_MODES } from './view-modes';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

const recorder = useRecorder();

/**
 * Findings of R1 where the browser decides, on
 * Chromium, Firefox and WebKit. Evidence: what the host page's sandbox-log listener
 * receives (the harness), and host-page timing measured in the host page. The guest's code is given before the mount
 * (sandbox.guest()): through execute() in the network modes, as the entry in sealed mode, which has no execute().
 */

const MODES: Record<string, MountConfig> = {
    cooperative: { mode: 'cooperative' },
    worker: { mode: 'worker' },
    strict: { mode: 'strict', scriptUnsafe: true },
    sealed: { mode: 'sealed', scriptUnsafe: true },
};

// What structured clone refuses, per realm: a document has nodes; every realm has Events, Responses, Proxies,
// WeakMaps, Promises, functions and Symbols.
const UNCLONABLE = `[() => 1, Symbol('s'), new Event('x'), new Response('r'), new Proxy({}, {}), new WeakMap(), Promise.resolve(1), { f() {} }]`;
const UNCLONABLE_TEXT = '[function] Symbol(s) [object Event] [object Response] [object Object] [object WeakMap] [object Promise] [object Object]';

test.describe('R4-1: the console relay never throws', () => {
    for (const [mode, config] of Object.entries(MODES)) {
        test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test(`${mode} mode: a line of values clone refuses arrives with each named by its kind, and the guest's console call does not throw`, async ({ sandbox }) => {
            const guest = sandbox.guest();
            const read = guest.value(`
                const values = ${UNCLONABLE};
                ${mode === 'cooperative' ? 'values.push(document.body);' : ''}
                try { console.log('R41', ...values); return 'logged'; } catch (error) { return 'threw ' + error.name; }`);
            expect(await guest.mount(config)).toBe('ready');
            const outcome = await read();
            expect(outcome).toBe('logged');
            const line = await sandbox.waitForLog(/^R41 /);
            expect(line).toBe(`R41 ${UNCLONABLE_TEXT}${mode === 'cooperative' ? ' [object HTMLBodyElement]' : ''}`);
        });
        });
    }

    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('before the worker is attached: an entry that logs unclonable values at its top level starts, and its lines arrive', async ({ sandbox }) => {
            await sandbox.registerFiles({ 'main.js': `console.log('R41 entry', ${UNCLONABLE}[0], ${UNCLONABLE}[3]); console.log('R41 entry done');` });
            expect(await sandbox.mount({ mode, entry: 'main.js' })).toBe('ready');
            await sandbox.waitForLog('R41 entry done');
            expect(await sandbox.logs()).toContain('R41 entry [function] [object Response]');
            expect(await sandbox.state()).toBe('ready');
        });
    });
});

test.describe('R4-2, R4-6, R4-7: uncaught errors and unhandled rejections reach sandbox-log', () => {
    // WebKit mutes the errors of the guest document's inline scripts and handlers and of a worker's blob: script: it
    // gives "Script error." and no error object (measured), and that is what arrives.
    test('cooperative mode: classic, module and syntax errors, an inline handler and an unhandled rejection are "Uncaught …" lines (WebKit: muted, "Script error.", except the module)', async ({ sandbox, page, browserName }) => {
        expect(await sandbox.mount({
            mode: 'cooperative',
            html: `<button id="b" onclick="throw new Error('inline')">b</button>
                   <script>throw new Error('classic')</script>
                   <script type="module">throw new Error('module')</script>
                   <script>(</script>
                   <script>Promise.reject(new Error('rejected'))</script>`,
        })).toBe('ready');
        await sandbox.waitForLog('Uncaught (in promise) Error: rejected');
        await page.locator('web-sandbox iframe').contentFrame().locator('iframe').contentFrame().locator('#b').click();
        await sandbox.waitForLog('Uncaught Error: module');
        // ledger: webkit-muted-errors
        const muted = browserName === 'webkit';
        if (muted) await expect.poll(async () => (await sandbox.logs()).filter(line => line === 'Uncaught Script error.').length).toBe(3); // classic, syntax, inline
        else await sandbox.waitForLog('Uncaught Error: inline');
        const logs = await sandbox.logs();
        if (!muted) {
            expect(logs).toContain('Uncaught Error: classic');
            expect(logs.some(line => /^Uncaught SyntaxError/.test(line))).toBe(true);
        }
        expect(logs.filter(line => line.startsWith('Uncaught Uncaught'))).toEqual([]);
    });

    for (const mode of ['worker', ...VIEW_MODES] as const) {
        test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test(`${mode} mode: a later uncaught error and an unhandled rejection are one line each, "Uncaught" once (WebKit's worker mode: muted)`, async ({ sandbox, browserName }) => {
            const guest = sandbox.guest();
            const fail = guest.later(`setTimeout(() => { throw new Error('later') }); Promise.reject(new TypeError('promised'));`);
            expect(await guest.mount(MODES[mode]!)).toBe('ready');
            await fail();
            await sandbox.waitForLog('Uncaught (in promise) TypeError: promised');
            // strict mode: the view's Worker object still has the text WebKit mutes in the worker (in-sandbox-view.ts)
            // ledger: webkit-muted-errors
            const line = browserName === 'webkit' && mode === 'worker' ? 'Uncaught Script error.' : 'Uncaught Error: later';
            await sandbox.waitForLog(line);
            const logs = await sandbox.logs();
            expect(logs.filter(entry => entry.includes('later') || entry.includes('Script error'))).toEqual([line]);
            expect(logs.filter(line => line.startsWith('Uncaught Uncaught'))).toEqual([]);
            expect(await sandbox.state()).toBe('ready');
        });
        });
    }

    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('an Error argument arrives as { name, message, stack }', async ({ sandbox, page }) => {
            const guest = sandbox.guest();
            const log = guest.later(`console.error('R47', new RangeError('out'))`);
            expect(await guest.mount({ mode, scriptUnsafe: true })).toBe('ready');
            // a plain object with its own name, message and stack (a cloned Error has no own enumerable fields)
            const detail = page.evaluate(() => new Promise(resolve => {
                document.querySelector('web-sandbox')!.addEventListener('sandbox-log', (event: any) => {
                    const arg = event.detail.args[1];
                    if (event.detail.args[0] === 'R47') resolve({ plain: Object.getPrototypeOf(arg) === Object.prototype, keys: Object.keys(arg).sort(), name: arg.name, message: arg.message, stack: typeof arg.stack });
                });
            }));
            await log();
            expect(await detail).toEqual({ plain: true, keys: ['message', 'name', 'stack'], name: 'RangeError', message: 'out', stack: 'string' });
        });
    });
});

test.describe('R3-3: byte budgets on log lines and RPC messages', () => {
    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('a 64 MiB typed array logged by the guest crosses as a few bytes; an RPC call past the budget is refused in the guest', async ({ sandbox }) => {
            await sandbox.exposeHost('sink', '(...args) => args.length');
            const guest = sandbox.guest();
            const read = guest.value(`
                console.log('R33', new Uint8Array(64 * 1024 * 1024));
                try { await bridge.call('sink', new Uint8Array(34 * 1024 * 1024)); return 'sent'; } catch (error) { return error.code; }`);
            // a positive control: a call within the budget is answered
            const withinBudget = guest.laterValue(`return bridge.call('sink', new Uint8Array(1024 * 1024), 2)`);
            expect(await guest.mount({ mode, scriptUnsafe: true })).toBe('ready');
            const outcome = await read();
            expect(outcome).toBe('ARGS_NOT_TRANSFERABLE');
            expect(await sandbox.waitForLog(/^R33 /)).toMatch(/^R33 \[Uint8Array: past the log line's byte budget/);
            expect(await withinBudget()).toBe(2);
        });

        test('a 3 s flood of maximal log lines (64 strings of 64 Ki characters each) leaves the host page responsive', async ({ sandbox, page, browserName }) => {
            test.setTimeout(30000);
            const guest = sandbox.guest();
            const flood = guest.later(`const s = 'x'.repeat(65536); const args = new Array(64).fill(s); const end = Date.now() + 3000;
                while (Date.now() < end) console.log(...args);
                setTimeout(() => console.log('R33 flood done'), 1100); // the budget refills: a line right after a flood is dropped`);
            expect(await guest.mount({ mode, scriptUnsafe: true })).toBe('ready');
            // the control: the same page with the guest idle; then the 3 s flood, measured within it (./host-share.ts)
            const share = await busyShare(page, () => flood(), { windows: 2, ms: 1250 }, 300);
            await sandbox.waitForLog('R33 flood done', 10000);
            console.log(`MEASURED ${browserName} R3-3 during a log flood: ${describeShare(share)}`);
            // docs/API.md: "a flood never reaches the host page's thread", so nothing past the measure's own margin
            expect(share.busy).toBeLessThanOrEqual(MARGIN);
        });
    });
});

test.describe('R4-8, R2-4: the guest globals say what the docs say', () => {
    for (const [mode, config] of Object.entries(MODES)) {
        test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test(`${mode} mode: sandboxFetch exists without the fetch bridge and rejects with FETCH_NOT_ALLOWED`, async ({ sandbox }) => {
            const guest = sandbox.guest();
            const read = guest.value(`try { await sandboxFetch('https://api.example/'); return 'resolved'; } catch (error) { return error.code; }`);
            expect(await guest.mount(config)).toBe('ready');
            expect(await read()).toBe('FETCH_NOT_ALLOWED');
        });
        });
    }

    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('the worker mints no URL for a type the view would not show (SVG): NOT_FOUND; its bytes stay readable; a PNG gets one', async ({ sandbox }) => {
            await sandbox.registerFiles({ 'i.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'p.png': { base64: 'iVBORw0KGgo=' } });
            const guest = sandbox.guest();
            const read = guest.value(`
                let svg;
                try { svg = sandboxFiles.url('i.svg'); } catch (error) { svg = error.code; }
                return [svg, (await sandboxFiles.text('i.svg')).length > 0, sandboxFiles.url('p.png').startsWith('blob:')];`);
            expect(await guest.mount({ mode, scriptUnsafe: true })).toBe('ready');
            expect(await read()).toEqual(['NOT_FOUND', true, true]);
        });
    });
});

test.describe("R2-2 (cooperative-mode limit, measured): a modifier click opens a new top-level window", () => {
    // A user's own Ctrl+click on the guest's link or form button opens a new tab in Chromium, and for the form it skips
    // form-action 'none', so the form's fields reach the listener (Firefox opens the link, never the form; Playwright's
    // WebKit opens none: it opens no tab for a user's own Ctrl+click either, worker-globals-and-termination.spec.ts,
    // V3's control, a measurement limit). A click the guest's own script synthesizes (dispatchEvent) opens one in Firefox
    // only within a user's transient activation (after any click in the guest), and in no other engine: Chromium 159
    // ignores the modifier of a synthesized click. No capability is involved for the link: no allow-popups. The form needs
    // allow-forms, which is therefore an unsafe capability (the owner's decision on R1:R2-2): `capabilities` drops it,
    // only `unsafeCapabilities` grants it. Strict mode has no guest script in its view, so nothing can synthesize a click
    // there; the view also ignores synthetic events (ADR-005).
    const LINK = (origin: string) => `<a id="l" href="${origin}/r22-link">l</a><div id="g" style="width:300px;height:100px;background:#ccc">g</div>`;
    const FORM = (origin: string) => `<form action="${origin}/r22-form" method="get"><input name="q" value="secret"><button id="b">b</button></form><div id="g" style="width:300px;height:100px;background:#ccc">g</div>`;
    // the button first, at the frame's top left, so that a user's click at its corner lands on it
    const FORM_BUTTON_FIRST = (origin: string) => `<form action="${origin}/r22-form" method="get"><button id="b" style="display:block;width:200px;height:40px">b</button><input type="hidden" name="q" value="secret"></form>`;
    const modifierClick = (id: string) => `document.getElementById('${id}').dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))`;

    const SCRIPTS: MountConfig = { capabilities: ['allow-scripts'] };
    const FORMS: MountConfig = { capabilities: ['allow-scripts'], unsafeCapabilities: ['allow-forms'] };

    type Act = (sandbox: SandboxDriver) => Promise<void>;
    const synthesized = (script: string): Act => async sandbox => { await sandbox.run(script); };
    // the user's own Ctrl+click at the frame's top left corner (its first element)
    const usersCtrlClick: Act = async sandbox => {
        const page = sandbox.page;
        const box = (await page.locator('web-sandbox').boundingBox())!;
        await page.keyboard.down('Control');
        await page.mouse.click(box.x + 20, box.y + 20);
        await page.keyboard.up('Control');
    };

    async function measure(sandbox: SandboxDriver, html: string, config: MountConfig, act: Act, gesture: boolean) {
        expect(await sandbox.mount({ mode: 'cooperative', ...config, html })).toBe('ready');
        const page = sandbox.page;
        let opened = 0;
        page.context().on('page', () => { opened++; });
        if (gesture) {
            const box = (await page.locator('web-sandbox').boundingBox())!;
            await page.mouse.click(box.x + 100, box.y + 60); // the user clicks the guest's plain <div>
        }
        recorder.clear();
        await act(sandbox);
        await page.waitForTimeout(2000);
        return { opened, heard: recorder.paths('blocked').filter(path => path.startsWith('/r22-')) };
    }

    for (const gesture of [false, true]) {
        test(`a link, ${gesture ? 'after a user click' : 'with no user gesture'}, synthesized modifier click: ${gesture ? 'Firefox opens it' : 'no engine opens it'}`, async ({ sandbox, browserName }) => {
            // ledger: modifier-click-links
            const opens = gesture && browserName === 'firefox';
            expect(await measure(sandbox, LINK(recorder.blocked), SCRIPTS, synthesized(modifierClick('l')), gesture)).toEqual(opens ? { opened: 1, heard: ['/r22-link'] } : { opened: 0, heard: [] });
        });

        test(`a form submit with unsafeCapabilities: ['allow-forms'], ${gesture ? 'after a user click' : 'with no user gesture'}, synthesized modifier click: no engine submits it`, async ({ sandbox }) => {
            // ledger: modifier-click-links
            expect(await measure(sandbox, FORM(recorder.blocked), FORMS, synthesized(modifierClick('b')), gesture)).toEqual({ opened: 0, heard: [] });
        });
    }

    test("a user's own Ctrl+click on the form's button with unsafeCapabilities: ['allow-forms']: Chromium submits it in a new tab past form-action 'none'", async ({ sandbox, browserName }) => {
        // ledger: modifier-click-links
        test.skip(browserName !== 'chromium', "Firefox submits no form from a modifier click, and Playwright's WebKit opens no tab for one");
        expect(await measure(sandbox, FORM_BUTTON_FIRST(recorder.blocked), FORMS, usersCtrlClick, false)).toEqual({ opened: 1, heard: ['/r22-form?q=secret'] });
    });

    test("control: the same form submitted without a modifier is refused by form-action 'none' on every engine", async ({ sandbox }) => {
        expect(await measure(sandbox, FORM(recorder.blocked), FORMS, synthesized(`document.getElementById('b').click()`), false)).toEqual({ opened: 0, heard: [] });
    });

    test("R2-2 decided: capabilities: ['allow-forms'] is refused, and without it the user's Ctrl+click submits nothing on any engine (the opt-in above is the positive control)", async ({ sandbox }) => {
        const refused: MountConfig = { capabilities: ['allow-scripts', 'allow-forms' as any] };
        await expect(measure(sandbox, FORM_BUTTON_FIRST(recorder.blocked), refused, usersCtrlClick, false)).rejects.toThrow('[Sandbox] start(): "allow-forms" is not allowed in "capabilities".');
        // the config the embedder is left with once it takes the capability out
        const without: MountConfig = { capabilities: ['allow-scripts'] };
        expect(await measure(sandbox, FORM_BUTTON_FIRST(recorder.blocked), without, usersCtrlClick, false)).toEqual({ opened: 0, heard: [] });
    });
});

export type { SandboxDriver };
