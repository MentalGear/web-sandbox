import { test, expect } from './fixture';
import { inView, waitInView } from './strict-view';

/**
 * The guest's CSS on the browser's own states of the view's controls applies as any other CSS (INHERITED_CONTEXT.autofill,
 * the residual `fieldPresence`). Whether a field of the user's saved data holds a value, one bit a field, is not a leak
 * (the owner's decision, CONTRIBUTING.md's board rule): a rule on `:autofill`, `:-webkit-autofill` or `:placeholder-shown`,
 * and `field-sizing`, apply from a <style>, a `style` attribute, a linked registered stylesheet and one it imports, on
 * every engine that knows the name.
 * What protects the values, the value model (a value forwarded only as the user entered it into the control they are in),
 * is test/e2e/view-values.spec.ts's. The browser's own preview and fill of a saved profile need a seeded profile, which CI
 * has none of: docs/research/29_autofill measures them, and that the values and their lengths do not reach the guest.
 */

// The rules: each sets a property of its own on a control none of the states hold (no fill, a placeholder shown), so each
// applies where the engine knows its name.
const STYLE = '<style>#o:not(:autofill) { height: 38px; } #w:not(:-webkit-autofill) { height: 39px; } #p:placeholder-shown { width: 77px; } '
    + 'form:has(:placeholder-shown) #k { width: 91px; } #s { field-sizing: content; }</style>';
const LINKED = '@import url(parts.css);\n#q:placeholder-shown { width: 66px; } #r:not(:autofill) { height: 41px; }';
const PARTS = '#u:placeholder-shown { width: 55px; } #v { field-sizing: content; }';
const FORM = `${STYLE}<link rel="stylesheet" href="app.css"><form>`
    + '<input id="o"><input id="w"><input id="p" placeholder="P"><input id="k"><input id="s"><textarea id="t" style="field-sizing: content"></textarea>'
    + '<input id="q" placeholder="Q"><input id="r"><input id="u" placeholder="U"><input id="v">'
    + '</form><p id="ready">ready</p>';

// Whether the engine knows each name: one that does not drops the rule (or the declaration) as it parses it.
const KNOWS = `({
    autofill: CSS.supports('selector(:not(:autofill))'),
    webkitAutofill: CSS.supports('selector(:not(:-webkit-autofill))'),
    fieldSizing: 'fieldSizing' in document.documentElement.style,
})`;

test("the guest's CSS on :autofill, :-webkit-autofill, :placeholder-shown and field-sizing applies from a <style>, a style attribute, a linked stylesheet and one it imports", async ({ sandbox, page, browserName }) => {
    expect(await sandbox.registerFiles({
        'app.css': LINKED,
        'parts.css': PARTS,
        'main.js': `sandboxView.render(${JSON.stringify(FORM)});`,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(page, browserName, `!!document.getElementById('ready')`);
    // the linked sheet and its import load after the render
    await waitInView(page, browserName, `getComputedStyle(document.getElementById('q')).width === '66px' && getComputedStyle(document.getElementById('u')).width === '55px'`);
    const seen = await inView<Record<string, unknown>>(page, browserName, `(() => {
        const style = (id) => getComputedStyle(document.getElementById(id));
        const knows = ${KNOWS};
        return {
            knows,
            oHeight: style('o').height, wHeight: style('w').height, pWidth: style('p').width, kWidth: style('k').width,
            qWidth: style('q').width, rHeight: style('r').height, uWidth: style('u').width,
            sizing: knows.fieldSizing ? [style('s').fieldSizing, style('t').fieldSizing, style('v').fieldSizing].join(' ') : 'none',
        };
    })()`);
    expect(seen).not.toBe('no-context');
    const knows = (seen as { knows: { autofill: boolean; webkitAutofill: boolean; fieldSizing: boolean } }).knows;
    // every engine of the three knows :placeholder-shown and :has()
    expect(seen).toEqual({
        knows,
        oHeight: knows.autofill ? '38px' : expect.any(String),
        wHeight: knows.webkitAutofill ? '39px' : expect.any(String),
        pWidth: '77px',
        kWidth: '91px',
        qWidth: '66px',
        rHeight: knows.autofill ? '41px' : expect.any(String),
        uWidth: '55px',
        sizing: knows.fieldSizing ? 'content content content' : 'none',
    });
    // at least one name of the fill state is the engine's (Chromium and WebKit know both, Firefox :autofill)
    expect(knows.autofill || knows.webkitAutofill).toBe(true);
});
