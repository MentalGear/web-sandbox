/**
 * docs/THREAT-MODEL.md's inventory of the host page's context a sandbox document inherits: INHERITED_CONTEXT
 * (src/lib/inherited-context.ts), one subsection per channel (heading `Channel \`id\``, anchor `#channel-<id>`) with its
 * fields as a list, and a table that links each channel with its engines and what it is in sealed mode.
 */
import { ENVIRONMENT_CHECKS } from '../../../src/lib/environment-check';
import { CONTEXT_ENGINES, inheritedContextRows, type SealedStanding } from '../../../src/lib/inherited-context';
import { RENDER_FORCED_ATTRIBUTES, RENDER_NAMED_CONTROLS, VIEW_BUTTON_EVENTS, VIEW_INSERTION_KINDS, VIEW_INSERTIONS, VIEW_VALUE_KINDS } from '../../../src/lib/in-sandbox-view';
import { signatureOf } from '../engine';
import { code, table, row, type Extractor } from './markdown';

const ENGINE_NAMES: Record<(typeof CONTEXT_ENGINES)[number], string> = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' };

const engines = (list: readonly (typeof CONTEXT_ENGINES)[number][]) => (list.length === CONTEXT_ENGINES.length ? 'all' : list.map(engine => ENGINE_NAMES[engine]).join(', '));

/** A test file as a link from docs/ (the page this table is in). */
const link = (file: string) => `[${file.replace(/^(test\/(unit|e2e)\/|src\/lib\/)/, '')}](../${file})`;

/** The row's sealed-mode cell: its standing, then its note. */
const sealed = (standing: SealedStanding): string => {
    const word = standing.standing === 'not-applicable' ? 'N/A' : standing.standing;
    return standing.note ? `${word}: ${standing.note}` : word;
};

type ContextRow = ReturnType<typeof inheritedContextRows>[number];

/** The anchor of a channel's subsection: the slug of its heading. */
export const channelAnchor = (id: string): string => `channel-${id.toLowerCase()}`;

/** The environment check's rows a channel is covered by, as the `how` field says them. */
const checksOf = (entry: ContextRow): readonly (keyof typeof ENVIRONMENT_CHECKS)[] =>
    (entry as { environmentChecks?: readonly (keyof typeof ENVIRONMENT_CHECKS)[] }).environmentChecks ?? [];

const howOf = (entry: ContextRow): string => {
    const checks = checksOf(entry);
    if (checks.length === 0) return entry.how;
    return `${entry.how} (the environment check's ${checks.map(code).join(' and ')} ${checks.length === 1 ? 'row' : 'rows'})`;
};

/** One channel: its heading, what it is, and its fields as a list. */
const section = (entry: ContextRow): string => {
    const fields = [
        `- **Inherited by:** ${entry.inheritedBy}`,
        `- **How the library neutralises it:** ${howOf(entry)}`,
        `- **Engines:** ${engines(entry.engines)}`,
        `- **Sealed mode:** ${sealed(entry.sealed)}`,
        `- **Covered by:** ${entry.tests.map(link).join(', ')}`,
    ];
    return [`#### Channel ${code(entry.id)}`, entry.channel, fields.join('\n')].join('\n\n');
};

/** The channels at a glance: each links to its subsection. */
const summary = (): string => table(
    ['Channel', 'Engines', 'Sealed mode'],
    inheritedContextRows().map(entry => row([`[${code(entry.id)}](#${channelAnchor(entry.id)})`, engines(entry.engines), entry.sealed.standing === 'not-applicable' ? 'N/A' : entry.sealed.standing])),
);

const inventory = (): string => [summary(), ...inheritedContextRows().map(section)].join('\n\n');

export const inheritedContext: Extractor = {
    items: () => [
        // the channels, how each is neutralised, where it matters and what it is in sealed mode: a section that describes
        // the inventory follows these
        { id: 'inherited-context', signature: signatureOf(inheritedContextRows().map(entry => [entry.id, entry.by, entry.engines, entry.sealed.standing])), render: () => '' },
        // what the view does to a guest's form against the browser's autofill (the `autofill` row): the controls whose name
        // is the view's, the attributes it forces on them, and the kinds of its value model
        { id: 'view-forms', signature: signatureOf([RENDER_NAMED_CONTROLS, RENDER_FORCED_ATTRIBUTES.filter(([, attribute]) => attribute === 'autocomplete'), VIEW_VALUE_KINDS]), render: () => '' },
        // what the view admits into a control (the `insertion` row): each kind of insertion, the user's acts that admit it,
        // and the events whose button state decides the act
        { id: 'view-insertions', signature: signatureOf([VIEW_INSERTIONS, VIEW_INSERTION_KINDS, VIEW_BUTTON_EVENTS]), render: () => '' },
    ],
    regions: {
        'inherited-context': inventory,
    },
};
