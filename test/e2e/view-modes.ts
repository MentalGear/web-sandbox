/**
 * The modes whose guest runs in a worker with an inert view: strict mode, and sealed mode, which is strict mode with no
 * network (docs/research/24_sealed_mode). A spec of strict mode's guarantees is written for each where it uses no network
 * (research 24, step 3); a test that needs `origins` or `fetchBridge` stays strict mode's (a sealed config that names
 * either is refused), and test/e2e/sealed-no-network.spec.ts holds sealed mode's own. A test that gives its guest the entry
 * runs in both, and so does one whose guest's code is a program's (SandboxDriver.guest(), fixture.ts): execute() in strict
 * mode, the entry in sealed mode, which has no `execute()` and refuses `scriptUnsafe`. In sealed mode run() fails a test,
 * never skips it (T11): a sealed variant runs, or, where its subject is `execute()` itself, is not generated, since
 * sealed mode's frame, start of the worker, worker allowlist and bundle are its own, and strict mode's run holds nothing
 * for them (test/unit/sealed-variants.test.ts).
 */
export const VIEW_MODES = ['strict', 'sealed'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

/** Whether `mode` is one of VIEW_MODES: strict mode's view and worker. */
export const isViewMode = (mode: string): mode is ViewMode => (VIEW_MODES as readonly string[]).includes(mode);
