# End-to-end tests

The e2e suite runs on Playwright, on Chromium, Firefox and WebKit, against a server of this checkout's own
(`test/e2e/server.ts`). How to run it, and the rule of one run at a time on a machine, are in
[CONTRIBUTING.md](../../CONTRIBUTING.md#end-to-end-tests). What a spec can rely on, and the helpers it uses, are below.

- **The port.** CI serves on 4444. Locally the port is derived from the checkout's absolute path, in 20000–29999
  (`test/e2e/server.ts`; `bun -e 'import("./test/e2e/server.ts").then(m => console.log(m.E2E_ORIGIN))'` prints it), and
  `WEB_SANDBOX_E2E_PORT` overrides it. Specs never name a port: they use `ORIGIN` and `HARNESS` from
  `test/e2e/fixture.ts`, or a path relative to `baseURL`. `bun run dev` stays on 4444. The e2e server listens on
  127.0.0.1, so `ORIGIN` (`localhost`) and `OFFSITE_ORIGIN` (`127.0.0.1`, the same server as another site) both reach it
  on a machine whose `localhost` is `::1` first.
- **The browser's version.** A run on a browser whose version is not the one the installed Playwright expects stops
  before any result is read: `test/e2e/browser-checked.ts`, the `test` every spec derives from (`test/e2e/fixture.ts`; the
  research probes import it directly), has a worker-scoped automatic fixture that compares `browser.version()`, exactly,
  with the `browserVersion` in playwright-core's own `browsers.json` (`test/e2e/browser-version.ts`) and throws naming the
  project, the version found and the version expected. A browser cache that serves another version under a revision's
  directory is caught by it.
- **The bundles.** The server's start builds `dist/` (the default build) and `dist-network/` (the bundle of the build
  with the network modes); `package.spec.ts` mounts each from its bundle.
- **The served file.** Sealed mode's view is each build's `sealed-document.html`, which the server answers at
  `/dist/sealed-document.html` and `/dist-network/sealed-document.html` as the bytes on disk, with a content type and no
  other header, never through Vite's HTML transform (`vite.config.ts`, `SERVED_DOCUMENTS`;
  `test/e2e/served-document.spec.ts` compares the two). Every harness page registers its build's
  (`pageDocumentUrl()`, `test/e2e/library.ts`). The file holds the view's bootstrap as the build wrote it, so a change to
  the view's sources reaches sealed mode's view only through a build.
- **Reuse.** Locally Playwright reuses a server that is already running, but only one that answers
  `/__e2e-root?root=<this checkout>` with 200: the e2e server of this very checkout (`vite.config.ts`). Any other server
  answers 409 (or 404, a `bun run dev` or a checkout from before this), so Playwright starts this checkout's own; if the
  port is taken, the run stops with "Port … is already in use" rather than testing another checkout's code. Free the port
  or set `WEB_SANDBOX_E2E_PORT`. A reused server serves `dist/` and `dist-network/` as they were last built, by its
  start or since: rebuild (`bun run build:lib`, and `WEB_SANDBOX_NETWORK_MODES=1 bun scripts/build-lib.ts --out
  dist-network`) before running `package.spec.ts` against it, and before any sealed-mode spec once the view's sources
  changed, since every sealed view is that build's `sealed-document.html`.
- **What the host page has left.** A spec that measures the host page's ticks, a busy share or its longest stall uses
  `test/e2e/host-share.ts` (the best of N windows against the page's own idle baseline, the documented bounds, the
  stall meter), never a meter of its own: `test/unit/host-share.test.ts` fails on one (backlog T9). One window on each
  side measures the machine's load as the code's (T7).
- **Scaling in a unit test.** A unit test that asserts a cost is linear uses `scalingRatio` from `test/unit/scaling.ts`
  (the sizes sampled alternately, each one's fastest time kept, sampling continued while the ratio is over its bound),
  never a best-of-N or a ratio of clock reads of its own: `test/unit/host-share.test.ts` fails on one (backlog T9).
  Such a test declares the measure's own time limit, `it(name, { timeout: SCALING_TIMEOUT_MS }, …)`: the measure takes
  as long as the machine is loaded, so the runner's default limit would fail a linear cost by the load, and the same
  test fails a scaling test without it.
- **A host page like a production app's.** A spec that asks what a feature of the host page does to the sandbox runs on
  the realistic host (`test/e2e/realistic-host.ts`; served by `test/e2e/realistic-host-server.ts`, which also plays the
  app's backend and records what reaches it): a strict CSP that admits the library the way docs/API.md#host-page-policy
  says, Trusted Types enforced with a default policy, a cache-first Service Worker and an Authorization `fetch` wrapper
  for the app's API, cookies on the host site with SameSite None, Lax and Strict, an error reporter and focus listeners,
  and cross-origin isolation as a variant. `RealisticHost.open()` opens it, `embed()` puts the element in a mode, and
  `hits()` reads what the backend, its Service Worker and its CSP `report-uri` received. An assertion about the host
  context names its `INHERITED_CONTEXT` row with `covering('row', …)`. The directive matrix
  (`test/e2e/directive-matrix.spec.ts`, its values in `test/e2e/directive-matrix.ts`) runs a strict-mode sandbox on that
  host with each CSP directive at a restrictive value and expects it to work or to end with a named termination reason,
  never a silent partial state; a new directive is added to `CSP_DIRECTIVES` and must be classified (cases, or excluded
  with a reason), and `test/unit/realistic-host-coverage.test.ts` fails for an `INHERITED_CONTEXT` row that neither the
  realistic-host spec nor the matrix covers.
- **The served file under test.** A spec that asks what a changed `sealed-document.html`, or a header on its response,
  does to sealed mode serves it from `test/e2e/served-file-server.ts`, which the e2e server mounts at `/__served-file`:
  the file as a deployment gets it wrong (`FILE_VARIANTS`), a directive of its `<meta>` changed, a header added, and a
  record of every request for it. The comment at the top of that file lists each parameter. A sealed start prints the
  refusals of its start-up gates' and its policy check's canaries to the browser's console (docs/API.md, "Registering
  the element"): a spec that holds a start to a quiet console takes those lines out with `withoutStartupCanaries`
  (`test/e2e/startup-canaries.ts`), and no others. A spec that asks whether something reached the network records what
  the browser routes (`context.route`), not Playwright's `request` events: Chromium reports a load its policy refused as a
  request.
- **A guest's code in every mode.** Sealed mode has no `execute()` (it refuses `scriptUnsafe`), so
  `SandboxDriver.run()` and what goes through it (`inGuest()`, `guestOutcome()`, `exposeGuest()`, `runUntilDone()`) fail
  a test in sealed mode and on the default build, and never skip it. A test that runs in several modes gives its guest's
  code before the mount, with `sandbox.guest()` (`GuestProgram`, `test/e2e/fixture.ts`): the code runs through
  `execute()` after the mount in strict, cooperative and worker mode, and is the app's entry in sealed mode, where a
  later step is a method the entry exposes; `inEntry()` runs one body as the entry. The entry is one of a sealed app's
  files and runs again at every `reset()`, which the test's expectations state. A test whose subject is `execute()`
  itself is not generated for sealed mode, and no spec skips a test for its mode being sealed or its build the default
  one: `test/unit/sealed-variants.test.ts` fails on one ([T11](../../docs/backlog/T11.md#t11)).
- **Discovery.** Specs are found under the checkout's own `test/e2e/` and `docs/research/`, and the main run lists a
  spec only if it can run there (`playwright.config.ts`). Not listed: the research probes with their own config and
  server (15, run by `bun run test:probes`, which CI runs as its own step; 19, `-c docs/research/19_relay_worker`); the
  measurements `docs/research/{16,23,24,25}_*/measure.spec.ts`, listed only with `WEB_SANDBOX_MEASURE=1`; and research
  21's two specs, which need a line in `/etc/hosts` and are listed only when a path argument names
  `docs/research/21_crossorigin_loads`. Each of these specs keeps its own skip as a second guard. Anything under the
  checkout's own `.claude/` (nested worktrees, scratch copies) is ignored, by a pattern anchored at the checkout's root,
  so a checkout that itself lives under another one's `.claude/worktrees/` still finds its specs.
