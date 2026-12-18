/**
 * The registry of stable IDs (CONTRIBUTING.md, "Code and docs: the current state"). A comment or a doc cites a finding,
 * a backlog item, an ADR or a model finding by one of these IDs, and the ID resolves to a file and an anchor in it:
 * `R5:M-2` is docs/archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-m-2. The anchor of an ID is idAnchor(id), an HTML anchor
 * (`<a id="r5-m-2"></a>`) on the row or header that defines it. test/unit/doc-links.test.ts resolves every ID cited in
 * src/, test/ and docs/ against this registry and the anchors, so an ID that names nothing fails the unit run.
 * When a document moves (to the archive), its entry here changes, and no citation does: the review reports and the
 * done backlog items live in docs/archive/.
 */

/** A source of finding IDs: every ID in it is cited as `<prefix>:<id as the report writes it>`. */
export interface PrefixedSource {
    readonly prefix: string;
    readonly file: string;
    readonly title: string;
    readonly example: string;
}

/** The reports whose findings are cited with a prefix, because their own IDs repeat across reports (`M-2`). */
export const PREFIXED_SOURCES = [
    { prefix: 'R1', file: 'docs/archive/reviews/REVIEW-ROUND-1-2026-10-15.md', title: 'Review round 1', example: 'R1:R3-6' },
    { prefix: 'R2', file: 'docs/archive/reviews/REVIEW-ROUND-2-2026-10-15.md', title: 'Review round 2', example: 'R2:C-1' },
    { prefix: 'R3', file: 'docs/archive/reviews/REVIEW-ROUND-3-2026-10-18.md', title: 'Review round 3', example: 'R3:C-1' },
    { prefix: 'R4', file: 'docs/archive/reviews/REVIEW-ROUND-4-2026-10-18.md', title: 'Review round 4', example: 'R4:M-4' },
    { prefix: 'R5', file: 'docs/archive/reviews/REVIEW-ROUND-5-2026-10-19.md', title: 'Review round 5', example: 'R5:M-2' },
    { prefix: 'BD1', file: 'docs/archive/reviews/BOARD-PASS-1-2026-10-20.md', title: 'The S74 review board, pass 1', example: 'BD1:ISO-1' },
    { prefix: 'BD2', file: 'docs/archive/reviews/BOARD-PASS-2-2026-10-21.md', title: 'The S74 review board, pass 2', example: 'BD2:ISO-2' },
    { prefix: 'BD3', file: 'docs/archive/reviews/BOARD-PASS-3-2026-10-23.md', title: 'The S74 review board, pass 3', example: 'BD3:ISO-2' },
    { prefix: 'BD4', file: 'docs/archive/reviews/BOARD-PASS-4-2026-10-24.md', title: 'The S74 review board, pass 4', example: 'BD4:ISO-2' },
    { prefix: 'BD5', file: 'docs/archive/reviews/BOARD-PASS-5-2026-10-25.md', title: 'The S74 review board, pass 5', example: 'BD5:ISO-1' },
    { prefix: 'BD6', file: 'docs/archive/reviews/BOARD-PASS-6-2026-11-07.md', title: 'The S74 review board, pass 6', example: 'BD6:ISO-1' },
    { prefix: 'BD7', file: 'docs/archive/reviews/BOARD-PASS-7-2026-11-07.md', title: 'The S74 review board, pass 7', example: 'BD7:ISO-1' },
    { prefix: 'BD8', file: 'docs/archive/reviews/BOARD-PASS-8-2026-11-28.md', title: 'The S74 review board, pass 8', example: 'BD8:ISO-1' },
    { prefix: 'BD9', file: 'docs/archive/reviews/BOARD-PASS-9-2026-11-29.md', title: 'The S74 review board, pass 9', example: 'BD9:ISO-1' },
    { prefix: 'BD10', file: 'docs/archive/reviews/BOARD-PASS-10-2026-11-30.md', title: 'The S74 review board, pass 10', example: 'BD10:OPEN-1' },
    { prefix: 'BD11', file: 'docs/archive/reviews/BOARD-PASS-11-2026-12-01.md', title: 'The S74 review board, pass 11', example: 'BD11:EMBEDDER-1' },
    { prefix: 'BD12', file: 'docs/archive/reviews/BOARD-PASS-12-2026-12-04.md', title: 'The S74 review board, pass 12', example: 'BD12:EMBEDDER-1' },
    { prefix: 'BD13', file: 'docs/archive/reviews/BOARD-PASS-13-2026-12-12.md', title: 'The S74 review board, pass 13', example: 'BD13:EMBEDDER-1' },
    { prefix: 'BD14', file: 'docs/archive/reviews/BOARD-PASS-14-2026-12-13.md', title: 'The S74 review board, pass 14', example: 'BD14:EMBEDDER-1' },
    { prefix: 'BD15', file: 'docs/archive/reviews/BOARD-PASS-15-2026-12-18.md', title: 'The S74 review board, pass 15', example: 'BD15:EMBEDDER-2' },
    { prefix: 'AR', file: 'docs/archive/reviews/ADVERSARIAL-REVIEW-2026-10.md', title: 'The adversarial review', example: 'AR:B1' },
    { prefix: 'BR', file: 'docs/archive/reviews/BROAD-REVIEW-2026-10-14.md', title: 'The broad review', example: 'BR:CB1' },
    { prefix: 'FR', file: 'docs/archive/reviews/FOCUSED-REVIEW-2026-10-14.md', title: 'The focused review', example: 'FR:W1' },
    { prefix: 'VR', file: 'docs/archive/reviews/VERIFICATION-2026-10-14.md', title: 'The independent verification', example: 'VR:V1' },
    { prefix: 'BL', file: 'docs/BACKLOG.md', title: "The backlog's B, C, D and H items", example: 'BL:D1' },
] as const satisfies readonly PrefixedSource[];

/** The backlog, which lists the open items only, and the archive of the done ones, which keeps their anchors. */
export const BACKLOG_FILE = 'docs/BACKLOG.md';
export const BACKLOG_ARCHIVE_FILE = 'docs/archive/backlog/BACKLOG-done.md';

/**
 * The backlog items that are not done, as cited (`S76`, `BL:D1`). Every other S, T and `BL:` item is done and resolves in
 * the archive. Finishing an item moves it to the archive file and takes its ID out of this list; a unit test
 * (test/unit/doc-links.test.ts) compares the list with the anchors of docs/BACKLOG.md.
 */
export const OPEN_BACKLOG_ITEMS: readonly string[] = [
    'S8', 'S25', 'S36', 'S44', 'S49', 'S60', 'S69', 'S74', 'S79', 'S81', 'S82', 'S83', 'S84', 'S85', 'S87', 'S89', 'S90', 'S91', 'S92', 'S93', 'S94', 'S95', 'S96', 'S97', 'S98', 'S99', 'S100', 'S101', 'S103', 'S105', 'S108', 'S109', 'S111', 'S112', 'T10', 'T11', 'T12',
];

/** The file that holds a backlog item: the backlog while it is open, the archive once it is done. */
function backlogFile(id: string): string {
    return OPEN_BACKLOG_ITEMS.includes(id) ? BACKLOG_FILE : BACKLOG_ARCHIVE_FILE;
}

/** The ADRs, cited as `ADR-005`, or `ADR-005#<heading anchor>` for one section. */
export const ADRS = {
    'ADR-001': 'docs/ADR-001-continue-or-adopt.md',
    'ADR-002': 'docs/ADR-002-host-guest-broker.md',
    'ADR-003': 'docs/ADR-003-lifecycle-and-liveness.md',
    'ADR-004': 'docs/ADR-004-files-as-blob-urls.md',
    'ADR-005': 'docs/ADR-005-strict-mode.md',
    'ADR-006': 'docs/ADR-006-fetch-bridge.md',
    'ADR-007': 'docs/ADR-007-typed-origins.md',
    'ADR-008': 'docs/ADR-008-sealed-mode.md',
    'ADR-009': 'docs/ADR-009-network-modes-build-flag.md',
    'ADR-010': 'docs/ADR-010-served-document.md',
} as const satisfies Record<`ADR-${number}`, string>;

/** The lifecycle model's findings (research 17), cited bare: `LM-2`. */
export const MODEL_FINDINGS_FILE = 'docs/research/17_formal_methods/lifecycle-model.md';

/** The owner's rulings (docs/RULINGS.md), cited as `OR-2026-12-06-keys`: the date and a slug, each entry's anchor. */
export const RULINGS_FILE = 'docs/RULINGS.md';

export type IdPrefix = (typeof PREFIXED_SOURCES)[number]['prefix'];

const PREFIXES = PREFIXED_SOURCES.map(source => source.prefix).join('|');

/**
 * Every ID in the registry's formats, wherever it is cited: a prefixed finding, a backlog S or T item, an ADR (with its
 * optional `#anchor`), a model finding or a ruling. Global: use with matchAll.
 */
export const ID_CITATION = new RegExp(
    `\\b(?:(?:${PREFIXES}):[A-Z][A-Za-z0-9]*(?:-\\d+)?|[ST]\\d{1,3}|ADR-\\d{3}(?:#[a-z0-9-]+)?|LM-\\d+|OR-\\d{4}-\\d{2}-\\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*)\\b`, 'g');

/**
 * A finding ID cited bare, with no prefix: `M-2`, and round 1's `R3-6`. Each names a row in up to four reports, so it
 * resolves to none; step 5 of S76 rewrites them, and test/unit/history-ratchet.test.ts keeps their count from rising.
 * Global: use with matchAll.
 */
export const BARE_FINDING_ID = /(?<![\w:#/.-])(?:[A-Z]|R\d)-\d+\b(?!-)/g;

/** The fragment that an ID's anchor has: `R5:M-2` → `r5-m-2`, `S76` → `s76`, `LM-2` → `lm-2`. */
export function idAnchor(id: string): string {
    return id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Where an ID resolves: the file, and the anchor in it (none for a whole ADR). Undefined for a format not listed here. */
export function resolveId(id: string): { file: string; anchor?: string } | undefined {
    const colon = id.indexOf(':');
    if (colon > 0) {
        const source = PREFIXED_SOURCES.find(entry => entry.prefix === id.slice(0, colon));
        return source && { file: source.prefix === 'BL' ? backlogFile(id) : source.file, anchor: idAnchor(id) };
    }
    if (/^[ST]\d{1,3}$/.test(id)) return { file: backlogFile(id), anchor: idAnchor(id) };
    if (/^LM-\d+$/.test(id)) return { file: MODEL_FINDINGS_FILE, anchor: idAnchor(id) };
    if (/^OR-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return { file: RULINGS_FILE, anchor: idAnchor(id) };
    const adr = /^(ADR-\d{3})(?:#([a-z0-9-]+))?$/.exec(id);
    if (adr) {
        const file = (ADRS as Record<string, string>)[adr[1]!];
        return file === undefined ? undefined : adr[2] === undefined ? { file } : { file, anchor: adr[2] };
    }
    return undefined;
}
