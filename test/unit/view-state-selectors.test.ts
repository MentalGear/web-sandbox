import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_RULES, sanitizeRender, selectorAdmitted, VIEW_OPTIONS, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS, VIEW_STATE_PROPERTIES, VIEW_STYLE_PROPERTIES, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { cssReferences, keepsUrl, withKeptReferences } from '@src/lib/css-references';

/**
 * What the guest's CSS may select (INHERITED_CONTEXT.autofill, BD8:ISO-1): no state the browser keeps of its own on the
 * view's controls (`:autofill` on every field it previews or fills, `:placeholder-shown` off while a suggestion is
 * previewed), since a rule on one is layout the guest reads back, one bit a field of the user's saved data; and no
 * control the browser filled and the model undid keeps that state. The engines' side, with Chromium's own fill, is
 * test/e2e/view-autofill-state.spec.ts.
 */

const admitted = (text: string) => selectorAdmitted(text, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS);

/**
 * The states engines keep of their own on a control, as their parsers name them (Chromium 158, Firefox 159 and WebKit 27.2
 * parse each in an author sheet where it is theirs; the BD8:ISO-1 verification's parse probe), and the pseudo-elements
 * that exist only by such a state: the domain the allowlists must stay out of.
 */
const BROWSER_STATE_CLASSES = ['autofill', '-webkit-autofill', '-internal-autofill-previewed', '-internal-autofill-selected', 'placeholder-shown', '-moz-placeholder-shown', '-moz-autofill', '-moz-autofill-preview', '-webkit-autofill-strong-password', '-webkit-autofill-strong-password-viewable', '-webkit-autofill-and-obscured'];
const BROWSER_STATE_ELEMENTS = ['-webkit-contacts-auto-fill-button', '-webkit-credentials-auto-fill-button', '-webkit-credit-card-auto-fill-button', '-webkit-strong-password-auto-fill-button', '-webkit-caps-lock-indicator', '-internal-input-suggested'];

describe('the allowlists of what a selector of the guest\'s may name (VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS)', () => {
    it('name no state of the browser\'s, and list each name once, in lower case', () => {
        for (const name of BROWSER_STATE_CLASSES) expect(VIEW_SELECTOR_PSEUDO_CLASSES as readonly string[], name).not.toContain(name);
        for (const name of BROWSER_STATE_ELEMENTS) expect(VIEW_SELECTOR_PSEUDO_ELEMENTS as readonly string[], name).not.toContain(name);
        for (const list of [VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS] as readonly (readonly string[])[]) {
            expect(new Set(list).size).toBe(list.length);
            for (const name of list) expect(name).toMatch(/^-?[a-z][a-z-]*$/);
        }
    });

    it('the view and the renderer are given them, and VIEW_STATE_PROPERTIES; set({ css }) can name none of those', () => {
        expect(RENDER_RULES.selectors).toEqual({ classes: VIEW_SELECTOR_PSEUDO_CLASSES, elements: VIEW_SELECTOR_PSEUDO_ELEMENTS });
        expect(VIEW_OPTIONS.render.stateProperties).toBe(VIEW_STATE_PROPERTIES);
        for (const name of VIEW_STATE_PROPERTIES) expect(VIEW_STYLE_PROPERTIES as readonly string[]).not.toContain(name);
    });
});

describe('selectorAdmitted', () => {
    it('refuses every state of the browser\'s, at any depth, however spelt', () => {
        const states = [...BROWSER_STATE_CLASSES.map(name => `#a:${name}`), ...BROWSER_STATE_ELEMENTS.map(name => `#a::${name}`)];
        const deep = [
            'form:has(#org:autofill) .s', '.s:not(:is(:has(:autofill)))', 'li:nth-child(2 of :autofill)', '& :autofill', ':where(#a):-webkit-autofill',
            '#a:\\61 utofill', '#a:\\61utofill', '#a:AUTOFILL', '#a:Placeholder-Shown', '#a:-internal-autofill-previewed', 'input:autofill::placeholder',
            '#a:\\-webkit-autofill', '#a::-webkit-caps-lock-indicator', ':is(a, b:placeholder-shown)',
        ];
        for (const selector of [...states, ...deep]) expect(admitted(selector), selector).toBe(false);
    });

    it('refuses a name it does not list, and admits only listed ones', () => {
        for (const selector of ['a:-moz-focusring', 'a:heading', 'a::-webkit-unknown-part', 'a:x', 'a::x']) expect(admitted(selector), selector).toBe(false);
        for (const selector of ['a', '#a .b > c + d ~ e', '[title=":autofill"]', '[data-x=\'a::-webkit-caps-lock-indicator\']', 'a\\:autofill', '*|a', '']) expect(admitted(selector), selector).toBe(true);
    });

    it('admits any selector built from the listed names', () => {
        const piece = fc.oneof(
            fc.constantFrom(...VIEW_SELECTOR_PSEUDO_CLASSES).map(name => `:${name}`),
            fc.constantFrom(...VIEW_SELECTOR_PSEUDO_ELEMENTS).map(name => `::${name}`),
            fc.constantFrom(' a', '.b', '#c', '[d="e:f"]', ' ', ' > ', ', ', ' *'),
        );
        fc.assert(fc.property(fc.array(piece, { maxLength: 12 }), (pieces) => {
            const text = pieces.join('');
            expect(admitted(text)).toBe(true);
            expect(admitted(`:is(${text}):autofill`)).toBe(false);
        }));
    });
});

describe("every way the guest's CSS reaches the view's document goes through the admission (the view's sheets)", () => {
    const view = inSandboxView.toString();
    const renderer = sanitizeRender.toString();

    it("a constructed sheet gets its rules in one place, which admits them before anything is laid out", () => {
        const sets = [...view.matchAll(/call\(replaceSync!?, /g)].map(match => match.index!);
        const ruled = view.indexOf('const ruledSheet = ');
        const end = view.indexOf('const sheetOf = ', ruled);
        expect(sets.length).toBe(2);
        for (const at of sets) expect(at > ruled && at < end, 'replaceSync outside ruledSheet').toBe(true);
        expect(view.slice(ruled, end)).toContain('admitRules(sheet)');
        expect([...view.matchAll(/ruledSheet\(/g)].length).toBe(2); // a new <style>'s sheet, and a changed one's text
    });

    it('a stylesheet <link> is held before a render inserts it, and its media is given only after its rules are admitted', () => {
        const hold = view.indexOf('holdLinkedSheets(template.content)');
        const insert = view.indexOf('call(E.replaceChildren, target, [template.content])');
        expect(hold).toBeGreaterThan(0);
        expect(hold).toBeLessThan(insert);
        expect(view).toContain('if (sheet && admitRules(sheet)) sheet.media.mediaText = media;');
        // the renderer keeps a <link> only for these relations; only `stylesheet` applies rules
        expect(RENDER_RULES.linkRelations).toEqual(['stylesheet', 'icon']);
    });

    it('a style attribute loses VIEW_STATE_PROPERTIES as it is set, and set({ css }) cannot name one', () => {
        const set = renderer.indexOf('call(setCssText, style, [css]);');
        const stripped = renderer.indexOf('rules.stateProperties', set);
        expect(set).toBeGreaterThan(0);
        expect(stripped).toBeGreaterThan(set);
        expect(stripped - set).toBeLessThan(300);
    });
});

// The view's bootstrap in this document, as test/unit/view-autofill.test.ts runs it, with the sheets it adopts recorded
// (jsdom has no adoptedStyleSheets) and the engines' fill state stood in for: an element of `filled` matches `:autofill`.
describe('the view: the guest\'s sheets keep no rule on a state of the browser\'s, and a fill the model undid leaves none (inSandboxView)', () => {
    const originalWorker = (globalThis as any).Worker;
    const originalAdd = window.addEventListener;
    const originalMatches = Element.prototype.matches;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        window.addEventListener = originalAdd;
        Element.prototype.matches = originalMatches;
        delete (Document.prototype as any).adoptedStyleSheets;
        delete (globalThis as any).__sandboxViewRuns;
        document.body.replaceChildren();
    });

    async function startView(html: string) {
        const adopted: CSSStyleSheet[][] = [];
        Object.defineProperty(Document.prototype, 'adoptedStyleSheets', { configurable: true, get: () => adopted[adopted.length - 1] ?? [], set: (list: CSSStyleSheet[]) => { adopted.push(list); } });
        const filled = new WeakSet<Element>();
        (Element.prototype as any).matches = function (this: Element, selector: string) {
            if (selector === ':autofill' || selector === ':-webkit-autofill') return filled.has(this);
            return originalMatches.call(this, selector);
        };
        const listeners: Record<string, ((event: unknown) => void)[]> = {};
        window.addEventListener = function (this: Window, type: string, listener: any, how?: any) {
            (listeners[type] ??= []).push(listener);
            return originalAdd.call(this, type, listener, how);
        } as typeof window.addEventListener;
        const workers: { transfer: MessagePort[] }[] = [];
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            constructor() { workers.push({ transfer: [] }); }
            postMessage(_message: unknown, transfer: MessagePort[]) { workers[workers.length - 1]!.transfer = transfer; }
        };
        new Function(`(${inSandboxView.toString()})(${inSandboxFiles.toString()}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, undefined, undefined, ${selectorAdmitted.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html, allowAnimations: true }, source: window, ports: [a.port1, b.port1] }));
        const render = workers[0]!.transfer[1]!;
        const received: any[] = [];
        render.onmessage = (event) => received.push(event.data);
        render.postMessage({ type: 'VIEW_STARTED' });
        render.postMessage({ type: 'VIEW_LISTEN', types: ['input', 'change', 'submit'] });
        await new Promise(resolve => setTimeout(resolve, 150));
        const fire = (type: string, target: Element | null, init: Record<string, unknown> = {}) => {
            const event = { isTrusted: true, type, target, timeStamp: 1, preventDefault() {}, ...init };
            for (const listener of listeners[type] ?? []) listener(event);
        };
        const details = () => received.filter(m => m.type === 'VIEW_EVENT').flatMap(m => m.details);
        const rules = () => (adopted[adopted.length - 1] ?? []).flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText.replace(/\s+/g, ' ')));
        return { fire, details, rules, filled, render, $: (id: string) => document.getElementById(id) as HTMLInputElement };
    }
    const until = async (check: () => boolean) => {
        for (let i = 0; i < 300 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
        expect(check()).toBe(true);
    };

    it("a <style>'s rules on a state of the browser's are gone before the sheet is adopted, at any depth; the others stay", async () => {
        const css = '#a:hover { color: red; } #org:autofill { height: 38px; } @media screen { form:has(#org:autofill) .s { width: 1px; } .t:focus { width: 2px; } } '
            + '.n { color: blue; & :placeholder-shown { width: 3px; } } #a:-webkit-autofill { width: 4px; }';
        const { rules } = await startView(`<style>${css}</style><form><input id="org"></form>`);
        await until(() => rules().length > 0);
        const text = rules().join(' ');
        expect(text).toContain('#a:hover');
        expect(text).toContain('.t:focus');
        expect(text).toContain('.n');
        expect(text).not.toMatch(/autofill|placeholder-shown/);
    });

    it("a text() into a <style> is admitted the same way", async () => {
        const { rules, render } = await startView('<style id="s">a { color: red; }</style><p id="p"></p>');
        render.postMessage({ type: 'VIEW_TEXT', into: 's', text: '#x:autofill { height: 9px; } b:checked { color: red; }' });
        await until(() => rules().join(' ').includes('b:checked'));
        expect(rules().join(' ')).not.toContain('autofill');
    });

    it("a field the browser filled and the model undid is replaced by a new element of the view's, holding what the model accepted; the field the user is in stays", async () => {
        const html = '<form id="f"><input id="name" name="name"><input id="org" name="org" value="guest" style="width: 5px"><select id="s" name="s"><option>a</option><option selected>b</option></select><button id="go">go</button></form>';
        const { fire, details, filled, $ } = await startView(html);
        const chosen = $('name'), org = $('org'), select = $('s') as unknown as HTMLSelectElement;
        // the user is in #name and picks a suggestion; the browser fills #org and #s too, and marks all three
        fire('pointerdown', chosen);
        chosen.focus();
        chosen.value = 'Saved Name';
        fire('input', chosen);
        org.value = 'Saved Org';
        fire('input', org);
        select.value = 'a';
        fire('change', select);
        for (const element of [chosen, org, select]) filled.add(element);
        await until(() => $('org') !== org && document.getElementById('s') !== select);
        expect($('name')).toBe(chosen);
        const renewed = $('org');
        expect([renewed.value, renewed.getAttribute('value'), renewed.getAttribute('name'), renewed.style.width]).toEqual(['guest', 'guest', org.getAttribute('name'), '5px']);
        expect((document.getElementById('s') as HTMLSelectElement).value).toBe('b');
        expect(renewed.matches(':autofill')).toBe(false);
        fire('submit', $('f'), { submitter: $('go') });
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().find(d => d.type === 'submit').form.slice(0, 3)).toEqual([['name', 'Saved Name'], ['org', 'guest'], ['s', 'b']]);
        // the model's state moved with it: a value set without the user on the new element is undone as on the old one
        renewed.value = 'later';
        fire('submit', $('f'), { submitter: $('go') });
        await until(() => details().filter(d => d.type === 'submit').length === 2);
        expect(details().filter(d => d.type === 'submit')[1].form[1]).toEqual(['org', 'guest']);
    });

    it('a field the model undid that the browser did not mark stays the element it was', async () => {
        const { fire, $ } = await startView('<form><input id="org" name="org"></form>');
        const org = $('org');
        org.value = 'set by script';
        fire('input', org);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect($('org')).toBe(org);
        expect(org.value).toBe('');
    });
});
