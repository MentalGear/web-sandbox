import { test, expect, buildOfMode } from './fixture';

/**
 * BD15:REALM-2: the guest shares its realm with the bootstrap, and can put any field a property descriptor reads on
 * Object.prototype (`get`, `set`, `value`, `writable`, `enumerable`, `configurable`), which makes the bootstrap's descriptor
 * literals throw or change. The listeners count an uncaught error or an unhandled rejection first, on a path that builds no
 * descriptor, then cancel it, then relay it, so with any of these fields the budget of uncaught errors and rejections
 * still ends a guest that floods: three rejections of 2 Mi characters (past the characters), and small errors at about
 * 10 000 a second (past the count; WebKit mutes a worker's error text, so the count is what ends it there). The control
 * floods the same with no field set. The unit tests of each field are test/unit/egress.test.ts; the accessors of the
 * events themselves, replaced, are test/e2e/uncaught-event-reads.spec.ts.
 */

const UNCAUGHT_REASON = /uncaught errors or unhandled rejections/;
const FIELDS: readonly (readonly [string, string])[] = [
    ['get', 'function () {}'], ['set', 'function () {}'], ['value', '1'], ['writable', 'true'], ['enumerable', 'true'], ['configurable', 'true'],
];
// set after the guest is ready, as a later step: a field set while the entry runs can end the entry's own start
const FLOODS = {
    'rejections of 2 Mi characters': `const big = 'x'.repeat(2 * 1024 * 1024); for (let i = 0; i < 3; i++) Promise.reject(new Error(big));`,
    'small uncaught errors': `const started = performance.now(); const timer = setInterval(() => {
        if (performance.now() - started > 8000) { clearInterval(timer); return; }
        for (let i = 0; i < 50; i++) reportError(new Error('e'));
    }, 5);`,
};

for (const mode of ['sealed', 'strict', 'worker'] as const) {
    test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });
        for (const [kind, flood] of Object.entries(FLOODS)) {
            for (const [field, value] of [...FIELDS, ['none', ''] as const]) {
                const label = field === 'none' ? '(control: no field set)' : `with Object.prototype.${field} set by the guest`;
                test(`${kind} ${label} end the sandbox with the uncaught-budget reason`, async ({ sandbox }) => {
                    test.setTimeout(60000);
                    await sandbox.open();
                    const program = sandbox.guest();
                    const raise = program.later(`${field === 'none' ? '' : `Object.prototype.${field} = ${value};`} ${flood}`);
                    expect(await program.mount({ mode })).toBe('ready');
                    await raise().catch(() => {}); // the sandbox may end before the step's call returns
                    await expect.poll(async () => (await sandbox.terminations()).map(termination => termination.reason), { timeout: 10000 }).toEqual([expect.stringMatching(UNCAUGHT_REASON)]);
                    expect(await sandbox.state()).toBe('terminated');
                });
            }
        }
    });
}
