import type { Page } from '@playwright/test';
import { test, expect, type SandboxDriver } from './fixture';
import { clickInSandbox, inView, waitInView } from './strict-view';

/**
 * What the guest's CSS can make of the browser's own state of the view's controls (INHERITED_CONTEXT.autofill,
 * BD8:ISO-1). Chromium sets `:autofill` on every field it previews or fills and keeps it after the view's value model
 * undid the fill, and a preview turns `:placeholder-shown` off; a guest rule on either, or `field-sizing: content`, is
 * layout the guest reads back (scroll extents, `rect`), one bit a field of the user's saved data. The view applies no rule
 * of the guest's that names a pseudo-class or pseudo-element off its allowlists (VIEW_SELECTOR_PSEUDO_CLASSES), in a
 * <style> or in a linked registered stylesheet and the ones it imports, on every engine: every registered stylesheet is
 * made admitted, so whatever loads its URL loads no such rule. `allowFieldContentStyles`, true by default (the owner's
 * decision), admits `:placeholder-shown` and keeps `field-sizing` (the row's residual `fieldContent`); `false` takes
 * both out (VIEW_STYLE_ADMISSIONS). `:autofill` and its aliases are out whatever the grant. After a fill every control the
 * browser can fill but the one the user is in is a new element, whether the fill reached it or not (BD9:ISO-2), so no state
 * a new element lacks (below, a last remembered size, which `content-visibility` and `contain-intrinsic-size: auto` lay
 * out) says which fields the fill reached; test/unit/view-state-selectors.test.ts holds what the new elements keep. The
 * browser's own preview and fill of a saved profile need a seeded profile, which CI has none of (DevTools'
 * Autofill.trigger, which Chromium's full build has, fills nothing in the view's frame): docs/research/29_autofill
 * measures them. Below the fill is stood in for, as the unit tests do: script in the view writes the fill's values with
 * trusted `input` events (`execCommand`), and an init script makes `matches()` report the engine's fill state for the
 * fields it wrote, from before the view's bootstrap takes the method.
 */

const STYLE = '<style>#p:placeholder-shown { height: 31px; } #o:autofill { height: 38px; } #o:-webkit-autofill { height: 38px; } '
    + '#k { color: rgb(1, 2, 3); } input { field-sizing: content; } @media all { form:has(:autofill) #k { width: 91px; } }</style>';
const LINKED = '#p:placeholder-shown { width: 77px; } #k { background-color: rgb(4, 5, 6); } textarea { field-sizing: content; } .x:nth-child(1 of :placeholder-shown) { color: red; }';
const FORM = `${STYLE}<link rel="stylesheet" href="app.css"><form id="f"><input id="o"><input id="p" placeholder="P"><input id="k" style="field-sizing: content; width: 40px"><textarea id="t"></textarea></form><p id="ready">ready</p>`;

// Rules on a state of the browser's, and allowed ones beside them: at the top level, in a list that holds both, nested.
const STATE_RULES = '#o:autofill { height: 38px; } #p:placeholder-shown { width: 77px; } form:has(:autofill) #k { width: 91px; } '
    + 'textarea { field-sizing: content; } @media all { #o:-webkit-autofill { width: 5px; } #o { outline-color: rgb(1, 1, 1); } } '
    + '#t { & :placeholder-shown { width: 6px; } color: rgb(2, 2, 2); }';
// The sheets the view's document has, every rule at every depth and of every import: the text of those on `:autofill` or
// an alias, whether one names `:placeholder-shown` or declares `field-sizing`, and the imports' count.
const SHEET_RULES = `(() => {
    const rules = [];
    let imports = 0;
    const walk = (list) => { for (const rule of list) { rules.push(rule.cssText); if (rule.cssRules) walk(rule.cssRules); if (rule.styleSheet) { imports++; walk(rule.styleSheet.cssRules); } } };
    for (const sheet of document.adoptedStyleSheets) walk(sheet.cssRules);
    for (const sheet of document.styleSheets) walk(sheet.cssRules);
    return {
        autofillRules: rules.filter(text => /autofill/.test(text)).join(' | '),
        placeholderShown: rules.some(text => /placeholder-shown/.test(text)),
        fieldSizing: rules.some(text => /field-sizing/.test(text)),
        imports,
    };
})()`;
// A registered stylesheet that names another encoding than the UTF-8 its bytes are (BD9:ISO-1): a UTF-8 BOM, then
// `@charset "gbk"`, then rules on a state of the browser's inside a string of its UTF-8 text, where GBK reads `中\` as two
// characters and so ends the string before them. The view admits its UTF-8 text and the browser parses that text: none of
// them applies (every encoding: test/e2e/view-stylesheet-encoding.spec.ts).
const HIDDEN_IN_A_STRING = '#o:not(:autofill){height:38px}#p:placeholder-shown{width:77px}#q:not(:-webkit-autofill){width:55px}';
const NAMES_GBK = `\uFEFF@charset "gbk";\n#k{color:rgb(4,5,6)}\na{--x:"中\\"}${HIDDEN_IN_A_STRING}b{--y:\\""}\n`;
// Whether the engine has `field-sizing` at all: one that does not drops the declaration as it parses it.
const HAS_FIELD_SIZING = `'fieldSizing' in document.documentElement.style`;

/** Sealed mode with `markup` rendered by the entry, `app.css` registered, and the grant as `grants` says. */
async function mountSealed(sandbox: SandboxDriver, browserName: string, markup: string, grants: Record<string, unknown>) {
    expect(await sandbox.registerFiles({
        'app.css': LINKED,
        'main.js': `sandboxView.render(${JSON.stringify(markup)});`,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', ...grants })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
}

// The default (the grant left out) and `false`; `:autofill` and every other state of the browser's are out in both.
for (const granted of [true, false]) {
    const grants = granted ? {} : { allowFieldContentStyles: false };
    test.describe(`allowFieldContentStyles ${granted ? 'left out (true)' : 'false'}`, () => {
        test(`no rule of the guest's on :autofill applies, from a <style> or a linked stylesheet; :placeholder-shown and field-sizing ${granted ? 'apply' : 'do not'}; the others apply`, async ({ sandbox, page, browserName }) => {
            await mountSealed(sandbox, browserName, FORM, grants);
            // the linked sheet is the view's admitted file, which loads after the render
            await waitInView(page, browserName, `getComputedStyle(document.getElementById('k')).backgroundColor === 'rgb(4, 5, 6)'`);
            const sizes = await inView<boolean>(page, browserName, HAS_FIELD_SIZING);
            const seen = await inView<Record<string, unknown>>(page, browserName, `(() => {
                const style = (id) => getComputedStyle(document.getElementById(id));
                return {
                    placeholderShown: document.getElementById('p').matches(':placeholder-shown'),
                    pHeight: style('p').height, pWidth: style('p').width, oHeight: style('o').height, kColor: style('k').color, kWidth: style('k').width,
                    sizing: ${HAS_FIELD_SIZING} ? [style('o').fieldSizing, style('k').fieldSizing, style('t').fieldSizing].join(' ') : 'none',
                    sheets: ${SHEET_RULES},
                };
            })()`);
            const absent = { pHeight: expect.not.stringMatching(/^31px$/), pWidth: expect.not.stringMatching(/^77px$/) };
            expect(seen).toEqual({
                placeholderShown: true,
                ...(granted ? { pHeight: '31px', pWidth: '77px' } : absent),
                oHeight: expect.not.stringMatching(/^38px$/), kColor: 'rgb(1, 2, 3)', kWidth: '40px',
                sizing: !sizes ? 'none' : granted ? 'content content content' : 'fixed fixed fixed',
                sheets: { autofillRules: '', placeholderShown: granted, fieldSizing: granted && sizes, imports: 0 },
            });
        });

        test('a linked stylesheet whose bytes start with a BOM and @charset "gbk" applies no rule its UTF-8 text holds in a string: none on :autofill, :placeholder-shown or :-webkit-autofill', async ({ sandbox, page, browserName }) => {
            const markup = '<link rel="stylesheet" href="app.css"><form><input id="o"><input id="p" placeholder="P"><input id="q"><input id="k"></form><p id="ready">ready</p>';
            expect(await sandbox.registerFiles({ 'app.css': NAMES_GBK, 'main.js': `sandboxView.render(${JSON.stringify(markup)});` })).toBe('ok');
            expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', ...grants })).toBe('ready');
            await waitInView(page, browserName, `!!document.getElementById('ready')`);
            await waitInView(page, browserName, `getComputedStyle(document.getElementById('k')).color === 'rgb(4, 5, 6)'`);
            const seen = await inView<Record<string, unknown>>(page, browserName, `(() => {
                const style = (id) => getComputedStyle(document.getElementById(id));
                // the selectors of the linked sheet's style rules: the hidden rules' text is in the value of a's --x
                const selectors = [];
                for (const rule of document.querySelector('link[rel="stylesheet"]').sheet.cssRules) if (rule.selectorText) selectors.push(rule.selectorText);
                return { oHeight: style('o').height, pWidth: style('p').width, qWidth: style('q').width, selectors };
            })()`);
            expect(seen).toEqual({
                oHeight: expect.not.stringMatching(/^38px$/), pWidth: expect.not.stringMatching(/^77px$/), qWidth: expect.not.stringMatching(/^55px$/),
                selectors: ['#k', 'a'],
            });
        });

        test(`a linked stylesheet that imports another applies the allowed rules of both, and no sheet the view's document loads holds a rule on :autofill${granted ? '' : ', :placeholder-shown or field-sizing'}`, async ({ sandbox, page, browserName }) => {
            expect(await sandbox.registerFiles({
                'theme.css': `@import url(parts.css);\n${STATE_RULES} #k { background-color: rgb(4, 5, 6); }`,
                'parts.css': `${STATE_RULES} #q { color: rgb(7, 8, 9); }`,
                'main.js': `sandboxView.render(${JSON.stringify('<link rel="stylesheet" href="theme.css"><form><input id="o"><input id="p" placeholder="P"><input id="k"><textarea id="t"></textarea></form><p id="q">q</p><p id="ready">ready</p>')});`,
            })).toBe('ok');
            expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', ...grants })).toBe('ready');
            await waitInView(page, browserName, `!!document.getElementById('ready')`);
            // the allowed rules of both stylesheets apply: the linked one's, and the one it imports
            await waitInView(page, browserName, `getComputedStyle(document.getElementById('k')).backgroundColor === 'rgb(4, 5, 6)' && getComputedStyle(document.getElementById('q')).color === 'rgb(7, 8, 9)'`);
            const sizes = await inView<boolean>(page, browserName, HAS_FIELD_SIZING);
            const seen = await inView<Record<string, unknown>>(page, browserName, `(() => {
                const style = (id) => getComputedStyle(document.getElementById(id));
                return {
                    sheets: ${SHEET_RULES},
                    oHeight: style('o').height, pWidth: style('p').width, kWidth: style('k').width, oWidth: style('o').width,
                    oOutline: style('o').outlineColor, tColor: style('t').color,
                    sizing: ${HAS_FIELD_SIZING} ? style('t').fieldSizing : 'none',
                };
            })()`);
            expect(seen).toEqual({
                sheets: { autofillRules: '', placeholderShown: granted, fieldSizing: granted && sizes, imports: 1 },
                oHeight: expect.not.stringMatching(/^38px$/), pWidth: granted ? '77px' : expect.not.stringMatching(/^77px$/),
                kWidth: expect.not.stringMatching(/^91px$/), oWidth: expect.not.stringMatching(/^5px$/),
                oOutline: 'rgb(1, 1, 1)', tColor: 'rgb(2, 2, 2)', sizing: !sizes ? 'none' : granted ? 'content' : 'fixed',
            });
            // What the link's URL names is admitted whoever loads it: the same URL linked again, outside any render of the
            // guest's, loads a sheet and an import that hold no rule the admission leaves out either.
            await inView(page, browserName, `(() => {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.id = 'again';
                link.href = document.querySelector('link[rel="stylesheet"]').href;
                document.head.appendChild(link);
                return true;
            })()`);
            await waitInView(page, browserName, `(() => { const sheet = document.getElementById('again').sheet; try { return !!sheet && sheet.cssRules.length > 0 && !!sheet.cssRules[0].styleSheet && sheet.cssRules[0].styleSheet.cssRules.length > 0; } catch { return false; } })()`);
            expect(await inView(page, browserName, SHEET_RULES)).toEqual({ autofillRules: '', placeholderShown: granted, fieldSizing: granted && sizes, imports: 2 });
        });
    });
}

// Every kind of rule the admission walks and writes from its own fields (the grouping rules, `@scope` and a style rule that
// nests rules), each holding a rule on a state of the browser's beside an allowed one, which declares a custom property
// named for its kind; `@scope` with a state in either bound too; and the kinds nested in one another, and in a style rule.
// A kind the view does not write (`@-moz-document`, where an engine parses it in a page's sheet) is left out with what it
// holds, so only its state rule is asked about. A rule left out declares `--left`.
const STATE_INSIDE = '#o:autofill { --left: 1; } #o:-webkit-autofill { --left: 2; } form:has(:autofill) #o { --left: 3; } #o:not(:autofill) { --left: 4; }';
const KINDS: [kind: string, wrap: (rules: string) => string][] = [
    ['media', rules => `@media all { ${rules} }`],
    ['supports', rules => `@supports (display: block) { ${rules} }`],
    ['layer', rules => `@layer l { ${rules} }`],
    ['container', rules => `@container (min-width: 0px) { ${rules} }`],
    ['scope', rules => `@scope (#f) { ${rules} }`],
    ['starting-style', rules => `@starting-style { ${rules} }`],
    ['nesting', rules => `#f { --x: 0; ${rules} }`],
];
const kept = (kind: string) => `#o { --kept-${kind}: 1; }`;
const deep = (rules: string) => {
    let text = rules;
    for (let i = KINDS.length - 1; i >= 0; i--) text = KINDS[i]![1](text);
    return text;
};
const EVERY_KIND = [
    ...KINDS.map(([kind, wrap]) => wrap(`${STATE_INSIDE} ${kept(kind)}`)),
    // the bounds of a scope: a state in its root or its limit leaves the scope out, its own rules with it
    '@scope (#o:autofill) { :scope { --left: 5; } } @scope (#o) to (:-webkit-autofill) { :scope { --left: 6; } } @scope (form:has(:autofill)) to (.x) { #o { --left: 7; } }',
    '@scope (#o:not(:autofill)) { :scope { --left: 8; } } @scope (#f) to (:not(:autofill)) { #o { --left: 9; } }',
    '@scope (#o) to (.x) { :scope { --kept-bounds: 1; } } @scope { #o { --kept-unbound: 1; } }',
    deep(`${STATE_INSIDE} @scope (#o:autofill) { :scope { --left: 10; } } ${kept('deep')}`),
    // a style rule that nests a grouping rule and a scope
    '#f { --y: 0; @media all { & #o:autofill { --left: 11; } } @scope (#o:autofill) { :scope { --left: 12; } } @scope (#o) { :scope { --kept-nested-scope: 1; } } }',
    `@-moz-document url-prefix() { ${STATE_INSIDE} }`,
].join('\n');
const KEPT = [...KINDS.map(([kind]) => `--kept-${kind}`), '--kept-bounds', '--kept-unbound', '--kept-deep', '--kept-nested-scope'];

test("every kind of rule the admission walks keeps no rule on :autofill, in its prelude or its rules, at any depth, from a <style>, a linked stylesheet or one it imports; the allowed rules beside them stay", async ({ sandbox, page, browserName }) => {
    expect(await sandbox.registerFiles({
        'app.css': `@import url(parts.css);\n${EVERY_KIND}`,
        'parts.css': EVERY_KIND,
        'main.js': `sandboxView.render(${JSON.stringify(`<style>${EVERY_KIND}</style><link rel="stylesheet" href="app.css"><form id="f"><input id="o"></form><p id="ready">ready</p>`)});`,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(page, browserName, `!!document.getElementById('ready')`);
    // the linked stylesheet is the view's admitted file, which loads after the render, and its import after it
    await waitInView(page, browserName, `(() => { try { const sheet = document.querySelector('link[rel="stylesheet"]').sheet; return !!sheet && !!sheet.cssRules[0].styleSheet && sheet.cssRules[0].styleSheet.cssRules.length > 0; } catch { return false; } })()`);
    // the text of each source's rules: the <style>'s adopted sheet, the linked one's (after its @import) and the import's
    const seen = await inView<Record<string, { stateRules: string[]; kept: string[] }>>(page, browserName, `(() => {
        const textOf = (sheets) => { let text = ''; for (const sheet of sheets) for (const rule of sheet.cssRules) text += rule.cssText + '\\n'; return text; };
        const link = document.querySelector('link[rel="stylesheet"]').sheet;
        const sources = { style: textOf(document.adoptedStyleSheets), link: textOf([link]), imported: textOf([link.cssRules[0].styleSheet]) };
        const out = {};
        for (const [source, text] of Object.entries(sources)) {
            const rules = text.split('\\n');
            out[source] = {
                stateRules: rules.filter(line => /autofill|--left/.test(line)),
                kept: ${JSON.stringify(KEPT)}.filter(name => text.includes(name + ':')),
            };
        }
        return out;
    })()`);
    const expected = { stateRules: [], kept: KEPT };
    expect(seen).toEqual({ style: expected, link: expected, imported: expected });
});

// BD9:ISO-2. Each field in a 10 px scroller of its own, whose extent the guest reads back from its scroll events; a field
// out of focus skips its contents once the guest sets `--cv`, and is then as large as its last remembered size, which a
// new element has none of (50 px instead, on the engines that keep one: Chromium and WebKit).
const REMEMBERED = '<style>input { font: 16px monospace; padding: 0; border: 0; contain-intrinsic-size: auto 50px auto 50px; } '
    + 'input:not(:focus) { content-visibility: var(--cv, visible); } .s { width: 10px; height: 10px; overflow: hidden; }</style>';
const FIELDS = ['name', 'org', 'line2'];
const REMEMBERED_FORM = `${REMEMBERED}<form id="f">${FIELDS.map(id => `<div class="s" id="s_${id}"><input id="${id}"></div>`).join('')}</form><p id="ready">ready</p>`;
const REMEMBERED_ENTRY = `
    sandboxView.render(${JSON.stringify(REMEMBERED_FORM)});
    const extents = {};
    for (const id of ${JSON.stringify(FIELDS)}) sandboxView.on('scroll', 's_' + id, (d) => { extents[id] = d.scroll.width + 'x' + d.scroll.height; });
    bridge.expose('skip', () => { sandboxView.set('f', { css: { '--cv': 'hidden' } }); return true; });
    let n = 0;
    bridge.expose('measure', () => {
        n = n ? 0 : 1;
        for (const id of ${JSON.stringify(FIELDS)}) { delete extents[id]; sandboxView.set('s_' + id, { scroll: { top: n, left: n } }); }
        return true;
    });
    bridge.expose('extents', () => ({ ...extents }));
`;
// The stand-in for the engine's fill state: `__standInFill(element)` makes `matches(':autofill')` and
// `matches(':-webkit-autofill')` true for it. Only in the view's document (about:srcdoc, the one frame of a sealed app's
// with that URL), before its bootstrap takes the method.
function standInFill() {
    if (location.href !== 'about:srcdoc') return;
    const filled = new WeakSet<Element>();
    const matches = Element.prototype.matches;
    Object.defineProperty(window, '__standInFill', { value: (element: Element) => filled.add(element) });
    Object.defineProperty(Element.prototype, 'matches', {
        configurable: true,
        writable: true,
        value(this: Element, selector: string) {
            if ((selector === ':autofill' || selector === ':-webkit-autofill') && filled.has(this)) return true;
            return matches.call(this, selector);
        },
    });
}
const FRAMES = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(true), 50))))';

/** What the guest reads back of each field's extent, once every scroller reported one. */
async function extentsOf(sandbox: SandboxDriver, page: Page, browserName: string): Promise<Record<string, string>> {
    await inView(page, browserName, FRAMES);
    expect(await sandbox.call('measure')).toBe(true);
    let extents: Record<string, string> = {};
    await expect.poll(async () => {
        extents = await sandbox.call('extents') as Record<string, string>;
        return FIELDS.every(id => typeof extents[id] === 'string');
    }).toBe(true);
    return extents;
}

/** Sealed mode with REMEMBERED_FORM, its fields laid out once and then skipping their contents, each marked in the view. */
async function mountRemembered(sandbox: SandboxDriver, page: Page, browserName: string, grants: Record<string, unknown>) {
    await page.addInitScript(standInFill);
    expect(await sandbox.registerFiles({ 'main.js': REMEMBERED_ENTRY })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js', ...grants })).toBe('ready');
    await waitInView(page, browserName, `!!document.getElementById('ready') && typeof __standInFill === 'function'`);
    await inView(page, browserName, FRAMES);
    expect(await sandbox.call('skip')).toBe(true);
    await waitInView(page, browserName, `getComputedStyle(document.getElementById('org')).contentVisibility === 'hidden'`);
    // a field that is still the element it was keeps this property: a new element is a new object, whose attributes
    // are the old one's
    await inView(page, browserName, `(() => { for (const id of ${JSON.stringify(FIELDS)}) document.getElementById(id).viewTestOld = true; return true; })()`);
}

/** The user's click into #name, inside its 10 px scroller. */
async function clickIntoName(page: Page, browserName: string) {
    const at = await inView<{ x: number; y: number }>(page, browserName, `(() => { const r = document.getElementById('s_name').getBoundingClientRect(); return { x: r.x + 2, y: r.y + 4 }; })()`);
    if (at === 'no-context') throw new Error('no view');
    await clickInSandbox(page, at.x, at.y);
    await waitInView(page, browserName, `document.activeElement && document.activeElement.id === 'name'`);
}

/** Which of FIELDS are still the elements they were. */
const oldFields = (page: Page, browserName: string) => inView<string[]>(page, browserName, `${JSON.stringify(FIELDS)}.filter(id => document.getElementById(id).viewTestOld === true)`);
const RENEWED = `!document.getElementById('org').viewTestOld || !document.getElementById('line2').viewTestOld`;

for (const granted of [true, false]) {
    const grants = granted ? {} : { allowFieldContentStyles: false };
    test.describe(`allowFieldContentStyles ${granted ? 'left out (true)' : 'false'}: the controls a fill renews (BD9:ISO-2)`, () => {
        test("after a fill the model undid in a field the user is not in, that field and one the fill did not reach read the same through a remembered size: both are new elements, the user's field is not", async ({ sandbox, page, browserName }) => {
            await mountRemembered(sandbox, page, browserName, grants);
            const before = await extentsOf(sandbox, page, browserName);
            expect(before.org).toBe(before.line2);
            await clickIntoName(page, browserName);
            // the fill: the user's field and #org, each with a trusted input event, then the engine's state on both; not #line2
            expect(await inView(page, browserName, `(() => {
                const $ = (id) => document.getElementById(id);
                document.execCommand('insertText', false, 'Saved Name');
                $('org').focus();
                document.execCommand('insertText', false, 'Saved Org');
                $('name').focus();
                __standInFill($('name'));
                __standInFill($('org'));
                return true;
            })()`)).toBe(true);
            await waitInView(page, browserName, RENEWED);
            const after = await extentsOf(sandbox, page, browserName);
            expect({ org: after.org, old: await oldFields(page, browserName) }).toEqual({ org: after.line2, old: ['name'] });
            const $ = (id: string) => `document.getElementById('${id}').value`;
            expect(await inView(page, browserName, `[${$('name')}, ${$('org')}, ${$('line2')}, document.activeElement.id]`)).toEqual(['Saved Name', '', '', 'name']);
        });

        test("a fill that reached only the user's field renews the others as one that reached them; what the user types renews nothing", async ({ sandbox, page, browserName }) => {
            await mountRemembered(sandbox, page, browserName, grants);
            await clickIntoName(page, browserName);
            await page.keyboard.type('ab');
            await waitInView(page, browserName, `document.getElementById('name').value === 'ab'`);
            const typed = await extentsOf(sandbox, page, browserName);
            expect({ org: typed.org, old: await oldFields(page, browserName) }).toEqual({ org: typed.line2, old: FIELDS });
            expect(await inView(page, browserName, `(() => {
                document.execCommand('selectAll');
                document.execCommand('insertText', false, 'Saved Name');
                __standInFill(document.getElementById('name'));
                return true;
            })()`)).toBe(true);
            await waitInView(page, browserName, RENEWED);
            const after = await extentsOf(sandbox, page, browserName);
            expect({ org: after.org, old: await oldFields(page, browserName) }).toEqual({ org: after.line2, old: ['name'] });
        });
    });
}
