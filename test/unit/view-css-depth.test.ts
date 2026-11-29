import { afterEach, describe, expect, it } from 'vitest';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_RULES, type RenderSwitches, sanitizeRender, selectorAdmitted, VIEW_CSS_TOO_DEEP, VIEW_MAX_CSS_DEPTH, VIEW_OPTIONS, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { cssReferences, keepsUrl, withKeptReferences, type CssOutline } from '@src/lib/css-references';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { FileStore } from '@src/lib/files';
import { viewFilesPlan } from '@src/lib/view-passes';
import { viewStylesheets } from '@src/lib/file-rewrites';
import { LIMITS } from '@src/lib/limits';
import { scalingRatio, SCALING_CACHE_BYTES, SCALING_TIMEOUT_MS, type ScalingSize } from './scaling';

/**
 * The depth of the guest's CSS no parser of the view's is given past VIEW_MAX_CSS_DEPTH (BD9:LIM-2): an engine's parser
 * recurses through the nesting of blocks and functions and stops only at the thread's stack, which ended the renderer
 * (and the host page in it) on Chromium and WebKit. The one reading of a text's depth is the tokenizer's (cssReferences,
 * `outline`), the scan that reads its URLs; the engines' side is test/e2e/view-css-bounds.spec.ts.
 */

const depthOf = (source: string) => {
    const outline: CssOutline = { depth: 0 };
    cssReferences(source, 'loads', '', undefined, outline);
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
        expect(VIEW_CSS_TOO_DEEP).toContain(`deeper than ${VIEW_MAX_CSS_DEPTH} levels`);
    });
});

describe('a registered stylesheet nested past the cap gets no URL in the view', () => {
    it("sealed mode's plan leaves it out with a note; one at the cap is the view's", () => {
        const plan = viewFilesPlan(given({ 'deep.css': rules(VIEW_MAX_CSS_DEPTH + 1), 'cap.css': rules(VIEW_MAX_CSS_DEPTH), 'main.js': '1' }), VIEW_OPTIONS.appFiles, cssReferences, keepsUrl);
        expect(plan.viewFiles.map(entry => entry[0]).sort()).toEqual(['cap.css']);
        expect(plan.notes).toEqual([['unreadable', 'deep.css', 'depth']]);
    });

    it("strict mode's host page leaves it out with the same reason", () => {
        const { entries, dropped } = viewStylesheets(given({ 'deep.css': rules(VIEW_MAX_CSS_DEPTH + 1), 'cap.css': rules(VIEW_MAX_CSS_DEPTH) }));
        expect(entries.map(entry => entry[0])).toEqual(['cap.css']);
        expect(dropped).toEqual([{ path: 'deep.css', urls: [], unreadable: VIEW_CSS_TOO_DEEP }]);
    });
});

// The view's bootstrap in this document, as test/unit/view-state-selectors.test.ts runs it.
describe("the view gives no parser a text nested past the cap: the admission, a <style>, a style attribute, a set({ css }) value", () => {
    const originalWorker = (globalThis as any).Worker;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        delete (globalThis as any).__sandboxViewRuns;
        delete (globalThis as any).__admission;
        delete (Document.prototype as any).adoptedStyleSheets;
        document.body.replaceChildren();
    });

    /** The view started on `html`, its render port, the sheets it adopted, and the admission it gave its files. */
    async function startView(html: string) {
        const adopted: CSSStyleSheet[][] = [];
        Object.defineProperty(Document.prototype, 'adoptedStyleSheets', { configurable: true, get: () => adopted[adopted.length - 1] ?? [], set: (list: CSSStyleSheet[]) => { adopted.push(list); } });
        const workers: { transfer: MessagePort[] }[] = [];
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            constructor() { workers.push({ transfer: [] }); }
            postMessage(_message: unknown, transfer: MessagePort[]) { workers[workers.length - 1]!.transfer = transfer; }
        };
        const install = `(entries, writes, types, admit) => { globalThis.__admission = admit; return (${inSandboxFiles.toString()})(entries, writes, types, admit); }`;
        new Function(`(${inSandboxView.toString()})(${install}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, undefined, undefined, ${selectorAdmitted.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html, allowAnimations: true }, source: window, ports: [a.port1, b.port1] }));
        const render = workers[0]!.transfer[1]!;
        render.postMessage({ type: 'VIEW_STARTED' });
        await new Promise(resolve => setTimeout(resolve, 100));
        const sheets = () => (adopted[adopted.length - 1] ?? []).map(sheet => [...sheet.cssRules].map(rule => rule.cssText.replace(/\s+/g, ' ')).join(' '));
        return { render, sheets, admit: (globalThis as any).__admission as (text: string) => string };
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 100));

    it('a registered stylesheet past the cap is admitted as the empty text, one at it as it is', async () => {
        const { admit } = await startView('');
        expect(admit('#m { color: red } ' + rules(VIEW_MAX_CSS_DEPTH + 1))).toBe('');
        const atCap = '#m { color: red } ' + ':is('.repeat(VIEW_MAX_CSS_DEPTH) + 'a' + ')'.repeat(VIEW_MAX_CSS_DEPTH) + '{}';
        expect(admit(atCap)).toBe(atCap);
    });

    it("a <style> past the cap has no rules, one at it has its own; so for a text() into one", async () => {
        // jsdom's parser takes nested blocks to its own time: the depth is in a value's parentheses here
        const nested = (depth: number) => `.p { --x: ${'('.repeat(depth - 1)}${')'.repeat(depth - 1)} }`;
        const past = '#m { color: red } ' + nested(VIEW_MAX_CSS_DEPTH + 1);
        const atCap = '#n { color: blue } ' + nested(VIEW_MAX_CSS_DEPTH);
        const { render, sheets } = await startView(`<style id="s">${past}</style><style>${atCap}</style>`);
        expect(sheets()).toHaveLength(2);
        expect(sheets()[0]).toBe('');
        expect(sheets()[1]).toContain('#n');
        render.postMessage({ type: 'VIEW_TEXT', into: 's', text: `#k { color: green } ${'('.repeat(VIEW_MAX_CSS_DEPTH + 1)}` });
        await settle();
        expect(sheets()[0]).toBe('');
        render.postMessage({ type: 'VIEW_TEXT', into: 's', text: `#k { color: green } ${'('.repeat(VIEW_MAX_CSS_DEPTH - 1)}` });
        await settle();
        expect(sheets()[0]).toContain('#k');
    });

    it('a style attribute past the cap is dropped, one at it applies; a set({ css }) value past it sets nothing', async () => {
        const deepValue = 'calc(' + '('.repeat(VIEW_MAX_CSS_DEPTH) + '1px' + ')'.repeat(VIEW_MAX_CSS_DEPTH) + ')';
        const capValue = 'calc(' + '('.repeat(VIEW_MAX_CSS_DEPTH - 1) + '1px' + ')'.repeat(VIEW_MAX_CSS_DEPTH - 1) + ')';
        const { render } = await startView(`<p id="d" style="color: red; width: ${deepValue}">d</p><p id="c" style="color: red; width: ${capValue}">c</p>`);
        expect(document.getElementById('d')!.getAttribute('style')).toBeNull();
        expect((document.getElementById('c') as HTMLElement).style.color).toBe('red');
        render.postMessage({ type: 'VIEW_SET', id: 'c', css: { '--deep': '('.repeat(VIEW_MAX_CSS_DEPTH + 1), '--shallow': '('.repeat(4) + 'x' + ')'.repeat(4) } });
        await settle();
        const style = (document.getElementById('c') as HTMLElement).style;
        expect(style.getPropertyValue('--deep')).toBe('');
        expect(style.getPropertyValue('--shallow')).toBe('((((x))))');
    });

    it("the renderer's keptCss is the view's: a style attribute is applied as the text keptCss answers", () => {
        const template = document.createElement('template');
        template.innerHTML = '<p style="color: red">x</p>';
        const switches: RenderSwitches = { animations: true, autoplay: true, stylesheets: true, fieldContent: true };
        sanitizeRender(template.content, () => null, () => false, () => '', RENDER_RULES, switches);
        expect((template.content.firstElementChild as HTMLElement).getAttribute('style')).toBeNull();
    });
});
