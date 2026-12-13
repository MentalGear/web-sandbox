/**
 * The load-kinds table as an item a marker can name: LOAD_KINDS, LINK_REL_KINDS and PRELOAD_AS_KINDS
 * (src/lib/load-kinds.ts), which file types each kind of load admits and which loads are of each kind. docs/API.md's
 * "Files" states the rule in prose; its marker fails when the table changes.
 */
import { LINK_REL_KINDS, LOAD_KINDS, PRELOAD_AS_KINDS } from '../../../src/lib/load-kinds';
import { signatureOf } from '../engine';
import type { Extractor } from './markdown';

export const loadKinds: Extractor = {
    items: () => [{ id: 'load-kinds', signature: signatureOf([LOAD_KINDS, LINK_REL_KINDS, PRELOAD_AS_KINDS]), render: () => '' }],
    regions: {},
};
