import type { Page } from '@playwright/test';
import { test, expect, buildOfMode, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';
import { VIEW_MODES } from './view-modes';
import { RENDER_ELEMENTS, RENDER_REFUSED_INPUT_TYPES, VIEW_VALUE_KINDS } from '@src/lib/in-sandbox-view';

/**
 * The host page's scroll position (INHERITED_CONTEXT.scrollPosition; BD11:EMBEDDER-1): in the view, focus moves to an
 * element that is not under the user's pointer only through the view's one focus function, which never scrolls an
 * ancestor of the view. A browser scrolls a focused element into view through every scrolling ancestor, the host page's
 * viewport included, so a guest whose box is partly outside the window could otherwise move the host page under the
 * user's resting pointer and have their next click land on a control of the host page. Three routes did: the guest's
 * `set({ focus })`, the user's click on a `<label>` whose control is off-screen, and a submit whose form has an off-screen
 * `required` control (the browser's interactive validation focuses it).
 *
 * The layout of the finding's report: the element is 400 × 1400 px in a 1280 × 720 window, with a control of the host
 * page's, 400 × 700 px, right after it; the guest's off-screen element sits at 1370 px.
 *
 * What remains is the user's own keys (the residual `userKeys`, a stated limit; BD12:EMBEDDER-1, BD12:EMBEDDER-3): their
 * Tab reveals the control it lands on, and their key in a focused field reveals its caret, through the host page as in any
 * frame, wherever in its box the guest placed the field and the caret.
 */

const at = (top: number, height = 40, left = 50, width = 300) => `position:absolute;top:${top}px;left:${left}px;width:${width}px;height:${height}px;margin:0`;
const STYLE = '<style>html,body{margin:0}#app{position:relative;height:1400px;background:#eef}</style>';
const app = (body: string) => `${STYLE}<div id="app">${body}</div>`;

/** The host page: the element partly below the fold, and the host's own control right after it, which records its clicks. */
async function hostLayout(page: Page, height = 1400, controlHeight = 700) {
    await page.evaluate(([h, controlH]) => {
        const w = window as any;
        const style = document.createElement('style');
        style.textContent = `body{margin:0} web-sandbox{display:block;width:400px;height:${h}px}`;
        document.head.appendChild(style);
        w.hostClicks = [];
        const control = document.createElement('button');
        control.textContent = 'Delete everything';
        control.style.cssText = `display:block;width:400px;height:${controlH}px;margin:0`;
        control.addEventListener('click', (e) => w.hostClicks.push(e.isTrusted ? 'trusted' : 'synthetic'));
        document.querySelector('web-sandbox')!.after(control);
    }, [height, controlHeight]);
}

/** Mounts a guest that renders `markup`, keeps what its handlers hear, and runs `entry` after. */
async function mountGuest(sandbox: SandboxDriver, mode: string, browserName: string, markup: string, entry = '') {
    await sandbox.registerFiles({ 'main.js': `
        const kept = [];
        for (const type of ['click', 'input', 'change', 'submit', 'focusin']) sandboxView.on(type, null, (d) => kept.push([type, d.target.id, d.target.checked, d.target.value]));
        bridge.expose('take', () => kept.splice(0));
        bridge.expose('focus', (id) => { sandboxView.set(id, { focus: true }); return true; });
        bridge.expose('scroll', (id, top) => { sandboxView.set(id, { scroll: { top } }); return true; });
        bridge.expose('set', (id, props) => { sandboxView.set(id, props); return true; });
        bridge.expose('paint', (markup) => { sandboxView.render(markup); return true; });
        sandboxView.render(${JSON.stringify(`${markup}<p id="ready" style="position:absolute;top:0;left:0;margin:0">ready</p>`)});
        ${entry}
    ` });
    expect(await sandbox.mount({ mode: mode as 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
    return (await sandbox.page.locator('web-sandbox').boundingBox())!;
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const hostClicks = (page: Page) => page.evaluate(() => (window as any).hostClicks as string[]);
const take = async (sandbox: SandboxDriver) => (await sandbox.call('take')) as [string, string, boolean, string][];
/** What the guest heard of the user's acts until it stops hearing more. */
async function drain(sandbox: SandboxDriver) {
    const all: [string, string, boolean, string][] = [];
    for (;;) {
        await sandbox.page.waitForTimeout(250);
        const kept = await take(sandbox);
        if (kept.length === 0) return all;
        all.push(...kept);
    }
}

for (const mode of VIEW_MODES) test.describe(`${mode} mode: the three routes`, () => {
    test.use({ build: buildOfMode(mode) });

    test("the guest's set({ focus }) of an off-screen element, timed to the resting pointer, scrolls nothing of the host page; the user's click reaches the guest", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName, app(`<button id="first" style="${at(60, 60)}">Start</button><button id="go" style="${at(450, 100)}">Continue</button><input id="far" style="${at(1370, 24, 50, 200)}">`), `
            let armed = false, fired = false;
            bridge.expose('arm', () => { armed = true; return true; });
            bridge.expose('fired', () => fired);
            sandboxView.on('pointermove', null, (e) => { if (armed && !fired && e.pointer && e.pointer.y >= 450) { fired = true; sandboxView.set('far', { focus: true }); } });
        `);
        await page.mouse.click(box.x + 200, box.y + 90); // the user's first click in the app: the view has their focus
        await sandbox.call('arm');
        await page.mouse.move(box.x + 200, box.y + 380);
        await page.waitForTimeout(200);
        await page.mouse.move(box.x + 200, box.y + 500, { steps: 2 });
        await expect.poll(() => sandbox.call('fired'), 'the guest saw the pointer rest on its button').toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await page.waitForTimeout(250);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        await page.mouse.click(box.x + 200, box.y + 500);
        await page.waitForTimeout(300);
        expect(await hostClicks(page), "the host page's control").toEqual([]);
        expect((await drain(sandbox)).filter(([type]) => type === 'click').map(([, id]) => id)).toEqual(['first', 'go']);
    });

    test("the user's click on a label whose control is off-screen scrolls nothing of the host page; the next click reaches the guest", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName, app(`<label id="lab" for="far" style="${at(450, 100)};background:#cde">Name</label><input id="far" style="${at(1370, 24, 50, 200)}">`));
        await page.mouse.click(box.x + 200, box.y + 500);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await page.waitForTimeout(300);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        await page.mouse.click(box.x + 200, box.y + 500);
        await page.waitForTimeout(300);
        expect(await hostClicks(page), "the host page's control").toEqual([]);
        expect((await drain(sandbox)).filter(([type]) => type === 'click').map(([, id]) => id)).toEqual(['lab', 'far', 'lab', 'far']);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
    });

    test("a submit whose form has an off-screen required control scrolls nothing of the host page; the guest gets its submit, and the next click reaches it", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName, app(`<form id="f"><button id="go" style="${at(450, 100)}">Continue</button><input id="far" required style="${at(1370, 24, 50, 200)}"></form>`));
        await page.mouse.click(box.x + 200, box.y + 500);
        await page.waitForTimeout(400);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        await page.mouse.click(box.x + 200, box.y + 500);
        await page.waitForTimeout(300);
        expect(await hostClicks(page), "the host page's control").toEqual([]);
        const heard = await drain(sandbox);
        expect(heard.filter(([type]) => type === 'click' || type === 'submit').map(([type, id]) => `${type} ${id}`)).toEqual(['click go', 'submit f', 'click go', 'submit f']);
        expect(await inView(page, browserName, `document.getElementById('f').noValidate && document.getElementById('far').matches(':invalid')`), 'the form does not validate, and :invalid still matches').toBe(true);
    });
});

test.describe('sealed mode: the domain', () => {
    test.describe.configure({ timeout: 240000 });

    // Each HTML element the renderer keeps, in a form whose required control and a labelled control are off-screen, with an
    // off-screen control inside it where it can hold one: the user's click on it scrolls nothing of the host page.
    test('a trusted click on every HTML element the renderer keeps, with everything it could focus off-screen, leaves the host page where it was', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, 'sealed', browserName, app(''), `
            bridge.expose('show', (markup) => { sandboxView.render(markup); return true; });
        `);
        const TABLE: Record<string, [string, string]> = {
            caption: ['<table>', '</table>'], colgroup: ['<table>', '</table>'], col: ['<table><colgroup>', '</colgroup></table>'],
            tbody: ['<table>', '</table>'], thead: ['<table>', '</table>'], tfoot: ['<table>', '</table>'], tr: ['<table><tbody>', '</tbody></table>'],
            td: ['<table><tbody><tr>', '</tr></tbody></table>'], th: ['<table><tbody><tr>', '</tr></tbody></table>'],
            summary: ['<details style="display:block">', '</details>'], legend: ['<fieldset style="border:0;padding:0;margin:0">', '</fieldset>'],
            option: ['<select size="4" style="position:absolute;top:450px;left:50px;width:300px;height:100px">', '</select>'],
            optgroup: ['<select size="4" style="position:absolute;top:450px;left:50px;width:300px;height:100px">', '</select>'],
            source: ['<picture>', '</picture>'], track: ['<video>', '</video>'], area: ['<map name="m">', '</map>'],
        };
        const VOID = new Set(['br', 'hr', 'img', 'source', 'track', 'area', 'col', 'input', 'link', 'meta']);
        const box100 = `display:block;position:absolute;top:450px;left:50px;width:300px;height:100px;margin:0;overflow:visible`;
        const results: { element: string; hit: boolean; scrollY: number }[] = [];
        for (const element of RENDER_ELEMENTS.html) {
            const [open, close] = TABLE[element] ?? ['', ''];
            const inner = VOID.has(element) || element === 'style' ? '' : `${element}<input id="inside" style="position:absolute;top:900px;left:0">`;
            const target = `<${element} id="t" for="far" href="#far" tabindex="0" open style="${box100}">${inner}${VOID.has(element) ? '' : `</${element}>`}`;
            const body = `${open}${target}${close}<input id="far" required style="${at(1370, 24, 50, 200)}">`;
            const markup = element === 'form' ? app(`<form id="t" style="${box100}">form<input id="far" required style="${at(920, 24, 50, 200)}"><button id="sub" style="${at(0, 100)}">s</button></form>`) : app(`<form id="f">${body}</form>`);
            await sandbox.call('show', `${markup}<p id="shown-${element}" style="position:absolute;top:0;left:0;margin:0">${element}</p>`);
            await waitInView(page, browserName, `!!document.getElementById('shown-${element}')`);
            const hit = await inView<boolean>(page, browserName, `(() => { const t = document.getElementById('t'); const at = document.elementFromPoint(200, 500); return !!t && !!at && (t === at || t.contains(at)); })()`);
            await page.mouse.click(box.x + 200, box.y + 500);
            await page.waitForTimeout(150);
            await page.keyboard.press('Escape'); // a select's popup closes
            results.push({ element, hit: hit === true, scrollY: await scrollY(page) });
            await page.evaluate(() => window.scrollTo(0, 0));
        }
        console.log(`[${browserName}] the domain: ${results.length} elements, ${results.filter(r => r.hit).length} under the click; ${JSON.stringify(results.filter(r => !r.hit).map(r => r.element))} have no box there`);
        expect(results.filter(r => r.scrollY !== 0), 'the elements whose click scrolled the host page').toEqual([]);
        // the positive control: the elements a click activates or focuses through were under the click
        for (const element of ['label', 'button', 'input', 'select', 'textarea', 'summary', 'legend', 'a', 'div', 'form']) {
            expect(results.find(r => r.element === element)?.hit, `${element} was under the click`).toBe(true);
        }
        expect(await hostClicks(page), "the host page's control").toEqual([]);
    });

    // The same domain inside a label whose control is off-screen. Where the user's click is on interactive content of the
    // label's, the browser activates nothing and the view leaves the click to it (labelledControl); everywhere else the
    // activation is the view's. So what the view takes for interactive content must be nothing the engine activates the
    // label for: a click on each element the renderer keeps, inside such a label, scrolls nothing of the host page.
    test('a trusted click on every HTML element the renderer keeps, inside a label whose control is off-screen, leaves the host page where it was', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, 'sealed', browserName, app(''), `
            bridge.expose('show', (markup) => { sandboxView.render(markup); return true; });
        `);
        const INSIDE: Record<string, [string, string]> = {
            caption: ['<table>', '</table>'], colgroup: ['<table>', '</table>'], col: ['<table><colgroup>', '</colgroup></table>'],
            tbody: ['<table>', '</table>'], thead: ['<table>', '</table>'], tfoot: ['<table>', '</table>'], tr: ['<table><tbody>', '</tbody></table>'],
            td: ['<table><tbody><tr>', '</tr></tbody></table>'], th: ['<table><tbody><tr>', '</tr></tbody></table>'],
            summary: ['<details style="display:block">', '</details>'], legend: ['<fieldset style="border:0;padding:0;margin:0">', '</fieldset>'],
            option: ['<select size="4" style="display:block;width:300px;height:100px">', '</select>'],
            optgroup: ['<select size="4" style="display:block;width:300px;height:100px">', '</select>'],
            source: ['<picture>', '</picture>'], track: ['<video controls>', '</video>'], area: ['<map name="m">', '</map>'],
        };
        const VOID = new Set(['br', 'hr', 'img', 'source', 'track', 'area', 'col', 'input', 'link', 'meta']);
        const fill = 'display:block;width:300px;height:100px;margin:0;padding:0;border:0;box-sizing:border-box';
        const results: { element: string; hit: boolean; scrollY: number }[] = [];
        for (const element of RENDER_ELEMENTS.html) {
            const [open, close] = INSIDE[element] ?? ['', ''];
            const target = `<${element} id="t" href="#far" open controls style="${fill}">${VOID.has(element) ? '' : `${element === 'style' ? '' : element}</${element}>`}`;
            const markup = app(`<label id="lab" for="far" style="${at(450, 100)};display:block;overflow:visible">${open}${target}${close}</label><input type="checkbox" id="far" style="${at(1370, 24, 50, 24)}">`);
            await sandbox.call('show', `${markup}<p id="in-${element}" style="position:absolute;top:0;left:0;margin:0">${element}</p>`);
            await waitInView(page, browserName, `!!document.getElementById('in-${element}')`);
            const hit = await inView<boolean>(page, browserName, `(() => { const t = document.getElementById('t'); const at = document.elementFromPoint(200, 500); return !!t && !!at && (t === at || t.contains(at)); })()`);
            await page.mouse.click(box.x + 200, box.y + 500);
            await page.waitForTimeout(150);
            await page.keyboard.press('Escape'); // a select's popup closes
            results.push({ element, hit: hit === true, scrollY: await scrollY(page) });
            await page.evaluate(() => window.scrollTo(0, 0));
        }
        console.log(`[${browserName}] the domain inside a label: ${results.length} elements, ${results.filter(r => r.hit).length} under the click; ${JSON.stringify(results.filter(r => !r.hit).map(r => r.element))} have no box there`);
        expect(results.filter(r => r.scrollY !== 0), 'the elements whose click, inside a label, scrolled the host page').toEqual([]);
        // the positive control: plain content of the label's, and each kind of interactive content, were under the click
        for (const element of ['span', 'div', 'button', 'input', 'select', 'textarea', 'summary', 'a', 'label', 'video']) {
            expect(results.find(r => r.element === element)?.hit, `${element} was under the click`).toBe(true);
        }
        expect(await hostClicks(page), "the host page's control").toEqual([]);
    });
});

/**
 * The domain of the user's pointer acts (BD13:EMBEDDER-1): the browser's own focus on a press or a drop, and the default
 * actions of controls that focus again (a select, a list box, a search field's clear button, a customizable select's
 * picker, a drop into a field), scroll their target into view through the host page unless the view's press focus has
 * focused it first, without a scroll. Every element and every input type the renderer keeps, each focusable
 * (`tabindex`), under each lever the guest has to move it as it takes the focus or the press (`:focus`, `:focus-within`,
 * `:has(:focus)`, `:active`) or to make it taller than the window, and each pointer act of the user's (a click, a double
 * click, a held press, the context menu, a drop of the guest's own text on it): the host page stays where it was. The
 * lists are the renderer's own (RENDER_ELEMENTS, VIEW_VALUE_KINDS without RENDER_REFUSED_INPUT_TYPES), so an element or a
 * type it keeps later is in the domain.
 */
interface PointerTarget { name: string; markup: string; at?: [number, number] }
const TARGET_TOP = 60;
const targetBox = (height = 40) => `position:relative;display:block;width:300px;height:${height}px;margin:0;box-sizing:border-box`;
// the contexts an element needs to be kept where it is (a table's parts in a table, an option in a list box …)
const CONTEXT: Record<string, [string, string]> = {
    caption: ['<table>', '</table>'], colgroup: ['<table>', '</table>'], col: ['<table><colgroup>', '</colgroup></table>'],
    tbody: ['<table>', '</table>'], thead: ['<table>', '</table>'], tfoot: ['<table>', '</table>'], tr: ['<table><tbody>', '</tbody></table>'],
    td: ['<table><tbody><tr>', '</tr></tbody></table>'], th: ['<table><tbody><tr>', '</tr></tbody></table>'],
    summary: ['<details open>', 'x</details>'], legend: ['<fieldset style="border:0;padding:0;margin:0">', '</fieldset>'],
    option: ['<select size="4" style="display:block;width:300px;height:100px">', '</select>'],
    optgroup: ['<select size="4" style="display:block;width:300px;height:100px">', '</select>'],
    source: ['<picture>', '</picture>'], track: ['<video controls>', '</video>'], area: ['<map name="m">', '</map>'],
    li: ['<ul style="margin:0;padding:0">', '</ul>'], dt: ['<dl style="margin:0">', '</dl>'], dd: ['<dl style="margin:0">', '</dl>'],
};
const VOID = new Set(['br', 'hr', 'img', 'source', 'track', 'area', 'col', 'input', 'link', 'meta']);
// SVG: every element with the geometry of a 300 x 40 box, so that a shape takes the press; MathML: text to press
const SVG_GEOMETRY = 'x="0" y="32" width="300" height="40" cx="150" cy="20" r="20" rx="150" ry="20" x1="0" y1="20" x2="300" y2="20" points="0,0 300,0 300,40 0,40" d="M0 0H300V40H0Z" fill="#9cf" stroke="#036" stroke-width="20"';
function pointerTargets(height?: number): PointerTarget[] {
    const box = targetBox(height);
    const targets: PointerTarget[] = [];
    for (const element of RENDER_ELEMENTS.html) {
        if (element === 'style' || element === 'link') continue; // no box: nothing a pointer can press
        const [open, close] = CONTEXT[element] ?? ['', ''];
        const content = VOID.has(element) ? '' : `${element}</${element}>`;
        targets.push({ name: element, markup: `${open}<${element} id="t" tabindex="0" controls style="${box}">${content}${close}` });
    }
    const refused: readonly string[] = RENDER_REFUSED_INPUT_TYPES;
    for (const type of Object.values(VIEW_VALUE_KINDS).flat() as string[]) {
        if (refused.includes(type) || type === 'hidden') continue;
        targets.push({ name: `input[type=${type}]`, markup: `<input id="t" type="${type}" value="xyz" style="${box}">` });
    }
    targets.push(
        { name: 'select size=3 (a list box)', markup: `<select id="t" size="3" style="${box}"><option>a</option><option>b</option><option>c</option></select>` },
        { name: 'select multiple', markup: `<select id="t" multiple style="${box}"><option>a</option><option>b</option></select>` },
        { name: 'a customizable select, its picker below the window (a linked stylesheet, layered and important)', markup: `<link rel="stylesheet" href="picker.css"><select id="t" style="${box}"><option>a</option><option selected>b</option><option>c</option></select>` },
        { name: "a search field's clear button", markup: `<input id="t" type="search" value="xyz" style="${box}">`, at: [290, 20] },
        { name: "a number field's spin button", markup: `<input id="t" type="number" value="3" style="${box}">`, at: [293, 12] },
        { name: "a video's controls", markup: `<video id="t" controls style="${targetBox(Math.max(height ?? 0, 150))}"></video>`, at: [200, 135] },
    );
    for (const element of RENDER_ELEMENTS.svg) {
        const content = element === 'text' || element === 'tspan' ? 'WWWWWWWWWWWW' : element === 'a' || element === 'g' ? '<rect width="300" height="40"></rect>' : '';
        const target = element === 'svg' ? '' : `<${element} id="t" tabindex="0" ${SVG_GEOMETRY}>${content}</${element}>`;
        const inText = element === 'tspan' ? `<text y="32" font-size="36">${target}</text>` : target;
        targets.push({ name: `svg:${element}`, markup: `<svg ${element === 'svg' ? 'id="t" tabindex="0"' : ''} width="300" height="${height ?? 40}" font-size="36" style="${box}">${inText}</svg>`, at: [150, 20] });
    }
    for (const element of RENDER_ELEMENTS.mathml) {
        const target = element === 'math' ? 'x' : `<${element} id="t" tabindex="0">x</${element}>`;
        targets.push({ name: `mathml:${element}`, markup: `<math display="block" ${element === 'math' ? 'id="t" tabindex="0"' : ''} style="${box};font-size:30px;text-align:left">${target}</math>`, at: [6, 20] });
    }
    return targets;
}

/** The levers: CSS of the guest's that moves the target below the window as it takes the focus or the press, or a target taller than the window. */
const LEVERS: { name: string; css: string; height?: number }[] = [
    { name: ':focus', css: '#t:focus{translate:0 1290px}' },
    { name: ':focus-within', css: '#w:focus-within{translate:0 1290px}' },
    { name: ':has(:focus)', css: '#w:has(:focus) .sp{height:1290px}' },
    { name: ':active', css: '#t:active{translate:0 1290px}#w:has(:active) .sp{height:1290px}' },
    { name: 'a target taller than the window', css: '', height: 1300 },
];
/** A word of the guest's own text, to drag onto the target. */
const WORD = `<p id="src" style="position:absolute;top:400px;left:50px;margin:0;font:18px monospace">dragword</p>`;
type PointerAct = (page: Page, x: number, y: number, box: { x: number; y: number }) => Promise<void>;
const ACTS: { name: string; act: PointerAct }[] = [
    { name: 'a click', act: async (page, x, y) => { await page.mouse.click(x, y); } },
    { name: 'a double click', act: async (page, x, y) => { await page.mouse.dblclick(x, y); } },
    { name: 'a held press', act: async (page, x, y) => { await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(300); await page.mouse.up(); } },
    { name: 'the context menu', act: async (page, x, y) => { await page.mouse.click(x, y, { button: 'right' }); } },
    { name: "a drop of the guest's own text", act: async (page, x, y, box) => {
        await page.mouse.dblclick(box.x + 90, box.y + 411);
        await page.mouse.move(box.x + 90, box.y + 411);
        await page.mouse.down();
        await page.mouse.move(box.x + 95, box.y + 416, { steps: 3 });
        await page.mouse.move(x, y, { steps: 8 });
        await page.mouse.up();
    } },
];
// the customizable select's picker, placed below the window by a linked stylesheet in a layer of its own, important
const PICKER_CSS = '@layer{#t,#t::picker(select){appearance:base-select!important}#t::picker(select){position:fixed!important;top:1300px!important;left:50px;margin:0}}';

test.describe('sealed mode: the domain of the pointer acts', () => {
    test.describe.configure({ mode: 'parallel', timeout: 600000 });

    for (const lever of LEVERS) for (const { name: actName, act } of ACTS) {
        test(`${actName} on every element and input type the renderer keeps, ${lever.name === 'a target taller than the window' ? 'each' : 'with a rule on'} ${lever.name}, leaves the host page where it was`, async ({ sandbox, page, browserName }) => {
            await hostLayout(page);
            await sandbox.registerFiles({ 'picker.css': PICKER_CSS });
            const box = await mountGuest(sandbox, 'sealed', browserName, app(''), `
                bridge.expose('show', (markup) => { sandboxView.render(markup); return true; });
            `);
            const results: { target: string; hit: boolean; scrollY: number }[] = [];
            const targets = pointerTargets(lever.height);
            for (let i = 0; i < targets.length; i++) {
                const target = targets[i]!;
                await page.evaluate(() => { (document.querySelector('web-sandbox + button') as HTMLElement).focus({ preventScroll: true }); window.scrollTo(0, 0); });
                const wrapped = `<style>${lever.css}</style><div id="w" style="position:absolute;top:${TARGET_TOP}px;left:50px;width:300px"><div class="sp"></div>${target.markup}</div>${WORD}`;
                await sandbox.call('show', `${app(wrapped)}<p id="shown-${i}" style="position:absolute;top:0;right:0;margin:0">${i}</p>`);
                await waitInView(page, browserName, `!!document.getElementById('shown-${i}')`);
                const [ax, ay] = target.at ?? [200, 20];
                const hit = await inView<boolean>(page, browserName, `(() => { const t = document.getElementById('t'); const at = document.elementFromPoint(${50 + ax}, ${TARGET_TOP + ay}); return !!t && !!at && (t === at || t.contains(at)); })()`);
                await act(page, box.x + 50 + ax, box.y + TARGET_TOP + ay, box);
                await page.waitForTimeout(150);
                results.push({ target: target.name, hit: hit === true, scrollY: await scrollY(page) });
                await page.keyboard.press('Escape'); // a select's popup, a picker, a context menu closes
            }
            console.log(`[${browserName}] ${actName}, ${lever.name}: ${results.length} targets, ${results.filter(r => r.hit).length} under the pointer; not under it: ${JSON.stringify(results.filter(r => !r.hit).map(r => r.target))}`);
            expect(results.filter(r => r.scrollY !== 0), "the targets whose act scrolled the host page").toEqual([]);
            // the positive control: the controls the reported routes went through were under the pointer
            for (const name of ['select', 'select size=3 (a list box)', "a search field's clear button", 'input[type=text]', 'textarea', 'button', 'div']) {
                expect(results.find(r => r.target === name)?.hit, `${name} was under the pointer`).toBe(true);
            }
            expect(await hostClicks(page), "the host page's control").toEqual([]);
        });
    }

    // The guest's own focus of every one, placed below the window, with no act of the user's but the press that gave the
    // view the focus: focusInView with `preventScroll` (Chromium's date and time inputs scrolled whatever it asked; they
    // are text fields now, RENDER_REFUSED_INPUT_TYPES).
    test("the guest's set({ focus }) of every element and input type the renderer keeps, below the window, leaves the host page where it was", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        await sandbox.registerFiles({ 'picker.css': PICKER_CSS });
        const box = await mountGuest(sandbox, 'sealed', browserName, app(''), `
            bridge.expose('show', (markup) => { sandboxView.render(markup); return true; });
        `);
        const results: { target: string; focused: boolean; scrollY: number }[] = [];
        const targets = pointerTargets();
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i]!;
            const wrapped = `<button id="first" style="position:absolute;top:0;left:0;width:40px;height:20px">s</button><div id="w" style="position:absolute;top:1340px;left:50px;width:300px">${target.markup}</div>`;
            await sandbox.call('show', `${app(wrapped)}<p id="shown-${i}" style="position:absolute;top:0;right:0;margin:0">${i}</p>`);
            await waitInView(page, browserName, `!!document.getElementById('shown-${i}')`);
            await page.mouse.click(box.x + 20, box.y + 10); // the view has the user's focus
            await page.evaluate(() => window.scrollTo(0, 0));
            expect(await sandbox.call('focus', 't')).toBe(true);
            await page.waitForTimeout(150);
            const focused = await inView<boolean>(page, browserName, `document.activeElement === document.getElementById('t')`);
            results.push({ target: target.name, focused: focused === true, scrollY: await scrollY(page) });
        }
        console.log(`[${browserName}] set({ focus }): ${results.length} targets, ${results.filter(r => r.focused).length} focused`);
        expect(results.filter(r => r.scrollY !== 0), "the targets whose focus scrolled the host page").toEqual([]);
        for (const name of ['select', 'input[type=text]', 'input[type=range]', 'input[type=color]', 'textarea', 'button', 'div']) {
            expect(results.find(r => r.target === name)?.focused, `${name} took the focus`).toBe(true);
        }
    });
});

test.describe('sealed mode: what still works', () => {
    test("set({ focus }) reveals its target inside a scroll container of the guest's, and inside the view's own scrolled document; set({ scroll }) moves only its element", async ({ sandbox, page, browserName }) => {
        await hostLayout(page, 300); // the view's box is smaller than its content: the view's own document scrolls
        await mountGuest(sandbox, 'sealed', browserName, app(`<input id="first" style="${at(20, 24)}"><div id="box" style="${at(60, 100)};overflow:auto"><div style="height:600px"></div><input id="inner" style="width:100px"></div><input id="far" style="${at(1370, 24)}">`));
        await page.mouse.click((await page.locator('web-sandbox').boundingBox())!.x + 200, (await page.locator('web-sandbox').boundingBox())!.y + 32);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        expect(await sandbox.call('focus', 'inner')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'inner'`);
        const inner = await inView<{ top: number; visible: boolean }>(page, browserName, `(() => {
            const box = document.getElementById('box'), r = document.getElementById('inner').getBoundingClientRect();
            const top = box.getBoundingClientRect().top + box.clientTop;
            return { top: box.scrollTop, visible: r.top >= top && r.bottom <= top + box.clientHeight };
        })()`);
        expect(inner, 'the container scrolled the least that shows its field').toMatchObject({ visible: true });
        expect((inner as { top: number }).top).toBeGreaterThan(0);
        expect(await sandbox.call('focus', 'far')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        const far = await inView<{ top: number; visible: boolean }>(page, browserName, `(() => {
            const r = document.getElementById('far').getBoundingClientRect();
            return { top: document.scrollingElement.scrollTop, visible: r.top >= 0 && r.bottom <= document.documentElement.clientHeight };
        })()`);
        expect(far, "the view's own document scrolled the least that shows the field").toMatchObject({ visible: true });
        expect((far as { top: number }).top).toBeGreaterThan(1000);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        expect(await sandbox.call('scroll', 'box', 7)).toBe(true);
        await waitInView(page, browserName, `document.getElementById('box').scrollTop === 7`);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
    });

    // A form's controls shadow its own properties by their ids (`form.scrollTop` is the control with that id), so the
    // reveal reads a scroller's offsets and sizes through the platform's accessors, never as properties of the element.
    test("set({ focus }) reveals its target inside a form that scrolls, whatever the ids of the form's controls", async ({ sandbox, page, browserName }) => {
        await hostLayout(page, 300);
        const shadows = ['scrollTop', 'scrollLeft', 'scrollHeight', 'scrollWidth', 'clientHeight', 'clientWidth', 'clientTop', 'clientLeft'];
        const hidden = shadows.map(id => `<input type="hidden" id="${id}">`).join('');
        await mountGuest(sandbox, 'sealed', browserName, app(`<input id="first" style="${at(20, 24)}"><form id="box" style="${at(60, 100)};overflow:auto">${hidden}<div style="height:600px"></div><input id="inner" style="width:100px"></form>`));
        const box = (await page.locator('web-sandbox').boundingBox())!;
        await page.mouse.click(box.x + 200, box.y + 32);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        expect(await sandbox.call('focus', 'inner')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'inner'`);
        const inner = await inView<{ shadowed: boolean; top: number; visible: boolean }>(page, browserName, `(() => {
            const read = (name) => Object.getOwnPropertyDescriptor(Element.prototype, name).get;
            const form = document.getElementById('box'), r = document.getElementById('inner').getBoundingClientRect();
            const top = form.getBoundingClientRect().top + read('clientTop').call(form);
            return { shadowed: typeof form.scrollTop !== 'number', top: read('scrollTop').call(form), visible: r.top >= top && r.bottom <= top + read('clientHeight').call(form) };
        })()`);
        expect(inner, 'the form scrolled the least that shows its field').toMatchObject({ shadowed: true, visible: true });
        expect((inner as { top: number }).top).toBeGreaterThan(0);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
    });

    test('a label toggles its checkbox and radio and focuses its text field, and the guest hears the same events as before', async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        // the page's file choosers, heard from here on: the listener is in place long before the click that opens one
        const choosers: unknown[] = [];
        page.on('filechooser', (chooser) => choosers.push(chooser));
        const box = await mountGuest(sandbox, 'sealed', browserName, app([
            `<label id="lc" for="c" style="${at(60, 30)}">check</label><input type="checkbox" id="c" style="${at(1300, 20, 50, 20)}">`,
            `<label id="lr" for="r" style="${at(100, 30)}">radio</label><input type="radio" name="g" id="r" style="${at(1330, 20, 50, 20)}">`,
            `<label id="lt" for="tx" style="${at(140, 30)}">text</label><input id="tx" style="${at(1360, 24)}">`,
            `<label id="lw" style="${at(180, 30)}"><span id="sw">wrapped</span><input type="checkbox" id="w" style="${at(1200, 20, 0, 20)}"></label>`,
            `<label id="ld" for="d" style="${at(220, 30)}">disabled</label><input type="checkbox" disabled id="d" style="${at(1250, 20, 50, 20)}">`,
            `<label id="ls" for="s" style="${at(260, 30)}">select</label><select id="s" style="${at(1100, 24)}"><option>a</option><option>b</option></select>`,
            `<label id="lb" for="b" style="${at(300, 30)}">submit</label><form id="f"><button id="b" style="${at(1150, 30)}">go</button></form>`,
            `<label id="lf" for="fl" style="${at(340, 30)}">file</label><input type="file" id="fl" style="${at(1050, 30)}">`,
            `<label id="li" for="ib" style="${at(380, 30)}"><button id="bi" type="button">inner</button> label</label><input type="checkbox" id="ib" style="${at(1000, 20, 50, 20)}">`,
        ].join('')));
        const clickAt = async (y: number) => {
            await page.mouse.click(box.x + 200, box.y + y);
            await page.waitForTimeout(200);
        };
        const expected = (label: string, control: string, checked: boolean) => [['click', label, false, ''], ['click', control, checked, 'on'], ['input', control, checked, 'on'], ['change', control, checked, 'on']];
        const withoutFocus = (heard: [string, string, boolean, string][]) => heard.filter(([type]) => type !== 'focusin');
        await clickAt(75);
        let heard = await drain(sandbox);
        expect(withoutFocus(heard), 'the checkbox by its label').toEqual(expected('lc', 'c', true));
        expect(heard.some(([type, id]) => type === 'focusin' && id === 'c'), 'the checkbox has the focus').toBe(true);
        await clickAt(115);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'the radio by its label').toEqual(expected('lr', 'r', true));
        await clickAt(155);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'the text field by its label: no input or change').toEqual([['click', 'lt', false, ''], ['click', 'tx', false, '']]);
        expect(await inView(page, browserName, `document.activeElement && document.activeElement.id`), 'the text field has the focus').toBe('tx');
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
        await page.keyboard.type('hi');
        heard = await drain(sandbox);
        expect(heard.filter(([type]) => type === 'input').at(-1), 'what the user types into it reaches the guest').toEqual(['input', 'tx', false, 'hi']);
        await page.evaluate(() => window.scrollTo(0, 0)); // the user's typing in the off-screen field brought it into the window (the residual)
        await clickAt(195);
        heard = await drain(sandbox);
        // the text field's change first: the user's edit, committed as the focus leaves it
        expect(withoutFocus(heard), 'a checkbox inside its label, by a click on the label').toEqual([['change', 'tx', false, 'hi'], ...expected('lw', 'w', true)]);
        await clickAt(235);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'a disabled checkbox: the label click only').toEqual([['click', 'ld', false, '']]);
        await clickAt(275);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'a select by its label: its click, no input or change').toEqual([['click', 'ls', false, ''], ['click', 's', false, 'a']]);
        expect(await inView(page, browserName, `document.activeElement && document.activeElement.id`), 'the select has the focus').toBe('s');
        await clickAt(315);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'a submit button by its label: its click and its form\'s submit').toEqual([['click', 'lb', false, ''], ['click', 'b', false, ''], ['submit', 'f', false, '']]);
        // the view's click() on the file input runs inside the user's activation, which its picker needs
        expect(await inView(page, browserName, `(() => { window.__active = []; document.getElementById('fl').addEventListener('click', () => window.__active.push(navigator.userActivation ? navigator.userActivation.isActive : true)); return true; })()`)).toBe(true);
        await clickAt(355);
        expect(await inView(page, browserName, 'window.__active'), "the relayed click on the file input, inside the user's activation").toEqual([true]);
        await expect.poll(() => choosers.length, { message: 'a file input by its label opens its picker', timeout: 5000 }).toBe(1);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), 'a file input by its label: its click').toEqual([['click', 'lf', false, ''], ['click', 'fl', false, '']]);
        const inner = await inView<{ x: number; y: number }>(page, browserName, `(() => { const r = document.getElementById('bi').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await page.mouse.click(box.x + (inner as { x: number }).x, box.y + (inner as { y: number }).y);
        heard = await drain(sandbox);
        expect(withoutFocus(heard), "a button inside a label: the button's click alone, as the browser activates no label there").toEqual([['click', 'bi', false, '']]);
        expect(await inView(page, browserName, `[document.getElementById('c').checked, document.getElementById('r').checked, document.getElementById('w').checked, document.getElementById('d').checked, document.getElementById('ib').checked]`)).toEqual([true, true, true, false, false]);
        expect(await scrollY(page), "the host page's scroll position").toBe(0);
    });

    // The guest's acts alone, with no key of the user's and no press of theirs on the field: set({ focus }) of a field
    // outside the window, set({ css }) that moves the focused field further, set({ value }) into it, and a render whose
    // `:focus` rule moves the field it then focuses. The user's only act is a press on a button at the view's top, which
    // gives the view the window's focus.
    test("the guest's set({ focus }), set({ css }), set({ value }) and render(), with no key of the user's, leave the host page where it was", async ({ sandbox, page, browserName }) => {
        await hostLayout(page, 1400, 3000);
        const box = await mountGuest(sandbox, 'sealed', browserName, app(`<button id="first" style="${at(60, 40)}">Start</button><input id="far" style="${at(1000, 24)}">`));
        await page.mouse.click(box.x + 200, box.y + 80);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        const settled = async (what: string) => {
            await page.waitForTimeout(300);
            expect(await scrollY(page), `${what}: the host page's scroll position`).toBe(0);
        };
        expect(await sandbox.call('focus', 'far')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await settled('set({ focus }) of a field outside the window');
        expect(await sandbox.call('set', 'far', { css: { top: '1370px' } })).toBe(true);
        await waitInView(page, browserName, `document.getElementById('far').getBoundingClientRect().top > 1300`);
        await settled('set({ css }) of the focused field');
        expect(await sandbox.call('set', 'far', { value: 'a value the guest wrote' })).toBe(true);
        await waitInView(page, browserName, `document.getElementById('far').value === 'a value the guest wrote'`);
        await settled('set({ value }) of the focused field');
        expect(await sandbox.call('paint', app(`<style>#far:focus{top:1370px !important}</style><input id="far" style="${at(60, 24)}"><p id="again">again</p>`))).toBe(true);
        await waitInView(page, browserName, `!!document.getElementById('again')`);
        expect(await sandbox.call('focus', 'far')).toBe(true);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far' && document.getElementById('far').getBoundingClientRect().top > 1300`);
        await settled('render() of a :focus rule that moves the field, then set({ focus })');
        expect(await hostClicks(page), "the host page's control").toEqual([]);
    });
});

/**
 * The residual `userKeys` (the `scrollPosition` row covers strict and sealed mode's view), the user's own Tab: it reveals the
 * control it lands on, and their key in a focused field reveals its caret, through the host page as in any frame.
 */
for (const mode of VIEW_MODES) test.describe(`${mode} mode: the user's own Tab and typing reveal an off-screen field (the residual userKeys)`, () => {
    test.use({ build: buildOfMode(mode) });

    test("the residual: the user's own Tab to an off-screen control scrolls the host page, as in any frame", async ({ sandbox, page, browserName }) => {
        await hostLayout(page);
        const box = await mountGuest(sandbox, mode, browserName, app(`<input id="first" style="${at(60, 24)}"><input id="far" style="${at(1370, 24)}">`));
        await page.mouse.click(box.x + 200, box.y + 72);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'first'`);
        await page.keyboard.press('Tab');
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'far'`);
        await page.waitForTimeout(300);
        expect(await scrollY(page), "the user's Tab brought the field into the window").toBeGreaterThan(0);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.keyboard.type('x');
        await waitInView(page, browserName, `document.getElementById('far').value === 'x'`);
        await page.waitForTimeout(300);
        expect(await scrollY(page), "the user's typing in the focused field brought it into the window").toBeGreaterThan(0);
    });
});

/**
 * The residual `userKeys`, a stated limit by the owner's ruling (BD12:EMBEDDER-1, BD12:EMBEDDER-3): the user presses a
 * field in the window, the guest moves the field or its caret into the part of its box outside the window, and the
 * user's key has the browser reveal the caret through the host page. The guest chooses the amount; the bound the docs
 * state is the element's own box, a point of which the reveal brings into the window. The host page is tall enough to
 * scroll past the element, so the bound is not the page's end.
 */
for (const mode of VIEW_MODES) test.describe(`${mode} mode: the user's key reveals the caret wherever the guest put it (the residual userKeys)`, () => {
    test.use({ build: buildOfMode(mode) });

    const TALL = 'position:absolute;top:60px;left:50px;width:300px;height:1300px;margin:0;box-sizing:border-box';
    const ROUTES: { name: string; markup: string; css?: Record<string, string> }[] = [
        { name: 'set({ css }) moves the focused field', markup: app(`<input id="f" style="${at(60, 24)}">`), css: { top: '1370px' } },
        { name: 'a static :focus rule moves the field', markup: app(`<style>#f:focus{top:1370px !important}</style><input id="f" style="${at(60, 24)}">`) },
        { name: 'a :focus rule moves the caret inside the unmoved field', markup: app(`<style>#f:focus{padding-top:1200px !important}</style><textarea id="f" style="${TALL}"></textarea>`) },
    ];

    for (const route of ROUTES) test(`${route.name}: the user's key scrolls the host page, and the element's box stays in the window`, async ({ sandbox, page, browserName }) => {
        await hostLayout(page, 1400, 3000);
        const box = await mountGuest(sandbox, mode, browserName, route.markup);
        await page.mouse.click(box.x + 200, box.y + 72);
        await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'f'`);
        if (route.css) expect(await sandbox.call('set', 'f', { css: route.css })).toBe(true);
        await page.waitForTimeout(300);
        expect(await scrollY(page), 'before the key: the host page has not moved').toBe(0);
        await page.keyboard.type('x');
        await waitInView(page, browserName, `document.getElementById('f').value === 'x'`);
        await page.waitForTimeout(300);
        const after = await page.evaluate(() => {
            const r = document.querySelector('web-sandbox')!.getBoundingClientRect();
            return { scrollX: window.scrollX, scrollY: window.scrollY, top: r.top, bottom: r.bottom, shown: window.innerHeight };
        });
        expect(after.scrollY, "the user's key revealed the caret through the host page").toBeGreaterThan(0);
        expect(after.scrollX, 'no horizontal scroll of the host page').toBe(0);
        expect(after.bottom > 0 && after.top < after.shown, `the element's box intersects the window: ${JSON.stringify(after)}`).toBe(true);
        const inputs = (await drain(sandbox)).filter(([type]) => type === 'input');
        expect(inputs.map(([, id, , value]) => `${id}=${value}`), 'the key reached the guest').toEqual(['f=x']);
    });
});
