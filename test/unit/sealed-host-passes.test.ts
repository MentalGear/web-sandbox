import '@src/network'; // the network build: strict mode is the positive control (ADR-009)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moduleSpecifierEdits } from '@src/lib/module-specifiers';
import { cssReferences, cssUrlReferences } from '@src/lib/css-references';
import { dynamicImportAt, entryHoldsNoImport, importExpressionAt, pastTrivia } from '@src/lib/entry-imports';
import { virtualPathOf } from '@src/lib/references';
import { startWith } from './start-app';
import { announceView } from './served-view';
import { viewStylesheets } from '@src/lib/file-rewrites';

/**
 * Design 03, "A thinner host" (step 3.7): a sealed build's host realm runs none of the passes that read guest text. The
 * entry scan runs in the worker's prelude, the stylesheet scans and the cut in the view (view-passes.ts), the module
 * rewrite nowhere, and the store counts the bytes given (FileQuota). Every function of the host realm that reads such
 * text is watched here at run time (each wrapped in a spy that calls the original) over a sealed app's whole life in the
 * host page: start() of an app whose modules import each other and whose stylesheets name its
 * files and the network; its build; the view's announcement and INIT_VIEW; a guest's writes of a module and a stylesheet,
 * their commit and the next build. None is called. Strict mode, the positive control, calls each of them. The call graph's
 * half is test/unit/host-passes.test.ts.
 */

vi.mock('@src/lib/module-specifiers', async (original) => {
    const actual = await original<typeof import('@src/lib/module-specifiers')>();
    return { ...actual, moduleSpecifierEdits: vi.fn(actual.moduleSpecifierEdits) };
});
vi.mock('@src/lib/css-references', async (original) => {
    const actual = await original<typeof import('@src/lib/css-references')>();
    return { ...actual, cssReferences: vi.fn(actual.cssReferences), cssUrlReferences: vi.fn(actual.cssUrlReferences) };
});
vi.mock('@src/lib/entry-imports', async (original) => {
    const actual = await original<typeof import('@src/lib/entry-imports')>();
    return { ...actual, dynamicImportAt: vi.fn(actual.dynamicImportAt), importExpressionAt: vi.fn(actual.importExpressionAt), pastTrivia: vi.fn(actual.pastTrivia), entryHoldsNoImport: vi.fn(actual.entryHoldsNoImport) };
});
vi.mock('@src/lib/file-rewrites', async (original) => {
    const actual = await original<typeof import('@src/lib/file-rewrites')>();
    return { ...actual, viewStylesheets: vi.fn(actual.viewStylesheets) };
});
vi.mock('@src/lib/references', async (original) => {
    const actual = await original<typeof import('@src/lib/references')>();
    return { ...actual, virtualPathOf: vi.fn(actual.virtualPathOf) };
});

const WATCHED = { moduleSpecifierEdits, cssReferences, cssUrlReferences, dynamicImportAt, importExpressionAt, pastTrivia, entryHoldsNoImport, viewStylesheets, virtualPathOf } as unknown as Record<string, ReturnType<typeof vi.fn>>;
const called = () => Object.entries(WATCHED).filter(([, spy]) => spy.mock.calls.length > 0).map(([name]) => name).sort();

const FILES = {
    'main.js': "sandboxView.render('<link rel=\"stylesheet\" href=\"a.css\">');",
    'b.js': "import { c } from './c.js'; export default c;",
    'c.js': 'export const c = 1;',
    'a.css': '@import url(b.css); p { background: url(i.png) } q { background: url(https://n.example/x.png) }',
    'b.css': '@font-face { font-family: f; src: url(f.woff2) } r { mask: url(../i.png) }',
    'i.png': 'x',
    'f.woff2': 'x',
};

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const spy of Object.values(WATCHED)) spy.mockClear();
});
afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

async function mount() {
    const { defineWebSandbox } = await import('@src/host');
    defineWebSandbox({ documentUrl: '/sealed-document.html' });
    const el = document.createElement('web-sandbox') as any;
    document.body.appendChild(el);
    return el;
}

/** A guest's write on a port of the current environment, as its broker sends it (jsdom loads no frame). */
function guestWrite(el: any, path: string, entry: string) {
    const { port1 } = new MessageChannel();
    el._port = port1;
    el._onGuestMessage(port1, () => {}, { type: 'RPC_REQ', id: 1, method: 'sandbox:write', args: [{ change: 'write', path, entry }] }, null);
    port1.close();
}

/** One app's life in the host page: start(), the build, the view's announcement, two guest writes, their commit, a rebuild. */
async function life(mode: 'sealed' | 'strict') {
    const el = await mount();
    startWith(el, { mode, entry: 'main.js', guestWrites: true }, { files: FILES });
    if (mode === 'sealed') announceView(el); // INIT_VIEW, which a strict build posts at its wrapper's load
    guestWrite(el, 'd.js', "import './c.js';");
    guestWrite(el, 'd.css', 'p { background: url(i.png) url(https://n.example/y.png) }');
    await new Promise(resolve => setTimeout(resolve, 0));
    el.commitGuestWrites(el.listGuestWrites(), { code: true });
    el.reset();
    if (mode === 'sealed') announceView(el);
    return el;
}

describe("a sealed build's host realm runs no pass that reads guest text (design 03, \"A thinner host\")", () => {
    it('sealed mode: start(), the build, INIT_VIEW, guest writes and their commit call none of the lexers, the scans or the cut', async () => {
        const el = await life('sealed');
        expect(el.listFiles().map((file: any) => file.path)).toContain('d.css'); // the writes were committed
        expect(el._files.quota).toBe('bytes');
        expect(called()).toEqual([]);
    });

    it('strict mode, the positive control: the same life calls each of them in the host page', async () => {
        await life('strict');
        // (importExpressionAt and pastTrivia are called inside their own module, where no spy sees them)
        expect(called()).toEqual(['cssReferences', 'cssUrlReferences', 'dynamicImportAt', 'moduleSpecifierEdits', 'viewStylesheets', 'virtualPathOf']);
    });
});
