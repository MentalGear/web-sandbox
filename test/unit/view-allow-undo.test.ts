import { afterEach, describe, expect, it, vi } from 'vitest';
import { cssLoadBound, inSandboxView, isStyleProperty, sanitizeRender, VIEW_INSERTION_KINDS, VIEW_INSERTIONS, VIEW_OPTIONS, VIEW_UNDO_KEYS, VIEW_UNDO_KINDS, viewBudget, viewControlNames, viewInputOutbox } from '@src/lib/in-sandbox-view';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { styleMarkup } from '@src/lib/style-markup';
import { cssReferences, keepsUrl, withKeptReferences } from '@src/lib/css-references';
import { normaliseConfig, NO_HOST_PAGE } from '@src/lib/config-schema';
import { startWith } from './start-app';

/**
 * `allowUndo` (INHERITED_CONTEXT.undoHistory; OR-2026-12-18-undo-opt-out): the view's gate in jsdom. With `false` the view
 * cancels the key of every chord of VIEW_UNDO_KEYS and of a keyboard's Undo and Redo keys, and nothing else, and admits no
 * insertion of a kind of VIEW_UNDO_KINDS; the guest hears each key with its modifiers. With the option on, or left out,
 * neither. Before INIT_VIEW the view holds the safe side. The engines' own undo, the host page's fields and the page's
 * other frames are test/e2e/view-allow-undo.spec.ts.
 */

describe('VIEW_UNDO_KINDS and VIEW_UNDO_KEYS', () => {
    it("are the kinds of the browser's undo history, every inputType of theirs among them, and the view is given them", () => {
        expect([...VIEW_UNDO_KINDS]).toEqual(['history']);
        const history = Object.entries(VIEW_INSERTIONS.inputTypes).filter(([, kind]) => (VIEW_UNDO_KINDS as readonly string[]).includes(kind));
        expect(history.map(([inputType]) => inputType).sort()).toEqual(['historyRedo', 'historyUndo']);
        for (const kind of VIEW_UNDO_KINDS) expect(Object.keys(VIEW_INSERTION_KINDS)).toContain(kind);
        expect(VIEW_OPTIONS.undo).toEqual({ kinds: VIEW_UNDO_KINDS, keys: VIEW_UNDO_KEYS });
    });

    it('each chord is a letter with the command modifier, Control or Command, never both', () => {
        for (const chord of VIEW_UNDO_KEYS.chords) {
            expect(chord.letter).toMatch(/^[a-z]$/);
            expect(chord.ctrl !== chord.meta).toBe(true);
        }
    });
});

describe('the configuration: allowUndo', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    async function element() {
        const { defineWebSandbox } = await import('@src/host');
        defineWebSandbox({ documentUrl: '/sealed-document.html' });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const created = () => {
            const el = document.createElement('web-sandbox') as any;
            document.body.appendChild(el);
            return el;
        };
        const warnings = () => warn.mock.calls.map(call => String(call[0])).filter(message => message.includes('allowUndo'));
        // what the view is told (INIT_VIEW), for an element of its own started with `config`
        const init = (config: Record<string, unknown>) => startWith(created(), config)._strictInit.allowUndo;
        return { created, warnings, init };
    }

    it("the default is the browser's undo: left out, undefined and true alike; false is itself", async () => {
        const { init, warnings } = await element();
        expect([init({}), init({ allowUndo: undefined }), init({ allowUndo: true }), init({ allowUndo: false })]).toEqual([true, true, true, false]);
        expect(normaliseConfig({}, NO_HOST_PAGE).value!.config.allowUndo).toBe(true);
        expect(warnings()).toEqual([]);
    });

    it('any other value is refused by start() with a TypeError, and nothing is started; read leniently, it is false, the safe side', async () => {
        const { created } = await element();
        for (const value of ['false', 0, 1, null, 'yes', {}, []]) {
            const el = created();
            expect(() => startWith(el, { allowUndo: value }), JSON.stringify(value)).toThrow('[Sandbox] start(): allowUndo must be a boolean');
            expect(el.started).toBe(false);
            expect(normaliseConfig({ allowUndo: value }, NO_HOST_PAGE).value!.config.allowUndo).toBe(false);
        }
    });
});

// The view's bootstrap in this document (as test/unit/view-autofill.test.ts runs it), its listeners captured by type and
// called with events made to look trusted; the worker's end of the render port records what the view posts.
describe("the view's gate (inSandboxView, run as stringified)", () => {
    const originalWorker = (globalThis as any).Worker;
    const originalAdd = window.addEventListener;
    afterEach(() => {
        (globalThis as any).Worker = originalWorker;
        window.addEventListener = originalAdd;
        delete (globalThis as any).__sandboxViewRuns;
        document.body.replaceChildren();
    });

    /** The view, a textarea and a div in it; `initView` posts its INIT_VIEW with `fields`, which startView does unless `fields` is null. */
    async function startView(fields: Record<string, unknown> | null) {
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
        const received: any[] = [];
        const initView = async (given: Record<string, unknown>) => {
            const a = new MessageChannel(), b = new MessageChannel();
            window.dispatchEvent(new MessageEvent('message', { data: { type: 'INIT_VIEW', workerSource: 'void 0', viewFiles: [], html: '<textarea id="t"></textarea><div id="d" tabindex="0">d</div>', ...given }, source: window, ports: [a.port1, b.port1] }));
            const render = workers[0]!.transfer[1]!;
            render.onmessage = (event) => received.push(event.data);
            render.postMessage({ type: 'VIEW_STARTED' });
            render.postMessage({ type: 'VIEW_LISTEN', types: ['keydown'] });
            await new Promise(resolve => setTimeout(resolve, 150));
        };
        if (fields !== null) await initView(fields);
        // a trusted KeyboardEvent, as the browser dispatches it, through the view's capture listeners in their order
        const key = (target: Element | null, init: { key: string; code?: string; ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean }) => {
            let defaultPrevented = false;
            const event = Object.create(KeyboardEvent.prototype);
            const fields = {
                isTrusted: true, type: 'keydown', target, key: init.key, code: init.code ?? '', repeat: false, isComposing: false,
                altKey: init.alt === true, ctrlKey: init.ctrl === true, metaKey: init.meta === true, shiftKey: init.shift === true, timeStamp: 1,
                preventDefault() { defaultPrevented = true; },
            };
            for (const [name, value] of Object.entries(fields)) Object.defineProperty(event, name, { value });
            Object.defineProperty(event, 'defaultPrevented', { get: () => defaultPrevented });
            for (const listener of listeners.keydown ?? []) listener(event);
            return defaultPrevented;
        };
        // a trusted beforeinput of `inputType`, whether the view cancelled it
        const beforeinput = (target: Element | null, inputType: string) => {
            const event = { isTrusted: true, type: 'beforeinput', target, inputType, timeStamp: 1, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
            for (const listener of listeners.beforeinput ?? []) listener(event);
            return event.defaultPrevented;
        };
        const details = () => received.filter(m => m.type === 'VIEW_EVENT').flatMap(m => m.details);
        const $ = (id: string) => document.getElementById(id);
        return { key, beforeinput, details, $, initView };
    }
    const until = async (check: () => boolean) => {
        for (let i = 0; i < 300 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
        expect(check()).toBe(true);
    };
    const chordInit = (chord: (typeof VIEW_UNDO_KEYS.chords)[number]) => ({ ctrl: chord.ctrl, meta: chord.meta, shift: chord.shift });

    it('allowUndo false: every chord is cancelled, by its key in either case or its physical code, in a field and on any other element', async () => {
        const { key, $ } = await startView({ allowUndo: false });
        for (const target of [$('t'), $('d'), document.body]) {
            for (const chord of VIEW_UNDO_KEYS.chords) {
                const letter = chord.letter;
                expect(key(target, { key: letter, ...chordInit(chord) }), `${letter} ${JSON.stringify(chord)}`).toBe(true);
                expect(key(target, { key: letter.toUpperCase(), ...chordInit(chord) })).toBe(true);
                // a layout whose key there is no Latin letter (Control+Я): the physical key
                expect(key(target, { key: 'я', code: `Key${letter.toUpperCase()}`, ...chordInit(chord) })).toBe(true);
            }
            for (const value of VIEW_UNDO_KEYS.keys) {
                expect(key(target, { key: value })).toBe(true);
                expect(key(target, { key: value, shift: true })).toBe(true);
            }
        }
    });

    it('allowUndo false: no other key is cancelled: the letters alone, other modifiers, AltGr, Control and Command together, other chords', async () => {
        const { key, $ } = await startView({ allowUndo: false });
        const KEPT = [
            { key: 'z' }, { key: 'Z', shift: true }, { key: 'y' },
            { key: 'z', alt: true, ctrl: true }, { key: 'ż', code: 'KeyZ', alt: true, ctrl: true }, // AltGr on Windows: Control and Alt
            { key: 'z', ctrl: true, meta: true }, { key: 'y', meta: true }, { key: 'y', ctrl: true, shift: true },
            { key: 'a', ctrl: true }, { key: 'v', code: 'KeyV', ctrl: true }, { key: 'x', meta: true }, { key: 'Backspace', alt: true },
            { key: 'Control', ctrl: true }, { key: 'Enter' },
        ];
        for (const init of KEPT) expect(key($('t'), init), JSON.stringify(init)).toBe(false);
    });

    it("allowUndo false: no act admits an undo or redo of a field, the key's included; every other kind still is", async () => {
        const { key, beforeinput, $ } = await startView({ allowUndo: false });
        key($('t'), { key: 'a' });
        expect([beforeinput($('t'), 'historyUndo'), beforeinput($('t'), 'historyRedo')]).toEqual([true, true]);
        expect(beforeinput($('t'), 'insertText')).toBe(false);
        expect(beforeinput($('t'), 'deleteContentBackward')).toBe(false);
    });

    // one view per test: the bootstrap runs once per document
    it('allowUndo true: no key is cancelled, and the key admits an undo or redo', async () => {
        const { key, beforeinput, $ } = await startView({ allowUndo: true });
        for (const chord of VIEW_UNDO_KEYS.chords) expect(key($('t'), { key: chord.letter, ...chordInit(chord) })).toBe(false);
        for (const value of VIEW_UNDO_KEYS.keys) expect(key($('t'), { key: value })).toBe(false);
        expect([beforeinput($('t'), 'historyUndo'), beforeinput($('t'), 'historyRedo')]).toEqual([false, false]);
    });

    // one view per test: the bootstrap runs once per document. The element always sends the stored boolean (the
    // configuration, above), so what the view reads left out is not the option's default but its own safe side.
    it.each([[{}], [{ allowUndo: 'yes' }], [{ allowUndo: 1 }]])('in INIT_VIEW anything but a literal true is false (%o)', async (fields) => {
        const { key } = await startView(fields);
        expect(key(document.body, { key: 'z', ctrl: true })).toBe(true);
    });

    it('before INIT_VIEW the view holds the safe side; INIT_VIEW then sets it', async () => {
        const { key, initView } = await startView(null);
        expect(key(document.body, { key: 'z', ctrl: true })).toBe(true);
        await initView({ allowUndo: true });
        expect(key(document.body, { key: 'z', ctrl: true })).toBe(false);
    });

    it('the guest hears the cancelled key: its keydown, with its key and modifiers', async () => {
        const { key, details, $ } = await startView({ allowUndo: false });
        expect(key($('t'), { key: 'z', ctrl: true })).toBe(true);
        expect(key($('t'), { key: 'Z', meta: true, shift: true })).toBe(true);
        await until(() => details().length === 2);
        expect(details().map(d => [d.type, d.target.id, d.key, d.modifiers])).toEqual([
            ['keydown', 't', 'z', { alt: false, ctrl: true, meta: false, shift: false }],
            ['keydown', 't', 'Z', { alt: false, ctrl: false, meta: true, shift: true }],
        ]);
    });
});
