import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';

/**
 * What the guest's CSS can make of the browser's own state of the view's controls (INHERITED_CONTEXT.autofill,
 * BD8:ISO-1). Chromium sets `:autofill` on every field it previews or fills and keeps it after the view's value model
 * undid the fill, and a preview turns `:placeholder-shown` off; a guest rule on either, or `field-sizing: content`, is
 * layout the guest reads back (scroll extents, `rect`), one bit a field of the user's saved data. The view applies no rule
 * of the guest's that names a pseudo-class or pseudo-element off its allowlists (VIEW_SELECTOR_PSEUDO_CLASSES), in a
 * <style> or in a linked registered stylesheet and the ones it imports, and no `field-sizing` (VIEW_STATE_PROPERTIES), on
 * every engine: every registered stylesheet is made admitted, so whatever loads its URL loads no such rule. A field
 * the browser filled and the model undid is replaced (test/unit/view-state-selectors.test.ts). The browser's own preview
 * and fill of a saved profile need a seeded profile, which CI has none of (DevTools' Autofill.trigger, which Chromium's
 * full build has, fills nothing in the view's frame): docs/research/29_autofill/probe-state-layout.mjs measures them.
 */

const STYLE = '<style>#p:placeholder-shown { height: 31px; } #o:autofill { height: 38px; } #o:-webkit-autofill { height: 38px; } '
    + '#k { color: rgb(1, 2, 3); } input { field-sizing: content; } @media all { form:has(:autofill) #k { width: 91px; } }</style>';
const LINKED = '#p:placeholder-shown { width: 77px; } #k { background-color: rgb(4, 5, 6); } textarea { field-sizing: content; } .x:nth-child(1 of :placeholder-shown) { color: red; }';
const FORM = `${STYLE}<link rel="stylesheet" href="app.css"><form id="f"><input id="o"><input id="p" placeholder="P"><input id="k" style="field-sizing: content; width: 40px"><textarea id="t"></textarea></form><p id="ready">ready</p>`;

/** Sealed mode with `markup` rendered by the entry, `app.css` registered, and `entry` after the render. */
async function mountSealed(sandbox: SandboxDriver, browserName: string, markup: string, entry = '') {
    expect(await sandbox.registerFiles({
        'app.css': LINKED,
        'main.js': `
            const kept = [];
            const keep = (label) => (detail) => { kept.push({ label, detail }); };
            bridge.expose('take', () => kept.splice(0));
            sandboxView.render(${JSON.stringify(markup)});
            ${entry}
        `,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
}

test("no rule of the guest's on a state of the browser's applies, from a <style> or a linked stylesheet, nor field-sizing; the others apply", async ({ sandbox, page, browserName }) => {
    await mountSealed(sandbox, browserName, FORM);
    // the linked sheet is the view's admitted file, which loads after the render
    await waitInView(page, browserName, `getComputedStyle(document.getElementById('k')).backgroundColor === 'rgb(4, 5, 6)'`);
    const seen = await inView<Record<string, string | boolean>>(page, browserName, `(() => {
        const style = (id) => getComputedStyle(document.getElementById(id));
        const rules = [];
        const walk = (list) => { for (const rule of list) { rules.push(rule.cssText); if (rule.cssRules) walk(rule.cssRules); if (rule.styleSheet) walk(rule.styleSheet.cssRules); } };
        for (const sheet of document.adoptedStyleSheets) walk(sheet.cssRules);
        for (const sheet of document.styleSheets) walk(sheet.cssRules);
        return {
            placeholderShown: document.getElementById('p').matches(':placeholder-shown'),
            pHeight: style('p').height, pWidth: style('p').width, kColor: style('k').color, kWidth: style('k').width,
            sizing: 'fieldSizing' in style('k') ? [style('o').fieldSizing, style('k').fieldSizing, style('t').fieldSizing].join(' ') : 'fixed fixed fixed',
            stateRules: rules.filter(text => /autofill|placeholder-shown|field-sizing/.test(text)).join(' | '),
        };
    })()`);
    expect(seen).toEqual({
        placeholderShown: true, pHeight: expect.not.stringMatching(/^31px$/), pWidth: expect.not.stringMatching(/^77px$/),
        kColor: 'rgb(1, 2, 3)', kWidth: '40px', sizing: 'fixed fixed fixed', stateRules: '',
    });
});

// Rules on a state of the browser's, and allowed ones beside them: at the top level, in a list that holds both, nested.
const STATE_RULES = '#o:autofill { height: 38px; } #p:placeholder-shown { width: 77px; } form:has(:autofill) #k { width: 91px; } '
    + 'textarea { field-sizing: content; } @media all { #o:-webkit-autofill { width: 5px; } #o { outline-color: rgb(1, 1, 1); } } '
    + '#t { & :placeholder-shown { width: 6px; } color: rgb(2, 2, 2); }';
// The sheets the view's document has, every rule at every depth and of every import: their text, and the imports' count.
const SHEET_RULES = `(() => {
    const rules = [];
    let imports = 0;
    const walk = (list) => { for (const rule of list) { rules.push(rule.cssText); if (rule.cssRules) walk(rule.cssRules); if (rule.styleSheet) { imports++; walk(rule.styleSheet.cssRules); } } };
    for (const sheet of document.adoptedStyleSheets) walk(sheet.cssRules);
    for (const sheet of document.styleSheets) walk(sheet.cssRules);
    return { stateRules: rules.filter(text => /autofill|placeholder-shown|field-sizing/.test(text)).join(' | '), imports };
})()`;

test("a linked stylesheet that imports another applies the allowed rules of both, and no sheet the view's document loads holds a rule on a state of the browser's", async ({ sandbox, page, browserName }) => {
    expect(await sandbox.registerFiles({
        'theme.css': `@import url(parts.css);\n${STATE_RULES} #k { background-color: rgb(4, 5, 6); }`,
        'parts.css': `${STATE_RULES} #q { color: rgb(7, 8, 9); }`,
        'main.js': `sandboxView.render(${JSON.stringify('<link rel="stylesheet" href="theme.css"><form><input id="o"><input id="p" placeholder="P"><input id="k"><textarea id="t"></textarea></form><p id="q">q</p><p id="ready">ready</p>')});`,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(page, browserName, `!!document.getElementById('ready')`);
    // the allowed rules of both stylesheets apply: the linked one's, and the one it imports
    await waitInView(page, browserName, `getComputedStyle(document.getElementById('k')).backgroundColor === 'rgb(4, 5, 6)' && getComputedStyle(document.getElementById('q')).color === 'rgb(7, 8, 9)'`);
    const seen = await inView<Record<string, unknown>>(page, browserName, `(() => {
        const style = (id) => getComputedStyle(document.getElementById(id));
        return {
            sheets: ${SHEET_RULES},
            oHeight: style('o').height, pWidth: style('p').width, kWidth: style('k').width, oWidth: style('o').width,
            oOutline: style('o').outlineColor, tColor: style('t').color,
            sizing: 'fieldSizing' in style('t') ? style('t').fieldSizing : 'fixed',
        };
    })()`);
    expect(seen).toEqual({
        sheets: { stateRules: '', imports: 1 },
        oHeight: expect.not.stringMatching(/^38px$/), pWidth: expect.not.stringMatching(/^77px$/), kWidth: expect.not.stringMatching(/^91px$/), oWidth: expect.not.stringMatching(/^5px$/),
        oOutline: 'rgb(1, 1, 1)', tColor: 'rgb(2, 2, 2)', sizing: 'fixed',
    });
    // What the link's URL names is admitted whoever loads it: the same URL linked again, outside any render of the guest's,
    // loads a sheet and an import that hold no such rule either.
    await inView(page, browserName, `(() => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.id = 'again';
        link.href = document.querySelector('link[rel="stylesheet"]').href;
        document.head.appendChild(link);
        return true;
    })()`);
    await waitInView(page, browserName, `(() => { const sheet = document.getElementById('again').sheet; try { return !!sheet && sheet.cssRules.length > 0 && !!sheet.cssRules[0].styleSheet && sheet.cssRules[0].styleSheet.cssRules.length > 0; } catch { return false; } })()`);
    expect(await inView(page, browserName, SHEET_RULES)).toEqual({ stateRules: '', imports: 2 });
});
