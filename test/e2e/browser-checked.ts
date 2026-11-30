import { test as base } from '@playwright/test';
import { browserVersionMismatch, expectedBrowserVersions, type EngineName } from './browser-version';

/**
 * Playwright's `test` with one worker-scoped automatic fixture: the worker's browser is the version the installed
 * Playwright expects, or the worker's first test throws, naming the project, the version found and the version expected,
 * before any result of the run can be read as the code's. Every spec's `test` derives from this one (test/e2e/fixture.ts
 * for the e2e specs and the research reproductions; the research probes import it directly).
 */
export const test = base.extend<{}, { expectedBrowser: void }>({
    expectedBrowser: [async ({ browser }, use, workerInfo) => {
        const engine = browser.browserType().name() as EngineName;
        const mismatch = browserVersionMismatch(workerInfo.project.name, engine, browser.version(), expectedBrowserVersions()[engine]);
        if (mismatch) throw new Error(mismatch);
        await use();
    }, { scope: 'worker', auto: true }],
});
