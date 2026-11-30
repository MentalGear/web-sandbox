import { describe, expect, it, vi } from 'vitest';
import { FileStore, MAX_REWRITTEN_BYTES, MAX_TOTAL_BYTES, kindMismatchWarning, stylesheetCycleWarning, unlexedStylesheetWarning, type FileSnapshotEntry } from '@src/lib/files';
import { viewFilesPlan, workerSource, type ViewFileNote } from '@src/lib/view-passes';
import { entryHoldsNoImport, importExpressionAt, pastTrivia, dynamicImportAt } from '@src/lib/entry-imports';
import { cssReferences, keepsUrl } from '@src/lib/css-references';
import { inSandboxView, isViewFileType, VIEW_OPTIONS } from '@src/lib/in-sandbox-view';
import { BUILD_FINDINGS, findingsOf } from '@src/lib/build-findings';
import { buildFinding } from '@src/lib/startup-verdicts';
import { reasonText, TERMINATION_REASONS } from '@src/lib/reasons';
import { Rng } from '../model/generator';
import { scalingRatio, SCALING_CACHE_BYTES, SCALING_TIMEOUT_MS, type ScalingSize } from './scaling';
import { createFileRewrites, viewStylesheets } from '@src/lib/file-rewrites';
import { inSandboxFiles } from '@src/lib/in-sandbox-files';

/**
 * Sealed mode's passes over the app's files outside the host page (design 03, "A thinner host"): the view's plan of its
 * files (view-passes.ts, viewFilesPlan: the stylesheet scans and the cut, and the bound on what the files hold so
 * rewritten), the view's joining of the worker's source (workerSource) and the worker's scan of the entry
 * (entry-imports.ts, entryHoldsNoImport), with the registry of what they find (BUILD_FINDINGS).
 *
 * - The view's plan is strict mode's host pipeline in one pass: on generated apps (stylesheets that name registered and
 *   unregistered files, files of the wrong type, the network, cycles, other encodings), the plan's files, order and edits
 *   are the host's (FileStore's reading and snapshot, then viewStylesheets), and its notes are the host's warnings.
 * - The bound: an app the network modes' quota takes is within MAX_REWRITTEN_BYTES; one past it, whose bytes given fit,
 *   is found by the plan, and the element ends its build with the reason (`viewFilesTooLarge`).
 * - The source the view joins holds one text of the entry, decoded once, which the prelude is given to scan and runs, and
 *   which the view's scan of an entry that did not parse reads too (BD8:TST-1).
 * - Every pass is linear in what it takes (scalingRatio), on its adversarial shapes, and so is the install that makes the
 *   view's files from the plan (in-sandbox-files.ts, inSandboxFiles), whose every Blob is of one part (BD8:LIM-1): a
 *   Blob's cost is the browser's, and Chromium's for one of many parts grows faster than linear in their number.
 */

const RULES = VIEW_OPTIONS.appFiles;
const plan = (entries: readonly FileSnapshotEntry[]) => viewFilesPlan(entries, RULES, cssReferences, keepsUrl);
const given = (files: Record<string, string | Uint8Array>) => {
    const store = new FileStore(() => {});
    store.register(files);
    return store.snapshot();
};

/** Strict mode's pipeline in the host page for the same files: the view's files and every warning it says. */
function hostPipeline(files: Record<string, string | Uint8Array>) {
    const warnings: string[] = [];
    const store = new FileStore(message => warnings.push(message), createFileRewrites());
    store.register(files);
    const snapshot = store.snapshot();
    const view = viewStylesheets(snapshot.filter(entry => isViewFileType(entry[1])));
    return { files: view.entries, warnings, dropped: view.dropped, store };
}

/** The notes as the warnings the host's pipeline says for them (host.ts's viewFileNoteWarning, for the store's texts). */
function storeWarningsOf(notes: readonly ViewFileNote[]): string[] {
    const out: string[] = [];
    for (const note of notes) {
        if (note[0] === 'unlexed') out.push(unlexedStylesheetWarning(note[1], 'not UTF-8'));
        if (note[0] === 'type') out.push(kindMismatchWarning(note[1], note[2], note[3], note[4] as 'style' | 'font' | 'image'));
        if (note[0] === 'cycle') out.push(stylesheetCycleWarning(note[1], note[2]));
    }
    return out;
}

function droppedOf(notes: readonly ViewFileNote[]) {
    const out: { path: string; first: string; count: number; unreadable: string | null }[] = [];
    for (const note of notes) {
        if (note[0] === 'cut') out.push({ path: note[1], first: note[2], count: note[3], unreadable: null });
        if (note[0] === 'unreadable') out.push({ path: note[1], first: '', count: 0, unreadable: note[2] === 'utf8' ? 'it is not UTF-8' : 'its @charset names an encoding other than UTF-8' });
    }
    return out;
}

const NAMES = ['a.css', 'b.css', 'c.css', 'd/e.css', 'd/f.css', 'i.png', 'j.webp', 'k.svg', 'f.woff2', 'g.ttf', 'm.js', 'n.json', 'o.txt'];
const URLS = ['a.css', 'b.css', 'c.css', 'd/e.css', '../a.css', 'd/f.css', 'f.css', 'i.png', '../i.png', './j.webp', 'k.svg', 'f.woff2', 'g.ttf', 'm.js', 'missing.png',
    'https://n.example/x.png', 'http://n.example/y', 'data:image/png;base64,AA==', 'blob:x', '#frag', '', 'i.png?x', 'i.png#y', '//n.example/z', '%69.png'];

/** One stylesheet of `rng`'s choosing: references of every kind, to names of the app's and others, in every spelling. */
function sheetOf(rng: Rng): string {
    const parts: string[] = [];
    if (rng.chance(0.1)) parts.push(rng.pick(['@charset "utf-8";', '@charset "shift_jis";', '@charset "UTF-16LE";']));
    for (let i = rng.int(0, 6); i > 0; i--) {
        const url = rng.pick(URLS);
        const quoted = rng.chance(0.5) ? `"${url}"` : url;
        parts.push(rng.pick([
            `@import url(${quoted});`, `@import "${url}";`, `p { background: url(${quoted}) }`, `@font-face { font-family: x; src: url(${quoted}) }`,
            `q { mask: url(${quoted}) }`, `r { fill: url(${quoted}) }`, `s { content: "${url}" }`, `t { background-image: image-set("${url}" 1x) }`, `u { color: red }`,
        ]));
    }
    return parts.join('\n');
}

function appOf(rng: Rng): Record<string, string | Uint8Array> {
    const files: Record<string, string | Uint8Array> = {};
    for (const name of NAMES) {
        if (!rng.chance(0.6)) continue;
        if (name.endsWith('.css')) files[name] = rng.chance(0.08) ? new Uint8Array([0x70, 0x7b, 0xff, 0xfe, 0x7d]) : sheetOf(rng);
        else files[name] = name.endsWith('.js') ? "import x from './a.css';" : 'x';
    }
    return files;
}

describe("the view's plan of its files is strict mode's host pipeline (view-passes.ts, viewFilesPlan)", () => {
    it('on 3000 generated apps: the same files in the same order with the same edits, the same warnings, and bytes within the quota the store counted', () => {
        const rng = new Rng(3_7);
        let slots = 0;
        let cuts = 0;
        for (let run = 0; run < 3000; run++) {
            const files = appOf(rng);
            const host = hostPipeline(files);
            const planned = plan(given(files));
            const context = JSON.stringify(files, (_, value) => (value instanceof Uint8Array ? [...value] : value));
            expect(planned.viewFiles, context).toEqual(host.files);
            // the store's warnings that concern stylesheets (a module the lexer cannot read is not the view's: no JavaScript file
            // reaches it, and sealed mode reads none)
            expect(storeWarningsOf(planned.notes), context).toEqual(host.warnings.filter(text => !text.includes('registered as JavaScript')));
            expect(droppedOf(planned.notes), context).toEqual(host.dropped.map(drop => ({ path: drop.path, first: drop.urls[0] ?? '', count: drop.urls.length, unreadable: drop.unreadable })));
            // the bound holds every app the network modes' quota takes: what the plan counts is at most what the store did
            expect(planned.bytes, context).toBeLessThanOrEqual((host.store as any)._totalBytes);
            for (const entry of planned.viewFiles) for (const edit of entry[3] ?? []) {
                if (Array.isArray(edit)) slots++;
                if (edit === '""') cuts++;
            }
        }
        // the generator reaches both kinds of edit, often
        expect(slots).toBeGreaterThan(1000);
        expect(cuts).toBeGreaterThan(1000);
    });

    it('a stylesheet the store cannot read gets no URL in the view, and its references stay as written; the view is told once each', () => {
        const files = { 'a.css': new Uint8Array([0x40, 0xff]), 'b.css': '@charset "shift_jis"; p { background: url(i.png) }', 'i.png': 'x' };
        const planned = plan(given(files));
        expect(planned.viewFiles.map(entry => entry[0])).toEqual(['i.png']);
        expect(planned.notes).toEqual([['unlexed', 'a.css'], ['unreadable', 'a.css', 'utf8'], ['unreadable', 'b.css', 'charset']]);
    });
});

describe('the bound on what the files hold, rewritten (MAX_REWRITTEN_BYTES)', () => {
    // 15 bytes, each a slot of 48: given, under MAX_TOTAL_BYTES; rewritten, past it
    const sheet = 'a{b:url(i.png)}'.repeat(Math.floor((MAX_TOTAL_BYTES - 64) / 15));

    it('an app whose bytes given fit, and whose stylesheets as the view rewrites them do not: the plan counts past the bound, the store of the network modes refuses it, a sealed store takes it', { timeout: 60_000 }, () => {
        expect(sheet.length).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
        const files = { 'a.css': sheet, 'i.png': 'x' };
        expect(plan(given(files)).bytes).toBeGreaterThan(MAX_REWRITTEN_BYTES);
        expect(() => new FileStore(() => {}, createFileRewrites()).register(files)).toThrow(expect.objectContaining({ code: 'FILES_QUOTA_EXCEEDED' }));
        expect(() => new FileStore(() => {}).register(files)).not.toThrow();
        // the same references to no registered file are cut, which takes bytes away: within the bound
        expect(plan(given({ 'a.css': sheet })).bytes).toBeLessThanOrEqual(MAX_REWRITTEN_BYTES);
    });

    it('the bound is the quota of the bytes given, as stated (MAX_TOTAL_BYTES)', () => {
        expect(MAX_REWRITTEN_BYTES).toBe(MAX_TOTAL_BYTES);
        expect(RULES.maxBytes).toBe(MAX_REWRITTEN_BYTES);
    });
});

describe('what the passes find ends the build with its reason, read by the registry (BUILD_FINDINGS)', () => {
    it('every row names a reason of the registry, of a realm that finds it, and each realm\'s names are what the view and the worker are given', () => {
        for (const [name, row] of Object.entries(BUILD_FINDINGS)) {
            expect(Object.keys(TERMINATION_REASONS), name).toContain(row.reason);
            for (const realm of row.realms) expect(['worker', 'view'], name).toContain(realm);
        }
        expect(VIEW_OPTIONS.findings).toEqual({ worker: findingsOf('worker'), view: findingsOf('view') });
        expect(findingsOf('worker')).toEqual(['entryImport']);
        expect(findingsOf('view')).toEqual(['entryImport', 'cssDepth', 'viewFiles']); // the view scans an entry that did not parse (in-sandbox-view.ts, scanEntry)
    });

    it('a finding is read by its name, as exactly true; anything else of the realm\'s is the finding, and a name of the other realm is not read', () => {
        expect(buildFinding({ entryImport: true }, 'worker')).toBeNull();
        for (const said of [{ entryImport: false }, {}, { entryImport: 'true' }, null, 'x', { entryimport: true }]) expect(buildFinding(said, 'worker'), JSON.stringify(said)).toBe(reasonText('entryImport'));
        expect(buildFinding({ entryImport: true, cssDepth: true, viewFiles: false }, 'view')).toBe(reasonText('viewFilesTooLarge'));
        expect(buildFinding({ entryImport: true, cssDepth: false, viewFiles: true }, 'view')).toBe(reasonText('cssTooDeep'));
        expect(buildFinding({ entryImport: false, cssDepth: true, viewFiles: true }, 'view')).toBe(reasonText('entryImport'));
        expect(buildFinding({ viewFiles: false }, 'view'), 'a name left out is a finding').toBe(reasonText('entryImport'));
        expect(buildFinding({ entryImport: true, viewFiles: true }, 'view'), 'a name left out is a finding').toBe(reasonText('cssTooDeep'));
        expect(buildFinding({ entryImport: true, cssDepth: true, viewFiles: true }, 'view')).toBeNull();
        expect(reasonText('viewFilesTooLarge')).not.toMatch(/a\.css|i\.png/); // names the problem, never a path
    });
});

describe("the worker's source holds one text of the entry, which every scan of it reads (view-passes.ts, workerSource; BD8:TST-1)", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const PRELUDE = '(function (g, files, entrySource) {})';
    const OPEN = ');\n(function () {\n';
    const TAIL = '\n}).call(this);\nmarker_1();\n';
    /**
     * The source cut into what the prelude is given (the files and the entry's text, read back from their literals, which
     * hold no line break) and the text it runs between the prelude and the marker.
     */
    const partsOf = (source: string) => {
        const call = `${PRELUDE}(this, `;
        expect(source.startsWith(call)).toBe(true);
        expect(source.endsWith(TAIL)).toBe(true);
        const open = source.indexOf(OPEN);
        const [files, given] = JSON.parse(`[${source.slice(call.length, open)}]`) as [unknown, unknown];
        return { files, given, runs: source.slice(open + OPEN.length, source.length - TAIL.length) };
    };
    // Each entry's bytes, the text they read as (UTF-8, a leading BOM taken off, an invalid sequence as U+FFFD), and whether
    // that text holds no import expression.
    const CASES: Record<string, { content: string | Uint8Array; text: string; holds: boolean }> = {
        plain: { content: 'sandboxView.render("<p>x</p>");', text: 'sandboxView.render("<p>x</p>");', holds: true },
        'white space at both ends': { content: '\n\t x = 1;  \n', text: '\n\t x = 1;  \n', holds: true },
        'a BOM first': { content: new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('x = 1;')]), text: 'x = 1;', holds: true },
        'a BOM first, then import()': { content: new Uint8Array([0xef, 0xbb, 0xbf, ...bytes("import('https://x/')")]), text: "import('https://x/')", holds: false },
        'a BOM past the start': { content: 'x;﻿y;', text: 'x;﻿y;', holds: true },
        'invalid UTF-8': { content: new Uint8Array([...bytes('x = "'), 0xff, 0xc3, ...bytes('";')]), text: 'x = "��";', holds: true },
        'import() among comments': { content: '/* */ import /* */ ( "https://x.example" );', text: '/* */ import /* */ ( "https://x.example" );', holds: false },
        'import.source() after invalid UTF-8 in a comment': { content: new Uint8Array([...bytes('// '), 0xff, ...bytes('\nimport.source(u)')]), text: '// �\nimport.source(u)', holds: false },
        'U+2028 between import and (': { content: "import ('https://x/')", text: "import ('https://x/')", holds: false },
        'U+00A0 between import and (': { content: "import ('https://x/')", text: "import ('https://x/')", holds: false },
        'U+FEFF between import and (': { content: "import﻿('https://x/')", text: "import﻿('https://x/')", holds: false },
        'an invalid byte between import and (': { content: new Uint8Array([...bytes('import'), 0xff, ...bytes("('https://x/')")]), text: "import�('https://x/')", holds: true },
    };

    it.each(Object.keys(CASES))('%s, the entry in the middle of the files: the prelude is given the text the source runs, decoded once, and the scan judges it', (name) => {
        const { content, text, holds } = CASES[name]!;
        const files = given({ 'a.js': "import('https://a/')", 'main.js': content, 'z.js': 'import.source(z)' });
        expect(files.map(file => file[0])).toEqual(['a.js', 'main.js', 'z.js']);
        const joined = workerSource(PRELUDE, files, 'main.js', 'marker_1');
        const parts = partsOf(joined.source);
        expect(parts.files).toEqual(files);
        expect(joined.entryText, name).toBe(text);
        expect(parts.given, 'the prelude is given the very text the source runs').toBe(joined.entryText);
        expect(parts.runs).toBe(joined.entryText);
        expect(entryHoldsNoImport(joined.entryText, importExpressionAt, pastTrivia), name).toBe(holds);
        expect(dynamicImportAt(parts.runs) < 0, "strict mode's scan of the text the worker runs").toBe(holds);
    });

    it('the entry is the file of its path, first, in the middle or last, and no other file is read for it', () => {
        const app = { 'a.js': "import('https://a/')", 'b.js': 'b();', 'c.js': "import.defer('https://c/')" };
        const files = given(app);
        for (const entry of Object.keys(app) as (keyof typeof app)[]) {
            const joined = workerSource(PRELUDE, files, entry, 'marker_1');
            expect(joined.entryText, entry).toBe(app[entry]);
            expect(partsOf(joined.source).given, entry).toBe(app[entry]);
            expect(entryHoldsNoImport(joined.entryText, importExpressionAt, pastTrivia), entry).toBe(entry === 'b.js');
        }
    });

    it('a separator above ASCII between `import` and `(` is white space to the engine, which runs an import there; an invalid byte there reads as U+FFFD, which is not', () => {
        for (const separator of [' ', ' ', '﻿']) {
            const text = `import${separator}('https://x/')`;
            expect(() => new Function(text), JSON.stringify(separator)).not.toThrow(); // in a script, `import (` parses only as an ImportCall
            expect(entryHoldsNoImport(workerSource(PRELUDE, given({ 'main.js': text }), 'main.js', 'm').entryText, importExpressionAt, pastTrivia)).toBe(false);
        }
        expect(() => new Function("import�('https://x/')")).toThrow(SyntaxError);
    });

    it('no entry: an empty function, the prelude is given the empty text, and the scan holds', () => {
        const files = given({ 'a.png': 'x' });
        const joined = workerSource('P', files, '', 'm');
        expect(joined).toEqual({ source: `P(this, ${JSON.stringify(files)}, "");\n(function () {\n\n}).call(this);\nm();\n`, entryText: '' });
        expect(entryHoldsNoImport(joined.entryText, importExpressionAt, pastTrivia)).toBe(true);
    });

    it("every scan of the entry in sealed mode reads workerSource's text and decodes nothing of its own", () => {
        // the worker's scan takes a text, not the files, and holds an import for anything but a string (it fails closed)
        expect(entryHoldsNoImport.length).toBe(3);
        expect(entryHoldsNoImport.toString()).not.toMatch(/atob|TextDecoder|files/);
        for (const value of [undefined, null, 1, ['x'], { toString: () => '' }]) expect(entryHoldsNoImport(value as unknown as string, importExpressionAt, pastTrivia), String(value)).toBe(false);
        // the view's scan of an entry that did not parse is a function of that text alone, as the worker's is
        const viewScan = new Function(`return ${VIEW_OPTIONS.entryScan};`)() as (text: string) => boolean;
        expect(viewScan.length).toBe(1);
        for (const { text, holds } of Object.values(CASES)) expect(viewScan(text), text).toBe(holds);
        // the view reads the entry's path only to join the source, and gives its fallback scan the join's text
        const view = inSandboxView.toString();
        expect(view.match(/\bentryPath\b/g), 'declared, then given to joinWorkerSource').toHaveLength(2);
        expect(view).toMatch(/joinWorkerSource\(data\.workerPrelude, data\.appFiles, entryPath, data\.entryDone\)/);
        expect(view).toContain('entryText = joined.entryText;');
        expect(view).toContain('${options.entryScan}(${JSON.stringify(entryText)})');
    });
});

/**
 * The view's install of its files (inSandboxFiles), run from its source text as the view runs it, with a Blob that records
 * how many parts each one is made of, and a blob store that mints `blob:null/fake-N`. Answers the parts of every Blob
 * made, and each URL minted with its Blob, in the order minted.
 */
function installed(entries: readonly FileSnapshotEntry[]) {
    const OriginalBlob = globalThis.Blob;
    const originalCreate = URL.createObjectURL;
    const parts: number[] = [];
    const minted = new Map<string, Blob>();
    // the platform's Blob and its prototype, the install's captured list reads both, with each construction counted
    globalThis.Blob = new Proxy(OriginalBlob, {
        construct: (target, args) => {
            parts.push((args[0] as BlobPart[]).length);
            return Reflect.construct(target, args);
        },
    });
    URL.createObjectURL = (blob: Blob) => {
        const url = `blob:null/fake-${minted.size + 1}`;
        minted.set(url, blob);
        return url;
    };
    try {
        new Function(`(${inSandboxFiles.toString()})(${JSON.stringify(entries)});`)();
        return { parts, minted };
    } finally {
        globalThis.Blob = OriginalBlob;
        URL.createObjectURL = originalCreate;
        delete (globalThis as any).sandboxFiles;
    }
}

// jsdom's Blob has no text(): read through FileReader.
const textOf = (blob: Blob) => new Promise<string>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
});

describe('the view makes every file as a Blob of one part, whatever its edits (in-sandbox-files.ts, inSandboxFiles; BD8:LIM-1)', () => {
    it('a stylesheet of 4096 cut URLs, one of 4096 slots and a module of 4096 rewritten specifiers: each Blob is of one part, its bytes the file as rewritten', async () => {
        const n = 4096;
        const viewFiles = plan(given({ 'cut.css': 'url(zz) '.repeat(n), 'slot.css': 'a{b:url(i.png)}'.repeat(n), 'i.png': 'x' })).viewFiles;
        const source = "import './a.js';".repeat(n);
        const edits: (number | string)[] = [];
        for (let i = 0; i < n; i++) edits.push(i * 16 + 7, i * 16 + 15, '"https://vfs.invalid/a.js"');
        const module: FileSnapshotEntry = ['m.js', 'text/javascript', btoa(source), edits];
        const { parts, minted } = installed([...viewFiles, module]);

        expect(parts.length).toBe(viewFiles.length + 1 + 3); // a Blob per file as registered, and one per file rewritten
        expect(parts.filter(count => count !== 1)).toEqual([]);
        const urls = [...minted.keys()];
        const blobs = [...minted.values()];
        const texts: string[] = [];
        for (const blob of blobs) texts.push(await textOf(blob));
        const order = viewFiles.map(entry => entry[0]);
        expect(texts[order.indexOf('cut.css')]).toBe('url("") '.repeat(n));
        expect(texts[order.indexOf('slot.css')]).toBe(`a{b:url("${urls[order.indexOf('i.png')]}")}`.repeat(n));
        expect(texts.at(-1)).toBe('import "https://vfs.invalid/a.js";'.repeat(n));
    });

    it('in its source, every Blob is constructed from a one-element array literal, so no input can make one of more parts', () => {
        const source = inSandboxFiles.toString();
        const constructions = source.match(/construct\(BlobConstructor,/g) ?? [];
        const ofOnePart = source.match(/construct\(BlobConstructor, \[\[[\w$]+(\([^()]*\))?\], /g) ?? [];
        expect(constructions.length).toBeGreaterThan(0);
        expect(ofOnePart).toHaveLength(constructions.length);
        expect(source).not.toMatch(/new BlobConstructor|BlobConstructor\(/);
    });
});

describe('every pass sealed mode runs outside the host page is linear in what it takes (class E-cpu)', () => {
    const BOUND = 24;
    const timed = (make: (n: number) => () => unknown, n: number): ScalingSize => () => ({ run: make(n) });
    const SHAPES: { name: string; n: number; make: (n: number) => () => unknown }[] = [
        { name: 'viewFilesPlan: a stylesheet of references to one registered image', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'a.css': 'a{b:url(i.png)}'.repeat(n / 15), 'i.png': 'x' }); return () => plan(files); } },
        { name: "viewFilesPlan: network URLs interleaved with registered files' slots", n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'a.css': 'p{a:url(https://a.example/x)url(p.png)}'.repeat(n / 39), 'p.png': 'x' }); return () => plan(files); } },
        { name: 'viewFilesPlan: a chain of stylesheets that import each other, and themselves', n: 120, make: n => { const app: Record<string, string> = {}; for (let i = 0; i < n; i++) app[`s${i}.css`] = `@import url(s${i + 1}.css); @import url(s${i}.css); p { color: red }`; const files = given(app); return () => plan(files); } },
        { name: 'viewFilesPlan: many stylesheets that each name the same 30 images and each other', n: 100, make: n => { const app: Record<string, string> = {}; for (let i = 0; i < 30; i++) app[`i${i}.png`] = 'x'; const sheet = Array.from({ length: 30 }, (_, i) => `p{a:url(i${i}.png)}`).join(''); for (let i = 0; i < n; i++) app[`s${i}.css`] = `${sheet}@import url(s${(i * 7) % n}.css);`; const files = given(app); return () => plan(files); } },
        { name: 'viewFilesPlan: a stylesheet of @imports of nothing, each removed whole with what it holds (BD9:LIM-3)', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'a.css': '@import url(zz) { p { background: url(i.png) } }\n'.repeat(n / 48), 'i.png': 'x' }); return () => plan(files); } },
        { name: 'inSandboxFiles: the view installs a stylesheet of cut URLs from its plan', n: SCALING_CACHE_BYTES / 8, make: n => { const files = plan(given({ 'a.css': 'url(zz) '.repeat(n / 8) })).viewFiles; return () => installed(files); } },
    { name: "inSandboxFiles: the view installs a stylesheet of registered files' slots from its plan", n: SCALING_CACHE_BYTES / 8, make: n => { const files = plan(given({ 'a.css': 'a{b:url(i.png)}'.repeat(n / 15), 'i.png': 'x' })).viewFiles; return () => installed(files); } },
    { name: 'workerSource: a long entry and many files', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'main.js': '"</script>";'.repeat(n / 12), 'a.png': 'x'.repeat(n) }); return () => workerSource('P', files, 'main.js', 'm'); } },
        { name: 'entryHoldsNoImport: a run of `import//`', n: SCALING_CACHE_BYTES / 8, make: n => { const text = 'import//'.repeat(n / 8); return () => entryHoldsNoImport(text, importExpressionAt, pastTrivia); } },
        { name: 'entryHoldsNoImport: an unclosed `import/*` run', n: SCALING_CACHE_BYTES / 8, make: n => { const text = 'import/*'.repeat(n / 8); return () => entryHoldsNoImport(text, importExpressionAt, pastTrivia); } },
        { name: 'entryHoldsNoImport: lines of `//import`', n: SCALING_CACHE_BYTES / 8, make: n => { const text = '//import\n'.repeat(n / 9); return () => entryHoldsNoImport(text, importExpressionAt, pastTrivia); } },
    ];
    it.each(SHAPES.map(shape => [shape.name, shape] as const))('%s', { timeout: SCALING_TIMEOUT_MS }, (_, shape) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = scalingRatio(timed(shape.make, shape.n), timed(shape.make, shape.n * 8), { bound: BOUND });
        expect(result.ratio, result.message).toBeLessThan(BOUND);
    });
});
