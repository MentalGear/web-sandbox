import { defineConfig, devices } from "@playwright/test"
import { join, sep } from "node:path"
import { E2E_ORIGIN, E2E_PORT, E2E_PROBE, E2E_ROOT } from "./test/e2e/server"
import { NETWORK_MODES_FLAG } from "./src/lib/build-flag"

// A run tests its own checkout, by construction (backlog T8; CONTRIBUTING.md, "End-to-end tests", and test/e2e/README.md):
// - the server: on E2E_PORT (4444 in CI; locally a port derived from this checkout's path, or WEB_SANDBOX_E2E_PORT), and
//   reused only when its /__e2e-root answers that it serves E2E_ROOT, this checkout. Another checkout's server is never
//   reused: Playwright starts this checkout's own, and if the port is taken the run stops with that error.
// - the specs: only this checkout's. Patterns are matched against absolute paths with `**/` put in front, so a relative
//   ignore such as '.claude/**' would also match every file of a checkout that itself lives under .claude/worktrees/.
//   The ignore is anchored at this checkout's root instead: worktrees and scratch copies nested in it are skipped, and
//   a checkout under another's .claude/ still finds its own specs.
const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
const NESTED = new RegExp(`^${escapeRegExp(join(E2E_ROOT, ".claude"))}[\\\\/]`)

// A run lists a spec only if it can run here, so that its skipped count says something. These research specs are not in
// the main run's list; each keeps its own skip as a second guard for a run by path:
// - the design probes that have their own config and server (research 15, run by `bun run test:probes`, CI's own step;
//   research 19, `-c docs/research/19_relay_worker`);
// - the on-demand measurements, listed only with WEB_SANDBOX_MEASURE set;
// - research 21, which needs a line in /etc/hosts, listed only when a path argument names its folder (its documented
//   way of running: `bunx playwright test docs/research/21_crossorigin_loads --project=chromium`).
// Anchored at this checkout's root, as NESTED is.
const researchPattern = (relative: string) => new RegExp(`^${escapeRegExp(join(E2E_ROOT, "docs", "research", relative))}`)
const OWN_CONFIG_PROBES = ["15_strict_mode", "19_relay_worker"].map((folder) => researchPattern(`${folder}${sep}`))
const MEASUREMENTS = ["16_view_isolation", "23_view_input", "24_sealed_mode", "25_cssom_styles"].map((folder) =>
    researchPattern(join(folder, "measure.spec.ts")),
)
const CROSSORIGIN_LOADS = researchPattern(`21_crossorigin_loads${sep}`)
const researchIgnored = (): RegExp[] => {
    const ignored = [...OWN_CONFIG_PROBES]
    if (!process.env.WEB_SANDBOX_MEASURE) ignored.push(...MEASUREMENTS)
    if (!process.argv.some((argument) => argument.includes("21_crossorigin_loads"))) ignored.push(CROSSORIGIN_LOADS)
    return ignored
}

export default defineConfig({
    // e2e specs and the research reproductions both run against test/e2e/harness.html
    testDir: ".",
    testMatch: ["test/e2e/**/*.spec.ts", "docs/research/**/*.spec.ts"],
    testIgnore: ["**/node_modules/**", NESTED, ...researchIgnored()],
    timeout: 30000,
    // in CI a suite that has not finished in 40 minutes stops and names the tests still running (a whole run takes ~25)
    globalTimeout: process.env.CI ? 40 * 60_000 : 0,
    forbidOnly: !!process.env.CI,
    reporter: process.env.CI ? [["list"], ["github"]] : "list",
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
        {
            name: 'firefox',
            use: { ...devices['Desktop Firefox'] },
        },
        // WebKit often fails in CI/Container environments without specific deps,
        // but adding it as requested.
        {
            name: 'webkit',
            use: { ...devices['Desktop Safari'] },
        },
    ],
    use: {
        baseURL: E2E_ORIGIN,
        headless: true,
    },
    webServer: {
        // build the package first: test/e2e/package.spec.ts mounts the sandbox from dist/ (the default build), and its
        // tests of the network modes from dist-network/, the bundle of the build with them (ADR-009)
        command: `bun run build:lib && ${NETWORK_MODES_FLAG.env}=${NETWORK_MODES_FLAG.on} bun scripts/build-lib.ts --out dist-network && bun x vite`,
        // no HMR socket (vite.config.ts): a file written during a run never reloads a page under test.
        // /__e2e-root answers only on such a server, and 200 only for the root it serves (above), so neither a running
        // `bun run dev` nor another checkout's e2e server is reused.
        env: { WEB_SANDBOX_E2E: "1", WEB_SANDBOX_E2E_PORT: String(E2E_PORT) },
        url: E2E_PROBE,
        reuseExistingServer: !process.env.CI,
        stdout: 'pipe',
        stderr: 'pipe',
    },
})
