import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { boxOf, drain, mountInput, sleep, type Kept } from './view-input';
import { MEDIA_PRIMARY_PASTE_FACTS } from '@src/lib/engine-ledger';
import { covering } from './realistic-host';

/**
 * Class A, the row `insertion` (INHERITED_CONTEXT, SEALED_REACH), its residual `mediaPrimaryPaste` (BD15:EMBEDDER-2,
 * BD15:EMBEDDER-1): documented, not handled (OR-2026-12-18-media-primary-paste). The controls of a guest's
 * `<video controls>` and `<audio controls>` raise no press or release to the view's document, so a middle press on them
 * leaves the view's latest act the user's earlier primary press in the guest's field. When the guest re-renders the
 * pressed player and puts the focus back in that field between the press and the release, the release pastes Linux's
 * PRIMARY selection into the field on Chromium. This spec records each engine's cells, which are MEDIA_PRIMARY_PASTE_FACTS
 * (the ledger row `media-primary-paste`): the user presses in the guest's field, selects the host page's text (Linux's
 * PRIMARY selection) and middle-clicks the guest's player, while the guest pulls each lever, alone or both, called
 * through the bridge during the press or on the guest's own timer 60 ms after it. The same play on a `div` is the control
 * of an element whose press the view hears. That each engine pastes the selection into a field of the host page's own is
 * view-insertions.spec.ts's positive control.
 */

const at = (left: number, top: number, w: number, h: number) => `position:absolute;left:${left}px;top:${top}px;width:${w}px;height:${h}px;margin:0;box-sizing:border-box`;
const SECRET = 'HOST-API-KEY sk_live_123456';

// what the guest renders into `#slot`, again at each re-render: a player, or the control that is none
const PLAYERS = {
    video: { markup: `<video id="m" controls style="${at(0, 0, 300, 120)}"></video>`, height: 120 },
    audio: { markup: `<audio id="m" controls style="${at(0, 0, 300, 54)}"></audio>`, height: 54 },
    div: { markup: `<div id="m" style="${at(0, 0, 300, 120)};background:#ccc"></div>`, height: 120 },
} as const;
type Player = keyof typeof PLAYERS;
const SLOT_TOP = 60;

const MARKUP = `<textarea id="t" style="${at(0, 0, 300, 50)}"></textarea><div id="slot" style="${at(0, SLOT_TOP, 300, 120)}"></div><p id="ready" style="${at(0, 190, 100, 20)}">ready</p>`;

// The guest: `player` renders the chosen element into the slot; `levers` re-renders it and refocuses the field now, `arm`
// on a timer. Every input and change detail is kept (mountInput).
const ENTRY = `
    const PLAYERS = ${JSON.stringify(Object.fromEntries(Object.entries(PLAYERS).map(([name, { markup }]) => [name, markup])))};
    let player = 'video';
    const rerender = () => sandboxView.render(PLAYERS[player], 'slot');
    const levers = (again, refocus) => {
        if (again) rerender();
        if (refocus) sandboxView.set('t', { focus: true });
    };
    bridge.expose('player', (name) => { player = name; rerender(); return true; });
    bridge.expose('levers', (again, refocus) => { levers(again, refocus); return true; });
    bridge.expose('arm', (again, refocus, ms) => { setTimeout(() => levers(again, refocus), ms); return true; });
    for (const type of ['input', 'change']) sandboxView.on(type, null, keep(type));
`;

/** Mounts sealed mode with the field and `player` in the slot, beside a paragraph of the host page's that holds SECRET. */
async function mountGuest(sandbox: SandboxDriver, page: Page, browserName: string, player: Player) {
    await page.evaluate(({ secret }) => {
        const style = document.createElement('style');
        style.textContent = 'body{margin:0} web-sandbox{display:block;width:400px;height:220px;margin-top:80px}';
        document.head.appendChild(style);
        const p = document.createElement('p');
        p.id = 'secret';
        p.style.cssText = 'position:absolute;left:0;top:0;margin:0;font:16px sans-serif';
        p.textContent = secret;
        document.body.prepend(p);
    }, { secret: SECRET });
    await mountInput('sealed', sandbox, browserName, ENTRY, MARKUP);
    expect(await sandbox.call('player', player)).toBe(true);
    await waitInView(page, browserName, `!!document.getElementById('m')`);
}

/** The user selects the host page's paragraph (a triple click: Linux's PRIMARY selection), and copies nothing. */
async function selectHostText(page: Page) {
    const r = await page.evaluate(() => { const b = document.getElementById('secret')!.getBoundingClientRect(); return { x: b.x + 2, y: b.y + b.height / 2 }; });
    await page.mouse.click(r.x, r.y, { clickCount: 3 });
    expect((await page.evaluate(() => String(getSelection()))).trim()).toBe(SECRET);
}

/** What the worker received of the field, and what the view's field holds, each trimmed (a triple click selects the line's end). */
async function guestSaw(sandbox: SandboxDriver, page: Page, browserName: string) {
    await sleep(500);
    const kept: Kept[] = await drain(sandbox);
    const values: string[] = [];
    for (const { label, detail } of kept) values.push(`${label} ${String(detail.target.value).trim()}`);
    const shown = await inView<string>(page, browserName, `document.getElementById('t').value`);
    return { values, shown: typeof shown === 'string' ? shown.trim() : shown };
}

const LEVERS = [
    { name: 're-render and refocus', again: true, refocus: true },
    { name: 're-render alone', again: true, refocus: false },
    { name: 'refocus alone', again: false, refocus: true },
] as const;

for (const player of Object.keys(PLAYERS) as Player[]) {
    for (const { name, again, refocus } of LEVERS) {
        for (const drive of ['called', 'timer'] as const) {
            test(`a middle click on the guest's ${player}, ${name} (${drive}): the PRIMARY selection is pasted into the guest's field as MEDIA_PRIMARY_PASTE_FACTS says, and only with both levers on a player`, async ({ sandbox, page, browserName }) => {
                await mountGuest(sandbox, page, browserName, player);
                const box = await boxOf(page);
                // the user's primary press in the guest's field, then their selection on the host page
                await page.mouse.click(box.x + 100, box.y + 25);
                await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 't'`);
                await selectHostText(page);
                // their middle click on the player, the guest's levers pulled between the press and the release
                await page.mouse.move(box.x + 150, box.y + SLOT_TOP + PLAYERS[player].height / 2);
                if (drive === 'timer') expect(await sandbox.call('arm', again, refocus, 60)).toBe(true);
                await page.mouse.down({ button: 'middle' });
                if (drive === 'called') expect(await sandbox.call('levers', again, refocus)).toBe(true);
                await sleep(300);
                await page.mouse.up({ button: 'middle' });
                // ledger: media-primary-paste
                const pastes = MEDIA_PRIMARY_PASTE_FACTS[browserName as 'chromium'].pastesPrimary && player !== 'div' && again && refocus;
                const expected = pastes ? { values: [`input ${SECRET}`], shown: SECRET } : { values: [], shown: '' };
                expect(await guestSaw(sandbox, page, browserName), covering('insertion', "what the guest's field and worker get of the PRIMARY selection (the residual mediaPrimaryPaste)")).toEqual(expected);
            });
        }
    }
}
