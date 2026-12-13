import type { Page, Route } from '@playwright/test';
import { test, expect, HARNESS, ORIGIN, buildOfMode, type SandboxDriver } from './fixture';
import { covering } from './realistic-host';
import { CLOCK_STEP } from './clock-step';

/**
 * The guest's code runs in one agent, whatever the headers (BD12:REALM-1; worker-globals.ts, ONE_AGENT_ABSENT). WebKit's
 * `blob:` worker reads `crossOriginIsolated` true under its document's `Cross-Origin-Embedder-Policy: require-corp`, with
 * or without `Cross-Origin-Opener-Policy`, while the host page and the worker's document read false, and its structured
 * clone then shares a shared memory with the agent that receives it; Chromium's and Firefox's read false and refuse it.
 * Each case measures that with a control outside the library: a plain `blob:` worker of a document under the same
 * headers, which reads isolated where the engine isolates it.
 *
 * - Sealed mode: the header on the served file (the harness's `sealed-document.html`, answered through the browser's
 *   route with the header added, which records that it served it to the frame), on a plain host page; the control is a
 *   frame of the host page's whose document the route serves with the same headers. Strict and worker mode have no
 *   served file: the worker's document is a `srcdoc` document of the host page's, so the header that reaches it is the
 *   host page's own (`require-corp` without COOP, which does not isolate the host page); the control is a sandboxed
 *   `srcdoc` frame of the host page's, as the library's.
 * - Each is ready on every engine, under `require-corp` and under `credentialless` (which WebKit does not isolate), and its
 *   guest has no `crossOriginIsolated`, `Worker`, `SharedWorker`, `postMessage` or `SharedArrayBuffer`; sealed mode's has
 *   no `WebAssembly` either, so nothing tells it the header.
 * - The guest's clock: its smallest step of `performance.now()` is the same with `require-corp` as without it, on every
 *   engine, also where WebKit isolates its worker (SEALED_REACH's coep `performance` cell rests on it).
 * - Strict mode with `scriptUnsafe` (which keeps `WebAssembly`) under the host page's `require-corp`: a shared
 *   `WebAssembly.Memory` and a view of its buffer leave by no route of the library's (a call's arguments, a result, a
 *   log line, a guest write), on WebKit by the library's measure, which refuses them by kind where the clone would share
 *   them. What it can still learn there is that the header is sent: a shared memory posts on a channel of its own.
 * - Cooperative mode, as it is (docs/API.md#host-page-policy states it): its guest document starts workers of its own,
 *   which on WebKit under the host page's `require-corp` share a WebAssembly memory with one another; elsewhere, and
 *   without the header, posting one throws.
 */

type Headers = Record<string, string>;

const COEP: Headers = { 'cross-origin-embedder-policy': 'require-corp' };
const COOP_COEP: Headers = { 'cross-origin-opener-policy': 'same-origin', ...COEP };
const CREDENTIALLESS: Headers = { 'cross-origin-embedder-policy': 'credentialless' };

// What the guest reads of its own scope.
const READ_SCOPE = `return {
    named: 'crossOriginIsolated' in self,
    Worker: typeof Worker,
    SharedWorker: typeof SharedWorker,
    postMessage: typeof postMessage,
    WebAssembly: typeof WebAssembly,
    SharedArrayBuffer: typeof SharedArrayBuffer,
};`;

const ONE_AGENT = { named: false, Worker: 'undefined', SharedWorker: 'undefined', postMessage: 'undefined', SharedArrayBuffer: 'undefined' };

/** A response the route answered: the kind of the request, and the response's headers. */
interface Served {
    readonly type: string;
    readonly headers: Headers;
}

/** Answers `url` with the server's response and `headers` added to it; returns what it served, as it serves it. */
async function withHeaders(page: Page, url: string, headers: Headers): Promise<Served[]> {
    const served: Served[] = [];
    await page.route(url, async (route: Route) => {
        const response = await route.fetch();
        const sent = { ...response.headers(), ...headers };
        served.push({ type: route.request().resourceType(), headers: sent });
        await route.fulfill({ response, headers: sent });
    });
    return served;
}

/** Whether a document's response in `served` carried the embedder policy of `headers` (none, for the control). */
const documentServedWith = (served: readonly Served[], headers: Headers): boolean => {
    const documents = served.filter(entry => entry.type === 'document');
    const policy = headers['cross-origin-embedder-policy'];
    return documents.length > 0 && documents.every(entry => entry.headers['cross-origin-embedder-policy'] === policy);
};

/** Whether `browserName`'s `blob:` worker reads isolated, and its clone shares memory, under its document's `require-corp`. */
// ledger: worker-coep-isolation
const workerIsolatedBy = (browserName: string) => browserName === 'webkit';

/** Whether a plain `blob:` worker of a document under `headers` reads isolated on `browserName` (WebKit, `require-corp`). */
const controlIsolated = (browserName: string, headers: Headers) => workerIsolatedBy(browserName) && headers['cross-origin-embedder-policy'] === 'require-corp';

// The control's worker: it reads its own isolation and posts it.
const CONTROL_WORKER = 'postMessage(self.crossOriginIsolated === true);';
// A document that starts the control's worker and posts what it read to the window above it.
const CONTROL_SCRIPT = `const url = URL.createObjectURL(new Blob([${JSON.stringify(CONTROL_WORKER)}], { type: 'text/javascript' }));
const worker = new Worker(url);
worker.onmessage = (event) => parent.postMessage({ control: event.data }, '*');
worker.onerror = () => parent.postMessage({ control: 'error' }, '*');`;

/** Frames `src` (a URL) or `srcdoc` (sandboxed, as the library's documents are) on the host page; resolves with what its worker read. */
async function controlReads(page: Page, frame: { src: string } | { srcdoc: string }): Promise<unknown> {
    return page.evaluate((frame) => new Promise((resolve) => {
        const element = document.createElement('iframe');
        const listener = (event: MessageEvent) => {
            if (event.source !== element.contentWindow || !event.data || !('control' in event.data)) return;
            window.removeEventListener('message', listener);
            element.remove();
            resolve(event.data.control);
        };
        window.addEventListener('message', listener);
        if ('src' in frame) element.src = frame.src;
        else {
            element.sandbox.add('allow-scripts');
            element.srcdoc = frame.srcdoc;
        }
        document.body.append(element);
    }), frame);
}

test.describe('sealed mode: COEP require-corp on the served file, on a plain host page', () => {
    for (const [name, headers] of [['COOP same-origin and COEP require-corp', COOP_COEP], ['COEP require-corp alone', COEP], ['COEP credentialless', CREDENTIALLESS], ['no header (the control)', {}]] as const) {
        test(`${name}: ready, and the guest has one agent, no crossOriginIsolated and nothing to make shared memory with`, async ({ sandbox, page, browserName }) => {
            const served = await withHeaders(page, `${ORIGIN}/dist/sealed-document.html`, headers);
            const control = `${ORIGIN}/__worker-isolation-control.html`;
            await page.route(control, route => route.fulfill({ status: 200, contentType: 'text/html', headers, body: `<!DOCTYPE html><script>${CONTROL_SCRIPT}</script>` }));
            await sandbox.open();
            expect(await page.evaluate(() => self.crossOriginIsolated), 'the host page is not isolated').toBe(false);
            // the control: a plain blob: worker of a document under the same headers reads isolated where the engine isolates it
            // ledger: worker-coep-isolation
            expect(await controlReads(page, { src: control }), covering('coep', "the engine's own blob: worker under the served headers")).toBe(controlIsolated(browserName, headers));
            const program = sandbox.guest();
            const read = program.value<unknown>(READ_SCOPE);
            expect(await program.mount({ mode: 'sealed' }), covering('coep', 'the served file\'s header does not stop the sandbox')).toBe('ready');
            expect(documentServedWith(served, headers), 'the frame\'s navigation got the served file with these headers').toBe(true);
            expect(await read(), covering('coep', "the guest's one agent reads nothing of the header")).toEqual({ ...ONE_AGENT, WebAssembly: 'undefined' });
        });
    }

    test("the guest's clock: its smallest step is the same with COEP require-corp on the served file as without it", async ({ sandbox, page, browserName }) => {
        const steps = [];
        for (const headers of [{}, COEP]) steps.push(await guestClockStep(sandbox, page, 'sealed', `${ORIGIN}/dist/sealed-document.html`, headers));
        const [without, withHeader] = steps;
        console.log(`MEASURED ${browserName} sealed guest's performance.now() step (ms): without the header ${without}, with require-corp ${withHeader}`);
        expect(without, 'a step was measured').toBeGreaterThan(0);
        expect(withHeader, covering('coep', "the guest's clock keeps the resolution of an agent that is not isolated")).toBe(without);
    });
});

/**
 * The guest's smallest step of performance.now(), in `mode`, with `headers` on the response at `url` (the served file in
 * sealed mode, the host page in the others), which the route is shown to have served.
 */
async function guestClockStep(sandbox: SandboxDriver, page: Page, mode: 'sealed' | 'strict' | 'worker', url: string, headers: Headers): Promise<number> {
    await page.unrouteAll();
    const served = await withHeaders(page, url, headers);
    await sandbox.open();
    const program = sandbox.guest();
    const read = program.value<number>(CLOCK_STEP);
    expect(await program.mount({ mode })).toBe('ready');
    expect(documentServedWith(served, headers), `${url} was served with ${JSON.stringify(headers)}`).toBe(true);
    return read();
}

for (const mode of ['strict', 'worker'] as const) {
    test.describe(`${mode} mode: COEP require-corp on the host page, without COOP`, () => {
        test.use({ build: buildOfMode(mode) });

        for (const [name, headers] of [['COEP require-corp', COEP], ['COEP credentialless', CREDENTIALLESS], ['no header (the control)', {}]] as const) {
            test(`${name}: ready, and the guest has one agent and no crossOriginIsolated`, async ({ sandbox, page, browserName }) => {
                const served = await withHeaders(page, HARNESS, headers);
                await sandbox.open();
                expect(documentServedWith(served, headers), 'the host page was served with these headers').toBe(true);
                expect(await page.evaluate(() => self.crossOriginIsolated), 'COEP alone does not isolate the host page').toBe(false);
                // the control: a plain blob: worker of a sandboxed srcdoc frame of the host page's, as the library's worker is
                // ledger: worker-coep-isolation
                expect(await controlReads(page, { srcdoc: `<script>${CONTROL_SCRIPT}</script>` }), covering('coep', "the engine's own blob: worker under the host page's headers")).toBe(controlIsolated(browserName, headers));
                const program = sandbox.guest();
                const read = program.value<unknown>(READ_SCOPE);
                expect(await program.mount({ mode }), covering('coep', "the host page's header does not stop the sandbox")).toBe('ready');
                // scriptUnsafe (the baseline config) keeps WebAssembly
                expect(await read(), covering('coep', "the guest's one agent")).toEqual({ ...ONE_AGENT, WebAssembly: 'object' });
            });
        }

        test("the guest's clock: its smallest step is the same with COEP require-corp on the host page as without it", async ({ sandbox, page, browserName }) => {
            const steps = [];
            for (const headers of [{}, COEP]) steps.push(await guestClockStep(sandbox, page, mode, HARNESS, headers));
            const [without, withHeader] = steps;
            console.log(`MEASURED ${browserName} ${mode} guest's performance.now() step (ms): without the header ${without}, with require-corp ${withHeader}`);
            expect(without, 'a step was measured').toBeGreaterThan(0);
            expect(withHeader, covering('coep', "the guest's clock keeps the resolution of an agent that is not isolated")).toBe(without);
        });
    });
}

// The guest's routes out of its agent, each tried with a shared WebAssembly.Memory and with a view of its buffer.
const SHARED_ROUTES = `
const shared = () => new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
const outcome = async (promise) => { try { return { resolved: await promise }; } catch (e) { return { code: e.code, message: e.message }; } };
const memory = shared();
const view = new Uint8Array(memory.buffer, 0, 4);
view.set([1, 2, 3, 4]);
let ownChannel;
try {
    const channel = new MessageChannel();
    channel.port1.postMessage(memory);
    channel.port1.close();
    channel.port2.close();
    ownChannel = 'posted';
} catch (e) {
    ownChannel = e.name;
}
console.log('BD12:REALM-1 line', memory, view, { nested: [view] });
return {
    ownChannel,
    memoryCall: await outcome(bridge.call('take', memory)),
    viewCall: await outcome(bridge.call('take', { nested: [view] })),
    memoryWrite: await outcome(sandboxFiles.write('memory.bin', memory)),
    viewWrite: await outcome(sandboxFiles.write('view.bin', view)),
};`;

test.describe('strict mode with scriptUnsafe: shared memory leaves the guest by no route of the library', () => {
    test.use({ build: 'network' });

    for (const [name, headers] of [['COEP require-corp on the host page', COEP], ['no header (the control)', {}]] as const) {
        test(`${name}: a call, a result, a log line and a write refuse a shared WebAssembly.Memory and a view of it`, async ({ sandbox, page, browserName }) => {
            await withHeaders(page, HARNESS, headers);
            await sandbox.open();
            await page.evaluate(() => {
                (window as any).e2eTook = [];
                (window as any).e2eLogArgs = [];
                window.addEventListener('sandbox-log', (event: Event) => {
                    const args = (event as CustomEvent).detail?.args ?? [];
                    if (String(args[0]).startsWith('BD12:REALM-1')) (window as any).e2eLogArgs.push(args.map((arg: unknown) => Object.prototype.toString.call(arg) + ' ' + String(arg)));
                }, true);
            });
            await sandbox.exposeHost('take', '(value) => { window.e2eTook.push(Object.prototype.toString.call(value)); return "taken"; }');
            const program = sandbox.guest();
            program.expose('giveMemory', '() => new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true })');
            program.expose('giveView', '() => [new Int32Array(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer)]');
            const routes = program.value<Record<string, { code?: string; message?: string; resolved?: unknown } | string>>(SHARED_ROUTES);
            expect(await program.mount({ mode: 'strict', scriptUnsafe: true, guestWrites: true })).toBe('ready');
            const read = await routes();
            const shares = headers === COEP && workerIsolatedBy(browserName);

            // the guest's own channel, in its own agent: the one place the header shows (a fact of the deployment)
            expect(read.ownChannel, covering('coep', 'a shared memory posts on the guest\'s own channel only where the clone shares it')).toBe(shares ? 'posted' : 'DataCloneError');

            // a call's arguments: refused before anything is posted, and the host's method never runs
            // ledger: shared-memory-view-clone
            const argsRefusal = (kind: string) => shares ? `RPC arguments hold an unsupported value: ${kind}` : 'RPC arguments are not transferable: they hold a value structured clone cannot carry';
            expect(read.memoryCall, covering('coep', 'a call carries no shared memory')).toEqual({ code: 'ARGS_NOT_TRANSFERABLE', message: argsRefusal('WebAssembly.Memory') });
            expect(read.viewCall, covering('coep', 'a call carries no shared memory')).toEqual({ code: 'ARGS_NOT_TRANSFERABLE', message: argsRefusal('SharedArrayBuffer') });
            expect(await page.evaluate(() => (window as any).e2eTook), "the host's method never ran").toEqual([]);

            // a result: the host's call rejects, with no value
            for (const method of ['giveMemory', 'giveView']) {
                expect(await sandbox.callOutcome(method), covering('coep', 'a result carries no shared memory')).toMatchObject({ status: 'rejected', code: 'RESULT_NOT_TRANSFERABLE' });
            }

            // a log line: each argument reaches the host page as a string that names its kind
            await sandbox.waitForLog('BD12:REALM-1 line');
            const [line] = await page.evaluate(() => (window as any).e2eLogArgs) as string[][];
            // ledger: shared-memory-view-clone
            const logged = shares
                ? ['[unsupported value: WebAssembly.Memory]', '[unsupported value: SharedArrayBuffer]', '[unsupported value: SharedArrayBuffer]']
                : ['[object WebAssembly.Memory]', '[object Uint8Array]', '[object Object]'];
            expect(line, covering('coep', 'a log line carries no shared memory')).toEqual(['[object String] BD12:REALM-1 line', ...logged.map(text => `[object String] ${text}`)]);

            // a write: the Memory is no file's content, and a view's bytes are copied into a buffer of their own
            expect(read.memoryWrite).toMatchObject({ code: 'INVALID_FILE' });
            expect(read.viewWrite).toEqual({ resolved: undefined });
            const written = await page.evaluate(() => {
                const write = (document.querySelector('web-sandbox') as any).listGuestWrites().find((entry: { path: string }) => entry.path === 'view.bin');
                const bytes = write.content.bytes() as Uint8Array;
                return { shared: Object.prototype.toString.call(bytes.buffer), bytes: [...bytes] };
            });
            expect(written, covering('coep', 'a write carries a copy of the bytes')).toEqual({ shared: '[object ArrayBuffer]', bytes: [1, 2, 3, 4] });
        });
    }
});

// Two workers of the cooperative guest's document: the first makes a shared WebAssembly memory and posts it to the second
// on a channel between them; the second writes 42 into it; the first reads it back.
const TWO_WORKERS = `
const source = (code) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
const first = new Worker(source(\`onmessage = (e) => {
    const port = e.ports[0];
    let memory;
    try {
        memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
        port.postMessage(memory);
    } catch (error) {
        postMessage({ posted: error.name });
        return;
    }
    port.onmessage = () => postMessage({ posted: 'posted', read: new Int32Array(memory.buffer)[0], isolated: self.crossOriginIsolated });
};\`));
const second = new Worker(source(\`onmessage = (e) => {
    const port = e.ports[0];
    port.onmessage = (m) => { new Int32Array(m.data.buffer)[0] = 42; port.postMessage('written'); };
};\`));
const channel = new MessageChannel();
second.postMessage(0, [channel.port2]);
first.postMessage(0, [channel.port1]);
return await new Promise((resolve) => {
    first.onmessage = (e) => resolve(e.data);
    first.onerror = (e) => resolve({ error: String(e.message) });
});`;

test.describe("cooperative mode, as it is: its guest document's own workers under the host page's COEP", () => {
    test.use({ build: 'network' });

    for (const [name, headers] of [['COEP require-corp', COEP], ['no header (the control)', {}]] as const) {
        test(`${name}: two workers of the guest's share a memory only where the engine isolates them`, async ({ sandbox, page, browserName }) => {
            const served = await withHeaders(page, HARNESS, headers);
            await sandbox.open();
            expect(documentServedWith(served, headers), 'the host page was served with these headers').toBe(true);
            expect(await sandbox.mount({ mode: 'cooperative' })).toBe('ready');
            const shares = controlIsolated(browserName, headers);
            // ledger: worker-coep-isolation
            expect(await sandbox.inGuest(TWO_WORKERS), covering('coep', "cooperative mode's workers, as docs/API.md states them")).toEqual(shares ? { posted: 'posted', read: 42, isolated: true } : { posted: 'DataCloneError' });
        });
    }
});
