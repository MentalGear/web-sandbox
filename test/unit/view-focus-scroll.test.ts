import { describe, expect, it } from 'vitest';
import { keptCss } from '@src/lib/css-references';
import { RENDER_ATTRIBUTES, RENDER_FORCED_ATTRIBUTES, RENDER_RULES, type RenderContext, sanitizeRender, VIEW_OPTIONS, viewBootstrapSource } from '@src/lib/in-sandbox-view';
import { SyntaxKind, tokenize } from '../../scripts/js-tokens';

/**
 * The host page's scroll position (INHERITED_CONTEXT.scrollPosition; BD11:EMBEDDER-1): in the view, focus moves to an element
 * that is not under the user's pointer only through the view's one focus function, focusInView, which focuses with
 * `preventScroll` and reveals its target by assigning scroll offsets inside the view, never through a browser's
 * scroll-into-view, which scrolls every ancestor frame. This holds the bootstrap's text to that: one call site of the
 * platform's focus, with `preventScroll`, and nothing that scrolls into view or runs the browser's interactive validation.
 * And the renderer gives every form `novalidate`, whatever the guest wrote, so the browser's validation, which focuses an
 * invalid control, never runs. test/e2e/view-focus-scroll.spec.ts holds the routes, and every element the renderer keeps,
 * to the engines.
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

    it("reads the platform's focus once, from HTMLElement.prototype, and the only other `.focus` it reads is the guest's set() field", () => {
        const reads: string[] = [];
        for (let i = 1; i < tokens.length; i++) {
            if (tokens[i]!.kind !== SyntaxKind.Identifier || tokens[i]!.text !== 'focus' || tokens[i - 1]!.kind !== SyntaxKind.DotToken) continue;
            reads.push(`${tokens[i - 2]!.text}.focus`);
        }
        expect(reads.filter(read => read !== 'fields.focus')).toEqual(['prototype.focus']);
        expect(text).toMatch(/\bHTMLElement\.prototype\.focus\b/);
    });

    it('calls it at one site, with preventScroll', () => {
        const declared = /(\w+) = HTMLElement\.prototype\.focus\b/.exec(text);
        expect(declared, "the platform's focus is bound to a name").not.toBeNull();
        const name = declared![1]!;
        const uses = [...text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))];
        expect(uses, `${name}: its declaration and one call`).toHaveLength(2);
        expect(text).toMatch(new RegExp(`call\\(${name}, \\w+, \\[\\{ preventScroll: (true|!0) \\}\\]\\)`));
    });

    // the scan's own control: each of these, put into the text, is found
    it('the scan finds a scroll into view, a second focus call and a focus without preventScroll (positive control)', () => {
        for (const planted of ['target.scrollIntoView({ block: "nearest" });', 'target["scrollIntoView"]();', 'form.reportValidity();']) {
            const found = tokenize(planted).filter(token => SCROLLS_INTO_VIEW.includes(token.kind === SyntaxKind.StringLiteral ? token.text.slice(1, -1) : token.text));
            expect(found.length, planted).toBeGreaterThan(0);
        }
        const name = /(\w+) = HTMLElement\.prototype\.focus\b/.exec(text)![1]!;
        expect([...`${text} call(${name}, other, []);`.matchAll(new RegExp(`\\b${name}\\b`, 'g'))]).toHaveLength(3);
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
