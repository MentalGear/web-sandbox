import { describe, expect, it } from 'vitest';
import { inSandboxView, RENDER_ATTRIBUTES, VIEW_BUTTON_EVENTS, VIEW_INSERTION_ACTS, VIEW_INSERTION_KINDS, VIEW_INSERTIONS, VIEW_OPTIONS } from '@src/lib/in-sandbox-view';
import { SEALED_WORKER_GLOBALS } from '@src/lib/worker-globals';

/**
 * The insertions the view admits (VIEW_INSERTIONS; INHERITED_CONTEXT.insertion; BD10:EMBEDDER-1, BD10:EMBEDDER-2), held to
 * their domain: every kind of insertion the view can see is classified, by the user's act in the view that admits it, and
 * nothing else is on the list; and the events whose button state decides the act (VIEW_BUTTON_EVENTS), held to theirs. The view's handling of each, in jsdom, is test/unit/view-autofill.test.ts ("the insertions
 * the view admits"); the engines' own events are test/e2e/view-insertions.spec.ts.
 */

/**
 * The `inputType` registry of Input Events Level 2 (W3C, "Interface InputEvent", the inputType values): every kind of
 * insertion an engine names in a `beforeinput` and its `input`.
 */
const INPUT_EVENTS_REGISTRY = [
    'insertText', 'insertReplacementText', 'insertLineBreak', 'insertParagraph', 'insertOrderedList', 'insertUnorderedList',
    'insertHorizontalRule', 'insertFromYank', 'insertFromDrop', 'insertFromPaste', 'insertFromPasteAsQuotation', 'insertTranspose',
    'insertCompositionText', 'insertLink', 'deleteWordBackward', 'deleteWordForward', 'deleteSoftLineBackward',
    'deleteSoftLineForward', 'deleteEntireSoftLine', 'deleteHardLineBackward', 'deleteHardLineForward', 'deleteByDrag',
    'deleteByCut', 'deleteContent', 'deleteContentBackward', 'deleteContentForward', 'historyUndo', 'historyRedo', 'formatBold',
    'formatItalic', 'formatUnderline', 'formatStrikeThrough', 'formatSuperscript', 'formatSubscript', 'formatJustifyFull',
    'formatJustifyCenter', 'formatJustifyRight', 'formatJustifyLeft', 'formatIndent', 'formatOutdent', 'formatRemove',
    'formatSetBlockTextDirection', 'formatSetInlineTextDirection', 'formatBackColor', 'formatFontColor', 'formatFontName',
    'deleteCompositionText', 'insertFromComposition',
];
/** The `inputType` an engine gives when it names no kind: InputEvent's default, which WebKit gives a number field's step. */
const UNNAMED_INPUT_TYPE = '';
/** The events of the clipboard (Clipboard API) and of drag-and-drop (HTML), each a step before an insertion into the view or not. */
const BEFORE_AN_INSERTION = { paste: true, dragenter: true, dragover: true, drop: true, copy: false, cut: false, drag: false, dragstart: false, dragend: false, dragleave: false };

/**
 * Every event of UI Events and Pointer Events whose interface is MouseEvent or PointerEvent, and whether its `button` can
 * report a button pressed or released: a press or release of a second button while another is down is a `pointermove`
 * (a chorded button change) and its button's `mousedown` or `mouseup`; the others report no change (`button` is 0 or -1).
 */
const BUTTON_CHANGE_DOMAIN = {
    pointerdown: true, pointermove: true, pointerup: true, mousedown: true, mouseup: true, click: true, auxclick: true, dblclick: true, contextmenu: true,
    pointerrawupdate: false, pointercancel: false, pointerover: false, pointerout: false, pointerenter: false, pointerleave: false,
    gotpointercapture: false, lostpointercapture: false, mousemove: false, mouseover: false, mouseout: false, mouseenter: false, mouseleave: false,
};

const inputTypes = VIEW_INSERTIONS.inputTypes as Readonly<Record<string, string>>;
const events = VIEW_INSERTIONS.events as Readonly<Record<string, string>>;
const kinds = VIEW_INSERTION_KINDS as Readonly<Record<string, readonly string[]>>;

describe('VIEW_INSERTIONS', () => {
    it('classifies every inputType of the registry, and the unnamed one, and nothing else', () => {
        const domain = [...INPUT_EVENTS_REGISTRY, UNNAMED_INPUT_TYPE];
        expect(new Set(domain).size).toBe(domain.length);
        expect(Object.keys(inputTypes).sort()).toEqual([...domain].sort());
    });

    it('lists the events of the clipboard and of drag-and-drop that come before an insertion into the view, and only those', () => {
        const before = Object.keys(BEFORE_AN_INSERTION).filter(type => BEFORE_AN_INSERTION[type as keyof typeof BEFORE_AN_INSERTION]);
        expect(Object.keys(events).sort()).toEqual(before.sort());
    });

    it('gives each a kind of VIEW_INSERTION_KINDS, uses every kind, and admits each kind only by acts of VIEW_INSERTION_ACTS', () => {
        const used = new Set([...Object.values(inputTypes), ...Object.values(events)]);
        expect([...used].sort()).toEqual(Object.keys(kinds).sort());
        for (const [kind, acts] of Object.entries(kinds)) {
            for (const act of acts) expect(VIEW_INSERTION_ACTS as readonly string[], kind).toContain(act);
            expect(new Set(acts).size, kind).toBe(acts.length);
        }
    });

    it("admits a drop, and the deletion a move makes at its source, only by a drag the view's own document started, and that drag nothing else", () => {
        const byDrag = Object.entries(kinds).filter(([, acts]) => acts.includes('drag')).map(([kind]) => kind);
        expect(byDrag).toEqual(['drag']);
        expect(kinds.drag).toEqual(['drag']);
        const dragged = [...Object.entries(inputTypes), ...Object.entries(events)].filter(([, kind]) => kind === 'drag').map(([name]) => name);
        expect(dragged.sort()).toEqual(['deleteByDrag', 'dragenter', 'dragover', 'drop', 'insertFromDrop']);
    });

    it('admits the clipboard by the user\'s deliberate acts only: a key, a primary press or the context menu', () => {
        expect([...kinds.clipboard!].sort()).toEqual(['key', 'menu', 'press']);
        const clipboard = [...Object.entries(inputTypes), ...Object.entries(events)].filter(([, kind]) => kind === 'clipboard').map(([name]) => name);
        expect(clipboard.sort()).toEqual(['deleteByCut', 'insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromYank', 'paste']);
    });

    it('admits nothing a contenteditable alone takes (rich-text structure and formatting): the renderer keeps none', () => {
        expect(kinds.none).toEqual([]);
        expect(JSON.stringify(RENDER_ATTRIBUTES)).not.toContain('contenteditable');
        for (const [type, kind] of Object.entries(inputTypes)) {
            if (/^format|^insert(OrderedList|UnorderedList|HorizontalRule|Link)$/.test(type)) expect(kind, type).toBe('none');
        }
    });

    it('reads the button state of every pointer and mouse event that can report a button pressed or released, and of no other', () => {
        const changes = Object.keys(BUTTON_CHANGE_DOMAIN).filter(type => BUTTON_CHANGE_DOMAIN[type as keyof typeof BUTTON_CHANGE_DOMAIN]);
        expect([...VIEW_BUTTON_EVENTS].sort()).toEqual(changes.sort());
    });

    it("no undo or redo is the guest's to start (INHERITED_CONTEXT.undoHistory): the view runs no edit command, and the sealed worker has no document", () => {
        expect(inSandboxView.toString()).not.toMatch(/execCommand/);
        expect(SEALED_WORKER_GLOBALS as readonly string[]).not.toContain('document');
    });

    it('the view is given them', () => {
        expect(VIEW_OPTIONS.buttonEvents).toBe(VIEW_BUTTON_EVENTS);
        expect(VIEW_OPTIONS.insertions).toBe(VIEW_INSERTIONS);
        expect(VIEW_OPTIONS.insertionKinds).toBe(VIEW_INSERTION_KINDS);
    });
});
