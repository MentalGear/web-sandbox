# Backlog: the history of open items

The narratives that open items of the [backlog](../../BACKLOG.md) carried before they were cut to their current state:
the S8 measurement of the first run, the S76 plan with its steps, measurements and decisions, and the S74 board's pass
narratives with the trajectory table. This is history, not current state; the backlog and the
[rulings](../../RULINGS.md) say what holds now. Each section is the text as it stood, with its relative links rebased
to this folder; the owner's standing decisions in it are entered in the rulings with their IDs. IDs such as `S74` and
`BD4:ISO-1` resolve through [ids.ts](../../ids.ts).

- [S8](#s8-history)
- [S76](#s76-history)
- [S74](#s74-history)

---

<a id="s8-history"></a>
## S8 · Pre-policy egress window

*2026-10-15*: a cooperative-mode limit. Strict mode's view document holds only the policy and the library's script
when it is parsed, and guest markup reaches it later, rendered under the policy.


*From [Research 11.4](../../research/11_meta_csp_delivery/README.md).*

**Verified**: in 1 of 5 runs a request reached the network from the transient `about:blank`
document, before the meta policy took effect. It is racy and **branch-independent** — it appeared
on the well-formed document, which takes the safest injection path. The CSP violation was still
logged, so the resource was blocked from *use*; the request itself still left, which is sufficient
for exfiltration where the URL is the payload.

**No mitigation exists under `<meta>` delivery** — the window is inherent to the mechanism. It
closes only under header delivery, where the policy arrives with the response carrying the content.
Tracked as a known limitation; see [ADR-001](../../ADR-001-continue-or-adopt.md).

---

<a id="s76-history"></a>
## S76 · Self-explaining code, generated reference docs

Heading as it stood: "S76 · Self-explaining code, generated reference docs: review the current state, before S60 (owner, 2026-10-19)".

The owner's direction: code that mostly explains itself, with strong types and comments where they are needed, and the
reference docs generated from it. A review first (reported to the owner before anything changes), against five points:
1. **Types that carry the rules.** Where an invariant can be a type, the wrong code does not compile: what is typed
   today (typed origins, the branded `RpcFrame`, the reducer's input and effect unions) and what could be (readonly
   state, branded generations, exhaustive `never` checks, option types narrower than `unknown`).
2. **TSDoc on the public surface, the reference generated from it.** Measure the coverage of `src/index.ts`'s exports.
   Evaluate api-extractor, which generates the reference and a checked-in public-API report that fails CI on an
   unreviewed change (the owner's rule that public names need approval, by construction), against TypeDoc.
3. **Data in code, docs rendered from it**, each with a doc-sync test: `CONFIG_SCHEMA`, `CHANNEL_BUDGETS` and the egress
   table do this already; list the docs that still restate code by hand (limits, reasons, events, host lines).
4. **Comments that say why, briefly.** Many comments tell a fix's history (the round, the measurement, the commit).
   Measure it, and propose a convention: the current reason plus a link to the finding or ADR, with history kept in the
   review reports and ADRs.
5. **Handwritten docs only where code cannot explain:** the threat and security model, ADRs, research, the README's
   tutorial. Which parts of API.md become generated.

Output: a report with measurements and a migration plan in PR-sized steps, for the owner. S60's clean-up applies its
outcome.

**The plan (owner, 2026-10-19).** The code and the docs state the current state only; history is archived, and reached
on demand through stable IDs. Four layers, each linking to the one below:
- **Code:** types, TSDoc and short comments. A comment says what holds now and why, plus a stable ID to the decision
  or finding (`ADR-005#…`, `R5:M-2`). Measured numbers stay only where they justify a constant today.
- **Reference:** generated. api-extractor and api-documenter for the public surface, with a checked-in API report
  that fails CI on an unreviewed public change. Tables rendered from code for config, limits, budgets, reasons and
  events.
- **Current docs:** handwritten prose, with generated regions. README, a new one-page ARCHITECTURE.md, the security
  and threat model, and ADRs that state each decision as it stands.
- **Archive:** `docs/archive/` holds review reports, finished research, done backlog items and superseded ADR text.
  Git history stays the final archive.

Steps, one PR each, merged when green:
0. **Measure.** This review, reported to the owner.
1. **Conventions and guards.** A CONTRIBUTING section on comments and docs, with the ID scheme. A link check: every ID
   resolves. A history-pattern ratchet: SHAs, "before", "at round N" and the like; the count may only go down.
2. **Generated docs.** A small `bun run docs:gen`, using the TypeScript compiler API, rewrites only
   `<!-- generated:begin … -->` regions. It renders:
   - realms and the code each runs;
   - channels and frames, from the frame and egress tables and `CHANNEL_BUDGETS`;
   - the lifecycle's states, inputs and effects from the reducer's types, and a Mermaid state diagram from exploring
     the pure `reduce`;
   - config, limits and reasons;
   - the module map.

   CI regenerates the docs and fails on any difference, so every structural change shows in its PR's diff. Handwritten
   sections declare what they describe (`<!-- describes: channel:view-port, input:frameLoad -->`), with a hash of
   those items' semantic signature only (names, types, values, transitions; never formatting). When an item changes,
   the sections that describe it fail CI until they are reviewed (`docs:gen --accept`). If the markers prove noisy,
   they are dropped without losing the rest. ARCHITECTURE.md is the first document built this way.

   **The tool is built in two parts.**
   - **A generic engine** in `tools/docgen/`, about 200 lines. It rewrites regions, checks markers against hashes, and
     runs in `--check` and `--accept` modes. It knows nothing about this repository: extractors are plugins returning
     items `{ id, signature, render }`. It stays in this repository behind that boundary, and becomes a package once a
     second project needs it. Cog, markdown-magic and embedme rewrite regions, but none flags stale prose.
   - **Extractors, each next to the code it reads.** Built in order of value:
     1. API.md's remaining tables: limits, reasons, events and their details, host log lines, error codes, capability
        lists, each mode's CSP.
     2. ARCHITECTURE.md.
     3. BACKLOG.md's status table, from the item headers.
     4. The ADR and research indexes, from each file's header.
     5. The class registry (class, chokepoint, structural test) as data. Research 18 and CONTRIBUTING render it, and a
        test checks that every class has its structural test.
     6. API.md (d): the closed list of what the cost bound leaves out.

     Measured numbers are never generated: they vary from run to run. The docs state the bound from code, the tests
     assert it, and measurements stay in test output and the archive. Prose that explains why (ADR reasoning, the
     threat model's argument, the README tutorial) gets markers only.
3. **The archive.** Move the reports and research, and compact the backlog to open items. The research reproductions
   stay runnable (Playwright's `testMatch`), and the link check keeps every link.
4. **ADRs.** Each states its current decision; its amendment trail moves to the archive, linked.
5. **Code comments, file by file**, largest first: `host.ts`, `in-sandbox-view.ts`, `in-sandbox-script.ts`, then
   `lib/`. Each comment is rewritten to the current reason plus a link, and any history worth keeping moves into the
   matching archived report. The ratchet keeps history out.
6. **The public API.** TSDoc on every export and the api-extractor report. API.md's reference parts become
   generated; its guide parts stay handwritten.

S60's remaining clean-up (stale files and branches) follows, then the review board (S74), which reviews the current
state.

**Step 3 done (2026-10-20).** The review reports, the finished research notes and the done items of this backlog are in [`docs/archive/`](../README.md); every ID resolves there through [ids.ts](../../ids.ts).

**Step 4 done (2026-10-20).** Each of the seven [ADRs](../../README.md#decisions) states its decision as it stands: the context, the decision and its reasoning, the alternatives and the consequences, with the current status in its header. The amendment trails and the first texts they replaced are in [`docs/archive/adr/`](../README.md#adrs), one file per ADR, verbatim, and each ADR links its file in its last line. Where an ADR disagreed with the code, the code won (the sizes and counts, the lifecycle reducer, the policy template, the config types).

**Step 6 done (2026-10-20).** Every export of `src/index.ts`, every member of its classes and interfaces, every parameter and every returned value has its TSDoc: behaviour, units, defaults, bounds, what refuses or throws, which event fires. `test/unit/tsdoc-coverage.test.ts` fails on a gap, reading api-extractor's doc model, which is checked in as [`etc/web-sandbox.api.json`](../../../etc/web-sandbox.api.json) beside the API report (`bun run api:update` writes both; `api:check` fails when either is stale), so the docs generator needs no build. API.md's reference parts are regions rendered from that TSDoc by `tools/docgen/extractors/api.ts`: the registration, the element's property and methods, the events with their details, the `fetchBridge` and `callLimits` option types, and the lists of exports. The guide parts stay handwritten, and a section that describes an export carries an `api:` marker. Decision D: `FetchRecord` is a union keyed by `outcome`, written out in its type alias so that the public surface gains no name; `FETCH_OUTCOMES` is the runtime list, and `record()` builds each member in an exhaustive switch.

**Step 0 done (2026-10-19), and the owner's decisions on it.** The measurement report has the counts. In short:
- 60% TSDoc coverage of the public surface;
- no exhaustive `never` check;
- ADR-005's port table has drifted by 7 frame types;
- 713 finding-ID citations, 358 of them ambiguous;
- 174 KB of done items in this backlog;
- api-extractor works on `dist/*.d.ts`, and TypeDoc cannot run here.

The owner adopted all of the report's recommendations:
- **A. The plan's amendments.**
  1. The api-extractor gate comes first.
  2. The frame table and the realms registry are written as code before ARCHITECTURE.md.
  3. Input preconditions per state are declared before the state diagram is drawn.
  4. Research 01–15 stay where they are; only loose notes are archived.
  5. The ratchet takes only the strict history patterns (SHAs, dates, rounds, named reviews, "measured at", "used to",
     "no longer").
  6. An ID registry with anchors, so that `R5:M-2` resolves.
  7. Test files named after review events are renamed by subject, and the finding IDs stay in the test titles.
  8. TSDoc is rendered into the docs only after its history has been cleaned.
- **Single source of truth, by construction: values first, types derived from them.** Anything a doc renders exists as
  a runtime value: `CONFIG_SCHEMA`, `CHANNEL_BUDGETS`, the egress table, and the new `FRAMES` table, realms registry and
  registries for limits, reasons and host lines. The types are derived from those values (`as const`, `typeof`,
  `satisfies`), so the generator imports values and needs no compiler.
  - **The reducer.** Its input and effect kinds, and which inputs may arrive in which state, are declared once as data.
    `LcInput` and `Effect` are derived from it. `reduce` asserts the preconditions, the state diagram is drawn from them,
    and the model checks against them. No unstable compiler API is used, and no TypeScript version is pinned.
  - **Public signatures** come from api-extractor's model of the compiled `.d.ts`, and its checked-in report gates them.
  - **The drift checks.** CI regenerates every region and fails on a difference. Exhaustive `never` checks and
    `satisfies` catch a value and its use disagreeing.
- **B. Measured numbers.** A doc states each bound itself, rendered from code and checked by tests. A measured figure
  may stand beside the bound as an example, with its date and engine, but is never generated and never pinned by a test.
  The pin at `worker-port-and-listeners.test.ts:492` goes.
- **C. Public names.** `StrictSandboxConfig`, `CooperativeSandboxConfig`, `WorkerSandboxConfig`, `WebSandboxEventMap`
  and `RpcLibraryCode` are exported as types. `ALLOWED_CAPABILITIES` is marked internal. `ElementBase` is hidden from the
  declaration files.
- **C, continued (owner, 2026-10-19).** `SandboxConfigOptions`, the base the three mode configs extend (the options
  every mode takes), is exported too, so the API report has no forgotten export.
- **The budgets table's cost column (owner, 2026-10-19, following B).** The column rendered from `CHANNEL_BUDGETS`
  states bounds only (a share, a cap, a constant). The measured figures move to a handwritten note under the table,
  dated and naming the engines. Done in step 2b.
- **D.** The public `FetchRecord` becomes a union keyed by `outcome`, in step 6.
- **E.** A threat-model document is written new, in the current-docs layer. Done: [THREAT-MODEL.md](../../THREAT-MODEL.md),
  in current-state wording.

---

<a id="s74-history"></a>
## S74 · A final independent adversarial review board

Heading as it stood: "S74 · A final independent adversarial review board, after every phase is done (owner, 2026-10-19)".

Once S65, the rest of S61, S76 and S60 are merged: an independent adversarial review board of the whole repository and its
docs, with reviewers from several model families (Opus, Sonnet and Haiku; S60's independent reviews are folded in). The
board is **clean** (owner, 2026-10-21) when none of a pass's confirmed findings leaks data or can manipulate it, at
any severity, a documentation gap that leads embedders into such a leak included. DoS and availability-only findings
are backlogged and do not count against a pass. Docs drift, test gaps and correctness bugs with no data effect do not
count either, and are fixed right away where that makes sense. Whether a field of the user's autofill data holds a value
is not a leak (owner, 2026-11-29); its values, and anything that reveals a value's content or length, are. The board
clears after **two consecutive clean passes**.
**Scope (owner, 2026-10-21; replaced on 2026-10-24 by sealed mode, below): strict mode first.** Strict mode at its
default configuration, with its two opt-ins (`origins` and `fetchBridge`), was the supported baseline: only findings
that reached it counted toward a clean pass.
Findings that reach only cooperative or worker mode are fixed when cheap, and otherwise documented as those modes'
limits. Findings are
fixed as before: by class, each naming its class and extending its chokepoint and structural test (CONTRIBUTING.md,
"Fixing a finding"), after the owner has seen them.
A finding whose only effect is a bounded cost to the host page that the embedder can end is at most medium, and is
documented rather than mitigated (CONTRIBUTING.md, "Availability findings").

**Pass 1 (2026-10-21, main 9141e4e)** found findings that leak data (BD1:ISO-1, BD1:NEW-1, BD1:NEW-14), so it was not
clean. **The owner's decision on it: fix only what leaks data now; every DoS or availability finding goes to
this backlog**, high ones included, rated as the verifiers confirmed them (S77 to S82; S77 and S78 are fixed). Fixed in their own batches, as
findings that leak data: the fetch bridge running in the host page's fetch environment (BD1:ISO-1, ADR-006), the
same-site origins warning (BD1:NEW-1) and `allow-pointer-lock` as a safe capability (BD1:NEW-14). The board's reports and the verifiers' verdicts are kept in
[BOARD-PASS-1-2026-10-20.md](../reviews/BOARD-PASS-1-2026-10-20.md); each item cites its findings by ID (`BD1:`).

**Pass 2 (2026-10-21, main 6d727a8)** found confirmed findings that leak or can manipulate data (BD2:NEW-1, high: a host
`base-uri` blocks the guest document's base, cooperative mode; BD2:ISO-2 with BD2:NEW-2, high: host-site and listed-origin
cookies on guest requests; BD2:CHL-1, high: a re-entrant teardown leaves a guest running after `terminate()`; BD2:ISO-1,
medium: the hashed bootstrap replayed on the host page), so it was not clean either. BD2:CHL-1 is fixed by
detach-then-release (`src/lib/environment.ts`). Its docs-only and comments-only findings were fixed in their own batch (BD2:DOC-1, BD2:DOC-2, BD2:DOC-4 to
BD2:DOC-6, BD2:CHL-2's docs, BD2:NEW-3, BD2:NEW-6, BD2:LIM-4's docs; the S82 checklist's docs items); its
availability-only findings are backlogged: BD2:CHL-2's code half in S79 (the cross-sandbox case), BD2:LIM-3 in S82
(a budget that counts a proxy: the fetch result's head is capped in characters, its size is measured in
structured-clone bytes, so a head of very many small headers can make a response the bridge read in full be refused
on its way to the guest; availability only, low). The board's reports and the verifiers' verdicts are kept in
[BOARD-PASS-2-2026-10-21.md](../reviews/BOARD-PASS-2-2026-10-21.md), with how each finding was resolved; each item
cites its findings by ID (`BD2:`).

**Pass 3 (2026-10-23, main be0a34a)** found confirmed findings that leak or can manipulate data and reach strict mode
(BD3:ISO-1 and BD3:ISO-2, high: the same-site refusal fails open when the cookie-domain probe cannot write, and takes the
host origin from `location.origin`, which is `'null'` in a `srcdoc` host; BD3:CHL-1, high: a build that waited on the
host-policy read skips the `connect-src` narrowing when the read's frame left the document; BD3:NEW-7, medium: a
documented residual, an image load to a listed cross-site origin carries its `SameSite=None` cookie on Firefox, which the
owner classifies), so it was not clean either (0 of 2). BD3:ISO-1, BD3:ISO-2 and BD3:CHL-1 are fixed by the same-site rule
without a probe (the host origin from `self.origin`; an entry sharing the host's last two labels is refused; no
`document.cookie` probe) and by a host-policy read that never answers "absent" (it fails closed). BD3:NEW-7 is fixed
after research 21 (#73): the strict view gives every element that loads `crossorigin="anonymous"` and keeps no network
URL in CSS or a poster, so no view load carries a cookie on any engine. After pass 4 (owner, 2026-10-24) strict mode
has no cookie carrier at all: its worker opens no WebSocket, and the per-origin exception `origins.withoutCors` is
removed (`STRICT_COOKIE_CARRIERS`).
BD3:LIM-1 is availability only and is backlogged as
[S83](../../BACKLOG.md#s83). Everything else, the docs, the lows and the test gaps, was fixed in a batch of its own, with BD2:DOC-3
recorded as resolved (the comment in `src/lib/frame-documents.ts` names what exists) and BD2:TST-7 as fixed (tests that
kill the `stillOurs` mutant and the fetch bridge's `FORBIDDEN_HEADER` and `MAX_HEADERS` mutants). The board's reports,
the verifiers' verdicts and the coordinator's note on the cookie class are kept in
[BOARD-PASS-3-2026-10-23.md](../reviews/BOARD-PASS-3-2026-10-23.md), with how each finding was resolved; each item
cites its findings by ID (`BD3:`).

#### Trajectory

The data findings of every round since the first review, as the coordinator counts them: a data finding is a confirmed
one that leaks or can manipulate data (the board's rule, applied to the earlier rounds afterwards), and the
"reaching the scope" column is the count of those that reach the board's scope: strict mode up to BD4, sealed mode from
BD5 (D5). Highs are as the verifiers confirmed them. There were no criticals.

| Round | Date | Data findings | Reaching the scope | High |
| :--- | :--- | ---: | ---: | ---: |
| R1 | 2026-10-15 | 1 | 0 | 0 |
| R2 | 2026-10-15 | 0 | 0 | 2 |
| R3 | 2026-10-18 | 0 | 0 | 2 |
| R4 | 2026-10-18 | 0 | 0 | 0 |
| R5 | 2026-10-19 | 0 | 0 | 1 |
| BD1 | 2026-10-21 | 3 | 2 | 4 |
| BD2 | 2026-10-21 | 5 | 3 | 3 |
| BD3 | 2026-10-23 | 5 | 4 | 4 |
| BD4 | 2026-10-24 | 5 | 5 | 3 |
| BD5 | 2026-10-25 | 10 | 10 (sealed) | 1 |
| BD6 | 2026-11-07 | 5 | 5 (sealed) | 2 |
| BD7 | 2026-11-07 | 3 | 3 (sealed) | 3 |
| BD8 | 2026-11-28 | 1 | 1 (sealed) | 1 |
| BD9 | 2026-11-29 | 3 | 3 (sealed) | 4 |
| BD10 | 2026-11-30 | 4 | 4 (sealed) | 1 |
| BD11 | 2026-12-01 | 2 | 2 (sealed) | 0 |
| BD12 | 2026-12-04 | 6 | 6 (sealed) | 0 |
| BD13 | 2026-12-12 | 1 | 1 (sealed) | 1 |

The full counts per round, the analysis and the coordinator's evaluation after each pass are in
[research 22](../../research/22_review_trajectory/README.md).

The board's passes find more data findings than the rounds did, because they cover what the rounds did not: the host
page's context, the browsers' own handling of a request, and an opt-in configuration. **The evaluation rule the
coordinator applies after every pass:** if data findings reaching strict do not fall for two passes in a row, or a pass's
data findings sit in code added by the previous pass's fixes, the approach changes before the next pass (shrink the
surface rather than patch it). After pass 3 both conditions hold: the count reaching strict rose from 2 to 3 to 4, and
BD3:ISO-1 and BD3:ISO-2 are incomplete fixes of BD2:ISO-2 and BD2:NEW-2 (the same-site rule), while BD3:CHL-1 sits in the
host-policy read of the same decisions. So the same-site rule and the policy read lose the parts that decided by a
measurement (a test cookie, `location.origin`, an absent policy) before pass 4; the coordinator's note in the archive
sets out the design that removes the class.

**Pass 4 (2026-10-24, main 46eb358)** found confirmed findings that leak or can manipulate data and reach strict mode
(BD4:ISO-1 and BD4:ISO-3, high: a host page with an opaque origin, or framed by a page of another site, keeps entries on a
site the browser sends cookies to, and on WebKit the guest's WebSocket carries Lax, Strict and host-only cookies;
BD4:CHL-2, high: a 2 s stall of the host page during the policy read caches "cannot be read" and every build keeps its
connect lists; BD4:DOC-2 and BD4:DOC-3, medium: the cost of `origins.withoutCors` was stated wrongly, since the layout
readback of #74 lets the guest read what the user's cookie shows and a redirect reaches the other listed origins), so it
was not clean either (0 of 2). Three of the five sit in the code of #71, two in `withoutCors` (#73): the evaluation rule
triggered a second time. Fixed: strict mode has no cookie carrier on any engine, no `WebSocket` and no `origins.withoutCors`
(#75); the host page's policy comes only from `hostContentSecurityPolicy`, and the read is deleted (#76, which fixes
BD4:CHL-1, BD4:ISO-2 and BD4:TST-1 too); the same-site rule refuses every entry when it cannot decide the host page's site
(an opaque origin, a framed page whose ancestors cannot be read) and counts the ancestors' sites, in cooperative and worker
mode (#78). BD4:LIM-2 is refuted after #75. The docs, the code and the test pins that remain (BD4:NEW-1 to BD4:NEW-3,
BD4:DOC-5, BD4:LIM-1, BD4:LIM-4, BD4:TST-2, BD4:TST-6, BD4:TST-7) are fixed in the batch that archives the pass. The
availability findings are backlogged: BD4:LIM-3 as [S84](../../BACKLOG.md#s84), BD4:LIM-5 as [S85](../../BACKLOG.md#s85). The board's reports, the
verifiers' verdicts and how each finding was resolved are kept in
[BOARD-PASS-4-2026-10-24.md](../reviews/BOARD-PASS-4-2026-10-24.md); each item cites its findings by ID (`BD4:`).

**After pass 4: the board's scope is sealed mode (owner, 2026-10-24; D5).** Strict mode's network stays as the two fixes
above leave it, but data findings that reach only its opt-ins (`origins`, `fetchBridge`) no longer count against a clean
pass: they are fixed or documented. Sealed mode, strict with no network at all ([research 24](../../research/24_sealed_mode/README.md),
[ADR-008](../../ADR-008-sealed-mode.md)), is the default: a config that names no `mode` is sealed, and one with no `mode` that
names `origins` or `fetchBridge` is refused with a reason that names `mode: 'strict'`. Strict mode's network options are a
second tier: a finding there is fixed or documented as a limit of those options, and does not count against the pass.

**Pass 5 (2026-10-25, main 7f227db)**, the first pass of the new scope, reviewed sealed mode at its default and with its
own opt-ins (`allowAnimations`, `allowAutoplay`, `guestWrites`, `autoResize`, `watchdogTimeout`,
`workerExecutionTimeout`, `capabilities`, `callLimits`; `scriptUnsafe` out of scope). **It was not clean** (0 of 2): 10
data findings reach sealed mode, 1 of them high (BD5:ISO-1: a sealed guest on WebKit read the host origin's permission grants
through `navigator.permissions`) and 7 medium or low ones that the verifiers confirmed (BD5:NEW-1, BD5:LIM-1, BD5:DOC-2,
BD5:DOC-3 with BD5:CHL-1, BD5:CHL-2, BD5:DOC-5, BD5:LIM-2 with BD5:DOC-1), plus 2 unverified lows (BD5:DOC-6, BD5:DOC-7).
Sealed mode's isolation held: no network on any engine under mutation testing and 172 extra constructs, no forged frame.
The findings are where the host to app API hands over more than intended and where the docs' recipe (#84) leads the
embedder into a leak, so the evaluation rule triggered in its second form. Fixed: a typed-array view crosses with its own
bytes, only the embedder's words reach the app from a failed host method, and `unexpose(names?)` (#86); the worker has no
`permissions` or `storage`, every generated source is strict-mode code, a reason never quotes the entry or the mode, and
the messages name the mode and the fix (#87); the recipe, the example and the docs, and the test pins (the pass-5 docs and
test batch that archives the pass). The availability finding BD5:LIM-3 is [S87](../../BACKLOG.md#s87). The reports, the verdicts and how
each finding was resolved are kept in [BOARD-PASS-5-2026-10-25.md](../reviews/BOARD-PASS-5-2026-10-25.md); each item
cites its findings by ID (`BD5:`).

**Pass 6 (2026-11-07, `c404689`)** reviewed sealed mode again, with the same scope, after #86, #87 and the pass-5 batch.
**It was not clean** (0 of 2): 5 data findings reach sealed mode, all verified. Two are high and are the library's own
isolation (BD6:ISO-1: a sealed guest read the host page's Content-Security-Policy text, nonce and report key included;
BD6:ISO-2: the guest made the browser POST CSP reports with URLs and text it chose to the host's `report-uri`; both on
Chromium and Firefox, one missing `INHERITED_CONTEXT` channel: the inherited policy's text and reporting endpoints), and
three are low (BD6:LIM-1 with BD6:CHL-1: the library's own refusal carried the engine's text; BD6:LIM-2 and BD6:CHL-3: the
recipe's `stop()` did not cut the first app off from the next one on an element, and a failed load left the app running).
The count fell from 10 to 5 on the same basis; the evaluation rule triggered in its second form for the three lows. No owner
decision was needed: each finding was solved by construction. Fixed: the worker never reaches a refusing check of the host
page's policy (no string run as code, so sealed mode refuses `scriptUnsafe` and has no `execute()`; an entry cannot spell
`import(`; violation events stopped and blank; the view runs no guest code; `cspPolicyText` and `cspReporting` rows) (#90);
the view's guest styles go through the CSSOM (the CSSOM fix); the library's own refusals carry fixed texts, and the lows
BD6:CHL-2, BD6:NEW-1, BD6:NEW-2 and BD6:TST-1 (#89); the recipe gives each app its own element, and the docs, the
attacker-text sink sentence and the archive (this pull request). No availability finding is new. The reports, the verdicts
and how each finding was resolved are kept in [BOARD-PASS-6-2026-11-07.md](../reviews/BOARD-PASS-6-2026-11-07.md);
each item cites its findings by ID (`BD6:`).

**Pass 7 (2026-11-07, `fbc2587`)** reviewed sealed mode again, with the same scope, after #89, #90 and the CSSOM fix of
#93. **It was not clean** (0 of 2): 3 data findings reach sealed mode, all verified, down from 5. Two are high
(BD7:LIM-1: on Chromium the library parsed the app's config `html` with the host realm's `DOMParser`, so the browser
checked the guest's styles and `<base>` against the host page's policy and reported the guest's CSS samples and an
absolute `<base>` URL to the host's endpoint; BD7:ISO-1: on Chromium and Firefox guest CSS kept every URL that was not a
server URL, so a `data:`, custom or unminted `blob:` URL made the browser report to the host's endpoint with a scheme the
guest chose, and the documented remedy does not close it) and one is medium (BD7:CHL-2: a library error that a host method
lets propagate crossed with a message that holds the caller's path, a method name or another app's text, on all three
engines). Also confirmed: BD7:LIM-2 (high, availability: the entry's `import(` scan is quadratic, a 128 KiB entry holds
the host thread for 12 s) and BD7:ISO-3 (low: picture-in-picture in the sealed view on Chromium); the other findings are
low or have no verdict (BD7:LIM-3 medium, availability; BD7:LIM-4, LIM-5, ISO-2 with CHL-1, DOC-1 to DOC-3, TST-1, TST-2,
NEW-1, NEW-2). The count fell for the second time (10, 5, 3); the evaluation rule triggered in its second form for CHL-2
and for LIM-2, LIM-4 and LIM-5. No owner decision was needed for any finding: each is solved by construction, in four
fixes. The host-realm passes fix (#94; BD7:LIM-1, LIM-2, LIM-3, ISO-2 with CHL-1, TST-2): no HTML parser in the host realm on a
strict or sealed build, one registry of the host's passes over guest content, each pure and linear with a scaling test,
every standalone `import` token in an entry refused, and `html` capped. The crossing-texts fix (#94; BD7:CHL-2, NEW-2): a
library error crosses as its code's fixed text, from one table, made by one factory. The URL-rule fix (#95; BD7:ISO-1, ISO-3,
LIM-4, LIM-5): one keep-predicate for markup and CSS, only URLs the view minted (a fragment only in an SVG reference), and
`disablepictureinpicture` and `disableremoteplayback` forced. The docs fix (#94; BD7:DOC-1 to DOC-3, NEW-1, TST-1). The
subtraction inventory before pass 8 found about 190 lines of internal removals (the host and worker ones are in #95); the
large ones would remove public features outside the board's scope, a question for the owner. BD7:LIM-2 and BD7:LIM-3 are availability
findings that the board's rule would backlog, and are fixed with the host-realm passes fix. The reports, the verdicts and
how each finding was resolved are kept in [BOARD-PASS-7-2026-11-07.md](../reviews/BOARD-PASS-7-2026-11-07.md); each
item cites its findings by ID (`BD7:`). The coordinator's evaluation is in
[research 22](../../research/22_review_trajectory/README.md#evaluations): the architecture has held since sealed mode while
`src/` grew by 38%. The owner's answers (2026-11-07, [research 24](../../research/24_sealed_mode/README.md) D8 and D9): sealed
mode switches to served documents now; cooperative mode, worker mode and strict mode's network options stay, behind a
build flag that is off by default. D9 is built ([ADR-009](../../ADR-009-network-modes-build-flag.md)): the default build is
sealed mode alone. D8 is being built as the design in [docs/design/](../../design/README.md) has it, with what an element
and an app hand over ahead of it: [its build order](../../design/05-build-order.md) says row by row what is built.

**Pass 8 (2026-11-28, `e9bc1d6`)** reviewed sealed mode again (same scope), in the default build, after D8: two of pass
7's three data findings came from the host page's policy reaching a `srcdoc` document, which a served document does not
inherit ([research 27](../../research/27_served_document_headerless/README.md) measured it with no response headers). The suite
runs on Chromium 159, Firefox 159 and WebKit 27.2 ([S88](../backlog/BACKLOG-done.md#s88)). Not clean: [BD8:ISO-1](../reviews/BOARD-PASS-8-2026-11-28.md#bd8-iso-1)
(which fields of the user's autofill profile hold a value). **Pass 9 (2026-11-29, `f6cbe59`)** was not clean either:
[BD9:CHL-1](../reviews/BOARD-PASS-9-2026-11-29.md#bd9-chl-1) (high: an escaping entry's top-level function ran
before the worker's checks), BD9:ISO-1 and BD9:ISO-2 (BD8:ISO-1's presence again). **The owner's decision of 2026-11-29:**
whether a field of the user's autofill data holds a value is not a leak (CONTRIBUTING, the board's rule), so the
defences that guarded presence alone are removed ([research 22](../../research/22_review_trajectory/README.md) has the analysis
that found them a local minimum). **Pass 10 (2026-11-30, `567ef28`)**, four fresh reviewers, one of them on an open brief
with no focus: not clean ([report](../reviews/BOARD-PASS-10-2026-11-30.md)): BD10:OPEN-1 (a top-level `var` of an
escaping entry, in BD9:CHL-1's scope check), BD10:EGRESS-1 (`autoResize` moved host content under the pointer),
BD10:EMBEDDER-1 and BD10:EMBEDDER-2 (a middle-click paste and a host drag reached the guest). All are fixed (#99). The
owner rates a permission's state and the user's own drop low (2026-11-30). Research 22's evaluation rule triggered in
both forms. **Pass 11 (2026-12-01, `6cccabd`)**, at the owner's request, six fresh reviewers (one on an open brief, one
added for live probes of the host realm's protocol) and the coordinator on the code pass 10's fixes added: not clean
([report](../reviews/BOARD-PASS-11-2026-12-01.md)). Sealed mode's isolation held (no request, no read of the host page, no port, no
forged frame); two findings count, both effects on the host page's layout and scroll position: BD11:EMBEDDER-1 (medium,
at the default configuration: the guest's focus scrolls the host page under the resting pointer, and the user's click
lands on a control of the host page's) and BD11:OPEN-1 (medium, `autoResize`, WebKit: a wheel scroll defeats pass 10's
pointer hold). BD11:EGRESS-2 (low, `autoResize`: the height is a channel to another site's frame on the page) is outside
the threat model by the owner's ruling of 2026-12-01 (a frame of another site that cooperates with the guest), and
THREAT-MODEL states it. The owner's scope for the pass left out yes/no signals about the user's data and what the user
moves into the sandbox by their own act. **Both counted findings are fixed**, each by a construction the owner approved
(2026-12-01): in the view, focus moves to an element that is not under the user's pointer only through one function that
never scrolls an ancestor (`preventScroll` and the view's own reveal, `novalidate` on every form, a label's activation
done by the view; the row `INHERITED_CONTEXT.scrollPosition`), and within one environment the auto height never
decreases, so no report moves the host page's content up under a pointer over the sandbox. The second replaces a check
that predicted the pointer from the host page's events with a property that needs none; its cost is that shorter content
leaves empty space until `reset()`. BD11:CHANNEL2-1 (availability) is [S108](../../BACKLOG.md#s108).
**Pass 12 (2026-12-04, `8896c25`)**, at the owner's request, with a prior-work researcher: five fresh reviewers (one on
an open brief) and a member that collected 117 attack vectors from published prior work without reading the repository;
the coordinator matched the list against the reviewers' ledgers and gave the 18 vectors nobody had probed to the closest
reviewer for a second round: not clean ([report](../reviews/BOARD-PASS-12-2026-12-04.md)). Sealed mode's isolation
held again (no request, no read of the host page, no port, no forged frame, no string run as code; the served file framed
by another site runs nothing). Six findings count, all effects on the user's interaction with the host page, each
reproduced by the coordinator: BD12:EMBEDDER-1 and BD12:EMBEDDER-3 (medium, at the default configuration: the guest moves
the focused field, by a message or by a `:focus` rule alone, and the user's next key scrolls the host page by what the
guest chose; BD11:EMBEDDER-1's harm by the browser's reveal of the caret), BD12:EMBEDDER-5 (medium, `autoResize`: a growth
timed past the pointer hold from the leave the guest observes), BD12:EMBEDDER-6 (medium, Firefox: a registered image as a
128 × 128 cursor is drawn over the host page), and BD12:EMBEDDER-2 and BD12:EMBEDDER-4 (low: `loading="lazy"` and
`content-visibility: auto` tell the guest where the host page is scrolled; for the owner to classify, since a plain frame
learns the same). The owner decided each on 2026-12-05 (CONTRIBUTING.md, "The review board's rule"): BD12:EMBEDDER-2 and BD12:EMBEDDER-4
are the frame's own knowledge; BD12:EMBEDDER-5 is a stated limit of the `autoResize` opt-in, whose docs warn and point
to an overlay for confirmations; and BD12:EMBEDDER-6 is documented with its 128 px bound. BD12:EMBEDDER-1 with
BD12:EMBEDDER-3 are a stated limit by the owner's ruling of 2026-12-06: a user's key in a field of the sandbox scrolls the
host page to that field's caret, as in any frame, by an amount the guest chooses within the element's box (the
`scrollPosition` row's residual `userKeys`), documented with the embedder's measures; the reveal check at the view's keys
was removed, since a guest builds its residual (a rule that moves the caret inside an unmoved field) with one extra rule.
A scroll of the host page with no act of the user's stays closed (BD11:EMBEDDER-1). Of the five with no data effect, BD12:EGRESS-1 and BD12:OPEN-2 are fixed; BD12:OPEN-1 is
a stated limit of WebKit's and BD12:OPEN-3 is documented (`3688cd5`); BD12:REALM-1 is closed by construction in strict,
sealed and worker mode (`ce699ca`), and in cooperative mode it is a documented limit (owner, 2026-12-12).

Pass 13 ([report](../reviews/BOARD-PASS-13-2026-12-12.md), 2026-12-12, on `4d72459`, three members) is not clean:
BD13:EMBEDDER-1 counts (a pointer or drag act alone on a guest control scrolls the host page, on all three engines,
reproduced by the coordinator) and is fixed by construction (`d822177`): every focus of the view is its own, without a
scroll, the user's press included. What no call of the view can prevent, a press on Chromium's date and time inputs and
on a customizable select, whose picker opens, and Firefox's drop of the guest's own text into a field, is documented
under [`OR-2026-12-12-unpreventable-reveal`](../../RULINGS.md#or-2026-12-12-unpreventable-reveal): the guest keeps those controls, the view focuses none of them itself, and the
reveal is the `scrollPosition` row's residual `unpreventableReveal` (`a581bda`, `4215408`); a picker or a fixed-position
field is revealed past the element's box, as far as the host page scrolls ([S111](../../BACKLOG.md#s111), [`OR-2026-12-12-fixed-picker`](../../RULINGS.md#or-2026-12-12-fixed-picker)). BD13:EMBEDDER-2 (browser-drawn popups of guest controls past the element's edge, a
tooltip on hover alone) is documented, not handled (owner, 2026-12-12); BD13:REALM-1 (high by exception 1, no data effect, `c63dedf`) and
BD13:EGRESS-1 (low, `657de64`) are fixed. The board stands at **0 of 2 consecutive clean passes**.
