import type { Frame, Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { boxOf, drain, sleep, type Kept } from './view-input';
import { UNDO_HISTORY_FACTS } from '@src/lib/engine-ledger';
import { VIEW_UNDO_KEYS } from '@src/lib/in-sandbox-view';

/**
 * `allowUndo: false` (INHERITED_CONTEXT.undoHistory; OR-2026-12-18-undo-opt-out; BD14:EMBEDDER-2, BD15:DOCS-2): the view
 * cancels the browser's undo and redo keys (VIEW_UNDO_KEYS) and admits no undo or redo of its fields, so on WebKit, whose
 * one undo history spans the page, the user's Undo or Redo in a field of the guest's reaches neither the host page's
 * fields nor the page's other frames, same-origin or not; and the guest hears every key, with its modifiers, so it can
 * undo its own way. With the option left out the browser's undo stays (OR-2026-12-13-undo-history), and on WebKit it
 * walks the page's history newest edit first, into the other frames too: the residual `userUndo`, recorded here as the
 * control. Measured with the Linux builds; Safari on macOS and iOS is not measured.
 */

const FIELD = 'position:absolute;left:10px;top:10px;width:300px;height:60px;margin:0';
// the guest's field, and an element that takes the focus and is no field
const GUEST = `<textarea id="t" style="${FIELD}"></textarea><div id="b" tabindex="0" style="position:absolute;left:10px;top:90px;width:100px;height:30px">b</div><p id="ready" style="position:absolute;left:0;bottom:0;margin:0">ready</p>`;
const FRAME_FIELD = '<!doctype html><body style="margin:0"><input id="f" style="position:absolute;left:5px;top:5px;width:150px;height:30px">';
// the page's other frames: one of the page's origin, one of an opaque origin (a data: URL), each with a field
const FRAMES = {
    same: { left: 230, attribute: 'srcdoc', value: FRAME_FIELD },
    cross: { left: 420, attribute: 'src', value: `data:text/html,${encodeURIComponent(FRAME_FIELD)}` },
} as const;
const UNDO = 'Control+z';
const REDO_KEYS = ['Control+Shift+z', 'Control+y'];

/** Playwright's name for a chord of VIEW_UNDO_KEYS. */
const chordKeys = (chord: (typeof VIEW_UNDO_KEYS.chords)[number]) => `${chord.ctrl ? 'Control+' : ''}${chord.meta ? 'Meta+' : ''}${chord.shift ? 'Shift+' : ''}${chord.letter}`;

/**
 * The guest: a textarea, and an element that takes the focus. It keeps every `keydown` and `input` it hears; with `ownUndo` it also undoes its
 * own way, as docs/API.md#warning-undo-history sketches: the textarea's values as the user entered them, and on the
 * Undo chord the one before, by `set(id, { value })`.
 */
function guestSource(ownUndo: boolean) {
    return `
        const kept = [];
        const keep = (label) => (detail) => { kept.push({ label, detail }); };
        bridge.expose('take', () => kept.splice(0));
        sandboxView.render(${JSON.stringify(GUEST)});
        const values = [''];
        sandboxView.on('input', 't', (detail) => { kept.push({ label: 'input', detail }); values.push(detail.target.value); });
        sandboxView.on('keydown', null, (detail) => {
            kept.push({ label: 'keydown', detail });
            const { ctrl, meta, shift, alt } = detail.modifiers;
            const undo = (ctrl || meta) && !alt && !shift && detail.key.toLowerCase() === 'z';
            if (!${ownUndo} || !undo || detail.target.id !== 't' || values.length < 2) return;
            values.pop();
            sandboxView.set('t', { value: values[values.length - 1] });
        });
    `;
}

/** The host page's field and the two frames, and a sealed sandbox below them with `grants`. */
async function setup(sandbox: SandboxDriver, page: Page, browserName: string, grants: { allowUndo?: boolean }, ownUndo = false) {
    await page.evaluate((frames) => {
        const style = document.createElement('style');
        style.textContent = 'body{margin:0} web-sandbox{display:block;width:400px;height:200px;margin-top:120px}';
        document.head.appendChild(style);
        const input = document.createElement('input');
        input.id = 'hostI';
        input.style.cssText = 'position:absolute;left:10px;top:10px;width:200px;height:30px';
        document.body.appendChild(input);
        for (const [name, frame] of Object.entries(frames)) {
            const iframe = document.createElement('iframe');
            iframe.name = name;
            iframe.style.cssText = `position:absolute;left:${frame.left}px;top:10px;width:170px;height:50px;border:0`;
            iframe.setAttribute(frame.attribute, frame.value);
            document.body.appendChild(iframe);
        }
    }, FRAMES);
    for (const name of Object.keys(FRAMES)) await expect.poll(() => frameOf(page, name)?.evaluate(() => !!document.getElementById('f')).catch(() => false) ?? false).toBe(true);
    await sandbox.registerFiles({ 'main.js': guestSource(ownUndo) });
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', ...grants })).toBe('ready');
    await waitInView(page, browserName, `!!document.getElementById('ready')`);
}

const frameOf = (page: Page, name: string): Frame | null => page.frame({ name });
const frameValue = async (page: Page, name: string) => frameOf(page, name)!.evaluate(() => (document.getElementById('f') as HTMLInputElement).value);
/** What the host page's field and the two frames' fields hold, in that order. */
const outside = async (page: Page) => [await page.evaluate(() => (document.getElementById('hostI') as HTMLInputElement).value), await frameValue(page, 'same'), await frameValue(page, 'cross')];
const guestField = (page: Page, browserName: string) => inView<string>(page, browserName, `document.getElementById('t').value`);

/** The user types into the host page's field, then each frame's: the page's history holds them oldest first. */
async function typeOutside(page: Page) {
    await page.mouse.click(30, 20);
    await page.keyboard.type('amount 100');
    await page.mouse.click(FRAMES.same.left + 20, 25);
    await page.keyboard.type('4242 4242');
    await page.mouse.click(FRAMES.cross.left + 20, 25);
    await page.keyboard.type('to: alice');
    expect(await outside(page)).toEqual(TYPED);
}
const TYPED = ['amount 100', '4242 4242', 'to: alice'];

async function intoGuest(page: Page, browserName: string, id = 't') {
    const box = await boxOf(page);
    await page.mouse.click(box.x + 50, box.y + (id === 't' ? 30 : 100));
    await waitInView(page, browserName, `document.activeElement && document.activeElement.id === ${JSON.stringify(id)}`);
}
async function typeInGuest(page: Page, browserName: string) {
    await intoGuest(page, browserName);
    await page.keyboard.type('note');
    await waitInView(page, browserName, `document.getElementById('t').value === 'note'`);
}
/** The user's key, and what the fields outside the view and the guest's field hold after it. */
async function press(page: Page, browserName: string, keys: string) {
    await page.keyboard.press(keys);
    await sleep(150);
    return { outside: await outside(page), guest: await guestField(page, browserName) };
}
// a letter's key in either case: with Shift held, engines differ in which they give
const keydowns = (kept: Kept[]) => kept.filter(k => k.label === 'keydown').map(k => ({ key: k.detail.key.length === 1 ? k.detail.key.toLowerCase() : k.detail.key, id: k.detail.target.id, modifiers: k.detail.modifiers }));
const modifiersOf = (chord: { ctrl: boolean; meta: boolean; shift: boolean }) => ({ alt: false, ctrl: chord.ctrl, meta: chord.meta, shift: chord.shift });

test.describe('allowUndo: false', () => {
    test("every undo and redo key in the guest's field changes no field of the host page or of its other frames, nor the guest's, and the guest hears each key with its modifiers", async ({ sandbox, page, browserName }) => {
        await setup(sandbox, page, browserName, { allowUndo: false });
        await typeOutside(page);
        await typeInGuest(page, browserName);
        await drain(sandbox);
        const steps = [];
        for (const chord of VIEW_UNDO_KEYS.chords) {
            for (let i = 0; i < 2; i++) steps.push(await press(page, browserName, chordKeys(chord)));
        }
        for (const step of steps) expect(step).toEqual({ outside: TYPED, guest: 'note' });
        const heard = keydowns(await drain(sandbox));
        const expected = VIEW_UNDO_KEYS.chords.flatMap(chord => {
            const one = { key: chord.letter, id: 't', modifiers: modifiersOf(chord) };
            return [one, one];
        });
        // the modifier keys' own keydowns come first; the guest hears the chord's as any key
        expect(heard.filter(k => k.key.length === 1)).toEqual(expected);
    });

    test("an undo or redo key with the focus on another of the guest's elements changes nothing outside the view either", async ({ sandbox, page, browserName }) => {
        await setup(sandbox, page, browserName, { allowUndo: false });
        await typeOutside(page);
        await typeInGuest(page, browserName);
        await intoGuest(page, browserName, 'b');
        for (const keys of [UNDO, UNDO, ...REDO_KEYS]) expect(await press(page, browserName, keys)).toEqual({ outside: TYPED, guest: 'note' });
    });

    test('the guest undoes its own way: its keydown handler sets the value it kept before', async ({ sandbox, page, browserName }) => {
        await setup(sandbox, page, browserName, { allowUndo: false }, true);
        await typeOutside(page);
        await typeInGuest(page, browserName);
        await drain(sandbox);
        const steps = [];
        for (let i = 0; i < 5; i++) {
            await page.keyboard.press(UNDO);
            await sleep(200);
            steps.push({ outside: await outside(page), guest: await guestField(page, browserName) });
        }
        expect(steps).toEqual(['not', 'no', 'n', '', ''].map(guest => ({ outside: TYPED, guest })));
    });
});

test.describe('allowUndo left out: the browser\'s undo (the residual userUndo)', () => {
    // ledger: undo-history-scope
    test("the user's Undo in the guest's field walks the frame's history, or on WebKit the page's, newest edit first, into the page's other frames", async ({ sandbox, page, browserName }) => {
        const facts = UNDO_HISTORY_FACTS[browserName as keyof typeof UNDO_HISTORY_FACTS];
        await setup(sandbox, page, browserName, {});
        await typeOutside(page);
        await typeInGuest(page, browserName);
        await drain(sandbox);
        const steps = [];
        for (let i = 0; i < 4; i++) steps.push(await press(page, browserName, UNDO));
        if (facts.historyIsThePage) {
            expect(steps).toEqual([
                { outside: TYPED, guest: '' },
                { outside: ['amount 100', '4242 4242', ''], guest: '' },
                { outside: ['amount 100', '', ''], guest: '' },
                { outside: ['', '', ''], guest: '' },
            ]);
        } else {
            for (const step of steps) expect(step).toEqual({ outside: TYPED, guest: '' });
        }
        // the guest hears the key as with the option, with its modifiers
        expect(keydowns(await drain(sandbox)).filter(k => k.key === 'z')).toEqual(Array(4).fill({ key: 'z', id: 't', modifiers: { alt: false, ctrl: true, meta: false, shift: false } }));
    });

    // ledger: undo-history-scope
    test('on WebKit the newest edit of the page is undone first, whichever field it is in', async ({ sandbox, page, browserName }) => {
        const facts = UNDO_HISTORY_FACTS[browserName as keyof typeof UNDO_HISTORY_FACTS];
        await setup(sandbox, page, browserName, {});
        await typeInGuest(page, browserName);
        await page.mouse.click(30, 20);
        await page.keyboard.type('amount 100');
        await intoGuest(page, browserName);
        const first = await press(page, browserName, UNDO);
        expect(first).toEqual(facts.historyIsThePage ? { outside: ['', '', ''], guest: 'note' } : { outside: ['amount 100', '', ''], guest: '' });
    });
});
