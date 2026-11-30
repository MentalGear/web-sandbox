import type { ByteEdits, FileSlot, FileSnapshotEntry } from './files';
import type { CssOutline, cssReferences, keepsUrl } from './css-references';

/**
 * Sealed mode's passes over the app's files that run in the view, not in the host page (design 03, "A thinner host";
 * HOST_PASSES, host-passes.ts, says per mode where each pass runs). Both are stringified into the view's bootstrap
 * (in-sandbox-view.ts, inSandboxView), and run there at INIT_VIEW, before the view makes a file or starts the worker:
 *
 * - viewFilesPlan: the stylesheet scans and the cut. Which of a registered stylesheet's references name a registered
 *   file (its slots, which become the view's own blob: URLs), in which order the view makes the files so that every
 *   stylesheet comes after the files it names, and which of its other references the one rule for a URL in the view
 *   (keepsUrl, BD7:ISO-1) cuts to `""`, an @import whose URL names no file the view makes cut whole (BD9:LIM-3). It is
 *   the host's pipeline for strict mode in one pass over the same tokenizer and
 *   rule: the file store's reading at registration (files.ts, stylesheetReferences), its snapshot (FileStore.snapshot) and
 *   the view's cut (viewStylesheets); test/unit/view-passes.test.ts holds the two to the same files, notes and order. It
 *   runs in the view because the view applies the sheets and mints the URLs the slots become, and because the view's
 *   renderer already runs this tokenizer and this rule over every `<style>` and style value of the guest's: a registered
 *   stylesheet adds text of the same kind to the same parser, and no edit crosses from a realm that runs guest code.
 * - workerSource: the assembly of the worker's source from the library's prelude (host.ts, _workerPrelude), the app's
 *   files and its entry. It runs in the view because the view makes the worker from that text (the policy admits no code
 *   from strings, so the worker cannot take the entry later); it decodes the entry once, the one text every scan of it
 *   reads (BD8:TST-1), encodes and joins, and reads nothing of the guest's text.
 *
 * What the view finds that ends the build is a name of BUILD_FINDINGS (build-findings.ts), which the view checks before
 * it makes a file: a stylesheet nested deeper than `rules.maxCssDepth` (VIEW_MAX_CSS_DEPTH; `tooDeep`), and the app's
 * files, its stylesheets rewritten, past `rules.maxBytes` (MAX_REWRITTEN_BYTES). The notes are what the element warns of (host.ts, viewFileNoteWarning), in the texts the host's own pipeline warns with in
 * strict mode.
 *
 * Self-contained: each closes over nothing of this module and uses no syntax the build compiles into module-scope helpers.
 */

/** What viewFilesPlan is given besides the files: constants of the library's, in the view's options. */
export interface ViewFileRules {
    /** The files' virtual root (references.ts, VIRTUAL_ROOT): a reference resolves against `root + path`. */
    readonly root: string;
    /** The types the view mints a URL for (VIEW_FILE_TYPES): every other file stays out of the view. */
    readonly viewTypes: readonly string[];
    /** The one load-kind table's rules (load-kinds.ts, LOAD_KINDS) for the kinds a stylesheet's reference makes. */
    readonly kinds: Readonly<Record<string, { readonly types: readonly string[]; readonly prefixes: readonly string[] }>>;
    /** The `@charset` labels the view reads as UTF-8 (files.ts, UTF8_CHARSETS). */
    readonly charsets: readonly string[];
    /** The `@charset` rule as the browser reads it, the source of files.ts's CHARSET_RULE. */
    readonly charsetRule: string;
    /** What a slot puts in place of its range, in bytes (files.ts, SLOT_URL_BYTES). */
    readonly slotBytes: number;
    /** The most bytes the app's files may hold with its stylesheets rewritten (files.ts, MAX_REWRITTEN_BYTES). */
    readonly maxBytes: number;
    /** The most characters of a URL a note carries. */
    readonly maxUrl: number;
    /** The most notes one plan makes. */
    readonly maxNotes: number;
    /** The deepest a stylesheet may nest blocks and functions; one nested deeper ends the build (in-sandbox-view.ts, VIEW_MAX_CSS_DEPTH). */
    readonly maxCssDepth: number;
}

/**
 * One thing the element warns of, by the texts of files.ts and host.ts: a stylesheet that is not UTF-8 (`unlexed`: none
 * of its references name a file), a reference to a registered file of a type its load does not admit (`type`), the
 * stylesheets of one cycle (`cycle`: at most five, and how many), the URLs the view cut from a stylesheet (`cut`: the
 * first, and how many), and a stylesheet the view gets no URL of (`unreadable`: not UTF-8, or a `@charset` of another
 * encoding). Paths are the app's, at most MAX_PATH_LENGTH; a URL is cut to `maxUrl`.
 */
export type ViewFileNote =
    | readonly [note: 'unlexed', path: string]
    | readonly [note: 'type', from: string, target: string, type: string, load: string]
    | readonly [note: 'cycle', paths: readonly string[], count: number]
    | readonly [note: 'cut', path: string, first: string, count: number]
    | readonly [note: 'unreadable', path: string, why: 'utf8' | 'charset'];

/**
 * What viewFilesPlan answers: the view's files, in the order to make them, with their edits; the notes; the bytes; and
 * whether a stylesheet nests deeper than `maxCssDepth`, which ends the build.
 */
export interface ViewFilesPlan {
    readonly viewFiles: FileSnapshotEntry[];
    readonly notes: ViewFileNote[];
    /**
     * What the app's files hold as the view and the worker get them: every file's bytes, a slot as `slotBytes`, a cut as
     * `""`, an @import cut whole as nothing.
     */
    readonly bytes: number;
    /**
     * A stylesheet nests blocks and functions deeper than `maxCssDepth` (BD9:LIM-2): the build ends with its finding
     * (BUILD_FINDINGS.cssDepth), and the view makes no file and starts no worker.
     */
    readonly tooDeep: boolean;
}

/**
 * The view's files from the app's files as given (`entries`: [path, type, base64], no edits): see the file comment.
 * `scan` is cssReferences and `keeps` is keepsUrl, given so that this function closes over nothing.
 */
export function viewFilesPlan(entries: readonly FileSnapshotEntry[], rules: ViewFileRules, scan: typeof cssReferences, keeps: typeof keepsUrl): ViewFilesPlan {
    const notes: ViewFileNote[] = [];
    const note = (made: ViewFileNote) => {
        if (notes.length < rules.maxNotes) notes[notes.length] = made;
    };
    const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    const typeOf = new Map<string, string>();
    const base64Of = new Map<string, string>();
    for (let i = 0; i < entries.length; i++) {
        typeOf.set(entries[i]![0], entries[i]![1]);
        base64Of.set(entries[i]![0], entries[i]![2]);
    }
    const admits = (kind: string, type: string): boolean => {
        const rule = Object.prototype.hasOwnProperty.call(rules.kinds, kind) ? rules.kinds[kind]! : null;
        if (rule === null) return false;
        if (rule.types.indexOf(type) >= 0) return true;
        for (let i = 0; i < rule.prefixes.length; i++) if (type.indexOf(rule.prefixes[i]!) === 0) return true;
        return false;
    };
    const isStylesheet = (type: string) => admits('style', type);
    const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c: string) => c.charCodeAt(0));
    // a BOM kept as U+FEFF at offset 0, so that offsets stay those of the bytes (files.ts, CHARSET_RULE)
    const fatal = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const decoded = (base64: string): string | null => {
        try {
            return fatal.decode(bytesOf(base64));
        } catch {
            return null;
        }
    };
    // The path in the files' URL space a reference names, resolved against the stylesheet's own virtual URL (references.ts,
    // virtualPathOf), or null.
    const pathOf = (value: string, baseUrl: string): string | null => {
        if (/^[\u0000- ]*$/.test(value)) return null;
        let href: string;
        try {
            href = new URL(value, baseUrl).href;
        } catch {
            return null;
        }
        if (href.indexOf(rules.root) !== 0) return null;
        const path = href.slice(rules.root.length);
        if (path.indexOf('?') >= 0 || path.indexOf('#') >= 0) return null;
        return path;
    };

    // `edits` (sorted) without those inside a range of `removed` (sorted, apart), and each range as an edit to '', in order:
    // one walk of both. An edit lies inside a removed @import or after it, since a reference is in one item.
    type Edit = [start: number, end: number, replacement: string | FileSlot];
    const withoutRemoved = (edits: readonly Edit[], removed: readonly [start: number, end: number][]): Edit[] => {
        const out: Edit[] = [];
        let r = 0;
        for (let i = 0; i < edits.length; i++) {
            const edit = edits[i]!;
            for (; r < removed.length && removed[r]![1] <= edit[0]; r++) out[out.length] = [removed[r]![0], removed[r]![1], ''];
            if (r < removed.length && removed[r]![0] <= edit[0]) continue;
            out[out.length] = edit;
        }
        for (; r < removed.length; r++) out[out.length] = [removed[r]![0], removed[r]![1], ''];
        return out;
    };

    // 1. Each stylesheet's references that can name a file, as the store reads them at registration: a stylesheet that is
    // not UTF-8 has none. Offsets stay UTF-16 offsets of the decoded text until the edits are made (step 6).
    type Reference = { start: number; end: number; target: string; kind: string };
    const sources = new Map<string, string>();
    const referencesOf = new Map<string, Reference[]>();
    for (let i = 0; i < entries.length; i++) {
        const [path, type, base64] = entries[i]!;
        if (!isStylesheet(type)) continue;
        const source = decoded(base64);
        if (source === null) {
            note(['unlexed', path]);
            continue;
        }
        sources.set(path, source);
        const found = scan(source, 'files');
        const references: Reference[] = [];
        for (let j = 0; j < found.length; j++) {
            const target = pathOf(found[j]!.url, rules.root + path);
            if (target === null || !typeOf.has(target)) continue; // names no registered file
            references[references.length] = { start: found[j]!.start, end: found[j]!.end, target, kind: found[j]!.kind };
        }
        if (references.length > 0) referencesOf.set(path, references);
    }

    // 2. The registered targets of each stylesheet, of a type its load admits (load-kinds.ts; FR:W1); one note per
    // stylesheet, target and kind that is not.
    const targets = new Map<string, string[]>();
    const mismatched = new Set<string>();
    const stylesheets = [...referencesOf.keys()].sort(byPath);
    for (const path of stylesheets) {
        const named = new Set<string>();
        for (const reference of referencesOf.get(path)!) {
            const type = typeOf.get(reference.target)!;
            if (admits(reference.kind, type)) {
                named.add(reference.target);
                continue;
            }
            const key = `${path}\n${reference.target}\n${reference.kind}`;
            if (mismatched.has(key)) continue;
            mismatched.add(key);
            note(['type', path, reference.target, type, reference.kind]);
        }
        if (named.size > 0) targets.set(path, [...named].sort(byPath));
    }

    // 3. The strongly connected components of the reference graph (Tarjan's algorithm, as files.ts's
    // stronglyConnectedComponents): every reference between two files of one component lies on a cycle and stays as
    // written. Recursive: the depth is bounded by the number of files (MAX_FILES).
    const index = new Map<string, number>();
    const lowLink = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    const component = new Map<string, number>();
    let next = 0;
    let components = 0;
    const connect = (node: string) => {
        index.set(node, next);
        lowLink.set(node, next);
        next++;
        stack.push(node);
        onStack.add(node);
        for (const target of targets.get(node) ?? []) {
            if (!index.has(target)) {
                connect(target);
                lowLink.set(node, Math.min(lowLink.get(node)!, lowLink.get(target)!));
            } else if (onStack.has(target)) {
                lowLink.set(node, Math.min(lowLink.get(node)!, index.get(target)!));
            }
        }
        if (lowLink.get(node) !== index.get(node)) return;
        let member: string;
        do {
            member = stack.pop()!;
            onStack.delete(member);
            component.set(member, components);
        } while (member !== node);
        components++;
    };
    const nodes = [...targets.keys()].sort(byPath);
    for (const node of nodes) if (!index.has(node)) connect(node);
    const onCycle = (from: string, to: string) => component.get(from) === component.get(to);
    const members = new Map<number, string[]>();
    for (const path of nodes) {
        const id = component.get(path)!;
        if (!members.has(id)) members.set(id, []);
        members.get(id)!.push(path);
    }
    for (const paths of members.values()) {
        const cyclic = paths.length > 1 || targets.get(paths[0]!)!.indexOf(paths[0]!) >= 0;
        if (!cyclic) continue;
        const sorted = paths.sort(byPath);
        note(['cycle', sorted.slice(0, 5), sorted.length]);
    }

    // 4. Each stylesheet's slots: a reference to a registered file of an admitted type, off a cycle.
    const slotsOf = new Map<string, Reference[]>();
    for (const path of stylesheets) {
        const slots: Reference[] = [];
        for (const reference of referencesOf.get(path)!) {
            if (admits(reference.kind, typeOf.get(reference.target)!) && !onCycle(path, reference.target)) slots[slots.length] = reference;
        }
        if (slots.length > 0) slotsOf.set(path, slots);
    }

    // 5. The order the view makes the files in: every file without slots, by path, then each stylesheet with slots after
    // every stylesheet with slots it names, depth first in path order (FileStore.snapshot).
    const order: string[] = [];
    for (let i = 0; i < entries.length; i++) if (!slotsOf.has(entries[i]![0])) order[order.length] = entries[i]![0];
    order.sort(byPath);
    const visited = new Set<string>();
    const visit = (path: string) => {
        if (visited.has(path)) return;
        visited.add(path);
        for (const target of targets.get(path) ?? []) if (slotsOf.has(target) && !onCycle(path, target)) visit(target);
        order[order.length] = path;
    };
    for (const path of [...slotsOf.keys()].sort(byPath)) visit(path);

    // 6. The view's files: the types it shows, each stylesheet with only the URLs the rule keeps (files.ts, viewStylesheets),
    // its edits as byte ranges of its registered bytes (in-sandbox-files.ts). What the files hold as rewritten is every
    // file's bytes as given, and what each edit of a stylesheet adds or takes.
    const sizeOf = (base64: string) => Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
    let bytes = 0;
    let tooDeep = false;
    for (let i = 0; i < entries.length; i++) bytes += sizeOf(entries[i]![2]);
    const files: FileSnapshotEntry[] = [];
    for (const path of order) {
        const type = typeOf.get(path)!;
        if (rules.viewTypes.indexOf(type) < 0) continue;
        const base64 = base64Of.get(path)!;
        if (type !== 'text/css') {
            files[files.length] = [path, type, base64];
            continue;
        }
        const source = sources.has(path) ? sources.get(path)! : decoded(base64);
        if (source === null) {
            note(['unreadable', path, 'utf8']);
            continue;
        }
        const charset = new RegExp(rules.charsetRule).exec(source);
        if (charset && rules.charsets.indexOf(charset[1]!.trim().toLowerCase()) < 0) {
            note(['unreadable', path, 'charset']);
            continue;
        }
        const slots = slotsOf.get(path) ?? [];
        const edits: Edit[] = [];
        for (let i = 0; i < slots.length; i++) edits[edits.length] = [slots[i]!.start, slots[i]!.end, [slots[i]!.target]];
        // The references, the @imports they are in, and the nesting no parser of the view's is given past `maxCssDepth`
        // (BD9:LIM-2), in one scan: a stylesheet nested deeper ends the build.
        const outline: CssOutline = { depth: 0, items: [] };
        const found = scan(source, 'loads', '', outline);
        if (outline.depth > rules.maxCssDepth) {
            tooDeep = true;
            continue;
        }
        // The slots and the references, both in source order, are read in one walk: the slots that end before a reference
        // starts end before every later one starts too.
        // An @import at the top level whose URL is not a slot is removed whole (`removed`), its `;` or block included
        // (BD9:LIM-3): an @import of `""` (the cut's, or the guest's own) resolves to the importing sheet, and Chromium's
        // host thread took the square of their number, 95 s for 131 072. So no stylesheet the view makes holds an @import
        // of nothing; the edits of what a removed @import held go with it (withoutRemoved).
        const references = found.sort((a, b) => a.start - b.start);
        const removed: [start: number, end: number][] = [];
        let first = '';
        let cut = 0;
        let at = 0;
        const cutOne = (url: string) => {
            if (cut === 0) first = url.slice(0, rules.maxUrl);
            cut++;
        };
        for (let i = 0; i < references.length; i++) {
            const reference = references[i]!;
            if (removed.length > 0 && reference.start < removed[removed.length - 1]![1]) continue; // in an @import removed
            while (at < slots.length && slots[at]!.end <= reference.start) at++;
            const isSlot = () => at < slots.length && slots[at]!.start < reference.end; // a URL the view mints: its blob: URL
            const statement = reference.statement;
            if (statement && !isSlot()) {
                removed[removed.length] = [statement.start, statement.end];
                cutOne(reference.url);
                continue;
            }
            if (keeps(reference.url, isSlot, reference.property, reference.text)) continue;
            edits[edits.length] = [reference.start, reference.end, '""'];
            cutOne(reference.url);
        }
        if (cut > 0) note(['cut', path, first, cut]);
        edits.sort((a, b) => a[0] - b[0]);
        const made = removed.length > 0 ? withoutRemoved(edits, removed) : edits;
        // UTF-16 offsets to UTF-8 byte offsets, asked in increasing order: one pass of the source (files.ts, utf8Offsets).
        // The source came from a fatal UTF-8 decode, so every surrogate is paired.
        let char = 0;
        let byte = 0;
        const toByte = (offset: number) => {
            for (let i = char; i < offset; i++) {
                const unit = source.charCodeAt(i);
                if (unit < 0x80) byte += 1;
                else if (unit < 0x800) byte += 2;
                else if (unit >= 0xd800 && unit <= 0xdbff) { byte += 4; i++; }
                else byte += 3;
            }
            char = offset;
            return byte;
        };
        const flat: ByteEdits = [];
        for (let i = 0; i < made.length; i++) {
            const start = toByte(made[i]![0]);
            const end = toByte(made[i]![1]);
            const replacement = made[i]![2];
            flat.push(start, end, replacement);
            bytes += (typeof replacement === 'string' ? replacement.length : rules.slotBytes) - (end - start);
        }
        files[files.length] = flat.length > 0 ? [path, type, base64, flat] : [path, type, base64];
    }
    return { viewFiles: files, notes, bytes, tooDeep };
}

/** What workerSource answers: the worker's source, and the entry's text as the source holds it. */
export interface JoinedWorker {
    /** The worker's source, as the view makes the worker from it. */
    readonly source: string;
    /**
     * The entry's text, decoded once (workerSource): what the source runs between the prelude and the marker, and what
     * the prelude is given to scan. Every scan of the entry in sealed mode reads this string and no decoding of its own.
     * `''` where there is no entry.
     */
    readonly entryText: string;
}

/**
 * The worker's source, as the view makes it from what INIT_VIEW gave: the library's prelude (a function of the global,
 * the files and the entry's text: host.ts, _workerPrelude), called with the app's files and the entry's text as
 * literals, then the same text in a function scope of its own, then the line that marks it as having run to its end
 * (`marker`, the build's entryDoneName).
 *
 * The entry is found and decoded here, once, and nowhere else (BD8:TST-1): the prelude's scan (entry-imports.ts,
 * entryHoldsNoImport) reads the literal of the very string the source runs, and the view's scan of an entry that does not
 * parse reads `entryText`, so no two readings of the entry's bytes exist to differ. The decoding is UTF-8 as the Encoding
 * Standard reads a script's bytes, the rule of strict mode's entryText (network-host.ts) too:
 * - a leading BOM is taken off: it marks the encoding and is not the guest's text (kept, U+FEFF would be white space
 *   after `{`, the same program);
 * - an invalid sequence reads as U+FFFD, which is neither white space nor part of a name, so it can neither form an
 *   `import` nor hide one from the scan: the decoding is total, and its result is well-formed, so the Blob the view makes
 *   of the source holds it byte for byte and the worker reads back the string the scan read.
 */
export function workerSource(prelude: string, entries: readonly FileSnapshotEntry[], entry: string, marker: string): JoinedWorker {
    // escaping "<" means the literal can never contain "</script>" or "<!--" (frame-documents.ts, toInlineScriptLiteral)
    const literal = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
    const decode = (base64: string) => new TextDecoder('utf-8').decode(Uint8Array.from(atob(base64), (c: string) => c.charCodeAt(0)));
    let text = '';
    for (let i = 0; i < entries.length; i++) {
        if (entries[i]![0] !== entry) continue;
        text = decode(entries[i]![2]);
        break;
    }
    const source = `${prelude}(this, ${literal(entries)}, ${literal(text)});\n(function () {\n${text}\n}).call(this);\n${marker}();\n`;
    return { source, entryText: text };
}
