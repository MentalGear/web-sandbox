import { test, expect, buildOfMode } from './fixture';
import { RealisticHost, covering, type HostMode } from './realistic-host';
import { CLOCK_STEP } from './clock-step';
import { TERMINATION_REASONS } from '@src/lib/reasons';

/**
 * The library refuses a host page by what cross-origin isolation unlocks, not by its flag alone (environment-check.ts, the
 * `isolated` row, `holdsIsolationPowers`; INHERITED_CONTEXT's `coep` row). The host page here is an app inside a
 * platform's page on another site (RealisticHost, `framedBy`): it sends COEP `require-corp` and CORP `cross-origin`, as an
 * isolated platform requires of its frames, and is framed with no `allow="cross-origin-isolated"`.
 *
 * - Inside an isolated platform page (COOP `same-origin`, COEP `require-corp`) the engines differ (the engine ledger's
 *   `nested-isolation-flag`): Chromium's frame reads not isolated and has no `SharedArrayBuffer`; Firefox's reads isolated
 *   (Playwright's Firefox cannot drive such a frame: FIREFOX_UNREACHABLE); WebKit's reads not isolated, yet has
 *   `SharedArrayBuffer` and the isolated clock. In every mode the outcome follows
 *   the powers: refused with `environmentIsolated` before any frame exists where the page has them, ready where it has
 *   neither, and there the guest has no `SharedArrayBuffer` and a coarse clock.
 * - A page that hid its own flag and constructor before the library was evaluated is still refused where its frames have
 *   the powers: each frame's bootstrap checks its own realm, which no script of the page's touched.
 * - The control: the same page inside a platform page that is not isolated is ready in every mode, on every engine.
 */

const ISOLATED = TERMINATION_REASONS.environmentIsolated.text;
const MODES = ['sealed', 'strict', 'cooperative', 'worker'] as const satisfies readonly HostMode[];

// What the guest reads of its own realm: the flag, the constructor, and its clock's smallest step (ms).
const GUEST = `const step = (() => { ${CLOCK_STEP} })();
return { isolated: typeof crossOriginIsolated === 'undefined' ? 'absent' : crossOriginIsolated, sab: typeof SharedArrayBuffer, step };`;

// Sealed mode's served file, framed by a page under COEP `require-corp`: Firefox and WebKit frame it only when it opts in
// (the engine ledger's `coep-require-corp`).
const FILE_OPTS_IN = { 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'cross-origin' };

// Playwright's Firefox does not reach a cross-origin frame of an isolated page (it is not among the page's frames, and
// its element cannot be described), so it cannot drive the element there. Firefox's frame reads `crossOriginIsolated`
// true (measured with a page of its own that reports through the platform page's console), the case of an isolated top
// page, which test/e2e/realistic-host.spec.ts covers on every engine.
const FIREFOX_UNREACHABLE = "Playwright's Firefox cannot drive a cross-origin frame of an isolated page; Firefox's frame reads crossOriginIsolated true, as an isolated top page does (realistic-host.spec.ts)";

// What the host page reads of itself, inside an isolated platform page, by engine.
// ledger: nested-isolation-flag
const PAGE_POWERS = {
    chromium: { isolated: false, sab: 'undefined' },
    webkit: { isolated: false, sab: 'function' },
} as const;

// Whether the frames of a page that hid its own powers have them, by engine: Chromium's opaque-origin frames are not
// isolated; WebKit's read not isolated and have `SharedArrayBuffer`.
// ledger: nested-isolation-flag
const FRAMES_HAVE_POWERS = { chromium: false, webkit: true } as const;

// The host page's own script that hides its flag and constructor, before any other script of the page's runs.
function hidePowers() {
    if (!location.pathname.endsWith('/__realistic-host/page')) return;
    Object.defineProperty(window, 'crossOriginIsolated', { value: false, configurable: true });
    Reflect.deleteProperty(window, 'SharedArrayBuffer');
}

/** The last lifecycle event of the element, once it settles. */
async function settled(host: RealisticHost): Promise<{ type: string; reason: string | null }> {
    await expect.poll(() => host.target.evaluate(() => (window as any).sandboxEvents.length), { message: 'the element settles' }).toBeGreaterThan(0);
    return host.target.evaluate(() => (window as any).sandboxEvents.at(-1));
}

/** Opens the host page framed by a platform page, and embeds `mode` with the guest that reads its realm. */
async function embedFramed(sandbox: Parameters<typeof RealisticHost.open>[0], mode: HostMode, framedBy: 'isolated' | 'plain') {
    const host = await RealisticHost.open(sandbox, { mode, framedBy, guestCode: mode === 'worker' ? 'execute' : 'none', ...(mode === 'sealed' ? { fileHeaders: FILE_OPTS_IN } : {}) });
    const page = await host.target.evaluate(() => ({ isolated: self.crossOriginIsolated, sab: typeof SharedArrayBuffer }));
    await host.embed(mode, { guest: GUEST });
    return { host, page };
}

for (const mode of MODES) {
    test.describe(`${mode} mode`, () => {
        test.use({ build: buildOfMode(mode) });

        test(`${mode}: an app frame of an isolated platform page is refused where it has the powers, whatever its flag reads`, async ({ sandbox, browserName }) => {
            // ledger: nested-isolation-flag
            test.skip(browserName === 'firefox', FIREFOX_UNREACHABLE);
            const { host, page } = await embedFramed(sandbox, mode, 'isolated');
            // ledger: nested-isolation-flag
            expect(page, covering('coep', `what the page reads of itself on ${browserName}`)).toEqual(PAGE_POWERS[browserName as keyof typeof PAGE_POWERS]);
            const powers = page.isolated === true || page.sab === 'function';
            const last = await settled(host);
            if (powers) {
                expect(last, covering('coep', 'the sandbox ends with the isolation reason')).toEqual({ type: 'terminated', reason: ISOLATED });
                expect(await host.frames(), covering('coep', 'before any frame exists')).toBe(0);
                await expect(host.guestResult(1500), covering('coep', 'and nothing of the guest ran')).rejects.toThrow();
                return;
            }
            expect(last, covering('coep', 'a page with neither power builds')).toEqual({ type: 'ready', reason: null });
            const guest = await host.guestResult();
            expect(guest.sab, covering('coep', 'the guest has no SharedArrayBuffer')).toBe('undefined');
            expect(guest.step, covering('coep', "the guest's clock is coarse (Chromium's step is 0.1 ms, its isolated one 5 µs)")).toBeGreaterThanOrEqual(0.05);
        });

        test(`${mode}: an app frame that hid its own flag and constructor is refused where its frames have the powers`, async ({ sandbox, page, browserName }) => {
            // ledger: nested-isolation-flag
            test.skip(browserName === 'firefox', FIREFOX_UNREACHABLE);
            await page.addInitScript(hidePowers);
            const { host, page: read } = await embedFramed(sandbox, mode, 'isolated');
            expect(read, 'the page reads neither power: the element builds its frames').toEqual({ isolated: false, sab: 'undefined' });
            const last = await settled(host);
            // ledger: nested-isolation-flag
            if (FRAMES_HAVE_POWERS[browserName as keyof typeof FRAMES_HAVE_POWERS]) {
                expect(last, covering('coep', `the frames' own check ends the sandbox on ${browserName}`)).toEqual({ type: 'terminated', reason: ISOLATED });
                await expect(host.guestResult(1500), covering('coep', 'and nothing of the guest ran')).rejects.toThrow();
                return;
            }
            expect(last, covering('coep', 'frames with neither power build')).toEqual({ type: 'ready', reason: null });
            const guest = await host.guestResult();
            expect(guest.sab, covering('coep', 'the guest has no SharedArrayBuffer')).toBe('undefined');
            expect(guest.step, covering('coep', "the guest's clock is coarse")).toBeGreaterThanOrEqual(0.05);
        });

        test(`${mode}: the control, the same app frame of a platform page that is not isolated, is ready`, async ({ sandbox }) => {
            const { host, page } = await embedFramed(sandbox, mode, 'plain');
            expect(page, 'the page reads neither power').toEqual({ isolated: false, sab: 'undefined' });
            expect(await settled(host), covering('coep', 'ready')).toEqual({ type: 'ready', reason: null });
            const guest = await host.guestResult();
            expect(guest.sab, covering('coep', 'the guest has no SharedArrayBuffer')).toBe('undefined');
        });
    });
}
