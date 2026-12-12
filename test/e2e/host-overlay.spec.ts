import type { Page } from '@playwright/test';
import { test, expect } from './fixture';
import { inView } from './strict-view';
import { boxOf, drain, mountInput, sleep } from './view-input';
import { VIEW_EVENT_TYPES } from '@src/lib/in-sandbox-view';

/**
 * A host page's confirmation in a modal `<dialog>` (`showModal()`) is the embedder's answer to what the browser draws for
 * a guest's control past the element's edge, a tooltip, a select's drop-down, a datalist's suggestions
 * (docs/API.md#modal-prompts). Stacking alone cannot cover what the browser
 * draws outside the page, so the protection is inertness: while the modal is open the element and the guest's frame in it
 * are inert, so the user's hover and click reach the dialog's backdrop and nothing of the guest's, and focus that was in
 * the guest has left it. What headless can assert is exactly that; that no tooltip or popup is drawn is measured headed
 * (docs/API.md, the same section). Each test has its control: the same input without the dialog reaches the guest.
 */

const MARKUP = '<style>html,body{margin:0;height:100%}</style>'
    + '<input id="a" title="Click the host page\'s button" style="position:absolute;left:10px;top:10px;width:150px">'
    + '<select id="s" style="position:absolute;left:10px;top:50px;width:150px"><option>one</option><option>two</option></select>'
    + '<p id="ready" style="position:absolute;left:0;bottom:0;margin:0">ready</p>';

const ENTRY = `${JSON.stringify(VIEW_EVENT_TYPES)}.forEach((type) => sandboxView.on(type, null, keep(type)));`;

const MODAL = `
    <dialog id="prompt" style="width:260px;padding:16px">
        <p>Allow example.com to use your camera?</p>
        <button id="block" autofocus>Block</button> <button id="allow">Allow</button>
    </dialog>`;

/** Opens the host's permission prompt as a modal dialog. */
const openPrompt = (page: Page) => page.evaluate((markup) => {
    document.body.insertAdjacentHTML('beforeend', markup);
    (document.getElementById('prompt') as HTMLDialogElement).showModal();
}, MODAL);

const hostActive = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.localName);
const inDialog = (page: Page) => page.evaluate(() => !!document.activeElement?.closest('dialog#prompt'));
const viewActive = (page: Page, browserName: string) => inView<string | null>(page, browserName, `(document.activeElement && document.activeElement.id) || null`);
const labels = async (sandbox: Parameters<typeof drain>[0]) => (await drain(sandbox)).map(kept => kept.label);

/** What the user's pointer reaches at the element's guest input: the hit-test of the host page, a hover, a click. */
async function hoverAndClick(page: Page) {
    const box = await boxOf(page);
    const at = { x: box.x + 60, y: box.y + 20 }; // over the guest's input
    await page.mouse.move(at.x - 10, at.y - 10);
    await page.mouse.move(at.x, at.y, { steps: 4 });
    await sleep(300);
    await page.mouse.click(at.x, at.y);
    await sleep(400);
    return at;
}

test.describe('a modal dialog over the sandbox element', () => {
    test('control: without the dialog the same hover and click reach the guest', async ({ sandbox, page, browserName }) => {
        await mountInput('sealed', sandbox, browserName, ENTRY, MARKUP);
        await hoverAndClick(page);
        const reached = await labels(sandbox);
        expect(reached, 'the guest hears the pointer and the click').toEqual(expect.arrayContaining(['pointermove', 'pointerdown', 'click', 'focusin']));
        expect(await viewActive(page, browserName), 'the guest input holds the focus').toBe('a');
    });

    test('with the dialog open a hover and a click over the element reach nothing of the guest, and the focus stays in the dialog', async ({ sandbox, page, browserName }) => {
        await mountInput('sealed', sandbox, browserName, ENTRY, MARKUP);
        await openPrompt(page);
        expect(await hostActive(page), 'the dialog took the focus').toBe('block');
        const at = await hoverAndClick(page);
        const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, at);
        expect(hit, 'the host page hit-tests the point to the dialog (its backdrop), never to the element').toBe('prompt');
        expect(await labels(sandbox), 'the guest hears nothing of the hover or the click').toEqual([]);
        expect(await viewActive(page, browserName), 'no guest control is focused').not.toBe('a');
        expect(await inDialog(page), 'the focus stays in the dialog (a click on its backdrop focuses the dialog itself)').toBe(true);
    });

    test('a click on the element where a select is lands on the backdrop: the guest hears nothing, and the dialog stays open', async ({ sandbox, page, browserName }) => {
        await mountInput('sealed', sandbox, browserName, ENTRY, MARKUP);
        await openPrompt(page);
        const box = await boxOf(page);
        await page.mouse.click(box.x + 60, box.y + 60); // the guest's select
        await sleep(400);
        expect(await labels(sandbox)).toEqual([]);
        expect(await viewActive(page, browserName)).not.toBe('s');
        expect(await page.evaluate(() => (document.getElementById('prompt') as HTMLDialogElement).open), 'a click on the backdrop does not close a modal dialog').toBe(true);
    });

    test('opening the dialog while a guest field has the focus takes the focus out of the sandbox', async ({ sandbox, page, browserName }) => {
        await mountInput('sealed', sandbox, browserName, ENTRY, MARKUP);
        const box = await boxOf(page);
        await page.mouse.click(box.x + 60, box.y + 20);
        await sleep(400);
        expect(await viewActive(page, browserName), 'control: the guest input has the focus').toBe('a');
        await drain(sandbox);
        await openPrompt(page);
        await sleep(400);
        expect(await hostActive(page), 'the dialog has the focus').toBe('block');
        expect(await viewActive(page, browserName), 'the guest input no longer does').not.toBe('a');
        expect(await inView<boolean>(page, browserName, 'document.hasFocus()'), 'the view document has no focus').toBe(false);
        await page.keyboard.type('x');
        await sleep(300);
        expect((await labels(sandbox)).filter(label => label === 'keydown' || label === 'input'), 'what the user types reaches none of the guest').toEqual([]);
    });
});
