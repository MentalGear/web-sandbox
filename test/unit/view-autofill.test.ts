import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { cssLoadBound, inSandboxView, isStyleProperty, RENDER_ATTRIBUTES, RENDER_ELEMENTS, RENDER_FORCED_ATTRIBUTES, RENDER_NAMED_CONTROLS, RENDER_RULES, sanitizeRender, VIEW_NAME_PREFIX_DIGITS, VIEW_OPTIONS, VIEW_VALUE_KINDS, viewBudget, viewControlNames, viewInputOutbox, type RenderContext, type RenderSwitches } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { cssReferences, keepsUrl, keptCss, withKeptReferences } from '@src/lib/css-references';
import { scalingRatio, SCALING_TIMEOUT_MS } from './scaling';

/**
 * What a browser's autofill gives a sealed guest (INHERITED_CONTEXT.autofill; docs/research/29_autofill): the renderer's half
 * and the view's, in jsdom. The view owns every form control's `name` (RENDER_NAMED_CONTROLS, viewControlNames) and maps it
 * back in what it forwards; `autocomplete` is the view's (RENDER_FORCED_ATTRIBUTES); and the view's value model forwards a
 * control's value only as the user entered it. The engines' side, with the browsers' own events, is
 * test/e2e/view-values.spec.ts.
 */

const KEEP_ALL: RenderSwitches = { animations: true, autoplay: true, stylesheets: true };
const PREFIX = '123456789012345678';

/** The renderer over `html`, naming controls as a view whose prefix is PREFIX does. */
function render(html: string) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const names = viewControlNames(PREFIX);
    const context: RenderContext = { target: 'body', animating: RENDER_RULES.still.known, origins: {}, refused: [], urls: 0, loads: [], controlName: names.name };
    sanitizeRender(template.content, () => null, () => false, (text, dropped, property) => keptCss(text, dropped, property, () => false), RENDER_RULES, KEEP_ALL, undefined, context);
    return { fragment: template.content, names };
}

/** The HTML elements a form submits or a browser fills by name: the "listed" form-associated elements (HTML, 4.10.2). */
const LISTED_ELEMENTS = ['button', 'fieldset', 'input', 'object', 'output', 'select', 'textarea'];

describe('the view owns name (RENDER_NAMED_CONTROLS, viewControlNames)', () => {
    it('names every listed form control the renderer keeps, and nothing else', () => {
        const kept = LISTED_ELEMENTS.filter(element => (RENDER_ELEMENTS.html as readonly string[]).includes(element));
        expect([...RENDER_NAMED_CONTROLS].sort()).toEqual(kept.sort());
    });

    it.each(RENDER_NAMED_CONTROLS.map(control => [control] as const))("%s: the guest's name becomes the view's, which maps back to it; one view name per guest name; a nameless one gets its own", (control) => {
        const markup = (attributes: string) => (control === 'input' ? `<input ${attributes}>` : `<${control} ${attributes}></${control}>`);
        const { fragment, names } = render(markup('id="a" name="email"') + markup('id="b" name="email"') + markup('id="c"') + markup('id="d" name=""') + markup('id="e" name="r29note"'));
        const nameOf = (id: string) => fragment.getElementById(id)!.getAttribute('name')!;
        expect(nameOf('a').startsWith(PREFIX)).toBe(true);
        expect(nameOf('a')).not.toContain('email');
        expect(nameOf('b')).toBe(nameOf('a'));
        expect(names.guestOf(nameOf('a'))).toBe('email');
        expect(names.guestOf(nameOf('e'))).toBe('r29note');
        // a nameless control's name is its own, and stands for no guest name
        expect(nameOf('c').startsWith(PREFIX)).toBe(true);
        expect(nameOf('d').startsWith(PREFIX)).toBe(true);
        expect(new Set([nameOf('a'), nameOf('c'), nameOf('d'), nameOf('e')]).size).toBe(4);
        expect([names.guestOf(nameOf('c')), names.guestOf(nameOf('d'))]).toEqual([null, null]);
    });

    it('a form, a map and a details element keep the name the guest wrote; a nameless radio is in no group with another', () => {
        const { fragment } = render('<form id="f" name="login"></form><map id="m" name="m1"></map><details id="d" name="acc"></details><input type="radio" id="r1"><input type="radio" id="r2">');
        expect(['f', 'm', 'd'].map(id => fragment.getElementById(id)!.getAttribute('name'))).toEqual(['login', 'm1', 'acc']);
        expect(fragment.getElementById('r1')!.getAttribute('name')).not.toBe(fragment.getElementById('r2')!.getAttribute('name'));
    });

    it('without a view to map names back, every control still gets a name no page uses', () => {
        const template = document.createElement('template');
        template.innerHTML = '<input id="a" name="email"><input id="b">';
        sanitizeRender(template.content, () => null, () => false, keptCss, RENDER_RULES, KEEP_ALL);
        const a = template.content.getElementById('a')!.getAttribute('name')!;
        const b = template.content.getElementById('b')!.getAttribute('name')!;
        expect(a).not.toBe('email');
        expect(a).toMatch(/^_\d+_\d+$/);
        expect(b).toMatch(/^_\d+_\d+$/);
        expect(a).not.toBe(b);
    });

    it('viewControlNames: any guest name maps back to itself, distinct names stay distinct, and the name holds digits only after the prefix', () => {
        fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 40 }), fc.string({ unit: 'binary', maxLength: 40 }), (one, two) => {
            const names = viewControlNames(PREFIX);
            const name = names.name(one);
            expect(name).toMatch(new RegExp(`^${PREFIX}-(\\d{5})*$`));
            expect(names.guestOf(name)).toBe(one);
            expect(names.name(two) === name).toBe(one === two);
        }));
    });

    it("viewControlNames: what a submission appends (an image button's .x and .y) maps back with its name; a name the view did not give stays as it is", () => {
        const names = viewControlNames(PREFIX);
        expect(names.guestOf(names.name('go') + '.x')).toBe('go.x');
        expect(names.guestOf(names.name(null) + '.y')).toBe('y');
        expect(names.guestOf(names.name(null))).toBeNull();
        expect(names.guestOf('comment.dir')).toBe('comment.dir'); // a dirname's field
        expect(names.guestOf('')).toBe('');
    });

    it(`the view draws its prefix: ${VIEW_NAME_PREFIX_DIGITS} decimal digits, at least 59 bits`, () => {
        expect(VIEW_OPTIONS.namePrefixDigits).toBe(VIEW_NAME_PREFIX_DIGITS);
        expect(VIEW_NAME_PREFIX_DIGITS * Math.log2(10)).toBeGreaterThan(59);
    });
});

describe('autocomplete is the view\'s (RENDER_FORCED_ATTRIBUTES)', () => {
    const AUTOCOMPLETE_ELEMENTS = ['form', 'input', 'select', 'textarea'];

    it('no element of the renderer keeps the guest\'s autocomplete', () => {
        expect(RENDER_ATTRIBUTES.html).not.toContain('autocomplete');
        for (const [element, attributes] of Object.entries(RENDER_ATTRIBUTES.htmlElements)) expect(attributes, element).not.toContain('autocomplete');
    });

    it('every form, input, select and textarea is given autocomplete="off", and only they', () => {
        const forced = RENDER_FORCED_ATTRIBUTES.filter(([, attribute]) => attribute === 'autocomplete');
        expect(forced.map(([element, , value]) => [element, value])).toEqual(AUTOCOMPLETE_ELEMENTS.map(element => [element, 'off']));
    });

    it.each(RENDER_ELEMENTS.html.map(element => [element] as const))('%s: whatever autocomplete the guest wrote, the rendered element has the view\'s or none', (element) => {
        for (const token of ['on', 'one-time-code', 'cc-number', 'email', 'new-password']) {
            const markup = element === 'input' ? `<input id="x" autocomplete="${token}">` : `<${element} id="x" autocomplete="${token}"></${element}>`;
            const kept = render(markup).fragment.getElementById('x');
            if (!kept) continue; // an element the parser does not put here on its own (a table part, an option outside a select)
            expect(kept.getAttribute('autocomplete'), `${element} ${token}`).toBe(AUTOCOMPLETE_ELEMENTS.includes(element) ? 'off' : null);
        }
    });
});

/** Every type of HTML's `input` element (HTML, 4.10.5): the domain VIEW_VALUE_KINDS classifies. */
const INPUT_TYPES = ['hidden', 'text', 'search', 'tel', 'url', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number', 'range', 'color', 'checkbox', 'radio', 'file', 'submit', 'image', 'reset', 'button'];

describe("the value model's kinds (VIEW_VALUE_KINDS)", () => {
    it('every input type is of exactly one kind, and every kind lists input types only', () => {
        const listed = Object.values(VIEW_VALUE_KINDS).flat() as string[];
        expect([...listed].sort()).toEqual([...INPUT_TYPES].sort());
        expect(new Set(listed).size).toBe(listed.length);
    });

    it('the view is given them', () => {
        expect(VIEW_OPTIONS.values).toBe(VIEW_VALUE_KINDS);
    });
});

// The view's bootstrap in this document (as test/unit/view-input.test.ts runs it), its listeners captured by type and called
// with events made to look trusted; the worker's end of the render port records what the view posts.
describe("the view: names map back, and the value model forwards only what the user entered (inSandboxView, run as stringified)", () => {
    const originalWorker = (globalThis as any).Worker;
    const originalAdd = window.addEventListener;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        window.addEventListener = originalAdd;
        delete (globalThis as any).__sandboxViewRuns;
        document.body.replaceChildren();
    });

    const FORM = '<form id="f"><input id="email" name="email" value="guest@x"><input id="other" name="other"><input id="bare"><input type="checkbox" id="c" name="c" value="yes">'
        + '<input type="radio" id="r1" name="r" value="1" checked><input type="radio" id="r2" name="r" value="2"><select id="s" name="s"><option>a</option><option>b</option></select>'
        + '<input type="hidden" id="h" name="h" value="kept"><button id="go" name="go" value="1">go</button></form>';

    async function startView(html = FORM) {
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
        new Function(`(${inSandboxView.toString()})(${inSandboxFiles.toString()}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(VIEW_OPTIONS)}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()});`)();
        const a = new MessageChannel(), b = new MessageChannel();
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html }, source: window, ports: [a.port1, b.port1] }));
        const render = workers[0]!.transfer[1]!;
        const received: any[] = [];
        render.onmessage = (event) => received.push(event.data);
        render.postMessage({ type: 'VIEW_STARTED' });
        render.postMessage({ type: 'VIEW_LISTEN', types: ['input', 'change', 'submit', 'click'] });
        await new Promise(resolve => setTimeout(resolve, 150));
        // `event` is what a browser would dispatch: listeners run in their order, as a capture listener on the window; a
        // press is the primary button's unless `init` says otherwise, as the user's press of a field is
        const fire = (type: string, target: Element | null, init: Record<string, unknown> = {}) => {
            const event = { isTrusted: true, type, target, timeStamp: 1, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...(type === 'pointerdown' ? { button: 0 } : {}), ...init };
            for (const listener of listeners[type] ?? []) listener(event);
            return event;
        };
        const dispatch = (event: Event) => {
            for (const listener of listeners[event.type] ?? []) listener(event);
        };
        const details = () => received.filter(m => m.type === 'VIEW_EVENT').flatMap(m => m.details);
        const $ = (id: string) => document.getElementById(id) as HTMLInputElement;
        const submit = () => fire('submit', $('f'), { submitter: $('go') });
        // the option the select shows as rendered, and the other one
        const shown = $('s')?.value;
        const other = shown === 'a' ? 'b' : 'a';
        return { fire, dispatch, details, $, submit, shown, other, render };
    }
    const until = async (check: () => boolean) => {
        for (let i = 0; i < 300 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
        expect(check()).toBe(true);
    };

    it("the guest sees its own names in a target's name and a submit's fields; a nameless control is in none", async () => {
        const { fire, details, $, submit, shown } = await startView();
        expect($('email').name).not.toBe('email');
        expect($('bare').name).not.toBe('');
        fire('click', $('email'));
        submit();
        await until(() => details().length === 2);
        expect(details()[0].target.name).toBe('email');
        expect(details()[1].form).toEqual([['email', 'guest@x'], ['other', ''], ['r', '1'], ['s', shown], ['h', 'kept'], ['go', '1']]);
    });

    it('values set without the user (script, with or without its own events; a trusted input on a field the user is not in) are undone, and their events are not forwarded', async () => {
        const { fire, details, $, submit, shown, other } = await startView();
        $('other').value = 'filled by script';
        $('bare').value = 'no event';
        $('email').value = 'autofilled';
        fire('input', $('email')); // trusted, but the user is not in it: neither focused nor pressed
        $('h').value = 'hidden changed';
        $('c').checked = true;
        $('r2').checked = true;
        $('s').value = other;
        fire('change', $('s'));
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().map(d => [d.type, d.target.value])).toEqual([['submit', '']]);
        expect(details()[0].form).toEqual([['email', 'guest@x'], ['other', ''], ['r', '1'], ['s', shown], ['h', 'kept'], ['go', '1']]);
        expect([$('other').value, $('bare').value, $('email').value, $('h').value, $('c').checked, $('r1').checked, $('s').value]).toEqual(['', '', 'guest@x', 'kept', false, true, shown]);
    });

    it("a fill of the whole form from the field the user chose: the chosen field's value and events pass; the other fields' are undone, and none of their events is forwarded (research 29, served document)", async () => {
        const { fire, dispatch, details, $, submit, render } = await startView();
        render.postMessage({ type: 'VIEW_LISTEN', types: ['input', 'change', 'submit', 'click', 'keydown'] });
        await new Promise(resolve => setTimeout(resolve, 50));
        // a key of the user's is a KeyboardEvent; Chromium's autofill raises keydown and keyup as plain Events
        const key = (type: string, target: Element, proto: object) => {
            const event = Object.create(proto);
            for (const [name, value] of Object.entries({ isTrusted: true, type, target, key: 'Enter', code: 'Enter', repeat: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, timeStamp: 1, preventDefault() {} })) Object.defineProperty(event, name, { value });
            dispatch(event);
        };
        // the user presses Enter in #email, on the suggestion they chose
        fire('pointerdown', $('email'));
        $('email').focus();
        key('keydown', $('email'), KeyboardEvent.prototype);
        $('email').value = 'user@saved';
        fire('input', $('email'));
        fire('change', $('email'));
        // and the browser fills #other from the same profile: a plain keydown, an input and a change, a plain keyup
        key('keydown', $('other'), Event.prototype);
        $('other').value = 'saved second line';
        fire('input', $('other'));
        fire('change', $('other'));
        key('keyup', $('other'), Event.prototype);
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().map(d => [d.type, d.target.id, d.target.value])).toEqual([['keydown', 'email', 'guest@x'], ['input', 'email', 'user@saved'], ['change', 'email', 'user@saved'], ['submit', 'f', '']]);
        expect($('other').value).toBe('');
        expect(details().some(d => d.target.id === 'other')).toBe(false);
    });

    it("a text field's change after the user typed into it is forwarded wherever the focus has gone by then: it commits what they entered", async () => {
        const { fire, details, $, submit, render } = await startView();
        render.postMessage({ type: 'VIEW_LISTEN', types: ['input', 'change', 'submit'] });
        await new Promise(resolve => setTimeout(resolve, 50));
        fire('pointerdown', $('other'));
        $('other').focus();
        $('other').value = 'typed';
        fire('input', $('other'), { inputType: 'insertText' });
        fire('pointerdown', $('bare'));
        $('bare').focus(); // the change of #other comes as it loses the focus
        fire('change', $('other'));
        fire('change', $('other')); // a second change with no edit in between is not the user's
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().map(d => [d.type, d.target.id, d.target.value])).toEqual([['input', 'other', 'typed'], ['change', 'other', 'typed'], ['submit', 'f', '']]);
    });

    it("the user's own edits pass: typing into the field they pressed and focused, a checkbox and a radio they clicked, a select they pressed", async () => {
        const { fire, details, $, submit, other } = await startView();
        fire('pointerdown', $('other'));
        $('other').focus();
        $('other').value = 'typed';
        fire('input', $('other'), { inputType: 'insertText' });
        // a checkbox or radio is checked before its click is dispatched (the click is where the view accepts it)
        $('c').checked = true;
        fire('click', $('c'));
        fire('input', $('c'));
        fire('change', $('c'));
        $('r2').checked = true;
        fire('click', $('r2'));
        fire('change', $('r2'));
        fire('pointerdown', $('s'));
        $('s').value = other;
        fire('change', $('s'));
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().find(d => d.type === 'submit').form).toEqual([['email', 'guest@x'], ['other', 'typed'], ['c', 'yes'], ['r', '2'], ['s', other], ['h', 'kept'], ['go', '1']]);
    });

    it("a checkbox changed by an untrusted click is undone: the trusted input and change a script's click() raises are not the user's", async () => {
        const { fire, details, $, submit } = await startView();
        $('c').checked = true;
        fire('click', $('c'), { isTrusted: false });
        fire('input', $('c'));
        fire('change', $('c'));
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect($('c').checked).toBe(false);
        expect(details().find(d => d.type === 'submit').form.map((pair: string[]) => pair[0])).not.toContain('c');
    });

    it('a field the user pressed but that is not focused, or focused by script with no press or key of the user, takes no value', async () => {
        const { fire, details, $, submit } = await startView();
        fire('pointerdown', $('other')); // pressed, not focused
        $('other').value = 'x';
        fire('input', $('other'), { inputType: 'insertText' });
        $('bare').focus(); // focused by script: the user did nothing to it
        $('bare').value = 'y';
        fire('input', $('bare'), { inputType: 'insertText' });
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect([$('other').value, $('bare').value]).toEqual(['', '']);
    });

    it('what a submit reconciles is linear in the form\'s controls, a radio group of thousands included', { timeout: SCALING_TIMEOUT_MS }, async () => {
        const form = (id: string, n: number) => `<form id="${id}">${'<input type="radio" name="r">'.repeat(n)}${'<input name="t">'.repeat(n)}</form>`;
        const { fire, details } = await startView(form('small', 250) + form('large', 2000));
        const size = (id: string, n: number) => () => {
            // something to undo in every sample: the last radio checked and the last field written by script
            const radios = document.querySelectorAll<HTMLInputElement>(`#${id} input[type="radio"]`);
            radios[radios.length - 1]!.checked = true;
            const fields = document.querySelectorAll<HTMLInputElement>(`#${id} input:not([type])`);
            fields[fields.length - 1]!.value = 'written by script';
            return {
                run: () => fire('submit', document.getElementById(id)),
                verify: () => {
                    expect(radios[radios.length - 1]!.checked).toBe(false);
                    expect(fields.length).toBe(n);
                },
            };
        };
        const result = scalingRatio(size('small', 250), size('large', 2000), { bound: 24 });
        expect(result.ratio, result.message).toBeLessThan(24);
        await until(() => details().some(d => d.type === 'submit')); // each submit was forwarded
    });

    it("a reset gives the controls the guest's defaults, and they are forwarded as such", async () => {
        const { fire, details, $, submit } = await startView();
        fire('pointerdown', $('email'));
        $('email').focus();
        $('email').value = 'user typed';
        fire('input', $('email'));
        fire('reset', $('f'));
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().find(d => d.type === 'submit').form[0]).toEqual(['email', 'guest@x']);
    });

    it("a value put into a control with no event after a reset is not accepted by the guest's next operation", async () => {
        const { fire, details, $, submit, render } = await startView(FORM + '<p id="note"></p>');
        fire('reset', $('f'));
        $('other').value = 'filled with no event';
        render.postMessage({ type: 'VIEW_TEXT', into: 'note', text: 'shown' });
        await until(() => $('note').textContent === 'shown');
        submit();
        await until(() => details().some(d => d.type === 'submit'));
        expect(details().find(d => d.type === 'submit').form[1]).toEqual(['other', '']);
        expect($('other').value).toBe('');
    });

    it("the view reads a control's value in two places, each after it undid what it did not accept (reconcile, reconcileForm)", () => {
        const source = inSandboxView.toString();
        // every read of a value or checkedness that is not through an accessor the value model captured, and every FormData
        const reads = [...source.matchAll(/\btarget\.(?:value|checked)\b|new FormData\(/g)];
        expect(reads.map(read => read[0])).toEqual(['target.value', 'target.checked', 'new FormData(', 'new FormData(']);
        const reconciled = source.indexOf('reconcile(target);');
        const formReconciled = source.indexOf('reconcileForm(target);');
        expect(reconciled).toBeGreaterThan(0);
        expect(reconciled).toBeLessThan(reads[0]!.index!);
        expect(formReconciled).toBeGreaterThan(reads[1]!.index!);
        expect(formReconciled).toBeLessThan(reads[2]!.index!);
        // and no other property of an element that holds what a control holds is read by name
        expect(source).not.toMatch(/\.(?:valueAsNumber|valueAsDate|selectedIndex|selectedOptions|selectionStart|selectionEnd|files)\b/);
    });

    // The insertions the view admits (VIEW_INSERTIONS; INHERITED_CONTEXT.insertion): each insertion event and `beforeinput` is
    // cancelled unless the user's latest act in the view admits its kind; the engines' side is test/e2e/view-insertions.spec.ts.
    describe('the insertions the view admits (VIEW_INSERTIONS)', () => {
        const paste = (fire: (type: string, target: Element | null, init?: Record<string, unknown>) => { defaultPrevented: boolean }, target: Element) =>
            [fire('paste', target).defaultPrevented, fire('beforeinput', target, { inputType: 'insertFromPaste' }).defaultPrevented];
        // a key of the user's: a KeyboardEvent
        const keyOn = (dispatch: (event: Event) => void, type: string, target: Element) => {
            const event = Object.create(KeyboardEvent.prototype);
            for (const [name, value] of Object.entries({ isTrusted: true, type, target, key: 'v', code: 'KeyV', repeat: false, isComposing: false, altKey: false, ctrlKey: true, metaKey: false, shiftKey: false, timeStamp: 1, preventDefault() {} })) Object.defineProperty(event, name, { value });
            dispatch(event);
        };

        it("a middle press, or the middle button's auxclick, admits no paste and makes no control the user's (BD10:EMBEDDER-1)", async () => {
            const { fire, dispatch, details, $, submit } = await startView();
            fire('pointerdown', $('other'), { button: 1 });
            $('other').focus();
            expect(paste(fire, $('other'))).toEqual([true, true]);
            // an engine whose beforeinput is not cancelable inserts all the same: that input is undone, and not forwarded
            $('other').value = 'HOST-SELECTION';
            fire('input', $('other'), { inputType: 'insertFromPaste' });
            // a key, then the middle button's release, in whose task Linux pastes: still nothing
            keyOn(dispatch, 'keyup', $('other'));
            fire('auxclick', $('other'), { button: 1 });
            expect(paste(fire, $('other'))).toEqual([true, true]);
            submit();
            await until(() => details().some(d => d.type === 'submit'));
            expect($('other').value).toBe('');
            expect(details().map(d => d.type)).toEqual(['submit']);
        });

        // The events of two buttons pressed and released in an order (UI Events, Pointer Events): the first press is a
        // `pointerdown` and its `mousedown`, a press or release while another button is down a `pointermove` and its
        // `mousedown` or `mouseup`, the last release a `pointerup` and its `mouseup`; a release is followed by its `click`
        // (the primary button's) or `auxclick`, and Linux opens the context menu at the secondary button's `mousedown`.
        // `buttons` is the state after the change. Which of them an engine raises differs (Chromium raises no `auxclick` for
        // the middle button released after the other; a cancelled `pointerdown` suppresses the mouse events), so each
        // chord is played as each subset of them would be: the decision is the buttons', whatever events carry them.
        const BUTTON_BIT: Readonly<Record<number, number>> = { 0: 1, 1: 4, 2: 2 };
        type Press = { button: 0 | 1 | 2; down: boolean };
        type Played = [type: string, init: { button: number; buttons: number }];
        const chordEvents = (presses: readonly Press[]): Played[][] => {
            let held = 0;
            const steps: Played[][] = [];
            for (const { button, down } of presses) {
                const first = down && held === 0;
                held = down ? held | BUTTON_BIT[button]! : held & ~BUTTON_BIT[button]!;
                const last = !down && held === 0;
                const init = { button, buttons: held };
                const pointer = first ? 'pointerdown' : last ? 'pointerup' : 'pointermove';
                const step: Played[] = [[pointer, init], [down ? 'mousedown' : 'mouseup', init]];
                if (down && button === 2) step.push(['contextmenu', init]);
                if (!down) step.push([button === 0 ? 'click' : 'auxclick', init]);
                steps.push(step);
            }
            return steps;
        };
        const SUBSETS: Readonly<Record<string, (type: string) => boolean>> = {
            'every event': () => true,
            'the pointer events alone': type => type.startsWith('pointer'),
            'the mouse events alone': type => type === 'mousedown' || type === 'mouseup',
            'no click or auxclick': type => type !== 'click' && type !== 'auxclick',
        };
        const press = (button: 0 | 1 | 2, down: boolean): Press => ({ button, down });
        const CHORDS: Readonly<Record<string, readonly Press[]>> = {};
        for (const other of [0, 2] as const) {
            const name = other === 0 ? 'primary' : 'secondary';
            Object.assign(CHORDS, {
                [`${name} down, middle down, ${name} up, middle up`]: [press(other, true), press(1, true), press(other, false), press(1, false)],
                [`${name} down, middle down, middle up, ${name} up`]: [press(other, true), press(1, true), press(1, false), press(other, false)],
                [`middle down, ${name} down, ${name} up, middle up`]: [press(1, true), press(other, true), press(other, false), press(1, false)],
                [`middle down, ${name} down, middle up, ${name} up`]: [press(1, true), press(other, true), press(1, false), press(other, false)],
            });
        }

        it.each(Object.entries(CHORDS))('a chord, %s: no paste at the middle release, whichever events of it the engine raises', async (_, presses) => {
            const { fire, dispatch, $ } = await startView();
            const steps = chordEvents(presses);
            const middleUp = presses.findIndex(p => p.button === 1 && !p.down);
            for (const [subset, raised] of Object.entries(SUBSETS)) {
                keyOn(dispatch, 'keydown', $('other')); // an act that admits the clipboard, before the chord
                expect(paste(fire, $('other')), `${subset}: the key's`).toEqual([false, false]);
                for (let i = 0; i <= middleUp; i++) {
                    for (const [type, init] of steps[i]!) if (raised(type)) fire(type, $('other'), init);
                }
                expect(paste(fire, $('other')), subset).toEqual([true, true]);
            }
        });

        it('a primary click, and the secondary button with its context menu, still admit the clipboard, whichever of their events the engine raises', async () => {
            const { fire, dispatch, $ } = await startView();
            for (const button of [0, 2] as const) {
                for (const [subset, raised] of Object.entries(SUBSETS)) {
                    const events = chordEvents([press(button, true), press(button, false)]).flat();
                    const played = events.filter(([type]) => raised(type));
                    const acts = played.filter(([type, init]) => (type === 'pointerdown' && init.button === 0) || type === 'contextmenu');
                    if (acts.length === 0) continue; // the subset raises no act of the click's
                    keyOn(dispatch, 'keyup', $('other'));
                    fire('pointerdown', $('other'), { button: 1 }); // none before: the act must be this click's own
                    for (const [type, init] of played) fire(type, $('other'), init);
                    expect(paste(fire, $('other')), `${button}: ${subset}`).toEqual([false, false]);
                }
            }
        });

        it("the clipboard pasted by a key, by the context menu, or after a primary press is the user's; the right button's auxclick after its menu takes nothing back", async () => {
            const { fire, dispatch, $ } = await startView();
            fire('pointerdown', $('other'));
            expect(paste(fire, $('other'))).toEqual([false, false]);
            fire('pointerdown', $('other'), { button: 1 });
            fire('keydown', $('other'), {});
            expect(paste(fire, $('other'))).toEqual([true, true]); // a key event that is no KeyboardEvent is no act of the user's
            keyOn(dispatch, 'keydown', $('other'));
            expect(paste(fire, $('other'))).toEqual([false, false]);
            fire('pointerdown', $('other'), { button: 1 });
            fire('pointerdown', $('other'), { button: 2 });
            fire('contextmenu', $('other'), { button: 2 });
            fire('auxclick', $('other'), { button: 2 });
            expect(paste(fire, $('other'))).toEqual([false, false]);
        });

        it('before any act of the user, and for an inputType the list does not name or admits for nothing, the beforeinput is cancelled', async () => {
            const { fire, $ } = await startView();
            expect(fire('beforeinput', $('other'), { inputType: 'insertText' }).defaultPrevented).toBe(true);
            fire('pointerdown', $('other'));
            expect(fire('beforeinput', $('other'), { inputType: 'insertText' }).defaultPrevented).toBe(false);
            expect(fire('beforeinput', $('other'), { inputType: '' }).defaultPrevented).toBe(false); // WebKit's step of a number field
            for (const inputType of ['formatBold', 'insertLink', 'insertFromElsewhere', 'constructor', '__proto__', 'toString']) {
                expect(fire('beforeinput', $('other'), { inputType }).defaultPrevented, inputType).toBe(true);
            }
        });

        it("a drop is admitted only of a drag the view's own document started, until it ends; a drop from outside is cancelled and makes no control the user's (BD10:EMBEDDER-2)", async () => {
            const { fire, details, $, submit } = await startView();
            const dropOn = (target: Element) => ['dragenter', 'dragover', 'drop'].map(type => fire(type, target).defaultPrevented)
                .concat(fire('beforeinput', target, { inputType: 'insertFromDrop' }).defaultPrevented);
            expect(dropOn($('other'))).toEqual([true, true, true, true]);
            $('other').focus();
            $('other').value = 'HOST-DRAG';
            fire('input', $('other'), { inputType: 'insertFromDrop' });
            // the view's own drag: a trusted dragstart nothing cancelled, until its dragend, or the next press
            fire('pointerdown', $('email'));
            fire('dragstart', $('email'));
            expect(dropOn($('bare'))).toEqual([false, false, false, false]);
            fire('dragend', $('email'));
            expect(dropOn($('bare'))).toEqual([true, true, true, true]);
            fire('dragstart', $('email'));
            fire('pointerdown', $('email'));
            expect(dropOn($('bare'))).toEqual([true, true, true, true]);
            fire('dragstart', $('email'), { isTrusted: false });
            expect(dropOn($('bare'))).toEqual([true, true, true, true]);
            fire('dragstart', $('email'), { defaultPrevented: true });
            expect(dropOn($('bare'))).toEqual([true, true, true, true]);
            submit();
            await until(() => details().some(d => d.type === 'submit'));
            expect($('other').value).toBe('');
            expect(details().map(d => d.type)).toEqual(['submit']);
        });
    });
});
