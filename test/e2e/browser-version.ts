import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The engines Playwright launches, as `browserType().name()` names them. */
export type EngineName = 'chromium' | 'firefox' | 'webkit';

type BrowsersJson = { browsers: { name: string; browserVersion?: string }[] };

/**
 * The version of each engine the installed Playwright expects, read from playwright-core's own browsers.json (never a
 * copy of it): an engine's entry carries the `browserVersion` that its revision's download is.
 */
export function expectedBrowserVersions(): Record<EngineName, string> {
    const require = createRequire(import.meta.url);
    const browsersPath = join(dirname(require.resolve('playwright-core/package.json')), 'browsers.json');
    const { browsers } = JSON.parse(readFileSync(browsersPath, 'utf8')) as BrowsersJson;
    const versions: Partial<Record<EngineName, string>> = {};
    for (const engine of ['chromium', 'firefox', 'webkit'] as const) {
        const entry = browsers.find((browser) => browser.name === engine);
        if (!entry?.browserVersion) throw new Error(`playwright-core's browsers.json has no browserVersion for ${engine}`);
        versions[engine] = entry.browserVersion;
    }
    return versions as Record<EngineName, string>;
}

/**
 * The refusal for a launched browser that is not the one the installed Playwright expects, or null when it is that one.
 * The comparison is exact: a prefix, or a newer or older build of the same major, is another browser, whose results are
 * not the code's.
 */
export function browserVersionMismatch(project: string, engine: EngineName, found: string, expected: string): string | null {
    if (found === expected) return null;
    return `Project "${project}" runs ${engine} ${found}, but the installed Playwright expects ${engine} ${expected} (playwright-core/browsers.json). `
        + 'A browser of another version fails specs for reasons that are the browser\'s, not the code\'s: no result of this run is valid. '
        + 'Point PLAYWRIGHT_BROWSERS_PATH at an install of the expected version.';
}
