/**
 * This repository's docs generator: the engine (engine.ts) with the extractors of extractors/. Run by
 * `bun run docs:gen` (write), `bun run docs:check` (--check) and `bun run docs:gen --accept`.
 */
import path from 'node:path';
import type { Plugin } from './engine';
import { run } from './run';
import { api } from './extractors/api';
import { backlogIndex } from './extractors/backlog-index';
import { budgets } from './extractors/budgets';
import { build } from './extractors/build';
import { config } from './extractors/config';
import { connectFacts } from './extractors/connect-facts';
import { cookieFacts } from './extractors/cookie-facts';
import { csp } from './extractors/csp';
import { docsIndex } from './extractors/docs-index';
import { documentUrl } from './extractors/document-url';
import { policyCheck } from './extractors/policy-check';
import { startupGates } from './extractors/startup-gates';
import { engineLedger } from './extractors/engine-ledger';
import { examples } from './extractors/examples';
import { frames } from './extractors/frames';
import { guestValues } from './extractors/guest-values';
import { inheritedContext } from './extractors/inherited-context';
import { lifecycle } from './extractors/lifecycle';
import { limits } from './extractors/limits';
import { loadKinds } from './extractors/load-kinds';
import type { Extractor } from './extractors/markdown';
import { modeLimits } from './extractors/mode-limits';
import { modules } from './extractors/modules';
import { reasons } from './extractors/reasons';
import { sealedReach } from './extractors/sealed-reach';
import { surface } from './extractors/surface';

export const EXTRACTORS: readonly Extractor[] = [api, backlogIndex, budgets, build, config, connectFacts, cookieFacts, csp, docsIndex, documentUrl, engineLedger, examples, frames, guestValues, inheritedContext, lifecycle, limits, loadKinds, modeLimits, modules, policyCheck, reasons, sealedReach, startupGates, surface];

export const plugin: Plugin = {
    extractors: {},
    regions: Object.assign({}, ...EXTRACTORS.map(extractor => extractor.regions)),
    describes: () => EXTRACTORS.flatMap(extractor => extractor.items()),
};

if (import.meta.main) process.exit(run(path.resolve(import.meta.dirname, '../..'), plugin, process.argv.slice(2)).exitCode);
