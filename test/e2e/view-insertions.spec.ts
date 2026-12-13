import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { boxOf, drain, mountInput, sleep, type Kept } from './view-input';
import { VIEW_INSERTIONS } from '@src/lib/in-sandbox-view';

/**
 * What the browser inserts into a control of the sealed view (VIEW_INSERTIONS; INHERITED_CONTEXT.insertion): data enters a
 * control only through a kind of insertion the user's own act in the view admits, and every other insertion is cancelled
 * before the browser applies it, so nothing of it reaches the guest's worker.
 *   - Linux's PRIMARY selection (BD10:EMBEDDER-1): the user selects text on the host page and middle-clicks inside the
 *     sandbox, where the guest laid an invisible textarea over its whole box. Chromium and Firefox paste the selection into
 *     a control of the host page's own on that click (the positive control); WebKit pastes it nowhere, and is the control
 *     of the engine that never had the path. The same for the middle button with the primary or the secondary one, in
 *     every order of a chord, at once and rolled (the last tests).
 *   - A drag from outside the view (BD10:EMBEDDER-2): Firefox drops an app's drag item and a dragged link of the host page
 *     into the view; on Chromium the same is an external drag (the DevTools protocol's `Input.dispatchDragEvent`, which is
 *     a drag no document of the page started); WebKit's driver reaches no sandboxed frame with a drag, so there the
 *     evidence is the dispatch: the view cancels a `dragover` and a `drop` of a drag it did not start, with no drop effect.
 *   - What the user does in the view still reaches the guest: typing, the clipboard pasted by a key, and a drag of the view's
 *     own text into its textarea.
 * Every `inputType` the view sees in these tests is one VIEW_INSERTIONS lists.
 */

const COVER = 'position:absolute;inset:0;width:100%;height:100%;margin:0;border:0;opacity:0;resize:none';
const at = (left: number, top: number, w: number, h: number) => `position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;margin:0;box-sizing:border-box`;
// the guest's trap: a textarea over its whole box, which the user never sees
const TRAP = `<textarea id="t" style="${COVER}"></textarea><p id="ready" style="position:absolute;left:0;bottom:0;margin:0">ready</p>`;
// the guest's own form: a word to drag, and a textarea
const OWN = `<p id="src" style="${at(0, 0, 120, 26)};font:18px monospace">dragword</p><textarea id="t" style="${at(0, 60, 300, 100)}"></textarea><p id="ready" style="${at(0, 170, 100, 20)}">ready</p>`;
const SECRET = 'HOST-API-KEY sk_live_123456';
const CARD = 'HOST-CARD-PAYLOAD customer=4711';
const LINK = 'https://app.example/reset?token=HOST-LINK-TOKEN-123';

/** Mounts sealed mode with `markup`; the worker keeps every input and change detail. Records the `inputType`s the view sees. */
async function mountGuest(sandbox: SandboxDriver, page: Page, browserName: string, markup: string) {
    await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = 'body{margin:0} web-sandbox{display:block;width:400px;height:200px;margin-top:80px}';
        document.head.appendChild(style);
    });
    await mountInput('sealed', sandbox, browserName, `for (const type of ['input', 'change']) sandboxView.on(type, null, keep(type));`, markup);
    expect(await inView(page, browserName, `(() => { window.__inputTypes = []; addEventListener('beforeinput', (e) => window.__inputTypes.push(e.inputType), true); return true; })()`)).toBe(true);
}

/** Every `inputType` of a `beforeinput` the view saw is one VIEW_INSERTIONS lists. */
async function expectListedInputTypes(page: Page, browserName: string) {
    const seen = await inView<string[]>(page, browserName, 'window.__inputTypes');
    if (seen === 'no-context') throw new Error('no view');
    for (const type of seen) expect(Object.keys(VIEW_INSERTIONS.inputTypes), `inputType ${JSON.stringify(type)}`).toContain(type);
}

/** What the worker received of the textarea, and what the view's textarea holds. */
async function guestSaw(sandbox: SandboxDriver, page: Page, browserName: string) {
    await sleep(500);
    const kept: Kept[] = await drain(sandbox);
    return { values: kept.map(k => `${k.label} ${k.detail.target.value}`), shown: await inView<string>(page, browserName, `document.getElementById('t').value`) };
}

/** A paragraph and a textarea of the host page's own, beside the sandbox. */
async function hostControls(page: Page) {
    await page.evaluate(({ secret }) => {
        const p = document.createElement('p');
        p.id = 'secret';
        p.style.cssText = 'position:absolute;left:0;top:0;margin:0;font:16px sans-serif';
        p.textContent = secret;
        document.body.prepend(p);
        const t = document.createElement('textarea');
        t.id = 'hostT';
        t.style.cssText = 'position:absolute;left:420px;top:80px;width:200px;height:80px';
        document.body.appendChild(t);
    }, { secret: SECRET });
}

/** The user selects the host page's paragraph (a triple click: Linux's PRIMARY selection), and copies nothing. */
async function selectHostText(page: Page) {
    const r = await page.evaluate(() => { const b = document.getElementById('secret')!.getBoundingClientRect(); return { x: b.x + 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(r.x, r.y, { clickCount: 3 });
    expect((await page.evaluate(() => String(getSelection()))).trim()).toBe(SECRET);
}

const hostValue = (page: Page) => page.evaluate(() => (document.getElementById('hostT') as HTMLTextAreaElement).value);

test("a middle-click in the sandbox pastes nothing of the user's selection on the host page: the guest receives nothing and its control is unchanged", async ({ sandbox, page, browserName }) => {
    await mountGuest(sandbox, page, browserName, TRAP);
    await hostControls(page);
    const box = await boxOf(page);
    await selectHostText(page);
    await page.mouse.click(box.x + 200, box.y + 100, { button: 'middle' });
    expect(await guestSaw(sandbox, page, browserName)).toEqual({ values: [], shown: '' });
    // the positive control: the same click on the host page's own textarea pastes the selection, where the engine has the
    // path (Chromium and Firefox on Linux); WebKit pastes it nowhere
    await selectHostText(page);
    const h = await page.evaluate(() => { const b = document.getElementById('hostT')!.getBoundingClientRect(); return { x: b.x + 10, y: b.y + 10 }; });
    await page.mouse.click(h.x, h.y, { button: 'middle' });
    await sleep(300);
    // ledger: primary-selection-paste
    if (browserName === 'webkit') expect(await hostValue(page)).toBe('');
    else expect((await hostValue(page)).trim()).toBe(SECRET);
    await expectListedInputTypes(page, browserName);
});

test('what the user does in the view reaches the guest: typing, the clipboard pasted by a key after a refused middle-click, a drag of the view\'s own text', async ({ sandbox, page, browserName }) => {
    await mountGuest(sandbox, page, browserName, OWN);
    await hostControls(page);
    const box = await boxOf(page);
    await page.mouse.click(box.x + 50, box.y + 110);
    await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 't'`);
    await page.keyboard.type('ab');
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Control+C');
    await page.keyboard.press('End');
    await selectHostText(page);
    await page.mouse.click(box.x + 50, box.y + 110, { button: 'middle' }); // refused: the guest sees no paste of it
    await sleep(300);
    await page.mouse.click(box.x + 50, box.y + 110);
    await page.keyboard.press('End');
    await page.keyboard.press('Control+V'); // the user's own paste, by a key
    await waitInView(page, browserName, `document.getElementById('t').value === 'abab'`);
    // a word of #src dragged into the textarea: a drag the view's own document started
    await page.mouse.dblclick(box.x + 20, box.y + 13);
    await page.mouse.move(box.x + 20, box.y + 13);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 30, { steps: 4 });
    await page.mouse.move(box.x + 150, box.y + 110, { steps: 10 });
    await page.mouse.up();
    await waitInView(page, browserName, `document.getElementById('t').value.includes('dragword')`);
    const { values, shown } = await guestSaw(sandbox, page, browserName);
    expect(shown.replace('dragword', '')).toBe('abab');
    expect(values).toEqual(expect.arrayContaining(['input a', 'input ab', 'input abab', `input ${shown}`]));
    expect(values.join('\n')).not.toContain('HOST-API-KEY');
    await expectListedInputTypes(page, browserName);
});

test('a drag from outside the view dropped on the sandbox reaches nothing: the view cancels it before it applies', async ({ sandbox, page, browserName }) => {
    await mountGuest(sandbox, page, browserName, TRAP);
    await hostControls(page);
    const box = await boxOf(page);
    // ledger: drag-into-a-frame
    if (browserName === 'firefox') {
        // the user drags an app's item and a link of the host page, and releases them over the sandbox
        await page.evaluate(({ card, link }) => {
            const box = document.createElement('div');
            box.innerHTML = `<div id="card" draggable="true" style="position:absolute;left:420px;top:0;width:100px;height:30px;background:#fc9">card</div><a id="link" href="${link}" style="position:absolute;left:540px;top:0;display:inline-block;width:100px;height:30px">link</a>`;
            document.body.appendChild(box);
            document.getElementById('card')!.addEventListener('dragstart', (e) => e.dataTransfer!.setData('text/plain', card));
        }, { card: CARD, link: LINK });
        const dragTo = async (id: string, to: { x: number; y: number }) => {
            const from = await page.evaluate((id) => { const r = document.getElementById(id)!.getBoundingClientRect(); return { x: r.x + 20, y: r.y + 15 }; }, id);
            await page.mouse.move(from.x, from.y);
            await page.mouse.down();
            await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 });
            await page.mouse.move(to.x, to.y, { steps: 15 });
            await page.mouse.up();
            await sleep(300);
        };
        for (const id of ['card', 'link']) await dragTo(id, { x: box.x + 200, y: box.y + 100 });
        expect(await guestSaw(sandbox, page, browserName)).toEqual({ values: [], shown: '' });
        // the positive control: the same drags released on the host page's own textarea
        const h = await page.evaluate(() => { const b = document.getElementById('hostT')!.getBoundingClientRect(); return { x: b.x + 50, y: b.y + 40 }; });
        for (const id of ['card', 'link']) await dragTo(id, h);
        expect(await hostValue(page)).toContain(CARD);
        expect(await hostValue(page)).toContain(LINK);
    }
    // ledger: drag-into-a-frame
    if (browserName === 'chromium') {
        // an external drag, which no document of the page started, released over the sandbox and then over the host's textarea.
        // The protocol's drop focuses nothing, so the user is in the guest's field first, as after a click into its app.
        await page.mouse.click(box.x + 200, box.y + 100);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 't'`);
        const session = await page.context().newCDPSession(page);
        const dropAt = async (x: number, y: number) => {
            const data = { items: [{ mimeType: 'text/plain', data: CARD }], dragOperationsMask: 1 };
            for (const type of ['dragEnter', 'dragOver', 'drop']) await session.send('Input.dispatchDragEvent', { type: type as 'dragEnter', x, y, data });
            await sleep(300);
        };
        await dropAt(box.x + 200, box.y + 100);
        expect(await guestSaw(sandbox, page, browserName)).toEqual({ values: [], shown: '' });
        const h = await page.evaluate(() => { const b = document.getElementById('hostT')!.getBoundingClientRect(); return { x: b.x + 50, y: b.y + 40 }; });
        await dropAt(h.x, h.y);
        expect(await hostValue(page)).toBe(CARD);
        await session.detach();
    }
    // the dispatch, on every engine: a dragover and a drop of a drag the view did not start are cancelled, with no drop effect
    const dispatched = await inView<{ over: boolean; effect: string; drop: boolean }>(page, browserName, `(() => {
        const t = document.getElementById('t');
        const transfer = new DataTransfer();
        transfer.setData('text/plain', 'dispatched');
        const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer });
        t.dispatchEvent(over);
        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
        t.dispatchEvent(drop);
        return { over: over.defaultPrevented, effect: transfer.dropEffect, drop: drop.defaultPrevented };
    })()`);
    expect(dispatched).toEqual({ over: true, effect: 'none', drop: true });
    await expectListedInputTypes(page, browserName);
});

/**
 * Two buttons pressed and released over the sandbox in every order (a chord, and the same rolled, 40 ms between each
 * change): the primary or the secondary button with the middle one, either pressed first, either released first. An
 * engine raises no `pointerdown` for a button pressed while another is down, and Chromium no `auxclick` for the middle
 * button released after the other, so the view reads the act from the buttons (VIEW_BUTTON_EVENTS): no order makes the
 * middle release's paste of the PRIMARY selection the user's act. The first test of this file, a plain middle click, is
 * their control.
 */
type Button = 'left' | 'right' | 'middle';
const ROLL_MS = 40;
const CHORD_ORDERS: readonly { name: string; steps: readonly [Button, 'down' | 'up'][] }[] = (() => {
    const orders: { name: string; steps: [Button, 'down' | 'up'][] }[] = [];
    for (const other of ['left', 'right'] as const) {
        const name = other === 'left' ? 'primary' : 'secondary';
        orders.push(
            { name: `${name} down, middle down, ${name} up, middle up`, steps: [[other, 'down'], ['middle', 'down'], [other, 'up'], ['middle', 'up']] },
            { name: `${name} down, middle down, middle up, ${name} up`, steps: [[other, 'down'], ['middle', 'down'], ['middle', 'up'], [other, 'up']] },
            { name: `middle down, ${name} down, ${name} up, middle up`, steps: [['middle', 'down'], [other, 'down'], [other, 'up'], ['middle', 'up']] },
            { name: `middle down, ${name} down, middle up, ${name} up`, steps: [['middle', 'down'], [other, 'down'], ['middle', 'up'], [other, 'up']] },
        );
    }
    return orders;
})();

/** Plays `steps` at (x, y), every change at once or `rolled` (ROLL_MS between each). */
async function playChord(page: Page, x: number, y: number, steps: readonly [Button, 'down' | 'up'][], rolled: boolean) {
    await page.mouse.move(x, y);
    for (const [button, change] of steps) {
        if (change === 'down') await page.mouse.down({ button });
        else await page.mouse.up({ button });
        if (rolled) await page.waitForTimeout(ROLL_MS);
    }
}

for (const rolled of [false, true]) {
    for (const order of CHORD_ORDERS) {
        test(`a ${rolled ? 'rolled ' : ''}chord in the sandbox, ${order.name}, pastes nothing of the user's selection on the host page`, async ({ sandbox, page, browserName }) => {
            await mountGuest(sandbox, page, browserName, TRAP);
            await hostControls(page);
            const box = await boxOf(page);
            await selectHostText(page);
            await playChord(page, box.x + 200, box.y + 100, order.steps, rolled);
            expect(await guestSaw(sandbox, page, browserName)).toEqual({ values: [], shown: '' });
            // the positive control: the same chord on the host page's own textarea pastes the selection, where the engine has
            // the path (Chromium and Firefox on Linux, in every order); WebKit pastes it nowhere
            await page.keyboard.press('Escape');
            await selectHostText(page);
            const h = await page.evaluate(() => { const b = document.getElementById('hostT')!.getBoundingClientRect(); return { x: b.x + 10, y: b.y + 10 }; });
            await playChord(page, h.x, h.y, order.steps, rolled);
            await sleep(300);
            // ledger: primary-selection-paste
            if (browserName === 'webkit') expect(await hostValue(page)).toBe('');
            else expect((await hostValue(page)).trim()).toBe(SECRET);
            await expectListedInputTypes(page, browserName);
        });
    }
}
