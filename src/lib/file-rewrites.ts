/**
 * What a file store of the network modes reads of the app's files in the host page (OR-2026-11-07-network-modes-build-flag; ADR-009;
 * HOST_PASSES: moduleRewrite, stylesheetReferences, viewStylesheets): at registration, each JavaScript file's relative
 * specifiers (es-module-lexer, module-specifiers.ts) and each stylesheet's references that could name a file
 * (css-references.ts), what those add to the quota, and at each build the snapshot with the stylesheets' slots, in the
 * order the slots need, and strict mode's view's copy of the stylesheets with only the URLs the one rule keeps.
 *
 * Sealed mode reads none of it in the host page (design 03, "A thinner host"): its store counts the bytes given
 * (files.ts, FileQuota `bytes`), its view finds and cuts the references (view-passes.ts) and its worker reads no module
 * rewrite. So this module is the network modes', which the store is handed as its FileRewrites (app-start.ts, readFiles,
 * from the seam's slot: network-modes.ts), and the default build has no lexer of guest text (design 05, step 4).
 *
 * Host-side only, never stringified into a guest.
 */
import { cssReferences, cssUrlReferences, keepsUrl, type CssItem, type CssOutline } from './css-references';
import {
    CHARSET_RULE, isJavaScriptType, isStylesheetType, isValidPath, kindMismatchWarning, describePath, SLOT_URL_BYTES, stylesheetCycleWarning, unlexedStylesheetWarning, UTF8_CHARSETS,
    type ByteEdits, type CheckedFile, type CssReferenceRange, type FileReading, type FileRewrites, type FileSlot, type FileSnapshotEntry, type StoredFile,
} from './files';
import { CssTooDeepRefusal, VIEW_MAX_CSS_DEPTH } from './in-sandbox-view';
import { mintUncodedError } from './minted-errors';
import { admits } from './load-kinds';
import { moduleSpecifierEdits, VIRTUAL_ROOT } from './module-specifiers';
import { virtualPathOf } from './references';

// What one rewritten specifier adds to the snapshot literal besides its text: two offsets of up to
// 8 digits, three commas and two quotes, rounded up.
const EDIT_OVERHEAD = 24;

/**
 * What a module rewrite adds to the snapshot literal, in bytes, counted against MAX_TOTAL_BYTES so the
 * literal never grows past what the cap is sized for: each edit's text plus EDIT_OVERHEAD. The
 * texts are JSON strings of URLs, so ASCII: their length is their size.
 */
export function rewriteCost(edits: ByteEdits | null): number {
    if (!edits) return 0;
    let cost = 0;
    for (let i = 2; i < edits.length; i += 3) cost += (edits[i] as string).length + EDIT_OVERHEAD;
    return cost;
}

/**
 * What a stylesheet's references add, in bytes, counted against MAX_TOTAL_BYTES: per reference that
 * could name a file, what the literal carries for its slot (the path, two offsets and separators:
 * path length plus EDIT_OVERHEAD) and what the guest's stylesheet holds in its place (SLOT_URL_BYTES).
 * Counted at registration for every such reference, registered target or not, so the cost of a file
 * never depends on what else is registered and the check stays atomic. Paths are ASCII.
 */
export function referenceCost(references: readonly CssReferenceRange[] | null): number {
    if (!references) return 0;
    let cost = 0;
    for (const [, , path] of references) cost += path.length + EDIT_OVERHEAD + SLOT_URL_BYTES;
    return cost;
}

/** A file the network modes' store reads nothing of (neither JavaScript nor a stylesheet). */
const NO_READING: FileReading = Object.freeze({ edits: null, references: null, cost: 0, warning: null });

// The warnings of one element's store, each said once: reference cycles and references to a file of a type their load
// does not admit (rewrittenSnapshot).
interface Warned {
    readonly warn: (message: string) => void;
    readonly cycles: Set<string>;
    readonly kinds: Set<string>;
}

/**
 * The network modes' reading of one element's store (files.ts, FileRewrites): a new one per store start() makes, shared
 * by the store's copies, so each warning of its snapshots is said once per element.
 */
export function createFileRewrites(): FileRewrites {
    const cycles = new Set<string>();
    const kinds = new Set<string>();
    return {
        read: (path, file) => readFile(path, file),
        snapshot: (files, warn) => rewrittenSnapshot(files, { warn, cycles, kinds }),
    };
}

/**
 * What a store of the network modes keeps of a file it registers besides its bytes, and what that adds to the quota: a
 * JavaScript file's module rewrite (rewriteCost), a stylesheet's references that could name a file (referenceCost), and
 * the warning for a file it could not read.
 */
function readFile(path: string, file: CheckedFile): FileReading {
    if (isJavaScriptType(file.type)) {
        const rewrite = rewriteModule(path, file.bytes);
        const warning = rewrite.failure ? `[Sandbox] ${describePath(path)} is registered as JavaScript but could not be lexed as a module (${rewrite.failure}), so its relative imports were not rewritten and will fail in the guest. The file is delivered unchanged.` : null;
        return { edits: rewrite.edits, references: null, cost: rewriteCost(rewrite.edits), warning };
    }
    if (isStylesheetType(file.type)) {
        const found = stylesheetReferences(path, file.bytes);
        return { edits: null, references: found.references, cost: referenceCost(found.references), warning: found.failure ? unlexedStylesheetWarning(path, found.failure) : null };
    }
    return NO_READING;
}

/**
 * What one environment build hands the guest, in delivery order: every file without slots first,
 * sorted by path, then the stylesheets whose references name registered files, each after every
 * file it references (so the guest, which makes the blobs in this order, always has the URL a slot
 * needs). Empty when no file is registered.
 *
 * A stylesheet's reference becomes a slot only if a file is registered at its path and the
 * reference does not lie on a cycle. A cycle — `a.css` imports `b.css`, which imports `a.css`, or a
 * stylesheet that names itself — has no order in which every file comes after the files it names,
 * so every reference on a cycle (every reference between two files of one strongly connected
 * component) is left as registered and fails closed in the guest, as an unresolvable relative URL.
 * Their other references, and references into the cycle from outside, still resolve. One warning
 * per distinct cycle per element.
 *
 * A reference names a registered file only if the file's type is admitted for the reference's kind of load
 * (load-kinds.ts; FR:W1): an @import names a stylesheet, a url() in @font-face a font,
 * any other url() an image. A reference to a file of another type is left as written (fails closed), with one
 * warning per stylesheet, target and kind; it is no edge either, so it can make no cycle.
 */
function rewrittenSnapshot(files: ReadonlyMap<string, StoredFile>, warned: Warned): FileSnapshotEntry[] {
    // the references of a stylesheet that name a registered file of an admitted type: the one test, used below
    const resolves = (from: string, [, , target, kind]: CssReferenceRange): boolean => {
        const file = files.get(target);
        if (!file) return false;
        if (admits(kind, file.type)) return true;
        warnOnce(warned, warned.kinds, kindMismatchWarning(from, target, file.type, kind));
        return false;
    };
    const targets = stylesheetTargets(files, resolves);
    const component = stronglyConnectedComponents(targets);
    const onCycle = (from: string, to: string) => component.get(from) === component.get(to);
    warnCycles(targets, component, warned);

    const entryOf = (path: string, file: StoredFile): FileSnapshotEntry => {
        if (file.edits) return [path, file.type, file.base64, [...file.edits]];
        const edits: ByteEdits = [];
        for (const [start, end, target, kind] of file.references ?? []) {
            const named = files.get(target);
            if (named && admits(kind, named.type) && !onCycle(path, target)) edits.push(start, end, [target]);
        }
        return edits.length > 0 ? [path, file.type, file.base64, edits] : [path, file.type, file.base64];
    };

    const plain: FileSnapshotEntry[] = [];
    const slotted = new Map<string, FileSnapshotEntry>();
    for (const [path, file] of files) {
        const entry = entryOf(path, file);
        if (entry[3]?.some(edit => Array.isArray(edit))) slotted.set(path, entry);
        else plain.push(entry);
    }
    const byPath = (a: FileSnapshotEntry, b: FileSnapshotEntry) => (a[0] < b[0] ? -1 : 1);
    const entries = plain.sort(byPath);

    // Depth first, in path order: a stylesheet is emitted after every slotted stylesheet it names.
    // The edges left are acyclic; marking before descending would end the walk on a cycle anyway.
    const visited = new Set<string>();
    const visit = (path: string) => {
        if (visited.has(path)) return;
        visited.add(path);
        for (const target of targets.get(path) ?? []) if (slotted.has(target) && !onCycle(path, target)) visit(target);
        entries.push(slotted.get(path)!);
    };
    for (const path of [...slotted.keys()].sort()) visit(path);
    return entries;
}

// Each stylesheet's registered targets, sorted, unique: the references `resolves` admits.
function stylesheetTargets(files: ReadonlyMap<string, StoredFile>, resolves: (from: string, reference: CssReferenceRange) => boolean): Map<string, string[]> {
    const targets = new Map<string, string[]>();
    for (const [path, file] of files) {
        if (!file.references) continue;
        const named = new Set<string>();
        for (const reference of file.references) if (resolves(path, reference)) named.add(reference[2]);
        if (named.size > 0) targets.set(path, [...named].sort());
    }
    return targets;
}

// A warning of the snapshot, said the first time for its element's store.
function warnOnce(warned: Warned, said: Set<string>, message: string) {
    if (said.has(message)) return;
    said.add(message);
    warned.warn(message);
}

// One warning per distinct cycle (a strongly connected component with more than one file, or a
// stylesheet that names itself), naming its files, the first time a build meets it.
function warnCycles(targets: Map<string, string[]>, component: Map<string, number>, warned: Warned) {
    const members = new Map<number, string[]>();
    for (const path of targets.keys()) {
        const id = component.get(path)!;
        if (!members.has(id)) members.set(id, []);
        members.get(id)!.push(path);
    }
    for (const paths of members.values()) {
        const cyclic = paths.length > 1 || targets.get(paths[0]!)!.includes(paths[0]!);
        if (!cyclic) continue;
        const sorted = paths.sort();
        const message = stylesheetCycleWarning(sorted.slice(0, 5), sorted.length);
        warnOnce(warned, warned.cycles, message);
    }
}

/**
 * Tarjan's algorithm over `edges` (a node's targets; targets without an entry have no edges): the id
 * of each node's strongly connected component. Two nodes share an id exactly when each reaches the
 * other, so an edge lies on a cycle exactly when both its ends share an id (a self-edge included).
 */
function stronglyConnectedComponents(edges: ReadonlyMap<string, readonly string[]>): Map<string, number> {
    const index = new Map<string, number>();
    const lowLink = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const component = new Map<string, number>();
    let next = 0;
    let components = 0;

    // Recursive: depth is bounded by the number of files (MAX_FILES).
    const connect = (node: string) => {
        index.set(node, next);
        lowLink.set(node, next);
        next++;
        stack.push(node);
        onStack.add(node);
        for (const target of edges.get(node) ?? []) {
            if (!index.has(target)) {
                connect(target);
                lowLink.set(node, Math.min(lowLink.get(node)!, lowLink.get(target)!));
            } else if (onStack.has(target)) {
                lowLink.set(node, Math.min(lowLink.get(node)!, index.get(target)!));
            }
        }
        if (lowLink.get(node) === index.get(node)) {
            let member: string;
            do {
                member = stack.pop()!;
                onStack.delete(member);
                component.set(member, components);
            } while (member !== node);
            components++;
        }
    };
    for (const node of [...edges.keys()].sort()) if (!index.has(node)) connect(node);
    return component;
}

interface ModuleRewrite {
    edits: ByteEdits | null; // null: nothing to rewrite, or the lexer failed
    failure?: string; // why the file is delivered unchanged
}

// A stylesheet's bytes as UTF-8, a BOM kept as U+FEFF at offset 0 so that offsets stay those of the bytes (files.ts,
// CHARSET_RULE: the text the view reads).
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

interface StylesheetReferences {
    references: CssReferenceRange[] | null; // null: none, or the file is not UTF-8
    failure?: string; // why the file is delivered unchanged
}

/**
 * The references of a stylesheet registered at `path` that could name a file: each url() or @import
 * (css-references.ts) that resolves, against the stylesheet's own virtual URL, to a valid path with
 * no query or fragment, as a range of its registered bytes. A stylesheet that is not UTF-8 is delivered
 * unchanged, with `failure` set; its relative references then fail closed in the guest.
 */
function stylesheetReferences(path: string, bytes: Uint8Array): StylesheetReferences {
    let source: string;
    try {
        source = UTF8.decode(bytes);
    } catch {
        return { references: null, failure: 'not UTF-8' };
    }
    const references: CssReferenceRange[] = [];
    const toBytes = utf8Offsets(source);
    for (const reference of cssUrlReferences(source)) {
        const target = virtualPathOf(reference.url, VIRTUAL_ROOT + path);
        if (target === null || !isValidPath(target)) continue;
        references.push([toBytes(reference.start), toBytes(reference.end), target, reference.kind]);
    }
    return { references: references.length > 0 ? references : null };
}

// UTF-16 offsets of `source` to UTF-8 byte offsets, for offsets asked in increasing order: one pass in all.
function utf8Offsets(source: string): (offset: number) => number {
    let char = 0;
    let byte = 0;
    return (offset: number) => {
        byte += utf8Length(source, char, offset);
        char = offset;
        return byte;
    };
}

/**
 * The module rewrite of a JavaScript file registered at `path`: its relative specifiers resolved
 * against its own virtual URL (module-specifiers.ts), as edits of its registered bytes. A file that is
 * not UTF-8 (a module always is) or that the lexer cannot parse is delivered unchanged, with `failure`
 * set; its relative imports then fail closed in the guest, exactly as without the rewrite.
 */
function rewriteModule(path: string, bytes: Uint8Array): ModuleRewrite {
    let source: string;
    try {
        source = UTF8.decode(bytes);
    } catch {
        return { edits: null, failure: 'not UTF-8' };
    }
    let edits;
    try {
        edits = moduleSpecifierEdits(source, VIRTUAL_ROOT + path);
    } catch (e) {
        // The lexer's position only, never its message as such (the one rule for caught errors, FR:F3): es-module-lexer says "Parse error @:line:column", and nothing else reaches the warning.
        const at = /@:(\d{1,9}):(\d{1,9})/.exec(e instanceof Error ? String(e.message) : '');
        return { edits: null, failure: at ? `parse error at ${at[1]}:${at[2]}` : 'lexer error' };
    }
    if (edits.length === 0) return { edits: null };

    // UTF-16 offsets to UTF-8 byte offsets, in one pass over the source (edits are sorted)
    const byteEdits: ByteEdits = [];
    const toBytes = utf8Offsets(source);
    for (const edit of edits) byteEdits.push(toBytes(edit.start), toBytes(edit.end), edit.text);
    return { edits: byteEdits };
}

// The UTF-8 length of source[from, to). The source came from a fatal UTF-8 decode, so every surrogate is paired.
function utf8Length(source: string, from: number, to: number): number {
    let length = 0;
    for (let i = from; i < to; i++) {
        const unit = source.charCodeAt(i);
        if (unit < 0x80) length += 1;
        else if (unit < 0x800) length += 2;
        else if (unit >= 0xd800 && unit <= 0xdbff) { length += 4; i++; }
        else length += 3;
    }
    return length;
}

/** A registered stylesheet the strict view gets without the URLs it may not keep, or not at all (viewStylesheets). */
export interface ViewStylesheetDrop {
    path: string;
    /** The URLs dropped, as written; empty when the whole file was left out. */
    urls: string[];
    /** Why the whole file was left out, or null when only some of its URLs went. */
    unreadable: string | null;
}

/**
 * Strict and sealed mode's registered stylesheets as the view gets them: with only the URLs the one rule for a URL in the
 * view keeps (keepsUrl, css-references.ts; BD7:ISO-1). A reference to a registered file is a slot the snapshot already
 * holds (FileStore.snapshot: a file of an admitted type, off a cycle), which becomes the view's blob: URL, a URL the view
 * mints; a fragment-only URL stays in a reference property (keepsUrl). Every other reference the browser could load
 * (cssReferences, `loads` scope: `url()`, `@import`, `image-set()`, `@font-face` sources, any string) becomes `""`
 * through the snapshot's own edits, whatever it names: a network URL (no attribute reaches a load that CSS makes, so it
 * would carry the listed origin's cookies on Firefox and WebKit: S74, BD2:ISO-2, docs/research/21_crossorigin_loads), a
 * URL of any other scheme (which the host page's policy refuses and reports with its scheme whole), or a relative URL
 * that names no registered file; an @import at the top level whose URL is no slot goes whole, its `;` or block included,
 * so that no stylesheet of the view's holds an @import of nothing, which resolves to the importing sheet (BD9:LIM-3). The
 * browser reads the file as the tokenizer did, as UTF-8 (the view's URL of it names its bytes after a UTF-8 BOM:
 * in-sandbox-files.ts, `utf8Stylesheets`; BD9:ISO-1), so a stylesheet that is not UTF-8,
 * or whose `@charset` names another encoding with no BOM before it (CHARSET_RULE), gets no URL in the view at all (its
 * references fail closed). One nested deeper than VIEW_MAX_CSS_DEPTH, which no parser of the view's is given
 * (BD9:LIM-2), refuses the build: CssTooDeepRefusal, thrown before any frame exists, ends it with the reason `cssTooDeep`
 * (host.ts, buildFailureReason). `entries` are the view's files (FileSnapshotEntry); every other entry is returned as it
 * is. Each stylesheet that lost something is in `dropped`, for the element's warning.
 */
export function viewStylesheets(entries: readonly FileSnapshotEntry[]): { entries: FileSnapshotEntry[]; dropped: ViewStylesheetDrop[] } {
    const out: FileSnapshotEntry[] = [];
    const dropped: ViewStylesheetDrop[] = [];
    for (const entry of entries) {
        if (entry[1] !== 'text/css') {
            out.push(entry);
            continue;
        }
        const [path, type, base64] = entry;
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        let source: string;
        try {
            source = UTF8.decode(bytes);
        } catch {
            dropped.push({ path, urls: [], unreadable: 'it is not UTF-8' });
            continue;
        }
        const charset = CHARSET_RULE.exec(source);
        if (charset && !UTF8_CHARSETS.includes(charset[1]!.trim().toLowerCase())) {
            dropped.push({ path, urls: [], unreadable: 'its @charset names an encoding other than UTF-8' });
            continue;
        }
        const slots = entry[3] ?? [];
        const slotted = slotRanges(slots);
        const toBytes = utf8Offsets(source);
        const drops: [start: number, end: number][] = [];
        const urls: string[] = [];
        // The slots and the references, both in source order, are read in one walk (HOST_PASSES.viewStylesheets,
        // class E-cpu: a host pass over guest content is linear in it): the slots that end before a reference starts end
        // before every later one starts too.
        const outline: CssOutline = { depth: 0, items: [] };
        const found = cssReferences(source, 'loads', '', outline);
        // nested deeper than any parser of the view's is given (BD9:LIM-2): the app is refused
        if (outline.depth > VIEW_MAX_CSS_DEPTH) throw mintUncodedError(CssTooDeepRefusal, 'a registered stylesheet nests past VIEW_MAX_CSS_DEPTH');
        const references = found.sort((a, b) => a.start - b.start);
        // the @imports removed whole, as byte ranges, and where the last one ends in the source (BD9:LIM-3)
        const removed: [start: number, end: number][] = [];
        let removedEnd = -1;
        let statement: CssItem | undefined;
        let statementStart = 0;
        let next = 0;
        for (const reference of references) {
            if (reference.start < removedEnd) continue; // in an @import removed
            if (reference.statement && reference.statement !== statement) {
                statement = reference.statement;
                statementStart = toBytes(statement.start); // offsets asked in increasing order: before the reference's
            }
            const start = toBytes(reference.start);
            const end = toBytes(reference.end);
            while (next < slotted.length && slotted[next]![1] <= start) next++;
            // a registered file's slot (https://vfs.invalid/…) is a URL the view mints: its blob: URL
            const isSlot = () => next < slotted.length && slotted[next]![0] < end;
            if (reference.statement && !isSlot()) {
                removed.push([statementStart, toBytes(reference.statement.end)]);
                removedEnd = reference.statement.end;
                urls.push(reference.url);
                continue;
            }
            if (keepsUrl(reference.url, isSlot, reference.property, reference.text)) continue;
            drops.push([start, end]);
            urls.push(reference.url);
        }
        if (urls.length === 0) {
            out.push(entry);
            continue;
        }
        const edits: [number, number, string | FileSlot][] = [];
        for (let i = 0; i < slots.length; i += 3) edits.push([slots[i] as number, slots[i + 1] as number, slots[i + 2] as string | FileSlot]);
        for (const [start, end] of drops) edits.push([start, end, '""']);
        edits.sort((a, b) => a[0] - b[0]);
        out.push([path, type, base64, withoutRemoved(edits, removed).flat()]);
        dropped.push({ path, urls, unreadable: null });
    }
    return { entries: out, dropped };
}

// `edits` (sorted) without those inside a range of `removed` (sorted, apart), and each range as an edit to '', in order:
// one walk of both (viewStylesheets; view-passes.ts, viewFilesPlan, does the same in the view).
function withoutRemoved(edits: readonly [number, number, string | FileSlot][], removed: readonly [start: number, end: number][]): [number, number, string | FileSlot][] {
    const out: [number, number, string | FileSlot][] = [];
    let r = 0;
    for (const edit of edits) {
        for (; r < removed.length && removed[r]![1] <= edit[0]; r++) out.push([removed[r]![0], removed[r]![1], '']);
        if (r < removed.length && removed[r]![0] <= edit[0]) continue;
        out.push(edit);
    }
    for (; r < removed.length; r++) out.push([removed[r]![0], removed[r]![1], '']);
    return out;
}

// The byte ranges of a stylesheet's slots (its snapshot edits: [start, end, slot] triples), sorted by where they start.
function slotRanges(edits: ByteEdits): [start: number, end: number][] {
    const ranges: [start: number, end: number][] = [];
    for (let i = 0; i < edits.length; i += 3) ranges.push([edits[i] as number, edits[i + 1] as number]);
    return ranges.sort((a, b) => a[0] - b[0]);
}
