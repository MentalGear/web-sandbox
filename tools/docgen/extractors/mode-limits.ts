/**
 * The limits of the modes (src/lib/mode-limits.ts, MODE_LIMITS), as the two lists of docs/API.md's "Mode limits": one
 * bullet for each limit, its title in bold and its text under it.
 */
import { MODE_LIMITS, limitsOf, type ModeLimit, type ModeLimitScope } from '../../../src/lib/mode-limits';
import { signatureOf, type Item } from '../engine';
import type { Extractor } from './markdown';

const INDENT = '  ';

/** The text of a limit, its continuation lines indented under the bullet and its blank lines kept blank. */
const indented = (text: string): string => {
    const lines = text.split('\n');
    const indentedLines: string[] = [];
    for (const line of lines) indentedLines.push(line === '' ? '' : `${INDENT}${line}`);
    return indentedLines.join('\n');
};

const bullet = (limit: ModeLimit): string => `- **${limit.title}.**\n${indented(limit.text)}`;

const listOf = (scope: ModeLimitScope) => (): string => {
    const bullets: string[] = [];
    for (const [, limit] of limitsOf(scope)) bullets.push(bullet(limit));
    return bullets.join('\n');
};

const items = (): Item[] => [{ id: 'mode-limits', signature: signatureOf(MODE_LIMITS), render: listOf('sealed-strict') }];

export const modeLimits: Extractor = {
    items,
    regions: {
        'mode-limits-sealed-strict': listOf('sealed-strict'),
        'mode-limits-cooperative': listOf('cooperative'),
    },
};
