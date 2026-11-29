import { afterEach, describe, expect, it } from 'vitest';
import { cssReferences, keepsUrl, type CssOutline } from '@src/lib/css-references';
import { FileStore, type FileSnapshotEntry } from '@src/lib/files';
import { viewFilesPlan } from '@src/lib/view-passes';
import { createFileRewrites, viewStylesheets } from '@src/lib/file-rewrites';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';
import { isViewFileType, VIEW_OPTIONS } from '@src/lib/in-sandbox-view';

/**
 * The view's cut of a registered stylesheet removes an @import whole where its URL names no file the view makes (BD9:LIM-3):
 * an @import of `""`, the cut's own or the guest's, resolves to the importing sheet, and Chromium's host thread took the
 * square of their number. So no stylesheet the view makes holds an @import of nothing: sealed mode's plan in the view
 * (view-passes.ts, viewFilesPlan) and strict mode's host page (file-rewrites.ts, viewStylesheets) cut the same, by the
 * rule's extent as CSS Syntax reads it (cssReferences, `outline.items`; CssReference.statement). The view's URL of a
 * stylesheet names its bytes after the cut, after a UTF-8 BOM (inSandboxFiles, `utf8Stylesheets`; BD9:ISO-1), so the
 * browser parses the UTF-8 text the cut judged (the engines' reading: test/e2e/view-stylesheet-encoding.spec.ts). The
 * engines' cost: test/e2e/view-css-bounds.spec.ts.
 */

const given = (files: Record<string, string | Uint8Array>) => {
    const store = new FileStore(() => {});
    store.register(files);
    return store.snapshot();
};
const plan = (entries: readonly FileSnapshotEntry[]) => viewFilesPlan(entries, VIEW_OPTIONS.appFiles, cssReferences, keepsUrl);
/** Strict mode's view files for the same app: the store with the network modes' rewrites, then the host's cut. */
const hostCut = (files: Record<string, string | Uint8Array>) => {
    const store = new FileStore(() => {}, createFileRewrites());
    store.register(files);
    return viewStylesheets(store.snapshot().filter(entry => isViewFileType(entry[1])));
};

// jsdom's Blob has no text(): read through FileReader.
const bytesOf = (blob: Blob) => new Promise<Uint8Array>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
});

/** `entries` installed as the view installs them (`utf8Stylesheets` as given), each URL with the bytes it names. */
async function madeBytes(entries: readonly FileSnapshotEntry[], utf8Stylesheets: boolean): Promise<{ urlOf: (path: string) => string; bytes: (path: string) => Uint8Array }> {
    const made = new Map<string, Blob>();
    URL.createObjectURL = (blob: Blob) => {
        const url = `blob:null/made-${made.size + 1}`;
        made.set(url, blob);
        return url;
    };
    const files = inSandboxFiles([...entries], null, null, utf8Stylesheets);
    const read = new Map<string, Uint8Array>();
    for (const [url, blob] of made) read.set(url, await bytesOf(blob));
    return { urlOf: path => files.url(path), bytes: path => read.get(files.url(path))! };
}
const BOM = [0xef, 0xbb, 0xbf];
const utf8 = (text: string) => [...new TextEncoder().encode(text)];
const decoded = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// The items the import cut removes an @import by (cssReferences, `outline`), as CSS Syntax reads them.
describe("a text's items (cssReferences, `outline`): its rules, at-rules and declarations, as CSS Syntax reads them", () => {
    const itemsOf = (source: string) => {
        const outline: CssOutline = { depth: 0, items: [] };
        cssReferences(source, 'files', '', outline);
        return outline.items!.map(item => [item.kind, item.level, item.name, source.slice(item.start, item.body), source.slice(item.start, item.end)]);
    };

    it('reads rules, at-rules and declarations at each level, a block of rules in a rule or an at-rule', () => {
        expect(itemsOf('a, b:hover { color: red; & :focus { x: y } --v: {c;d}; } @media screen { e { f: g } } @layer x; h{}')).toEqual([
            ['rule', 0, '', 'a, b:hover ', 'a, b:hover { color: red; & :focus { x: y } --v: {c;d}; }'],
            ['declaration', 1, 'color', 'color: red;', 'color: red;'],
            ['rule', 1, '', '& :focus ', '& :focus { x: y }'],
            ['declaration', 2, 'x', 'x: y ', 'x: y '],
            ['declaration', 1, '--v', '--v: {c;d};', '--v: {c;d};'],
            ['at', 0, 'media', '@media screen ', '@media screen { e { f: g } }'],
            ['rule', 1, '', 'e ', 'e { f: g }'],
            ['declaration', 2, 'f', 'f: g ', 'f: g '],
            ['at', 0, 'layer', '@layer x;', '@layer x;'],
            ['rule', 0, '', 'h', 'h{}'],
        ]);
    });

    it('reads `ident:` with a block after it in a block as a rule, and escapes and case in a name as the property', () => {
        expect(itemsOf('p { a:hover { b: c } d:e f {} \\67 AP: 1px; }').map(item => item.slice(0, 3))).toEqual([
            ['rule', 0, ''], ['rule', 1, ''], ['declaration', 2, 'b'], ['rule', 1, ''], ['declaration', 1, 'gap'],
        ]);
    });

    it('reads the top level as a list of rules: a `;` or a stray `}` is part of a prelude; the end closes what is open', () => {
        expect(itemsOf('a; b } c { d: e } f:autofill { g: h')).toEqual([
            ['rule', 0, '', 'a; b } c ', 'a; b } c { d: e }'],
            ['declaration', 1, 'd', 'd: e ', 'd: e '],
            ['rule', 0, '', 'f:autofill ', 'f:autofill { g: h'],
            ['declaration', 1, 'g', 'g: h', 'g: h'],
        ]);
    });

    it('reads no item in a string, a comment, a function or a block of a value', () => {
        expect(itemsOf('a { b: "}{;" /* } x { */ calc((1px; 2px)) [}] ; c: d }').map(item => item.slice(0, 3))).toEqual([
            ['rule', 0, ''], ['declaration', 1, 'b'], ['declaration', 1, 'c'],
        ]);
    });
});

describe("a reference of an @import at the top level carries that rule (CssReference.statement)", () => {
    const statements = (source: string) => {
        const outline: CssOutline = { depth: 0, items: [] };
        return cssReferences(source, 'loads', '', outline).map(reference => [reference.url, reference.statement ? source.slice(reference.statement.start, reference.statement.end) : null]);
    };

    it('the whole rule, its media, `;` or block included, to the end of the input where it runs to it', () => {
        expect(statements('@import url(a.css) screen; @import "b.css";@import url(c.css) { p { background: url(i.png) } } @import url( d.css )')).toEqual([
            ['a.css', '@import url(a.css) screen;'],
            ['b.css', '@import "b.css";'],
            ['c.css', '@import url(c.css) { p { background: url(i.png) } }'],
            ['i.png', null],
            ['d.css', '@import url( d.css )'],
        ]);
    });

    it('none where CSS Syntax reads the @import in a rule\'s prelude, after a stray `}` or `;`, or inside a block', () => {
        expect(statements('x @import url(a.css); y {} } @import url(b.css); z {} a { ( } @import url(c.css); }')).toEqual([
            ['a.css', null], ['b.css', null], ['c.css', null],
        ]);
    });

    it('none without the items, and none for any other reference', () => {
        expect(cssReferences('@import url(a.css);', 'loads').map(reference => reference.statement)).toEqual([undefined]);
        expect(statements('p { background: url(i.png) } @font-face { src: url(f.woff2) }')).toEqual([['i.png', null], ['f.woff2', null]]);
    });
});

describe('the cut removes an @import whole where its URL names no file the view makes, in sealed and strict mode alike (BD9:LIM-3)', () => {
    const originalCreate = URL.createObjectURL;
    afterEach(() => {
        URL.createObjectURL = originalCreate;
        delete (globalThis as any).sandboxFiles;
    });

    const SHEET = [
        '@import url(b.css);',
        '@import url(zz.css) screen;',
        '@import "";',
        '@import url("https://n.example/x.css");',
        '@import url(i.png);',
        '@import url(c.css) { p { background: url(i.png) } q { background: url(https://n.example/y.png) } }',
        'p { background: url(i.png) } r { background: url(https://n.example/z.png) } s { background: url("") }',
    ].join('\n');
    const APP = { 'a.css': SHEET, 'b.css': 'q { margin: 1px }', 'i.png': 'x' };

    it("an @import of a registered stylesheet stays, its URL the view's; one of a missing file, of \"\", of the network or of a file of another type goes whole, what it held with it; every other reference is cut as before", async () => {
        const planned = plan(given(APP));
        const { urlOf, bytes } = await madeBytes(planned.viewFiles, true);
        expect(decoded(bytes('a.css'))).toBe([
            `@import url("${urlOf('b.css')}");`, '', '', '', '', '',
            `p { background: url("${urlOf('i.png')}") } r { background: url("") } s { background: url("") }`,
        ].join('\n'));
        // the URLs it cut, the imports' among them: zz.css, "", the network's, i.png, c.css and the block's are one note
        expect(planned.notes).toContainEqual(['cut', 'a.css', 'zz.css', 6]);
    });

    it("strict mode's host page cuts the same: the same edits, the same URLs warned of", () => {
        const host = hostCut(APP);
        const planned = plan(given(APP));
        expect(planned.viewFiles).toEqual(host.entries);
        expect(host.dropped).toEqual([{ path: 'a.css', urls: ['zz.css', '', 'https://n.example/x.css', 'i.png', 'c.css', 'https://n.example/z.png'], unreadable: null }]);
    });

    it('a stylesheet whose only edits are imports of "" and of nothing is made with no @import, and a cycle\'s imports go too', async () => {
        const app = { 'a.css': '@import "";\n@import url(b.css);\n#k { color: red }', 'b.css': '@import url(a.css);\np { margin: 1px }' };
        const planned = plan(given(app));
        expect(planned.viewFiles).toEqual(hostCut(app).entries);
        const { bytes } = await madeBytes(planned.viewFiles, true);
        expect(decoded(bytes('a.css'))).toBe('\n\n#k { color: red }');
        expect(decoded(bytes('b.css'))).toBe('\np { margin: 1px }');
    });

    it('what the plan counts the files as is their bytes as made: an @import cut whole is nothing', async () => {
        const app = { 'a.css': '@import url(zz.css);\n#k { color: red }' };
        const planned = plan(given(app));
        const { bytes } = await madeBytes(planned.viewFiles, false);
        expect(planned.bytes).toBe(bytes('a.css').length);
        expect(planned.bytes).toBe('\n#k { color: red }'.length);
    });
});

// BD9:ISO-1: the browser decodes a stylesheet's bytes by a leading BOM before a type's charset or a `@charset` rule.
describe("the view's URL of a stylesheet names its bytes after the cut, after a UTF-8 BOM (inSandboxFiles, `utf8Stylesheets`)", () => {
    const originalCreate = URL.createObjectURL;
    afterEach(() => {
        URL.createObjectURL = originalCreate;
        delete (globalThis as any).sandboxFiles;
    });
    const base64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');

    it('a BOM, then the bytes as edited; one the file starts with stands for it; no other file and no other realm gets one', async () => {
        const entries: FileSnapshotEntry[] = [
            ['plain.css', 'text/css', base64(utf8('@charset "gbk"; a { --x: "中\\" }'))],
            ['bom.css', 'text/css', base64([...BOM, ...utf8('a{}')])],
            ['two.css', 'text/css', base64([...BOM, ...BOM, ...utf8('a{}')])],
            ['cut.css', 'text/css', base64(utf8('a{b:url(zz)}')), [8, 10, '""']],
            ['i.png', 'image/png', base64([1, 2, 3])],
        ];
        const view = await madeBytes(entries, true);
        expect([...view.bytes('plain.css')]).toEqual([...BOM, ...utf8('@charset "gbk"; a { --x: "中\\" }')]);
        expect([...view.bytes('bom.css')]).toEqual([...BOM, ...utf8('a{}')]);
        expect([...view.bytes('two.css')]).toEqual([...BOM, ...BOM, ...utf8('a{}')]);
        expect([...view.bytes('cut.css')]).toEqual([...BOM, ...utf8('a{b:url("")}')]);
        expect([...view.bytes('i.png')]).toEqual([1, 2, 3]);
        const other = await madeBytes(entries, false);
        expect([...other.bytes('plain.css')]).toEqual(utf8('@charset "gbk"; a { --x: "中\\" }'));
        expect([...other.bytes('cut.css')]).toEqual(utf8('a{b:url("")}'));
    });
});
