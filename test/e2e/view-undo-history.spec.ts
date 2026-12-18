import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { boxOf, drain, mountInput, sleep, type Kept } from './view-input';
import { UNDO_HISTORY_FACTS } from '@src/lib/engine-ledger';

/**
 * The browser's undo history (INHERITED_CONTEXT.undoHistory; BD14:EMBEDDER-2, OR-2026-12-13-undo-history): documented, not
 * handled. This spec records what each engine does with the user's own undo and redo keys in a field of the sealed view,
 * against the cells of UNDO_HISTORY_FACTS (the ledger row `undo-history-scope`), so a change in an engine fails it:
 *   - WebKit keeps one undo history for the page, so the user's Undo or Redo in the guest's field, once their own edits
 *     there are undone, undoes or redoes their typing in the host page's fields, with trusted `beforeinput` and `input`
 *     (`historyUndo`, `historyRedo`) there; Chromium and Firefox keep the history within the frame;
 *   - on every engine the user's undo in the guest's field undoes their typing there, and the guest receives it;
 *   - the embedder's measure: the host page cancels `beforeinput` of the two kinds on its own fields while the element has
 *     the focus, and keeps them on every engine.
 * Measured with the Linux builds' keys (Control+Z, Control+Shift+Z, Control+Y); Safari on macOS and iOS is not measured.
 */

const FIELD = 'position:absolute;left:10px;top:10px;width:300px;height:60px;margin:0';
const GUEST = `<textarea id="t" style="${FIELD}"></textarea><p id="ready" style="position:absolute;left:0;bottom:0;margin:0">ready</p>`;
const UNDO = 'Control+z';
const REDO_KEYS = ['Control+Shift+z', 'Control+y'];

/** The host page's two fields, recording the history events they hear, and a sealed sandbox whose worker keeps its textarea's input details. */
async function setup(sandbox: SandboxDriver, page: Page, browserName: string) {
    await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = 'body{margin:0} web-sandbox{display:block;width:400px;height:200px;margin-top:120px}';
        document.head.appendChild(style);
        const input = document.createElement('input');
        input.id = 'hostI';
        input.style.cssText = 'position:absolute;left:10px;top:10px;width:200px;height:30px';
        document.body.appendChild(input);
        const textarea = document.createElement('textarea');
        textarea.id = 'hostT';
        textarea.style.cssText = 'position:absolute;left:420px;top:10px;width:200px;height:80px';
        document.body.appendChild(textarea);
        const heard: string[] = [];
        (window as unknown as { heard: string[] }).heard = heard;
        for (const type of ['beforeinput', 'input']) {
            addEventListener(type, (event) => {
                const inputType = (event as InputEvent).inputType;
                if (inputType.startsWith('history')) heard.push(`${type} ${inputType} ${(event.target as Element).id} ${event.isTrusted}`);
            }, true);
        }
    });
    await mountInput('sealed', sandbox, browserName, `sandboxView.on('input', null, keep('input'));`, GUEST);
}

const hostValues = (page: Page) => page.evaluate(() => [(document.getElementById('hostI') as HTMLInputElement).value, (document.getElementById('hostT') as HTMLTextAreaElement).value]);
const hostHeard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard.splice(0));
const clickOn = async (page: Page, id: string) => {
    const at = await page.evaluate((id) => { const b = document.getElementById(id)!.getBoundingClientRect(); return { x: b.x + 10, y: b.y + 10 }; }, id);
    await page.mouse.click(at.x, at.y);
};
async function typeOnHost(page: Page) {
    await clickOn(page, 'hostI');
    await page.keyboard.type('amount 100');
    await clickOn(page, 'hostT');
    await page.keyboard.type('to: alice');
}
async function intoGuest(page: Page, browserName: string) {
    const box = await boxOf(page);
    await page.mouse.click(box.x + 50, box.y + 30);
    await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 't'`);
}
const guestField = (page: Page, browserName: string) => inView<string>(page, browserName, `document.getElementById('t').value`);
/** The user's key, and what the host page's fields and the guest's field hold after it. */
async function press(page: Page, browserName: string, keys: string) {
    await page.keyboard.press(keys);
    await sleep(150);
    return { host: await hostValues(page), guest: await guestField(page, browserName) };
}

// ledger: undo-history-scope
test("the user's Undo in the guest's field: their own typing there, then, where the history is the page's, their typing on the host page", async ({ sandbox, page, browserName }) => {
    const facts = UNDO_HISTORY_FACTS[browserName as keyof typeof UNDO_HISTORY_FACTS];
    await setup(sandbox, page, browserName);
    await typeOnHost(page);
    await intoGuest(page, browserName);
    await page.keyboard.type('note');
    await waitInView(page, browserName, `document.getElementById('t').value === 'note'`);
    await hostHeard(page);
    const steps = [];
    for (let i = 0; i < 3; i++) steps.push(await press(page, browserName, UNDO));
    const heard = await hostHeard(page);
    const typed = { host: ['amount 100', 'to: alice'], guest: '' };
    if (facts.historyIsThePage) {
        expect(steps).toEqual([typed, { host: ['amount 100', ''], guest: '' }, { host: ['', ''], guest: '' }]);
        expect(heard).toEqual(['beforeinput historyUndo hostT true', 'input historyUndo hostT true', 'beforeinput historyUndo hostI true', 'input historyUndo hostI true']);
    } else {
        expect(steps).toEqual([typed, typed, typed]);
        expect(heard).toEqual([]);
    }
    // on every engine the user's undo of their own typing in the guest's field reaches the guest, as typing does
    const kept: Kept[] = await drain(sandbox);
    expect(kept.map(k => k.detail.target.value)).toEqual(['n', 'no', 'not', 'note', '']);
});

for (const keys of REDO_KEYS) {
    // ledger: undo-history-scope
    test(`the user's Redo (${keys}) in the guest's field redoes, where the history is the page's, the typing they undid on the host page`, async ({ sandbox, page, browserName }) => {
        const facts = UNDO_HISTORY_FACTS[browserName as keyof typeof UNDO_HISTORY_FACTS];
        await setup(sandbox, page, browserName);
        await typeOnHost(page);
        await page.keyboard.press(UNDO); // in the host page's textarea
        await sleep(150);
        expect(await hostValues(page)).toEqual(['amount 100', '']);
        await intoGuest(page, browserName);
        await hostHeard(page);
        const after = await press(page, browserName, keys);
        const heard = await hostHeard(page);
        if (facts.historyIsThePage) {
            expect(after).toEqual({ host: ['amount 100', 'to: alice'], guest: '' });
            expect(heard).toEqual(['beforeinput historyRedo hostT true', 'input historyRedo hostT true']);
        } else {
            expect(after).toEqual({ host: ['amount 100', ''], guest: '' });
            expect(heard).toEqual([]);
        }
    });
}

test("the embedder's measure: the host page cancels an undo or redo of its own fields while the element has the focus, and keeps them on every engine", async ({ sandbox, page, browserName }) => {
    await setup(sandbox, page, browserName);
    await page.evaluate(() => {
        addEventListener('beforeinput', (event) => {
            const history = event.inputType === 'historyUndo' || event.inputType === 'historyRedo';
            if (history && document.activeElement === document.querySelector('web-sandbox')) event.preventDefault();
        }, true);
    });
    await typeOnHost(page);
    await intoGuest(page, browserName);
    await page.keyboard.type('note');
    await waitInView(page, browserName, `document.getElementById('t').value === 'note'`);
    const steps = [];
    for (let i = 0; i < 3; i++) steps.push(await press(page, browserName, UNDO));
    steps.push(await press(page, browserName, REDO_KEYS[0]!));
    const typed = { host: ['amount 100', 'to: alice'], guest: '' };
    expect(steps.slice(0, 3)).toEqual([typed, typed, typed]);
    expect(steps[3]!.host).toEqual(typed.host);
});
