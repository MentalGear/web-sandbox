/**
 * docs/THREAT-MODEL.md's table of the host page's context a sandbox document inherits: INHERITED_CONTEXT
 * (src/lib/inherited-context.ts), one row per channel, with what each is in sealed mode.
 */
import { ENVIRONMENT_CHECKS } from '../../../src/lib/environment-check';
import { CONTEXT_ENGINES, inheritedContextRows, type SealedStanding } from '../../../src/lib/inherited-context';
import { RENDER_FORCED_ATTRIBUTES, RENDER_NAMED_CONTROLS, VIEW_INSERTION_KINDS, VIEW_INSERTIONS, VIEW_VALUE_KINDS } from '../../../src/lib/in-sandbox-view';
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

const rows = () => inheritedContextRows().map(entry => {
    const checks = (entry as { environmentChecks?: readonly (keyof typeof ENVIRONMENT_CHECKS)[] }).environmentChecks ?? [];
    return row([
        entry.channel,
        entry.inheritedBy,
        `${entry.how}${checks.length ? ` (the environment check's ${checks.map(code).join(' and ')} ${checks.length === 1 ? 'row' : 'rows'})` : ''}`,
        engines(entry.engines),
        sealed(entry.sealed),
        entry.tests.map(link).join(', '),
    ]);
});

export const inheritedContext: Extractor = {
    items: () => [
        // the channels, how each is neutralised, where it matters and what it is in sealed mode: a section that describes
        // the inventory follows these
        { id: 'inherited-context', signature: signatureOf(inheritedContextRows().map(entry => [entry.id, entry.by, entry.engines, entry.sealed.standing])), render: () => '' },
        // what the view does to a guest's form against the browser's autofill (the `autofill` row): the controls whose name
        // is the view's, the attributes it forces on them, and the kinds of its value model
        { id: 'view-forms', signature: signatureOf([RENDER_NAMED_CONTROLS, RENDER_FORCED_ATTRIBUTES.filter(([, attribute]) => attribute === 'autocomplete'), VIEW_VALUE_KINDS]), render: () => '' },
        // what the view admits into a control (the `insertion` row): each kind of insertion and the user's acts that admit it
        { id: 'view-insertions', signature: signatureOf([VIEW_INSERTIONS, VIEW_INSERTION_KINDS]), render: () => '' },
    ],
    regions: {
        'inherited-context': () => table(['Channel', 'Inherited by', 'How the library neutralises it', 'Engines', 'Sealed mode', 'Covered by'], rows()),
    },
};
