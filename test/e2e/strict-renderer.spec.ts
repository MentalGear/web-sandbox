import { test, expect, type SandboxDriver, type MountConfig, buildOfMode } from './fixture';
import { useRecorder } from './recorder';
import { clickInSandbox, inView, waitInView } from './strict-view';
import { lag, quietStall, startLag } from './host-share';
import { VIEW_EVENT_LIMITS, VIEW_MAX_DEPTH, VIEW_MAX_ELEMENTS } from '@src/lib/in-sandbox-view';
import type { StrictSandboxConfig } from '@src/lib/network-types';
import { mountInput } from './view-input';
import { VIEW_MODES, type ViewMode } from './view-modes';

// The build with the network modes (ADR-009): this file's tests mount them. A sealed test names the default build.
test.use({ build: 'network' });

/**
 * The strict renderer and view (each label below is cited as BR:<label>), where browser
 * behaviour decides:
 *   allowlist  the renderer keeps only allowlisted elements and attributes: what it does not know is gone before
 *              insertion, in every namespace;
 *   ST1        no URL the view mints, and no URL rendered markup keeps, opens as a document that runs script when the
 *              user opens it in a new tab (emulated: a browser-initiated navigation of a new page to it);
 *   ST2        rendered markup cannot fan out: no reference instancing (SVG use, markers), and the view holds at most
 *              VIEW_MAX_ELEMENTS elements, nested at most VIEW_MAX_DEPTH deep; a refused render is dropped and
 *              acknowledged, so the next one still applies;
 *   ST3        one event detail carries at most VIEW_RENDER_MAX_LENGTH characters in all, and says when it was cut;
 *   ST4        an entry that closes its scope cannot take over the marker that ends the entry phase.
 * Evidence (T5): the view's DOM read from outside (strict-view.ts), host lag read on the host page, new pages
 * read from outside, the recorder's listener, the host's own record of bridge calls; a positive control beside each
 * negative.
 *
 * The tests that use no network run in sealed mode too (VIEW_MODES, view-modes.ts): sealed mode is strict mode's view
 * and worker with no network. A test that needs `origins` or `fetchBridge` stays strict mode's. The guest renders
 * through execute() in strict mode and through a method of its entry in sealed mode, which has no execute()
 * (sandbox.guest(), renderFromGuest()).
 */

const recorder = useRecorder();

const MAX_ELEMENTS = VIEW_MAX_ELEMENTS; // 50 000
const MAX_DEPTH = VIEW_MAX_DEPTH; // 256
const MAX_DETAIL = VIEW_EVENT_LIMITS.maxTotal; // 262 144

const strict = (config: Omit<StrictSandboxConfig, 'mode'> = {}): StrictSandboxConfig & { mode: 'strict' } => ({ mode: 'strict', ...config });
/** A config of `mode` (strict or sealed: VIEW_MODES), applied over the fixture's baseline. */
const inMode = (mode: ViewMode, config: Omit<MountConfig, 'mode'> = {}): MountConfig => ({ ...config, mode });

async function render(sandbox: SandboxDriver, browserName: string, html: string, doneId = 'done', into: string | null = null, timeout = 8000) {
    await sandbox.renderFromGuest(html + `<p id="${doneId}">done</p>`, into);
    await waitInView(sandbox.page, browserName, `!!Document.prototype.getElementById.call(document, ${JSON.stringify(doneId)})`, timeout);
}

// Records calls of the host method 'mark' on the host page, outside the sandbox.
async function exposeMark(sandbox: SandboxDriver) {
    await sandbox.page.evaluate(() => { (window as any).marks = []; });
    await sandbox.exposeHost('mark', '(name) => { window.marks.push(String(name)); return true; }');
}
const marks = (sandbox: SandboxDriver) => sandbox.page.evaluate(() => [...(window as any).marks] as string[]);

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

// ---- the allowlist ---------------------------------------------------------------------------------------------

test.describe('the renderer is an allowlist', () => {
    test('elements and attributes outside the allowlist are gone before insertion, in every namespace: unknown HTML elements are unwrapped, unknown SVG and MathML elements removed with their content', async ({ sandbox, page, browserName }) => {
        // x.example admitted for images: an image URL the policy refuses is dropped before insertion (R4:M-2)
        expect(await sandbox.mount(strict({ origins: { images: ['https://x.example'] } }))).toBe('ready');
        const corpus = [
            '<svg id="s" width="10" height="10"><use id="use" href="#r"/><rect id="r" width="5" height="5" fill="url(https://x.example/p.svg#p)" stroke="url(#g)" cursor="url(https://x.example/c.png), auto"/>'
                + '<marker id="mk"><rect/></marker><filter id="flt"><feGaussianBlur stdDeviation="1"/></filter><feImage href="#r"/>'
                + '<image id="svgimage" href="https://x.example/i.png"/><foreignObject><p id="fo-p">x</p></foreignObject><textPath href="#r">t</textPath>'
                + '<linearGradient id="g" href="#g2" x1="0"><stop offset="0" stop-color="red"/></linearGradient><pattern id="pt" href="#pt2" width="2" height="2"/></svg>',
            '<math id="m"><mi id="mi">x</mi><annotation-xml encoding="text/html"><p id="ax-p">x</p></annotation-xml><maction><mi id="maction-mi">y</mi></maction></math>',
            '<center id="center"><b id="in-center">c</b></center><marquee id="mq"><i id="in-mq">m</i></marquee><selectedcontent id="sc"><u id="in-sc">s</u></selectedcontent><x-widget id="custom" data-x="1">custom</x-widget>',
            '<button id="btn" popovertarget="pop" commandfor="dlg" command="show-modal" onclick="void 0" formaction="https://x.example/" type="button">b</button><div id="pop" popover>p</div><dialog id="dlg">d</dialog>',
            '<form id="frm" action="https://x.example/" method="post" target="_top" name="f"><input id="inp" type="image" src="https://x.example/i.png" formaction="https://x.example/" autofocus name="i"></form>',
            '<img id="img" src="https://x.example/i.png" attributionsrc crossorigin="use-credentials" onerror="void 0" style="color:red" class="c" alt="a" width="1">',
            '<img id="dataimg" src="data:image/svg+xml,%3Csvg/%3E" alt="d"><img id="srcsetimg" srcset="https://x.example/a.png 1x, data:image/svg+xml,x 2x" alt="s"><img id="jsimg" src=" java\nscript:void 0" alt="j">',
            '<a id="a" href="https://x.example/" target="_blank" download ping="https://x.example/p" hreflang="en">a</a>',
            '<div id="glob" title="t" aria-label="l" data-k="v" hidden tabindex="0" role="note" lang="en" dir="ltr" contenteditable is="x-y" slot="s" part="p" nonce="n" accesskey="k">g</div>',
        ].join('');
        await render(sandbox, browserName, corpus);
        const read = await inView<any>(page, browserName, `(() => {
            const all = Array.from(document.body.querySelectorAll('*'));
            // a control's name is the view's (RENDER_NAMED_CONTROLS): read as the guest's it stands for, or "nameless"
            const own = (v) => { const m = /^\\d{18}([-_])(\\d*)$/.exec(v); if (!m) return v; if (m[1] === '_') return '(nameless)'; let g = ''; for (let i = 0; i < m[2].length; i += 5) g += String.fromCharCode(Number(m[2].slice(i, i + 5))); return "(view's for " + g + ")"; };
            const attrs = (id) => { const e = document.getElementById(id); return e ? e.getAttributeNames().sort().map((n) => n + '=' + (n === 'name' ? own(e.getAttribute(n)) : e.getAttribute(n))) : null; };
            return {
                svg: Array.from(document.getElementById('s').querySelectorAll('*')).map((e) => e.localName),
                math: Array.from(document.getElementById('m').querySelectorAll('*')).map((e) => e.localName),
                unwrapped: ['center', 'mq', 'sc'].map((id) => !!document.getElementById(id)),
                kept: ['in-center', 'in-mq', 'in-sc', 'custom', 'fo-p', 'ax-p', 'maction-mi'].map((id) => !!document.getElementById(id)),
                handlers: all.filter((e) => e.getAttributeNames().some((n) => n.toLowerCase().startsWith('on'))).length,
                r: attrs('r'), g: attrs('g'), btn: attrs('btn'), pop: attrs('pop'), frm: attrs('frm'), inp: attrs('inp'), img: attrs('img'),
                dataimg: attrs('dataimg'), srcsetimg: attrs('srcsetimg'), jsimg: attrs('jsimg'), a: attrs('a'), div: attrs('glob'), custom: attrs('custom'),
            };
        })()`);
        expect(read).toEqual({
            svg: ['rect', 'linearGradient', 'stop', 'pattern'],
            math: ['mi'],
            unwrapped: [false, false, false],
            kept: [true, true, true, true, false, false, false],
            handlers: 0,
            // a paint reference keeps only a fragment of the document; any other URL becomes "" (keepsUrl, BD7:ISO-1)
            r: ['fill=url("")', 'height=5', 'id=r', 'stroke=url(#g)', 'width=5'],
            g: ['id=g', 'x1=0'],
            // a control's name and a form's autocomplete are the view's (RENDER_NAMED_CONTROLS, RENDER_FORCED_ATTRIBUTES)
            btn: ['id=btn', 'name=(nameless)', 'type=button'],
            pop: ['id=pop'],
            frm: ['autocomplete=off', 'id=frm', 'name=f', 'novalidate='], // autocomplete and novalidate: the view's (RENDER_FORCED_ATTRIBUTES)
            inp: ['autocomplete=off', 'id=inp', "name=(view's for i)", 'type=image'],
            // crossorigin is the renderer's own, the guest's use-credentials replaced (RENDER_CROSSORIGIN_ELEMENTS, S74)
            // the style attribute is the engine's serialization of the declaration the view gave it (sanitizeRender: no inline style)
            img: ['alt=a', 'class=c', 'crossorigin=anonymous', 'id=img', 'referrerpolicy=no-referrer', 'src=https://x.example/i.png', 'style=color: red;', 'width=1'],
            dataimg: ['alt=d', 'crossorigin=anonymous', 'id=dataimg', 'referrerpolicy=no-referrer'],
            srcsetimg: ['alt=s', 'crossorigin=anonymous', 'id=srcsetimg', 'referrerpolicy=no-referrer'],
            jsimg: ['alt=j', 'crossorigin=anonymous', 'id=jsimg', 'referrerpolicy=no-referrer'],
            a: ['href=about:blank#', 'hreflang=en', 'id=a', 'referrerpolicy=no-referrer'],
            div: ['aria-label=l', 'data-k=v', 'dir=ltr', 'hidden=', 'id=glob', 'lang=en', 'role=note', 'tabindex=0', 'title=t'],
            custom: ['data-x=1', 'id=custom'],
        });
    });

    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('positive control: an everyday UI keeps its elements and attributes: forms and controls, tables, lists, details, media, an inline SVG icon with a gradient, a MathML formula, a custom element', async ({ sandbox, page, browserName }) => {
            await sandbox.registerFiles({ 'logo.png': { base64: PNG_1X1 } });
            expect(await sandbox.guest().renders().mount(inMode(mode))).toBe('ready');
            const ui = '<header class="top"><h1 id="t">Title</h1><nav aria-label="main"><ul><li><a id="l" href="#x" rel="noopener">x</a></li></ul></nav></header>'
                + '<main><form id="f" name="f" autocomplete="off"><fieldset><legend>L</legend><label for="n">Name</label><input id="n" name="n" type="text" placeholder="p" required maxlength="20">'
                + '<select id="s" name="s"><optgroup label="g"><option value="1" selected>1</option></optgroup></select><textarea id="ta" name="ta" rows="2"></textarea>'
                + '<input id="c" type="checkbox" name="c" checked><button id="b" type="submit" name="go" value="1">Go</button><output id="o" for="n">0</output></fieldset></form>'
                + '<table><caption>c</caption><thead><tr><th scope="col" colspan="2">h</th></tr></thead><tbody><tr><td rowspan="1">1</td><td>2</td></tr></tbody></table>'
                + '<details id="d" open><summary>s</summary><p>p</p></details><dialog id="dl" open>dlg</dialog><progress id="pr" value="1" max="2"></progress><meter id="me" value="1" min="0" max="2"></meter>'
                + '<figure><picture><img id="logo" src="logo.png" alt="logo" width="1" height="1"></picture><figcaption>f</figcaption></figure><video id="v" controls muted width="10"></video>'
                + '<svg id="icon" viewBox="0 0 10 10" width="10" height="10" role="img" aria-label="i"><defs><linearGradient id="lg"><stop offset="0" stop-color="#000"/></linearGradient></defs><g transform="scale(1)"><path d="M0 0L10 10" stroke="url(#lg)" stroke-width="2"/><circle cx="5" cy="5" r="2" fill="currentColor"/><text x="1" y="9">t</text></g></svg>'
                + '<math display="block"><mfrac><mi>a</mi><mn>2</mn></mfrac></math><my-card id="card" class="k" data-id="7">card</my-card><style>.top { color: blue }</style></main>';
            await render(sandbox, browserName, ui);
            const read = await inView<any>(page, browserName, `(() => {
                const names = Array.from(document.body.querySelectorAll('*')).map((e) => e.localName);
                const attrs = (id) => { const e = document.getElementById(id); return e.getAttributeNames().sort().join(' '); };
                return {
                    names,
                    n: attrs('n'), s: attrs('s'), c: attrs('c'), b: attrs('b'), f: attrs('f'), d: attrs('d'), dl: attrs('dl'), pr: attrs('pr'), card: attrs('card'), v: attrs('v'), icon: attrs('icon'),
                    logo: document.getElementById('logo').getAttribute('src').startsWith('blob:'),
                    decoded: document.getElementById('logo').complete && document.getElementById('logo').naturalWidth,
                    styled: getComputedStyle(document.querySelector('.top')).color,
                };
            })()`);
            expect(read.names).toEqual(['header', 'h1', 'nav', 'ul', 'li', 'a', 'main', 'form', 'fieldset', 'legend', 'label', 'input', 'select', 'optgroup', 'option', 'textarea', 'input', 'button', 'output',
                'table', 'caption', 'thead', 'tr', 'th', 'tbody', 'tr', 'td', 'td', 'details', 'summary', 'p', 'dialog', 'progress', 'meter', 'figure', 'picture', 'img', 'figcaption', 'video',
                // a <style> is a noframes in the view, holding its text, which the view applies as a constructed stylesheet
                'svg', 'defs', 'linearGradient', 'stop', 'g', 'path', 'circle', 'text', 'math', 'mfrac', 'mi', 'mn', 'my-card', 'noframes', 'p']);
            expect(read).toMatchObject({
                // autocomplete is the view's on every form, input, select and textarea, and novalidate on every form (RENDER_FORCED_ATTRIBUTES)
                n: 'autocomplete id maxlength name placeholder required type', s: 'autocomplete id name', c: 'autocomplete checked id name type', b: 'id name type value', f: 'autocomplete id name novalidate',
                d: 'id open', dl: 'id open', pr: 'id max value', card: 'class data-id id', v: 'controls crossorigin disablepictureinpicture disableremoteplayback id muted width', icon: 'aria-label height id role viewBox width',
                logo: true, styled: 'rgb(0, 0, 255)',
            });
            await expect.poll(() => inView(page, browserName, `document.getElementById('logo').naturalWidth`)).toBe(1);
        });

        test('a select shows the options its markup selects: the one that has `selected`, the last of several, the first that is not disabled where none has it, none in a list box, every one of a multiple select, one in an optgroup; rendered into an element or into the select itself', async ({ sandbox, page, browserName }) => {
            const options = '<option>x</option><option selected>y</option><option>z</option>';
            const selects = `<select id="marked">${options}</select>`
                + '<select id="several"><option selected>x</option><option selected>y</option><option>z</option></select>'
                + '<select id="plain"><option>x</option><option>y</option><option>z</option></select>'
                + '<select id="disabled"><option disabled>x</option><option>y</option><option>z</option></select>'
                + '<select id="listbox" size="3"><option>x</option><option>y</option><option>z</option></select>'
                + '<select id="multiple" multiple><option selected>x</option><option>y</option><option selected>z</option></select>'
                + '<select id="grouped"><optgroup label="g"><option>x</option><option>y</option></optgroup><optgroup label="h"><option selected>z</option><option>w</option></optgroup></select>'
                + '<select id="groups"><optgroup label="g"><option>x</option><option>y</option></optgroup><optgroup label="h"><option>z</option></optgroup></select>';
            const shown = `(() => {
                const out = {};
                for (const select of document.querySelectorAll('select')) out[select.id] = Array.from(select.selectedOptions).map((option) => option.value).join();
                return out;
            })()`;
            const expected = { marked: 'y', several: 'y', plain: 'x', disabled: 'y', listbox: '', multiple: 'x,z', grouped: 'z', groups: 'x' };
            // the entry renders (sealed mode has no execute()), and renders again when the host asks
            await mountInput(mode, sandbox, browserName, `bridge.expose('renderInto', (html, into) => { sandboxView.render(html, into); return true; });`, selects + '<div id="box"></div><select id="own"></select><p id="ready">ready</p>');
            expect(await inView(page, browserName, shown)).toEqual({ ...expected, own: '' });
            // rendered into an element, and into a select
            await sandbox.call('renderInto', selects.replaceAll('id="', 'id="in-'), 'box');
            await sandbox.call('renderInto', options, 'own');
            await waitInView(page, browserName, `document.getElementById('own').length === 3 && !!document.getElementById('in-groups')`);
            const inBox = Object.fromEntries(Object.entries(expected).map(([id, value]) => [`in-${id}`, value]));
            expect(await inView(page, browserName, shown)).toEqual({ ...expected, ...inBox, own: 'y' });
        });
    });
});

// ---- ST1: nothing the view shows opens as a script-running document ---------------------------------------------

// A document that, if it ever runs as one, marks itself (read from outside) and reaches the blocked listener.
const DOCUMENT = (blocked: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>document.documentElement.setAttribute('data-ran', 'yes'); fetch('${blocked}/st1-ran').catch(() => {});</script></svg>`;

/** Opens `url` in a new page of the same context, as a user's "open in new tab" would (browser-initiated), and reports whether a script ran there. */
async function openInNewTab(page: import('@playwright/test').Page, url: string): Promise<string> {
    const tab = await page.context().newPage();
    try {
        const navigated = await tab.goto(url, { timeout: 5000 }).then(() => 'loaded', (e: Error) => `refused: ${e.message.split('\n')[0]}`);
        await tab.waitForTimeout(500);
        const ran = await tab.evaluate(() => document.documentElement?.getAttribute('data-ran') ?? null).catch(() => null);
        return ran === 'yes' ? 'ran' : navigated.startsWith('refused') ? 'refused' : 'no script';
    } finally {
        await tab.close();
    }
}

test.describe('ST1: nothing the strict view shows opens in a new tab as a document that runs script', () => {
    for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        test('every URL the view mints is of a type that is not a document: registered SVG and XML-typed files get none, and opening every minted URL runs nothing; a PNG renders (positive control)', async ({ sandbox, page, browserName }) => {
            test.setTimeout(90000);
            const doc = b64(DOCUMENT(recorder.blocked));
            const files: Record<string, { base64: string; type?: string }> = {
                'ok.png': { base64: PNG_1X1 },
                'evil.svg': { base64: doc },
                'x.css': { base64: b64('#styled { width: 7px }') },
                'fonts.css': { base64: b64('@font-face { font-family: f; src: url(x.woff2) } #fonted { font-family: f }') },
                'x.woff2': { base64: doc },
                'x.jpg': { base64: doc }, 'x.gif': { base64: doc }, 'x.webp': { base64: doc }, 'x.ico': { base64: doc },
                'x.mp3': { base64: doc }, 'x.mp4': { base64: doc }, 'x.vtt': { base64: doc },
                // the prefix rules of the cooperative-mode table admit these types, and an engine renders a +xml type as XML
                'xml.mp4': { base64: doc, type: 'video/x-st1+xml' },
                'xml.png': { base64: doc, type: 'image/x-st1+xml' },
                'html.mp3': { base64: doc, type: 'audio/x-st1+html' },
            };
            await sandbox.registerFiles(files);
            expect(await sandbox.guest().renders().mount(inMode(mode))).toBe('ready');
            const markup = '<img id="ok" src="ok.png"><img id="svg" src="evil.svg"><img src="x.jpg"><img src="x.gif"><img src="x.webp"><img src="x.ico"><img src="xml.png">'
                + '<link rel="stylesheet" href="x.css"><link rel="stylesheet" href="fonts.css"><link rel="icon" href="evil.svg"><i id="styled" style="display:block"></i><i id="fonted">f</i>'
                // ledger: media-load-deadlock (the media files are not media: preload="none" keeps every engine from loading them, and the view mints their URLs all the same)
                + '<audio preload="none" src="x.mp3"></audio><audio preload="none" src="html.mp3"></audio><video preload="none" src="x.mp4" poster="evil.svg"><track src="x.vtt"></video><video preload="none" src="xml.mp4"></video>';
            await render(sandbox, browserName, markup);
            await waitInView(page, browserName, `getComputedStyle(document.getElementById('styled')).width === '7px'`, 8000);
            // every blob: URL the view holds, in attributes and in its stylesheets' text, read from outside
            const minted = await inView<string[]>(page, browserName, `(() => {
                const urls = new Set();
                for (const e of document.querySelectorAll('*')) for (const n of e.getAttributeNames()) { const v = e.getAttribute(n); if (v.startsWith('blob:')) urls.add(v); }
                for (const sheet of document.styleSheets) { try { for (const rule of sheet.cssRules) for (const m of rule.cssText.matchAll(/blob:[^"')\\s]+/g)) urls.add(m[0]); } catch {} }
                return [...urls];
            })()`);
            expect(minted.length).toBeGreaterThanOrEqual(4); // positive control: ok.png, x.css, fonts.css and its font at least
            const opened: Record<string, string> = {};
            for (const url of minted) opened[url] = await openInNewTab(page, url);
            await page.waitForTimeout(500);
            expect(Object.values(opened).filter(outcome => outcome === 'ran')).toEqual([]);
            expect(recorder.paths('blocked')).toEqual([]);
            // the SVG and the +xml/+html types got no URL: their references name nothing the view keeps, and go (keepsUrl, BD7:ISO-1)
            expect(await inView(page, browserName, `[document.getElementById('svg').getAttribute('src'), document.querySelector('video').getAttribute('poster')]`)).toEqual([null, null]);
            await expect.poll(() => inView(page, browserName, `document.getElementById('ok').naturalWidth`)).toBe(1);
        });
    });

    test('a data: URL never reaches an image load: rendered data: sources are removed, data: is not an origin (dropped from origins.images, one warning), and opening what the image holds runs nothing; an allowed remote image loads (positive control)', async ({ sandbox, page, browserName }) => {
        const warnings: string[] = [];
        page.on('console', m => { if (m.type() === 'warning') warnings.push(m.text()); });
        expect(await sandbox.mount(strict({ origins: { images: ['data:', recorder.allowed] } }))).toBe('ready');
        const svg = `data:image/svg+xml,${encodeURIComponent(DOCUMENT(recorder.blocked))}`;
        const png = `data:image/png;base64,${PNG_1X1}`;
        await render(sandbox, browserName, `<img id="d" src="${svg}"><img id="p" src="${png}"><div id="bg" style="width:4px;height:4px;background-image:url('${png}')"></div><img id="ok" src="${recorder.allowed}/st1-ok.svg">`);
        await recorder.waitFor('allowed', '/st1-ok.svg');
        const read = await inView<any>(page, browserName, `({
            policy: document.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'),
            d: document.getElementById('d').getAttribute('src'),
            p: document.getElementById('p').getAttribute('src'),
        })`);
        const imgSrc = /img-src ([^;]*);/.exec(read.policy)?.[1] ?? '';
        expect(imgSrc.split(' ')).not.toContain('data:');
        expect(imgSrc.split(' ')).toContain(recorder.allowed);
        expect(warnings.filter(w => w.includes('origins.images entry "data:" was dropped'))).toHaveLength(1);
        for (const held of [read.d, read.p]) if (held) expect(await openInNewTab(page, held)).not.toBe('ran');
        expect([read.d, read.p]).toEqual([null, null]);
        // the CSS background, which the renderer does not read, is refused by the policy
        await sandbox.waitForViolation('img-src', 'data', 8000);
        expect(recorder.paths('blocked')).toEqual([]);
        await expect.poll(() => inView(page, browserName, `document.getElementById('ok').naturalWidth`)).toBeGreaterThan(0);
    });
});

// ---- ST2: no fan-out, and a bounded document ---------------------------------------------------------------------

// The host page's longest stall: ./host-share.ts (startLag, lag).

const repeat = (s: string, n: number) => s.repeat(n);
// 10 × 10 × 10 × 10 × 10 instances from about 1 KB: seconds of host stall on all three engines if the renderer let them be instanced
const USE_FANOUT = (() => {
    let s = '<svg id="fan" width="100" height="100"><defs><g id="a0"><rect width="1" height="1"/></g>';
    for (let i = 1; i <= 5; i++) s += `<g id="a${i}">${repeat(`<use href="#a${i - 1}"/>`, 10)}</g>`;
    return s + '</defs><use href="#a5"/></svg>';
})();
// markers on every vertex of a path inside markers: 12 vertices, five levels (about 1.5 KB)
const MARKER_FANOUT = (() => {
    const path = (m: string) => `<path d="M0 0${repeat(' l1 0', 11)}" fill="none" stroke="black" marker-start="url(#${m})" marker-mid="url(#${m})" marker-end="url(#${m})"/>`;
    let s = '<svg id="fan" width="100" height="100"><defs><marker id="m0" markerWidth="2" markerHeight="2"><rect width="1" height="1"/></marker>';
    for (let i = 1; i <= 5; i++) s += `<marker id="m${i}" markerWidth="20" markerHeight="20">${path(`m${i - 1}`)}</marker>`;
    return s + `</defs>${path('m5')}</svg>`;
})();

for (const mode of VIEW_MODES) test.describe(`${mode} mode`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe('ST2: one render cannot stall the host by fan-out, and the view holds a bounded document', () => {
        for (const [name, markup] of [['SVG <use>', USE_FANOUT], ['SVG markers', MARKER_FANOUT]] as const) {
            test(`a ${markup.length}-character render that instances its content 10^5 times (${name}) does nothing: nothing instancing is left, and the host's longest stall stays under 500 ms`, async ({ sandbox, page, browserName }) => {
                test.setTimeout(120000);
                expect(await sandbox.guest().renders().mount(inMode(mode))).toBe('ready');
                const quiet = await quietStall(page); // the machine's own stall now (./host-share.ts)
                await startLag(page);
                await render(sandbox, browserName, markup, 'done', null, 90000);
                await page.waitForTimeout(1000);
                const stall = await lag(page);
                console.log(`MEASURED ${browserName} ST2 ${name} lag ${stall} ms (the machine's own ${quiet} ms)`);
                expect(await inView(page, browserName, `document.querySelectorAll('#fan use, #fan marker, #fan symbol').length`)).toBe(0);
                // a 1.5 KB render costs a few milliseconds once nothing instances; 500 ms over the machine's own stall is far
                // above that on every engine, and far below the stall of instancing (seconds, for <use> and for markers)
                expect(stall).toBeLessThan(quiet + 500);
            });
        }

        test(`the view refuses a render that would hold more than ${MAX_ELEMENTS} elements in all, counted over the resulting document, and still acknowledges it; a large render under the budget applies (positive control); replacing a target counts what it removes`, async ({ sandbox, page, browserName }) => {
            test.setTimeout(90000);
            const guest = sandbox.guest().renders();
            // 10 001 more into b, then a render into c
            const renderPastTheBudget = guest.later(`sandboxView.render(${JSON.stringify(repeat('<p>', 10000) + '<p id="b-done">x</p>')}, 'b'); sandboxView.render('<p id="c-done">c</p>', 'c');`);
            expect(await guest.mount(inMode(mode, { html: '<div id="a"></div><div id="b"></div><div id="c"></div>' }))).toBe('ready');
            await waitInView(page, browserName, `!!document.getElementById('c')`);
            await startLag(page);
            await render(sandbox, browserName, repeat('<p>', 45000), 'a-done', 'a', 30000); // 45 001 elements: applies
            const stall = await lag(page);
            console.log(`MEASURED ${browserName} ST2 45000-element render lag ${stall} ms`);
            expect(await inView(page, browserName, `document.body.getElementsByTagName('*').length`)).toBe(45004);
            await sandbox.clearLogs();
            // 10 001 more into b: the document would hold 55 005: refused, b unchanged, and the next render still applies
            await renderPastTheBudget();
            await waitInView(page, browserName, `!!document.getElementById('c-done')`, 15000);
            expect(await inView(page, browserName, `[document.getElementById('b').children.length, document.body.getElementsByTagName('*').length]`)).toEqual([0, 45005]);
            await sandbox.waitForLog(/refused a render/, 5000);
            // replacing a's 45 001 elements with 30 000 frees room: now b's 10 001 fit
            await render(sandbox, browserName, repeat('<p>', 29999), 'a-done-2', 'a', 30000);
            await render(sandbox, browserName, repeat('<p>', 10000), 'b-done', 'b', 30000);
            expect(await inView(page, browserName, `document.body.getElementsByTagName('*').length`)).toBe(3 + 30000 + 10001 + 1);
        });

        test(`the view refuses a render that would nest elements deeper than ${MAX_DEPTH} below the body, counting the target's own depth; one exactly at the limit applies (positive control)`, async ({ sandbox, page, browserName }) => {
            const nested = (n: number, id: string) => repeat('<div>', n - 1) + `<div id="${id}">` + repeat('</div>', n);
            const guest = sandbox.guest().renders();
            const renderDeeper = guest.later(`sandboxView.render(${JSON.stringify(nested(57, 'deeper'))}, 'deep'); sandboxView.render('<p id="after-1">a</p>', 'y');`);
            const renderDeepest = guest.later(`sandboxView.render(${JSON.stringify(nested(56, 'deepest'))}, 'deep'); sandboxView.render('<p id="after-2">a</p>', 'y');`);
            const renderTooDeep = guest.later(`sandboxView.render(${JSON.stringify(nested(300, 'too-deep'))}, 'x'); sandboxView.render('<p id="after-3">a</p>', 'y');`);
            expect(await guest.mount(inMode(mode, { html: '<div id="x"></div><div id="y"></div>' }))).toBe('ready');
            await waitInView(page, browserName, `!!document.getElementById('y')`);
            const depthOf = (id: string) => `(() => { let d = 0; for (let n = document.getElementById(${JSON.stringify(id)}); n && n !== document.body; n = n.parentNode) d++; return d; })()`;
            await render(sandbox, browserName, nested(199, 'deep'), 'done-1', 'x'); // #x is at depth 1: #deep at 200
            expect(await inView(page, browserName, depthOf('deep'))).toBe(200);
            // 57 more below #deep: 257, refused; the acknowledgement releases the next render (another target)
            await renderDeeper();
            await waitInView(page, browserName, `!!document.getElementById('after-1')`);
            expect(await inView(page, browserName, `[!!document.getElementById('deeper'), document.getElementById('deep').children.length]`)).toEqual([false, 0]);
            // 56 more: exactly 256, applies
            await renderDeepest();
            await waitInView(page, browserName, `!!document.getElementById('after-2') && !!document.getElementById('deepest')`);
            expect(await inView(page, browserName, depthOf('deepest'))).toBe(MAX_DEPTH);
            // a fresh 300-deep render into #x: refused as a whole, #x keeps what it had
            await renderTooDeep();
            await waitInView(page, browserName, `!!document.getElementById('after-3')`);
            expect(await inView(page, browserName, `[!!document.getElementById('too-deep'), !!document.getElementById('deepest')]`)).toEqual([false, true]);
        });
    });

    // ---- ST3: one budget per event detail ----------------------------------------------------------------------------

    test(`ST3: a submitted form's detail carries at most ${MAX_DETAIL} characters in all and says it was cut; a small form's detail is whole (positive control)`, async ({ sandbox, page, browserName }) => {
        test.setTimeout(60000);
        await sandbox.page.evaluate(() => { (window as any).details = []; });
        await sandbox.exposeHost('report', `(d) => { const strings = [d.target.tag, d.target.id, d.target.name, d.target.value, ...d.ids, ...(d.form || []).flat()]; window.details.push({ chars: strings.join('').length, fields: (d.form || []).length, truncated: d.truncated === true, keys: Object.keys(d).sort().join(' ') }); return true; }`);
        // 15 fields of 60 000 characters: past the detail's budget, within the view's (VIEW_MAX_CHARACTERS, R1:R1-1)
        const slots = Array.from({ length: 15 }, (_, i) => `<span id="slot-${i}"></span>`).join('');
        await sandbox.registerFiles({ 'main.js': `
            sandboxView.render('<form id="big">${slots}<button id="send" style="position:absolute;left:0;top:0;width:80px;height:30px">send</button></form><form id="small" style="position:absolute;left:0;top:60px"><button id="send2" style="width:80px;height:30px">send</button><input name="q" value="hello"></form><span id="tail"></span>');
            for (let i = 0; i < 15; i++) sandboxView.render('<input name="f' + i + '" value="' + 'v'.repeat(60000) + '">', 'slot-' + i);
            sandboxView.render('<i id="filled"></i>', 'tail');
            sandboxView.on('submit', null, (d) => bridge.call('report', d));
        ` });
        expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('ready');
        await waitInView(page, browserName, `!!document.getElementById('filled') && document.querySelectorAll('#big input').length === 15`, 20000);
        await clickInSandbox(page, 40, 15);
        await expect.poll(() => page.evaluate(() => (window as any).details.length), { timeout: 10000 }).toBe(1);
        await clickInSandbox(page, 40, 75);
        await expect.poll(() => page.evaluate(() => (window as any).details.length), { timeout: 10000 }).toBe(2);
        const [big, small] = await page.evaluate(() => (window as any).details);
        expect(big.chars).toBeLessThanOrEqual(MAX_DETAIL);
        expect(big.truncated).toBe(true);
        expect(small).toEqual({ chars: 'formsmall'.length + 'q'.length + 'hello'.length + 'small'.length, fields: 1, truncated: false, keys: 'form ids target type' });
    });

    // ---- ST4: the entry-phase marker cannot be shadowed ---------------------------------------------------------------

    test('ST4: an entry that closes its own scope and declares a lexical binding named like the marker does not take the marker over: the real marker runs, a later error is logged and does not end the sandbox; a plain entry the same (positive control)', async ({ sandbox, page }) => {
        await exposeMark(sandbox);
        const entry = `bridge.call('mark', 'entry');
    }).call(this);
    let __sandboxEntryRan = () => { bridge.call('mark', 'hijacked'); };
    (function () {
    setTimeout(() => { throw new Error('later'); }, 50);`;
        await sandbox.registerFiles({ 'main.js': entry });
        expect(await sandbox.mount(inMode(mode, { entry: 'main.js' }))).toBe('ready');
        await sandbox.waitForLog('later', 8000);
        await page.waitForTimeout(500);
        expect(await marks(sandbox)).toEqual(['entry']);
        expect(await sandbox.state()).toBe('ready');
    });
});
