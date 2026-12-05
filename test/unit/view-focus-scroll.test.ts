import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cssReferences, keepsUrl, keptCss, withKeptReferences } from '@src/lib/css-references';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_ATTRIBUTES, RENDER_FORCED_ATTRIBUTES, RENDER_RULES, type RenderContext, sanitizeRender, VIEW_FOCUS_KEYS, VIEW_OPTIONS, VIEW_REVEAL_EVENTS, viewBootstrapSource, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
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

/**
 * The reveal check (INHERITED_CONTEXT.scrollPosition; BD12:EMBEDDER-1, BD12:EMBEDDER-3): a key's, an edit's or a
 * composition's default action reaches the focused element only while it is where the user's own act put focus on it, or
 * where the browser has since reported it wholly visible in the window; otherwise the view cancels the event and
 * withdraws focus. Here its logic, in jsdom, with the boxes and the IntersectionObserver stood in for; the engines' side is
 * test/e2e/view-reveal-check.spec.ts.
 */
describe('the reveal check: its lists', () => {
    it('the view is given VIEW_REVEAL_EVENTS and VIEW_FOCUS_KEYS', () => {
        expect(VIEW_OPTIONS.reveal.events).toBe(VIEW_REVEAL_EVENTS);
        expect(VIEW_OPTIONS.reveal.focusKeys).toBe(VIEW_FOCUS_KEYS);
    });

    it('the guarded events are a key, an edit and a composition; the focus keys are Tab anywhere and the arrow keys on a radio', () => {
        expect([...VIEW_REVEAL_EVENTS]).toEqual(['keydown', 'beforeinput', 'compositionstart']);
        expect(VIEW_FOCUS_KEYS).toEqual({ anywhere: ['Tab'], radio: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] });
    });

    it("the bootstrap reads layout, blurs and observes only through the platform's functions it captured, never as a method of an element or an observer", () => {
        // the check's own part of the bootstrap: from its comment to the view's focus function
        const whole = readFileSync(join(process.cwd(), 'src/lib/in-sandbox-view.ts'), 'utf8');
        const part = whole.slice(whole.indexOf('// The reveal check'), whole.indexOf("// The view's one focus"));
        expect(part.length, 'the part is found').toBeGreaterThan(1000);
        const partTokens = tokenize(part);
        const calls: string[] = [];
        for (let i = 2; i < partTokens.length; i++) {
            if (partTokens[i]!.kind !== SyntaxKind.Identifier || partTokens[i - 1]!.kind !== SyntaxKind.DotToken) continue;
            if (!['getBoundingClientRect', 'blur', 'observe', 'disconnect'].includes(partTokens[i]!.text)) continue;
            calls.push(`${partTokens[i - 2]!.text}.${partTokens[i]!.text}`);
        }
        const captured = ['prototype.getBoundingClientRect', 'prototype.blur', 'prototype.observe', 'prototype.disconnect'];
        expect(calls.filter(call => !captured.includes(call)), 'each is named only where it is captured from a prototype').toEqual([]);
        expect(part).not.toMatch(/new IntersectionObserver\b/);
        expect(part).not.toMatch(/\bgetBoundingClientRect\(/);
    });
});

describe('the reveal check, run as stringified', () => {
    const originalAdd = window.addEventListener;
    const originalWorker = (globalThis as any).Worker;
    const originalRect = Element.prototype.getBoundingClientRect;
    const originalHasFocus = Document.prototype.hasFocus;
    const originalObserver = (globalThis as any).IntersectionObserver;
    afterEach(() => {
        window.addEventListener = originalAdd;
        (globalThis as any).Worker = originalWorker;
        Element.prototype.getBoundingClientRect = originalRect;
        Document.prototype.hasFocus = originalHasFocus;
        (globalThis as any).IntersectionObserver = originalObserver;
        delete (globalThis as any).__sandboxViewRuns;
        (document.activeElement as HTMLElement | null)?.blur();
        document.body.replaceChildren();
    });

    type Box = { left: number; top: number; width: number; height: number };
    const HTML = '<input id="f"><input id="g"><input type="radio" name="r" id="r1"><input type="radio" name="r" id="r2"><div id="d"><span id="s">s</span></div>';
    const AT_START: Box = { left: 0, top: 0, width: 100, height: 20 };

    /** The view's bootstrap in this document, its listeners captured by type; each element's box is `boxes`'s, or AT_START. */
    async function startView() {
        const boxes = new Map<string, Box>();
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const box = boxes.get(this.id) ?? AT_START;
            return { ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON() {} } as DOMRect;
        };
        Document.prototype.hasFocus = () => true;
        const observers: { callback: (entries: unknown[]) => void; observed: Element[] }[] = [];
        (globalThis as any).IntersectionObserver = class {
            private readonly record: { callback: (entries: unknown[]) => void; observed: Element[] };
            constructor(callback: (entries: unknown[]) => void) {
                this.record = { callback, observed: [] };
                observers.push(this.record);
            }
            observe(element: Element) { this.record.observed.push(element); }
            disconnect() { this.record.observed = []; }
        };
        const listeners: Record<string, { listener: (event: unknown) => void; capture: boolean }[]> = {};
        window.addEventListener = function (this: Window, type: string, listener: any, how?: any) {
            (listeners[type] ??= []).push({ listener, capture: how === true || (typeof how === 'object' && how?.capture === true) });
            // focus moves are the model's to dispatch (`focus`, below), in the browser's order; jsdom's own would come first
            if (type === 'focusin' || type === 'focusout') return;
            return originalAdd.call(this, type, listener, how);
        } as typeof window.addEventListener;
        const workers: MessagePort[][] = [];
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            postMessage(_message: unknown, transfer: MessagePort[]) { workers.push(transfer); }
        };
        new Function(`(${inSandboxView.toString()})(${inSandboxFiles.toString()}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html: HTML }, source: window, ports: [a.port1, b.port1] }));
        await new Promise(resolve => setTimeout(resolve, 50));
        // the guest's operations, as the worker posts them; each resolves once the view acknowledged it
        const render = workers[0]![1]!;
        let acks = 0;
        render.onmessage = (event) => { if (event.data.type === 'VIEW_ACK') acks++; };
        render.postMessage({ type: 'VIEW_STARTED' });
        const send = async (frame: object) => {
            const before = acks;
            render.postMessage(frame);
            for (let i = 0; i < 300 && acks === before; i++) await new Promise(resolve => setTimeout(resolve, 10));
            expect(acks, 'acknowledged').toBe(before + 1);
        };
        const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
        // what a browser would dispatch, to each listener of its type, as a capture listener on the window
        const fire = (type: string, target: Element | null, init: Record<string, unknown> = {}) => {
            const event = { isTrusted: true, type, target, timeStamp: 1, button: 0, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
            for (const { listener } of listeners[type] ?? []) listener(event);
            return event;
        };
        // focus as the browser moves it: the trusted focusout of what held it, the element's focus, then its trusted focusin
        const focus = (id: string) => {
            const before = document.activeElement;
            if (before && before !== document.body && before !== $(id)) fire('focusout', before);
            $(id).focus();
            if (before !== $(id)) fire('focusin', $(id));
        };
        const key = (target: Element | null, name: string) => fire('keydown', target, { key: name }).defaultPrevented;
        // the browser's report of the element at its box: wholly visible, or half
        const seen = (id: string, whole = true) => {
            const box = boxes.get(id) ?? AT_START;
            const visible = whole ? box : { ...box, height: box.height / 2 };
            for (const observer of observers) {
                if (observer.observed.includes($(id))) observer.callback([{ target: $(id), isIntersecting: true, boundingClientRect: box, intersectionRect: visible }]);
            }
        };
        return { listeners, boxes, $, fire, focus, key, seen, send };
    }
    const active = () => (document.activeElement as HTMLElement | null)?.id || '';

    it('one listener checks every event of VIEW_REVEAL_EVENTS, in capture, and no other event', async () => {
        const { listeners } = await startView();
        const shared = listeners['keydown']!.filter(({ listener }) => VIEW_REVEAL_EVENTS.every(type => listeners[type]!.some(other => other.listener === listener)));
        expect(shared, 'the check').toHaveLength(1);
        const check = shared[0]!.listener;
        const types = Object.keys(listeners).filter(type => listeners[type]!.some(({ listener }) => listener === check));
        expect(types.sort()).toEqual([...VIEW_REVEAL_EVENTS].sort());
        for (const type of VIEW_REVEAL_EVENTS) expect(listeners[type]!.find(({ listener }) => listener === check)!.capture, type).toBe(true);
    });

    it('a key in the field the user pressed passes while the field is where it was pressed; once it moved, the key is cancelled and focus withdrawn', async () => {
        const { boxes, $, fire, focus, key } = await startView();
        boxes.set('f', { left: 50, top: 60, width: 300, height: 24 });
        fire('pointerdown', $('f'));
        focus('f');
        expect(key($('f'), 'a')).toBe(false);
        expect(fire('beforeinput', $('f'), { inputType: 'insertText' }).defaultPrevented).toBe(false);
        boxes.set('f', { left: 50, top: 1370, width: 300, height: 24 });
        expect(key($('f'), 'b'), 'cancelled').toBe(true);
        expect(active(), 'focus withdrawn').toBe('');
    });

    it('a press on what the focused element holds anchors it; a press elsewhere anchors nothing of it', async () => {
        const { boxes, $, fire, focus, key } = await startView();
        $('d').tabIndex = 0;
        boxes.set('d', { left: 0, top: 0, width: 300, height: 40 });
        fire('pointerdown', $('s'));
        focus('d');
        expect(key($('d'), ' ')).toBe(false);
        fire('pointerdown', $('g'));
        focus('f');
        expect(key($('f'), 'a'), 'f: focused by script after a press on g').toBe(true);
    });

    it('each edit, composition and key is checked; an untrusted one, or one whose target is not the focused element, is left alone', async () => {
        const { $, fire, focus } = await startView();
        focus('f'); // by script: no press anchors it, and nothing has seen it
        expect(fire('keydown', $('f'), { key: 'a', isTrusted: false }).defaultPrevented).toBe(false);
        fire('beforeinput', $('g'), { inputType: 'insertReplacementText' });
        expect(active(), "the browser's fill of another field leaves the focus").toBe('f');
        expect(fire('compositionstart', $('f')).defaultPrevented).toBe(true);
        expect(active()).toBe('');
        focus('f');
        expect(fire('beforeinput', $('f'), { inputType: 'insertFromPaste' }).defaultPrevented).toBe(true);
        expect(active()).toBe('');
    });

    it('a field focused by script takes keys once the browser reported it wholly visible there, and not after it moved or when it was seen in part', async () => {
        const { boxes, $, focus, key, seen } = await startView();
        boxes.set('g', { left: 50, top: 300, width: 300, height: 24 });
        focus('g');
        seen('g', false);
        expect(key($('g'), 'a'), 'seen in part').toBe(true);
        focus('g');
        seen('g');
        expect(key($('g'), 'a'), 'seen whole').toBe(false);
        boxes.set('g', { left: 50, top: 1300, width: 300, height: 24 });
        expect(key($('g'), 'b'), 'moved since').toBe(true);
        expect(active()).toBe('');
    });

    it('Tab passes, and the control it lands on is anchored where focus landed; an arrow key passes on a radio only', async () => {
        const { boxes, $, focus, key, fire } = await startView();
        boxes.set('g', { left: 50, top: 1370, width: 300, height: 24 });
        focus('f');
        expect(key($('f'), 'Tab'), 'Tab, from a field no act anchored').toBe(false);
        focus('g'); // the landing of the Tab
        expect(key($('g'), 'z'), 'a key right after the Tab').toBe(false);
        boxes.set('g', { left: 50, top: 2000, width: 300, height: 24 });
        expect(key($('g'), 'z'), 'after the guest moved it').toBe(true);
        // a landing is the key's own: its release, a press, another key or the view's own focus ends it
        expect(key(document.body, 'Tab')).toBe(false);
        fire('keyup', document.body, { key: 'Tab' });
        focus('g');
        expect(key($('g'), 'z'), 'a focus after the Tab was released').toBe(true);
        focus('r1');
        expect(key($('r1'), 'ArrowDown'), 'an arrow key on a radio').toBe(false);
        focus('r2'); // its landing
        fire('keyup', $('r2'), { key: 'ArrowDown' });
        focus('f');
        expect(key($('f'), 'ArrowDown'), 'an arrow key in a text field').toBe(true);
    });

    it("a press anchors the focus it gave, not the element: once focus left the field, a later focus that is not the user's act is not anchored", async () => {
        const { $, fire, focus, key } = await startView();
        fire('pointerdown', $('f'));
        focus('f');
        expect(key($('f'), 'a'), 'the pressed field').toBe(false);
        focus('g'); // the guest's focus elsewhere (focusout of f, then focusin of g)
        focus('f'); // and back on f, by the guest: its box is where the press found it
        expect(key($('f'), 'b'), "focus by the guest's act").toBe(true);
        expect(active()).toBe('');
    });

    it("a press on the field already focused anchors it; the window's focus returning to the field restores its anchor, a focus back from the body does not", async () => {
        const { $, fire, focus, key } = await startView();
        focus('f'); // by script: not anchored
        fire('pointerdown', $('f'));
        expect(key($('f'), 'a'), 'pressed while focused').toBe(false);
        // the user goes to another window: f's focusout, then the window's blur; back: f's focusin
        fire('focusout', $('f'));
        fire('blur', window as unknown as Element);
        fire('focusin', $('f'));
        expect(key($('f'), 'b'), 'the window came back to it').toBe(false);
        // focus leaves f for the body inside the window, then comes back to it: no act of the user's
        fire('focusout', $('f'));
        fire('focusin', $('f'));
        expect(key($('f'), 'c'), 'back from the body').toBe(true);
    });

    it('what the browser saw whole is dropped at its first report that the field is not', async () => {
        const { boxes, $, focus, key, seen } = await startView();
        boxes.set('g', { left: 50, top: 300, width: 300, height: 24 });
        focus('g');
        seen('g');
        expect(key($('g'), 'a'), 'seen whole').toBe(false);
        seen('g', false); // the user scrolled the host page: the field is cut by the window's edge, its box unchanged
        expect(key($('g'), 'b'), 'reported in part since').toBe(true);
        expect(active()).toBe('');
    });

    it("an operation of the guest's that writes into the pressed field, or into what holds it, ends its anchor; a field seen whole keeps taking keys", async () => {
        const { $, fire, focus, key, seen, send } = await startView();
        for (const frame of [{ type: 'VIEW_SET', id: 'f', value: 'formatted' }, { type: 'VIEW_SET', id: 'f', css: { '--pad': '1200px' } }, { type: 'VIEW_SET', id: 'f', scroll: { top: 0 } }]) {
            fire('pointerdown', $('f'));
            focus('f');
            expect(key($('f'), 'a'), `pressed, before ${JSON.stringify(frame)}`).toBe(false);
            await send(frame);
            expect(key($('f'), 'b'), `after ${JSON.stringify(frame)}`).toBe(true);
            expect(active()).toBe('');
        }
        fire('pointerdown', $('f'));
        focus('f');
        seen('f');
        await send({ type: 'VIEW_SET', id: 'f', value: 'formatted' });
        expect(key($('f'), 'c'), 'seen whole, then its value set').toBe(false);
        $('d').tabIndex = 0;
        fire('pointerdown', $('d'));
        focus('d');
        expect(key($('d'), ' '), 'the pressed element').toBe(false);
        await send({ type: 'VIEW_TEXT', into: 'd', text: 'new' });
        expect(key($('d'), ' '), 'after a text into it').toBe(true);
    });

    it('with nothing focused, a key is left alone', async () => {
        const { key } = await startView();
        expect(key(document.body, 'PageDown')).toBe(false);
    });
});
