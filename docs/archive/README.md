# Archive

History, not current state. The code, [ARCHITECTURE.md](../../ARCHITECTURE.md), [API.md](../API.md), the
[ADRs](../README.md#decisions) and the [backlog](../backlog/README.md) say what holds now; what is kept here
says how it came to be. Nothing in the archive is edited to match the code: a statement here may be out of date, and
git history stays the final archive. Files were moved here, never deleted.

**IDs resolve here.** A comment or a doc cites a finding or a backlog item by its stable ID (`R5:M-2`, `BR:CB1`, `BD1:ISO-1`, `S44`,
`BL:B5`; [CONTRIBUTING.md](../../CONTRIBUTING.md#code-and-docs-the-current-state)), and the registry
[ids.ts](../ids.ts) maps the ID to its file and anchor, in this folder for the reports; a backlog item is a file of [docs/backlog/](../backlog/README.md).

## Reviews

The security review reports, newest last. Each finding has an anchor, and a prefix in the registry.

| Report | Prefix | Covers |
| :--- | :--- | :--- |
| [Adversarial review](reviews/ADVERSARIAL-REVIEW-2026-10.md) | `AR:` | 21 candidates by area (policy, channels, strict mode), and the follow-up audit |
| [Broad review](reviews/BROAD-REVIEW-2026-10-14.md) | `BR:` | Four reviewers: the guest's port announcement, bounded loading, guest-realm hardening, strict mode |
| [Focused review](reviews/FOCUSED-REVIEW-2026-10-14.md) | `FR:` | Two rounds on guest writes and the follow-up's fixes |
| [Independent verification](reviews/VERIFICATION-2026-10-14.md) | `VR:` | Five verifiers of the three reviews: mutations, black box, claims and CI, decisions |
| [Review round 1](reviews/REVIEW-ROUND-1-2026-10-15.md) | `R1:` | The first round under the stopping rule |
| [Review round 2](reviews/REVIEW-ROUND-2-2026-10-15.md) | `R2:` | Lifecycle model, change audit, documented limits measured |
| [Review round 3](reviews/REVIEW-ROUND-3-2026-10-18.md) | `R3:` | Whole RPC frames, the call budget, the view's time budget |
| [Review round 4](reviews/REVIEW-ROUND-4-2026-10-18.md) | `R4:` | The worker's only way out, values read once, the view's URL budget |
| [Review round 5](reviews/REVIEW-ROUND-5-2026-10-19.md) | `R5:` | The recurring classes behind the findings |
| [S74 review board, pass 1](reviews/BOARD-PASS-1-2026-10-20.md) | `BD1:` | Six reviewers (isolation, channels, limits, docs, tests, a newcomer) and three verifiers: 4 confirmed high; the owner's decision, 2026-10-21: fix what leaks data, backlog the rest (S77 to S82) |
| [S74 review board, pass 2](reviews/BOARD-PASS-2-2026-10-21.md) | `BD2:` | Six reviewers and three verifiers on the pass 1 fixes: not clean (BD2:NEW-1, BD2:ISO-2 with BD2:NEW-2 and BD2:CHL-1 high, BD2:ISO-1 medium), so 0 of 2 clean passes; the fixes, and the class review of both passes |
| [S74 review board, pass 3](reviews/BOARD-PASS-3-2026-10-23.md) | `BD3:` | Six reviewers and two verifiers on the pass 2 fixes: not clean (BD3:CHL-1, BD3:ISO-1 and BD3:ISO-2 high, BD3:NEW-7 medium), so 0 of 2 clean passes; the fixes, and the coordinator's note on the cookie class |
| [S74 review board, pass 4](reviews/BOARD-PASS-4-2026-10-24.md) | `BD4:` | Six reviewers and five verifiers on the pass 3 fixes and the strict view's input: not clean (BD4:ISO-1, BD4:ISO-3 and BD4:CHL-2 high, BD4:DOC-2 and BD4:DOC-3 medium), so 0 of 2 clean passes; strict mode loses its cookie carriers and its policy read, and sealed mode becomes the board's scope |
| [S74 review board, pass 5](reviews/BOARD-PASS-5-2026-10-25.md) | `BD5:` | Six reviewers and three verifiers on sealed mode, the new default and the board's scope: not clean (BD5:ISO-1 high; BD5:NEW-1, BD5:LIM-1, BD5:DOC-2, BD5:DOC-3, BD5:CHL-2 and BD5:DOC-5 medium), so 0 of 2 clean passes; the library's isolation held, and the findings are where the host to app API and the docs' recipe hand over more than intended |
| [S74 review board, pass 6](reviews/BOARD-PASS-6-2026-11-07.md) | `BD6:` | Six reviewers and three verifiers on sealed mode after the pass 5 fixes: not clean (BD6:ISO-1 and BD6:ISO-2 high: the guest made the browser check the host page's policy; BD6:LIM-1, BD6:LIM-2 and BD6:CHL-3 low, with a data effect), so 0 of 2 clean passes; the findings are where the guest reached the host page's policy and where the recipe shared an element between apps. Compiled from the reviewers' and verifiers' reports |
| [S74 review board, pass 7](reviews/BOARD-PASS-7-2026-11-07.md) | `BD7:` | Six reviewers and two verifiers on sealed mode after the pass 6 fixes: not clean (BD7:LIM-1 and BD7:ISO-1 high: the host realm's parse of the app's `html` and the guest's CSS URLs made the browser report to the host page's endpoint; BD7:CHL-2 medium: a library error a host method lets through carried caller data), so 0 of 2 clean passes; the findings are where the host's own passes over guest content and the view's URL rule decided by a list of bad cases. Compiled from the reviewers' and verifiers' full findings files |
| [S74 review board, pass 8](reviews/BOARD-PASS-8-2026-11-28.md) | `BD8:` | Six reviewers and two verifiers on sealed mode at `e9bc1d6`, the served document: not clean (BD8:ISO-1 medium, with a data effect: the guest read which fields of the user's saved autofill profile hold a value, through `:autofill` turned into layout; BD8:LIM-1 high, availability: the view's Blob join of a stylesheet's file), so 0 of 2 clean passes; the findings are where the browser's own state of a control reaches guest CSS and where a platform call's cost is not linear. Compiled from the reviewers' and verifiers' findings files |
| [S74 review board, pass 9](reviews/BOARD-PASS-9-2026-11-29.md) | `BD9:` | Six reviewers on sealed mode at `f6cbe59`: not clean (BD9:CHL-1 high, with a data effect: a top-level `function String` in an escaping entry ran in the scope check's failure path and forged the worker's verdicts, so WebKit's guest read the host origin's permissions; BD9:ISO-1 and BD9:ISO-2 medium, each re-opening BD8:ISO-1's presence leak through a BOM and `@charset`, and through the renewal's new elements), so 0 of 2 clean passes; the findings are where a check's own failure path reads a global, where the browser parses another text than the admission read, and where a fix's own replacement is observable. Compiled from the reviewers' findings files |
| [S74 review board, pass 10](reviews/BOARD-PASS-10-2026-11-30.md) | `BD10:` | Reviewers on sealed mode at `567ef28`: not clean (BD10:OPEN-1, with a data effect: a top-level `var` of an entry that escapes its scope shadowed names the worker's prelude reads, so WebKit's guest read the host origin's permission grants). Four confirmed findings (BD10:OPEN-1, BD10:EMBEDDER-1, BD10:EMBEDDER-2, BD10:EGRESS-1), all fixed; 0 of 2 consecutive clean passes |
| [S74 review board, pass 11](reviews/BOARD-PASS-11-2026-12-01.md) | `BD11:` | Six fresh reviewers and the coordinator on sealed mode at `6cccabd`: isolation held, and not clean (BD11:EMBEDDER-1: the guest's focus scrolled the host page under the resting pointer; BD11:OPEN-1: a wheel scroll defeated the pointer hold of `autoResize` on WebKit). Both fixed by construction; BD11:EGRESS-2 ruled outside the threat model |
| [S74 review board, pass 12](reviews/BOARD-PASS-12-2026-12-04.md) | `BD12:` | Five fresh reviewers and a prior-work researcher on sealed mode at `8896c25`; the researcher's 117 vectors checked against the reviewers' ledgers, and the 18 nobody tried probed in a second round: isolation held, and not clean (BD12:EMBEDDER-1 and BD12:EMBEDDER-3, the user's typing scrolls the host page by what the guest chose; BD12:EMBEDDER-5, `autoResize`; BD12:EMBEDDER-6, a custom cursor over the host page on Firefox; BD12:EMBEDDER-2 and BD12:EMBEDDER-4, the host page's scroll position). Resolved by the owner's rulings of 2026-12-05 to 2026-12-12 ([RULINGS.md](../RULINGS.md)). |
| [S74 review board, pass 13](reviews/BOARD-PASS-13-2026-12-12.md) | `BD13:` | Three fresh Opus reviewers (REALM, EGRESS, EMBEDDER) on sealed mode at `4d72459`: not clean (BD13:EMBEDDER-1, a pointer or drag act alone on a guest control scrolls the host page, fixed by construction); BD13:EMBEDDER-2, browser-drawn popups past the element's edge, documented (owner, 2026-12-12); BD13:REALM-1 (availability, high by exception 1) fixed. 0 of 2 consecutive clean passes. |
| [S74 review board, pass 14](reviews/BOARD-PASS-14-2026-12-13.md) | `BD14:` | Four fresh reviewers (REALM, EGRESS, EMBEDDER on Opus; DOCS on Sonnet) on sealed mode at `a1396cb`: not clean (BD14:EMBEDDER-1, a chorded press pastes the primary selection into a guest field on Chromium, fixed by the owner's approval; BD14:EMBEDDER-2, the user's undo in a guest field reaches the host page's fields on WebKit, documented, not fixed); BD14:REALM-1, the host page's colour scheme, zoom and fullscreen, ruled not relevant and documented. 0 of 2 consecutive clean passes. |
| [S74 review board, pass 15](reviews/BOARD-PASS-15-2026-12-18.md) | `BD15:` | Four fresh reviewers (REALM, EGRESS, EMBEDDER in two halves, DOCS; all on Fable) on sealed mode at `0235965`: not clean (BD15:EMBEDDER-2, a middle click on the guest's media player pastes the primary selection into a guest field on Chromium; BD15:EGRESS-1 and BD15:EGRESS-2, one bit each). |

## Renamed test files

The reports and the history files name the test files as they were when written: named after the review that added them. They are named by subject now (the finding IDs stay in the test titles), so search the left column of this table for an old name.

| Was | Is |
| :--- | :--- |
| `test/unit/broad-review-bootstrap.test.ts` | `test/unit/guest-realm-hardening.test.ts` |
| `test/unit/broad-review.test.ts` | `test/unit/fetch-and-csp-guarantees.test.ts` |
| `test/unit/focused-review.test.ts` | `test/unit/rate-limits-and-config.test.ts` |
| `test/unit/followup-guarantees.test.ts` | `test/unit/execution-budget-and-violations.test.ts` |
| `test/unit/owner-decisions.test.ts` | `test/unit/allow-forms-and-view-writes.test.ts` |
| `test/unit/review-round-1.test.ts` | `test/unit/relay-and-rpc-budgets.test.ts` |
| `test/unit/review-round-2-lifecycle.test.ts` | `test/unit/lifecycle-edge-cases.test.ts` |
| `test/unit/review-round-2.test.ts` | `test/unit/bootstrap-capture-and-measure.test.ts` |
| `test/unit/review-round-3.test.ts` | `test/unit/rpc-bounds-and-call-limits.test.ts` |
| `test/unit/review-round-4.test.ts` | `test/unit/worker-port-and-listeners.test.ts` |
| `test/unit/review-round-5.test.ts` | `test/unit/call-settling-and-read-once.test.ts` |
| `test/unit/verification.test.ts` | `test/unit/entry-sources-and-callbacks.test.ts` |
| `test/unit/view-round-5.test.ts` | `test/unit/strict-view-budget.test.ts` |
| `test/e2e/broad-review.spec.ts` | `test/e2e/guest-realm-hardening.spec.ts` |
| `test/e2e/broad-strict.spec.ts` | `test/e2e/strict-renderer.spec.ts` |
| `test/e2e/focused-review.spec.ts` | `test/e2e/inert-files-and-smil.spec.ts` |
| `test/e2e/owner-decisions.spec.ts` | `test/e2e/allow-forms-and-view-writes.spec.ts` |
| `test/e2e/review-channels.spec.ts` | `test/e2e/channel-isolation.spec.ts` |
| `test/e2e/review-followup.spec.ts` | `test/e2e/build-failure-and-console.spec.ts` |
| `test/e2e/review-policy.spec.ts` | `test/e2e/policy-injection.spec.ts` |
| `test/e2e/review-round-1.spec.ts` | `test/e2e/relay-and-rpc-budgets.spec.ts` |
| `test/e2e/review-round-2.spec.ts` | `test/e2e/foreign-document-and-view-time.spec.ts` |
| `test/e2e/review-round-3.spec.ts` | `test/e2e/log-errors-and-call-limits.spec.ts` |
| `test/e2e/review-round-4.spec.ts` | `test/e2e/worker-port-and-view-cost.spec.ts` |
| `test/e2e/review-round-5.spec.ts` | `test/e2e/error-cost-and-queued-calls.spec.ts` |
| `test/e2e/review-strict.spec.ts` | `test/e2e/strict-entry-scope-and-links.spec.ts` |
| `test/e2e/verification.spec.ts` | `test/e2e/worker-globals-and-termination.spec.ts` |
| `test/e2e/view-round-5.spec.ts` | `test/e2e/strict-view-budget.spec.ts` |

The design's three adversarial reviews ([1](reviews/DESIGN-REVIEW-1.md), [2](reviews/DESIGN-REVIEW-2.md),
[3](reviews/DESIGN-REVIEW-3.md)) have no finding prefix in the registry: code and docs cite them as "design
review N, finding K". Their probes are in `reviews/design-review-1/`, `design-review-2/` and `design-review-3/`. Review 3's
probes run from the checkout's root on their own configs: `bunx vitest run -c docs/archive/reviews/design-review-3/vitest.config.ts`
and `bunx playwright test -c docs/archive/reviews/design-review-3/playwright.config.ts --project=chromium` (the main run
does not list them). The probes are frozen at the review's API: 7 of the 28 vitest probes fail against the current
`defineWebSandbox` signature, and they are not edited. The report's commands name `docs/design/review-3/`, where the
probes were; they are now in `docs/archive/reviews/design-review-3/`. What the design's index said about the reviews is [design/INDEX-2026-11.md](design/INDEX-2026-11.md).

## ADRs

The [ADRs](../README.md#decisions) state each decision as it stands. What they said before, and how each decision changed
(the dated amendments, review by review), is kept here, verbatim, one file per ADR. The ADR links its file in its last line.
An amendment keeps its heading, so a link to `ADR-00N-history.md#amendment-…` leads to it.

| ADR | History | Holds |
| :--- | :--- | :--- |
| [ADR-001](../ADR-001-continue-or-adopt.md) | [ADR-001-history.md](adr/ADR-001-history.md) | the original status, the correction of the prior analysis, the first hybrid-strategy table and consequences, and the amendment by the served document (ADR-010) |
| [ADR-002](../ADR-002-host-guest-broker.md) | [ADR-002-history.md](adr/ADR-002-history.md) | how the broker came to be built, and eight amendments: refusal codes, reserved methods, strict-mode renders, the channel, the announcement, byte budgets, whole frames |
| [ADR-003](../ADR-003-lifecycle-and-liveness.md) | [ADR-003-history.md](adr/ADR-003-history.md) | eight amendments: strict-mode bounds, listeners' reset or terminate, one rule per budget, the execution budget, bounded loading, the guest's check-in, the single `ready` flush |
| [ADR-004](../ADR-004-files-as-blob-urls.md) | [ADR-004-history.md](adr/ADR-004-history.md) | the Service-Worker design it replaced, the original decision and next steps, and the amendments: markup, module graph, CSS, strict mode, guest writes, load kinds, raster-image writes, and the mechanism detail moved from the ADR (markup references, module graph, CSS references, guest writes) |
| [ADR-005](../ADR-005-strict-mode.md) | [ADR-005-history.md](adr/ADR-005-history.md) | the original decision, and the amendments by review: the renderer allowlist, the worker's globals, strict as the default, the view's budgets, the switches, the end of the entry, and the served document (ADR-010), and the mechanism detail moved from the ADR (the renderer, the view's budgets, the switches) |
| [ADR-006](../ADR-006-fetch-bridge.md) | [ADR-006-history.md](adr/ADR-006-history.md) | four amendments: the platform validates the request, the method bound to its build, one refusal text, one origin parser |
| [ADR-007](../ADR-007-typed-origins.md) | [ADR-007-history.md](adr/ADR-007-history.md) | the guard-rail pipeline the template replaced, the list of what was deleted, the migration table, the strict-default amendment |
| [ADR-008](../ADR-008-sealed-mode.md) | [ADR-008-history.md](adr/ADR-008-history.md) | the amendment by the served document (ADR-010): the view's policy from a template, the host page's policy it inherited |
| [ADR-009](../ADR-009-network-modes-build-flag.md) | [ADR-009-history.md](adr/ADR-009-history.md) | the amendment by the served document (ADR-010): one hashed bootstrap per build |

## API migrations

[The three tables](api-migrations.md) that told an embed written against an earlier shape of the API what to change (one
app per element, sealed mode as the default, the served file): they were in docs/API.md while they were current.

## Backlog

The backlog's items, finished or not, are one file each in [docs/backlog/](../backlog/README.md), with the narratives
that S8, S76 and S74 carried before they were cut to their current state under `## History`. What was in the backlog's
files and is not an item is here:

- [snapshot-2026-10-19.md](backlog/snapshot-2026-10-19.md): the capability snapshot as it stood on 2026-10-19.
- [already-done.md](backlog/already-done.md): what the first backlog listed as already built, so that
  `IMPROVEMENTS.md` was not re-proposed wholesale.
- [suggested-order.md](backlog/suggested-order.md): the first backlog's milestones.
- [series-c-virtual-files.md](backlog/series-c-virtual-files.md): the lead of the C series (virtual files).

## Research

Loose notes and finished designs from before the current architecture. Most describe the Service-Worker design that
[ADR-004](../ADR-004-files-as-blob-urls.md) replaced, or compare this library with others as they were then. The
reproductions and design probes of [docs/research](../research/README.md) (01 to 34) stay where their specs run.

- [blob-delivery-probe.md](research/blob-delivery-probe.md): the measurements behind [ADR-004](../ADR-004-files-as-blob-urls.md)
  (blob-URL file delivery); the code that applies them cites its sections.
- [COMPARISON.md](research/COMPARISON.md), [COMPETITOR_ANALYSIS_2.md](research/COMPETITOR_ANALYSIS_2.md): comparisons with
  other sandbox libraries, before [ADR-001](../ADR-001-continue-or-adopt.md)'s field scan.
- [IMPROVEMENTS.md](research/IMPROVEMENTS.md): the early roadmap, replaced by the backlog.
- [ARCHITECTURE_COMPARISON.md](research/ARCHITECTURE_COMPARISON.md), [VIRTUAL_FILES_SECURITY_ANALYSIS.md](research/VIRTUAL_FILES_SECURITY_ANALYSIS.md),
  [VIRTUAL_FILES_PLAN.md](research/VIRTUAL_FILES_PLAN.md), [VFS_ARCHITECTURE.md](research/VFS_ARCHITECTURE.md),
  [RESEARCH_VFS_ACCESS.md](research/RESEARCH_VFS_ACCESS.md), [SW-verify-before-update.md](research/SW-verify-before-update.md):
  the Service-Worker virtual-files design and its analysis.
- [LOCAL_FIRST_ARCH.md](research/LOCAL_FIRST_ARCH.md), [BROWSER_COMPATIBILITY.md](research/BROWSER_COMPATIBILITY.md),
  [RESOURCE_QUOTAS.md](research/RESOURCE_QUOTAS.md), [RESEARCH_SANDBOXING.md](research/RESEARCH_SANDBOXING.md),
  [DEVTOOLS_SECURITY.md](research/DEVTOOLS_SECURITY.md): early architecture and design notes.
- [CSP_CONFIG_RATIONALE.md](research/CSP_CONFIG_RATIONALE.md): why `'unsafe-inline'` and not nonces, in the design the guest policy
  template replaced ([ADR-007](../ADR-007-typed-origins.md)).
- [CSP-Content-Security-Policy-settings.md](research/CSP-Content-Security-Policy-settings.md): general CSP background,
  superseded for this library by [ADR-007](../ADR-007-typed-origins.md).
- [Sandbox_Architecture_Decision.md](research/Sandbox_Architecture_Decision.md),
  [Virtual-Files-Security-Architecture.md](research/Virtual-Files-Security-Architecture.md): pointers left where byte-identical
  copies were removed.
