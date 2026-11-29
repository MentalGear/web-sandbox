import '@src/network'; // the network build: this file tests modes and options the default build does not have (ADR-009)
import { describe, it, expect, vi, afterEach } from 'vitest';
import { startWith } from './start-app';
import { noteViewFiles } from './served-view';

/**
 * The element's warnings that a config or a build brings back (host.ts, _warnOnce): every build of the same config says
 * the same, so each text is said once per element, and each element says it for itself. The config schema's warnings,
 * the import maps', a module the lexer cannot read, cooperative mode without scripts, the view's still stylesheet and
 * `html`'s scripts are pinned beside their subjects; these are the build's others. Sealed mode's view says what it cut of
 * a registered stylesheet (VIEW_FILE_NOTES; design 03, "A thinner host"), which each build's view does again: played here
 * by hand after each build (noteViewFiles), as jsdom runs no view.
 */

const A = 'https://a.example';

async function mount(config: Record<string, unknown>, files: Record<string, string>) {
    const { defineWebSandbox } = await import('@src/host');
    defineWebSandbox({ documentUrl: '/sealed-document.html' });
    const el = document.createElement('web-sandbox') as any;
    startWith(el, config, { files });
    document.body.appendChild(el); // started first: the one build of the first config is the config's mode
    viewNotes(el);
    return el;
}

// Each build's view of sealed mode, noting what it cut (served-view.ts)
const viewNotes = (el: any) => {
    if (el._config.mode === 'sealed') noteViewFiles(el);
};

afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

const CASES: [string, Record<string, unknown>, Record<string, string>, string][] = [
    ['a reference in guest markup to a file of a type its load is not for', { mode: 'cooperative', capabilities: ['allow-scripts'], html: '<script src="x.txt"></script>' }, { 'x.txt': 'a' }, 'guest markup names "x.txt"'],
    ["a registered stylesheet's URL the view drops (strict)", { mode: 'strict' }, { 'a.css': `p { background: url(${A}/x.png) }` }, 'registered stylesheet "a.css"'],
    ["a registered stylesheet's URL the view drops (sealed)", { mode: 'sealed' }, { 'a.css': `p { background: url(${A}/x.png) }` }, 'registered stylesheet "a.css"'],
    ["an origin the host page's policy does not admit", { mode: 'strict', origins: { connect: [A] }, hostContentSecurityPolicy: "connect-src 'self'" }, {}, `origins.connect dropped ${A}`],
];

describe('every warning a build brings back is said once per element', () => {
    it.each(CASES)('%s: once across rebuilds (reset(), a removal and an insertion), and once more for another element', async (_, config, files, text) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const said = () => warn.mock.calls.map(call => String(call[0])).filter(message => message.includes(text));
        const el = await mount(config, files);
        expect(said(), 'the first build says it').toHaveLength(1);
        el.reset();
        viewNotes(el);
        el.remove();
        document.body.appendChild(el);
        viewNotes(el);
        el.reset();
        viewNotes(el);
        expect(said()).toHaveLength(1);
        await mount(config, files);
        expect(said(), 'another element says it for itself').toHaveLength(2);
    });
});
