import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_RULES, type RenderSwitches, sanitizeRender, selectorAdmitted, VIEW_FIELD_CONTENT_STYLES, VIEW_OPTIONS, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS, VIEW_STYLE_ADMISSIONS, VIEW_STYLE_PROPERTIES, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { CONFIG_SCHEMA, defaultConfig } from '@src/lib/config-schema';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { cssReferences, keepsUrl, withKeptReferences, type CssOutline } from '@src/lib/css-references';
import { FileStore, type FileSnapshotEntry } from '@src/lib/files';
import { viewFilesPlan } from '@src/lib/view-passes';
import { scalingRatio, SCALING_CACHE_BYTES, SCALING_TIMEOUT_MS, type ScalingSize } from './scaling';
import { startWith } from './start-app';

/**
 * What the guest's CSS may select (INHERITED_CONTEXT.autofill, BD8:ISO-1): no state the browser keeps of its own on the
 * view's controls (`:autofill` on every field it previews or fills), since a rule on one is layout the guest reads back,
 * one bit a field of the user's saved data, but `:placeholder-shown` (off while a suggestion is previewed) and
 * `field-sizing` while `allowFieldContentStyles` is true, the default (the owner's decision; the row's residual
 * `fieldContent`), and neither with `false`; and no control the browser filled and the model undid keeps that state. The
 * engines' side, with Chromium's own fill, is test/e2e/view-autofill-state.spec.ts.
 */

// the base: what a selector may name whatever the grant (the admission without it)
const admitted = (text: string) => selectorAdmitted(text, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS);
// what a selector may name with `allowFieldContentStyles`
const admittedGranted = (text: string) => selectorAdmitted(text, VIEW_STYLE_ADMISSIONS.granted.classes, VIEW_STYLE_ADMISSIONS.granted.elements);

/**
 * The states engines keep of their own on a control, as their parsers name them (Chromium 158, Firefox 159 and WebKit 27.2
 * parse each in an author sheet where it is theirs; the BD8:ISO-1 verification's parse probe), and the pseudo-elements
 * that exist only by such a state: the domain the allowlists must stay out of.
 */
const BROWSER_STATE_CLASSES = ['autofill', '-webkit-autofill', '-internal-autofill-previewed', '-internal-autofill-selected', 'placeholder-shown', '-moz-placeholder-shown', '-moz-autofill', '-moz-autofill-preview', '-webkit-autofill-strong-password', '-webkit-autofill-strong-password-viewable', '-webkit-autofill-and-obscured'];
const BROWSER_STATE_ELEMENTS = ['-webkit-contacts-auto-fill-button', '-webkit-credentials-auto-fill-button', '-webkit-credit-card-auto-fill-button', '-webkit-strong-password-auto-fill-button', '-webkit-caps-lock-indicator', '-internal-input-suggested'];
// What names a state of the browser's, or a box that exists only by one, however an engine spells the name it adds next:
// its internal prefix, autofill and its AutoFill buttons, the preview's pseudo-class, the caps-lock and password parts.
const BROWSER_STATE_NAME = /^-internal-|auto-?fill|placeholder-shown|caps-lock|strong-password/;

describe('the allowlists of what a selector of the guest\'s may name (VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS)', () => {
    it('name no state of the browser\'s, and list each name once, in lower case', () => {
        const lists = { classes: VIEW_SELECTOR_PSEUDO_CLASSES, elements: VIEW_SELECTOR_PSEUDO_ELEMENTS } as Record<string, readonly string[]>;
        for (const [listed, list] of Object.entries(lists)) {
            // a state is out of both lists, as either kind: an engine's parser may read a name of one as the other (`:before`)
            for (const name of [...BROWSER_STATE_CLASSES, ...BROWSER_STATE_ELEMENTS]) expect(list, `${listed}: ${name}`).not.toContain(name);
            for (const name of list) expect(name, `${listed}: ${name}`).not.toMatch(BROWSER_STATE_NAME);
            expect(new Set(list).size).toBe(list.length);
            for (const name of list) expect(name).toMatch(/^-?[a-z][a-z-]*$/);
        }
        // the domain is the pattern's: every state named above matches it
        for (const name of [...BROWSER_STATE_CLASSES, ...BROWSER_STATE_ELEMENTS]) expect(name).toMatch(BROWSER_STATE_NAME);
    });

    it('the two admissions are of one base: the grant adds the field-content pseudo-class and stops taking its property out, and nothing else', () => {
        const { granted, withheld } = VIEW_STYLE_ADMISSIONS;
        expect(withheld.classes).toBe(VIEW_SELECTOR_PSEUDO_CLASSES);
        expect(granted.classes).toEqual([...VIEW_SELECTOR_PSEUDO_CLASSES, ...VIEW_FIELD_CONTENT_STYLES.pseudoClasses]);
        expect(granted.elements).toBe(VIEW_SELECTOR_PSEUDO_ELEMENTS);
        expect(withheld.elements).toBe(VIEW_SELECTOR_PSEUDO_ELEMENTS);
        expect(withheld.stripped).toBe(VIEW_FIELD_CONTENT_STYLES.properties);
        expect(granted.stripped).toEqual([]);
        expect(VIEW_FIELD_CONTENT_STYLES).toEqual({ pseudoClasses: ['placeholder-shown'], properties: ['field-sizing'] });
        // of the browser's states, the grant admits only its own pseudo-class
        for (const name of BROWSER_STATE_CLASSES) {
            const admittedWith = (granted.classes as readonly string[]).includes(name);
            expect(admittedWith, name).toBe((VIEW_FIELD_CONTENT_STYLES.pseudoClasses as readonly string[]).includes(name));
        }
    });

    it('the view and the renderer are given both admissions; set({ css }) can name none of the property, whatever the grant', () => {
        expect(RENDER_RULES.admissions).toBe(VIEW_STYLE_ADMISSIONS);
        expect(VIEW_OPTIONS.render.admissions).toBe(VIEW_STYLE_ADMISSIONS);
        for (const name of VIEW_FIELD_CONTENT_STYLES.properties) expect(VIEW_STYLE_PROPERTIES as readonly string[]).not.toContain(name);
    });

    it('the grant is a row of CONFIG_SCHEMA, true by default, in strict and sealed mode, and the view is told the stored value', () => {
        const rule = CONFIG_SCHEMA.allowFieldContentStyles;
        expect({ owner: rule.owner, default: rule.default, documented: rule.documented, modes: rule.modes }).toEqual({ owner: 'embedder', default: true, documented: '`true`', modes: ['strict', 'sealed'] });
        expect(defaultConfig().allowFieldContentStyles).toBe(true);
    });

    it("the view picks one admission once, by the switch, and the renderer by the same switch; neither names a list of its own", () => {
        const view = inSandboxView.toString();
        const renderer = sanitizeRender.toString();
        const pick = /admissions\[switches\.fieldContent \? ["']granted["'] : ["']withheld["']\]/g;
        expect([...view.matchAll(pick)].length).toBe(1);
        expect([...renderer.matchAll(pick)].length).toBe(1);
        // the view's switch is a literal true of INIT_VIEW, the safe side of anything else; until then the side without it
        expect(view).toContain('fieldContent: data.allowFieldContentStyles === true');
        expect(view).toContain('let styleAdmission = options.render.admissions.withheld;');
        for (const source of [view, renderer]) {
            expect(source).not.toMatch(/\.granted\b/);
            expect(source).not.toMatch(/render\.selectors|stateProperties/);
        }
    });
});

describe('the element tells the view the grant (INIT_VIEW)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('left out or true, it is true; false is false; any other value is refused by start()', async () => {
        const { defineWebSandbox } = await import('@src/host');
        defineWebSandbox({ documentUrl: '/sealed-document.html' });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const created = () => document.body.appendChild(document.createElement('web-sandbox')) as any;
        const init = (config: Record<string, unknown>) => startWith(created(), config)._strictInit.allowFieldContentStyles;
        expect(init({})).toBe(true);
        expect(init({ allowFieldContentStyles: undefined })).toBe(true);
        expect(init({ allowFieldContentStyles: true })).toBe(true);
        expect(init({ allowFieldContentStyles: false })).toBe(false);
        for (const value of ['false', 0, 1, null]) expect(() => startWith(created(), { allowFieldContentStyles: value }), String(value)).toThrow(TypeError);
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
        // with the grant: every one of them still, but those that name only the field-content pseudo-class
        const fieldContentOnly = ['#a:placeholder-shown', '#a:Placeholder-Shown', ':is(a, b:placeholder-shown)'];
        for (const selector of [...states, ...deep]) expect(admittedGranted(selector), selector).toBe(fieldContentOnly.includes(selector));
        for (const selector of ['form:has(#org:autofill) #p:placeholder-shown', '#a:placeholder-shown:-webkit-autofill', ':has(:autofill)', '#a:-internal-autofill-previewed']) expect(admittedGranted(selector), selector).toBe(false);
        for (const selector of ['.x:nth-child(1 of :placeholder-shown)', 'label:has(+ input:placeholder-shown)', '#a:\\70 laceholder-shown']) expect([admitted(selector), admittedGranted(selector)], selector).toEqual([false, true]);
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

    // the text of the view's function named `name`, up to the next one of `names` after it
    const section = (name: string, next: string) => {
        const start = view.indexOf(`const ${name} = `);
        const end = view.indexOf(`const ${next} = `, start);
        expect(start, name).toBeGreaterThan(0);
        expect(end, next).toBeGreaterThan(start);
        return { start, end, text: view.slice(start, end) };
    };

    it('there is one admission: every sheet the view parses of the guest\'s goes through admittedText, and nothing is deleted from a CSSOM', () => {
        const ruled = section('ruledSheet', 'HEAD_END');
        const head = section('headHolds', 'admittedStylesheet');
        const made = section('admittedStylesheet', 'sheetOf');
        const admitted = section('admittedText', 'sheets');
        const sets = [...view.matchAll(/call\(replaceSync!?, /g)].map(match => match.index!);
        // a <style>'s text, and no rule where its admission fails; a registered stylesheet's rules; the check of its head,
        // whose rules it reads for nothing but that check; and the admission's parse of the text it cut (BD9:LIM-1)
        expect(sets.length).toBe(5);
        for (const at of sets) expect([ruled, head, made, admitted].some(part => at > part.start && at < part.end), 'replaceSync outside the admission').toBe(true);
        expect(ruled.text).toMatch(/if \(admittedText\(sheet, text, sheet\) === ["']{2}\) call\(replaceSync, sheet, \[["']{2}\]\);/);
        expect(made.text).toContain('const ruled = admittedText(sheet, rest, new SheetConstructor(), imports);');
        // the walk is admittedText's alone (and its own, at every depth), and it takes a rule out of the text, never the CSSOM
        expect([...view.matchAll(/offList\(/g)].length).toBe(3); // its recursion, and admittedText's two: the sheet, and the text it cut
        expect([...view.matchAll(/admittedText\(/g)].length).toBe(2); // ruledSheet's, and admittedStylesheet's
        expect(view).not.toMatch(/deleteRule\(|\.deleteRule\b/);
        expect([...view.matchAll(/ruledSheet\(/g)].length).toBe(2); // a new <style>'s sheet, and a changed one's text
    });

    // BD9:LIM-5: a search of the order for each sheet cost the square of the <style>s (0.43 to 0.47 s at 44 000)
    it("the sheets read again from the body are kept in one walk of each list: no list is searched for each sheet", () => {
        const read = section('readSheets', 'syncSheets').text;
        expect(read).not.toMatch(/indexOf\(|\.includes\(/);
        expect(read).toContain('if (!inBody.has(element)) sheets.delete(element);');
    });

    // BD9:LIM-1: an engine writes a rule back as every longhand of `all` (7 500 to 13 400 characters from 25), so the
    // admitted text is the guest's own with items cut, never a serialization
    it("the admission writes no rule's serialization: what it admits is cut from the guest's text, which it parses again", () => {
        const admission = section('StyleRuleFound', 'sheets').text;
        expect(admission).not.toMatch(/cssText|selectorText \+|mediaText|conditionText/);
        const cut = section('cutSource', 'admittedText').text;
        expect(cut).toContain('text += source.slice(at, item.start);');
        expect(cut).toContain('return text + source.slice(at);');
        expect(section('admittedText', 'sheets').text).toMatch(/return offList\(check\.cssRules\) \? ["']{2} : text;/);
    });

    it('no stylesheet <link> is held: the view makes every registered stylesheet admitted, and that is the text its URL names', () => {
        // nothing of a hold is left: no media the view sets, no load listener, no walk into an imported sheet
        for (const gone of ['holdLinkedSheets', 'heldLinks', "'not all'", 'linkSheetOf', '.styleSheet', 'CSSImportRule']) expect(view, gone).not.toContain(gone);
        expect(view).not.toMatch(/addEventListener, document, \['load'/);
        // the one install of the view's files is given the admission
        expect([...view.matchAll(/installFiles\(/g)].length).toBe(1);
        expect(view).toContain('installFiles(entries, null, null, admittedStylesheet)');
        // and the install names a stylesheet's admitted text by its URL: the Blob the URL is minted for holds loadedBytes,
        // which, for a stylesheet, is what admitStylesheet answers
        const install = inSandboxFiles.toString();
        expect(install).toMatch(/const admits = \(type\) => !!admitStylesheet && type === ["']text\/css["']/);
        expect(install).toMatch(/const loaded = edits \|\| admits\(type\) \? construct\(BlobConstructor, \[\[loadedBytes\(bytes, edits, type\)\], \{ type \}\]\) : blob/);
        expect(install).toMatch(/const url = mints\(type\) \? apply\(createURL, URLConstructor, \[loaded\]\) : null;\s+set\(files, entry\[0\], \{ blob, url \}\);/);
        expect(install).toMatch(/if \(!admits\(type\)\) return made;\s+const text = [^;]+;\s+return apply\(encode, encoder, \[UTF8_BOM \+ admitStylesheet\(text, madeStylesheet\)\]\);/);
        // and tells it the stylesheets made before, the only URLs an @import of its text keeps (BD9:LIM-3)
        expect(install).toMatch(/if \(url !== null && type === ["']text\/css["']\) set\(stylesheetUrls, url, true\);/);
        // the renderer keeps a <link> only for these relations; only `stylesheet` applies rules
        expect(RENDER_RULES.linkRelations).toEqual(['stylesheet', 'icon']);
    });

    it("a style attribute loses its admission's stripped properties as it is set, and set({ css }) cannot name one", () => {
        const set = renderer.indexOf('call(setCssText, style, [css]);');
        const stripped = renderer.indexOf('styleAdmission.stripped', set);
        expect(set).toBeGreaterThan(0);
        expect(stripped).toBeGreaterThan(set);
        expect(stripped - set).toBeLessThan(300);
    });

    // jsdom's declarations drop `field-sizing` as they parse it, so what the renderer takes out is read from its calls
    it('the renderer takes field-sizing out of a style attribute without the grant, and leaves it with it', () => {
        const removed = (fieldContent: boolean) => {
            const names: string[] = [];
            const remove = CSSStyleDeclaration.prototype.removeProperty;
            const spy = vi.spyOn(CSSStyleDeclaration.prototype, 'removeProperty').mockImplementation(function (this: CSSStyleDeclaration, name: string) {
                names.push(name);
                return remove.call(this, name);
            });
            try {
                const template = document.createElement('template');
                template.innerHTML = '<input id="a" style="field-sizing: content; width: 4px">';
                const switches: RenderSwitches = { animations: true, autoplay: true, stylesheets: true, fieldContent };
                sanitizeRender(template.content, () => null, () => false, (css) => css, RENDER_RULES, switches);
                expect((template.content.firstElementChild as HTMLElement).style.width).toBe('4px');
            } finally {
                spy.mockRestore();
            }
            return names;
        };
        expect(removed(false)).toContain('field-sizing');
        expect(removed(true)).not.toContain('field-sizing');
    });
});

// The view's bootstrap in this document, as test/unit/view-autofill.test.ts runs it, with the sheets it adopts recorded
// (jsdom has no adoptedStyleSheets) and the engines' fill state stood in for: an element of `filled` matches `:autofill`.
describe('the view: the guest\'s sheets keep no rule on a state of the browser\'s, and a fill the model undid leaves none (inSandboxView)', () => {
    const originalWorker = (globalThis as any).Worker;
    const originalAdd = window.addEventListener;
    const originalMatches = Element.prototype.matches;
    // the two names of the engines' fill state, the standard one and its alias; an engine may parse one and not the other
    const FILL_STATES = [':autofill', ':-webkit-autofill'];
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        window.addEventListener = originalAdd;
        Element.prototype.matches = originalMatches;
        delete (Document.prototype as any).adoptedStyleSheets;
        delete (globalThis as any).__sandboxViewRuns;
        document.body.replaceChildren();
        vi.restoreAllMocks();
    });

    // `fillStates`: the names of the fill state the engine parses, each true of the elements of `filled`; it throws on the
    // other one, as an engine throws on a selector it does not parse
    async function startView(html: string, grants: { allowFieldContentStyles?: boolean } = {}, fillStates: readonly string[] = FILL_STATES) {
        const adopted: CSSStyleSheet[][] = [];
        Object.defineProperty(Document.prototype, 'adoptedStyleSheets', { configurable: true, get: () => adopted[adopted.length - 1] ?? [], set: (list: CSSStyleSheet[]) => { adopted.push(list); } });
        const filled = new WeakSet<Element>();
        (Element.prototype as any).matches = function (this: Element, selector: string) {
            if (fillStates.includes(selector)) return filled.has(this);
            if (FILL_STATES.includes(selector)) throw new DOMException(`'${selector}' is not a valid selector`, 'SyntaxError');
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
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html, allowAnimations: true, ...grants }, source: window, ports: [a.port1, b.port1] }));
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

    const STATE_CSS = '#a:hover { color: red; } #org:autofill { height: 38px; } @media screen { form:has(#org:autofill) .s { width: 1px; } .t:focus { width: 2px; } } '
        + '.n { color: blue; & :placeholder-shown { width: 3px; } } #a:-webkit-autofill { width: 4px; } #p:placeholder-shown + label { width: 5px; } '
        + ':has(:autofill) { width: 6px; } #o:-internal-autofill-previewed { width: 7px; }';

    it("allowFieldContentStyles false: a <style>'s rules on a state of the browser's are gone before the sheet is adopted, at any depth; the others stay", async () => {
        const { rules } = await startView(`<style>${STATE_CSS}</style><form><input id="org"></form>`, { allowFieldContentStyles: false });
        await until(() => rules().length > 0);
        const text = rules().join(' ');
        expect(text).toContain('#a:hover');
        expect(text).toContain('.t:focus');
        expect(text).toContain('.n');
        expect(text).not.toMatch(/autofill|placeholder-shown/);
    });

    it("allowFieldContentStyles true, the default: the rules on :placeholder-shown stay, and every other state of the browser's goes as without it", async () => {
        const { rules } = await startView(`<style>${STATE_CSS}</style><form><input id="org"></form>`, { allowFieldContentStyles: true });
        await until(() => rules().length > 0);
        const text = rules().join(' ');
        for (const kept of ['#a:hover', '.t:focus', '.n', ':placeholder-shown { width: 3px; }', '#p:placeholder-shown + label']) expect(text, kept).toContain(kept);
        expect(text).not.toMatch(/autofill/);
    });

    // jsdom's sheets drop `field-sizing` as they parse it, so what the view takes out is read from its calls
    for (const allowFieldContentStyles of [false, true]) {
        it(`allowFieldContentStyles ${allowFieldContentStyles}: a sheet's field-sizing is ${allowFieldContentStyles ? 'left' : 'taken out'}`, async () => {
            const remove = CSSStyleDeclaration.prototype.removeProperty;
            const names: string[] = [];
            vi.spyOn(CSSStyleDeclaration.prototype, 'removeProperty').mockImplementation(function (this: CSSStyleDeclaration, name: string) {
                names.push(name);
                return remove.call(this, name);
            });
            const { rules } = await startView('<style>input { field-sizing: content; color: red; }</style><form><input id="org"></form>', { allowFieldContentStyles });
            await until(() => rules().length > 0);
            expect(names.includes('field-sizing')).toBe(!allowFieldContentStyles);
        });

        it(`allowFieldContentStyles ${allowFieldContentStyles}: a text() into a <style> is admitted the same way`, async () => {
            const { rules, render } = await startView('<style id="s">a { color: red; }</style><p id="p"></p>', { allowFieldContentStyles });
            render.postMessage({ type: 'VIEW_TEXT', into: 's', text: '#x:autofill { height: 9px; } b:checked { color: red; } #y:placeholder-shown { color: blue; }' });
            await until(() => rules().join(' ').includes('b:checked'));
            expect(rules().join(' ')).not.toContain('autofill');
            expect(rules().join(' ').includes('#y:placeholder-shown')).toBe(allowFieldContentStyles);
        });
    }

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

    // BD9:ISO-2: which controls are new elements is the same whatever the fill reached, so no state a new element lacks (a
    // last remembered size, the flag of `:user-invalid`, a scroll offset) says which fields the user's saved data holds.
    const RENEWAL_FORM = '<form id="f"><input id="name" name="name"><input id="org" name="org" value="guest" style="width: 5px">'
        + '<input id="line2" name="line2" placeholder="P" style="width: 6px"><textarea id="t" name="t">text</textarea>'
        + '<input type="checkbox" id="ck" name="ck" checked><input type="radio" id="r1" name="r" value="1" checked><input type="radio" id="r2" name="r" value="2">'
        + '<select id="s" name="s"><option>a</option><option selected>b</option><option>c</option></select><input type="file" id="file" name="file"><input type="hidden" id="h" name="h" value="H0"><button id="go">go</button></form>';
    const IDS = ['name', 'org', 'line2', 't', 'ck', 'r1', 'r2', 's', 'file', 'h', 'go'] as const;
    type Controls = Record<(typeof IDS)[number], Element>;
    const elementsOf = ($: (id: string) => Element) => {
        const out = {} as Controls;
        for (const id of IDS) out[id] = $(id);
        return out;
    };
    // the ids whose element is not the one in `before`
    const renewedOf = (before: Controls, $: (id: string) => Element) => {
        const out: string[] = [];
        for (const id of IDS) if ($(id) !== before[id]) out.push(id);
        return out;
    };
    const FILLABLE_BUT_NAME = ['org', 'line2', 't', 'ck', 'r1', 'r2', 's'];

    it('after a fill the model undid, every control the browser can fill but the one the user is in is a new element, whether the fill reached it or not, and holds what it held', async () => {
        const { fire, filled, $ } = await startView(RENEWAL_FORM);
        const before = elementsOf($);
        // the user is in #name and picks a suggestion; the browser fills #org alone besides it, and marks both
        fire('pointerdown', before.name);
        (before.name as HTMLInputElement).focus();
        (before.name as HTMLInputElement).value = 'Saved Name';
        fire('input', before.name);
        (before.org as HTMLInputElement).value = 'Saved Org';
        fire('input', before.org);
        filled.add(before.name);
        filled.add(before.org);
        await until(() => $('line2') !== before.line2);
        expect(renewedOf(before, $)).toEqual(FILLABLE_BUT_NAME);
        expect(document.activeElement).toBe(before.name);
        const values = [$('name').value, $('org').value, $('org').style.width, $('line2').value, $('line2').getAttribute('placeholder'), $('line2').style.width, ($('t') as unknown as HTMLTextAreaElement).value];
        expect(values).toEqual(['Saved Name', 'guest', '5px', '', 'P', '6px', 'text']);
        expect([$('ck').checked, $('r1').checked, $('r2').checked, ($('s') as unknown as HTMLSelectElement).value]).toEqual([true, true, false, 'b']);
        expect($('org').matches(':autofill')).toBe(false);
    });

    it('a fill that reached only the field the user is in renews every other control the browser can fill the same way', async () => {
        const { fire, filled, $ } = await startView(RENEWAL_FORM);
        const before = elementsOf($);
        fire('pointerdown', before.name);
        (before.name as HTMLInputElement).focus();
        (before.name as HTMLInputElement).value = 'Saved Name';
        filled.add(before.name); // the engine marks the field it filled, after the fill's events
        fire('input', before.name);
        fire('change', before.name);
        await until(() => $('line2') !== before.line2);
        expect(renewedOf(before, $)).toEqual(FILLABLE_BUT_NAME);
        expect($('name').value).toBe('Saved Name');
    });

    // inBrowserFill asks for either name: an engine that parses only one of them (and throws on the other) marks its fill
    // by that one, and a fill that reached only the user's field, which no undo shows, renews the others all the same
    for (const fillState of FILL_STATES) {
        it(`on an engine whose fill state is ${fillState} alone, a fill that reached only the user's field renews every other control the browser can fill`, async () => {
            const { fire, filled, $ } = await startView(RENEWAL_FORM, {}, [fillState]);
            const before = elementsOf($);
            fire('pointerdown', before.name);
            (before.name as HTMLInputElement).focus();
            (before.name as HTMLInputElement).value = 'Saved Name';
            filled.add(before.name);
            fire('input', before.name);
            fire('change', before.name);
            await until(() => $('line2') !== before.line2);
            expect(renewedOf(before, $)).toEqual(FILLABLE_BUT_NAME);
        });
    }

    it("what the user enters that the engine marks as no fill renews nothing; a control the user checked keeps its group's state when the others are renewed", async () => {
        const { fire, filled, details, $ } = await startView(RENEWAL_FORM);
        const before = elementsOf($);
        fire('pointerdown', before.name);
        (before.name as HTMLInputElement).focus();
        (before.name as HTMLInputElement).value = 'typed';
        fire('input', before.name);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(renewedOf(before, $)).toEqual([]);
        // the user checks #r2, which stays focused; then a value is set without the user and undone
        fire('pointerdown', before.r2);
        (before.r2 as HTMLInputElement).focus();
        (before.r2 as HTMLInputElement).checked = true;
        fire('click', before.r2);
        fire('input', before.r2);
        fire('change', before.r2);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(renewedOf(before, $)).toEqual([]);
        (before.org as HTMLInputElement).value = 'set by script';
        fire('input', before.org);
        expect(filled.has(before.org)).toBe(false);
        await until(() => $('org') !== before.org);
        expect(renewedOf(before, $)).toEqual(['name', 'org', 'line2', 't', 'ck', 'r1', 's']);
        expect([$('name').value, $('org').value, $('r1').checked, $('r2').checked]).toEqual(['typed', 'guest', false, true]);
        fire('submit', $('f'), { submitter: $('go') });
        await until(() => details().some(d => d.type === 'submit'));
        const form = details().find(d => d.type === 'submit').form;
        expect(form.filter(([name]: [string]) => name === 'r' || name === 'org' || name === 'name')).toEqual([['name', 'typed'], ['org', 'guest'], ['r', '2']]);
    });

    it("a control the user typed into and left before its change is renewed with the model's state: its value is what they typed, a value set without them is undone to it, and its change is still theirs", async () => {
        const { fire, details, $ } = await startView(RENEWAL_FORM);
        const before = elementsOf($);
        // the user types into #org, whose `value` attribute is another, and presses into #line2; #org's change is to come
        fire('pointerdown', before.org);
        (before.org as HTMLInputElement).focus();
        (before.org as HTMLInputElement).value = 'typed';
        fire('input', before.org, { inputType: 'insertText' });
        fire('pointerdown', before.line2);
        (before.line2 as HTMLInputElement).focus();
        // a value set without the user, with a trusted event, is undone, and the controls are renewed
        (before.t as unknown as HTMLTextAreaElement).value = 'set by script';
        fire('input', before.t);
        await until(() => $('org') !== before.org);
        const renewed = $('org');
        expect([renewed.value, renewed.getAttribute('value')]).toEqual(['typed', 'guest']);
        // the change of what the user typed comes now, on the new element: it commits their value, and is forwarded
        fire('change', renewed);
        renewed.value = 'later';
        fire('submit', $('f'), { submitter: $('go') });
        await until(() => details().some(d => d.type === 'submit'));
        const seen = details().filter(d => d.type !== 'input').map(d => [d.type, d.target.id, d.target.value]);
        expect(seen).toEqual([['change', 'org', 'typed'], ['submit', 'f', '']]);
        expect(details().find(d => d.type === 'submit').form[1]).toEqual(['org', 'typed']);
    });
});

// The registered stylesheets as the view makes them (admittedStylesheet, given to inSandboxFiles; BD8:ISO-1): the text a
// stylesheet's URL names is admitted, so a `<link>` or an `@import` of the view's loads no rule off the allowlists. The
// view's own admission is taken from its bootstrap, run in this document with its install recorded; the engines' parse and
// serialization are test/e2e/view-autofill-state.spec.ts's.
describe('a registered stylesheet is made admitted: the text its URL names holds no rule off the allowlists (inSandboxFiles, admittedStylesheet)', () => {
    const originalWorker = (globalThis as any).Worker;
    const originalCreate = URL.createObjectURL;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        URL.createObjectURL = originalCreate;
        delete (globalThis as any).__sandboxViewRuns;
        delete (globalThis as any).__admission;
        delete (globalThis as any).sandboxFiles;
    });

    /**
     * The admission the view gives its install of the files: the view's bootstrap run once, its install recorded. The
     * stylesheets made before (`made`, what the install tells it) are `blob:null/x` unless a test says otherwise.
     */
    function viewAdmission(grants: { allowFieldContentStyles?: boolean } = {}): (text: string, made?: (url: string) => boolean) => string {
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            postMessage() {}
        };
        const install = `(entries, writes, types, admit) => { globalThis.__admission = admit; return (${inSandboxFiles.toString()})(entries, writes, types, admit); }`;
        new Function(`(${inSandboxView.toString()})(${install}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, undefined, undefined, ${selectorAdmitted.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html: '', allowAnimations: true, ...grants }, source: window, ports: [a.port1, b.port1] }));
        const admit = (globalThis as any).__admission;
        expect(typeof admit).toBe('function');
        return (text, made = (url: string) => url === 'blob:null/x') => admit(text, made);
    }

    // jsdom's Blob has no text(): read through FileReader.
    const textOf = (blob: Blob) => new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
    });
    const bytesOf = (blob: Blob) => new Promise<Uint8Array>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.readAsArrayBuffer(blob);
    });

    /** Every rule of `text` as a constructed sheet parses it, at every depth. */
    const rulesOf = (text: string): CSSRule[] => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(text);
        const out: CSSRule[] = [];
        const walk = (list: CSSRuleList | undefined) => {
            for (let i = 0; list && i < list.length; i++) {
                out.push(list[i]!);
                walk((list[i] as CSSGroupingRule).cssRules);
            }
        };
        walk(sheet.cssRules);
        return out;
    };
    const offList = (text: string) => {
        const off: string[] = [];
        for (const rule of rulesOf(text)) {
            if (rule instanceof CSSStyleRule && !admitted(rule.selectorText)) off.push(rule.selectorText);
            if (/field-sizing/.test(rule.cssText)) off.push(rule.cssText);
        }
        return off;
    };

    const STATE = '#o:autofill { height: 38px; } #p:placeholder-shown { width: 77px; } form:has(:autofill) #k { width: 91px; } textarea { field-sizing: content; } '
        + '@media all { #q:-webkit-autofill { width: 5px; } .m { color: rgb(1, 1, 1); } } #k:has(#o:autofill) { color: red; } .n { color: blue; field-sizing: content; }';

    it('with allowFieldContentStyles true, the default, a stylesheet keeps its rules on :placeholder-shown, and none on another state of the browser\'s', () => {
        const made = viewAdmission({ allowFieldContentStyles: true })(STATE);
        expect(made).toContain('#p:placeholder-shown { width: 77px; }');
        expect(made).toContain('.m');
        expect(made).not.toContain('autofill');
        const off: string[] = [];
        for (const rule of rulesOf(made)) if (rule instanceof CSSStyleRule && !admittedGranted(rule.selectorText)) off.push(rule.selectorText);
        expect(off).toEqual([]);
    });

    it("allowFieldContentStyles false: a stylesheet and one it imports, made from the plan: each file's text keeps its allowed rules and the import, and no rule or declaration off the lists", async () => {
        const admit = viewAdmission({ allowFieldContentStyles: false });
        const store = new FileStore(() => {});
        store.register({ 'theme.css': `@import url(parts.css);\n${STATE} #k { background-color: rgb(4, 5, 6); }`, 'parts.css': `${STATE} #q { color: rgb(7, 8, 9); }` });
        const entries = viewFilesPlan(store.snapshot(), VIEW_OPTIONS.appFiles, cssReferences, keepsUrl).viewFiles;
        const made = new Map<string, Blob>();
        URL.createObjectURL = (blob: Blob) => {
            const url = `blob:null/made-${made.size + 1}`;
            made.set(url, blob);
            return url;
        };
        const files = inSandboxFiles(entries, null, null, admit);
        const texts: Record<string, string> = {};
        for (const path of ['theme.css', 'parts.css']) texts[path] = await textOf(made.get(files.url(path))!);
        for (const path of ['theme.css', 'parts.css']) {
            expect(offList(texts[path]!), path).toEqual([]);
            expect(texts[path], path).toContain('.m');
            expect(texts[path], path).toContain('.n');
        }
        expect(texts['theme.css']).toContain('background-color: rgb(4, 5, 6)');
        expect(texts['parts.css']).toContain('color: rgb(7, 8, 9)');
        // the head stays as written, its import the view's URL for the stylesheet made before it
        expect(texts['theme.css']!.startsWith(`@import url("${files.url('parts.css')}");\n`)).toBe(true);
    });

    // BD9:ISO-1: the browser decodes a stylesheet's bytes by a leading BOM before a type's charset or a `@charset` rule, so
    // bytes that start with the UTF-8 BOM are read as the text after it, whatever the file names (the engines' reading:
    // test/e2e/view-stylesheet-encoding.spec.ts).
    it('the bytes a stylesheet\'s URL names are a UTF-8 BOM and the admitted text of the file read as UTF-8, one leading BOM taken off, whatever encoding it names', async () => {
        const read: string[] = [];
        const admit = (text: string) => {
            read.push(text);
            return `/* admitted */ ${text}`;
        };
        const cases: [name: string, bytes: Uint8Array, text: string][] = [
            ['no BOM', new TextEncoder().encode('@charset "gbk"; a { --x: "中\\" }'), '@charset "gbk"; a { --x: "中\\" }'],
            ['a BOM', Uint8Array.of(0xef, 0xbb, 0xbf, ...new TextEncoder().encode('@charset "gbk"; a{}')), '@charset "gbk"; a{}'],
            ['two BOMs', Uint8Array.of(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61, 0x7b, 0x7d), '\uFEFFa{}'],
            ['a sequence that is not UTF-8 (which the host gives no URL), as U+FFFD', Uint8Array.of(0x61, 0xe9, 0x7b, 0x7d), 'a\uFFFD{}'],
        ];
        const made = new Map<string, Blob>();
        URL.createObjectURL = (blob: Blob) => {
            const url = `blob:null/made-${made.size + 1}`;
            made.set(url, blob);
            return url;
        };
        const entries: FileSnapshotEntry[] = cases.map(([, bytes], i) => [`s${i}.css`, 'text/css', Buffer.from(bytes).toString('base64')]);
        const files = inSandboxFiles(entries, null, null, admit);
        expect(read).toEqual(cases.map(([, , text]) => text));
        for (let i = 0; i < cases.length; i++) {
            const bytes = await bytesOf(made.get(files.url(`s${i}.css`))!);
            expect([...bytes], cases[i]![0]).toEqual([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(`/* admitted */ ${cases[i]![2]}`)]);
        }
    });

    it('a stylesheet with nothing off the lists is made as it was given; one whose rules cannot be read applies nothing', () => {
        const admit = viewAdmission();
        const plain = '@import url("blob:null/x");\n/* a comment */ .a { color: red; } @media screen { .b:hover { color: blue; } }';
        expect(admit(plain)).toBe('@import url("blob:null/x");\n\n/* a comment */ .a { color: red; } @media screen { .b:hover { color: blue; } }');
        // the view takes replaceSync when it starts: a sheet whose rules throw as they are read, from a view started so
        const replace = CSSStyleSheet.prototype.replaceSync;
        CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) {
            replace.call(this, text);
            Object.defineProperty(this, 'cssRules', { configurable: true, get: () => { throw new Error('unreadable'); } });
        };
        try {
            delete (globalThis as any).__sandboxViewRuns;
            expect(viewAdmission()('.a { color: red; } .b:autofill { width: 1px; }')).toBe('');
        } finally {
            CSSStyleSheet.prototype.replaceSync = replace;
        }
    });

    it('a head the engine does not read as statements alone loses its imports, never its admission', () => {
        const admit = viewAdmission();
        // the head (cssReferences, `head`) ends at the import's `;`; what follows is the rules, admitted: the rule off the
        // lists cut from them
        expect(admit('@import url("blob:null/x"); #o:autofill { width: 1px; } .a { color: red; }')).toBe('@import url("blob:null/x");\n  .a { color: red; }');
        // a head that holds a rule by the engine's reading (an engine that parses it so, stood in for) is left out whole
        const replace = CSSStyleSheet.prototype.replaceSync;
        CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) {
            replace.call(this, text.startsWith('@import') ? `#o:autofill { width: 1px; } ${text}` : text);
        };
        try {
            delete (globalThis as any).__sandboxViewRuns;
            const made = viewAdmission()('@import url("blob:null/x"); .a { color: red; }');
            expect(made).not.toContain('@import');
            expect(offList(made)).toEqual([]);
        } finally {
            CSSStyleSheet.prototype.replaceSync = replace;
        }
    });

    it('a file that is only its head keeps it where the engine reads it as statements alone, and is left empty where it does not', () => {
        const head = '@import url("blob:null/x");\n@import url("blob:null/y") screen;';
        const made = (url: string) => url === 'blob:null/x' || url === 'blob:null/y'; // both stylesheets the view made
        expect(viewAdmission()(head, made)).toBe(head);
        // the same head, by an engine that reads a rule in it (stood in for): nothing after it to keep, so the file is empty
        const replace = CSSStyleSheet.prototype.replaceSync;
        CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) {
            replace.call(this, text.startsWith('@import') ? `#o:autofill { width: 1px; } ${text}` : text);
        };
        try {
            delete (globalThis as any).__sandboxViewRuns;
            expect(viewAdmission()(head, made)).toBe('');
        } finally {
            CSSStyleSheet.prototype.replaceSync = replace;
        }
    });

    // BD9:LIM-1: the rules are not written back, so no serialization of an engine's can make the text longer than the file
    it("the text a stylesheet is admitted as is its own, with what the admission leaves out cut, whatever an engine writes a rule back as", () => {
        // every rule an engine parses writes itself back 100 000 characters long, and every declaration block too
        const replace = CSSStyleSheet.prototype.replaceSync;
        const long = { configurable: true, get: () => 'x'.repeat(100000) };
        const lengthen = (list: CSSRuleList | undefined) => {
            for (let i = 0; list && i < list.length; i++) {
                const rule = list[i]! as CSSStyleRule & CSSGroupingRule;
                Object.defineProperty(rule, 'cssText', long);
                if (rule.style) Object.defineProperty(rule.style, 'cssText', long);
                lengthen(rule.cssRules);
            }
        };
        CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) {
            replace.call(this, text);
            lengthen(this.cssRules);
        };
        delete (globalThis as any).__sandboxViewRuns;
        const admit = viewAdmission({ allowFieldContentStyles: false });
        const source = '/* a */ .a { all: var(--x); color: red; } #o:autofill { width: 1px; } @media screen { .b:hover { field-sizing: content; color: blue; } :placeholder-shown { x: y } }'
            + ' .c { --v: { a: b }; & :autofill { width: 2px; } width: 3px; FIELD-SIZING: content } @scope (.d:autofill) { e { f: g } } @scope (.h) { i { j: k } }';
        let made: string;
        try {
            made = admit(source);
        } finally {
            CSSStyleSheet.prototype.replaceSync = replace;
        }
        expect(made).toBe('/* a */ .a {  color: red; }  @media screen { .b:hover {  color: blue; }  }'
            + ' .c { --v: { a: b };  width: 3px; }  @scope (.h) { i { j: k } }');
        expect(made.length).toBeLessThan(source.length);
        expect(offList(made)).toEqual([]);
    });

    it('a cut text the engine reads with a rule off the lists applies nothing', () => {
        // an engine that reads the cut text otherwise than the tokenizer does, stood in for: its parse of it holds a rule on
        // :autofill
        const replace = CSSStyleSheet.prototype.replaceSync;
        let parses = 0;
        CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) {
            replace.call(this, ++parses === 2 ? `${text} #o:autofill { width: 1px; }` : text);
        };
        try {
            delete (globalThis as any).__sandboxViewRuns;
            parses = -100;
            const admit = viewAdmission();
            parses = 0;
            expect(admit('.a { color: red; } #o:autofill { width: 1px; }')).toBe('');
        } finally {
            CSSStyleSheet.prototype.replaceSync = replace;
        }
    });

    // BD9:LIM-3: an @import of a URL that names no file resolves to the importing sheet itself, and Chromium took the
    // square of their number (131 072 of `url("")`, the view's own cut: 95 s)
    it('an @import stays only where its URL is a stylesheet the view made before; none stays past the head', () => {
        const admit = viewAdmission();
        const made = (url: string) => url === 'blob:null/a' || url === 'blob:null/b';
        expect(admit('@charset "utf-8"; @import url("blob:null/a"); @import url(""); @import ""; @import url(); @layer x; @import "blob:null/b" layer(y) screen; @import url("blob:null/c"); .a { color: red; }', made))
            .toBe('@charset "utf-8"; @import url("blob:null/a");    @layer x; @import "blob:null/b" layer(y) screen; \n .a { color: red; }');
        // a head of imports alone, every one of nothing
        expect(admit('@import url("");@import url("");', made)).toBe('');
        // an @import past what the head scan reads (after an at-rule the engine drops, which it may still read as one) goes
        expect(admit('@unknown; @import url(""); @import url("blob:null/a"); .a { color: red; }', made)).toBe('@unknown;   .a { color: red; }');
        // nothing off the lists and nothing to cut: the text as it is
        expect(admit('@import url("blob:null/a");\n.a { color: red; }', made)).toBe('@import url("blob:null/a");\n\n.a { color: red; }');
    });

    it('a stylesheet made from the plan keeps its import of a registered stylesheet and none of a URL that names no file, a cycle\'s included', async () => {
        const admit = viewAdmission();
        const store = new FileStore(() => {});
        store.register({ 'a.css': '@import url(b.css); @import url(zz.css); @import url(a.css);\n#k { color: red; }', 'b.css': '@import url(a.css); p { margin: 1px; }' });
        const entries = viewFilesPlan(store.snapshot(), VIEW_OPTIONS.appFiles, cssReferences, keepsUrl).viewFiles;
        const made = new Map<string, Blob>();
        URL.createObjectURL = (blob: Blob) => {
            const url = `blob:null/made-${made.size + 1}`;
            made.set(url, blob);
            return url;
        };
        const files = inSandboxFiles(entries, null, null, (text, isMade) => admit(text, isMade));
        const a = await textOf(made.get(files.url('a.css'))!);
        const b = await textOf(made.get(files.url('b.css'))!);
        // a.css and b.css are one cycle: the plan leaves their references to each other as written, then cuts them
        expect(a).not.toContain('@import');
        expect(b).not.toContain('@import');
        expect(a).toContain('#k { color: red; }');
    });

    it('is linear in the stylesheet, every other rule of one list off the lists (no deleteRule, whose cost is the square of the list)', { timeout: SCALING_TIMEOUT_MS }, () => {
        const admit = viewAdmission();
        const sized = (n: number): ScalingSize => () => {
            const text = '.a{}x:autofill{}'.repeat(n / 16);
            return { run: () => admit(text), verify: (out) => expect(String(out)).not.toContain('autofill') };
        };
        const result = scalingRatio(sized(SCALING_CACHE_BYTES / 4), sized(SCALING_CACHE_BYTES * 2), { bound: 24 });
        expect(result.ratio, result.message).toBeLessThan(24);
    });
});

// The items the admission cuts by (cssReferences, `outline`; BD9:LIM-1), as CSS Syntax reads them.
describe("a text's items (cssReferences, `outline`): its rules, at-rules and declarations, as CSS Syntax reads them", () => {
    const itemsOf = (source: string) => {
        const outline: CssOutline = { depth: 0, items: [] };
        cssReferences(source, 'files', '', undefined, outline);
        return outline.items!.map(item => [item.kind, item.level, item.name, source.slice(item.start, item.body), source.slice(item.start, item.end)]);
    };

    it('reads rules, at-rules and declarations at each level, a block of rules in a rule or an at-rule', () => {
        expect(itemsOf('a, b:hover { color: red; & :focus { x: y } --v: {c;d}; } @media screen { e { f: g } } @layer x; h{}')).toEqual([
            ['rule', 0, '', 'a, b:hover ', 'a, b:hover { color: red; & :focus { x: y } --v: {c;d}; }'],
            ['declaration', 1, 'color', 'color: red;', 'color: red;'],
            ['rule', 1, '', '& :focus ', '& :focus { x: y }'],
            ['declaration', 2, 'x', 'x: y ', 'x: y '],
            ['declaration', 1, '--v', '--v: {c;d};', '--v: {c;d};'],
            ['at', 0, 'media', '@media screen ', '@media screen { e { f: g } }'],
            ['rule', 1, '', 'e ', 'e { f: g }'],
            ['declaration', 2, 'f', 'f: g ', 'f: g '],
            ['at', 0, 'layer', '@layer x;', '@layer x;'],
            ['rule', 0, '', 'h', 'h{}'],
        ]);
    });

    it('reads `ident:` with a block after it in a block as a rule, and escapes and case in a name as the property', () => {
        expect(itemsOf('p { a:hover { b: c } d:e f {} \\67 AP: 1px; }').map(item => item.slice(0, 3))).toEqual([
            ['rule', 0, ''], ['rule', 1, ''], ['declaration', 2, 'b'], ['rule', 1, ''], ['declaration', 1, 'gap'],
        ]);
    });

    it('reads the top level as a list of rules: a `;` or a stray `}` is part of a prelude; the end closes what is open', () => {
        expect(itemsOf('a; b } c { d: e } f:autofill { g: h')).toEqual([
            ['rule', 0, '', 'a; b } c ', 'a; b } c { d: e }'],
            ['declaration', 1, 'd', 'd: e ', 'd: e '],
            ['rule', 0, '', 'f:autofill ', 'f:autofill { g: h'],
            ['declaration', 1, 'g', 'g: h', 'g: h'],
        ]);
    });

    it('reads no item in a string, a comment, a function or a block of a value', () => {
        expect(itemsOf('a { b: "}{;" /* } x { */ calc((1px; 2px)) [}] ; c: d }').map(item => item.slice(0, 3))).toEqual([
            ['rule', 0, ''], ['declaration', 1, 'b'], ['declaration', 1, 'c'],
        ]);
    });
});

describe("a stylesheet's head (cssReferences, `head`): its leading @charset, @layer statements and @imports, and nothing after the first other item", () => {
    const headOf = (source: string) => {
        const head = { end: 0 };
        cssReferences(source, 'files', '', head);
        return source.slice(0, head.end);
    };

    it('ends just past the last @import of the head, or at the end of the input where that @import runs to it', () => {
        const cases: [source: string, head: string][] = [
            ['@import url(a.css); p { }', '@import url(a.css);'],
            ['@charset "utf-8"; @layer a, b; @import "x" layer(a) supports(content: ";") screen; @import url(y);\n.r { }', '@charset "utf-8"; @layer a, b; @import "x" layer(a) supports(content: ";") screen; @import url(y);'],
            ['/* c */ @import url(a); /* @import url(b); */ .r { }', '/* c */ @import url(a);'],
            ['@import url(a)', '@import url(a)'],
            ['@import url(a) supports(', '@import url(a) supports('],
            ['@import url(a); @layer z; p { } @import url(b);', '@import url(a);'],
        ];
        for (const [source, head] of cases) expect(headOf(source), source).toBe(head);
    });

    it('is empty where the first item is anything else: a rule, another at-rule, a block, a stray token', () => {
        for (const source of ['p { } @import url(a);', '@layer x { } @import url(a);', '@namespace s url(q); @import url(a);', '@import url(a) { } @import url(b);', '; @import url(a);', '.a:autofill { } @import url(a);']) {
            expect(headOf(source), source).toBe('');
        }
    });

    it('reads no further than the head', () => {
        const references = cssReferences('@import url(a.css); p { background: url(i.png) }', 'files', '', { end: 0 });
        expect(references.map(reference => reference.url)).toEqual(['a.css']);
    });
});
