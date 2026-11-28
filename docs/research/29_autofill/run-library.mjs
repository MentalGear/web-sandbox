// Case e of research 29: the library itself. A host page on the origin the profile has saved data for registers
// <web-sandbox> with `documentUrl`, the library's served file (`sealed-document.html`, design 03) served unchanged by
// this harness's server at a path of its own, with no header but its type; the element frames that file in its shadow
// root, as it does for every sealed app. The page starts one app in sealed mode at its default configuration, as
// examples/sealed-app/host.js does: the app is `{ html, entry, files }`, the guest's `html` is the probe form, rendered
// by the view's renderer, and the grants give it one host method, `report`. The guest's worker subscribes to every event
// type sandboxView.on offers on the form and reports each detail it receives to the host through bridge.call. The
// user-like sequence is run-plain.mjs's: load, a click in the first field, ArrowDown, Enter, Tab through the fields, then
// a click on Submit. After the click, what the view's own document shows (value and :autofill per field) is read at each
// step. The bundle is the default build, built outside the repository:
//   bun scripts/build-lib.ts --out <scratch>/dist     (writes index.js and sealed-document.html)
// Usage: R29_SCRATCH=<dir> bun run-library.mjs [--headed] [--kinds=...] [--variants=...] [--shots=<dir>]
//        [--disable-features=...] [--enable-features=...] [--dist=<dir with index.js and sealed-document.html>] [--https]
//        [--debug] [--internals] [--engine=chromium|firefox] [--seed-history] [--no-snapshots] [--serve-only]
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { firefox } from 'playwright';
import { FIREFOX_PREFS } from './firefox-prefs.mjs';
import { FIELDS, VARIANTS, fieldId, formMarkup } from './forms.mjs';
import { HOST_ORIGIN, HTTPS_ORIGIN, PORT, startTlsFront, tlsArgs, SEEDED_STRINGS, emit, launchChromium, pressKey, HISTORY_SEED_PAGE, seedHistory, profileDir, sleep, startServer } from './lib.mjs';

const arg = (name, fallback) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
};
const headed = process.argv.includes('--headed');
const engine = arg('engine', 'chromium');
const tls = process.argv.includes('--https');
const ORIGIN = tls ? HTTPS_ORIGIN : HOST_ORIGIN;
const kinds = arg('kinds', 'login,address,card').split(',');
const variants = arg('variants', VARIANTS.join(',')).split(',');
const shots = arg('shots', '');
const dist = arg('dist', `${process.env.R29_SCRATCH}/dist`);
const disableFeatures = arg('disable-features', '').split(',').filter(Boolean);
const enableFeatures = arg('enable-features', '').split(',').filter(Boolean);
// --no-snapshots: read the view's fields only at the end, so that no evaluate of the harness's runs in the view's frame
// between the user's steps (the check that the reads change nothing of what the worker receives)
const snapshots = !process.argv.includes('--no-snapshots');
if (shots) mkdirSync(shots, { recursive: true });

// Where the served file is: a path of its own on the host page's server, given to defineWebSandbox as a relative URL
// (resolved against the page's URL, so it is on the TLS front's origin in --https).
const DOCUMENT_PATH = '/served/sealed-document.html';

// The guest: every event type of sandboxView.on, on the form (its handler receives the events of the form's fields,
// whose ids are in `event.ids`), each detail reported to the host as it came.
const GUEST = `
const TYPES = ['input', 'change', 'submit', 'keydown', 'focusin', 'focusout', 'click'];
for (const type of TYPES) sandboxView.on(type, 'form', (event) => { bridge.call('report', event).catch(() => {}); });
bridge.call('report', { type: 'ready' }).catch(() => {});
`;

const srv = await startServer(PORT);
srv.route('/dist/index.js', { headers: { 'content-type': 'text/javascript; charset=utf-8' }, body: readFileSync(`${dist}/index.js`, 'utf8') });
// The file's bytes as the build wrote them, and only its type: no Content-Security-Policy (or -Report-Only) and no
// X-Frame-Options, which the element's check of the file would name (design 03)
srv.route(DOCUMENT_PATH, { headers: { 'content-type': 'text/html; charset=utf-8' }, body: readFileSync(`${dist}/sealed-document.html`) });
srv.route('/submitted', { body: 'submitted' });
srv.route('/history-seed', { body: HISTORY_SEED_PAGE });
srv.route('/lib-host', (req, url) => {
    const kind = url.searchParams.get('kind');
    const variant = url.searchParams.get('variant');
    const app = { html: formMarkup(kind, variant), entry: 'app.js', files: { 'app.js': GUEST } };
    return {
        body: `<!doctype html><meta charset="utf-8"><title>r29 e</title><body><p>host page</p><div id="box" style="width:720px;height:560px"></div>
<script type="module">
import { defineWebSandbox } from '/dist/index.js';
defineWebSandbox({ documentUrl: ${JSON.stringify(DOCUMENT_PATH)} });
window.__guestLog = [];
window.__step = 'load';
const sandbox = document.createElement('web-sandbox');
sandbox.style.cssText = 'display:block;width:700px;height:540px';
sandbox.addEventListener('terminated', (e) => window.__guestLog.push({ step: window.__step, hostEvent: 'terminated', detail: String(e.detail && e.detail.reason) }));
sandbox.addEventListener('sandbox-log', (e) => { if (e.detail.source === 'host') window.__guestLog.push({ step: window.__step, hostEvent: 'sandbox-log', detail: e.detail.level + ' ' + e.detail.args.join(' ') }); });
const report = (detail) => { window.__guestLog.push({ step: window.__step, detail }); };
sandbox.start(${JSON.stringify(app)}, { methods: { report } });
document.getElementById('box').append(sandbox);
</script></body>`,
    };
});

// --serve-only: no browser; the routes stay up on loopback for a person to open in a browser Playwright cannot drive
// (the Safari checklist of the README). Stop it with Ctrl-C.
if (process.argv.includes('--serve-only')) {
    console.log(`serving ${HOST_ORIGIN}/lib-host?kind=address&variant=ac (and the other cases' URLs); Ctrl-C stops`);
    await new Promise(() => {});
}

const dir = profileDir(`run-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
cpSync(profileDir(`${engine}-profile`), dir, { recursive: true });
const front = tls ? await startTlsFront() : null;
const ctx = engine === 'firefox'
    ? await firefox.launchPersistentContext(dir, { headless: !headed, firefoxUserPrefs: FIREFOX_PREFS, viewport: { width: 1100, height: 900 } })
    : await launchChromium(dir, { headless: !headed, disableFeatures, enableFeatures, args: tls ? tlsArgs() : [] });
emit('lib.run', { engine, version: ctx.browser()?.version(), headless: !headed, origin: ORIGIN, documentUrl: DOCUMENT_PATH, disableFeatures, enableFeatures, snapshots, firefoxPrefs: engine === 'firefox' ? FIREFOX_PREFS : undefined, date: new Date().toISOString() });
const internals = process.argv.includes('--internals') && engine === 'chromium' ? await ctx.newPage() : null;
if (internals) await internals.goto('chrome://autofill-internals');
const p = ctx.pages()[0] ?? (await ctx.newPage());
if (internals) await p.bringToFront();
const cdp = engine === 'chromium' ? await ctx.newCDPSession(p) : null;
// No Playwright evaluate on the page before the user's gesture (Playwright's evaluate carries one): CDP, userGesture false.
// On Firefox, Playwright's evaluate in top (activation reaches a frame and its ancestors, never the view below it).
const hostEval = async (expression) => {
    if (!cdp) return p.evaluate(expression);
    return (await cdp.send('Runtime.evaluate', { expression, returnByValue: true, userGesture: false })).result.value;
};
const press = (key) => (cdp ? pressKey(cdp, key) : p.keyboard.press(key));
const mark = (step) => hostEval(`window.__step = ${JSON.stringify(step)}`);

const depthOf = (frame) => {
    let depth = 0;
    for (let up = frame.parentFrame(); up; up = up.parentFrame()) depth++;
    return depth;
};

/** The view's frame: the deepest frame (the view document holds the rendered form), once the guest has reported in. */
async function viewFrame() {
    for (let tries = 0; tries < 100; tries++) {
        let best = null;
        let bestDepth = -1;
        for (const f of p.frames()) {
            const depth = depthOf(f);
            if (depth > bestDepth) { best = f; bestDepth = depth; }
        }
        const ready = await hostEval('window.__guestLog && window.__guestLog.some((m) => m.detail && m.detail.type === "ready")');
        // no locator here: Playwright's queries run with a user gesture, which would activate the view's frame early
        if (bestDepth > 0 && ready) return { frame: best, depth: bestDepth };
        await sleep(100);
    }
    return null;
}

/**
 * What the view's document shows of every input: `id="value"`, and `*` where the field matches `:autofill` (Chromium's
 * state for a field it filled or previews, which stays set after a script empties the field). Playwright's evaluate:
 * only after the user's click, which has already given the frame its activation.
 */
const shownIn = (frame) => frame.locator('input').evaluateAll((els) => els.map((e) => `${e.id}=${JSON.stringify(e.value)}${(() => { try { return e.matches(':autofill'); } catch { return e.matches(':-moz-autofill'); } })() ? '*' : ''}`).join(' '));

/**
 * How the element frames the file and the file frames the view: the attributes of the frame in the element's shadow root
 * (F, read from the host page) and of the frame in F (C, read in F, `srcdoc` left out), and each document's URL and
 * origin. Read at the end of a case.
 */
async function framesOf(view) {
    const outer = await hostEval(`(() => {
        const frame = document.querySelector('web-sandbox')?.shadowRoot?.querySelector('iframe');
        return frame ? Object.fromEntries([...frame.attributes].map((a) => [a.name, a.value])) : null;
    })()`);
    const served = view.frame.parentFrame();
    const inner = await served.evaluate(() => {
        const frame = document.querySelector('iframe');
        const attrs = frame ? Object.fromEntries([...frame.attributes].filter((a) => a.name !== 'srcdoc').map((a) => [a.name, a.value])) : null;
        return { url: location.href, origin: self.origin, viewFrame: attrs };
    });
    const viewDoc = await view.frame.evaluate(() => ({ url: location.href, origin: self.origin }));
    return { elementFrame: outer, servedDocument: { url: inner.url, origin: inner.origin }, viewFrame: inner.viewFrame, view: viewDoc };
}

const seededIn = (text) => {
    const out = [];
    for (const s of SEEDED_STRINGS) if (text.includes(s)) out.push(s);
    return out;
};

/** Every detail the worker received that holds a seeded string: its step, type, target and which strings, in order. */
function leaksIn(log) {
    const out = [];
    for (const m of log) {
        if (!m.detail || m.detail.type === 'ready') continue;
        const hits = seededIn(JSON.stringify(m.detail));
        if (!hits.length) continue;
        out.push({ step: m.step, type: m.detail.type, target: m.detail.target?.id ?? null, seeded: hits });
    }
    return out;
}

/**
 * Every detail the worker received, in order, compact: `step type target "value"` (a keydown with its key, a submit with
 * its fields), so that what reached the guest about each field is on record, values or not.
 */
function receivedIn(log) {
    const out = [];
    for (const m of log) {
        if (!m.detail || m.detail.type === 'ready') continue;
        const d = m.detail;
        let line = `${m.step} ${d.type} ${d.target?.id ?? '?'} ${JSON.stringify(d.target?.value ?? '')}`;
        if (d.type === 'keydown') line += ` key=${JSON.stringify(d.key ?? '')}`;
        if (d.type === 'submit') line += ` form=${JSON.stringify(d.form ?? [])}`;
        out.push(line);
    }
    return out;
}

function stepsOf(log) {
    const byStep = {};
    for (const m of log) {
        if (!m.detail || m.detail.type === 'ready') continue;
        const hits = seededIn(JSON.stringify(m.detail));
        const row = (byStep[m.step] ??= { events: 0, withSeeded: 0, types: {}, seeded: [] });
        row.events++;
        row.types[m.detail.type] = (row.types[m.detail.type] ?? 0) + 1;
        if (!hits.length) continue;
        row.withSeeded++;
        for (const h of hits) if (!row.seeded.includes(h)) row.seeded.push(h);
    }
    return byStep;
}

if (process.argv.includes('--seed-history')) await seedHistory(p, ORIGIN);
for (const kind of kinds) {
    for (const variant of variants) {
        await p.goto(`${ORIGIN}/lib-host?kind=${kind}&variant=${variant}`);
        const view = await viewFrame();
        if (!view) {
            const log = JSON.parse(await hostEval('JSON.stringify(window.__guestLog)'));
            emit('lib.case', { case: 'e', kind, variant, error: 'no view frame', hostErrors: log.filter((m) => m.hostEvent).map((m) => m.detail) });
            continue;
        }
        const { frame, depth } = view;
        const shown = {};
        const snap = async (step) => { if (snapshots) shown[step] = await shownIn(frame); };
        await mark('load');
        await sleep(2000);
        await mark('focus');
        await frame.locator(`#${fieldId(kind, variant, 0)}`).click();
        await sleep(1200);
        await snap('focus');
        await mark('arrow');
        // Firefox opens its popup on the first ArrowDown and selects the first entry on the second
        if (!cdp) {
            await press('ArrowDown');
            await sleep(700);
        }
        await press('ArrowDown');
        await sleep(900);
        await snap('arrow');
        if (shots) await p.screenshot({ path: `${shots}/e-${kind}-${variant}-arrow.png` });
        await mark('chosen');
        await press('Enter');
        await sleep(1500);
        await snap('chosen');
        await mark('tab');
        for (let i = 1; i < FIELDS[kind].length; i++) {
            await press('Tab');
            await sleep(150);
        }
        await sleep(500);
        await snap('tab');
        if (shots) await p.screenshot({ path: `${shots}/e-${kind}-${variant}-end.png` });
        await mark('submit');
        await frame.locator('#go').click();
        await sleep(1000);
        const log = JSON.parse(await hostEval('JSON.stringify(window.__guestLog)'));
        // what the view's own document shows now (the view's script reads the same values when it describes an event)
        const renderedAttrs = await frame.locator('input').evaluateAll((els) => els.map((e) => [...e.attributes].map((a) => `${a.name}=${a.value}`).join(' ')));
        const shownAtEnd = await shownIn(frame);
        if (process.argv.includes('--debug')) {
            for (const f of p.frames()) {
                const info = await f.evaluate(() => ({
                    url: location.href.slice(0, 60), origin: self.origin,
                    head: document.head ? document.head.outerHTML.slice(0, 700) : null,
                    frames: [...document.querySelectorAll('iframe')].map((i) => [...i.attributes].filter((a) => a.name !== 'srcdoc').map((a) => `${a.name}=${a.value.slice(0, 80)}`).join(' ')),
                    bodyAttrs: document.body ? [...document.body.attributes].map((a) => `${a.name}=${a.value.slice(0, 80)}`).join(' ') : null,
                    htmlAttrs: [...document.documentElement.attributes].map((a) => `${a.name}=${a.value.slice(0, 80)}`).join(' '),
                    formParent: document.querySelector('form') ? document.querySelector('form').parentElement.outerHTML.slice(0, 300) : null,
                })).catch((e) => String(e).slice(0, 200));
                emit('lib.debug.frame', info);
            }
        }
        const leaks = leaksIn(log);
        emit('lib.case', {
            case: 'e', kind, variant, viewDepth: depth, frames: await framesOf(view), renderedAttrs, byStep: stepsOf(log),
            shown, shownAtEnd, leaks, firstLeak: leaks[0] ?? null, received: receivedIn(log),
            hostErrors: log.filter((m) => m.hostEvent).map((m) => `${m.hostEvent}: ${m.detail}`),
        });
    }
}
if (internals) emit('lib.internals', (await internals.locator('body').innerText()).slice(-30000));
await ctx.close();
await srv.close();
await front?.close();
rmSync(dir, { recursive: true, force: true });
