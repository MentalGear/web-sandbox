/**
 * The backlog's items, read from their files: docs/backlog/<ID>.md, one file per item (`S79.md`, `T10.md`, and `B5.md`
 * for the cited `BL:B5`). An item's status is the `status` of its header, the one place that says it: the index of
 * docs/backlog/README.md is generated from the headers (tools/docgen/extractors/backlog-index.ts), and
 * test/unit/backlog-items.test.ts fails on a header that is not valid.
 *
 * A header is the first block of the file, between two `---` lines, one `key: value` a line. A value is a bare word
 * (`id`, `status`, `priority`, `size`) or a JSON string (`title`, `kind`, `date`, `detail`), so that the block is also
 * valid YAML, which the hosting renders as a table.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const BACKLOG_DIR = 'docs/backlog';
const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * What an item's status says. `open`: to do or in progress; `waiting`: after another step, or for a decision;
 * `deferred`: not now, with a ruling; `documented`: a limit stated as accepted, with no work left unless the owner
 * asks; `accepted`: a finding accepted and documented; `done`; `closed`: obsolete, nothing left to do.
 */
export const BACKLOG_STATUSES = ['open', 'waiting', 'deferred', 'documented', 'accepted', 'done', 'closed'] as const;
export type BacklogStatus = (typeof BACKLOG_STATUSES)[number];

/** The statuses of an item that is finished: nothing is left to do, or what is left was accepted. */
export const FINISHED_STATUSES: readonly BacklogStatus[] = ['done', 'accepted', 'closed'];

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
const SIZES = ['S', 'M', 'L'] as const;
const BARE_KEYS = ['id', 'status', 'priority', 'size'] as const;
const STRING_KEYS = ['title', 'kind', 'date', 'detail'] as const;
const ITEM_ID = /^(?:[ST]\d{1,3}|[BCDH]\d{1,2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** An item's header. */
export interface BacklogItem {
    readonly id: string;
    readonly title: string;
    readonly status: BacklogStatus;
    readonly priority?: string;
    readonly size?: string;
    /** What kind of finding or work it is, as the item says: `low, availability only`. */
    readonly kind?: string;
    readonly date?: string;
    /** What the status needs said, in Markdown: `in strict mode (the default); …`. */
    readonly detail?: string;
}

/** The file name of an item cited as `S76`, `T10` or `BL:B5`. */
export function backlogItemFile(id: string): string {
    return `${BACKLOG_DIR}/${id.replace(/^BL:/, '')}.md`;
}

/** The anchor of an item's heading: `S76` → `s76`, `B5` → `bl-b5` (the anchor of the cited `BL:B5`). */
export function backlogItemAnchor(id: string): string {
    return /^[BCDH]/.test(id) ? `bl-${id.toLowerCase()}` : id.toLowerCase();
}

/** The header's lines, between the first two `---` lines; throws when the file does not start with one. */
function headerLines(file: string, text: string): string[] {
    const lines = text.split('\n');
    if (lines[0] !== '---') throw new Error(`${file}: the first line is not "---" (the header)`);
    const end = lines.indexOf('---', 1);
    if (end < 0) throw new Error(`${file}: the header has no closing "---"`);
    return lines.slice(1, end);
}

/** One `key: value` line of a header, the value as written. */
function keyValue(file: string, line: string): [string, string] {
    const colon = line.indexOf(': ');
    if (colon <= 0) throw new Error(`${file}: header line "${line}" is not "key: value"`);
    return [line.slice(0, colon), line.slice(colon + 2)];
}

/** A header's JSON string value, as the string. */
function jsonString(file: string, key: string, value: string): string {
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        throw new Error(`${file}: ${key} is not a JSON string`);
    }
    if (typeof parsed !== 'string') throw new Error(`${file}: ${key} is not a JSON string`);
    return parsed;
}

/** An item's header, parsed and checked: the keys known, none twice, the values of their form. Throws on any breach. */
export function parseItemHeader(file: string, text: string): BacklogItem {
    const fields: Record<string, string> = {};
    for (const line of headerLines(file, text)) {
        const [key, value] = keyValue(file, line);
        if (!(BARE_KEYS as readonly string[]).includes(key) && !(STRING_KEYS as readonly string[]).includes(key)) throw new Error(`${file}: unknown header key "${key}"`);
        if (key in fields) throw new Error(`${file}: header key "${key}" is twice`);
        fields[key] = (STRING_KEYS as readonly string[]).includes(key) ? jsonString(file, key, value) : value;
    }
    return checkedItem(file, fields);
}

function checkedItem(file: string, fields: Record<string, string>): BacklogItem {
    const { id, title, status, priority, size, date } = fields;
    if (id === undefined || !ITEM_ID.test(id)) throw new Error(`${file}: id "${id}" is not an item ID`);
    if (path.posix.basename(file) !== `${id}.md`) throw new Error(`${file}: id ${id} is not the file's name`);
    if (title === undefined || title.trim() === '') throw new Error(`${file}: no title`);
    if (!(BACKLOG_STATUSES as readonly string[]).includes(status ?? '')) throw new Error(`${file}: status "${status}" is not one of ${BACKLOG_STATUSES.join(', ')}`);
    if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) throw new Error(`${file}: priority "${priority}" is not one of ${PRIORITIES.join(', ')}`);
    if (size !== undefined && !(SIZES as readonly string[]).includes(size)) throw new Error(`${file}: size "${size}" is not one of ${SIZES.join(', ')}`);
    if (date !== undefined && !DATE.test(date)) throw new Error(`${file}: date "${date}" is not YYYY-MM-DD`);
    return fields as unknown as BacklogItem;
}

/** The item files of docs/backlog/ (not its README), as repository paths. */
export function backlogItemFiles(): string[] {
    const names = readdirSync(path.join(ROOT, BACKLOG_DIR)).filter(name => name.endsWith('.md') && name !== 'README.md');
    return names.map(name => `${BACKLOG_DIR}/${name}`);
}

/** Every item, from its file's header. Throws on the first invalid header. */
export function readBacklogItems(): BacklogItem[] {
    const items: BacklogItem[] = [];
    for (const file of backlogItemFiles()) items.push(parseItemHeader(file, readFileSync(path.join(ROOT, file), 'utf8')));
    return items;
}

/** The IDs of the items that are not finished (any status but `done`, `accepted` and `closed`), as cited: `S76`, `B5`. */
export function openBacklogItems(): string[] {
    const open: string[] = [];
    for (const item of readBacklogItems()) {
        if (!FINISHED_STATUSES.includes(item.status)) open.push(item.id);
    }
    return open;
}
