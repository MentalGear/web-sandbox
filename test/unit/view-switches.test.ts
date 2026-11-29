import '@src/network'; // the network build: this file tests modes and options the default build does not have (ADR-009)
import { describe, it, expect, vi, afterEach } from 'vitest';
import { inSandboxView, RENDER_RULES, sanitizeRender, VIEW_OPTIONS, VIEW_STILL_PSEUDO_ELEMENTS, VIEW_STILL_STYLE, viewBootstrapSource, type RenderSwitches } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { scriptHashSource } from '@src/lib/csp/script-hash';
import { runBootstrap } from './sandbox-environment';
import { keptCss } from '@src/lib/css-references';
import { declared, parseAsView } from './view-parse';
import { startWith } from './start-app';

/**
 * The strict view's two switches, `allowAnimations` and `allowAutoplay` (both default false), where the
 * library's own logic decides: the renderer (what a style attribute and a media element keep), the view's still
 * stylesheet (its text, and that the view puts it first and checks it is in force), and the element's configuration
 * (values, warnings, other modes, the equal-config comparison). What the browsers make of the stylesheet is in
 * test/e2e/view-switches.spec.ts. Each test failed before the switches existed, but the positive controls (animations on,
 * both switches on) and the equal-config comparison, which compares the whole config and so held already.
 */

const SWITCHES: RenderSwitches = { animations: true, autoplay: false, stylesheets: true, fieldContent: true };

function render(html: string, switches: Partial<RenderSwitches>) {
    const { template, markup } = parseAsView(html);
    sanitizeRender(template.content, () => null, () => false, keptCss, RENDER_RULES, { ...SWITCHES, ...switches }, undefined, { target: 'body', animating: RENDER_RULES.still.known, origins: {}, refused: [], urls: 0, loads: [], markup });
    return template.content;
}

afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

describe('the renderer', () => {
    it('animations off: every animation and transition declaration leaves a style attribute, shorthands, longhands, prefixed and var() alike; the rest stays', () => {
        const fragment = render([
            '<p id="a" style="color: red; animation: spin 1s infinite !important; transition: color 1s; --x: 1s; transition-duration: var(--x); animation-name: spin; margin: 0">x</p>',
            '<p id="b" style="animation: spin 1s infinite">only an animation</p>',
            '<svg><rect id="c" style="fill: red; animation-name: spin; transition-property: fill" width="1" height="1"/></svg>',
        ].join(''), { animations: false });
        const a = fragment.getElementById('a')!.getAttribute('style')!;
        expect(a).not.toMatch(/animation|transition/);
        expect(a).toMatch(/color: red/);
        expect(a).toMatch(/margin: 0/);
        expect(fragment.getElementById('b')!.hasAttribute('style')).toBe(false); // nothing left: no attribute
        const c = fragment.getElementById('c')!.getAttribute('style')!;
        expect(c).not.toMatch(/animation|transition/);
        expect(c).toMatch(/fill: red/);
    });

    it('animations off: a style attribute on an element whose namespace has no CSSOM declaration here (MathML in jsdom) is dropped, failing closed', () => {
        const fragment = render('<math><mi id="m" style="animation: spin 1s infinite">x</mi></math>', { animations: false });
        const mi = fragment.getElementById('m') ?? fragment.querySelector('mi')!;
        expect(mi.hasAttribute('style')).toBe(typeof (globalThis as any).MathMLElement === 'function');
        expect(mi.getAttribute('style') ?? '').not.toMatch(/animation/);
    });

    it('animations on: style attributes are applied as written', () => {
        const style = 'color: red; animation: spin 1s infinite !important; transition: color 1s';
        expect(render(`<p id="a" style="${style}">x</p>`, { animations: true }).getElementById('a')!.getAttribute('style')).toBe(declared(style));
    });

    it('autoplay off: video and audio lose autoplay and keep the rest; on: they keep it', () => {
        const markup = '<video id="v" autoplay muted loop controls></video><audio id="a" autoplay loop></audio>';
        const off = render(markup, { autoplay: false });
        // (crossorigin, disablepictureinpicture and disableremoteplayback are the renderer's own: RENDER_FORCED_ATTRIBUTES)
        expect(off.getElementById('v')!.getAttributeNames().sort()).toEqual(['controls', 'crossorigin', 'disablepictureinpicture', 'disableremoteplayback', 'id', 'loop', 'muted']);
        expect(off.getElementById('a')!.getAttributeNames().sort()).toEqual(['crossorigin', 'disableremoteplayback', 'id', 'loop']);
        const on = render(markup, { autoplay: true });
        expect(on.getElementById('v')!.hasAttribute('autoplay')).toBe(true);
        expect(on.getElementById('a')!.hasAttribute('autoplay')).toBe(true);
    });

    it('stylesheets off (the still stylesheet was refused): every <style>, HTML and SVG, and every stylesheet link go; an icon link stays', () => {
        const isMinted = (url: string) => url.startsWith('blob:null/');
        const files: Record<string, { url: string; type: string }> = { 'a.css': { url: 'blob:null/a', type: 'text/css' }, 'i.png': { url: 'blob:null/i', type: 'image/png' } };
        const run = (stylesheets: boolean) => {
            const { template, markup } = parseAsView('<style>p{}</style><svg><style>rect{}</style></svg><link rel="stylesheet" href="a.css"><link rel="icon" href="i.png"><p>x</p>');
            sanitizeRender(template.content, (path) => files[path] ?? null, isMinted, keptCss, RENDER_RULES, { ...SWITCHES, stylesheets }, undefined, { target: 'body', animating: [], origins: {}, refused: [], urls: 0, loads: [], markup });
            return Array.from(template.content.querySelectorAll('*')).map(e => e.localName + (e.getAttribute('rel') ? `[${e.getAttribute('rel')}]` : ''));
        };
        // a <style> the view shows is a `noframes` holding its text, which the view applies as a constructed stylesheet
        expect(run(true)).toEqual(['noframes', 'svg', 'noframes', 'link[stylesheet]', 'link[icon]', 'p']);
        expect(run(false)).toEqual(['svg', 'link[icon]', 'p']);
    });
});

describe('the still stylesheet (VIEW_STILL_STYLE)', () => {
    it('one anonymous layer: no animation and no transition, !important, on every element; the view adds a rule of its own per pseudo-element its engine supports', () => {
        const declarations = 'animation:none!important;transition:none!important';
        expect(VIEW_STILL_STYLE).toBe(`@layer{*{${declarations}}}`); // constant, so its hash is (R5:M-1: the rules per engine are added through the CSSOM)
        expect(VIEW_OPTIONS.still).toEqual({ pseudoElements: VIEW_STILL_PSEUDO_ELEMENTS, declarations });
        for (const name of ['before', 'after', 'marker', 'placeholder', 'backdrop', 'file-selector-button', '-webkit-slider-thumb', '-moz-range-thumb']) {
            expect(VIEW_STILL_PSEUDO_ELEMENTS as readonly string[]).toContain(name);
        }
        // no animation applies to these, and ::first-letter and ::first-line cost Firefox 22 s for one large replacement
        for (const name of ['first-letter', 'first-line', 'selection', 'target-text', 'spelling-error', 'grammar-error', 'search-text', '-moz-selection']) {
            expect(VIEW_STILL_PSEUDO_ELEMENTS as readonly string[]).not.toContain(name);
        }
        expect(VIEW_OPTIONS.stillStyle).toBe(VIEW_STILL_STYLE);
    });
});

describe('the view bootstrap: the switches from INIT_VIEW', () => {
    const originalWorker = (globalThis as any).Worker;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        delete (globalThis as any).__sandboxViewRuns;
        document.head.replaceChildren();
    });

    async function startView(init: Record<string, unknown>) {
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            postMessage() {}
        };
        runBootstrap(viewBootstrapSource(VIEW_OPTIONS));
        const logic = new MessageChannel(), view = new MessageChannel();
        const toHost: any[] = [];
        view.port2.onmessage = (event) => toHost.push(event.data);
        const html = '<p id="p" style="color: red; animation: spin 1s infinite">x</p><style id="s">p{}</style><video id="v" autoplay></video>';
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html, ...init }, source: window, ports: [logic.port1, view.port1] }));
        await new Promise(resolve => setTimeout(resolve, 20));
        view.port2.close();
        logic.port2.close();
        return { ready: toHost.find(frame => frame.type === 'VIEW_READY') };
    }
    const stillSheets = () => Array.from(document.head.querySelectorAll('style')).filter(style => style.textContent === VIEW_STILL_STYLE);

    it('allowAnimations true, allowAutoplay true: no still stylesheet; inline animations, <style> and autoplay stay', async () => {
        const { ready } = await startView({ allowAnimations: true, allowAutoplay: true });
        expect(stillSheets()).toHaveLength(0);
        expect(ready.stillStyleRefused).toBeUndefined();
        expect(document.getElementById('p')!.getAttribute('style')).toMatch(/animation/);
        expect(document.getElementById('s')).not.toBeNull();
        expect(document.getElementById('v')!.hasAttribute('autoplay')).toBe(true);
    });

    it('allowAnimations false: the still stylesheet is the head\'s first element before anything is rendered, and inline animations go', async () => {
        document.head.innerHTML = '<meta name="referrer" content="no-referrer"><script>/* the bootstrap */</script>';
        const { ready } = await startView({ allowAnimations: false, allowAutoplay: false });
        expect(stillSheets()).toHaveLength(1);
        expect(document.head.firstElementChild).toBe(stillSheets()[0]);
        expect(document.getElementById('p')!.getAttribute('style')).not.toMatch(/animation/);
        expect(document.getElementById('v')!.hasAttribute('autoplay')).toBe(false);
        // jsdom has no `CSS` namespace, so the view takes no hold of the sheet's layer and finds it not in force: the guest's stylesheets go
        // (the path a host page's style-src that refuses the sheet takes in a browser), and the check-in says so
        expect(ready.stillStyleRefused).toBe(true);
        expect(document.getElementById('s')).toBeNull();
    });

    it('anything but a literal true is the safe side of each switch: left out, or not a boolean', async () => {
        for (const init of [{}, { allowAnimations: 'yes', allowAutoplay: 1 }]) {
            await startView(init);
            expect(stillSheets()).toHaveLength(1);
            expect(document.getElementById('v')!.hasAttribute('autoplay')).toBe(false);
            delete (globalThis as any).__sandboxViewRuns;
            document.head.replaceChildren();
            document.body.replaceChildren();
        }
    });
});

describe('the configuration: allowAnimations and allowAutoplay', () => {
    async function element() {
        const { defineWebSandbox } = await import('@src/host');
        defineWebSandbox({ documentUrl: '/sealed-document.html' });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const created = () => {
            const el = document.createElement('web-sandbox') as any;
            document.body.appendChild(el);
            return el;
        };
        const el = created();
        const warnings = () => warn.mock.calls.map(call => String(call[0])).filter(message => /allowAnimations|allowAutoplay/.test(message));
        // what the view is told (INIT_VIEW), for an element of its own started with `config`: read right after start(),
        // before the wrapper loads
        const init = (config: Record<string, unknown>) => {
            const { allowAnimations, allowAutoplay } = startWith(created(), config)._strictInit;
            return { allowAnimations, allowAutoplay };
        };
        return { el, created, warnings, init };
    }

    it('the defaults: no animations, no autoplay; left out and undefined alike', async () => {
        const { init, warnings } = await element();
        expect(init({})).toEqual({ allowAnimations: false, allowAutoplay: false });
        expect(init({ allowAnimations: undefined, allowAutoplay: undefined })).toEqual({ allowAnimations: false, allowAutoplay: false });
        expect(warnings()).toEqual([]);
    });

    it('a boolean is itself', async () => {
        const { init, warnings } = await element();
        expect(init({ allowAnimations: false, allowAutoplay: true })).toEqual({ allowAnimations: false, allowAutoplay: true });
        expect(init({ allowAnimations: true, allowAutoplay: false })).toEqual({ allowAnimations: true, allowAutoplay: false });
        expect(warnings()).toEqual([]);
    });

    it('any other value is refused by start() with a TypeError, and nothing is started', async () => {
        const { created } = await element();
        for (const value of ['false', 0, 1, null, 'yes', {}, []]) {
            for (const name of ['allowAnimations', 'allowAutoplay']) {
                const el = created();
                expect(() => startWith(el, { [name]: value }), `${name}: ${JSON.stringify(value)}`).toThrow(`[Sandbox] start(): ${name} must be a boolean`);
                expect(el.started).toBe(false);
            }
        }
    });

    it('ignored in cooperative and worker mode, with one warning each per element, the way entry is', async () => {
        const { el, created, warnings } = await element();
        const IGNORED = [
            '[Sandbox] "allowAnimations" is used only in strict and sealed mode and was ignored.',
            '[Sandbox] "allowAutoplay" is used only in strict and sealed mode and was ignored.',
        ];
        startWith(el, { mode: 'cooperative', allowAnimations: false, allowAutoplay: true });
        el.reset();
        expect(warnings()).toEqual(IGNORED);
        startWith(created(), { mode: 'worker', allowAnimations: true, allowAutoplay: true });
        startWith(created(), { mode: 'cooperative', allowAnimations: undefined });
        expect(warnings(), 'another element says them for itself; a switch left undefined is not given').toEqual([...IGNORED, ...IGNORED]);
    });

    it("the view's check-in says the host page refused the still stylesheet: one warning per element, with its hash", async () => {
        const { el } = await element();
        startWith(el, { mode: 'strict', allowAnimations: false });
        const { port1 } = new MessageChannel();
        el._viewPort = port1;
        const warn = vi.mocked(console.warn);
        el._onViewMessage(port1, { type: 'VIEW_READY', width: 400, height: 300, stillStyleRefused: true });
        el._lc = { ...el._lc, state: 'loading' };
        el._onViewMessage(port1, { type: 'VIEW_READY', width: 400, height: 300, stillStyleRefused: true });
        const said = warn.mock.calls.map(call => String(call[0])).filter(message => message.includes('stops animations'));
        expect(said).toEqual([`[Sandbox] allowAnimations is false, and the host page's style-src refuses the view's stylesheet that stops animations, so the view shows no guest stylesheet (<style>, <link rel="stylesheet">). Allow 'unsafe-inline' or ${scriptHashSource(VIEW_STILL_STYLE)} in style-src (see docs/API.md#host-page-policy).`]);
        port1.close();
    });
});

// Strict mode's view is told the grant by the network build's host (network-host.ts, _viewInit), sealed mode's by the
// element (host.ts; test/unit/view-state-selectors.test.ts): both pass the stored value, true unless it is false.
describe('the configuration: allowFieldContentStyles in strict mode', () => {
    it('left out or true, the view is told true; false, false', async () => {
        const { defineWebSandbox } = await import('@src/host');
        defineWebSandbox({ documentUrl: '/sealed-document.html' });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const told = (config: Record<string, unknown>) => {
            const el = document.body.appendChild(document.createElement('web-sandbox')) as any;
            return startWith(el, { mode: 'strict', ...config })._strictInit.allowFieldContentStyles;
        };
        expect([told({}), told({ allowFieldContentStyles: undefined }), told({ allowFieldContentStyles: true }), told({ allowFieldContentStyles: false })]).toEqual([true, true, true, false]);
    });
});
