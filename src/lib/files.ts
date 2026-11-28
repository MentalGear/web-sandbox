/**
 * The host side of file delivery (backlog C1–C3, ADR-004): path validation, the MIME table and the
 * store that lives on the element. Host-only: nothing here is stringified into the guest. The guest
 * side is src/lib/in-sandbox-files.ts, which receives a snapshot of this store as one literal.
 *
 * Files are part of the app (start()). The store survives reset(), terminate() and the element's removal;
 * every environment build takes a snapshot of it, and nothing reaches a guest that is already running.
 */

import { moduleSpecifierEdits, VIRTUAL_ROOT } from './module-specifiers';
import { mintError } from './minted-errors';
import type { Complete, Holds } from './utils';
import { cssReferences, cssUrlReferences, keepsUrl } from './css-references';
import { virtualPathOf } from './references';
import { admits, type LoadKindName } from './load-kinds';

// The cap (backlog C3). Module constants rather than config: each value was measured to load in all
// three engines (test/e2e/files.spec.ts), so raise one only after that test passes at the new value.
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 1000;
export const MAX_PATH_LENGTH = 256;

/**
 * Sealed mode: the most bytes the app's files may hold as the view and the worker get them, every file's bytes as given
 * with each stylesheet's references rewritten (a slot as SLOT_URL_BYTES, a URL the view cuts as `""`). start() and a
 * commit count the bytes given against MAX_TOTAL_BYTES, without lexing anything in the host page (design 03, "A thinner
 * host"); the view counts this bound before it makes a file, and a build past it ends with `viewFilesTooLarge`
 * (view-passes.ts, viewFilesPlan). The same number as MAX_TOTAL_BYTES: an app the store's quota of the network modes takes
 * (its bytes, plus what every reference that could name a file adds: referenceCost) is within it, since a slot adds at
 * most SLOT_URL_BYTES and a cut takes away.
 */
export const MAX_REWRITTEN_BYTES = MAX_TOTAL_BYTES;

/** A file's content in the app's files ({@link SandboxApp}): a string is stored as UTF-8, a `Uint8Array` is copied. */
export type FileContent = string | Uint8Array;
/**
 * One entry of the app's files ({@link SandboxApp}): the content, typed by its path's extension, or `{ content, type }` with an
 * explicit MIME type.
 */
export type FileEntry = FileContent | { content: FileContent; type: string };

/** One registered file, as `listFiles()` reports it. */
export interface FileInfo {
    /** The path it was registered under, e.g. `src/main.js`. */
    path: string;
    /** Its MIME type: given at registration, or from the extension (`application/octet-stream` when unknown). */
    type: string;
    /** Its size in bytes, as registered. */
    size: number;
}

/**
 * Why a change to the files was refused: the `code` of a {@link FileError}. The strings are API and, for guest writes,
 * wire protocol. They are not {@link RpcErrorCode} values: `start()` and `commitGuestWrites()` refuse the host's own
 * caller, and a guest
 * write is refused by the host's library method.
 * - `INVALID_PATH`: a path is not valid, or a list of paths is not an array.
 * - `INVALID_FILE`: the batch is not an object, or an entry is not a string, a `Uint8Array` or `{ content, type }` with a
 *   valid type (for a guest write: not a write or a remove, or content that is not a string or bytes, a type given
 *   beside it included).
 * - `FILES_QUOTA_EXCEEDED`: the store after the change would exceed 1000 files or 8 MiB. In sealed mode a file counts
 *   its registered bytes; in the network modes a JavaScript file counts its registered bytes plus what its module rewrite
 *   adds, and a stylesheet its bytes plus what its references add.
 * - `FILES_NOT_ALLOWED`: an opt-in is missing, either a guest write while `guestWrites` is off or a commit of a file
 *   whose type is not inert without `{ code: true }`.
 * - `FILES_BUSY`: a guest write past the per-environment rate ({@link GUEST_WRITES_PER_SECOND},
 *   {@link GUEST_WRITE_BYTES_PER_SECOND}). Retryable.
 *
 * In the guest, every failed lookup is `NOT_FOUND`, which is not in this set.
 */
export type FileErrorCode = 'INVALID_PATH' | 'INVALID_FILE' | 'FILES_QUOTA_EXCEEDED' | 'FILES_NOT_ALLOWED' | 'FILES_BUSY';

/** Every FileErrorCode, as a value (S76): what docs/API.md's Files table lists, with the guest's NOT_FOUND. */
export const FILE_ERROR_CODES = ['INVALID_PATH', 'INVALID_FILE', 'FILES_QUOTA_EXCEEDED', 'FILES_NOT_ALLOWED', 'FILES_BUSY'] as const satisfies readonly FileErrorCode[];
type FileErrorCodesComplete = Holds<Complete<FileErrorCode, typeof FILE_ERROR_CODES>>;

/**
 * The guest's view of the registered files: the global `sandboxFiles`, present in every environment (empty when no file
 * is registered). Every failed lookup is an `Error` with `code: 'NOT_FOUND'`.
 *
 * @remarks
 * With `guestWrites` the guest's own writes, once the host acknowledged them, are part of this view; no URL is minted
 * for them. This interface is what the guest sees, so no host code implements it.
 */
export interface SandboxFiles {
    /**
     * The registered paths with the guest's acknowledged writes and removals applied.
     *
     * @returns The paths, sorted.
     */
    list(): string[];
    /**
     * The file's `blob:` URL, minted in the guest's own realm (the rewritten form of a module or stylesheet).
     *
     * @remarks
     * In strict mode's worker only a file of a type the view shows has a URL; any other is `read()` and `text()` only.
     *
     * @param path - A registered path.
     * @returns The URL.
     * @throws An `Error` with `code: 'NOT_FOUND'` for a path that is not there (its message says `no such file`), and, with
     * a message that says the file has no URL, for a file that is there and has none: a path the guest wrote, and in
     * strict mode's worker a type the view does not show.
     */
    url(path: string): string;
    /**
     * The bytes as registered, or as the guest wrote them.
     *
     * @param path - A registered path or one the guest wrote.
     * @returns A fresh copy per call. Rejects with `NOT_FOUND` when there is no such file.
     */
    read(path: string): Promise<Uint8Array>;
    /**
     * The content as registered, or as the guest wrote it, decoded as UTF-8.
     *
     * @param path - A registered path or one the guest wrote.
     * @returns The text. Rejects with `NOT_FOUND` when there is no such file.
     */
    text(path: string): Promise<string>;
    /**
     * Asks the host to record a write. The guest's view changes only once the host has recorded it. The entry's bytes are
     * copied when this is called.
     *
     * @remarks
     * A write carries a path and bytes, never a type: the type is the library's for the path's extension, or
     * `application/octet-stream` for one it does not know (I8). A `Blob`'s own `type` is not read. An entry that is not one
     * of the kinds of content below, a `{ content, type }` object included, is refused `INVALID_FILE`.
     *
     * @param path - The path to write; its extension decides the file's type.
     * @param entry - The content: a string (written as UTF-8), a `Blob` (its bytes), an `ArrayBuffer` or a typed array.
     * @returns Resolves once the host recorded the write. Rejects with the host's {@link FileErrorCode}, or with
     * `FILES_NOT_ALLOWED` without sending when `guestWrites` is off.
     */
    write(path: string, entry: unknown): Promise<void>;
    /**
     * Asks the host to record a removal.
     *
     * @param path - The path to remove.
     * @returns Resolves once the host recorded it. Rejects with `NOT_FOUND` for a path in neither the store nor the
     * guest's writes.
     */
    remove(path: string): Promise<void>;
}

/**
 * The shape of every refusal of the file methods: a plain `Error` with an own `code`. Branch on the code, never on the
 * message.
 */
export interface FileError extends Error {
    /** Why the change was refused. */
    code: FileErrorCode;
}

/** A refusal of the files, made by the library's factory: a guest receives its code and a fixed text, never `message`. */
export function fileError(code: FileErrorCode, message: string): FileError {
    return mintError(code, `[Sandbox] ${message}`);
}

// One segment's characters: the RFC 3986 unreserved and sub-delims characters, plus '@'. Nothing that a URL
// parser decodes, folds or treats as a delimiter: no %, \, :, ?, #, whitespace, controls or non-ASCII.
const SEGMENT = /^[A-Za-z0-9._~!$&'()*+,;=@-]+$/;
const ROUND_TRIP_BASE = 'https://vfs.invalid/';

const segmentsOf = (path: string) => path.split('/');

/**
 * The rules a path keeps, each with the text a refusal names it by (BD7:NEW-2), in the order they are checked: a path is
 * valid when every rule holds (isValidPath), and a refusal names the first rule it breaks (checkPath). Paths are
 * validated, never normalised: a path the guest could spell two ways, or that a URL parser would rewrite, is refused
 * rather than repaired. So `a/./b`, `a//b`, `/a` and `%2e%2e` are refused, and an accepted path is exactly what new URL()
 * keeps. `string` is checked first; every other rule is given a string.
 */
export const PATH_RULES = {
    string: { text: 'a path must be a string', holds: (path: unknown) => typeof path === 'string' },
    length: { text: `a path must have 1 to ${MAX_PATH_LENGTH} characters`, holds: (path: string) => path.length > 0 && path.length <= MAX_PATH_LENGTH },
    characters: {
        text: "a path must hold only ASCII letters, digits and the characters ._~!$&'()*+,;=@- between its slashes (nothing a URL parser decodes or treats as a delimiter: no %, \\, :, ?, #, whitespace, controls or non-ASCII)",
        holds: (path: string) => segmentsOf(path).every(segment => segment === '' || SEGMENT.test(segment)),
    },
    leadingSlash: { text: 'a path must not start with "/": it is relative to the root of the files', holds: (path: string) => !path.startsWith('/') },
    trailingSlash: { text: 'a path must not end with "/": it names a file', holds: (path: string) => !path.endsWith('/') },
    emptySegment: { text: 'a path must not hold "//": its segments are separated by single slashes', holds: (path: string) => !path.includes('//') },
    dotSegment: { text: 'a path must not have a "." or ".." segment: a path is never normalised', holds: (path: string) => !segmentsOf(path).some(segment => segment === '.' || segment === '..') },
    // Belt and braces: the rules above already imply it.
    urlRoundTrip: { text: 'a path must be exactly what a URL parser keeps of it', holds: (path: string) => new URL(path, ROUND_TRIP_BASE).href === ROUND_TRIP_BASE + path },
} as const;

/** The name of a rule of {@link PATH_RULES}. */
export type PathRule = keyof typeof PATH_RULES;

/** The first rule of {@link PATH_RULES} that `path` breaks, or null when it keeps every one. */
export function brokenPathRule(path: unknown): PathRule | null {
    if (!PATH_RULES.string.holds(path)) return 'string';
    const text = path as string;
    for (const rule of Object.keys(PATH_RULES) as PathRule[]) {
        if (rule === 'string') continue;
        if (!PATH_RULES[rule].holds(text)) return rule;
    }
    return null;
}

/** Whether `path` may name a file: it keeps every rule of {@link PATH_RULES}. */
export function isValidPath(path: unknown): path is string {
    return brokenPathRule(path) === null;
}

/**
 * Refuses `path` with INVALID_PATH unless it keeps every rule of {@link PATH_RULES}; the message, for the library's
 * caller, names the first rule it breaks (BD7:NEW-2). A guest never receives it: it receives the code and a fixed text.
 */
export function checkPath(path: unknown, caller: string): asserts path is string {
    const broken = brokenPathRule(path);
    if (broken === null) return;
    throw fileError('INVALID_PATH', `${caller} refused the path ${describePath(path)}: ${PATH_RULES[broken].text}.`);
}

// Never empty: a blob with an empty type is applied as a stylesheet by every engine
// (docs/archive/research/blob-delivery-probe.md, section 2), so an unknown file must not get one.
export const FALLBACK_TYPE = 'application/octet-stream';

/** One extension's row of FILE_TYPES. */
export interface FileTypeRow {
    /** The type a file of this extension gets. */
    readonly type: string;
    /** Whether a guest write of it commits without `{ code: true }`. */
    readonly inert: boolean;
}

/**
 * The one table of file types (I8): for each extension, the type a file gets from its path, and whether it is inert,
 * the one decision of which guest writes commit without `{ code: true }` and which saved files keep their name
 * (INERT_TYPES, derived from it). An inert type is one the browser only decodes or shows as text: a raster image, a font, audio, video, plain
 * text, JSON or CSS. Every other type (JavaScript, HTML, SVG, XML, WebAssembly, Markdown, CSV, WebVTT) runs or is parsed
 * as a document somewhere, and so is code; so is FALLBACK_TYPE, the type of an extension the table does not have. A
 * guest write's type is always this table's for its path (CheckedFile.fromGuest): the guest gives bytes, never a type.
 * Keys are lower case; the lookup lower-cases the extension. test/unit/file-types.test.ts runs every row.
 */
export const FILE_TYPES = {
    js: { type: 'text/javascript', inert: false },
    mjs: { type: 'text/javascript', inert: false },
    css: { type: 'text/css', inert: true },
    html: { type: 'text/html', inert: false },
    htm: { type: 'text/html', inert: false },
    json: { type: 'application/json', inert: true },
    map: { type: 'application/json', inert: true },
    xml: { type: 'application/xml', inert: false },
    txt: { type: 'text/plain', inert: true },
    md: { type: 'text/markdown', inert: false },
    csv: { type: 'text/csv', inert: false },
    vtt: { type: 'text/vtt', inert: false },
    wasm: { type: 'application/wasm', inert: false },
    svg: { type: 'image/svg+xml', inert: false },
    png: { type: 'image/png', inert: true },
    jpg: { type: 'image/jpeg', inert: true },
    jpeg: { type: 'image/jpeg', inert: true },
    gif: { type: 'image/gif', inert: true },
    webp: { type: 'image/webp', inert: true },
    avif: { type: 'image/avif', inert: true },
    ico: { type: 'image/x-icon', inert: true },
    bmp: { type: 'image/bmp', inert: true },
    woff: { type: 'font/woff', inert: true },
    woff2: { type: 'font/woff2', inert: true },
    ttf: { type: 'font/ttf', inert: true },
    otf: { type: 'font/otf', inert: true },
    mp3: { type: 'audio/mpeg', inert: true },
    wav: { type: 'audio/wav', inert: true },
    ogg: { type: 'audio/ogg', inert: true },
    oga: { type: 'audio/ogg', inert: true },
    m4a: { type: 'audio/mp4', inert: true },
    flac: { type: 'audio/flac', inert: true },
    mp4: { type: 'video/mp4', inert: true },
    webm: { type: 'video/webm', inert: true },
    ogv: { type: 'video/ogg', inert: true },
} as const satisfies Readonly<Record<string, FileTypeRow>>;

/**
 * The types commitGuestWrites() applies without `{ code: true }`, and the types whose files save() keeps the name of
 * (guest-bytes.ts): the types of FILE_TYPES's inert rows, and no other. Exact strings: `image/svg+xml` is a document
 * that can carry script, and FALLBACK_TYPE, an extension the table does not have, is not inert either.
 */
export const INERT_TYPES: ReadonlySet<string> = inertTypes();

function inertTypes(): ReadonlySet<string> {
    const types = new Set<string>();
    for (const row of Object.values(FILE_TYPES) as FileTypeRow[]) if (row.inert) types.add(row.type);
    return types;
}

/**
 * Whether a file of this type is JavaScript: a script load admits it (load-kinds.ts, the one table), it loads
 * through script-src, and its module specifiers are rewritten. Only text/javascript comes from the extension table.
 */
export function isJavaScriptType(type: string): boolean {
    return admits('script', type);
}

/** Whether a file of this type is a stylesheet (load-kinds.ts): its url() and @import references are rewritten. */
export function isStylesheetType(type: string): boolean {
    return admits('style', type);
}

/** The row of FILE_TYPES for an extension (case-insensitive), or null for one the table does not have. */
function fileTypeRow(extension: string): FileTypeRow | null {
    const key = extension.toLowerCase();
    return Object.hasOwn(FILE_TYPES, key) ? FILE_TYPES[key as keyof typeof FILE_TYPES] : null;
}

/** The type a file gets from its extension (case-insensitive), or FALLBACK_TYPE. Never empty. */
export function mimeTypeFor(path: string): string {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return FALLBACK_TYPE; // no extension, or a dotfile such as .env
    const row = fileTypeRow(name.slice(dot + 1));
    return row ? row.type : FALLBACK_TYPE;
}

// type "/" subtype, each an RFC 6838 restricted name. No parameters: a blob's type is the whole
// string, and `text/css;x` would only be another way to spell a type the CSP mapping has to know.
const MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

/** Whether `type` may override a file's type. */
export function isValidMimeType(type: unknown): type is string {
    return typeof type === 'string' && MIME_TYPE.test(type);
}

interface StoredFile {
    type: string;
    size: number; // registered bytes: what listFiles() reports and read() returns
    cost: number; // what counts against MAX_TOTAL_BYTES: size plus rewriteCost(edits) plus referenceCost(references)
    base64: string; // the bytes as registered, encoded once at registration: the snapshot needs nothing else
    edits: ByteEdits | null; // the module rewrite, for JavaScript files whose specifiers were rewritten
    references: CssReferenceRange[] | null; // a stylesheet's references that could name a file
}

/**
 * A slot in a stylesheet: the guest replaces the edit's range with a CSS string holding this file's
 * blob: URL (inSandboxFiles).
 */
export type FileSlot = [path: string];

/**
 * A rewrite as the guest receives it: flat triples [start, end, replacement, ...], where
 * [start, end) is a range of the registered BYTES (sorted, non-overlapping). The replacement is a text
 * (a JavaScript file's module rewrite) or a slot (a stylesheet's reference to a registered file). The
 * guest builds the delivered form from slices of the registered bytes and the replacements
 * (inSandboxFiles), so the literal carries the file once.
 */
export type ByteEdits = (number | string | FileSlot)[];

/**
 * One file as the guest bootstrap receives it: [path, type, base64], plus the rewrite for a JavaScript
 * file whose relative specifiers were rewritten (module-specifiers.ts) or a stylesheet whose references
 * name registered files (css-references.ts).
 */
export type FileSnapshotEntry = [path: string, type: string, base64: string] | [path: string, type: string, base64: string, edits: ByteEdits];

/**
 * A stylesheet's reference that could name a file, found at registration: [start, end) in the
 * registered bytes, the path it resolves to against the stylesheet's own virtual URL, and the kind of load it
 * makes (css-references.ts). Whether a file of an admitted type is registered at that path is decided per build,
 * in snapshot(): the store can change in between.
 */
export type CssReferenceRange = [start: number, end: number, path: string, kind: LoadKindName];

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

// What a slot puts into the guest's stylesheet in place of its range: a CSS string holding a blob: URL
// of this realm, `"blob:null/<36-character UUID>"`, 48 characters (the guest's origin is opaque, so it
// serialises as "null"; nothing in the URL needs a CSS escape).
export const SLOT_URL_BYTES = 48;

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

/**
 * One file checked against the store's rules: a valid path, its bytes copied from the caller's data, and its
 * type as the store assigns it (the override, or the extension table). `CheckedFile.from()` is the only way to
 * make one (the constructor is private), so a value of this type has passed the same parseEntry() as every
 * registered file: the guest-write overlay keeps its writes in this form (guest-writes.ts), and the type it
 * shows the host and checks against the inert list is the very type the store will load the file as.
 */
export class CheckedFile {
    private constructor(readonly type: string, readonly bytes: Uint8Array) {}

    /** Checks `path` and `entry` (a FileEntry); throws INVALID_PATH or INVALID_FILE. `caller` names the API in messages. */
    static from(path: unknown, entry: unknown, caller: string): CheckedFile {
        checkPath(path, caller);
        const { type, bytes } = parseEntry(path, entry, caller);
        return new CheckedFile(type, bytes);
    }

    /**
     * A guest's write (I8): `content` is its bytes (a FileContent, as the guest's sandboxFiles sends them), and the type
     * is FILE_TYPES's for the path, never one the guest gives. Anything else, a `{ content, type }` included, is refused
     * INVALID_FILE: a guest cannot name a type, so no type it claims can disagree with the path. Throws INVALID_PATH or
     * INVALID_FILE.
     */
    static fromGuest(path: unknown, content: unknown, caller: string): CheckedFile {
        checkPath(path, caller);
        const bytes = toBytes(content);
        if (!bytes) throw fileError('INVALID_FILE', `${caller} refused ${describePath(path)}: content must be a string or bytes; its type is the one its path's extension has.`);
        return new CheckedFile(mimeTypeFor(path), bytes);
    }
}

/**
 * One change to the store, for FileStore.apply(): files to add or replace, and paths to remove. Every value of
 * `put` is a FileEntry or a CheckedFile, every key and every entry of `remove` is checked by isValidPath(). A
 * path may appear in one of the two only.
 */
export interface FileChanges {
    put?: ReadonlyMap<unknown, unknown>;
    remove?: readonly unknown[];
}

// A change that passed every check except the rewrite costs (FileStore._plan).
interface FilePlan {
    put: Map<string, CheckedFile>;
    remove: Set<string>;
    totalBytes: number; // the store's total cost after the change, counting each put file's registered bytes only
}

/**
 * What a store's quota counts against MAX_TOTAL_BYTES, chosen by the mode when the store is made (app-start.ts,
 * readFiles), and kept by every copy of it:
 * - `bytes`: the bytes given, and nothing of the store reads a file. Sealed mode's (design 03, "A thinner host"): its
 *   view finds a stylesheet's references and its worker reads no module rewrite (in strict and sealed mode a JavaScript
 *   file has no URL in the worker, so its specifiers never resolve there: in-sandbox-files.ts, `urlTypes`), so no lexer of
 *   guest text runs in the host page; the view bounds what the rewrites add (MAX_REWRITTEN_BYTES).
 * - `rewrites`: the bytes given, plus what each JavaScript file's module rewrite and each stylesheet's references add,
 *   lexed and tokenized at registration in the host page (rewriteModule, stylesheetReferences). The network modes'.
 */
export type FileQuota = 'bytes' | 'rewrites';

/**
 * The files of one element. Every mutation goes through apply(), which validates the whole change against
 * the store it would produce before changing anything, so a refused call leaves the store exactly as it was.
 * register(), unregister() and the guest-write commit (guest-writes.ts) are thin wrappers over it: path and
 * entry validation, types, refusal codes and the quota are one implementation.
 */
export class FileStore {
    private _files = new Map<string, StoredFile>();
    private _totalBytes = 0; // the sum of every file's cost
    private _warnedCycles = new Set<string>(); // reference cycles already warned about (snapshot)
    private _warnedKinds = new Set<string>(); // references to a file of a type their load does not admit, warned about (snapshot)

    // Lexer failures are reported here, once per registration of the file (console.warn by default). `quota`: what the
    // quota counts, and whether the store reads any file (FileQuota).
    constructor(private readonly _warn: (message: string) => void = message => console.warn(message), readonly quota: FileQuota = 'rewrites') {}

    /**
     * Adds or replaces the given files. Returns the paths whose content or type changed (sorted);
     * re-registering an identical file changes nothing. Throws a FileError and changes nothing on refusal.
     */
    register(files: unknown): string[] {
        if (files === null || typeof files !== 'object' || Array.isArray(files)) {
            throw fileError('INVALID_FILE', 'register() expects an object mapping paths to file contents.');
        }
        return this.apply({ put: new Map(Object.entries(files)) }, 'register()');
    }

    /**
     * Removes the given paths, or every file when `paths` is undefined. Paths that are not registered
     * are ignored. Returns the paths removed (sorted). Throws INVALID_PATH and removes nothing if
     * `paths` is not an array of valid paths.
     */
    unregister(paths?: unknown): string[] {
        if (paths === undefined) return this.apply({ remove: [...this._files.keys()] }, 'unregister()');
        if (!Array.isArray(paths)) throw fileError('INVALID_PATH', 'unregister() expects an array of paths.');
        return this.apply({ remove: paths }, 'unregister()');
    }

    /**
     * A copy of the store as it is now, for one environment build (host.ts): the build's snapshot and the guest-write
     * overlay's answers come from it, never from the store as it changes afterwards. Cheap: stored files are never
     * mutated, only replaced. Warnings are shared with this store, so a build's snapshot warns once per element.
     */
    copy(): FileStore {
        const copy = new FileStore(this._warn, this.quota);
        copy._files = new Map(this._files);
        copy._totalBytes = this._totalBytes;
        copy._warnedCycles = this._warnedCycles;
        copy._warnedKinds = this._warnedKinds;
        return copy;
    }

    /** Whether a file is stored at `path`. */
    has(path: string): boolean {
        return this._files.has(path);
    }

    /**
     * Checks a change without making it: every path and entry, the file count and the registered bytes against
     * MAX_TOTAL_BYTES, exactly as apply() does first, but without lexing (rewriteCost, referenceCost) or
     * encoding anything. Throws the refusal apply() would throw for those; apply() may still refuse the same
     * change for what the rewrites add. Used for a guest's write (guest-writes.ts), whose full check is its commit.
     */
    check(changes: FileChanges, caller: string): void {
        this._plan(changes, caller);
    }

    /**
     * The one mutation of the store: adds or replaces `changes.put` and removes `changes.remove` (paths not
     * stored are ignored), atomically. Returns the paths whose content or type changed or that were removed,
     * sorted; re-registering an identical file changes nothing. Throws a FileError and changes nothing on
     * refusal. `caller` names the public API in refusal messages.
     */
    apply(changes: FileChanges, caller: string): string[] {
        const { put, remove, totalBytes: registeredBytes } = this._plan(changes, caller);
        const quotaError = () => fileError('FILES_QUOTA_EXCEEDED', `${caller} refused: at most ${MAX_TOTAL_BYTES} bytes in total.`);
        let totalBytes = registeredBytes;

        // Then with what each module rewrite (rewriteCost) and each stylesheet's references
        // (referenceCost) add. Lexed and tokenized now, still before any change; a store that counts the bytes given reads
        // no file (FileQuota).
        const rewrites = new Map<string, ModuleRewrite>();
        const stylesheets = new Map<string, StylesheetReferences>();
        for (const [path, file] of this.quota === 'rewrites' ? put : []) {
            if (isJavaScriptType(file.type)) {
                const rewrite = rewriteModule(path, file.bytes);
                rewrites.set(path, rewrite);
                totalBytes += rewriteCost(rewrite.edits);
            } else if (isStylesheetType(file.type)) {
                const found = stylesheetReferences(path, file.bytes);
                stylesheets.set(path, found);
                totalBytes += referenceCost(found.references);
            }
        }
        if (totalBytes > MAX_TOTAL_BYTES) throw quotaError();

        // validated: apply. Encoded only now.
        const changed: string[] = [];
        for (const path of remove) {
            if (!this._files.has(path)) continue;
            this._files.delete(path);
            changed.push(path);
        }
        for (const [path, { type, bytes }] of put) {
            const rewrite = rewrites.get(path);
            const edits = rewrite?.edits ?? null;
            const stylesheet = stylesheets.get(path);
            const references = stylesheet?.references ?? null;
            const cost = bytes.length + rewriteCost(edits) + referenceCost(references);
            const file: StoredFile = { type, size: bytes.length, cost, base64: toBase64(bytes), edits, references };
            const existing = this._files.get(path);
            if (existing && existing.type === file.type && existing.base64 === file.base64) continue;
            this._files.set(path, file);
            changed.push(path);
            // once per file registration, and only for a file that changed: delivered as registered
            if (rewrite?.failure) this._warn(`[Sandbox] ${describePath(path)} is registered as JavaScript but could not be lexed as a module (${rewrite.failure}), so its relative imports were not rewritten and will fail in the guest. The file is delivered unchanged.`);
            if (stylesheet?.failure) this._warn(unlexedStylesheetWarning(path, stylesheet.failure));
        }
        this._totalBytes = totalBytes;
        return changed.sort();
    }

    // The first half of every check (apply() and check()): each path and entry in order, then the file count,
    // then the registered bytes alone, so an oversized change is refused before any lexing or encoding work.
    // A file being replaced or removed gives back its whole cost (registered bytes plus what its rewrite added).
    private _plan(changes: FileChanges, caller: string): FilePlan {
        const put = new Map<string, CheckedFile>();
        for (const [path, entry] of changes.put ?? []) {
            // a CheckedFile has been through CheckedFile.from() already: its bytes are a copy, its type the store's
            put.set(path as string, entry instanceof CheckedFile && isValidPath(path) ? entry : CheckedFile.from(path, entry, caller));
        }
        const remove = new Set<string>();
        for (const path of changes.remove ?? []) {
            checkPath(path, caller);
            if (put.has(path)) throw fileError('INVALID_PATH', `${caller} refused the path ${describePath(path)}: it is both written and removed.`);
            remove.add(path);
        }

        let fileCount = this._files.size;
        for (const path of put.keys()) if (!this._files.has(path)) fileCount++;
        for (const path of remove) if (this._files.has(path)) fileCount--;
        if (fileCount > MAX_FILES) throw fileError('FILES_QUOTA_EXCEEDED', `${caller} refused: at most ${MAX_FILES} files.`);

        let totalBytes = this._totalBytes;
        for (const [path, file] of put) totalBytes += file.bytes.length - (this._files.get(path)?.cost ?? 0);
        for (const path of remove) totalBytes -= this._files.get(path)?.cost ?? 0;
        if (totalBytes > MAX_TOTAL_BYTES) throw fileError('FILES_QUOTA_EXCEEDED', `${caller} refused: at most ${MAX_TOTAL_BYTES} bytes in total.`);
        return { put, remove, totalBytes };
    }

    /** The registered bytes of the file at `path`, as base64, or null when none is stored. */
    base64(path: string): string | null {
        return this._files.get(path)?.base64 ?? null;
    }

    /** Every file, sorted by path, as fresh objects. */
    list(): FileInfo[] {
        const infos: FileInfo[] = [];
        for (const [path, file] of this._files) infos.push({ path, type: file.type, size: file.size });
        return infos.sort((a, b) => (a.path < b.path ? -1 : 1));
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
     * per distinct cycle per store.
     *
     * A reference names a registered file only if the file's type is admitted for the reference's kind of load
     * (load-kinds.ts; FR:W1): an @import names a stylesheet, a url() in @font-face a font,
     * any other url() an image. A reference to a file of another type is left as written (fails closed), with one
     * warning per stylesheet, target and kind; it is no edge either, so it can make no cycle.
     */
    snapshot(): FileSnapshotEntry[] {
        // the references of a stylesheet that name a registered file of an admitted type: the one test, used below
        const resolves = (from: string, [, , target, kind]: CssReferenceRange): boolean => {
            const file = this._files.get(target);
            if (!file) return false;
            if (admits(kind, file.type)) return true;
            this._warnKindMismatch(from, target, file.type, kind);
            return false;
        };
        const targets = new Map<string, string[]>(); // a stylesheet's registered targets, sorted, unique
        for (const [path, file] of this._files) {
            if (!file.references) continue;
            const named = new Set<string>();
            for (const reference of file.references) if (resolves(path, reference)) named.add(reference[2]);
            if (named.size > 0) targets.set(path, [...named].sort());
        }
        const component = stronglyConnectedComponents(targets);
        const onCycle = (from: string, to: string) => component.get(from) === component.get(to);
        this._warnCycles(targets, component);

        const entryOf = (path: string, file: StoredFile): FileSnapshotEntry => {
            if (file.edits) return [path, file.type, file.base64, [...file.edits]];
            const edits: ByteEdits = [];
            for (const [start, end, target, kind] of file.references ?? []) {
                const named = this._files.get(target);
                if (named && admits(kind, named.type) && !onCycle(path, target)) edits.push(start, end, [target]);
            }
            return edits.length > 0 ? [path, file.type, file.base64, edits] : [path, file.type, file.base64];
        };

        const plain: FileSnapshotEntry[] = [];
        const slotted = new Map<string, FileSnapshotEntry>();
        for (const [path, file] of this._files) {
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

    private _warnKindMismatch(from: string, target: string, type: string, kind: LoadKindName) {
        const message = kindMismatchWarning(from, target, type, kind);
        if (this._warnedKinds.has(message)) return;
        this._warnedKinds.add(message);
        this._warn(message);
    }

    // One warning per distinct cycle (a strongly connected component with more than one file, or a
    // stylesheet that names itself), naming its files, the first time a build meets it.
    private _warnCycles(targets: Map<string, string[]>, component: Map<string, number>) {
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
            if (this._warnedCycles.has(message)) continue;
            this._warnedCycles.add(message);
            this._warn(message);
        }
    }
}

/** The warning for a stylesheet the store or the view could not read (`failure`: why): none of its references resolve. */
export function unlexedStylesheetWarning(path: string, failure: string): string {
    return `[Sandbox] ${describePath(path)} is registered as CSS but is ${failure}, so its url() and @import references were not rewritten and will fail in the guest. The file is delivered unchanged.`;
}

/** The warning for a stylesheet's reference to a registered file of a type its kind of load does not admit (FR:W1). */
export function kindMismatchWarning(from: string, target: string, type: string, kind: 'style' | 'font' | 'image' | LoadKindName): string {
    return `[Sandbox] the stylesheet ${describePath(from)} names ${describePath(target)} as ${kind === 'style' ? 'a stylesheet (@import)' : kind === 'font' ? 'a font (@font-face)' : 'an image (url())'}, but its type is ${type}, so the reference is left as written and will not load in the guest.`;
}

/** The warning for the stylesheets of one reference cycle: `first`, at most five of them in path order, of `count`. */
export function stylesheetCycleWarning(first: readonly string[], count: number): string {
    return `[Sandbox] the stylesheets ${first.slice(0, 5).map(describePath).join(', ')}${count > 5 ? ', …' : ''} reference each other in a cycle, so the references between them are left as written and will not load in the guest. Their other references still resolve.`;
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


// The labels of UTF-8 (Encoding Standard), and the UTF-16 ones, which a stylesheet's @charset reads as UTF-8 (CSS Syntax).
export const UTF8_CHARSETS = ['unicode-1-1-utf-8', 'unicode11utf8', 'unicode20utf8', 'utf-8', 'utf8', 'x-unicode20utf8', 'utf-16be', 'utf-16le'];
// The @charset rule as the browser reads it: these bytes at the very start of the file (CSS Syntax, the fallback encoding).
export const CHARSET_RULE = /^@charset "([^"]{0,1014})";/;

/**
 * Strict and sealed mode's registered stylesheets as the view gets them: with only the URLs the one rule for a URL in the
 * view keeps (keepsUrl, css-references.ts; BD7:ISO-1). A reference to a registered file is a slot the snapshot already
 * holds (FileStore.snapshot: a file of an admitted type, off a cycle), which becomes the view's blob: URL, a URL the view
 * mints; a fragment-only URL stays in a reference property (keepsUrl). Every other reference the browser could load
 * (cssReferences, `loads` scope: `url()`, `@import`, `image-set()`, `@font-face` sources, any string) becomes `""`
 * through the snapshot's own edits, whatever it names: a network URL (no attribute reaches a load that CSS makes, so it
 * would carry the listed origin's cookies on Firefox and WebKit: S74, BD2:ISO-2, docs/research/21_crossorigin_loads), a
 * URL of any other scheme (which the host page's policy refuses and reports with its scheme whole), or a relative URL
 * that names no registered file. The browser must read the file as the tokenizer did, so a stylesheet that is not UTF-8,
 * or whose `@charset` names another encoding, gets no URL in the view at all (its references fail closed). `entries` are
 * the view's files (FileSnapshotEntry); every other entry is returned as it is. Each stylesheet that lost something is in
 * `dropped`, for the element's warning.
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
        const references = cssReferences(source, 'loads').sort((a, b) => a.start - b.start);
        let next = 0;
        for (const reference of references) {
            const start = toBytes(reference.start);
            const end = toBytes(reference.end);
            while (next < slotted.length && slotted[next]![1] <= start) next++;
            // a registered file's slot (https://vfs.invalid/…) is a URL the view mints: its blob: URL
            const isSlot = () => next < slotted.length && slotted[next]![0] < end;
            if (keepsUrl(reference.url, isSlot, reference.property, reference.text)) continue;
            drops.push([start, end]);
            urls.push(reference.url);
        }
        if (drops.length === 0) {
            out.push(entry);
            continue;
        }
        const edits: [number, number, string | FileSlot][] = [];
        for (let i = 0; i < slots.length; i += 3) edits.push([slots[i] as number, slots[i + 1] as number, slots[i + 2] as string | FileSlot]);
        for (const [start, end] of drops) edits.push([start, end, '""']);
        edits.sort((a, b) => a[0] - b[0]);
        out.push([path, type, base64, edits.flat()]);
        dropped.push({ path, urls, unreadable: null });
    }
    return { entries: out, dropped };
}

// The byte ranges of a stylesheet's slots (its snapshot edits: [start, end, slot] triples), sorted by where they start.
function slotRanges(edits: ByteEdits): [start: number, end: number][] {
    const ranges: [start: number, end: number][] = [];
    for (let i = 0; i < edits.length; i += 3) ranges.push([edits[i] as number, edits[i + 1] as number]);
    return ranges.sort((a, b) => a[0] - b[0]);
}

interface ParsedFile {
    type: string;
    bytes: Uint8Array; // already a copy of the caller's data
}

// One entry of a change, at a path already checked (CheckedFile.from): its bytes copied, its type the
// override or the extension table's. Throws INVALID_FILE.
function parseEntry(path: string, entry: unknown, caller: string): ParsedFile {
    const isWrapped = entry !== null && typeof entry === 'object' && !isUint8Array(entry);
    const content = isWrapped ? (entry as { content?: unknown }).content : entry;
    const type = isWrapped ? (entry as { type?: unknown }).type : mimeTypeFor(path);

    const bytes = toBytes(content);
    if (!bytes) throw fileError('INVALID_FILE', `${caller} refused ${describePath(path)}: content must be a string or a Uint8Array.`);
    if (!isValidMimeType(type)) throw fileError('INVALID_FILE', `${caller} refused ${describePath(path)}: type must be a MIME type such as "text/plain".`);

    return { type: type.toLowerCase(), bytes };
}

// Realm-independent: a Uint8Array from another frame is still one.
function isUint8Array(value: unknown): value is Uint8Array {
    return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}

// A copy, so a caller mutating its array afterwards changes nothing that was registered.
function toBytes(content: unknown): Uint8Array | null {
    if (typeof content === 'string') return new TextEncoder().encode(content);
    if (!isUint8Array(content)) return null;
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice();
}

function toBase64(bytes: Uint8Array): string {
    // Uint8Array.prototype.toBase64 where the engine has it (much faster), else chunked btoa
    const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
    if (typeof native === 'function') return native.call(bytes);
    const CHUNK = 0x8000; // keeps String.fromCharCode's argument list well below engine limits
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

/** A path for a refusal message: bounded, and quoted so control characters are visible. Never throws. */
export function describePath(path: unknown): string {
    if (typeof path !== 'string') return `of type ${typeof path}`;
    return JSON.stringify(path.length > 80 ? path.slice(0, 80) + '…' : path);
}
