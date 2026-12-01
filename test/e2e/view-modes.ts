/**
 * The modes whose guest runs in a worker with an inert view: strict mode, and sealed mode, which is strict mode with no
 * network (docs/research/24_sealed_mode). A spec of strict mode's guarantees is written for each where it uses no network
 * (research 24, step 3); a test that needs `origins` or `fetchBridge` stays strict mode's (a sealed config that names
 * either is refused), and test/e2e/sealed-no-network.spec.ts holds sealed mode's own. A test that gives its guest the entry
 * runs in both. A test that drives its guest with `execute()` is skipped in sealed mode, which refuses `scriptUnsafe`
 * (SandboxDriver.run, fixture.ts), and runs in strict mode alone: its sealed variant is in the list of tests and never
 * runs, so it holds nothing for sealed mode, whose frame, start of the worker, worker allowlist and bundle are its own
 * (T11 lists those variants and what covers each).
 */
export const VIEW_MODES = ['strict', 'sealed'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

/** Whether `mode` is one of VIEW_MODES: strict mode's view and worker. */
export const isViewMode = (mode: string): mode is ViewMode => (VIEW_MODES as readonly string[]).includes(mode);
