/**
 * docs/API.md's Limits table, and the table of (c) in "The view's cost to the host page", from LIMITS (src/lib/limits.ts):
 * each value is the registry's, and what each row bounds is written here.
 */
import { signatureOf, type Item } from '../engine';
import { LIMITS, type LimitName } from '../../../src/lib/limits';
import { code, row, table, type Extractor } from './markdown';

const MIB = 1048576;
const names = () => Object.keys(LIMITS) as LimitName[];

/** A limit's value as the table writes it: the number, with its size in MiB for a byte count that is whole MiB, and its note. */
function valueCell(name: LimitName): string {
    const limit = LIMITS[name];
    const size = limit.unit === 'bytes' && limit.value >= MIB && limit.value % MIB === 0 ? ` (${limit.value / MIB} MiB)` : '';
    const note = 'note' in limit ? ` (${limit.note})` : '';
    return `${limit.value}${size}${note}`;
}

const items = (): Item[] => [
    ...names().map(name => ({
        id: `limit:${name}`,
        signature: signatureOf({ value: LIMITS[name].value, unit: LIMITS[name].unit }),
        render: () => row([LIMITS[name].label ?? name, valueCell(name), LIMITS[name].exported ? code(name) : '—']),
    })),
    { id: 'limits', signature: signatureOf(names().map(name => [name, LIMITS[name].value, LIMITS[name].unit])), render: () => '' },
];

/**
 * The constants of "The view's cost to the host page", (c), in the table's order, with what each bounds there: the first
 * three are (a)'s and (b)'s, the rest bound what the view's meter does not see. Prose, edited here; the values are the
 * registry's. test/unit/view-bound.test.ts keeps the section's constants and this list the same.
 */
export const VIEW_COST_CAPS: readonly (readonly [LimitName, string])[] = [
    ['VIEW_APPLY_MS_PER_SECOND', "(a): milliseconds of the view's own time per second, on average; an operation past it waits."],
    ['VIEW_MAX_OPERATION_MS', "(b): milliseconds of one operation, as the meter measures it; past it the operation is an overrun, charged in full."],
    ['VIEW_OVERRUN_WINDOW_MS', "(b): the second overrun within this many milliseconds of the one before it ends the sandbox."],
    ['VIEW_URLS_PER_SECOND', "Loads per second, each charged before it can start: every URL-bearing attribute a render keeps, and what the CSS an operation applies can load (its `url(`, `image-set(`, `image(`, `cross-fade(` and `src(` tokens, and a second's worth per `@import` and stylesheet `<link>`), when the operation is applied. A load the document's resource timing reports, or a violation the view observes, that no URL attribute charged takes from that prepayment (at most a second's worth is kept), and is charged once it is spent. An operation past it applies; the next one waits. The bound over any interval: (a)."],
    ['VIEW_MAX_URLS', "URL-bearing attributes the view's body holds: what one render can make the browser load."],
    ['VIEW_MAX_DISTINCT_URLS', "Distinct URLs one view loads over its life: what stays in the engine's caches (WebKit's stalls grow with it; below the table)."],
    ['VIEW_MAX_ELEMENTS', "Elements the body holds: what any restyle, relayout or repaint, seen or not, covers."],
    ['VIEW_MAX_DEPTH', "Nesting below the body."],
    ['VIEW_MAX_CSS_DEPTH', "Nesting of blocks and functions in a CSS text of the guest's: what an engine's parser recurses through (below the table); an app whose CSS nests deeper is refused (`cssTooDeep`), so no such text reaches a parser ([guest styles](#guest-styles))."],
    ['VIEW_MAX_CHARACTERS', "Characters the body holds (its serialization: text, attributes and markup)."],
    ['VIEW_RENDER_CHARACTERS_PER_SECOND', "Characters of markup the view parses per second, refused renders included, counted as its parser is given them: with each `<style>` and `style` attribute renamed (the view applies them through the CSSOM), which makes such markup longer than the guest wrote it."],
    ['VIEW_RENDER_MAX_LENGTH', "Characters of one operation."],
    ['VIEW_INPUT_IN_FLIGHT', "Frames of the view's events the worker has not acknowledged, past which the continuous ones wait, coalesced: what the guest's events cost the worker's queue and the view, whatever the engine delivers."],
    ['LOG_EVENTS_PER_SECOND', `The guest's error texts the view posts to the host page per second (GUEST_ERROR and GUEST_UNCAUGHT frames, each cut to ${LIMITS['VIEW_OPTIONS.guestText.maxLength'].value} characters before posting).`],
    ['VIOLATION_EVENT_LIMIT', "`violation` events the host page dispatches from the view, per directive; every refusal is charged to `VIEW_URLS_PER_SECOND` all the same."],
    ['UNCAUGHT_PER_SECOND', "Uncaught errors and unhandled rejections of the guest's worker per second, which Firefox reports on the view's thread; past it the sandbox ends."],
    ['UNCAUGHT_CHARACTERS_PER_SECOND', "Their characters per second; past it the sandbox ends (the `name` and `message` of any object are counted, whatever it says it is)."],
];

const viewCostCaps = (): string => {
    const rows = VIEW_COST_CAPS.map(([name, bounds]) => row([code(name), String(LIMITS[name].value), bounds]));
    return table(['Constant', 'Value', 'Bounds'], rows);
};

export const limits: Extractor = {
    items,
    regions: {
        // the rows with a label: the others are named by the Budgets table only
        limits: () => table(['Limit', 'Value', 'Exported constant'], items().filter(item => item.id.startsWith('limit:') && LIMITS[item.id.slice(6) as LimitName].label !== null).map(item => item.render())),
        'view-cost-caps': viewCostCaps,
    },
};
