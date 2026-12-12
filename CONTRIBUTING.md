# Contributing

This project uses [Bun](https://bun.sh) for everything: installing, running scripts, building and packing.

```bash
bun install
bun run dev          # builds dist/ (sealed mode's served file), then the playground at http://localhost:4444/playground/index.html
bun run typecheck    # tsc over src, tests, playground and research specs
bun run test         # unit (vitest) then e2e (playwright; builds the package first)
WEB_SANDBOX_MODEL_RUNS=2000 bun run test:e2e test/e2e/lifecycle-model.spec.ts  # nightly: the lifecycle model suite at 2000 sequences per engine (CI runs 40)
bun run test:probes  # the strict-mode design probes (research 15) ADR-005 rests on, on their own server
bun run build:lib    # dist/: bundled ESM + type declarations of the default build (sealed mode alone)
WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib   # the same of the build with the network modes (strict, cooperative, worker, origins, fetchBridge)
bun run api:check    # each build's public API against its reviewed report, etc/web-sandbox.api.md and etc/web-sandbox.network.api.md; api:update accepts a change
bun run docs:check   # the generated regions and the sections' markers against the code; docs:gen rewrites the regions
./scripts/smoke-package.sh   # bun pm pack, install into a scratch project, type-check and bundle
```

CI runs all of the above, with the e2e suite and the probes on Chromium, Firefox and WebKit.

## Two builds

The package is sealed mode alone unless it is built with `WEB_SANDBOX_NETWORK_MODES=1`
([ADR-009](docs/ADR-009-network-modes-build-flag.md)). The flag is declared once, `NETWORK_MODES_FLAG`
(`src/lib/build-flag.ts`), and nothing else names the variable but the two scripts of `package.json` that build both.

- **Where code goes.** Every module of `src/` has a row in `BUILD_MODULES` (`src/lib/build-modules.ts`): `sealed`,
  `network` or `data`. A `sealed` module imports no `network` module, not even for a type; a new module gets its row, and
  `test/unit/default-build.test.ts` fails without one. Code of strict, cooperative or worker mode, of `origins` or of
  `fetchBridge` goes in a `network` module; what the element needs of it is a method of `NetworkMethods`
  (`src/lib/network-host.ts`) or a value of the seam's slot (`src/lib/network-modes.ts`).
- **Unit tests.** A file's build is its imports. A file that tests a network mode or option starts with
  `import '@src/network';`, which installs the network modes; any other file's element is the default build's, where
  such a config is refused with the reason `networkModesOff`.
- **E2e tests.** A test names its build: `test.use({ build: 'network' })` at the top of a file of network-mode tests,
  and `test.use({ build: buildOfMode(mode) })` in a `describe` of a loop over modes; the fixture's default is
  `'default'`. The fixture tells every page of the test its build, each harness page loads that build's entry
  (`test/e2e/library.ts`), and `start()` of every element such a page defines throws for grants that are the other
  build's to test: a network mode on the default build, a sealed config on the network build. A test whose subject is exactly that (the
  default build's refusal; the network build's own sealed mode) says `test.use({ otherBuildConfigs: true })`. A spec
  that opens a browser context of its own calls `pairWithBuild(context, build)`.
- **Docs and the API gate.** `bun run api:update` writes both builds' reports and doc models. The reference in
  docs/API.md is rendered from the network build's model (it has every export) and marks what only that build has from
  the default build's.

## End-to-end tests

A run always tests its own checkout (backlog T8), so several checkouts and worktrees can run the suite on one machine:

```bash
bun run test:e2e                                   # every spec, all three engines
bunx playwright test test/e2e/basic.spec.ts --project=firefox
WEB_SANDBOX_E2E_PORT=24000 bun run test:e2e        # pick the port yourself
```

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
  one: `test/unit/sealed-variants.test.ts` fails on one ([T11](docs/BACKLOG.md#t11)).
- **Discovery.** Specs are found under the checkout's own `test/e2e/` and `docs/research/`, and the main run lists a
  spec only if it can run there (`playwright.config.ts`). Not listed: the research probes with their own config and
  server (15, run by `bun run test:probes`, which CI runs as its own step; 19, `-c docs/research/19_relay_worker`); the
  measurements `docs/research/{16,23,24,25}_*/measure.spec.ts`, listed only with `WEB_SANDBOX_MEASURE=1`; and research
  21's two specs, which need a line in `/etc/hosts` and are listed only when a path argument names
  `docs/research/21_crossorigin_loads`. Each of these specs keeps its own skip as a second guard. Anything under the
  checkout's own `.claude/` (nested worktrees, scratch copies) is ignored, by a pattern anchored at the checkout's root,
  so a checkout that itself lives under another one's `.claude/worktrees/` still finds its specs.

## Gates, and work in several checkouts

- **Which gates, when.** Before a change is merged into the working branch: `bun run typecheck`, the unit suite,
  `bun run api:check`, `bun run docs:check`, the package smoke test when the package's files changed, and on three
  engines the specs the change touches. CI runs the whole e2e suite and the probes on every push to a pull request, its
  three engines side by side and each engine's suite in three shards, and is the gate of the whole suite; a browser job whose inputs (every file but the
  Markdown ones) have already passed on its engine is not run again ([T10](docs/BACKLOG.md#t10)). Run the whole suite locally too for a change that moves
  many specs at once (the view's document, the harness pages, the fixture). The lifecycle model runs at 400 sequences or
  more when the lifecycle, the frames it reads or the guest's writes change; CI runs it at 40.
- **One e2e run at a time on a machine.** Runs of several checkouts share the machine's cores, and the specs that
  measure the host page need them ([S81](docs/BACKLOG.md#s81)): put every e2e and probe run behind one lock,
  `flock ~/.cache/web-sandbox-e2e.lock <command>`. Write a run's whole output to a file and read the file: a failure's
  detail is not in its last lines.
- **No edit of served files during a run.** The e2e server serves `src/`, `test/`, `examples/` and `playground/` as
  they are on disk, so an edit there during a run changes what the rest of the run tests
  ([T10](docs/BACKLOG.md#t10) removes this). Docs, and unit tests no page loads, are safe to edit.
- **A worktree** (a contributor's second checkout, or an agent's under `.claude/worktrees/`) is created from the default
  branch: reset it to the working branch before anything else. Work is committed there and not pushed; it reaches the
  working branch by cherry-pick, and the gates run again on the merged result, since two changes that each pass can
  fail together. A worktree whose work is still going rebases onto the working branch's head before its last gates. Once
  merged, the worktree and its branch are removed.
- **One commit a row or a finding**, its message saying what holds now; a report of the work names every existing test
  it changed and why, and every gate with its real numbers.

## Security changes

Every mitigation has a test that **fails against the vulnerable code** and passes with the fix: an e2e spec in
`test/e2e/` for a behaviour of a browser (all three engines), a unit test in `test/unit/` for one of the code, named by
its subject. Add one with any security change, and check that it fails before your fix (revert the fix locally and run
it). `docs/research/NN_*/` holds research, and the first attacks (01 to 14) have their own `reproduce.spec.ts` there;
a new fix does not need a research folder, only one when the question is research of its own.

An attack that the playground should replay is a preset in `src/lib/presets.ts` (`category: 'security'`, `research:
'NN_*'` when it has a research folder, and a `target` URL if it reaches for the network); the spec runs it with
`fromPreset('<id>')` from `test/e2e/presets.ts`, aiming the target at a recorder listener with `aimedAt()`.
`test/unit/presets.test.ts` fails if a security preset has no spec, a research reproduction runs no preset, or a preset
that names a research folder is not run by its reproduction.

All specs run on the shared harness in `test/e2e/fixture.ts`; drive the sandbox through
`SandboxDriver`, not through the playground.

## Fixing a finding

Every fix names the class of its finding ([research 18](docs/research/18_finding_classes/README.md)), and extends
that class's single list or chokepoint and its structural test. A fix for one instance only is not done. The classes
that stopped producing findings were each closed by replacing a list of bad cases with a list of allowed ones, plus a
test that enumerates the domain:
- typed origins;
- the worker-globals allowlist;
- captured intrinsics with their source scan;
- the snapshot measure and the frame builders.
- class A, the host page's context a sandbox document inherits (`INHERITED_CONTEXT`, `src/lib/inherited-context.ts`): a finding that
  the sandbox inherits something of the host page's adds a row, with how it is neutralised and the test that covers it,
  and the row's column in `SEALED_REACH` (`src/lib/sealed-reach.ts`), which classifies every name a sealed guest can
  reach (the worker's allowlist and the renderer's) against every row; a name added to either allowlist gets its surface
  there, and what a sealed guest still reaches of a row is one of the row's residuals, with its test.

A new mitigation (a stylesheet, a rewrite, a listener) is a new cost: measure it on every engine, as the code it guards
is measured.

### Availability findings (owner, 2026-10-20)

A finding whose only effect is that the guest slows the host page (CPU share, stalls, memory) is **documented, not
mitigated further**, when both hold:
- the cost is bounded: by a documented limit, or by the caps on what the view and the guest can hold;
- the embedder can end it: `terminate()`, or removing the element, gives the host page back.

Such a finding is at most medium. Its fix is a bound in docs/API.md (with measured examples, as "Measured figures" below
says), "The view's cost to the host page" (or
the section of the surface it concerns), with what the embedder can do about it, and the bound in the cost column of
its channel in the [budgets table](docs/API.md#budgets) (a share, a cap or a constant; a measured figure goes in the note
under the table, dated, with its engines); `CHANNEL_BUDGETS` in `src/lib/egress.ts` is what the table is
generated from. The view shares the host page's thread
on Firefox, WebKit, Safari, Android WebView and Chromium's headless shell, so no budget of the library's removes that cost: past a stated bound, chasing it gives
diminishing returns.

**The review board's rule (owner, 2026-10-21):** a board pass is **clean** when none of its confirmed findings leaks data
or can manipulate it, at any severity, a docs gap that leads embedders into such a leak included. A DoS or availability
finding, the exception 3 kind (a budget failing open with only an availability effect) included, is backlogged: it does
not count against a pass and keeps the severity the verifier confirmed. Docs drift, test
gaps and correctness bugs with no data effect do not count either, and are fixed right away where that makes sense.
Whether a field of the user's autofill data holds a value is not a leak (owner, 2026-11-29); its values, and anything
that reveals a value's content or length, are.
Some leaks are low severity by their nature (owner, 2026-11-30): the state of a permission the user granted the host page's
origin (granted, denied or prompt, with no data behind it), and data the user moves into the sandbox by their own gesture
on it (a drop of their drag, as the operating system delivers it to any frame). They are rated low and still fixed or
documented, as the board's rule says.
A frame of another site on the host page that cooperates with the guest is outside the threat model (owner, 2026-12-01):
a channel that needs one (the height of `autoResize` read by such a frame, timing) is stated in THREAT-MODEL and does not
count.
Which part of the sandbox's own box is inside the host window is the frame's own knowledge, not a leak (owner, 2026-12-05):
any frame learns it from the browser, it carries nothing of the host page's content (a lazy image that loads, or
`content-visibility: auto` that lays out, when the host page scrolls near it; BD12:EMBEDDER-2, BD12:EMBEDDER-4), and it
does not count. A guest's cursor image drawn across the element's edge is documented, not handled (owner, 2026-12-05;
BD12:EMBEDDER-6): its pixels reach at most 128 px outside the element's box and the click lands in the sandbox. The shift
of the host page's layout by `autoResize` is a stated limit of that opt-in (owner, 2026-12-05; BD12:EMBEDDER-5,
BD11:OPEN-1, BD10:EGRESS-1): the library offers no control of its own for expanding, the option's docs say to put
confirmations in an overlay or to fix the height, and it does not count. Tab and the other keys that move focus to
another control are the user's own navigation (owner, 2026-12-05): their reveal scrolls the host page as in any frame,
wherever the guest placed the control, and does not count. A user's key in a field of the sandbox scrolls the host page
to that field's caret, as in any frame (owner, 2026-12-06; BD12:EMBEDDER-1, BD12:EMBEDDER-3): the guest places the field
and its caret anywhere in its own box, so it chooses the amount, within what brings a point of the element's box into
the window, and the library does not check a key against where the field is, since a caret's place inside a field
cannot be read. It is documented with the embedder's measures and does not count. A scroll of the host page with no act
of the user's is not this, and is fixed.
A field or a customizable select's picker the guest fixes outside the frame's viewport is revealed by its own offset,
past the element's box, at the same acts of the user's. It is a bug of that bound, documented and not fixed because
the fix costs more than the behaviour it corrects (owner, 2026-12-12; S111).
The same holds for a user's act on a guest's control that the engine reveals with a scroll no call of the view can
prevent (owner, 2026-12-12; BD13:EMBEDDER-1): a press on Chromium's date and time inputs, the opening of a customizable
select's picker, Firefox's drop of the guest's own text into a field. The guest keeps these controls; the scroll is
documented with the embedder's measures and does not count. The view still prevents every such scroll it can (it
focuses a press itself, without a scroll), and the guest's own focus of such a control, which is no act of the user's,
is refused. What the browser draws for a guest's control past the element's edge, a `title` tooltip on hover, a
`<select>`'s drop-down or an `<input list>`'s suggestions, is documented, not handled (owner, 2026-12-12;
BD13:EMBEDDER-2), as the cursor is, and does not count.
A new finding whose only effect is that the guest scrolls the host page, or that a tooltip or a native control of the
guest's draws over the host page, with no security implication besides, is documented by default and not fixed (owner,
2026-12-12): a warning in docs/API.md where the embedder reads it, and the threat model's line. It does not count, and
the owner is told of it and decides whether it is fixed. This applies to new findings; what is already fixed stays fixed.
The board clears after two consecutive clean passes, and only findings that reach sealed mode, the default (at its
default configuration, or with its own opt-ins), count toward one (owner, 2026-10-24): a data finding that reaches only
strict mode's network options (`origins`, `fetchBridge`) is fixed or documented as a limit of those options.
In the S74 board's fix batches a finding that leaks data is fixed ([S74](docs/BACKLOG.md#s74)).

These are **not** availability findings, and are fixed as any other:
1. a host page that can never regain control, or a stall bounded by nothing the library states (no cap, no limit,
   only the browser's) (high). A single-operation stall whose cost is bounded by the documented caps, and which the
   repeated-overrun rule ends at its second occurrence (`VIEW_OVERRUN_WINDOW_MS`), is a documented availability cost
   (at most medium), not this;
2. the library's own limits ending a healthy sandbox (a correctness bug);
3. a flood that breaks a security property: a budget that fails open, a check skipped under pressure, state left
   inconsistent, anything that moves data or crosses the policy.

## Code and docs: the current state

The code and the docs say what holds now, and why. How it came to be is history: it lives in the review reports, the
ADRs' amendments and the done backlog items (in [docs/archive/](docs/archive/README.md), where a stable ID leads), and
in git, which is the final archive. Reports and finished items are moved there, never deleted, and the archive is not
kept in step with the code. The backlog lists open items only: finishing one moves it to the archive and takes its ID
out of `OPEN_BACKLOG_ITEMS` in the registry.

**A comment** says what the code guarantees and why, briefly, and cites the decision or finding behind it by a stable
ID. It does not tell the code's story: no commit, date, review round, PR or phase, nothing the code "used to" do or
"no longer" does, and no measurement of code that is gone. A measured number stays only where it justifies a constant
today. The story of a change goes in its commit message and in the matching report.

**Stable IDs.** Every ID resolves to a file and an anchor (`<a id="…">` on the row or header that defines it), through
the registry [docs/ids.ts](docs/ids.ts):

| Form | Names | Example |
| :--- | :--- | :--- |
| `R1:`, `R2:`, `R3:`, `R4:`, `R5:` and the finding's own ID | a finding of that review round | `R5:M-2`, `R1:R3-6` |
| `BD1:` and the finding's own ID | a finding of the S74 review board's pass 1 (ISO, CHL, LIM, DOC, TST, NEW, CO) | `BD1:ISO-1` |
| `BD2:` and the finding's own ID | a finding of the S74 review board's pass 2 (ISO, CHL, LIM, DOC, TST, NEW) | `BD2:ISO-2` |
| `BD3:` and the finding's own ID | a finding of the S74 review board's pass 3 (ISO, CHL, LIM, DOC, TST, NEW) | `BD3:ISO-2` |
| `BD4:` and the finding's own ID | a finding of the S74 review board's pass 4 (ISO, CHL, LIM, DOC, TST, NEW) | `BD4:ISO-2` |
| `BD5:` and the finding's own ID | a finding of the S74 review board's pass 5 (ISO, CHL, LIM, DOC, TST, NEW) | `BD5:ISO-1` |
| `BD6:` and the finding's own ID | a finding of the S74 review board's pass 6 (ISO, CHL, LIM, DOC, TST, NEW) | `BD6:ISO-1` |
| `BD7:` and the finding's own ID | a finding of the S74 review board's pass 7 (ISO, CHL, LIM, DOC, TST, NEW) | `BD7:ISO-1` |
| `BD8:` and the finding's own ID | a finding of the S74 review board's pass 8 (ISO, CHL, LIM, DOC, TST, NEW) | `BD8:ISO-1` |
| `BD9:` and the finding's own ID | a finding of the S74 review board's pass 9 (ISO, CHL, LIM, DOC, TST, NEW) | `BD9:ISO-1` |
| `BD10:` and the finding's own ID | a finding of the S74 review board's pass 10 | `BD10:OPEN-1` |
| `BD11:` and the finding's own ID | a finding of the S74 review board's pass 11 | `BD11:EMBEDDER-1` |
| `BD12:` and the finding's own ID | a finding of the S74 review board's pass 12 | `BD12:EMBEDDER-1` |
| `BD13:` and the finding's own ID | a finding of the S74 review board's pass 13 | `BD13:EMBEDDER-1` |
| `AR:`, `BR:`, `FR:`, `VR:` and the finding's own ID | a finding of the adversarial, broad and focused reviews and the verification | `BR:CB1` |
| `S<n>`, `T<n>`; `BL:` for the B, C, D and H series | a backlog item | `S76`, `BL:D1` |
| `ADR-<nnn>`, `ADR-<nnn>#<heading anchor>` | an ADR, or one of its sections | `ADR-005` |
| `LM-<n>` | a finding of the lifecycle model (research 17) | `LM-2` |

A finding ID alone (`M-2`) names rows in several reports, so it resolves to none: write the prefixed form. A new report
gets an entry in the registry and an anchor on each finding; once it is closed, it moves to `docs/archive/reviews/`, its
registry entry changes with it, and no citation does.

**TSDoc on the public API.** Every export of `src/index.ts`, every member of its classes and interfaces, every parameter
(`@param name - …`) and every returned value (`@returns`) has its TSDoc, and the docs state what holds now: behaviour,
units, defaults (`@defaultValue`), bounds, what refuses or throws (`@throws`) and which event fires. The summary is one
or two sentences; the rest goes under `@remarks`. Related exports are linked with `{@link Name}` (the members of
`WebSandbox` are written as code, since the class and its interface share a name); a registry ID may be cited where the
reader needs the background. `test/unit/tsdoc-coverage.test.ts` fails on a gap, and docs/API.md's reference parts are
rendered from this text ([below](#generated-docs-and-their-markers)).

**Values first, types derived.** What a doc renders or a test compares exists once, as a runtime value
(`CONFIG_SCHEMA`, `CHANNEL_BUDGETS`, the egress table), and its types are derived from it (`as const`, `typeof`,
`satisfies`). No doc, comment or test keeps its own hand-written copy of such a list.

**Measured figures.** A doc states each bound, from the code that sets it, and a test asserts it. A measured figure may
stand beside the bound as an example, with its date and engine; it is never generated, and no test pins it.

**The guards**, in the unit run and CI:
- `bun run api:check`: each build's public API against its reviewed report,
  [etc/web-sandbox.api.md](etc/web-sandbox.api.md) (the default build) and
  [etc/web-sandbox.network.api.md](etc/web-sandbox.network.api.md) (the build with the network modes), and the
  checked-in doc models [etc/web-sandbox.api.json](etc/web-sandbox.api.json) and
  [etc/web-sandbox.network.api.json](etc/web-sandbox.network.api.json) (the declarations with their TSDoc, which the
  generated reference reads) against what the builds write; `bun run api:update` accepts a change, which the PR then
  shows. It leaves `dist/` as the default build.
- `bun run docs:check`: every generated region equals what the code renders, and no handwritten section is stale
  ([below](#generated-docs-and-their-markers)).
- `test/unit/doc-links.test.ts`: every relative link and anchor in the Markdown files, and every ID in the registry's
  forms cited in `src/`, `test/` and the docs, resolves.
- `test/unit/history-ratchet.test.ts`: per file of `src/` and `test/`, the comment lines that tell history and the bare
  finding IDs, counted against `test/unit/history-ratchet.baseline.json`. A count may only fall; when one does, the
  test prints how to lower the baseline.

## Generated docs and their markers

The facts the docs state are rendered from the values the code declares, by the generator in `tools/docgen/`: its
engine knows nothing of this repository, and the extractors in `tools/docgen/extractors/` read the registries
(`LIMITS`, `CONFIG_SCHEMA`, `FRAMES`, `LC_INPUTS` and the rest). [ARCHITECTURE.md](ARCHITECTURE.md), the tables of
docs/API.md and the port table of ADR-005 are built this way.

- **Regions.** The lines between `<!-- generated:begin NAME -->` and `<!-- generated:end -->` (each marker on a line of
  its own, in any Markdown file) are rewritten from the extractor called NAME by `bun run docs:gen`. Text outside a
  region is never touched. Do not edit a region: change the value in the code (or the extractor's own words, for the
  Configuration table's prose, `tools/docgen/extractors/config-docs.ts`), and run `bun run docs:gen`.
- **Examples.** The code blocks of docs/API.md's "Building an app in sealed mode" are regions named `example:…`, rendered
  from the files of `examples/sealed-app/` by `tools/docgen/extractors/examples.ts`; edit the files, never the block.
  `test/e2e/sealed-app.spec.ts` runs those files on all three engines, so the page shows code that works.
- **The public API's reference** (docs/API.md's registration, the element's property and methods, the events and their
  details, the `fetchBridge` and `callLimits` tables and the lists of exports) is rendered from the TSDoc of the exports,
  by `tools/docgen/extractors/api.ts`, from api-extractor's doc models: [etc/web-sandbox.network.api.json](etc/web-sandbox.network.api.json),
  the build that exports everything, and [etc/web-sandbox.api.json](etc/web-sandbox.api.json), by which the lists say
  which exports only the network build has; both are checked in so that `docs:check` needs no build. After you change a declaration or its TSDoc, run `bun run api:update`
  (it also accepts the API report's change, which the PR shows), then `bun run docs:gen`. Write the TSDoc as the page
  should say it: a citation of a finding or an item goes in parentheses by itself (the page leaves it out), an ADR
  becomes a link, and `docs/API.md#slug` a link within the page. A new method is placed in the page's order in
  `METHOD_ORDER`, and a new event needs its row in `ELEMENT_EVENTS`, with "Bubbles." or "Does not bubble." in its doc.
- **Markers.** A handwritten section that describes code starts with `<!-- describes: ID, ID sig:HASH -->`. The hash is
  taken from the described items' semantic signatures: names, types, values and transitions, never formatting or
  wording. An export of the public API is the item `api:Name` (`api:WebSandbox.start` for a member); a container's
  signature has its members', so a section about the element goes stale when a method is added.
- **When a marker fails.** `bun run docs:check` (CI runs it) names the section and the items that changed. Read the
  section against the change; fix any sentence that is now wrong; then run `bun run docs:gen --accept`, which writes the
  new hashes, and commit them with the section. Accepting without reading defeats the marker, whose only job is to
  put the prose a change made stale in front of the reviewer. A new thing to describe is a new item in an extractor, with
  a signature that changes when its meaning does.

## Style

See [`agents.md`](agents.md) for the code style, and [`CLAUDE.md`](CLAUDE.md) for what an agent session loads (the rule for when work gets stuck). `bun run format` applies Prettier; `bun run format:check`
reports drift (not yet enforced in CI, since most existing files predate the config).
