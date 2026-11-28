import { describe, expect, it, vi } from 'vitest';
import { FileStore, MAX_REWRITTEN_BYTES, MAX_TOTAL_BYTES, kindMismatchWarning, stylesheetCycleWarning, unlexedStylesheetWarning, type FileSnapshotEntry } from '@src/lib/files';
import { viewFilesPlan, workerSource, type ViewFileNote } from '@src/lib/view-passes';
import { entryHoldsNoImport, importExpressionAt, pastTrivia, dynamicImportAt } from '@src/lib/entry-imports';
import { cssReferences, keepsUrl } from '@src/lib/css-references';
import { isViewFileType, VIEW_OPTIONS } from '@src/lib/in-sandbox-view';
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
 * - The source the view joins holds the entry as the scan reads it.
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
        expect(findingsOf('view')).toEqual(['entryImport', 'viewFiles']); // the view scans an entry that did not parse (in-sandbox-view.ts, scanEntry)
    });

    it('a finding is read by its name, as exactly true; anything else of the realm\'s is the finding, and a name of the other realm is not read', () => {
        expect(buildFinding({ entryImport: true }, 'worker')).toBeNull();
        for (const said of [{ entryImport: false }, {}, { entryImport: 'true' }, null, 'x', { entryimport: true }]) expect(buildFinding(said, 'worker'), JSON.stringify(said)).toBe(reasonText('entryImport'));
        expect(buildFinding({ entryImport: true, viewFiles: false }, 'view')).toBe(reasonText('viewFilesTooLarge'));
        expect(buildFinding({ entryImport: false, viewFiles: true }, 'view')).toBe(reasonText('entryImport'));
        expect(buildFinding({ viewFiles: false }, 'view'), 'a name left out is a finding').toBe(reasonText('entryImport'));
        expect(buildFinding({ entryImport: true, viewFiles: true }, 'view')).toBeNull();
        expect(reasonText('viewFilesTooLarge')).not.toMatch(/a\.css|i\.png/); // names the problem, never a path
    });
});

describe("the worker's source as the view joins it holds the entry the worker's prelude scans (view-passes.ts, workerSource)", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const entries: Record<string, string | Uint8Array> = {
        plain: 'sandboxView.render("<p>x</p>");',
        bom: new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('x = 1;')]),
        broken: new Uint8Array([...bytes('x = "'), 0xff, 0xc3, ...bytes('";')]),
        imports: '/* */ import /* */ ( "https://x.example" );',
        hidden: new Uint8Array([...bytes('// '), 0xff, ...bytes('\nimport.source(u)')]),
    };

    it.each(Object.keys(entries))('%s: the text between the prelude and the marker is the text the scan reads, and the scan finds what dynamicImportAt finds in it', (name) => {
        const files = given({ 'main.js': entries[name]!, 'z.png': 'x' });
        const source = workerSource('(function (g, files, entry) {})', files, 'main.js', 'marker_1');
        const head = `(function (g, files, entry) {})(this, ${JSON.stringify(files)}, "main.js");\n(function () {\n`;
        expect(source.startsWith(head)).toBe(true);
        expect(source.endsWith('\n}).call(this);\nmarker_1();\n')).toBe(true);
        const text = source.slice(head.length, source.length - '\n}).call(this);\nmarker_1();\n'.length);
        expect(entryHoldsNoImport(files, 'main.js', importExpressionAt, pastTrivia)).toBe(dynamicImportAt(text) < 0);
        expect(entryHoldsNoImport(files, 'main.js', importExpressionAt, pastTrivia), name).toBe(!['imports', 'hidden'].includes(name));
    });

    it('no entry: an empty function, and the scan holds', () => {
        const files = given({ 'a.png': 'x' });
        expect(workerSource('P', files, '', 'm')).toBe(`P(this, ${JSON.stringify(files)}, "");\n(function () {\n\n}).call(this);\nm();\n`);
        expect(entryHoldsNoImport(files, '', importExpressionAt, pastTrivia)).toBe(true);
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
        { name: 'inSandboxFiles: the view installs a stylesheet of cut URLs from its plan', n: SCALING_CACHE_BYTES / 8, make: n => { const files = plan(given({ 'a.css': 'url(zz) '.repeat(n / 8) })).viewFiles; return () => installed(files); } },
    { name: "inSandboxFiles: the view installs a stylesheet of registered files' slots from its plan", n: SCALING_CACHE_BYTES / 8, make: n => { const files = plan(given({ 'a.css': 'a{b:url(i.png)}'.repeat(n / 15), 'i.png': 'x' })).viewFiles; return () => installed(files); } },
    { name: 'workerSource: a long entry and many files', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'main.js': '"</script>";'.repeat(n / 12), 'a.png': 'x'.repeat(n) }); return () => workerSource('P', files, 'main.js', 'm'); } },
        { name: 'entryHoldsNoImport: a run of `import//`', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'main.js': 'import//'.repeat(n / 8) }); return () => entryHoldsNoImport(files, 'main.js', importExpressionAt, pastTrivia); } },
        { name: 'entryHoldsNoImport: an unclosed `import/*` run', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'main.js': 'import/*'.repeat(n / 8) }); return () => entryHoldsNoImport(files, 'main.js', importExpressionAt, pastTrivia); } },
        { name: 'entryHoldsNoImport: lines of `//import`', n: SCALING_CACHE_BYTES / 8, make: n => { const files = given({ 'main.js': '//import\n'.repeat(n / 9) }); return () => entryHoldsNoImport(files, 'main.js', importExpressionAt, pastTrivia); } },
    ];
    it.each(SHAPES.map(shape => [shape.name, shape] as const))('%s', { timeout: SCALING_TIMEOUT_MS }, (_, shape) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = scalingRatio(timed(shape.make, shape.n), timed(shape.make, shape.n * 8), { bound: BOUND });
        expect(result.ratio, result.message).toBeLessThan(BOUND);
    });
});
