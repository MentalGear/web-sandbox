import { test, expect, type SandboxDriver, type MountConfig, buildOfMode } from './fixture';
import { clickInSandbox, inView, inViewWithGesture, waitInView } from './strict-view';
import { INERT_HREF } from '@src/lib/in-sandbox-view';
import { gatesOf } from '@src/lib/startup-gates';
import { findingsOf } from '@src/lib/build-findings';
import { VIEW_MODES, type ViewMode } from './view-modes';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

/**
 * Strict mode and files (each label below is cited as AR:<label>):
 *   C1  every blob: URL that resolves in the view names a registered file: the worker's own source URL is revoked
 *       once the worker has run its script, and the worker keeps working after it in
 *       every engine; a worker's copy of a JavaScript file is inert as a stylesheet;
 *   C2  the entry runs in its own scope: its top-level declarations cannot replace the globals the prelude
 *       captures and deletes, and an entry that escapes its scope does not start, nor does any of its code run;
 *   C3  the prelude's lists reach no inherited setter: guest code watching every array write sees none of them,
 *       and flow control holds;
 *   C4  the view's violations are counted per directive: the guest's own refused loads
 *       of one kind cannot hide a report of another;
 *   C5  a rendered link stays a link with one inert href (backlog S24, option B): the user agent's own actions on
 *       it (copy, open in a new tab, drag) carry nothing of the guest's, and clicks are still cancelled and delivered.
 * Evidence (T5): the view's state read from outside (strict-view.ts), the host's events, and the guest's own view
 * through its code (sandbox.guest(): execute() in strict mode, the entry in sealed mode); a positive control beside each
 * negative.
 *
 * Each test runs in strict and in sealed mode (VIEW_MODES, view-modes.ts): sealed mode is strict mode's view and worker
 * with no network, and no execute(): its guest's code is all the entry's.
 */

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="3" height="5"></svg>';
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** A config of `mode` (strict or sealed: VIEW_MODES), applied over the fixture's baseline. */
const inMode = (mode: ViewMode, config: Omit<MountConfig, 'mode'> = {}): MountConfig => ({ ...config, mode });

/** Renders from the worker (a program that renders(): execute() in strict mode, a method of the entry in sealed mode). */
async function render(sandbox: SandboxDriver, browserName: string, html: string, doneId = 'done') {
    await sandbox.renderFromGuest(html + `<p id="${doneId}">done</p>`);
    await waitInView(sandbox.page, browserName, `!!document.getElementById(${JSON.stringify(doneId)})`, 8000);
}

for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe('C1: the view renders no blob: content but registered files', () => {
        test("the worker's own source URL is revoked once the worker has run its script: the view can no longer fetch it, and referenced from <style> text and a CSS-escaped style attribute it is dropped (keepsUrl: no URL the view did not mint) and applies no rule", async ({ sandbox, page, browserName }) => {
            // the entry carries a CSS rule inside a JS comment: lenient CSS parsing of the worker source would apply it
            await sandbox.registerFiles({ 'img/logo.svg': SVG, 'a.css': 'p {}' });
            const guest = sandbox.guest().renders().withEntry('/*\n}#c1 { width: 66px }\n*/ void 0;');
            const readUrl = guest.value('return location.href');
            // allowAnimations: true keeps the style attribute with the escape; by default the renderer removes it whole (it holds a backslash)
            expect(await guest.mount(inMode(mode, { allowAnimations: true }))).toBe('ready');
            const workerUrl: string = await readUrl();
            expect(workerUrl).toMatch(/^blob:/);
            const escaped = 'bl\\6f b:' + workerUrl.slice(5); // "blob:" with a CSS escape: the same URL to CSS
            await render(sandbox, browserName, `<style>@import url("${workerUrl}");</style><i id="c1" style="display:block"></i><i id="bg" style="display:block;width:3px;height:5px;background-image:url(${escaped})"></i>`);
            const r = await inView<any>(page, browserName, `(async () => {
                const text = await fetch(${JSON.stringify(workerUrl)}).then((r) => r.text(), (e) => e.name);
                const image = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve('decoded'); i.onerror = () => resolve('error'); i.src = ${JSON.stringify(workerUrl)}; });
                return {
                    fetched: text,
                    image,
                    ruleApplied: getComputedStyle(document.getElementById('c1')).width === '66px',
                    // the escaped URL never reached the element's declaration: the view keeps no URL it did not mint (BD7:ISO-1)
                    escapedKept: document.getElementById('bg').style.backgroundImage.includes(${JSON.stringify(workerUrl)}),
                };
            })()`);
            expect(r).toEqual({ fetched: 'TypeError', image: 'error', ruleApplied: false, escapedKept: false });
        });

        test("a worker's copies of registered files resolve in the view, and the view keeps none: the worker mints none for a JavaScript file (review round 1, R2-4: only the view's types), a copy of an image decodes in the view (positive control) but a <style> that names it keeps no URL (keepsUrl), and a copy of a stylesheet a <style> imports applies nothing", async ({ sandbox, page, browserName }) => {
            await sandbox.registerFiles({ 'rule.js': '#viaJs { width: 77px }', 'rule.css': '#viaCss { width: 55px }', 'dot.png': { base64: PNG_1X1 } });
            const guest = sandbox.guest().renders();
            const readUrls = guest.value(`let js; try { js = sandboxFiles.url('rule.js'); } catch (error) { js = error.code; } return { js, css: sandboxFiles.url('rule.css'), png: sandboxFiles.url('dot.png') }`);
            expect(await guest.mount(inMode(mode))).toBe('ready');
            const urls = await readUrls();
            expect(urls.js).toBe('NOT_FOUND');
            await render(sandbox, browserName, `<style>@import url("${urls.css}"); #viaImage { background-image: url("${urls.png}") }</style><i id="viaJs" style="display:block"></i><i id="viaCss" style="display:block"></i><i id="viaImage" style="display:block;width:1px;height:1px"></i>`);
            // the URL resolves in the view's origin (read from outside: the control), and is why the view keeps none of the worker's
            expect(await inView(page, browserName, `new Promise((resolve) => { const i = new Image(); i.onload = () => resolve('decoded'); i.onerror = () => resolve('error'); i.src = ${JSON.stringify(urls.png)}; })`)).toBe('decoded');
            expect(await inView(page, browserName, `getComputedStyle(document.getElementById('viaImage')).backgroundImage.includes(${JSON.stringify(urls.png)})`)).toBe(false);
            expect(await inView(page, browserName, `[getComputedStyle(document.getElementById('viaCss')).width, getComputedStyle(document.getElementById('viaJs')).width]`)).toEqual([expect.not.stringMatching(/^55px$/), expect.not.stringMatching(/^77px$/)]);
        });

        test("after the revocation the worker keeps working, in WebKit too: sandboxFiles url/read/text, fetches of its own blob: URLs, Blob reads, execute(), and error text from execute() and from later uncaught errors of the entry's code and of executed code", async ({ sandbox, page, browserName }) => {
            const bytes = Buffer.from([0, 1, 2, 250, 255]).toString('base64');
            // lateThrow is code of the revoked script: in WebKit its uncaught errors read "Script error." inside the
            // worker after the revocation, so the view logs them with the text it still has (in-sandbox-view.ts)
            // files of the view's types (R1:R2-4: the worker mints URLs only for those)
            await sandbox.registerFiles({ 'note.css': 'héllo', 'data.png': { base64: bytes } });
            // Sealed mode has no execute(): there each later step is code of the entry, so its errors are the entry's code's
            // after the revocation, the case WebKit mutes inside the worker.
            const guest = sandbox.guest().withEntry('globalThis.entryRan = true; globalThis.lateThrow = () => setTimeout(() => { throw new Error("entry-late"); }, 0);');
            const readUrl = guest.value('return location.href');
            const readAfter = guest.laterValue(`
                const url = sandboxFiles.url('note.css');
                return {
                    entryRan: globalThis.entryRan === true,
                    viaUrl: await Promise.resolve().then(() => fetch(url)).then((response) => response.text(), (e) => 'refused: ' + e.name),
                    text: await sandboxFiles.text('note.css'),
                    read: Array.from(await sandboxFiles.read('data.png')),
                    blob: await new Blob(['abc']).text(),
                    again: await Promise.resolve().then(() => fetch(sandboxFiles.url('data.png'))).then((response) => response.arrayBuffer()).then(b => b.byteLength, (e) => 'refused: ' + e.name),
                };
            `);
            const throwSync = guest.later('throw new Error("after-revoke-sync")');
            const throwLate = guest.later('lateThrow()');
            const throwExecutedLate = guest.later('setTimeout(() => { throw new Error("after-revoke-late"); }, 0)');
            expect(await guest.mount(inMode(mode))).toBe('ready');
            const workerUrl: string = await readUrl();
            // the evidence that the revocation happened: the view, read from outside, can fetch nothing from the source
            await waitInView(page, browserName, `fetch(${JSON.stringify(workerUrl)}).then(() => false, () => true)`, 8000);
            const r = await readAfter();
            // sealed mode has no network, not even for its own files': its worker has no fetch (a ReferenceError), and reads its
            // files with sandboxFiles.read() and text(), which make no request
            const fetched = mode === 'sealed' ? { viaUrl: 'refused: ReferenceError', again: 'refused: ReferenceError' } : { viaUrl: 'héllo', again: 5 };
            expect(r).toEqual({ entryRan: true, text: 'héllo', read: [0, 1, 2, 250, 255], blob: 'abc', ...fetched });
            await throwSync();
            expect(await sandbox.waitForLog('after-revoke-sync')).toContain('after-revoke-sync');
            await throwLate();
            expect(await sandbox.waitForLog(/Uncaught.*entry-late/)).toMatch(/Error: entry-late/);
            await throwExecutedLate();
            expect(await sandbox.waitForLog(/Uncaught.*after-revoke-late/)).toMatch(/Error: after-revoke-late/);
            expect((await sandbox.logs()).filter(line => line.includes('Script error.'))).toEqual([]);
            expect(await sandbox.state()).toBe('ready');
        });
    });

    test.describe('C2: the entry runs in its own scope', () => {
        test('top-level declarations named like the globals the prelude uses are local: Worker stays deleted, Reflect intact, nothing leaks to the global; `this` is the global object', async ({ sandbox, page }) => {
            await sandbox.registerFiles({ 'main.js': `
                function Worker() {}
                function Reflect() {}
                function WebAssembly() {}
                function MessagePort() {}
                var helper = 1;
                bridge.call('report', { thisIsGlobal: this === globalThis, localWorker: typeof Worker, localReflect: typeof Reflect });
            ` });
            await sandbox.exposeHost('report', '(v) => { window.c2 = v; return true; }');
            expect(await sandbox.mount(inMode(mode, { entry: 'main.js', scriptUnsafe: false }))).toBe('ready');
            await page.waitForFunction(() => (window as any).c2 !== undefined);
            expect(await page.evaluate(() => (window as any).c2)).toEqual({ thisIsGlobal: true, localWorker: 'function', localReflect: 'function' });
            // the global ones, seen from a later script (execute() needs scriptUnsafe, so read them through the bridge)
            await sandbox.exposeHost('report2', '(v) => { window.c2b = v; return true; }');
            await sandbox.registerFiles({ 'main.js': `bridge.call('report2', { Worker: typeof globalThis.Worker, Reflect: typeof globalThis.Reflect, apply: typeof Reflect.apply, WebAssembly: typeof globalThis.WebAssembly, helper: typeof globalThis.helper, sandboxView: typeof sandboxView });` });
            expect(await sandbox.mount(inMode(mode, { entry: 'main.js', scriptUnsafe: false }))).toBe('ready');
            await page.waitForFunction(() => (window as any).c2b !== undefined);
            // ledger: webassembly-unsafe-eval
            expect(await page.evaluate(() => (window as any).c2b)).toEqual({ Worker: 'undefined', Reflect: 'object', apply: 'function', WebAssembly: 'undefined', helper: 'undefined', sandboxView: 'object' });
        });

        test('an entry declared in its own scope cannot replace a global for later code either: after the first entry, typeof Worker is still "undefined" for guest code', async ({ sandbox }) => {
            // Strict mode's later code is execute()'s, at the global scope. Sealed mode's is the entry's own, in the entry's
            // scope, where its declarations are its own: there the globals are read through the global object.
            const guest = sandbox.guest().withEntry('function Worker() {} var x = 1;');
            const read = guest.value(mode === 'sealed' ? 'return [typeof globalThis.Worker, typeof globalThis.SharedWorker, typeof globalThis.x]' : 'return [typeof Worker, typeof SharedWorker, typeof x]');
            expect(await guest.mount(inMode(mode))).toBe('ready');
            expect(await read()).toEqual(['undefined', 'undefined', 'undefined']);
        });

        test('an entry that closes its scope early and declares at the top level of the script does not start: terminated with "the guest entry failed to start", naming the declaration', async ({ sandbox }) => {
            await sandbox.registerFiles({ 'main.js': `}).call(this); function Worker() {} (function () {` });
            // never ready: the scope check stops the worker's script before its start-up verdicts (design 03, the start-up order)
            expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('terminated');
            expect(await sandbox.waitForLog('the guest entry failed to start')).toBe('[Sandbox] the guest entry failed to start');
            // the entry's own error text is a guest line (FR:F3), never part of the host line or the reason
            expect(await sandbox.waitForLog(/^Uncaught .*the entry declares "Worker" at the top level/)).toBeTruthy();
        });

        // The escaped functions are bound before the prelude's first statement, so the scope check names no global: an
        // entry's String or Error would run inside its refusal, and an onmessage or onerror would be the platform's to call
        // if a declaration set a handler (BD9:CHL-1). Each function, if it ever ran, would suppress the refusal, post the
        // worker's verdicts as its first message and call the host through INIT_WORKER's logic port.
        for (const declared of ['String', 'Error', 'onmessage', 'onerror']) {
            test(`an entry that escapes its scope and declares a function ${declared} does not start, and none of its code runs: terminated with "the guest entry failed to start", naming the declaration`, async ({ sandbox, page }) => {
                const verdicts = Object.fromEntries([...gatesOf('worker', 'sealed'), ...gatesOf('worker', 'strict')].map(name => [name, true]));
                const findings = Object.fromEntries(findingsOf('worker').map(name => [name, true]));
                await sandbox.exposeHost('escaped', `(v) => { window.__escaped = v; return true; }`);
                await sandbox.registerFiles({ 'main.js': `}).call(this);
                    function ${declared}() {
                        if (self.__took) return 'x';
                        self.__took = 1;
                        self.addEventListener('error', function (e) { e.preventDefault(); });
                        self.postMessage({ type: 'WORKER_VERDICTS', verdicts: ${JSON.stringify(verdicts)}, findings: ${JSON.stringify(findings)} });
                        self.addEventListener('message', function (e) {
                            if (!e.data || e.data.type !== 'INIT_WORKER') return;
                            e.ports[1].postMessage({ type: 'VIEW_STARTED' });
                            e.ports[0].postMessage({ type: 'RPC_REQ', id: 1, method: 'escaped', args: [typeof fetch] });
                        });
                        return 'x';
                    }
                    (function () {` });
                expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('terminated');
                expect(await sandbox.waitForLog('the guest entry failed to start')).toBe('[Sandbox] the guest entry failed to start');
                expect(await sandbox.waitForLog(new RegExp(`^Uncaught .*the entry declares "${declared}" at the top level`))).toBeTruthy();
                await page.waitForTimeout(500); // a call through the logic port would have come by now
                expect(await page.evaluate(() => (window as any).__escaped)).toBeUndefined();
                expect(await sandbox.state()).toBe('terminated');
            });
        }

        // A top-level `var` is refused as a function is (BD10:OPEN-1; every name of the worker global, in every form:
        // test/e2e/entry-scope-domain.spec.ts). A top-level let, const or class is no property of the global object, so
        // every `g.<name>` the prelude reads stays the platform's; one that shadows a name the prelude reads bare throws
        // there, in its temporal dead zone, and the entry never runs. (The build can reach `ready` first, where the
        // name is read after the worker's verdicts are posted: backlog S101.)
        for (const declaration of ['let Object = 1;', 'const Reflect = 1;', 'class EventTarget {}']) {
            test(`an entry that escapes its scope with a top-level \`${declaration}\` of a name the prelude reads bare ends in the prelude, and none of its code runs`, async ({ sandbox }) => {
                await sandbox.registerFiles({ 'main.js': `}).call(this); ${declaration} (function () { console.log('ENTRY RAN');` });
                await sandbox.mount(inMode(mode, { entry: 'main.js' }));
                await expect.poll(() => sandbox.state(), { timeout: 8000 }).toBe('terminated');
                expect(await sandbox.waitForLog('the guest entry failed to start')).toBe('[Sandbox] the guest entry failed to start');
                expect((await sandbox.logs()).filter(line => line.includes('ENTRY RAN'))).toEqual([]);
            });
        }

        test("an entry that escapes its scope with a top-level `let navigator` hides nothing the prelude reads through the global object: the platform's navigator, read past it, has no permission API", async ({ sandbox }) => {
            await sandbox.registerFiles({ 'main.js': `}).call(this); let navigator = null; (function () {
                let platform = null;
                for (let p = Object.getPrototypeOf(self); p && !platform; p = Object.getPrototypeOf(p)) {
                    const d = Object.getOwnPropertyDescriptor(p, 'navigator');
                    if (d && d.get) platform = d.get.call(self);
                }
                console.log('NAVIGATOR ' + JSON.stringify({ own: navigator, platform: String(platform), permissions: typeof platform.permissions, inPlatform: 'permissions' in platform }));` });
            expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('ready');
            expect(await sandbox.waitForLog(/^NAVIGATOR /)).toBe('NAVIGATOR ' + JSON.stringify({ own: null, platform: '[object WorkerNavigator]', permissions: 'undefined', inPlatform: false }));
        });
    });

    test('C3: guest code watching every array write (a Proxy in Array.prototype\'s chain) sees none of the prelude\'s lists, and renders and events still flow, one at a time', async ({ sandbox, page, browserName }) => {
        const guest = sandbox.guest().run(`
            globalThis.__writes = 0;
            Object.setPrototypeOf(Array.prototype, new Proxy(Object.create(Object.prototype), {
                set(target, key, value, receiver) { globalThis.__writes++; return Reflect.defineProperty(receiver, key, { value, writable: true, enumerable: true, configurable: true }); },
            }));
            const own = []; own[0] = 1; // positive control: a write of the guest's own reaches the trap
            globalThis.__control = globalThis.__writes;
            globalThis.__writes = 0;
            sandboxView.on('click', null, () => {});
            sandboxView.on('input', 'a', () => {});
            for (let i = 0; i < 5; i++) sandboxView.render('<p id="t' + i + '">' + i + '</p><div id="slot' + i + '"></div>', i === 0 ? null : 'slot' + (i - 1));
            globalThis.__afterCalls = globalThis.__writes;
        `);
        const read = guest.laterValue('return { control: __control, afterCalls: __afterCalls, total: __writes }');
        expect(await guest.mount(inMode(mode))).toBe('ready');
        await waitInView(page, browserName, `!!document.getElementById('t4')`, 8000);
        expect(await read()).toEqual({ control: 1, afterCalls: 0, total: 0 });
    });

    test('C4: the view counts violations per directive: 150 refused images in rendered markup use up the img-src count (100 reported), and a later refused load of another kind is still reported (media-src)', async ({ sandbox, page, browserName }) => {
        const warnings: string[] = [];
        page.on('console', m => { if (m.type() === 'warning' && m.text().includes('CSP violations')) warnings.push(m.text()); });
        expect(await sandbox.guest().renders().mount(inMode(mode))).toBe('ready');
        let markup = '';
        for (let i = 0; i < 150; i++) markup += `<img src="https://attacker.test/flood-${i}.svg">`;
        await render(sandbox, browserName, markup);
        await expect.poll(async () => (await sandbox.violations()).filter(v => v.source === 'view' && v.directive === 'img-src').length, { timeout: 8000 }).toBe(100);
        // the image is refused (img-src, past its count now), and so is the audio, under media-src, which has its own count
        // (a handler attribute was the other kind before the renderer became an allowlist: none reaches the view now)
        await render(sandbox, browserName, '<img id="h" src="https://attacker.test/after-cap.svg"><audio src="https://attacker.test/after-cap.mp3"></audio>', 'done-2');
        const other = await sandbox.waitForViolation('media-src', 'https://attacker.test/after-cap.mp3', 8000);
        expect(other.source).toBe('view');
        await page.waitForTimeout(500);
        const view = (await sandbox.violations()).filter(v => v.source === 'view');
        expect(view.filter(v => v.directive === 'img-src')).toHaveLength(100);
        expect(view.some(v => v.directive === 'img-src' && v.blockedURI.includes('after-cap'))).toBe(false); // img-src's own count is used up
        expect(warnings.length).toBeLessThanOrEqual(1); // the view stops forwarding at each count itself; the host warns only past it
    });

    test.describe('C5: a rendered link stays a link, but its href is one inert constant (backlog S24, option B)', () => {
        const MARK = 'MARKER-c5';
        const LINKS = `<a id="l" href="https://attacker.test/ua-action?m=${MARK}" style="display:block;position:absolute;left:0;top:0;width:120px;height:30px">link</a>`
            + `<svg width="40" height="40" style="position:absolute;left:0;top:200px"><a id="s" href="https://attacker.test/svg?m=${MARK}" xlink:href="https://attacker.test/xlink?m=${MARK}"><rect width="40" height="40"/></a></svg>`
            + `<map name="m"><area id="ar" href="https://attacker.test/area?m=${MARK}" shape="rect" coords="0,0,10,10"></map>`;

        test("the view, read from outside: every link's href is the constant, the guest's URL is nowhere in the document; the link matches :link and :any-link, is focusable and has the role link; a drag carries only the constant", async ({ sandbox, page, browserName }) => {
            expect(await sandbox.guest().renders().mount(inMode(mode))).toBe('ready');
            await render(sandbox, browserName, LINKS);
            // Chromium 159 ignores a frame's focus() without a user's gesture, so the link takes it with one
            // ledger: focus-and-clipboard
            if (browserName === 'chromium') await inViewWithGesture(page, "document.getElementById('l').focus()");
            const r = await inView<any>(page, browserName, `(() => {
                const a = document.getElementById('l');
                const s = document.getElementById('s');
                a.focus();
                return {
                    attr: a.getAttribute('href'), href: a.href, area: document.getElementById('ar').getAttribute('href'),
                    svg: s.getAttribute('href'), xlink: s.getAttributeNS('http://www.w3.org/1999/xlink', 'href'),
                    marked: document.documentElement.outerHTML.includes(${JSON.stringify(MARK)}),
                    link: a.matches(':link'), anyLink: a.matches(':any-link'), tabIndex: a.tabIndex, focused: document.activeElement === a,
                    // HTML-AAM maps an HTML a with an href to the role link; :any-link matches exactly those
                    htmlAnchor: a.namespaceURI === 'http://www.w3.org/1999/xhtml' && a.localName === 'a' && a.hasAttribute('href'),
                };
            })()`);
            expect(r).toEqual({ attr: INERT_HREF, href: INERT_HREF, area: INERT_HREF, svg: INERT_HREF, xlink: INERT_HREF, marked: false, link: true, anyLink: true, tabIndex: 0, focused: true, htmlAnchor: true });
            // The accessibility tree, through Playwright's role query: in Firefox and WebKit the view is an in-process frame
            // Playwright always links. Chromium's view may be out of process or in the host page's process (BR:ST2), and
            // Playwright links such a frame unreliably (strict-view.ts), so there the role rests on the HTML-AAM facts above
            // (measured with getByRole: 1 there too).
            // ledger: view-frame-access
            if (browserName !== 'chromium') {
                const view = page.frameLocator('web-sandbox iframe').frameLocator('iframe');
                expect(await view.getByRole('link', { name: 'link' }).count()).toBe(1);
            }

            // a real drag from the page's mouse, the drag data read in the view by a listener added from outside
            await inView(page, browserName, `(() => { window.__drags = []; document.addEventListener('dragstart', (e) => window.__drags.push({ uri: e.dataTransfer.getData('text/uri-list'), text: e.dataTransfer.getData('text/plain') }), true); return true; })()`);
            await page.mouse.move((await page.locator('web-sandbox').boundingBox())!.x + 20, (await page.locator('web-sandbox').boundingBox())!.y + 15);
            await page.mouse.down();
            await page.mouse.move((await page.locator('web-sandbox').boundingBox())!.x + 80, (await page.locator('web-sandbox').boundingBox())!.y + 140, { steps: 8 });
            await page.mouse.up();
            const drags = await waitInView<any[]>(page, browserName, `window.__drags.length > 0 && window.__drags`, 5000);
            for (const drag of drags) {
                expect(drag.uri).toBe(INERT_HREF);
                expect([INERT_HREF, '']).toContain(drag.text); // WebKit puts no text/plain on a link drag
            }
        });

        test('positive control: a real click and Enter on the focused link are still cancelled and still delivered to the worker by id; nothing navigates', async ({ sandbox, page, browserName }) => {
            await page.evaluate(() => { (window as any).viewClicks = []; });
            await sandbox.exposeHost('clicked', '(ids) => { window.viewClicks.push(ids); return true; }');
            await sandbox.registerFiles({ 'main.js': `sandboxView.render(${JSON.stringify(LINKS + '<p id="done">done</p>')}); sandboxView.on('click', 'l', (e) => bridge.call('clicked', e.ids));` });
            expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('ready');
            await waitInView(page, browserName, `!!document.getElementById('done')`, 8000);
            await clickInSandbox(page, 20, 15);
            await expect.poll(() => page.evaluate(() => (window as any).viewClicks.length), { timeout: 5000 }).toBe(1);
            await inView(page, browserName, `document.getElementById('l').focus()`);
            await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'l'`); // keys go to the focused frame
            await page.keyboard.press('Enter');
            await expect.poll(() => page.evaluate(() => (window as any).viewClicks), { timeout: 5000 }).toEqual([['l'], ['l']]);
            await page.waitForTimeout(500);
            expect(await inView(page, browserName, `location.href + ' ' + !!document.getElementById('l')`)).toBe('about:srcdoc true');
            expect(await sandbox.state()).toBe('ready');
            expect(page.url()).toMatch(/harness\.html$/);
        });
    });
});

