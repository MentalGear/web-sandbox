import '@src/network'; // the network build: strict mode's host page reads the registered stylesheets (ADR-009)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cssLoadBound, CssTooDeepRefusal, inSandboxView, isStyleProperty, RENDER_RULES, type RenderSwitches, sanitizeRender, VIEW_MAX_CSS_DEPTH, VIEW_OPTIONS, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { cssReferences, keepsUrl, withKeptReferences, type CssOutline } from '@src/lib/css-references';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { FileStore } from '@src/lib/files';
import { viewFilesPlan } from '@src/lib/view-passes';
import { viewStylesheets } from '@src/lib/file-rewrites';
import { LIMITS } from '@src/lib/limits';
import { reasonText } from '@src/lib/reasons';
import { BUILD_FINDINGS, findingsOf } from '@src/lib/build-findings';
import { buildFinding } from '@src/lib/startup-verdicts';
import { scalingRatio, SCALING_CACHE_BYTES, SCALING_TIMEOUT_MS, type ScalingSize } from './scaling';
import { startWith } from './start-app';

/**
 * The depth of the guest's CSS no parser of the view's is given past VIEW_MAX_CSS_DEPTH (BD9:LIM-2): an engine's parser
 * recurses through the nesting of blocks and functions and stops only at the thread's stack, which ended the renderer
 * (and the host page in it) on Chromium and WebKit. The one reading of a text's depth is the tokenizer's (cssReferences,
 * `outline`), the scan that reads its URLs. An app whose CSS nests deeper is refused, never run with that CSS left out: a
 * registered stylesheet, or a `<style>` or `style` attribute of `html`, ends the build before the guest's entry runs, and a
 * later text ends the sandbox with nothing of its operation applied, each with the reason `cssTooDeep`. The engines'
 * side is test/e2e/view-css-bounds.spec.ts.
 */

const depthOf = (source: string) => {
    const outline: CssOutline = { depth: 0 };
    cssReferences(source, 'loads', '', outline);
    return outline.depth;
};
const rules = (depth: number) => 'a{'.repeat(depth) + 'color:red;' + '}'.repeat(depth);
const given = (files: Record<string, string>) => {
    const store = new FileStore(() => {});
    store.register(files);
    return store.snapshot();
};

describe('the depth of a CSS text (cssReferences, `outline`)', () => {
    it('is the deepest nesting of blocks and functions, a closing token closing only the one it matches', () => {
        const cases: [source: string, depth: number][] = [
            ['', 0],
            ['a { color: red }', 1],
            ['@media screen { .a { & :hover { b: calc((1px + var(--x, 2px)) * 2) } } }', 6],
            [':is(:not(:where(a))) {}', 3],
            ['[a="b"] {}', 1],
            // a closer that matches nothing open is a token of what is open: `{(}` opens two and closes none
            ['{(}{(}{(}', 6],
            ['a { b: (] ) }', 2],
            [')))a{}', 1],
        ];
        for (const [source, depth] of cases) expect(depthOf(source), source).toBe(depth);
    });

    it('counts no bracket of a string, a comment, an escape or a url token', () => {
        for (const source of ['a { content: "{{{(((" }', "a { content: '[[[' }", '/* {{{ ((( */ a {}', 'a\\{\\{\\{ {}', 'a { b: url({{{) }', 'a { b: url((((() }']) {
            expect(depthOf(source), source).toBe(1);
        }
        expect(depthOf('/* {{{')).toBe(0);
    });

    it('counts the whole text, past the cap', () => {
        expect(depthOf(rules(100000))).toBe(100000);
        expect(depthOf(':is('.repeat(50000) + 'a' + ')'.repeat(50000) + '{}')).toBe(50000);
    });

    // The scan read the whole stack for every token (whether it is in an @font-face block, whether a `}` closes one): the
    // square of the depth, 6.5 s for 80 KB of `(` and `}` in Bun, measured. Every guest CSS text in the view and every
    // registered stylesheet in the plan and the host page is read so.
    for (const [shape, text] of [['nested blocks', (n: number) => 'a{'.repeat(n / 2)], ['parentheses a `}` closes none of', (n: number) => '('.repeat(n / 2) + '}'.repeat(n / 2)]] as const) {
        it(`is linear in the text however deep it nests: ${shape}`, { timeout: SCALING_TIMEOUT_MS }, () => {
            const sized = (n: number): ScalingSize => () => {
                const source = text(n);
                return { run: () => depthOf(source), verify: (depth) => expect(depth).toBeGreaterThan(n / 12) };
            };
            const result = scalingRatio(sized(SCALING_CACHE_BYTES / 8), sized(SCALING_CACHE_BYTES), { bound: 24 });
            expect(result.ratio, result.message).toBeLessThan(24);
        });
    }

    it('is the cap the registry states, and the view, the plan and the host are given', () => {
        expect(VIEW_MAX_CSS_DEPTH).toBe(256);
        expect(LIMITS.VIEW_MAX_CSS_DEPTH.value).toBe(VIEW_MAX_CSS_DEPTH);
        expect(VIEW_OPTIONS.maxCssDepth).toBe(VIEW_MAX_CSS_DEPTH);
        expect(VIEW_OPTIONS.appFiles.maxCssDepth).toBe(VIEW_MAX_CSS_DEPTH);
    });

    it('past the cap is refused with one reason, which states the cap and what to do, and names no file or text of the app', () => {
        const reason = reasonText('cssTooDeep');
        expect(reason).toContain(`deeper than ${VIEW_MAX_CSS_DEPTH} levels`);
        expect(reason).toContain(`nest it at most ${VIEW_MAX_CSS_DEPTH} levels deep`);
        expect(BUILD_FINDINGS.cssDepth.reason).toBe('cssTooDeep');
        const held = Object.fromEntries(findingsOf('view').map(name => [name, true]));
        expect(buildFinding({ ...held, cssDepth: false }, 'view')).toBe(reason);
    });
});

/** An element of `mode` started on `files`, with the reasons of its `terminated` events. */
async function mounted(mode: 'sealed' | 'strict', files: Record<string, string>) {
    const { defineWebSandbox } = await import('@src/host');
    defineWebSandbox({ documentUrl: '/sealed-document.html' });
    const el = document.createElement('web-sandbox') as any;
    const reasons: string[] = [];
    el.addEventListener('terminated', (event: CustomEvent) => reasons.push(event.detail?.reason));
    document.body.appendChild(el);
    startWith(el, { mode, entry: 'main.js' }, { files });
    return { el, reasons };
}

describe("a registered stylesheet nested past the cap ends the build before the guest's entry runs", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it("sealed mode's plan finds it, linked or not (the view then makes no file and starts no worker: VIEW_FINDINGS); one at the cap is the view's, with no note", () => {
        const deep = viewFilesPlan(given({ 'deep.css': rules(VIEW_MAX_CSS_DEPTH + 1), 'cap.css': rules(VIEW_MAX_CSS_DEPTH), 'main.js': '1' }), VIEW_OPTIONS.appFiles, cssReferences, keepsUrl);
        expect(deep.tooDeep).toBe(true);
        expect(deep.notes).toEqual([]);
        const cap = viewFilesPlan(given({ 'cap.css': rules(VIEW_MAX_CSS_DEPTH), 'main.js': '1' }), VIEW_OPTIONS.appFiles, cssReferences, keepsUrl);
        expect(cap.tooDeep).toBe(false);
        expect(cap.viewFiles.map(entry => entry[0])).toEqual(['cap.css']);
        expect(cap.notes).toEqual([]);
    });

    it("strict mode's host page refuses it as it reads the stylesheets: the build ends with the reason before any frame exists", async () => {
        expect(() => viewStylesheets(given({ 'deep.css': rules(VIEW_MAX_CSS_DEPTH + 1), 'cap.css': rules(VIEW_MAX_CSS_DEPTH) }))).toThrow(CssTooDeepRefusal);
        expect(viewStylesheets(given({ 'cap.css': rules(VIEW_MAX_CSS_DEPTH) })).entries.map(entry => entry[0])).toEqual(['cap.css']);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { el, reasons } = await mounted('strict', { 'main.js': 'void 0', 'deep.css': rules(VIEW_MAX_CSS_DEPTH + 1) });
        await vi.waitFor(() => expect(reasons).toEqual([reasonText('cssTooDeep')]));
        expect(el.state).toBe('terminated');
        expect(el.shadowRoot.querySelector('iframe')).toBeNull();
    });

    it('the control: a strict app whose stylesheet nests at the cap builds its frame', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { el, reasons } = await mounted('strict', { 'main.js': 'void 0', 'cap.css': rules(VIEW_MAX_CSS_DEPTH) });
        expect(el.state).toBe('loading');
        expect(el.shadowRoot.querySelector('iframe')).not.toBeNull();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(reasons).toEqual([]);
    });

    for (const mode of ['sealed', 'strict'] as const) {
        it(`${mode} mode: the view's VIEW_CSS_TOO_DEEP ends the sandbox with the reason`, async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const { el, reasons } = await mounted(mode, { 'main.js': 'void 0' });
            const { port1 } = new MessageChannel();
            el._viewPort = port1;
            el._onViewMessage(port1, { type: 'VIEW_CSS_TOO_DEEP' });
            port1.close();
            await vi.waitFor(() => expect(el.state).toBe('terminated'));
            expect(reasons).toEqual([reasonText('cssTooDeep')]);
        });
    }
});

// The view's bootstrap in this document.
describe('the view ends the sandbox on a text nested past the cap, with nothing of it applied: a <style>, a style attribute, a set({ css }) value', () => {
    const originalWorker = (globalThis as any).Worker;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        delete (globalThis as any).__sandboxViewRuns;
        delete (Document.prototype as any).adoptedStyleSheets;
        document.body.replaceChildren();
    });

    /**
     * The view started on `html`: the workers it started, its render port (none without a worker), the frames it posted on
     * its view port, and the sheets it adopted.
     */
    async function startView(html: string) {
        const adopted: CSSStyleSheet[][] = [];
        Object.defineProperty(Document.prototype, 'adoptedStyleSheets', { configurable: true, get: () => adopted[adopted.length - 1] ?? [], set: (list: CSSStyleSheet[]) => { adopted.push(list); } });
        const workers: { transfer: MessagePort[] }[] = [];
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            constructor() { workers.push({ transfer: [] }); }
            postMessage(_message: unknown, transfer: MessagePort[]) { workers[workers.length - 1]!.transfer = transfer; }
        };
        new Function(`(${inSandboxView.toString()})(${inSandboxFiles.toString()}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, undefined, undefined);`)();
        const a = new MessageChannel(), b = new MessageChannel();
        const frames: string[] = [];
        b.port2.onmessage = (event: MessageEvent) => frames.push(event.data?.type);
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html, allowAnimations: true }, source: window, ports: [a.port1, b.port1] }));
        const render = workers.length > 0 ? workers[0]!.transfer[1]! : null;
        render?.postMessage({ type: 'VIEW_STARTED' });
        await settle();
        const sheets = () => (adopted[adopted.length - 1] ?? []).map(sheet => [...sheet.cssRules].map(rule => rule.cssText.replace(/\s+/g, ' ')).join(' '));
        return { workers, render, frames, sheets };
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 150));
    // jsdom's parser takes nested blocks to its own time: the depth is in a value's parentheses here
    const nested = (depth: number) => `.p { --x: ${'('.repeat(depth - 1)}${')'.repeat(depth - 1)} }`;
    const deepValue = 'calc(' + '('.repeat(VIEW_MAX_CSS_DEPTH) + '1px' + ')'.repeat(VIEW_MAX_CSS_DEPTH) + ')';
    const capValue = 'calc(' + '('.repeat(VIEW_MAX_CSS_DEPTH - 1) + '1px' + ')'.repeat(VIEW_MAX_CSS_DEPTH - 1) + ')';

    it("html's <style> or style attribute past the cap ends the build before the worker starts: nothing shown, no entry run", async () => {
        for (const html of [`<p id="m">m</p><style>#m { color: red } ${nested(VIEW_MAX_CSS_DEPTH + 1)}</style>`, `<p id="d" style="color: red; width: ${deepValue}">d</p>`]) {
            const { workers, frames, sheets } = await startView(html);
            expect(frames, html.slice(0, 40)).toContain('VIEW_CSS_TOO_DEEP');
            expect(workers, 'no worker, so no entry').toHaveLength(0);
            expect(document.body.children, 'nothing of the initial view').toHaveLength(0);
            expect(sheets()).toEqual([]);
            document.body.replaceChildren();
            delete (globalThis as any).__sandboxViewRuns;
        }
    });

    it("the control: html's CSS at the cap applies, and the worker starts", async () => {
        const { workers, frames, sheets } = await startView(`<p id="c" style="color: red; width: ${capValue}">c</p><style>#n { color: blue } ${nested(VIEW_MAX_CSS_DEPTH)}</style>`);
        expect(frames).not.toContain('VIEW_CSS_TOO_DEEP');
        expect(workers).toHaveLength(1);
        expect((document.getElementById('c') as HTMLElement).style.color).toBe('red');
        expect(sheets()[0]).toContain('#n');
    });

    it('a text() into a <style> past the cap ends the sandbox: its sheet stays as it was, and nothing applies after it', async () => {
        const { render, frames, sheets } = await startView('<style id="s">#n { color: blue }</style><p id="t">t</p>');
        render!.postMessage({ type: 'VIEW_TEXT', into: 's', text: `#k { color: green } ${'('.repeat(VIEW_MAX_CSS_DEPTH + 1)}` });
        await settle();
        expect(frames.filter(type => type === 'VIEW_CSS_TOO_DEEP')).toHaveLength(1);
        expect(sheets()[0]).toContain('#n');
        expect(sheets()[0]).not.toContain('#k');
        render!.postMessage({ type: 'VIEW_TEXT', into: 't', text: 'later' });
        await settle();
        expect(document.getElementById('t')!.textContent).toBe('t');
    });

    it('a render whose style attribute or <style> nests past the cap ends the sandbox, and inserts nothing', async () => {
        for (const markup of [`<p id="x" style="width: ${deepValue}">x</p>`, `<p id="x">x</p><style>${nested(VIEW_MAX_CSS_DEPTH + 1)}</style>`]) {
            const { render, frames } = await startView('<div id="root">r</div>');
            render!.postMessage({ type: 'VIEW_RENDER', into: 'root', html: markup });
            await settle();
            expect(frames, markup.slice(0, 40)).toContain('VIEW_CSS_TOO_DEEP');
            expect(document.getElementById('root')!.textContent).toBe('r');
            expect(document.getElementById('x')).toBeNull();
            document.body.replaceChildren();
            delete (globalThis as any).__sandboxViewRuns;
        }
    });

    it('a set({ css }) value past the cap ends the sandbox, and no value of that set applies', async () => {
        const { render, frames } = await startView('<p id="c">c</p>');
        render!.postMessage({ type: 'VIEW_SET', id: 'c', css: { '--shallow': '('.repeat(4) + 'x' + ')'.repeat(4), '--deep': '('.repeat(VIEW_MAX_CSS_DEPTH + 1) } });
        await settle();
        expect(frames.filter(type => type === 'VIEW_CSS_TOO_DEEP')).toHaveLength(1);
        const style = (document.getElementById('c') as HTMLElement).style;
        expect(style.getPropertyValue('--deep')).toBe('');
        expect(style.getPropertyValue('--shallow')).toBe('');
    });

    it('the control: a set({ css }) value at the cap applies', async () => {
        const { render, frames } = await startView('<p id="c">c</p>');
        render!.postMessage({ type: 'VIEW_SET', id: 'c', css: { '--shallow': '('.repeat(4) + 'x' + ')'.repeat(4), '--cap': '('.repeat(VIEW_MAX_CSS_DEPTH - 1) } });
        await settle();
        expect(frames).not.toContain('VIEW_CSS_TOO_DEEP');
        expect((document.getElementById('c') as HTMLElement).style.getPropertyValue('--shallow')).toBe('((((x))))');
    });

    it("the renderer's keptCss is the view's: a style attribute is applied as the text keptCss answers", () => {
        const template = document.createElement('template');
        template.innerHTML = '<p style="color: red">x</p>';
        const switches: RenderSwitches = { animations: true, autoplay: true, stylesheets: true };
        sanitizeRender(template.content, () => null, () => false, () => '', RENDER_RULES, switches);
        expect((template.content.firstElementChild as HTMLElement).getAttribute('style')).toBeNull();
    });
});
