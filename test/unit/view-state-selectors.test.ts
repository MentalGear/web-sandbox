import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_RULES, sanitizeRender, selectorAdmitted, VIEW_OPTIONS, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS, VIEW_STATE_PROPERTIES, VIEW_STYLE_PROPERTIES, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { cssReferences, keepsUrl, withKeptReferences } from '@src/lib/css-references';
import { FileStore } from '@src/lib/files';
import { viewFilesPlan } from '@src/lib/view-passes';
import { scalingRatio, SCALING_CACHE_BYTES, SCALING_TIMEOUT_MS, type ScalingSize } from './scaling';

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
        const sets = [...view.matchAll(/call\(replaceSync!?, /g)].map(match => match.index!);
        // a <style>'s text and its admitted text; a registered stylesheet's rules; the check of its head, whose rules it reads
        // for nothing but that check
        expect(sets.length).toBe(4);
        for (const at of sets) expect([ruled, head, made].some(part => at > part.start && at < part.end), 'replaceSync outside the admission').toBe(true);
        expect(ruled.text).toContain('const ruled = admittedText(sheet);');
        expect(made.text).toContain('const ruled = admittedText(sheet);');
        // the walk is admittedText's alone (and its own, at every depth), and it takes a rule out of the text, never the CSSOM
        expect([...view.matchAll(/admitList\(/g)].length).toBe(2); // its recursion, and admittedText's call
        expect([...view.matchAll(/admittedText\(/g)].length).toBe(2); // ruledSheet's, and admittedStylesheet's
        expect(view).not.toMatch(/deleteRule\(|\.deleteRule\b/);
        expect([...view.matchAll(/ruledSheet\(/g)].length).toBe(2); // a new <style>'s sheet, and a changed one's text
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
        expect(install).toMatch(/url: mints\(type\) \? apply\(createURL, URLConstructor, \[loaded\]\) : null/);
        expect(install).toMatch(/if \(!admits\(type\)\) return made;\s+const text = [^;]+;\s+return apply\(encode, encoder, \[admitStylesheet\(text\)\]\);/);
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

    /** The admission the view gives its install of the files: the view's bootstrap run once, its install recorded. */
    function viewAdmission(): (text: string) => string {
        (globalThis as any).Worker = class {
            onerror: unknown = null;
            postMessage() {}
        };
        const install = `(entries, writes, types, admit) => { globalThis.__admission = admit; return (${inSandboxFiles.toString()})(entries, writes, types, admit); }`;
        new Function(`(${inSandboxView.toString()})(${install}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, undefined, undefined, ${selectorAdmitted.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html: '', allowAnimations: true }, source: window, ports: [a.port1, b.port1] }));
        const admit = (globalThis as any).__admission;
        expect(typeof admit).toBe('function');
        return admit;
    }

    // jsdom's Blob has no text(): read through FileReader.
    const textOf = (blob: Blob) => new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsText(blob);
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

    it("a stylesheet and one it imports, made from the plan: each file's text keeps its allowed rules and the import, and no rule or declaration off the lists", async () => {
        const admit = viewAdmission();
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
        // the head (cssReferences, `head`) ends at the import's `;`; what follows is a rule, admitted
        expect(admit('@import url("blob:null/x"); #o:autofill { width: 1px; } .a { color: red; }')).toMatch(/^@import url\("blob:null\/x"\);\n\.a \{ color: red; \}\n$/);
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
