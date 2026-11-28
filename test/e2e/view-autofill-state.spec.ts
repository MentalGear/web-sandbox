import { test, expect, type SandboxDriver } from './fixture';
import { inView, waitInView } from './strict-view';

/**
 * What the guest's CSS can make of the browser's own state of the view's controls (INHERITED_CONTEXT.autofill,
 * BD8:ISO-1). Chromium sets `:autofill` on every field it previews or fills and keeps it after the view's value model
 * undid the fill, and a preview turns `:placeholder-shown` off; a guest rule on either, or `field-sizing: content`, is
 * layout the guest reads back (scroll extents, `rect`), one bit a field of the user's saved data. The view applies no rule
 * of the guest's that names a pseudo-class or pseudo-element off its allowlists (VIEW_SELECTOR_PSEUDO_CLASSES), in a
 * <style> or in a linked registered stylesheet, and no `field-sizing` (VIEW_STATE_PROPERTIES), on every engine. A field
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
    // the linked sheet is held until its rules are admitted, then has the guest's media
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
