/**
 * The policy each mode's view or guest document runs under: the network modes' as the generator makes them with no
 * origins and no files, and sealed mode's, the served file's constant one (POLICY_DIRECTIVES), which no build generates.
 */
import { cooperativePolicy, strictViewPolicy } from '../../../src/lib/csp/csp-generator';
import { NO_ORIGINS } from '../../../src/lib/csp/origins';
import { policyText } from '../../../src/lib/policy-check';
import { signatureOf, type Item } from '../engine';
import type { Extractor } from './markdown';

const WIDTH = 114;
const input = { origins: NO_ORIGINS, fileKinds: new Set<never>(), scriptUnsafe: false };
const HASH = `'sha256-${'A'.repeat(43)}='`;

/** The policy of each mode: the hashes of the library's texts by placeholders. */
const policies = () => ({
    cooperative: cooperativePolicy(input),
    strict: strictViewPolicy({ ...input, bootstrapHash: HASH }).replace(HASH, "'sha256-<bootstrap>'"),
    sealed: policyText({ guard: "'sha256-<guard>'", view: "'sha256-<bootstrap>'", still: "'sha256-<still>'", sizing: "'sha256-<sizing>'" }),
});

/** A policy as a fenced block: its directives filled into lines of at most WIDTH characters. */
function block(policy: string): string {
    const lines: string[] = [];
    const directives = policy.split('; ');
    for (const [index, directive] of directives.entries()) {
        const text = index < directives.length - 1 ? `${directive};` : directive;
        const last = lines.length - 1;
        if (last >= 0 && lines[last]!.length + 1 + text.length <= WIDTH) lines[last] += ` ${text}`;
        else lines.push(text);
    }
    return ['```', ...lines, '```'].join('\n');
}

const items = (): Item[] => [
    { id: 'csp:cooperative', signature: signatureOf(policies().cooperative), render: () => block(policies().cooperative) },
    { id: 'csp:strict', signature: signatureOf(policies().strict), render: () => block(policies().strict) },
    { id: 'csp:sealed', signature: signatureOf(policies().sealed), render: () => block(policies().sealed) },
];

export const csp: Extractor = {
    items,
    regions: {
        'csp-cooperative': () => items()[0]!.render(),
        'csp-strict': () => items()[1]!.render(),
        'csp-sealed': () => items()[2]!.render(),
    },
};
