import { describe, expect, it, vi } from 'vitest';
import { checkSandboxEnvironment, ENVIRONMENT_CHECKS, ENVIRONMENT_EXPECTED, ENVIRONMENT_REFUSED_TYPE, holdsIsolationPowers, type EnvironmentCheckId } from '@src/lib/environment-check';
import { TERMINATION_REASONS } from '@src/lib/reasons';
import { inSandboxDocument } from './sandbox-environment';
import { SharedMemory } from './shared-memory';

const IDS = Object.keys(ENVIRONMENT_CHECKS) as EnvironmentCheckId[];
const hostWindow = () => (globalThis as any).parent.parent;

describe('the environment check (S74, class B): one table, one function', () => {
    it('the table names, for each row, what it checks, why, the value a built document reads and a termination reason of its own', () => {
        expect(IDS).toEqual(['origin', 'url', 'base', 'isolated']);
        for (const id of IDS) {
            const row = ENVIRONMENT_CHECKS[id];
            expect(row.checks, id).not.toBe('');
            expect(row.why, id).not.toBe('');
            expect(Object.hasOwn(TERMINATION_REASONS, row.reason), `${id}: ${row.reason}`).toBe(true);
        }
        expect(new Set(IDS.map(id => ENVIRONMENT_CHECKS[id].reason)).size).toBe(IDS.length);
        expect(ENVIRONMENT_EXPECTED).toEqual({ origin: 'null', url: 'about:srcdoc', base: 'about:blank', isolated: 'false' });
        expect(Object.keys(ENVIRONMENT_EXPECTED)).toEqual(IDS);
    });

    it('the reasons the rows give are the ones named for them, decided by the element', () => {
        expect(IDS.map(id => ENVIRONMENT_CHECKS[id].reason)).toEqual(['environmentOrigin', 'environmentUrl', 'environmentBase', 'environmentIsolated']);
        for (const id of IDS) expect(TERMINATION_REASONS[ENVIRONMENT_CHECKS[id].reason].decidedBy).toBe('host');
    });

    it('the stringified function spells the refusal frame type as the constant does', () => {
        expect(checkSandboxEnvironment.toString()).toMatch(new RegExp(`type: ["']${ENVIRONMENT_REFUSED_TYPE}["']`));
    });

    it('a document that reads every expected value passes, and posts nothing and stops nothing', () => {
        inSandboxDocument(record => {
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), true)).toBeNull();
            expect(record.posted).toEqual([]);
            expect(record.stops).toBe(0);
        });
    });

    it.each(IDS)('%s: a document that reads another value is refused by that row, with a portless refusal to the host page', (id) => {
        inSandboxDocument(record => {
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), false)).toBe(id);
            expect(record.posted).toEqual([{ data: { type: ENVIRONMENT_REFUSED_TYPE, refused: id }, targetOrigin: '*', transferred: 0, via: 'parent.parent' }]);
            expect(record.stops).toBe(0);
        }, { overrides: { [id]: id === 'isolated' ? 'true' : 'https://elsewhere.example/' }, captureRefusals: true });
    });

    it('the first row in table order that differs is the refusal', () => {
        inSandboxDocument(() => {
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, null, false)).toBe('origin');
        }, { overrides: { origin: 'https://host.example', url: 'https://host.example/page', base: 'https://host.example/page' } });
        inSandboxDocument(() => {
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, null, false)).toBe('url');
        }, { overrides: { url: 'https://host.example/page', base: 'https://host.example/page' } });
    });

    it('isolated: the document reads `crossOriginIsolated` as `=== true` (a missing or non-boolean value is not isolation), and a cooperative guest of the library has its parser stopped', () => {
        for (const value of [undefined, false, 'true', 1]) {
            inSandboxDocument(() => {
                Object.defineProperty(globalThis, 'crossOriginIsolated', { value, configurable: true });
                expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, null, false), String(value)).toBeNull();
            });
        }
        inSandboxDocument(record => {
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), true)).toBe('isolated');
            expect(record.stops).toBe(1);
        }, { overrides: { isolated: 'true' }, captureRefusals: true });
    });

    // The values a realm's `crossOriginIsolated` and `SharedArrayBuffer` can hold: the engine's, a page's redefinition, none.
    const FLAGS = [undefined, false, true, 'true', 1, null];
    function polyfill() {}
    const CONSTRUCTORS = [undefined, SharedMemory, polyfill, null, {}, 'function'];

    it('isolated: the powers, not the flag alone: `crossOriginIsolated === true`, or a SharedArrayBuffer constructor of any origin (a polyfill fails closed)', () => {
        expect(holdsIsolationPowers({ crossOriginIsolated: true }), 'the flag').toBe(true);
        expect(holdsIsolationPowers({ crossOriginIsolated: false, SharedArrayBuffer: SharedMemory }), "WebKit's frame of an isolated page (the engine ledger's nested-isolation-flag)").toBe(true);
        expect(holdsIsolationPowers({ crossOriginIsolated: false, SharedArrayBuffer: polyfill }), 'a polyfill').toBe(true);
        expect(holdsIsolationPowers({ crossOriginIsolated: false }), 'neither').toBe(false);
        expect(holdsIsolationPowers({}), 'a realm without either name').toBe(false);
        for (const flag of FLAGS) {
            for (const constructor of CONSTRUCTORS) {
                expect(holdsIsolationPowers({ crossOriginIsolated: flag, SharedArrayBuffer: constructor }), `${String(flag)} / ${typeof constructor}`).toBe(flag === true || typeof constructor === 'function');
            }
        }
    });

    it("isolated: the stringified check reads a document's own realm exactly as holdsIsolationPowers reads the host page's, over every pair of values", () => {
        for (const flag of FLAGS) {
            for (const constructor of CONSTRUCTORS) {
                inSandboxDocument(() => {
                    Object.defineProperty(globalThis, 'crossOriginIsolated', { value: flag, configurable: true });
                    Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: constructor, configurable: true });
                    const refused = holdsIsolationPowers({ crossOriginIsolated: flag, SharedArrayBuffer: constructor });
                    expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, null, false), `${String(flag)} / ${typeof constructor}`).toBe(refused ? 'isolated' : null);
                });
            }
        }
    });

    it("isolated: a frame that reads not isolated but offers SharedArrayBuffer is refused, with the portless refusal and its parser stopped", () => {
        inSandboxDocument(record => {
            Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: SharedMemory, configurable: true });
            expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), true)).toBe('isolated');
            expect(record.posted).toEqual([{ data: { type: ENVIRONMENT_REFUSED_TYPE, refused: 'isolated' }, targetOrigin: '*', transferred: 0, via: 'parent.parent' }]);
            expect(record.stops).toBe(1);
        }, { captureRefusals: true });
    });

    it("it stops no parser of a document that does not read like a frame of the library's (a copy elsewhere), whatever it is asked", () => {
        for (const overrides of [{ origin: 'https://host.example' }, { url: 'https://host.example/page' }]) {
            inSandboxDocument(record => {
                expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), true)).toBe(Object.keys(overrides)[0]);
                expect(record.posted).toHaveLength(1);
                expect(record.stops).toBe(0);
            }, { overrides, captureRefusals: true });
        }
    });

    it("it stops the document's parser only when asked to, and posts nothing to the window it runs in or to none", () => {
        // the recorder sees only the posts made through `parent` and `parent.parent`, so a post to the window itself is
        // watched on the window (BD3:TST-7: without the spy the assertion below held whether or not the check posted to it)
        const own = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
        try {
            inSandboxDocument(record => {
                expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, hostWindow(), true)).toBe('base');
                expect(record.stops).toBe(1);
                expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, null, false)).toBe('base');
                expect(checkSandboxEnvironment(ENVIRONMENT_EXPECTED, window, false)).toBe('base');
                expect(record.posted).toHaveLength(1);
                expect(record.stops).toBe(1);
                expect(own).not.toHaveBeenCalled();
            }, { overrides: { base: 'https://host.example/page' }, captureRefusals: true });
        } finally {
            own.mockRestore();
        }
    });
});
