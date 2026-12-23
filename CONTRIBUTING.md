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

CI serves on port 4444; locally the port is derived from the checkout's absolute path (20000 to 29999) and
`WEB_SANDBOX_E2E_PORT` overrides it. Specs never name a port. Put every e2e and probe run behind one lock (see
[One e2e run at a time](#gates-and-work-in-several-checkouts)), and write its whole output to a file. The harness
(the browser-version check, the bundles, the served file, the realistic host page, the canaries, how a spec drives a
guest's code in every mode, discovery) is in [test/e2e/README.md](test/e2e/README.md), which a spec author reads first;
how a spec names its build is in [Two builds](#two-builds).

## Gates, and work in several checkouts

- **Which gates, when.** Before a change is merged into the working branch: `bun run typecheck`, the unit suite,
  `bun run api:check`, `bun run docs:check`, the package smoke test when the package's files changed, and on three
  engines the specs the change touches. CI runs the whole e2e suite and the probes on every push to a pull request, its
  three engines side by side and each engine's suite in three shards, and is the gate of the whole suite; a browser job whose inputs (every file but the
  Markdown ones) have already passed on its engine is not run again ([T10](docs/backlog/T10.md#t10)). Run the whole suite locally too for a change that moves
  many specs at once (the view's document, the harness pages, the fixture). The lifecycle model runs at 400 sequences or
  more when the lifecycle, the frames it reads or the guest's writes change; CI runs it at 40.
- **One e2e run at a time on a machine.** Runs of several checkouts share the machine's cores, and the specs that
  measure the host page need them ([S81](docs/backlog/S81.md#s81)): put every e2e and probe run behind one lock,
  `flock ~/.cache/web-sandbox-e2e.lock <command>`. Write a run's whole output to a file and read the file: a failure's
  detail is not in its last lines.
- **No edit of served files during a run.** The e2e server serves `src/`, `test/`, `examples/` and `playground/` as
  they are on disk, so an edit there during a run changes what the rest of the run tests
  ([T10](docs/backlog/T10.md#t10) removes this). Docs, and unit tests no page loads, are safe to edit.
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

No fix starts before the owner agrees to it (`OR-2026-12-13-ask-before-fix`): the finding is presented with its
exploit steps, its impact and scope, and the cost-to-fix trade-off of each option, fixing it or documenting it
([CLAUDE.md, "Before starting a fix"](CLAUDE.md#before-starting-a-fix)). A finding that leaks data states its impact in
absolute numbers wherever it is reported, a board pass's report included (`OR-2026-12-18-impact-numbers`): its reach, the
share of users exposed, as the chain of its conditions with each figure's source, and its amount, what moves per act.
Once agreed:

Every fix names the class of its finding ([research 18](docs/research/18_finding_classes/README.md)), and extends
that class's single list or chokepoint and its structural test. A fix for one instance only is not done. The classes
that stopped producing findings were each closed by replacing a list of bad cases with a list of allowed ones, plus a
test that enumerates the domain:
- typed origins;
- the worker-globals allowlist;
- captured intrinsics with their source scan;
- the snapshot measure and the frame builders.

Class A is the one class whose list is the host page's, so it is a procedure: class A, the host page's context a sandbox document inherits (`INHERITED_CONTEXT`, `src/lib/inherited-context.ts`). A finding that the sandbox inherits something of
the host page's adds a row, with how it is neutralised and the test that covers it, and the row's column in `SEALED_REACH`
(`src/lib/sealed-reach.ts`), which classifies every name a sealed guest can reach (the worker's allowlist and the
renderer's) against every row; a name added to either allowlist gets its surface there, and what a sealed guest still
reaches of a row is one of the row's residuals, with its test.

A new mitigation (a stylesheet, a rewrite, a listener) is a new cost: measure it on every engine, as the code it guards
is measured.

### Availability findings (owner, 2026-10-20)

The owner's rulings on what counts as a finding and what is accepted as a documented limit are in
[docs/RULINGS.md](docs/RULINGS.md), each with an ID (`OR-<date>-<slug>`) that code, tests and docs cite; this section
keeps the procedure they apply.

A finding whose only effect is that the guest slows the host page is documented, not mitigated further, when its cost
is bounded and the embedder can end it (`OR-2026-10-20-availability`). Such a finding is at most medium. Its fix is a
bound in docs/API.md (with measured examples, as "Measured figures" below says), "The view's cost to the host page" (or
the section of the surface it concerns), with what the embedder can do about it, and the bound in the cost column of
its channel in the [budgets table](docs/API.md#budgets) (a share, a cap or a constant; a measured figure goes in the note
under the table, dated, with its engines); `CHANNEL_BUDGETS` in `src/lib/egress.ts` is what the table is
generated from.

Every channel there names where its bound is enforced (`enforced`: the element, the view, or the guest's realm), and
`test/unit/budgets.test.ts` holds it. A bound enforced inside the guest's realm counts on a path nothing in that realm can skip
or switch off: its count runs on captured functions, primitives and lists with no prototype, before anything that builds
a descriptor or a line, and reads a value of the guest's at most once, counting what that read answers, and a channel the guest's realm alone enforces names that path (`guestRealmPath`). A count that cannot be made
fails closed by ending the sandbox, never by letting the guest go on uncounted (BD15:REALM-2).

**The review board's rule:** a board pass is **clean** when none of its confirmed findings leaks data
or can manipulate it, at any severity, a docs gap that leads embedders into such a leak included. A DoS or availability
finding, the exception 3 kind (a budget failing open with only an availability effect) included, is backlogged: it does
not count against a pass and keeps the severity the verifier confirmed. Docs drift, test
gaps and correctness bugs with no data effect do not count either, and are fixed where that makes sense
(`OR-2026-10-21-board-clean`), once the owner agrees (`OR-2026-12-13-ask-before-fix`).

What else does not count, or counts as low, is ruled and cited by ID: a field of the autofill data holding a value
(`OR-2026-11-29-autofill-presence`), leaks that are low by their nature (`OR-2026-11-30-low-by-nature`), a cooperating
frame of another site (`OR-2026-12-01-cooperating-frame`), the box's part inside the window
(`OR-2026-12-05-host-window-box`), and the host page's scroll and overlap by the guest: the cursor image
(`OR-2026-12-05-cursor-image`), `autoResize`'s layout shift (`OR-2026-12-05-autoresize-layout`), focus keys
(`OR-2026-12-05-focus-navigation`), a key in a field (`OR-2026-12-06-keys`), a fixed field's or picker's reveal
(`OR-2026-12-12-fixed-picker`), reveals no call of the view can prevent (`OR-2026-12-12-unpreventable-reveal`), a
control drawn past the edge (`OR-2026-12-12-control-past-edge`), and the default for a new such finding
(`OR-2026-12-12-scroll-overlap-default`).

The board clears after two consecutive clean passes, and only findings that reach sealed mode count toward one
(`OR-2026-10-24-board-scope`).
In the S74 board's fix batches a finding that leaks data is fixed ([S74](docs/backlog/S74.md#s74)).

These are **not** availability findings, and are fixed as any other:
1. a host page that can never regain control, or a stall bounded by nothing the library states (no cap, no limit,
   only the browser's) (high). A single-operation stall whose cost is bounded by the documented caps, and which the
   repeated-overrun rule ends at its second occurrence (`VIEW_OVERRUN_WINDOW_MS`), is a documented availability cost
   (at most medium), not this;
2. the library's own limits ending a healthy sandbox (a correctness bug);
3. a flood that breaks a security property: a budget that fails open, a check skipped under pressure, state left
   inconsistent, anything that moves data or crosses the policy.

## Code and docs: the current state

The code and the docs say what holds now, and why. How it came to be is history: it lives in the review reports and the
ADRs' amendments (in [docs/archive/](docs/archive/README.md), where a stable ID leads), in the backlog items' own files
([docs/backlog/](docs/backlog/README.md), one per item, finished or not), and in git, which is the final archive.
Reports are moved to the archive, never deleted, and the archive is not kept in step with the code. An item's status is
its header's `status`: finishing one changes that line, the index of docs/backlog/README.md regenerates with
`bun run docs:gen`, and `test/unit/backlog-items.test.ts` checks every header; nothing moves.

**A comment** says what the code guarantees and why, briefly, and cites the decision or finding behind it by a stable
ID. It does not tell the code's story: no commit, date, review round, PR or phase, nothing the code "used to" do or
"no longer" does, and no measurement of code that is gone. A measured number stays only where it justifies a constant
today. The story of a change goes in its commit message and in the matching report.

**Stable IDs.** Every ID resolves to a file and an anchor (`<a id="…">` on the row or header that defines it), through
the registry [docs/ids.ts](docs/ids.ts):

| Form | Names | Example |
| :--- | :--- | :--- |
| `R1:`, `R2:`, `R3:`, `R4:`, `R5:` and the finding's own ID | a finding of that review round | `R5:M-2`, `R1:R3-6` |
| `BD<n>:` (1 to 15) and the finding's own ID | a finding of the S74 review board's pass n (the registry [docs/ids.ts](docs/ids.ts) lists the passes) | `BD12:EMBEDDER-1`, `BD3:ISO-2` |
| `AR:`, `BR:`, `FR:`, `VR:` and the finding's own ID | a finding of the adversarial, broad and focused reviews and the verification | `BR:CB1` |
| `S<n>`, `T<n>`; `BL:` for the B, C, D and H series | a backlog item | `S76`, `BL:D1` |
| `ADR-<nnn>`, `ADR-<nnn>#<heading anchor>` | an ADR, or one of its sections | `ADR-005` |
| `LM-<n>` | a finding of the lifecycle model (research 17) | `LM-2` |
| `OR-<date>-<slug>` | a ruling of the owner's ([docs/RULINGS.md](docs/RULINGS.md)) | `OR-2026-12-06-keys` |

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
  forms cited in the code (the directories the ratchet below reads) and the docs, resolves.
- `test/unit/history-ratchet.test.ts`: per file of the code (`src/`, `test/`, `scripts/`, `tools/`, `playground/`,
  `examples/`), the comment lines that tell history and the bare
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
