import { test, expect, buildOfMode } from './fixture';
import { WATCHDOG_MIN_TIMEOUT_MS } from '@src/lib/watchdog';

/**
 * The smallest `watchdogTimeout` the config takes, WATCHDOG_MIN_TIMEOUT_MS (S70), ends no healthy guest: in every mode
 * the watchdog has (sealed mode on the default build; strict, worker and cooperative mode on the build with the network
 * modes), a guest busy with short tasks, renders and log lines stays ready for many budgets, across a reset(), where the
 * watchdog starts again at `ready`. A smaller budget is refused by start() (test/unit/start.test.ts).
 */

// What a guest does in ordinary work: back-to-back tasks of 4 ms that allocate, and every 100 ms a log line and a render
// (in strict and sealed mode) or a write to its document (in cooperative mode).
const ORDINARY_WORK = `
(() => {
    let kept = [];
    let n = 0;
    const chunk = () => {
        const started = performance.now();
        while (performance.now() - started < 4) { kept.push({ n: n++, s: 'x' + n }); if (kept.length > 50000) kept = []; }
        setTimeout(chunk, 0);
    };
    chunk();
    setInterval(() => {
        console.log('work ' + n);
        if (typeof sandboxView !== 'undefined') sandboxView.render('<ul>' + Array.from({ length: 50 }, (_, i) => '<li>' + (n + i) + '</li>').join('') + '</ul>');
        else if (typeof document !== 'undefined' && document.body) document.body.textContent = 'n ' + n;
    }, 100);
})();
`;
// how long the guest is watched on each side of the reset: many budgets, each one a chance to end it
const WATCHED_MS = 4 * WATCHDOG_MIN_TIMEOUT_MS;

for (const mode of ['sealed', 'strict', 'worker', 'cooperative'] as const) test.describe(`${mode} mode`, () => {
    test.use({ build: buildOfMode(mode) });
    test(`at watchdogTimeout ${WATCHDOG_MIN_TIMEOUT_MS} ms, the minimum, a guest doing ordinary work is never ended, across a reset`, async ({ sandbox, page }) => {
        test.setTimeout(30_000 + 2 * WATCHED_MS);
        const guest = sandbox.guest().run(ORDINARY_WORK).expose('alive', '() => "alive"');
        expect(await guest.mount({ mode, watchdogTimeout: WATCHDOG_MIN_TIMEOUT_MS })).toBe('ready');
        await page.waitForTimeout(WATCHED_MS);
        expect(await sandbox.terminations()).toEqual([]);
        expect(await sandbox.call('alive')).toBe('alive');

        // the watchdog starts again at the next `ready`; in sealed mode the entry, the program, runs again and works on,
        // in the other modes the guest's code ran through execute() in the last build, so this one is idle
        expect(await sandbox.reset()).toBe('ready');
        await page.waitForTimeout(WATCHED_MS);
        expect(await sandbox.terminations()).toEqual([]);
        expect(await sandbox.state()).toBe('ready');
    });
});
