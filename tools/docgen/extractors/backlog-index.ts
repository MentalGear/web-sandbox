/**
 * docs/backlog/README.md's index of the backlog, read from the item files' headers (docs/backlog-items.ts): the open
 * items, the limits documented as accepted and the finished items, each a table of its items' IDs (linked), titles and
 * statuses. An item's status is its header's; none is listed by hand.
 */
import { readBacklogItems, type BacklogItem, type BacklogStatus } from '../../../docs/backlog-items';
import { row, table } from './markdown';
import type { Extractor } from './markdown';

const STATUS_MARK: Readonly<Record<BacklogStatus, string>> = {
    open: '⏳ open',
    waiting: '⏸️ waiting',
    deferred: '💤 deferred',
    documented: 'documented',
    accepted: '✅ accepted',
    done: '✅ done',
    closed: '✅ closed',
};

/** The index's tables: heading, the statuses in it, the order of the series within it and whether a status's detail is shown. */
const GROUPS = [
    { heading: 'Open', statuses: ['open', 'waiting', 'deferred'], series: 'ST', detail: true },
    { heading: 'Limits documented as accepted', statuses: ['documented'], series: 'ST', detail: true },
    { heading: 'Finished', statuses: ['done', 'accepted', 'closed'], series: 'TSBCDH', detail: false },
] as const satisfies readonly { heading: string; statuses: readonly BacklogStatus[]; series: string; detail: boolean }[];

const idParts = (id: string): { series: string; number: number } => ({ series: id[0]!, number: Number(id.slice(1)) });

/** The items in the order of the group's series, then of their numbers. */
function ordered(items: readonly BacklogItem[], series: string): BacklogItem[] {
    return [...items].sort((a, b) => {
        const left = idParts(a.id), right = idParts(b.id);
        return series.indexOf(left.series) - series.indexOf(right.series) || left.number - right.number;
    });
}

/** The status cell: its mark, what the item says of it, and its priority, size and kind. */
function statusCell(item: BacklogItem, withDetail: boolean): string {
    const sizing = [item.priority, item.size, item.kind].filter((part): part is string => part !== undefined).join(' · ');
    const parts = [STATUS_MARK[item.status]];
    if (withDetail && item.detail !== undefined) parts.push(item.detail);
    if (item.date !== undefined) parts.push(item.date);
    return sizing === '' ? parts.join(', ') : `${parts.join(', ')} (${sizing})`;
}

function itemRow(item: BacklogItem, withDetail: boolean): string {
    return row([`[${item.id}](${item.id}.md)`, statusCell(item, withDetail), item.title]);
}

function groupTable(heading: string, items: readonly BacklogItem[], series: string, withDetail: boolean): string {
    const rows: string[] = [];
    for (const item of ordered(items, series)) rows.push(itemRow(item, withDetail));
    return [`### ${heading}`, '', table(['Item', 'Status', 'What'], rows)].join('\n');
}

function renderIndex(): string {
    const items = readBacklogItems();
    const tables: string[] = [];
    for (const group of GROUPS) {
        const statuses: readonly string[] = group.statuses;
        const members = items.filter(item => statuses.includes(item.status));
        tables.push(groupTable(group.heading, members, group.series, group.detail));
    }
    return tables.join('\n\n');
}

export const backlogIndex: Extractor = {
    items: () => [],
    regions: { 'backlog-index': renderIndex },
};
