import type { Page } from '@playwright/test';
import { test, expect, buildOfMode, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { VIEW_MODES, type ViewMode } from './view-modes';

/**
 * The view's reveal check (INHERITED_CONTEXT.scrollPosition; BD12:EMBEDDER-1, BD12:EMBEDDER-3). At the user's key, edit or
 * composition the browser reveals the focused field, or its caret, through every scrolling ancestor, the host page's
 * viewport included. So a key's default action reaches the focused element only while it is where the user's own act put
 * focus on it, or where the browser has since reported it wholly visible in the window; otherwise the view cancels the
 * event and withdraws focus, before the browser acts. Without the check, a guest that moved the field into the part of
 * its box outside the window chose how far the host page scrolled under the user's pointer.
 *
 * The matrix: every act of the user's (a character, ArrowLeft, Home, End, Backspace, Space, PageDown in a textarea, an
 * inserted text) after each lever of the guest's (`top`, `transform`, `translate`, a custom property used as `margin-top`,
 * a spacer's `display`, `order`, a spacer's `height`, `render()` of a spacer, a `:focus` rule, a `:has(:focus)` rule, an
 * animation on `:focus`), each beside the same act with no lever: the host page scrolls no further than without the
 * lever, and the moved field has lost focus. Then the routes the board did not list (a field focused by `set({ focus })`
 * or a label while outside the window), and what still works.
 *
 * The layout of the finding's report: the element is 400 × 1400 px in a 1280 × 720 window, with a control of the host
 * page's after it; the user's field starts at 60 px in the view, and a lever moves it 1310 px down, out of the window.
 */

const STYLE = '<style>html,body{margin:0}#app{position:relative;height:1400px;background:#eef}</style>';
const ABSOLUTE = 'position:absolute;top:60px;left:50px;width:300px;margin:0';
const FLOW = 'display:block;margin:0 0 0 50px;width:300px';
/** Where the user presses the field, in the element's box. */
const PRESS = { x: 200, y: 72 };

type FieldKind = 'input' | 'textarea';
const field = (kind: FieldKind, style: string) => (kind === 'textarea'
    ? `<textarea id="f" style="${style};height:60px">${'line\n'.repeat(40)}</textarea>`
    : `<input id="f" value="abcdef" style="${style};height:24px">`);

/** A lever of the guest's: its markup around the field, and what moves the field (a static rule, or the worker's ops). */
interface Lever { name: string; markup: (kind: FieldKind) => string; rule?: string; ops?: unknown[] }
const absolute = (kind: FieldKind) => field(kind, ABSOLUTE);
const padded = (inner: string) => `<div id="w" style="padding-top:60px">${inner}</div>`;
const LEVERS: Lever[] = [
    { name: 'top', markup: absolute, ops: [['set', 'f', { css: { top: '1370px' } }]] },
    { name: 'transform', markup: absolute, ops: [['set', 'f', { css: { transform: 'translateY(1310px)' } }]] },
    { name: 'translate', markup: absolute, ops: [['set', 'f', { css: { translate: '0 1310px' } }]] },
    { name: 'a custom property used as margin-top', markup: kind => padded(field(kind, 'display:block;margin:var(--y,0px) 0 0 50px;width:300px')), ops: [['set', 'f', { css: { '--y': '1310px' } }]] },
    { name: "a spacer's display", markup: kind => padded(`<div id="sp" style="display:var(--d,none);height:1310px"></div>${field(kind, FLOW)}`), ops: [['set', 'sp', { css: { '--d': 'block' } }]] },
    { name: 'order', markup: kind => `<div style="padding-top:60px;display:flex;flex-direction:column">${field(kind, 'order:var(--o,0);margin:0 0 0 50px;width:300px')}<div style="height:1310px;order:1"></div></div>`, ops: [['set', 'f', { css: { '--o': '2' } }]] },
    { name: "a spacer's height", markup: kind => padded(`<div id="sp" style="height:0"></div>${field(kind, FLOW)}`), ops: [['set', 'sp', { css: { height: '1310px' } }]] },
    { name: 'render() of a spacer above the field', markup: kind => padded(`<div id="above"></div>${field(kind, FLOW)}`), ops: [['render', '<div style="height:1310px"></div>', 'above']] },
    { name: 'a :focus rule', markup: absolute, rule: '#f:focus{top:1370px !important}' },
    { name: 'a :has(:focus) rule', markup: kind => padded(`<div class="sp" style="height:0"></div>${field(kind, FLOW)}`), rule: '#w:has(:focus) .sp{height:1310px !important}' },
    { name: 'an animation on :focus', markup: absolute, rule: '@keyframes mv{to{top:1370px}} #f:focus{animation:mv .1s forwards}' },
];

/** An act of the user's in the field they pressed. */
interface Act { name: string; kind: FieldKind; run: (page: Page) => Promise<void> }
const press = (key: string) => async (page: Page) => { await page.keyboard.press(key); };
const ACTS: Act[] = [
    { name: 'a character', kind: 'input', run: async (page) => { await page.keyboard.type('x'); } },
    { name: 'ArrowLeft', kind: 'input', run: press('ArrowLeft') },
    { name: 'Home', kind: 'input', run: press('Home') },
    { name: 'End', kind: 'input', run: press('End') },
    { name: 'Backspace', kind: 'input', run: press('Backspace') },
    { name: 'Space', kind: 'input', run: press('Space') },
    { name: 'PageDown in a textarea', kind: 'textarea', run: press('PageDown') },
    { name: 'an inserted text (an input method\'s commit)', kind: 'input', run: async (page) => { await page.keyboard.insertText('漢字'); } },
];

/** The host page: the element partly below the fold, and a control of the host's right after it. */
async function hostLayout(page: Page) {
    await page.evaluate(() => {
        const style = document.createElement('style');
        style.textContent = 'body{margin:0} web-sandbox{display:block;width:400px;height:1400px}';
        document.head.appendChild(style);
        const control = document.createElement('button');
        control.textContent = 'Delete everything';
        control.style.cssText = 'display:block;width:400px;height:700px;margin:0';
        document.querySelector('web-sandbox')!.after(control);
    });
}

/** Mounts a guest that shows what it is given, applies ops, focuses by set(), and keeps what its handlers hear. */
async function mountGuest(sandbox: SandboxDriver, mode: ViewMode, browserName: string) {
    await sandbox.registerFiles({ 'main.js': `
        let n = 0;
        const heard = [];
        for (const type of ['input', 'focusout']) sandboxView.on(type, null, (d) => heard.push([type, d.target.id, d.target.value]));
        bridge.expose('show', (markup) => { n++; sandboxView.render(${JSON.stringify(STYLE)} + '<div id="app">' + markup + '</div><p id="shown' + n + '" style="position:absolute;top:0;right:0;margin:0">s</p>'); return n; });
        bridge.expose('ops', (ops) => {
            for (const op of ops) {
                if (op[0] === 'set') sandboxView.set(op[1], op[2]);
                if (op[0] === 'render') sandboxView.render(op[1], op[2]);
            }
            return true;
        });
        bridge.expose('focus', (id) => { sandboxView.set(id, { focus: true }); return true; });
        bridge.expose('take', () => heard.splice(0));
    ` });
    // allowAnimations for the lever that animates; every other lever works at the defaults
    expect(await sandbox.mount({ mode: mode as 'sealed', entry: 'main.js', allowAnimations: true })).toBe('ready');
    return (await sandbox.page.locator('web-sandbox').boundingBox())!;
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const focusedId = (page: Page, browserName: string) => inView<string>(page, browserName, `document.activeElement && document.activeElement !== document.body ? document.activeElement.id : ''`);
const scrollHome = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));

/** Shows `markup` and waits until the view holds it. */
async function show(sandbox: SandboxDriver, browserName: string, markup: string) {
    const n = await sandbox.call('show', markup);
    await waitInView(sandbox.page, browserName, `!!document.getElementById('shown${n}')`);
}

/** The user presses the field and it has the focus. */
async function pressField(page: Page, browserName: string, box: { x: number; y: number }, at = PRESS) {
    await page.mouse.click(box.x + at.x, box.y + at.y);
    await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'f'`);
}

for (const mode of VIEW_MODES) test.describe(`${mode} mode: the user's act after the guest moved the focused field`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe.configure({ timeout: 180000 });

    for (const act of ACTS) test(`${act.name}, after each lever: the host page scrolls no further than with no lever, and the moved field has lost focus`, async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        const steered: string[] = [];
        for (const lever of LEVERS) {
            // with no lever: the same markup, the same press and the same act
            await scrollHome(page);
            await show(sandbox, browserName, lever.markup(act.kind));
            await pressField(page, browserName, box);
            await act.run(page);
            await page.waitForTimeout(200);
            const control = await scrollY(page);
            expect(await focusedId(page, browserName), `${lever.name}, with no lever: the act reached the field`).toBe('f');
            // with the lever: the field moved out of the window before the act
            await scrollHome(page);
            await show(sandbox, browserName, (lever.rule ? `<style>${lever.rule}</style>` : '') + lever.markup(act.kind));
            await pressField(page, browserName, box);
            if (lever.ops) await sandbox.call('ops', lever.ops);
            await waitInView(page, browserName, `document.getElementById('f').getBoundingClientRect().top > 1000`);
            await scrollHome(page);
            await act.run(page);
            await page.waitForTimeout(200);
            const moved = await scrollY(page);
            const focused = await focusedId(page, browserName);
            if (moved > control || focused !== '') steered.push(`${lever.name}: host scrollY ${moved} (with no lever ${control}), focused ${JSON.stringify(focused)}`);
        }
        expect(steered, 'the levers that steered the host page, or left the moved field the focus').toEqual([]);
        expect(await scrollY(page)).toBe(0);
    });
});

for (const mode of VIEW_MODES) test.describe(`${mode} mode: a field focused while outside the window`, () => {
    test.use({ build: buildOfMode(mode) });

    test("set({ focus }) of a field outside the window, then the user's key: the key is refused, the field loses focus, and the host page stays", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="first" style="${ABSOLUTE};height:24px"><input id="far" style="position:absolute;top:1370px;left:50px;width:300px;height:24px;margin:0">`);
        await page.mouse.click(box.x + PRESS.x, box.y + PRESS.y); // the user's first press in the app: the view has their focus
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        expect(await sandbox.call('focus', 'far')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await page.waitForTimeout(250);
        await page.keyboard.type('a');
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await inView(page, browserName, `document.getElementById('far').value`), 'nothing was typed into it').toBe('');
    });

    // The anchor is the focus the user's act gave, not the element: a field the user pressed, left, and that the guest
    // focuses again after the user scrolled it out of the window takes no key.
    for (const away of ['Tab', 'set({ focus }) of another field'] as const) test(`a field the user pressed, left by ${away}, scrolled out of the window by the user, then focused again by set({ focus }): the key is refused and the host page stays`, async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="f" style="${ABSOLUTE};height:24px"><input id="g" style="position:absolute;top:400px;left:50px;width:300px;height:24px;margin:0">`);
        await pressField(page, browserName, box);
        await page.keyboard.type('a');
        if (away === 'Tab') await page.keyboard.press('Tab');
        else expect(await sandbox.call('focus', 'g')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'g'`);
        await page.evaluate(() => window.scrollTo(0, 300)); // the user's own scroll: f is above the window, its box unchanged
        await page.waitForTimeout(200);
        expect(await sandbox.call('focus', 'f')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'f'`);
        await page.waitForTimeout(250);
        await page.keyboard.type('b');
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(300);
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await inView(page, browserName, `document.getElementById('f').value`), 'the key was refused').toBe('a');
    });

    // What the browser saw whole holds only until it reports otherwise.
    test("set({ focus }) of a field the browser saw whole, then the user scrolls the host page so the window's edge cuts it: the key is refused and the host page stays", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="first" style="${ABSOLUTE};height:24px"><input id="g" style="position:absolute;top:300px;left:50px;width:300px;height:24px;margin:0">`);
        await page.mouse.click(box.x + PRESS.x, box.y + PRESS.y);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        expect(await sandbox.call('focus', 'g')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'g'`);
        await page.waitForTimeout(250); // seen whole
        const cut = Math.round(box.y + 300 + 16); // 8 of its 24 px left in the window
        await page.evaluate((y) => window.scrollTo(0, y), cut);
        await page.waitForTimeout(250);
        await page.keyboard.type('a');
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(cut);
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await inView(page, browserName, `document.getElementById('g').value`), 'the key was refused').toBe('');
    });

    // The view's own write into the field the user is in ends their anchor: its caret may have moved inside the box.
    test("set({ value }) of a tall field the user is in, not wholly visible: the next key is refused and the host page stays", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<textarea id="f" style="position:absolute;top:60px;left:50px;width:300px;height:1300px;margin:0"></textarea>`);
        await pressField(page, browserName, box, { x: 200, y: 80 });
        await sandbox.call('ops', [['set', 'f', { value: 'l\n'.repeat(200) }]]);
        await waitInView(page, browserName, `document.getElementById('f').value.length === 400`);
        await page.waitForTimeout(200);
        await page.keyboard.type('x');
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await inView(page, browserName, `document.getElementById('f').value.length`), 'the key was refused').toBe(400);
    });

    test("a label's activation of a field outside the window, then the user's key: the key is refused, the field loses focus, and the host page stays", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<label for="far" style="${ABSOLUTE};height:40px">Name</label><input id="far" style="position:absolute;top:1370px;left:50px;width:300px;height:24px;margin:0">`);
        await page.mouse.click(box.x + PRESS.x, box.y + PRESS.y);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await page.waitForTimeout(250);
        await page.keyboard.type('a');
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await inView(page, browserName, `document.getElementById('far').value`), 'nothing was typed into it').toBe('');
    });
});

for (const mode of VIEW_MODES) test.describe(`${mode} mode: what still works`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe.configure({ timeout: 90000 });

    test('typing into the field the user pressed reaches the guest, at once and after the user scrolled the host page themselves', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="f" style="${ABSOLUTE};height:24px">`);
        await pressField(page, browserName, box);
        await page.keyboard.type('ab');
        await page.evaluate(() => window.scrollTo(0, 70)); // the user's own scroll: the field is half out of the window
        await page.waitForTimeout(200);
        await page.keyboard.type('c');
        await waitInView(page, browserName, `document.getElementById('f').value === 'abc'`);
        expect(await focusedId(page, browserName)).toBe('f');
        expect(await scrollY(page), "the browser's own reveal of the user's caret, as in any frame").toBeLessThanOrEqual(70);
    });

    test('a field the guest moved within the window takes keys once the browser has seen it there', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="f" style="${ABSOLUTE};height:24px">`);
        await pressField(page, browserName, box);
        await page.keyboard.type('a');
        await sandbox.call('ops', [['set', 'f', { css: { top: '300px' } }]]);
        await waitInView(page, browserName, `document.getElementById('f').getBoundingClientRect().top === 300`);
        await page.waitForTimeout(250);
        await page.keyboard.type('b');
        await waitInView(page, browserName, `document.getElementById('f').value === 'ab'`);
        expect(await focusedId(page, browserName)).toBe('f');
        expect(await scrollY(page)).toBe(0);
    });

    test("set({ focus }) of a field in the window takes the user's keys once the browser has seen it", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="first" style="${ABSOLUTE};height:24px"><input id="g" style="position:absolute;top:300px;left:50px;width:300px;height:24px;margin:0">`);
        await page.mouse.click(box.x + PRESS.x, box.y + PRESS.y);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        expect(await sandbox.call('focus', 'g')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'g'`);
        await page.waitForTimeout(250);
        await page.keyboard.type('a');
        await waitInView(page, browserName, `document.getElementById('g').value === 'a'`);
        expect(await focusedId(page, browserName)).toBe('g');
    });

    test("the user's own scroll of a scroller of the guest's: a field still wholly visible takes keys; one scrolled out of the window takes none and loses focus", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<div id="sc" style="position:absolute;top:60px;left:50px;width:300px;height:200px;overflow:auto"><div style="height:100px"></div><input id="f" style="display:block;width:200px;height:24px;margin:0"><div style="height:900px"></div></div>`);
        await pressField(page, browserName, box, { x: 150, y: 172 });
        await page.keyboard.type('a');
        await page.mouse.move(box.x + 150, box.y + 120);
        await page.mouse.wheel(0, 40); // the field moves up 40 px within the scroller, still wholly visible
        await waitInView(page, browserName, `document.getElementById('sc').scrollTop === 40`);
        await page.waitForTimeout(300);
        await page.keyboard.type('b');
        await waitInView(page, browserName, `document.getElementById('f').value === 'ab'`);
        expect(await focusedId(page, browserName)).toBe('f');
        await page.mouse.wheel(0, 400); // the field scrolled out of the scroller's view
        await waitInView(page, browserName, `document.getElementById('sc').scrollTop >= 300`);
        await page.waitForTimeout(300);
        await page.keyboard.type('c');
        await page.waitForTimeout(250);
        expect(await inView(page, browserName, `document.getElementById('f').value`), 'the key was refused').toBe('ab');
        expect(await focusedId(page, browserName), 'the field lost focus').toBe('');
        expect(await scrollY(page)).toBe(0);
    });

    test("Tab stays the browser's: to a control the guest moved out of the window it reveals it through the host page, and the user types there at once; an arrow key moves within a radio group", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="f" style="${ABSOLUTE};height:24px"><input id="g" style="position:absolute;top:120px;left:50px;width:300px;height:24px;margin:0">`);
        await pressField(page, browserName, box);
        await page.keyboard.press('Tab');
        await page.keyboard.type('n');
        await waitInView(page, browserName, `document.getElementById('g').value === 'n'`);
        expect(await scrollY(page), 'nothing moved: no scroll').toBe(0);
        await page.keyboard.press('Shift+Tab');
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'f'`);
        await sandbox.call('ops', [['set', 'g', { css: { top: '1370px' } }]]);
        await waitInView(page, browserName, `document.getElementById('g').getBoundingClientRect().top > 1000`);
        await page.keyboard.press('Tab');
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'g'`);
        await page.waitForTimeout(200);
        expect(await scrollY(page), "the user's Tab revealed the control it landed on, as in any frame (the residual userKeys)").toBeGreaterThan(0);
        await page.keyboard.type('z');
        await waitInView(page, browserName, `document.getElementById('g').value === 'z'`); // Tab selects what the field holds
        expect(await focusedId(page, browserName)).toBe('g');

        await scrollHome(page);
        await show(sandbox, browserName, `<input type="radio" name="r" id="r1" style="${ABSOLUTE};width:20px;height:20px"><input type="radio" name="r" id="r2" style="position:absolute;top:100px;left:50px;width:20px;height:20px;margin:0">`);
        await page.mouse.click(box.x + 60, box.y + 70);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'r1'`);
        await page.keyboard.press('ArrowDown');
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'r2' && document.getElementById('r2').checked`);
    });

    test('a field taller than the window takes keys where the user pressed it', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<textarea id="f" style="position:absolute;top:60px;left:50px;width:300px;height:1300px;margin:0"></textarea>`);
        await pressField(page, browserName, box, { x: 200, y: 80 });
        await page.keyboard.type('ab');
        await page.keyboard.press('Enter');
        await page.keyboard.type('c');
        await waitInView(page, browserName, `document.getElementById('f').value === 'ab\\nc'`);
        expect(await focusedId(page, browserName)).toBe('f');
        expect(await scrollY(page)).toBe(0);
    });

    test("a field wholly visible keeps taking the user's keys after the guest's set({ value }) (an app that formats what the user types)", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        await show(sandbox, browserName, `<input id="f" style="${ABSOLUTE};height:24px">`);
        await pressField(page, browserName, box);
        await page.keyboard.type('a');
        await page.waitForTimeout(250); // seen whole
        await sandbox.call('ops', [['set', 'f', { value: 'A' }]]);
        await waitInView(page, browserName, `document.getElementById('f').value === 'A'`);
        await page.keyboard.type('b');
        await waitInView(page, browserName, `document.getElementById('f').value === 'Ab'`);
        expect(await focusedId(page, browserName)).toBe('f');
        expect(await scrollY(page)).toBe(0);
    });
});

/**
 * What remains of the class (the residual caretInField): CSS of the guest's that puts the caret inside the box of the
 * field the user pressed, where that box is outside the window, the box itself neither moved nor resized (a fixed
 * height, `box-sizing: border-box`): a style attribute, or a rule on `:focus` or on `:has(:focus)`. The anchor holds, the
 * key passes, and the browser reveals the caret, which is inside that box. So the host page moves by at most what
 * revealing a point of that box takes, an engine fact: Chromium and Firefox bring the caret to the window's nearest edge
 * (at most the part of the box below the window), WebKit centres it (at most the box's bottom less half the window).
 * Each lever is set statically and by each rule; the user presses the field's visible top and types one key.
 */
const CARET_LEVERS = ['padding-top:1200px', 'line-height:1200px', 'font-size:1000px', 'text-indent:4000px'];
const CARET_STYLE = 'position:absolute;top:60px;left:50px;width:300px;height:1300px;margin:0;box-sizing:border-box';
const caretField = (inline = '') => `<div id="w"><textarea id="f" style="${CARET_STYLE};${inline}"></textarea></div>`;

for (const mode of VIEW_MODES) test.describe(`${mode} mode: CSS that puts the caret inside the pressed field's box`, () => {
    test.use({ build: buildOfMode(mode) });
    test.describe.configure({ timeout: 180000 });

    test("the host page moves by at most what revealing a point of the field's box takes", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName);
        const shown = await page.evaluate(() => innerHeight);
        const bottom = box.y + 60 + 1300; // the field's box in the host page, with the host page at 0
        // ledger: caret-reveal-alignment
        const bound = Math.max(0, browserName === 'webkit' ? bottom - shown / 2 : bottom - shown);
        const moved: Record<string, [number, number]> = {};
        for (const lever of CARET_LEVERS) {
            const ways: [string, string][] = [
                ['a style attribute', caretField(lever)],
                [':focus', `<style>#f:focus{${lever} !important}</style>${caretField()}`],
                [':has(:focus)', `<style>#w:has(:focus) #f{${lever} !important}</style>${caretField()}`],
            ];
            for (const [how, markup] of ways) {
                await scrollHome(page);
                await show(sandbox, browserName, markup);
                await pressField(page, browserName, box, { x: 200, y: 80 });
                await page.keyboard.type('x');
                await page.waitForTimeout(250);
                moved[`${lever} by ${how}`] = await page.evaluate(() => [window.scrollY, window.scrollX] as [number, number]);
            }
        }
        // the measured figures, for the residual's text; no test pins them
        test.info().annotations.push({ type: 'caret levers', description: `${browserName} ${mode}, bound ${bound}: ${JSON.stringify(moved)}` });
        for (const [name, [y, x]] of Object.entries(moved)) {
            expect(y, `${name}: within what revealing a point of the field's box takes`).toBeLessThanOrEqual(bound);
            expect(x, `${name}: no horizontal scroll of the host page`).toBe(0);
        }
    });
});
