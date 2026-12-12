import { describe, expect, it } from 'vitest';
import { keptCss } from '@src/lib/css-references';
import { RENDER_ATTRIBUTES, RENDER_FORCED_ATTRIBUTES, RENDER_RULES, type RenderContext, sanitizeRender, VIEW_FORCED_RULES, VIEW_OPTIONS, VIEW_UNPREVENTABLE_FOCUS_TYPES, VIEW_VALUE_KINDS, viewBootstrapSource } from '@src/lib/in-sandbox-view';
import { SyntaxKind, tokenize } from '../../scripts/js-tokens';

/**
 * The host page's scroll position (INHERITED_CONTEXT.scrollPosition; BD11:EMBEDDER-1, BD13:EMBEDDER-1): in the view, focus
 * moves only through the view's one focus function, focusWithoutScroll, which focuses with `preventScroll`: the guest's
 * `set({ focus })` and a label's activation through focusInView, which then reveals its target by assigning scroll
 * offsets inside the view, and the user's press through focusUnder, before the browser's own default action, which then
 * finds the element focused. Never through a browser's scroll-into-view, which scrolls every ancestor frame. This holds
 * the bootstrap's text to that: one call site of the platform's focus (each namespace's), with `preventScroll`, a press
 * listener in capture, and nothing that scrolls into view or runs the browser's interactive validation. And the renderer
 * gives every form `novalidate`, whatever the guest wrote, so the browser's validation, which focuses an invalid control,
 * never runs. An input type whose focus an engine scrolls whatever it asks (VIEW_UNPREVENTABLE_FOCUS_TYPES) is kept, and
 * the view never focuses one itself: the guest's `set({ focus })` of one is refused, and a label's activation clicks one
 * without focusing it; the user's own press on one is the residual `unpreventableReveal` (BD13:EMBEDDER-1). The view's
 * first layer keeps a select's picker the browser's (VIEW_FORCED_RULES): a customizable picker is revealed by its own
 * offset, past the element's box (S111).
 * test/e2e/view-focus-scroll.spec.ts holds the routes, every element and input type the renderer keeps, each lever and
 * each pointer act, to the engines.
 */

const text = viewBootstrapSource(VIEW_OPTIONS, null);
const tokens = tokenize(text);

/** The names that scroll an element into view through its ancestor frames, or focus one through the browser's validation. */
const SCROLLS_INTO_VIEW = ['scrollIntoView', 'scrollIntoViewIfNeeded', 'reportValidity'];

describe("the view's bootstrap focuses only through focusInView, and never scrolls into view", () => {
    it('names none of the platform members that scroll into view, as an identifier or as a string', () => {
        const named = tokens.filter(token => (token.kind === SyntaxKind.Identifier && SCROLLS_INTO_VIEW.includes(token.text))
            || (token.kind === SyntaxKind.StringLiteral && SCROLLS_INTO_VIEW.includes(token.text.slice(1, -1))));
        expect(named.map(token => `${token.text} at ${token.start}`)).toEqual([]);
    });

    // the platform's focus of each namespace, as the bootstrap reads it: into one table, by namespace
    const FOCUS_READS = [/\[\[HTML_NS, HTMLElement\.prototype\], \["http:\/\/www\.w3\.org\/2000\/svg", SVGElement\.prototype\]\]/, /\["http:\/\/www\.w3\.org\/1998\/Math\/MathML", MathMLElementOfView\.prototype\]/, /focusOfNamespace\[takesFocus\[i\]\[0\]\] = proto\.focus;/];

    it("reads the platform's focus of each namespace once, into one table, and the only other `.focus` it reads is the guest's set() field", () => {
        const reads: string[] = [];
        for (let i = 1; i < tokens.length; i++) {
            if (tokens[i]!.kind !== SyntaxKind.Identifier || tokens[i]!.text !== 'focus' || tokens[i - 1]!.kind !== SyntaxKind.DotToken) continue;
            reads.push(`${tokens[i - 2]!.text}.focus`);
        }
        expect(reads.filter(read => read !== 'fields.focus')).toEqual(['proto.focus']);
        for (const read of FOCUS_READS) expect(text).toMatch(read);
    });

    it('calls it at one site, with preventScroll, and every focus of the view goes through that site', () => {
        const table = [...text.matchAll(/\bfocusOfNamespace\b/g)];
        expect(table, 'the table: its declaration, its entries and one read').toHaveLength(3);
        expect(text).toMatch(/const focus = focusOfNamespace\[call\(namespaceOf, target, \[\]\)\];\s+if \(focus\) call\(focus, target, \[\{ preventScroll: (true|!0) \}\]\);/);
        expect([...text.matchAll(/\bcall\(focus\b/g)]).toHaveLength(1);
        // its callers: focusInView (set({ focus }), a label's activation) and focusUnder (the user's press, in capture)
        expect([...text.matchAll(/\bfocusWithoutScroll\(/g)]).toHaveLength(2);
        expect(text).toContain('addEventListener("mousedown", focusUnder, true);');
    });

    it('keeps a select\'s picker the browser\'s, in the first layer, with either allowAnimations', () => {
        expect(VIEW_FORCED_RULES).toContain('::picker(select){appearance:auto!important}');
        expect(VIEW_OPTIONS.still.forced).toBe(VIEW_FORCED_RULES);
        expect(text).toMatch(/const stillRefused = !stillStyleInForce\(switches\.animations\);/);
    });

    it('never focuses an input of a type whose focus scrolls whatever it asks: both callers of focusInView ask first', () => {
        expect(VIEW_OPTIONS.unpreventableFocusTypes).toBe(VIEW_UNPREVENTABLE_FOCUS_TYPES);
        // its two calls: set({ focus }) after the refusal, and a label's activation behind the same test
        expect([...text.matchAll(/\bfocusInView\(/g)]).toHaveLength(2);
        expect(text).toMatch(/if \(focusScrollsAnyway\(target\)\) throw new RangeError\("VIEW_FOCUS_SCROLLS"\);\s+focusInView\(target\);/);
        expect(text).toMatch(/if \(!focusScrollsAnyway\(control\)\) focusInView\(control\);/);
    });

    // the scan's own control: each of these, put into the text, is found
    it('the scan finds a scroll into view, a second focus call and a focus without preventScroll (positive control)', () => {
        for (const planted of ['target.scrollIntoView({ block: "nearest" });', 'target["scrollIntoView"]();', 'form.reportValidity();']) {
            const found = tokenize(planted).filter(token => SCROLLS_INTO_VIEW.includes(token.kind === SyntaxKind.StringLiteral ? token.text.slice(1, -1) : token.text));
            expect(found.length, planted).toBeGreaterThan(0);
        }
        expect([...`${text} call(focus, other, []);`.matchAll(/\bcall\(focus\b/g)]).toHaveLength(2);
    });
});

describe('the browser\'s interactive validation never runs in the view: `novalidate` on every form (RENDER_FORCED_ATTRIBUTES)', () => {
    // the renderer as the view runs it, on an inert fragment, with no file and no origin
    const sanitize = (html: string) => {
        const template = document.createElement('template');
        template.innerHTML = html;
        const context: RenderContext = { target: 'body', animating: RENDER_RULES.still.known, origins: {}, refused: [], urls: 0, loads: [] };
        sanitizeRender(template.content, () => null, () => false, (text, dropped, property) => keptCss(text, dropped, property, () => false), RENDER_RULES, { animations: true, autoplay: true, stylesheets: true }, undefined, context);
        return template.content;
    };

    it('every input type the value model knows is kept, in any case, the ones whose focus scrolls whatever it asks included (BD13:EMBEDDER-1)', () => {
        const types = Object.values(VIEW_VALUE_KINDS).flat() as string[];
        for (const type of VIEW_UNPREVENTABLE_FOCUS_TYPES) expect(types).toContain(type);
        for (const type of types) {
            const fragment = sanitize(`<input id="a" type="${type}"><input id="b" type="${type.toUpperCase()}">`);
            for (const id of ['a', 'b']) expect((fragment.getElementById(id) as HTMLInputElement).getAttribute('type'), `${type} (${id})`).toBe(id === 'a' ? type : type.toUpperCase());
        }
    });

    it('is forced on every form, and neither `novalidate` nor `formnovalidate` is the guest\'s to write', () => {
        expect(RENDER_FORCED_ATTRIBUTES).toContainEqual(['form', 'novalidate', '']);
        const allowed = [...RENDER_ATTRIBUTES.html, ...Object.values(RENDER_ATTRIBUTES.htmlElements).flat()];
        expect(allowed).not.toContain('novalidate');
        expect(allowed).not.toContain('formnovalidate');
    });

    it('a form the guest renders has it, with or without the guest\'s own, and a control it associates by `form` is in it', () => {
        const fragment = sanitize('<form id="a"><input required></form><form id="b" novalidate="no"></form><input id="c" form="a" required><button id="d" form="a" formnovalidate>go</button>');
        for (const id of ['a', 'b']) expect(fragment.getElementById(id)!.getAttribute('novalidate'), id).toBe('');
        expect(fragment.getElementById('c')!.getAttribute('form'), "the control names the guest's form").toBe('a');
        expect(fragment.getElementById('d')!.hasAttribute('formnovalidate')).toBe(false);
    });
});
