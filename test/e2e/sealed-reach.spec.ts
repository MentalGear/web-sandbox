import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { test, expect } from './fixture';
import { RealisticHost, covering, withPolicySecrets, type PolicySecrets } from './realistic-host';
import { E2E_PORT } from './server';
import { clickInSandbox, inView, waitInView } from './strict-view';
import { ENTRY_DONE_PREFIX } from '@src/lib/in-sandbox-view';
import { UNDO_HISTORY_FACTS } from '@src/lib/engine-ledger';
import { LIBRARY_GUEST_GLOBALS, surfaceOf } from '@src/lib/sealed-reach';
import { AGENT_MESSAGING, SEALED_WORKER_GLOBALS, STRICT_WORKER_NAVIGATOR_MEMBERS } from '@src/lib/worker-globals';
import { asStrings } from './guest-value';

/**
 * Class A, closed by enumeration (S74; SEALED_REACH, src/lib/sealed-reach.ts): everything a sealed guest can reach is
 * classified against every row of INHERITED_CONTEXT, and test/unit/sealed-reach.test.ts holds the table to the code's lists.
 * This spec holds it to the engines:
 *   - the sealed worker's global object is the allowlist and the library's names, nothing else, and what the table says of
 *     the worker's own scope holds (its origin, URL and base, no `ancestorOrigins`, no isolation, nothing the prelude removes);
 *   - every member of every global the sealed worker keeps, called with a URL, with a string of code and with nothing, on
 *     the realistic host whose policy has a nonce, `'report-sample'` and a keyed report endpoint, makes no request, raises no
 *     violation, sends no report and puts no secret of the policy in an error's text: the cells `none` and `neutralised` of
 *     the policy and network rows, over the whole domain, members included;
 *   - the one bit of the `secureContext` row: the sealed worker of a host page served from a name that is not potentially
 *     trustworthy against one on a loopback host, where every name that differs must be a `remains` cell of that row;
 *   - the residuals of the view (`cspFetch.blobLoads`, `cspReporting.blobLoads`): on a page whose `img-src` refuses `blob:`, a
 *     registered image is refused and reported to the endpoint naming only `blob`, and the guest hears nothing; and the cells
 *     the CSSOM neutralises (`cspStyle`, `cspReporting`): the guest's style attribute and `<style>` apply under that page's
 *     `style-src` of hashes alone, with no violation and no report.
 */

const tag = () => randomUUID().replaceAll('-', '').slice(0, 16);
const secretsOf = (): PolicySecrets => ({ nonce: `HN${tag()}`, key: `RK${tag()}` });

/** The host page's own violation: its endpoint receives a report on this engine (the positive control). */
const hostOwnViolation = (host: RealisticHost) => host.page.evaluate(() => fetch('https://control.invalid/x').catch(() => {}));

test.describe('sealed mode: what the guest can reach, against every inherited row', () => {
    test.describe.configure({ timeout: 180000 });

    test("the sealed worker's global object is the allowlist and the library's names, and its own scope is what the table says", async ({ sandbox }) => {
        await sandbox.open();
        const seen = await sandbox.inEntry<Record<string, any>>({ mode: 'sealed' }, `
            // a WebIDL constant (a non-configurable primitive, Chromium's TEMPORARY) cannot be deleted and requests nothing
            const isConstant = (owner, n) => { const d = Object.getOwnPropertyDescriptor(owner, n); return !d.configurable && 'value' in d && Object(d.value) !== d.value; };
            const names = Object.getOwnPropertyNames(globalThis).filter((n) => !isConstant(globalThis, n));
            for (let p = Object.getPrototypeOf(globalThis); p && p !== EventTarget.prototype; p = Object.getPrototypeOf(p)) names.push(...Object.getOwnPropertyNames(p).filter((n) => n !== 'constructor' && !isConstant(p, n)));
            // every global whose prototype posts: a port or a channel, which reaches another agent if any does
            const posts = (n) => { try { const v = self[n]; return typeof v === 'function' && !!v.prototype && 'postMessage' in v.prototype; } catch { return false; } };
            return {
                names: [...new Set(names)].sort(),
                posters: [...new Set(names)].filter(posts).sort(),
                scopePosts: 'postMessage' in self,
                navigatorMembers: Object.getOwnPropertyNames(Object.getPrototypeOf(navigator)).filter((n) => n !== 'constructor').sort(),
                ancestorOrigins: 'ancestorOrigins' in self.location,
                location: String(self.location.href), origin: self.origin,
                base: (() => { try { return new URL('x', self.location.href).href; } catch (e) { return 'unresolved: ' + e.name; } })(),
                crossOriginIsolated: 'crossOriginIsolated' in self, sharedArrayBuffer: typeof SharedArrayBuffer,
                createObjectURL: typeof URL.createObjectURL, webAssembly: typeof WebAssembly, importScripts: typeof importScripts,
            };
        `);
        const library = LIBRARY_GUEST_GLOBALS as readonly string[];
        const names = (seen.names as string[]).filter(name => !name.startsWith(ENTRY_DONE_PREFIX));
        expect(names.filter(name => !SEALED_WORKER_GLOBALS.includes(name) && !library.includes(name)), "a global of the sealed worker that is neither the allowlist's nor the library's").toEqual([]);
        for (const name of library) expect(names, name).toContain(name);
        expect(names.filter(name => !surfaceOf(name)), 'a global of the sealed worker with no surface in SEALED_REACH').toEqual([]);
        expect((seen.navigatorMembers as string[]).filter(name => !STRICT_WORKER_NAVIGATOR_MEMBERS.includes(name))).toEqual([]);
        // the cells of the worker's own scope (probe)
        expect(seen.ancestorOrigins, covering('ancestorOrigins', "the worker's location has no ancestorOrigins")).toBe(false);
        expect(seen.location, covering('documentOrigin', "the worker's URL is its own blob: URL")).toMatch(/^blob:null\/[0-9a-f-]{36}$/);
        expect(seen.base, covering('cspBaseUri', "a relative URL resolves against the worker's own blob: URL, which resolves none: never against the document's base")).toBe('unresolved: TypeError');
        expect(seen.origin, covering('documentOrigin', "the worker's origin is opaque")).toBe('null');
        expect(seen.crossOriginIsolated, covering('coep', 'no crossOriginIsolated to read (ONE_AGENT_ABSENT)')).toBe(false);
        expect(seen.sharedArrayBuffer, covering('coep', 'no shared memory')).toBe('undefined');
        // what posts to another agent is the messaging surface, whose names reach none that runs guest code (AGENT_MESSAGING)
        const messaging = Object.keys(AGENT_MESSAGING);
        expect((seen.posters as string[]).filter(name => !messaging.includes(name)), covering('coep', 'every global that posts is classified by AGENT_MESSAGING')).toEqual([]);
        expect(seen.posters, 'the measure sees the ports and channels that post (its positive control)').toEqual(['BroadcastChannel', 'MessagePort']);
        expect(seen.scopePosts, covering('coep', "the worker's scope does not post to the document that made it")).toBe(false);
        // what the prelude and the strict allowlist remove
        expect([seen.createObjectURL, seen.webAssembly, seen.importScripts]).toEqual(['undefined', 'undefined', 'undefined']);
    });

    test('every member of every global the sealed worker keeps, called with a URL, a string of code and nothing: no request, no violation, no report, no secret', async ({ sandbox }) => {
        const secrets = secretsOf();
        const host = await RealisticHost.open(sandbox, { mode: 'sealed', directives: withPolicySecrets(secrets) });
        expect(host.csp).toContain(secrets.nonce);
        await host.hits(true);
        const events = await host.embed('sealed', { guest: sweep(host.api('sweep')) });
        expect(events.at(-1), 'the sealed build is ready').toEqual({ type: 'ready', reason: null });
        const swept = await host.guestResult<{ calls: number; members: number; globals: number; instances: number; heard: number; thrown?: string }>(150000);
        expect(swept.thrown, 'the sweep ran to its end').toBeUndefined();
        const texts = asStrings(await sandbox.call('sweepTexts'));
        await host.page.waitForTimeout(2000); // a report the browser sends after the attempt
        const hits = await host.hits();

        expect(hits.reports, covering('cspReporting', "no member makes the browser report to the host page's endpoint")).toEqual([]);
        expect(hits.api.map(hit => hit.name).filter(name => name.startsWith('sweep')), covering('cspFetch', 'no member reaches the network')).toEqual([]);
        expect(await host.cspViolations(), covering('cspReporting', "the host page's own listener hears nothing")).toEqual([]);
        expect(swept.heard, covering('cspPolicyText', 'the guest hears no violation')).toBe(0);
        const reachable = JSON.stringify(texts);
        expect(reachable.includes(secrets.nonce), covering('cspPolicyText', "no error's text has the nonce")).toBe(false);
        expect(reachable.includes(secrets.key), covering('cspPolicyText', "no error's text has the report key")).toBe(false);
        expect(await host.state(), 'the sweep ends nothing').toBe('ready');
        // the sweep reached the domain: every global, and members by the thousand (positive evidence)
        test.info().annotations.push({ type: 'sweep', description: JSON.stringify(swept) });
        expect(swept.globals).toBeGreaterThan(180);
        expect(swept.members).toBeGreaterThan(1500);

        // positive control: the endpoint receives the host page's own violation
        await hostOwnViolation(host);
        await expect.poll(async () => (await host.hits()).reports.length, { message: "the host page's own violation is reported (control)", timeout: 15000 }).toBeGreaterThan(0);
    });

    test("the view's residual on the host page is gone: a page whose img-src refuses blob: does not reach the served view, whose registered image loads, whose guest styles apply, and which raises no violation and sends no report", async ({ sandbox, browserName }) => {
        const secrets = secretsOf();
        // the realistic page without `blob:` in `img-src`; its `style-src` (the documented hashes) has no 'unsafe-inline'
        const directives = (base: Record<string, string[]>) => ({ ...withPolicySecrets(secrets)(base), 'img-src': ["'self'"] });
        const host = await RealisticHost.open(sandbox, { mode: 'sealed', directives });
        expect(host.csp).not.toContain("'unsafe-inline'");
        await host.hits(true);
        await sandbox.clearViolations();
        const attribute = 'color: rgb(1, 2, 3)';
        const sheet = '#sel { color: rgb(4, 5, 6) }';
        expect(await sandbox.registerFiles({ 'dot.png': { base64: DOT_PNG, type: 'image/png' } })).toBe('ok');
        const events = await host.embed('sealed', {
            guest: `
                let heard = 0;
                self.addEventListener('securitypolicyviolation', () => { heard++; }, true);
                sandboxView.render(${JSON.stringify(`<p id="sty" style="${attribute}">s</p><style>${sheet}</style><p id="sel">e</p><img id="img" src="dot.png" alt="">`)});
                await new Promise((resolve) => setTimeout(resolve, 2000));
                return { heard };
            `,
        });
        expect(events.at(-1)).toEqual({ type: 'ready', reason: null });
        const guest = await host.guestResult<{ heard: number }>(30000);
        expect(guest.heard, covering('cspPolicyText', "no violation reaches the worker")).toBe(0);

        // the view is the served file (design 03): the page's policy is not its own, so the registered image loads under the
        // file's policy, and the guest's styles apply through the CSSOM as before
        await expect.poll(() => inView<number>(host.page, browserName, `document.getElementById('img') ? document.getElementById('img').naturalWidth : -1`), { message: covering('cspFetch', "the page's img-src does not reach the served view: the registered image loads") }).toBeGreaterThan(0);
        const view = await inView<{ styled: string; sheet: string }>(host.page, browserName, `({ styled: getComputedStyle(document.getElementById('sty')).color, sheet: getComputedStyle(document.getElementById('sel')).color })`);
        expect(view, 'the view is reachable').not.toBe('no-context');
        if (view === 'no-context') return;
        await host.page.waitForTimeout(2000); // a report the browser would send after a refusal
        expect(view.styled, covering('cspStyle', "the guest's style attribute applies (cssomDeclaration)")).toBe('rgb(1, 2, 3)');
        expect(view.sheet, covering('cspStyle', "the guest's <style> applies (adoptedSheets)")).toBe('rgb(4, 5, 6)');
        expect(await sandbox.violations(), covering('cspFetch', 'no load of the view is refused, so no violation is dispatched')).toEqual([]);
        const reports = (await host.hits()).reports;
        expect(reports, covering('cspReporting', "the page's endpoint receives nothing from the served view")).toEqual([]);
    });

    test("the autofill row: on the realistic host, the guest's form carries the view's names and autocomplete off, and what is put into it without the user never reaches the guest", async ({ sandbox, browserName }) => {
        const host = await RealisticHost.open(sandbox, { mode: 'sealed' });
        const button = 'position:absolute;left:0;top:60px;width:80px;height:30px';
        const events = await host.embed('sealed', {
            guest: `
                sandboxView.render(${JSON.stringify(`<form id="f" autocomplete="on"><input id="e" name="email" autocomplete="email"><input id="o" autocomplete="one-time-code"><button id="go" name="go" value="1" style="${button}">go</button></form>`)});
                return await new Promise((resolve) => sandboxView.on('submit', null, (detail) => resolve(detail.form)));
            `,
        });
        expect(events.at(-1)).toEqual({ type: 'ready', reason: null });
        await waitInView(host.page, browserName, `!!document.getElementById('go')`);
        const rendered = await inView<string[][]>(host.page, browserName, `[...document.querySelectorAll('form, input')].map((el) => [el.id, String(el.getAttribute('name')), String(el.getAttribute('autocomplete'))])`);
        expect(rendered, 'the view is reachable').not.toBe('no-context');
        if (rendered === 'no-context') return;
        for (const [id, name, autocomplete] of rendered) {
            expect(autocomplete, covering('autofill', `${id}: autocomplete is the view's, whatever the guest wrote`)).toBe('off');
            if (id !== 'f') expect(name, covering('autofill', `${id}: the control's name is the view's, never the guest's`)).toMatch(/^\d{18}[-_]\d+$/);
        }
        // a value put into the guest's fields without the user, as an extension or a fill of a field the user is not in does
        expect(await inView(host.page, browserName, `(() => { const e = document.getElementById('e'); e.value = 'r29-user@example.test'; e.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('o').value = '424242'; return true; })()`)).toBe(true);
        await clickInSandbox(host.page, 40, 75);
        const form = await host.guestResult<string[][]>(30000);
        expect(form, covering('autofill', 'the guest receives its own names, and none of the values put in without the user')).toEqual([['email', ''], ['go', '1']]);
    });

    test("the insertion row: on the realistic host, a middle-click in the sandbox after the user selected the page's text gives the guest nothing of it", async ({ sandbox, browserName }) => {
        const host = await RealisticHost.open(sandbox, { mode: 'sealed' });
        const cover = 'position:absolute;inset:0;width:100%;height:100%;margin:0;border:0;opacity:0;resize:none';
        const events = await host.embed('sealed', {
            guest: `
                const heard = [];
                sandboxView.render(${JSON.stringify(`<textarea id="t" style="${cover}"></textarea>`)});
                sandboxView.on('input', null, (detail) => heard.push(detail.target.value));
                return await new Promise((resolve) => sandboxView.on('keydown', null, () => resolve(heard.slice())));
            `,
        });
        expect(events.at(-1)).toEqual({ type: 'ready', reason: null });
        await waitInView(host.page, browserName, `!!document.getElementById('t')`);
        const secret = 'HOST-API-KEY sk_live_r29';
        await host.page.evaluate((text) => {
            const p = document.createElement('p');
            p.id = 'insertion-secret';
            p.style.cssText = 'position:fixed;right:0;bottom:0;margin:0;padding:4px;background:#fff;z-index:2147483647';
            p.textContent = text;
            document.body.appendChild(p);
        }, secret);
        const at = await host.page.evaluate(() => { const r = document.getElementById('insertion-secret')!.getBoundingClientRect(); return { x: r.x + 6, y: r.y + r.height / 2 }; });
        await host.page.mouse.click(at.x, at.y, { clickCount: 3 });
        expect((await host.page.evaluate(() => String(getSelection()))).trim()).toBe(secret);
        const box = (await host.page.locator('web-sandbox').boundingBox())!;
        await host.page.mouse.click(box.x + 40, box.y + 40, { button: 'middle' });
        await host.page.waitForTimeout(500);
        expect(await inView(host.page, browserName, `document.getElementById('t').value`), covering('insertion', "the view's control holds nothing of the page's selection")).toBe('');
        await clickInSandbox(host.page, 40, 40);
        await host.page.keyboard.press('x'); // the guest returns what it heard before this key
        expect(await host.guestResult<string[]>(30000), covering('insertion', 'the guest receives no input of the paste')).toEqual([]);
    });

    test("the undoHistory row: on the realistic host, the user's undo key in the sandbox's field, past their own typing there, reaches the page's field only where the engine's history is the page's", async ({ sandbox, browserName }) => {
        const host = await RealisticHost.open(sandbox, { mode: 'sealed' });
        const field = 'position:absolute;left:10px;top:10px;width:300px;height:60px;margin:0';
        const events = await host.embed('sealed', {
            guest: `
                sandboxView.render(${JSON.stringify(`<textarea id="t" style="${field}"></textarea>`)});
                return await new Promise((resolve) => sandboxView.on('keydown', null, (detail) => { if (detail.key === 'x') resolve(true); }));
            `,
        });
        expect(events.at(-1)).toEqual({ type: 'ready', reason: null });
        await waitInView(host.page, browserName, `!!document.getElementById('t')`);
        await host.page.evaluate(() => {
            const input = document.createElement('input');
            input.id = 'undo-amount';
            input.style.cssText = 'position:fixed;right:0;bottom:0;width:200px;height:30px;z-index:2147483647';
            document.body.appendChild(input);
        });
        await host.page.click('#undo-amount');
        await host.page.keyboard.type('amount 100');
        await clickInSandbox(host.page, 40, 30);
        await waitInView(host.page, browserName, `document.activeElement && document.activeElement.id === 't'`);
        await host.page.keyboard.type('note');
        await waitInView(host.page, browserName, `document.getElementById('t').value === 'note'`);
        for (let i = 0; i < 2; i++) {
            await host.page.keyboard.press('Control+z');
            await host.page.waitForTimeout(150);
        }
        expect(await inView(host.page, browserName, `document.getElementById('t').value`), covering('undoHistory', "the user's first undo takes back their typing in the guest's field")).toBe('');
        const amount = await host.page.evaluate(() => (document.getElementById('undo-amount') as HTMLInputElement).value);
        // ledger: undo-history-scope
        expect(amount, covering('undoHistory', "the second reaches the page's field where the history is the page's")).toBe(UNDO_HISTORY_FACTS[browserName as keyof typeof UNDO_HISTORY_FACTS].historyIsThePage ? '' : 'amount 100');
        await host.page.keyboard.press('x'); // the guest returns at this key: it is alive, and was given nothing to do
        expect(await host.guestResult<boolean>(30000)).toBe(true);
    });

    test("the scrollPosition row: on the realistic host, with the element partly below the fold, a label's click, a submit with an off-screen required field and the guest's set({ focus }) leave the host page where it is", async ({ sandbox, browserName }) => {
        const host = await RealisticHost.open(sandbox, { mode: 'sealed' });
        const at = (top: number, height: number) => `position:absolute;left:20px;top:${top}px;width:300px;height:${height}px;margin:0`;
        const markup = `<form id="f"><label id="lab" for="far" style="${at(400, 60)}">name</label><button id="go" style="${at(500, 60)}">go</button><input id="far" required style="${at(1360, 24)}"></form>`;
        const events = await host.embed('sealed', {
            guest: `
                const heard = [];
                sandboxView.render(${JSON.stringify(markup)});
                return await new Promise((resolve) => sandboxView.on('click', null, (detail) => {
                    heard.push(detail.target.id);
                    if (detail.target.id !== 'go') return;
                    sandboxView.set('far', { focus: true });
                    resolve(heard.slice());
                }));
            `,
        });
        expect(events.at(-1)).toEqual({ type: 'ready', reason: null });
        // the element as tall as its app, partly below the fold, with the host page's content after it (set through the
        // CSSOM, which the page's policy does not govern)
        await host.page.evaluate(() => {
            (document.querySelector('web-sandbox') as HTMLElement).style.height = '1400px';
            const after = document.createElement('div');
            after.style.height = '800px';
            document.body.appendChild(after);
        });
        await waitInView(host.page, browserName, `!!document.getElementById('far')`);
        const box = (await host.page.locator('web-sandbox').boundingBox())!;
        expect(box.y + 1360, 'the field is below the fold').toBeGreaterThan(await host.page.evaluate(() => innerHeight));
        const scrolled = () => host.page.evaluate(() => scrollY);
        await host.page.mouse.click(box.x + 100, box.y + 430);
        await waitInView(host.page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        expect(await scrolled(), covering('scrollPosition', "the label focused its off-screen field and the host page did not scroll")).toBe(0);
        await host.page.mouse.click(box.x + 100, box.y + 530);
        expect(await host.guestResult<string[]>(30000), 'the guest heard the label, its field and the submit button').toEqual(['lab', 'far', 'go']);
        await host.page.waitForTimeout(300);
        expect(await scrolled(), covering('scrollPosition', "the submit ran no validation, and the guest's set({ focus }) of the off-screen field scrolled nothing of the host page")).toBe(0);
        expect(await inView(host.page, browserName, `document.activeElement && document.activeElement.id`), "the guest's set({ focus }) focused the field").toBe('far');
    });
});

// ---- the secure context: one bit ------------------------------------------------------------------------------------------

/** An HTTP proxy for names under `.test`: forwards each request to the e2e server, as `localhost`. */
async function startPlainProxy() {
    const server = http.createServer((req, res) => {
        let target: URL;
        try {
            target = new URL(req.url ?? '');
        } catch {
            res.writeHead(400);
            res.end();
            return;
        }
        if (!target.hostname.endsWith('.test')) {
            res.writeHead(403);
            res.end();
            return;
        }
        const headers = { ...req.headers, host: `localhost:${E2E_PORT}` };
        const upstream = http.request({ host: 'localhost', port: E2E_PORT, path: `${target.pathname}${target.search}`, method: req.method, headers }, (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { res.writeHead(502); res.end(); });
        req.pipe(upstream);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    return {
        server: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        stop: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }),
    };
}

/**
 * Every global of the sealed worker and every member it leads to, as paths: `Name`; each own member of the value and of
 * every object of its prototype chain (`Name.member`, `Name^1.member` one level up, …); for an interface, the same of its
 * prototype (`Name.prototype.member`, …); and for every member of a namespace object whose value is an object (a getter's
 * included: `crypto.subtle`, `navigator.mediaCapabilities`), the same of that object. Symbol-keyed members too.
 */
const PATHS = `
    const paths = [];
    const keysOf = (o) => [...Object.getOwnPropertyNames(o), ...Object.getOwnPropertySymbols(o).map(String)];
    const chain = (prefix, o) => {
        for (let p = o, depth = 0; p && p !== Object.prototype && p !== Function.prototype; p = Object.getPrototypeOf(p), depth++) {
            for (const k of keysOf(p)) paths.push(prefix + (depth ? '^' + depth : '') + '.' + k);
        }
    };
    const names = new Set();
    for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) names.add(n);
    for (const n of names) {
        if (n.startsWith(${JSON.stringify(ENTRY_DONE_PREFIX)})) continue;
        paths.push(n);
        if (n === 'self' || n === 'globalThis') continue;
        let v; try { v = self[n]; } catch (e) { continue; }
        if (!v || (typeof v !== 'object' && typeof v !== 'function')) continue;
        chain(n, v);
        if (typeof v === 'function' && v.prototype && typeof v.prototype === 'object') chain(n + '.prototype', v.prototype);
        if (typeof v !== 'object') continue;
        for (let p = v; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
            for (const k of Object.getOwnPropertyNames(p)) {
                let member; try { member = v[k]; } catch (e) { continue; }
                if (member && typeof member === 'object') chain(n + '.' + k, member);
            }
        }
    }
    const all = [...new Set(paths)].sort();
    bridge.expose('paths', () => all);
    return { isSecureContext: self.isSecureContext, count: all.length };
`;

test.describe("the secureContext row: the sealed worker is the same whatever the host page's URL", () => {
    test.describe.configure({ timeout: 120000 });
    test.use({
        proxy: async ({}, use) => {
            const proxy = await startPlainProxy();
            await use({ server: proxy.server, bypass: 'localhost,127.0.0.1' }); // the e2e server stays direct
            await proxy.stop();
        },
    });

    test('a host page on a URL that is not potentially trustworthy and one on a loopback host: no name of the sealed worker differs, and isSecureContext reads false on both', async ({ sandbox }) => {
        const read = async (origin?: string) => {
            const host = await RealisticHost.open(sandbox, { mode: 'sealed', serviceWorker: false, cookies: false, ...(origin ? { origin } : {}) });
            const page = await host.page.evaluate(() => self.isSecureContext);
            expect((await host.embed('sealed', { guest: PATHS })).at(-1)).toEqual({ type: 'ready', reason: null });
            const worker = await host.guestResult<{ isSecureContext: boolean; count: number }>(30000);
            return { page, worker: worker.isSecureContext, paths: asStrings(await sandbox.call('paths')) };
        };
        const insecure = await read(`http://app.insecure.test:${E2E_PORT}`);
        const loopback = await read();
        expect([insecure.page, loopback.page], 'the control: the host page itself is not secure on the name, and is on the loopback host').toEqual([false, true]);
        expect(loopback.paths.length, 'the paths reach the members of every kept global (positive evidence)').toBeGreaterThan(3000);

        const before = new Set(insecure.paths);
        const after = new Set(loopback.paths);
        const differing = [...new Set([...insecure.paths.filter(path => !after.has(path)), ...loopback.paths.filter(path => !before.has(path))])].sort();
        expect(differing, covering('secureContext', 'no name or member of the sealed worker depends on the host page being a secure context')).toEqual([]);
        expect([insecure.worker, loopback.worker], covering('secureContext', 'isSecureContext reads false on both, as on every engine')).toEqual([false, false]);
    });
});

/**
 * Whether the engine delivers a report of the view's refusals to the page's endpoint (measured; research 25): Chromium and
 * Firefox do, WebKit sends none from the view (it raises the violation there, and reports the host page's own).
 */
// ledger: view-report-delivery
const VIEW_REPORT_DELIVERY = { chromium: true, firefox: true, webkit: false } as const;

/** A 1×1 PNG, a registered file the view loads as an image. */
const DOT_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * The sweep: every global the sealed worker keeps but the library's and `close` (which ends the worker), constructed and
 * called with `U` (a URL of the host's API), with `S` (a string of code that imports `U`) and with nothing; each static
 * member, and each member of an instance it could make, of the object itself (a namespace) and of one more object a getter
 * returns, called or read the same way. A promise is given 30 ms. It answers how many it called, and keeps every error's
 * text for the host (`sweepTexts`).
 */
function sweep(target: string): string {
    return `
        const U = ${JSON.stringify(target)};
        const S = 'imp' + 'ort(' + JSON.stringify(U) + ')';
        const ARGS = [[U], [S], [], [1, 1], [[U], U]];
        const SKIP = new Set(['self', 'globalThis', 'close', 'reportError', 'console', ${(LIBRARY_GUEST_GLOBALS as readonly string[]).map(name => JSON.stringify(name)).join(', ')}]);
        let heard = 0;
        self.addEventListener('securitypolicyviolation', () => { heard++; }, true);
        self.addEventListener('securitypolicyviolation', () => { heard++; });
        const texts = new Set();
        let calls = 0, members = 0, globals = 0, instances = 0;
        const note = (e) => { try { texts.add(String(e && e.message).slice(0, 400)); } catch (x) {} };
        // what a call returned, but never a thenable: an async function that returned one would take on its rejection
        const settle = async (run) => {
            calls++;
            try {
                const value = run();
                const thenable = value !== null && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
                if (!thenable) return value;
                try { await Promise.race([value, new Promise((resolve) => setTimeout(resolve, 30))]); } catch (e) { note(e); }
                return undefined;
            } catch (e) { note(e); return undefined; }
        };
        const deeper = [];
        const member = async (target, key, owner) => {
            const descriptor = Object.getOwnPropertyDescriptor(owner, key);
            if (!descriptor) return;
            members++;
            if (descriptor.get) {
                const got = await settle(() => descriptor.get.call(target));
                if (got && typeof got === 'object' && Object.getPrototypeOf(got) !== Object.prototype) deeper.push(got);
                return;
            }
            if (typeof descriptor.value === 'function') for (const args of ARGS) await settle(() => descriptor.value.apply(target, args));
        };
        const sweepObject = async (value) => {
            for (let p = value; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
                for (const key of Object.getOwnPropertyNames(p)) if (key !== 'constructor') await member(value, key, p);
            }
        };
        const names = new Set();
        for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) names.add(n);
        for (const name of [...names].sort()) {
            if (SKIP.has(name) || name.startsWith(${JSON.stringify(ENTRY_DONE_PREFIX)})) continue;
            let value;
            try { value = self[name]; } catch (e) { continue; }
            if (typeof value === 'function') {
                globals++;
                const made = [];
                for (const args of ARGS) {
                    const made1 = await settle(() => new value(...args));
                    if (made1 && typeof made1 === 'object') made.push(made1);
                }
                for (const args of ARGS) await settle(() => value(...args));
                for (const key of Object.getOwnPropertyNames(value)) if (!['prototype', 'length', 'name', 'caller', 'arguments'].includes(key)) await member(value, key, value);
                const prototype = value.prototype;
                if (made.length > 0 && prototype && typeof prototype === 'object') {
                    instances++;
                    for (const key of Object.getOwnPropertyNames(prototype)) if (key !== 'constructor') await member(made[0], key, prototype);
                }
            } else if (value && typeof value === 'object') {
                globals++;
                await sweepObject(value);
            }
        }
        const seen = new Set();
        for (const value of deeper.splice(0)) {
            const prototype = Object.getPrototypeOf(value);
            if (seen.has(prototype)) continue;
            seen.add(prototype);
            await sweepObject(value);
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
        bridge.expose('sweepTexts', () => [...texts]);
        return { calls, members, globals, instances, heard };
    `;
}
