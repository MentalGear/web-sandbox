// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { storeRegistration } from '../../src/lib/document-url';
import { networkModes } from '../../src/lib/network-modes';
import { reasonText } from '../../src/lib/reasons';
import { generate } from '../model/generator';
import { ENTRY_IMPORT_REASON, type Sequence } from '../model/lifecycle-model';
import { ORIGIN, forTheReducer, runReducerSequence, validConfig, type ServedFileAnswer } from '../model/reducer-runner';

/**
 * The lifecycle reducer (src/lib/lifecycle.ts) against the lifecycle model in sealed mode (backlog T11), on the default
 * build: this file installs no network mode (ADR-009), so the reducer runner's fake element reads start()'s arguments as
 * the package as published does. Sealed mode's view is the served file, checked once per registration (design 03), so the
 * runs go through each answer of the fake server; its worker's prelude finds an entry's import expression, so such a
 * build is not refused up front, and ends while loading. The element's registration names a documentUrl, as one per page.
 */

storeRegistration(`${ORIGIN}/sealed-document.html`);

const RUNS = Number(process.env.WEB_SANDBOX_REDUCER_RUNS ?? 5000) / 5;
const sequence = (cmds: Sequence['cmds']): Sequence => ({ seed: 7, mode: 'sealed', plans: [], cmds });

describe('the reducer against the lifecycle model, sealed mode on the default build', () => {
    it('runs where no network mode is installed', () => {
        expect(networkModes()).toBe(null);
        expect(reasonText('entryImport')).toBe(ENTRY_IMPORT_REASON);
    });

    const answers: readonly ServedFileAnswer[] = ['library', 'finding', 'unanswered'];
    for (const answer of answers) {
        it(`${RUNS} generated sealed sequences, the check answering "${answer}", agree with the model`, () => {
            const totals: Record<string, number> = {};
            const coverage = new Set<string>();
            for (let seed = 1; seed <= RUNS; seed++) {
                const result = runReducerSequence(forTheReducer(generate(seed, 'sealed')), { servedFile: answer });
                for (const [key, value] of Object.entries(result.stats)) totals[key] = (totals[key] ?? 0) + value;
                for (const key of result.coverage) coverage.add(key);
                if (!result.ok) expect.fail(`seed ${seed}: ${result.divergence}\n${result.trace.join('\n')}`);
            }
            console.log(`MEASURED sealed reducer oracle (${answer}): ${RUNS} sequences; ${JSON.stringify(totals)}`);
            // what the runs must have reached for the agreement to mean something
            for (const key of ['start-refused', 'start-again']) expect([...coverage].some(seen => seen.startsWith(`${key}|`)), key).toBe(true);
            expect(totals['input:fileChecked'] ?? 0).toBeGreaterThan(0);
            expect(totals['stale:fileChecked'] ?? 0, 'an answer that reached a build torn down meanwhile').toBeGreaterThan(0);
            if (answer === 'finding') {
                expect(coverage.has('event:terminated-finding'), 'a finding that ended the build that waited').toBe(true);
                expect(coverage.has('event:terminated-refusal|sealed'), 'a later build refused by the kept finding').toBe(true);
                expect(coverage.has('event:ready|sealed')).toBe(false);
                return;
            }
            expect(coverage.has('event:ready|sealed')).toBe(true);
            expect(totals['event:fileswritten'] ?? 0, 'fileswritten').toBeGreaterThan(0);
            expect(totals['event:fileschanged'] ?? 0, 'fileschanged').toBeGreaterThan(0);
            // a committed removal of the entry refuses the next build up front, in sealed mode too
            expect(coverage.has('event:terminated-refusal|sealed'), 'a build refused for its entry').toBe(true);
            // a committed import() entry is the worker's to find: the build starts, and ends while loading
            expect(coverage.has('event:terminated-entry-import|sealed'), 'an entry that calls import(), found by its worker').toBe(true);
        }, 120_000);
    }

    it("an entry that calls import() is not refused up front: the build loads, and its worker's finding ends it from a task, never ready", () => {
        const result = runReducerSequence(sequence([{ op: 'start', cfg: validConfig('sealed', { entry: 'import.js' }), methods: null }, { op: 'insert' }, { op: 'settle' }]), { silentGuests: 0 });
        expect(result.ok, result.divergence).toBe(true);
        expect(result.log).toContain('sendInitView');
        expect(result.log).not.toContain('dispatch ready');
        expect(result.log).toContain(`dispatch terminated ${ENTRY_IMPORT_REASON}`);
        expect(result.coverage).toContain('event:terminated-entry-import|sealed');
    });

    it('start() refuses scriptUnsafe, the fetch bridge and a network mode, and reads no workerExecutionTimeout', () => {
        const refused = [validConfig('sealed', { scriptUnsafe: true }), validConfig('sealed', { fetch: true }), { kind: 'unusable', why: 'networkMode' } as const];
        for (const cfg of refused) {
            const result = runReducerSequence(sequence([{ op: 'start', cfg, methods: null }, { op: 'insert' }, { op: 'settle' }]), { silentGuests: 0 });
            expect(result.ok, `${JSON.stringify(cfg)}: ${result.divergence}`).toBe(true);
            expect(result.coverage, JSON.stringify(cfg)).toContain('start-refused|idle|sealed');
        }
        for (const execTimeout of ['NaN', -1, 150] as const) {
            const result = runReducerSequence(sequence([{ op: 'start', cfg: validConfig('sealed', { execTimeout }), methods: null }, { op: 'insert' }, { op: 'settle' }]), { silentGuests: 0 });
            expect(result.ok, `${execTimeout}: ${result.divergence}`).toBe(true);
            expect(result.coverage, String(execTimeout)).toContain('event:ready|sealed');
        }
    });
});
