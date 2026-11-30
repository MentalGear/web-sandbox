/**
 * What sealed mode's passes over guest content find, where they run outside the host page, that ends the build (design 03,
 * "A thinner host" and "Reasons that come from a parse"): one row per finding, with the realm that finds it and the
 * termination reason the host ends the build with. The realm sends a boolean per name of its own, true where the pass
 * found nothing (the worker in its first message, WORKER_VERDICTS; the view in VIEW_FINDINGS), and the host reads the
 * names of the registry only, each as exactly true (startup-verdicts.ts, buildFinding): no text of the realm's reaches a
 * reason, and no reason names a path or a value of the guest's (reasons.ts).
 *
 * Values first: the realms are given the names (host.ts, the worker's prelude; in-sandbox-view.ts, VIEW_OPTIONS), the
 * reasons table and docs/API.md read the reasons, test/unit/view-passes.test.ts holds the registry to the realms.
 */
import type { FixedReasonId } from './reasons';

/** Where a finding is made: the worker's prelude, before the entry runs, or the view, before it makes a file. */
export type FindingRealm = 'worker' | 'view';

export interface BuildFindingRow {
    /** The realms that make it: each sends it by its name. */
    readonly realms: readonly FindingRealm[];
    /** The pass that finds it (HOST_PASSES says the host's counterpart in strict mode). */
    readonly pass: string;
    /** What it finds, which ends the build. */
    readonly finds: string;
    readonly reason: FixedReasonId;
}

export const BUILD_FINDINGS = {
    entryImport: {
        realms: ['worker', 'view'],
        pass: "the entry scan (entry-imports.ts, entryHoldsNoImport): the entry's text, which the view decodes once and joins into the worker's source (view-passes.ts, workerSource), scanned for an import expression, in the worker's prelude; for an entry that does not parse (its script, the prelude with it, never runs), in a worker the view starts with the entry as a string literal and nothing of the guest's to run, which the view's finding reports",
        finds: 'an import expression in the entry: its build ends before the entry runs, so no import is ever asked of a policy',
        reason: 'entryImport',
    },
    cssDepth: {
        realms: ['view'],
        pass: "the stylesheet scans (view-passes.ts, viewFilesPlan): the one scan of each registered stylesheet that reads its references reads its nesting of blocks and functions",
        finds: 'a registered stylesheet nested deeper than VIEW_MAX_CSS_DEPTH, which no parser of the view\'s is given (BD9:LIM-2): its build ends before the view makes a file, whether or not a render would link it',
        reason: 'cssTooDeep',
    },
    viewFiles: {
        realms: ['view'],
        pass: "the stylesheet scans and the cut (view-passes.ts, viewFilesPlan): each registered stylesheet's references to the app's files, and the URLs the view cuts",
        finds: 'the app\'s files, with its stylesheets rewritten (a slot as the view\'s URL, a cut URL as `""`), past MAX_REWRITTEN_BYTES: its build ends before the view makes a file',
        reason: 'viewFilesTooLarge',
    },
} as const satisfies Record<string, BuildFindingRow>;

export type BuildFindingName = keyof typeof BUILD_FINDINGS;

/** The names of the findings `realm` makes, in the registry's order. */
export function findingsOf(realm: FindingRealm): BuildFindingName[] {
    const names: BuildFindingName[] = [];
    for (const name of Object.keys(BUILD_FINDINGS) as BuildFindingName[]) if ((BUILD_FINDINGS[name].realms as readonly FindingRealm[]).includes(realm)) names.push(name);
    return names;
}
