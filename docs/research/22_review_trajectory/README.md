# 22. Review trajectory: is the finding curve bending?

Every review round since 2026-10-14, counted by what each finding could do, and the coordinator's evaluation of the
approach after each board pass. The data is [`rounds.json`](rounds.json) (one object per round, with the basis of every
count); the capabilities removed because of a finding are in [`clipped-capabilities.md`](clipped-capabilities.md). The
board's rule and its passes are backlog [S74](../../BACKLOG.md#s74); the reports are in
[the archive](../../archive/reviews/).

**How the counts are made.**
- A *data* finding leaks or can manipulate data, credentials or host state across the policy (the board's rule of
  2026-10-21, applied to the earlier rounds from their finding text). *Availability* findings cost time or memory only.
  *No data effect* covers docs, tests and correctness.
- *Reaching the scope* counts the data findings that reach the board's scope. Up to BD4 that is strict mode at its default
  configuration or with `origins` or `fetchBridge`. Strict mode became the default on 2026-10-15 (S48), so the four rounds
  before it have no such count. **From BD5 the scope is sealed mode** (the default since 2026-10-25, `OR-2026-10-24-board-scope`,
  [research 24](../24_sealed_mode/README.md)): the BD5 value counts the data findings that reach sealed mode, with its own
  opt-ins, and a finding that reaches only strict's network opt-ins is not counted. The two populations are not the same
  (sealed has no network and a recipe of its own), so the BD5 value does not continue the strict series.
- The board passes (BD1 to BD12) had verifiers (BD9: a test that fails against the subject, for each data finding; BD10 to
  BD12: the coordinator's reproduction of each finding) and
  added a docs reviewer, a test reviewer and a newcomer, so their low counts are higher and not comparable with R1 to R5. AR and BR used split ratings; the first-listed half is counted.

## The rounds

| Round | Date | Commit | Reviewers | High | Medium | Low | Data | Availability | No data effect | Data reaching the scope |
| :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| AR, adversarial review | 2026-10-14 | `ca2110c` | 3 | 0 | 5 | 12 | 6 | 2 | 15 | n/a |
| FR, focused review | 2026-10-14 | `affe25e` | not stated | 1 | 2 | 3 | 2 | 2 | 8 | n/a |
| BR, broad review | 2026-10-14 | `12d7924` | 4 | 2 | 6 | 7 | 13 | 3 | 9 | n/a |
| VR, verification | 2026-10-14 | `8421d70` | 5 | 1 | 1 | 1 | 5 | 0 | 10 | n/a |
| R1 | 2026-10-15 | `5ede7ba` | 4 | 0 | 9 | 15 | 1 | 4 | 27 | 0 |
| R2 | 2026-10-15 | `31b8f0d` | 3 | 2 | 8 | 11 | 0 | 6 | 21 | 0 |
| R3 | 2026-10-18 | `16c545b` | 3 | 2 | 6 | 4 | 0 | 7 | 11 | 0 |
| R4 | 2026-10-18 | `c7672bb` | 3 | 0 | 5 | 7 | 0 | 5 | 15 | 0 |
| R5 | 2026-10-19 | `60814b5` | 3 | 1 | 6 | 7 | 0 | 6 | 10 | 0 |
| BD1, board pass 1 | 2026-10-21 | `9141e4e` | 6 + 3 verifiers | 4 | 5 | 43 | 3 | 5 | 45 | 2 |
| BD2, board pass 2 | 2026-10-21 | `6d727a8` | 6 + 3 verifiers | 3 | 9 | 17 | 5 | 2 | 22 | 3 |
| BD3, board pass 3 | 2026-10-23 | `be0a34a` | 6 + 2 verifiers | 4 | 6 | 28 | 5 | 1 | 32 | 4 |
| BD4, board pass 4 | 2026-10-24 | `46eb358` | 6 + 5 verifiers | 3 | 7 | 14 | 5 | 3 | 16 | 5 (strict) |
| BD5, board pass 5 | 2026-10-25 | `7f227db` | 6 + 3 verifiers | 1 | 7 | 16 | 10 | 1 | 13 | 10 (sealed) |
| BD6, board pass 6 | 2026-11-07 | `c404689` | 6 + 3 verifiers | 2 | 0 | 11 | 5 | 0 | 8 | 5 (sealed) |
| BD7, board pass 7 | 2026-11-07 | `fbc2587` | 6 + 2 verifiers | 3 | 2 | 11 | 3 | 2 | 11 | 3 (sealed) |
| BD8, board pass 8 | 2026-11-28 | `e9bc1d6` | 6 + 2 verifiers | 1 | 5 | 20 | 1 | 4 | 21 | 1 (sealed) |
| BD9, board pass 9 | 2026-11-29 | `f6cbe59` | 6 (3 findings verified by a test) | 4 | 3 | 17 | 3 | 4 | 17 | 3 (sealed) |
| BD10, board pass 10 | 2026-11-30 | `567ef28` | 4 (one on an open brief; every finding reproduced) | 1 | 2 | 6 | 4 | 0 | 5 | 4 (sealed) |
| BD11, board pass 11 | 2026-12-01 | `6cccabd` | 6 (one on an open brief; every finding reproduced) | 0 | 3 | 3 | 2 | 1 | 3 | 2 (sealed) |
| BD12, board pass 12 | 2026-12-04 | `8896c25` | 5 and a prior-work researcher (one on an open brief; every counted finding reproduced) | 0 | 4 | 7 | 6 | 0 | 5 | 6 (sealed) |
| BD13, board pass 13 | 2026-12-12 | `4d72459` | 3 (capped by the owner; one on a limited budget; the counted finding reproduced) | 1 | 1 | 2 | 1 | 1 | 1 | 1 (sealed; 1 more for the owner to rule) |

There was no critical finding in any round.

*Reaching the scope* for BD4 counts the five confirmed data findings: ISO-1, ISO-3, CHL-2, DOC-2 and DOC-3. Each was reproduced
by its reviewer and by a verifier on the three engines, and each needs an opt-in (`origins.connect` or
`origins.withoutCors`). CHL-1 (confirmed, medium) is not counted: no destination is reached that the guest could not reach
already, so it is a uniformity failure, not a leak; NEW-2 (a docs example whose sink is the embedder's code) has no
reproduction. Counted as data, they would make 7. The BD4 row has its duplicates (DOC-1, DOC-4) and its refuted finding
(LIM-2) taken out: 27 findings as filed, 24 after the verdicts.

*Reaching the scope* for BD5 counts the data findings that reach sealed mode: ISO-1, NEW-1, LIM-1, LIM-2 (with DOC-1),
DOC-2, DOC-3 (with CHL-1), CHL-2 and DOC-5 are confirmed (8), and DOC-6 and DOC-7 are the DOC reviewer's low docs gaps,
labelled data and unverified (2). Counting only the confirmed ones gives 8. None needs `origins` or `fetchBridge`. NEW-2
(a docs example that lost saves) and CHL-3 (a V8 stack hook, no data) are not counted. The BD5 row has its duplicate
(DOC-4) and its merges (CHL-1 into DOC-3, DOC-1 into LIM-2) taken out: 27 findings as filed, 24 after the verdicts. The
chart's BD5 bar is on the sealed basis.

*Reaching the scope* for BD6 counts the five confirmed data findings that reach sealed mode, all verified: ISO-1, ISO-2,
LIM-1 (with CHL-1), LIM-2 and CHL-3. None needs `origins` or `fetchBridge`. The other eight (CHL-2, DOC-1, DOC-2 with
CHL-4, DOC-3, DOC-4, TST-1, NEW-1, NEW-2) have no data effect. The BD6 row has its merges (CHL-1 into LIM-1, CHL-4 into
DOC-2) taken out: 15 findings as filed, 13 after the verdicts. BD6 is on the same sealed basis as BD5, so the two bars
compare.

*Reaching the scope* for BD7 counts the three confirmed data findings that reach sealed mode, all verified: LIM-1, ISO-1
and CHL-2. None needs `origins` or `fetchBridge`. The two availability findings (LIM-2, LIM-3) and the eleven findings
with no data effect (ISO-2 with CHL-1, ISO-3, LIM-4, LIM-5, DOC-1 to DOC-3, TST-1, TST-2, NEW-1, NEW-2) are not counted.
The BD7 row has its merge (CHL-1 into ISO-2) taken out: 17 findings as filed, 16 after the verdicts, with the verdicts'
ratings (ISO-1 raised from medium to high, CHL-2 from low to medium). BD7 is on the same sealed basis as BD5 and BD6, so
the three bars compare.

*Reaching the scope* for BD8 counts the one confirmed data finding that reaches sealed mode, verified: ISO-1. It needs
neither `origins` nor `fetchBridge`. The four availability findings (LIM-1 to LIM-4) and the twenty-one with no data
effect (CHL-1, which the verifier classed not data, CHL-2, CHL-3, LIM-5, DOC-1 to DOC-5, TST-1 to TST-8, NEW-1 to NEW-4)
are not counted. The BD8 row is on the report's summary: 26 findings (NEW-5 is a probe error of the reviewer's), LIM-3
counted medium though the report rates it high if its projection holds, TST-2 counted low as the summary does.

*Reaching the scope* for BD9 counts the three confirmed data findings that reach sealed mode, each verified by a test
that fails against `f6cbe59`: CHL-1, ISO-1 and ISO-2. None needs `origins` or `fetchBridge`. The four availability
findings (LIM-1 to LIM-3, high under exception 1, and LIM-5) and the seventeen with no data effect (CHL-2, ISO-3, LIM-4,
DOC-1 to DOC-6, TST-1 to TST-5, NEW-1 to NEW-3) are not counted. NEW-1, which its reviewer rated DATA, is counted as docs,
as the report classes it: the residual it names is the owner's decision of 2026-11-29. The BD9 row is on the reviewers'
ratings, with no verifier changes. BD8 and BD9 are on the same sealed basis as BD5 to BD7, so the five bars compare.

*Reaching the scope* for BD10 counts four confirmed findings that reach sealed mode, each reproduced by the coordinator on
the engines the report names: OPEN-1, EMBEDDER-1 and EMBEDDER-2 leak, and EGRESS-1 manipulates (with the opt-in
`autoResize`). None needs `origins` or `fetchBridge`. The five with no data effect (EMBEDDER-4, REALM-1 to REALM-3 and
EGRESS-2, a suspicion) are not counted. The pass has four reviewers, not six: no docs, test or newcomer reviewer, so its
low count is not comparable with BD5 to BD9's. The BD10 row is on the report's summary.

*Reaching the scope* for BD11 counts two confirmed findings that reach sealed mode, each reproduced by the coordinator:
EMBEDDER-1 (at the default configuration) and OPEN-1 (with the opt-in `autoResize`, WebKit) manipulate the user's act on
the host page. EGRESS-2 (with `autoResize`, a channel to another site's frame on the page) is outside the threat model by
the owner's ruling of 2026-12-01 and is counted with the docs findings. CHANNEL2-1 is availability; CHANNEL2-2 and REALM-1
have no data effect. The owner's scope for the pass left out yes/no signals about the user's data
and what the user moves into the sandbox by their own act. BD8 to BD10 counted findings of those kinds (BD8:ISO-1,
BD9:ISO-1 and ISO-2, BD10:OPEN-1, BD10:EMBEDDER-2), so the BD11 bar is on a narrower basis than theirs.

*Reaching the scope* for BD12 counts six confirmed findings that reach sealed mode, each reproduced by the coordinator:
EMBEDDER-1, EMBEDDER-3, EMBEDDER-5 (with `autoResize`) and EMBEDDER-6 (Firefox) manipulate the user's act on the host
page, and EMBEDDER-2 and EMBEDDER-4 tell the guest where the host page is scrolled (low; a plain frame learns the same,
so they are for the owner to classify: without them the bar is 4). They are three classes: the browser's reveal of the
focused element, the element's height under `autoResize`, and what the guest's CSS draws or loads by the host page's
viewport. The five with no data effect (REALM-1, OPEN-1 to OPEN-3, EGRESS-1) are not counted. The pass's basis is wider
than BD11's in one way: a prior-work list of 117 vectors was checked against the reviewers' ledgers and the 18 nobody had
probed were tried in a second round, which found three of the six.

```mermaid
xychart-beta
    title "Data findings reaching the board's scope, per round (strict up to BD4, sealed from BD5)"
    x-axis [R1, R2, R3, R4, R5, BD1, BD2, BD3, BD4, BD5, BD6, BD7, BD8, BD9, BD10, BD11, BD12]
    y-axis "findings" 0 --> 11
    bar [0, 0, 0, 0, 0, 2, 3, 4, 5, 10, 5, 3, 1, 3, 4, 2, 6]
```

## What the curve says

**The rise is method first.** Data findings fell to zero across R2 to R5, which probed the library through the test
harness page, where the host page is plain. The board passes added a realistic host page (a strict CSP, Trusted Types,
cookies on sibling subdomains, consent scripts, frames) and a newcomer who embeds from the docs alone. Every data finding
since then is about the host page's context reaching the sandbox (classes A and E of
[research 18](../18_finding_classes/README.md)): its CSP, its base URL and its cookies.

**Then fix-induced.** The three confirmed highs of BD3 are in code written to fix BD2:

| Finding | Code | Added | What that code did |
| :--- | :--- | :--- | :--- |
| BD3:CHL-1 | `src/lib/host-csp.ts` | 2026-10-23 | Read the host page's `connect-src` with a decoy request; a moved element left the read without an answer, and the build kept every listed origin. |
| BD3:ISO-1 | `src/lib/host-site.ts` | 2026-10-22 | Learned the host's registrable domain by writing a test cookie; a host that holds back cookie writes made it guess, and the guess admitted siblings. |
| BD3:ISO-2 | the same-site decision in `src/host.ts` | 2026-10-22 | Took the host origin from `location`, which reads `'null'` in a same-origin `srcdoc`, so nothing counted as same-site. |

Each of them predicted something the browser decides (which policy applies, which cookies a request carries) from host
page state the library cannot verify, and admitted the origin when the prediction failed. A realistic-host review finds
the edges of every such predictor, and a patch on an edge adds more prediction code. The data count reaching strict went
2, 3, 4 while the core (the worker, the request gate, the view's allowlists, the environment check, the fetch bridge)
was found sound by every reviewer of BD2 and BD3.

**The response (2026-10-24).** Replace a prediction with a rule that reads only what the browser guarantees and refuses
when it cannot decide, and delete the predictor: the host page's site from `self.origin` by one rule that can only
over-refuse, and a host-policy read that never answers "absent" (both in #71). Cookies on the strict view's loads go the
same way: the renderer forces `crossorigin="anonymous"`, so the browser omits them
([research 21](../21_crossorigin_loads/README.md)).

**Pass 4 found the response incomplete, and in the same places.** The count reaching strict rose to 5, and the three
highs sit in #71's code and its neighbours:

| Finding | Code | Added | What that code did |
| :--- | :--- | :--- | :--- |
| BD4:ISO-1, BD4:ISO-3 | `src/lib/host-site.ts` | #71 | Decided the host page's site from the realm's `self.origin`. An opaque origin meant "no site", so every entry was kept; and the browser decides a request's site from the top-level document (WebKit) or an ancestor, so a host page framed by another site, or sandboxed, kept entries on a site that WebKit sends Lax and Strict cookies to. |
| BD4:CHL-2 | `src/lib/host-csp.ts` | #71 | Read the host page's `connect-src` through a decoy within 2 s and cached "cannot be read" for the page; a stall of the host's thread made every later build keep its connect lists. |
| BD4:DOC-2, BD4:DOC-3 | `origins.withoutCors` | #73 | A per-origin exception to the forced `crossorigin`. It was approved while the guest could not read a load's result; the readback of #74 made it a credentialed read, and a redirect or an imported sheet carried the cookie to the other listed origins. |

The pattern is the one of pass 3: a prediction of a browser decision (which site, which policy, which cookie) from state
the library cannot verify, plus an exception to a construction that held. This time the response removes the predictors
instead of correcting them (2026-10-24): strict mode has no cookie carrier, no `WebSocket` and no `origins.withoutCors`
(#75); the host page's policy comes only from `hostContentSecurityPolicy` and the read is deleted (#76); the same-site rule
refuses whenever it cannot decide, and counts every ancestor's site (#78). And the board's scope changes: sealed mode, strict
with no network, becomes the default and the scope (`OR-2026-10-24-board-scope`, [research 24](../24_sealed_mode/README.md)), so a network opt-in
of strict is no longer where a clean pass is decided.

**Pass 5 found the library's isolation sound and the hand-over wide.** The scope changed to sealed mode, and the bar for
BD5 is on that basis (10, of which 8 verified). The one finding in the isolation itself is ISO-1: a sealed guest on WebKit
read the host origin's permission grants through `navigator.permissions`, an allowlisted member of the worker whose answer
depends on the host's origin. Everything else is where the host and the app exchange values, or where the docs tell the
embedder what to do with them:

| Finding | Code or text | Added | What it did |
| :--- | :--- | :--- | :--- |
| BD5:NEW-1, BD5:DOC-3 (with CHL-1), BD5:CHL-2, BD5:DOC-5, BD5:DOC-6, BD5:DOC-7 | the sealed-app recipe and `examples/sealed-app` | #84 | The `openExternal` guard admitted any path and query of a listed origin; the example saved every app's bundle under one key and an exposed method outlived its app; the docs said nothing about an object URL of the app's bytes, told the embedder to run the app's WebAssembly in the page, and left the commit of validated writes and the meaning of a type open. |
| BD5:LIM-1, BD5:LIM-2 (with DOC-1) | `src/lib/rpc.ts`, the broker | earlier rounds | A typed-array view crossed with its whole buffer, and a failed host method's engine text crossed to the app: what crosses was not what the API showed. |
| BD5:DOC-2 | the `terminated` reasons | earlier rounds | The reason quoted the entry and the mode, which an embedder may take from the app's bundle. |

Six of the ten sit in the recipe and example that the previous round added, so the evaluation rule triggered in its second
form (a pass's data findings sit in code that the previous round added). The class moved from "the library predicts
host-page state" (A and E, passes 1 to 4) to "the host to app API hands over more than intended" (P, and docs gaps at the
API's output boundary). The response is by construction where the library could do it: a view crosses with its own bytes
and only the embedder's words reach the app from a failed host method (#86), `unexpose()` removes a method (#86), the
worker has no `permissions` or `storage`, every generated source is strict-mode code and a reason never quotes a
configured value (#87); and in the docs where only the embedder can (the pass-5 docs and test batch): links by key,
state per app, one element per app, no URL from the app's bytes, and why the app's WebAssembly never runs in the page.

**Pass 6: the count fell, with one new channel and two returning classes.** On the same sealed basis the count went from 10
to 5, and the two highs are the first findings in sealed mode's isolation since BD5:ISO-1. They are one channel that
`INHERITED_CONTEXT` had no row for: a sandbox's frames and workers inherit the host page's whole policy list, and every
refusing check of it reports the policy's text to the guest (`originalPolicy`, the engine's `EvalError` text) and the
guest's strings and URLs to the host's `report-uri`. That is class A again, as a whole channel and not an instance, and it
is not fix-induced. The other three sit where earlier fixes left a gap:

| Finding | Code | Added | What that code did |
| :--- | :--- | :--- | :--- |
| BD6:LIM-1 (with CHL-1) | `src/lib/rpc.ts`, `request()` and `handlerErrorText` | #86 | The pass-5 rule "only the embedder's words cross" counted the library's own refusal of an argument it could not copy as the embedder's, because it was a plain host `Error` that carried the engine's text. |
| BD6:LIM-2, BD6:CHL-3 | `examples/sealed-app/host.js` and its docs | #88 | One element for several apps, with a `stop()` that cleared the methods and files and not the pending writes or the handles a host method holds; a failed load returned no `stop()`. |

The response is by construction. The worker never reaches a refusing check (the library's `EvalError` replaces the
platform's before the entry runs, an entry cannot spell `import(`, sealed mode refuses `scriptUnsafe` and so has no
`execute()`, violation events are stopped after the relay and read blank, the view runs no guest code), and the view's
guest styles go through the CSSOM, where no `style-src` applies (#90 and the CSSOM fix); the library's own refusals have
fixed texts, and a `WeakSet` of the errors it made is what a handler forwards (#89); and an element is one app's for its
life, which the recipe builds in (this pull request). Two rows are added to the clipped-capabilities list: sealed mode's
`execute()` and `scriptUnsafe`, and `import()` in an entry.

**Pass 6: the drift check, and class A closed by enumeration.** Pass 6's two highs (BD6:ISO-1, BD6:ISO-2: the host page's
policy text and report endpoints, reached from the sealed worker through `eval`, `import()` and the violation event) are
class A again, after BD5:ISO-1 (permission state) in pass 5 and the host-adaptation findings of pass 4: each time through a
channel the `INHERITED_CONTEXT` list did not have yet, and each fix added a row. That is the drift the project's rule names
(the same class of problem coming back after each fix), so the response did not stop at the rows: the inherited context is
a list of bad cases, and the classes that closed were closed by a list of allowed ones with a test that enumerates the
domain ([research 18](../18_finding_classes/README.md#class-a-closed-by-enumeration)). In sealed mode the domain is
finite: the worker's allowlist and the renderer's. `SEALED_REACH` classifies every name of both against every row, the
unit test keeps a new name or a new row from shipping unclassified, and the e2e sweep calls every member of every kept
global on the realistic host on three engines. The enumeration found two things no pass had, and both were closed by
construction: a row the list lacked (the host page's secure context, which Firefox's and WebKit's sealed worker followed,
one bit; the worker now keeps nothing only a secure context has and reads `isSecureContext` as false, Chromium's surface on
every engine, and the comparison of the two kinds of host page fails on any difference) and a name it called neutralised
that was not (a refused `XMLHttpRequest` that a throwing `open()` left sendable, which Chromium reported to the page's
endpoint; closed in the request gate). Deconstructed to the root, neither needed the owner: the first is one surface for
every engine and host page, the second a state the gate cannot reach.

**Pass 7: the count fell again, and the findings sit at the edges of the enumeration.** On the same sealed basis the count
went from 5 to 3. The enumeration of pass 6 did what it was built for: the ISO reviewer's re-read of the worker's allowlist,
the code-from-string refusal and the request gate found nothing, and no reviewer forged a frame or reached the network from
a newcomer's app. The three data findings are where the enumeration's domain ended:

| Finding | Code | Added | What that code did |
| :--- | :--- | :--- | :--- |
| BD7:LIM-1 | `src/host.ts`, `_warnAboutStrictHtml` and `parseInert` | the strict-mode warning | Parsed the app's config `html` with the host realm's `DOMParser`, so the browser checked the guest's styles and `<base>` against the host page's own policy and reported them. The enumeration listed what a guest can reach in its own realms (the worker, the view), and the host realm, where the library handles guest content, was not a reach path. |
| BD7:ISO-1 | `src/lib/css-references.ts`, `isNetwork` | the CSS scanner; its claim made false by #93 | Kept every URL in guest CSS that was not a server URL: a list of bad schemes next to markup's list of allowed URLs. The browser checks every URL it loads, so a `data:`, custom or unminted `blob:` URL was reported to the host's endpoint, with a scheme the guest chose. #93 changed the `cspReporting` cells for styles from `remains` to `neutralised`, which this finding falsifies. |
| BD7:CHL-2 | `src/lib/rpc.ts`, `handlerErrorText`, and the library's errors | #89 | The fixed-text rule of BD6:LIM-1 held for the refusals it listed; the library's other errors were plain `Error`s whose messages interpolate the caller's path, a method name or another app's text, and `handlerErrorText` forwarded them. |

LIM-2 (the entry scan is quadratic), LIM-4 and LIM-5 sit in code that the pass-6 fixes added or changed (#90 and #93).
So the evaluation rule triggered in its second form for CHL-2 and for those three, and not in its first: the count fell for
the second time in a row (10, 5, 3).

**The drift check, after pass 7.** The signs the project's rule names are a fix that moves a symptom, a follow-up to a
follow-up, and the same class coming back. Read against the record:
- **The architecture has held since sealed mode.** No fix has been reverted; the channel layer held three passes in a row
  (BD5 to BD7), the worker's surface held, and the pass-7 findings are in the host realm, the view's URL rule and the
  library's own error texts, not in the sealed construction (a worker and an inert view with no network).
- **The code grew.** `src/` went from 16.7k lines at pass 1 to 23.0k at pass 7 (+38%), and the largest growth is in fix
  pull requests: #92 added 893 lines, #90 384 and #93 311. Each fix by construction adds the construction (a table, a
  scan, a registry) and its tests, and a pass then finds the next edge of the construction. Of the 23.7k lines at the
  head of pass 7's fixes, about 2.7k are data registries that only the tests and the docs read (`SEALED_REACH`,
  `INHERITED_CONTEXT`, `HOST_PASSES`, the engine ledger, the presets, the lifecycle transitions): no module the library
  runs imports them. They are the enumerated domains the board's rule asks for; the code the library runs is about 21.0k
  lines.
- **Class A came back a fifth pass** (passes 3 to 7), at a new boundary each time: the host page's site and policy (passes 3
  and 4), permission state (pass 5), the policy text and reporting endpoints reached from the worker (pass 6), and in pass 7
  the host realm's own handling of guest content and a deny-list of schemes in CSS. Each time the fix closed the channel
  and the next pass found a neighbour. That is the pattern the rule names, and the response to it is the one of pass 6: a
  list of allowed cases and a test that enumerates the domain. Pass 7 shows that the domain was drawn too narrowly (two
  realms, and not the third; one URL rule in markup, and not in CSS), and the fixes redraw it: a registry of the host's passes
  over guest content, and one keep-predicate for every URL.

**The subtraction pass before pass 8.** The plan was to remove what the pass-6 and pass-7 fixes made redundant before the
board looks again. The inventory (at the head of pass 7's fixes, the URL-rule fix included) found little to remove. Every
layer beside a chokepoint is either an independent mechanism kept on purpose (the browser's CSP under the request gate and
the URL keep-predicate; the view's load budget, which research 18's rule B5 keeps independent of the renderer's model) or a
small duplicate. The internal removals come to about 190 lines, 58 of them in `src/` (a WebAssembly removal step that the
worker allowlist already covers, two once-per-element warning sets, a guard the broker's types rule out, an alias of the
forced-attribute table); the rest are unit tests that are special cases of the URL keep-rule's enumeration. So the growth
is the constructions and their registries, not layers left behind. The large removals would be public features outside
the board's scope, cooperative and worker modes (roughly 2k lines, not traced) and strict mode's network options (about
1.9k); the owner's answer: they stay, behind a build flag that is off by default (`OR-2026-11-07-network-modes-build-flag`, [research 24](../24_sealed_mode/README.md); built: [ADR-009](../../ADR-009-network-modes-build-flag.md), which measured the default build at 47 modules of 17.3k lines against 52 of 20.4k). Pass 8 reviews sealed mode again after the internal removals.

**The question for the owner (whether to shelve the served-document mode), answered.**
<!-- owner-question:begin -->
Answered (`OR-2026-11-07-served-document`): switch now ([research 24](../24_sealed_mode/README.md), which supersedes the decision to shelve it). The question was:
keep it shelved (the served-document mode of [research 20](../20_served_document_mode/README.md)
shelved, [research 24](../24_sealed_mode/README.md)) with a trigger, so that if pass 8 finds another class-A data finding
through the inherited policy, sealed mode switches to served documents, or switch now. The served-document mode removes the
inherited policy by construction (its documents are served by the embedder with their own headers and start a policy container of
their own, and the guests' `srcdoc` frames inherit that one), at the cost the research measures: the embedder serves one
static file. Every class-A data finding since pass 5 came through a list the browser writes, most of them through the inherited policy.
<!-- owner-question:end -->

**Pass 8: the count fell to 1, in new code, and the drift check was not written.** Pass 8 reviewed the served document
(design 05, steps 1 to 4), not only pass 7's fixes: `src/` non-test lines went from 23.0k at pass 7 to 29.5k (+6.5k),
which is the served document and the features of the hand-offs, not fixes. On the same sealed basis the count fell from 3
to 1, a third fall in a row, so the first condition of the evaluation rule did not hold; the second did not either, since
[BD8:ISO-1](../../archive/reviews/BOARD-PASS-8-2026-11-28.md#bd8-iso-1) is not in code that pass 7's fixes added. The
data finding is not in the served-document construction. ISO-1 is class A at the browser's state of a
field: Chromium sets `:autofill` on a preview and leaves it set after the view undid the fill, and the guest's CSS and the
view's layout readback turn it into one bit per field of the user's saved profile, whether it holds a value. The fix
admitted every guest rule and registered stylesheet against allowlists of pseudo-classes and pseudo-elements and renewed
each control the browser filled and the model undid; the owner kept `:placeholder-shown` and `field-sizing` admitted by
default (`allowFieldContentStyles`, 2026-11-29). **The drift check was not written after this pass**: the rule did not
trigger, so nothing prompted it, and CLAUDE.md asks for one at every step boundary all the same.

**Pass 9: the count rose, and the rule triggered in both forms.** The count went from 1 to 3 (the first form). Two of the
three data findings (BD9:ISO-1, BD9:ISO-2) and all three high availability findings (BD9:LIM-1 to BD9:LIM-3) sit in code
that BD8:ISO-1's fix added (the second form): the selector allowlists, the admission of every stylesheet and the renewal
of filled controls. `src/` grew by 0.6k lines from pass 8's subject to pass 9's (+671/-106, the fixes of pass 8) and by
0.3k after pass 9's fixes (+502/-174, with +1.4k lines of tests), to 30.4k.

| Finding | Code | Added | What that code did |
| :--- | :--- | :--- | :--- |
| BD9:ISO-1 | the view's stylesheet admission | BD8:ISO-1's fix | Judged one decoding of a registered stylesheet's bytes; a UTF-8 BOM and `@charset "gbk"` made the browser parse another, so every rule off the allowlists applied again, `:autofill` included, whatever `allowFieldContentStyles` was. |
| BD9:ISO-2 | `renewFilled` | BD8:ISO-1's fix | Replaced each filled control by a new element; a new element has no remembered size, so `content-visibility` and `contain-intrinsic-size: auto` laid out exactly the fields a fill reached. |
| BD9:LIM-1 to BD9:LIM-3 | the admission's rewrite of kept rules | BD8:ISO-1's fix | Wrote kept rules from `cssText` with no cap on the output (up to 534 times the source; WebKit's host page crashed on 1 MiB), handed the browser's parser CSS nested past its depth, and left N `@import url("")` to cost the host thread N² on Chromium. LIM-1's fix rewrote the admission a second time within the pass: a follow-up to a follow-up. |

BD9:CHL-1 is not fix-induced. A top-level `function String` in an escaping entry ran inside the scope check, before the
gates and the allowlist, forged the worker's verdicts and kept every platform global (class G, the capture-point scan). It
is older code: the `RUNS_FIRST` exemption of the scan's registry in `src/lib/realms.ts`, whose prose reason was false and
which no test enforced. The file holds about 60 such prose reasons; only the scope check's is now enforced
(`BEFORE_SCOPE_CHECK` and its free-name scan). An exemption in a registry is a claim, and a claim with no test is the
list of bad cases again.

**The root, after pass 9.** The library let the browser parse the guest's CSS text and tried to make that text safe: judge
it, cut what fails, check the result again. Each pass found a new way the judged text and the parsed text differ:
decoding (BD8:TST-1), encoding (BD9:ISO-1), serialization size (BD9:LIM-1), parser depth (BD9:LIM-2) and `@import`
semantics (BD9:LIM-3). Every one of them served one channel, the browser's state of an autofilled field, whose only content
is whether a field of the user's saved profile holds a value.

**The response (owner, 2026-11-29).** Further rounds stopped. **Whether a field of the user's autofill data holds a value
(a boolean per field) is not a leak**; the values and their lengths still are. The defences built only for it are removed
by construction, since no judge of the guest's CSS is left to differ from the browser's parse: the selector allowlists, the
stylesheet admission, the renewal of filled controls and `allowFieldContentStyles`. Four things stay, each defending
something else: the CSS depth cap (`VIEW_MAX_CSS_DEPTH`, BD9:LIM-2), the UTF-8 BOM on the view's stylesheets, the `@import`
of nothing cut whole (BD9:LIM-3) and the value model. Two alternatives were weighed and not taken. A library-owned CSS
grammar would close the judged-versus-parsed class for good, at the cost of CSS outside the grammar (roughly 1.5k to 2.5k
lines); it is not needed once presence is not a leak. `type=search` with an unknown `autocomplete` token
([research 29](../29_autofill/README.md)) stops addresses, cards and the login email on Chromium 159, and costs the guest's
input types. The removal is built (`3074d6c`): 647 lines of `src/` and 1.3k of
tests went, 179 and 0.4k came, and the guest's CSS applies as written. Open: audit the prose exemptions of `src/lib/realms.ts` (each enforced by a test, or removed), and brief the next
pass's isolation reviewer broadly, since pass 9's covered only the autofill row, and said so.

**Pass 10: the count rose again, and the rule triggered in both forms.** The count went from 1 (pass 8) to 3 (pass 9) to 4:
a second rise in a row (the first form). The most severe finding, [BD10:OPEN-1](../../archive/reviews/BOARD-PASS-10-2026-11-30.md#bd10-open-1)
(high), sits in the scope check that BD9:CHL-1's fix added, which refused only an own non-configurable property whose value
is a function (the second form): a hoisted top-level `var` leaves an own non-configurable, writable property whose value is
`undefined`, and the prelude's steps that read a name from the global took its absence as nothing to do. The other three
(BD10:EGRESS-1, a guest that moves host content under the resting pointer with `autoResize`; BD10:EMBEDDER-1 and
BD10:EMBEDDER-2, a middle-click's PRIMARY selection and a host page's drag reaching a control) are not in fix-added code.
The two embedder findings are class A, the `insertion` row of `INHERITED_CONTEXT`.

**The reviewers' setup.** Four fresh reviewers, none told what changed since pass 9: OPEN, on the model "fable" with an
open brief (what the library is, the commit and the machine's rules; no focus, no rules, no reading list), and REALM,
EGRESS and EMBEDDER, on Opus with the shared brief and a broad focus each. The open-brief reviewer found the high
finding; REALM, briefed on exactly that area, tried `var` only with names the global holds as its own property, where it
is a no-op, and concluded it harmless. `src/` is 30.0k non-test lines at `567ef28` (36.9k with the tests).

**The fixes** are by construction, to the domain: the scope check refuses every own writable non-configurable property (the
whole of what a top-level declaration leaves), the prelude's steps fail closed, and a spec enumerates every name of the
worker global's chain (`test/e2e/entry-scope-domain.spec.ts`); the view admits an insertion into a control only by the
user's own act in it, with every Input Events Level 2 `inputType` classified; a height change of `autoResize` is held while
the pointer is over the element or pressed in it. [S107](../../archive/backlog/BACKLOG-done.md#s107), the owner's decision
on a terminated app that was built again when its element was moved, is done: a termination holds until `reset()`, by
construction in the lifecycle's reducer.

**Pass 11: isolation held; the findings are what the guest moves of the host page.** Six fresh reviewers (OPEN on an open
brief; REALM, EGRESS, EMBEDDER and CHANNEL on a broad focus each; CHANNEL2 added for live probes of the host realm's
protocol, since CHANNEL's review rested on reading) and the coordinator on the code pass 10's fixes added. No request, no
read of the host page, no port and no forged frame, on any engine. The two findings that count, and a third the owner
ruled outside the model, are effects on the host page's geometry: [BD11:EMBEDDER-1](../../archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-embedder-1) (the guest's focus scrolls the
host page under the resting pointer; found three times independently, by EMBEDDER, EGRESS and the coordinator),
[BD11:OPEN-1](../../archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-open-1) (a wheel scroll defeats the pointer hold on WebKit; found by
the open-brief reviewer, as pass 10's most severe finding was) and
[BD11:EGRESS-2](../../archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-egress-2) (the height as a channel to another site's frame: a
frame that cooperates with the guest is outside the threat model, by the owner's ruling). The
rule triggered in its second form: pass 10 fixed the height's timing, one route of the harm, and both manipulation
findings are that harm again, one through the fix's own assumption and one beside it.

**The fixes** are by construction, and one of them replaces pass 10's approach rather than repairing it. Pass 10's hold
predicted where the pointer is from the host page's events; BD11:OPEN-1 is the engine on which that prediction is late.
A second predictor (the view's own events) was proposed and dropped for the same reason: no rule that lets a guest-timed
shrink through can be sure of the pointer. So the shrink is gone: within one environment the auto height never
decreases, and the hold is left with growth alone. For the scroll position the browser's own focus is taken out of the
view: one focus function that never scrolls an ancestor, no interactive validation, a label's activation done by the
view, and a spec that clicks every element the renderer keeps, alone and inside a label. The coordinator's review of that
fix found two things its agent's tests did not: the reveal read a scroller's properties from the element, which a form's
controls shadow by their ids, and the label rule's judgement of interactive content, which must be nothing an engine
activates the label for, had no test over the allowlist. Both have one now.

**Pass 12: the same harm a third time, and a method that found half of it.** Five fresh reviewers and a member that
collected 117 attack vectors from published prior work without reading the repository; the coordinator matched the list
against the reviewers' ledgers, counting only what a probe ran, and gave the 18 vectors nobody had tried to the closest
reviewer. Isolation held on every engine, in both rounds: the realm, the network, the renderer under clobbering and a
mutation corpus, the protocol, the served file framed by another site. All six findings that count are EMBEDDER's, and
are what the guest does to the user's act on the host page:
[BD12:EMBEDDER-1](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-1) and
[BD12:EMBEDDER-3](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-3) (the user's key scrolls the host page
to reveal a field the guest moved, by a message or by a `:focus` rule alone),
[BD12:EMBEDDER-5](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-5) (a growth timed past the pointer hold),
[BD12:EMBEDDER-6](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-6) (a custom cursor drawn over the host
page on Firefox, a suspicion of pass 11 that a screen grab with the cursor settled), and
[BD12:EMBEDDER-2](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-2) with
[BD12:EMBEDDER-4](../../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-4) (the host page's scroll position, read
through a lazy image and `content-visibility`). Passes 10, 11 and 12 each found the guest moving the host page under the
user's act by a route the pass before had not closed: the height's shrink, the view's focus, and now the browser's reveal
of the caret and the height's growth. Pass 11's fix named a class (what the guest moves of the host page under the
pointer) and closed two of its routes by construction; the owner's rulings of 2026-12-05 and 2026-12-06 then
split the class by the act: a scroll with no act of the user's is closed, and the browser's reveal at the user's own key
is a stated limit, bounded by the element's box.

## What capability it has cost

54 capabilities were removed or restricted because of a finding, and one more by [ADR-009](../../ADR-009-network-modes-build-flag.md), which builds the owner's
decision `OR-2026-11-07-network-modes-build-flag` (strict mode whole behind the flag is its reading, awaiting the owner's confirmation): the package as
built by default holds sealed mode alone, and the other modes need its build flag ([the table](clipped-capabilities.md)). What a UI author
notices most: the strict view renders an allowlist (no `canvas`, SVG filters or animation, popovers or `contenteditable`;
links and forms navigate nowhere); CSS animations and transitions and autoplay are opt-ins; the network is typed exact
origins with credentials omitted; the worker keeps an allowlist of globals, and since BD5 that list holds neither `navigator.permissions` nor
`navigator.storage`; after BD6 the strict and sealed worker holds nothing only a secure context has (no `crypto.subtle`,
Web Locks or WebCodecs coders), which Chromium's never had.

The fixes of BD3 cost network convenience, not UI: listed image, media and style origins must answer CORS; other sites
under a multi-label public suffix (two `github.io` sites) are refused; network `url()` in guest CSS is dropped in strict
mode. The fixes of BD4 cost more of it: strict mode opens no `WebSocket` and has no per-origin way around CORS for a view
load, and an embedder that lists `connect` or bridge origins passes its page's policy as text. The finding classes left
open (the value boundary, re-entry, the shared thread) are internal and cost no capability.

**Strict mode and a modern UI.** It carries forms, dashboards, app shells and settings flows with CSS transitions (the
`allowAnimations` opt-in), and, since pointer, wheel, scroll and focus events reach the worker (#74,
[research 23](../23_view_input/README.md)), drag-and-drop, gestures, custom sliders and virtual scrolling, all of it guest
code in the worker and none in the view.

## The evaluation rule

After every board pass the coordinator updates this note and S74, and changes the approach before the next pass when
either holds:
- the data findings reaching the board's scope do not fall for two passes in a row;
- a pass's data findings sit in code that the previous pass's fixes added.

"Change the approach" means shrinking the surface the finding came from (deleting a predictor, constructing a property
instead of checking it, or the served-document mode, which removes most of the host-adaptation layer) rather than
patching it.

## Evaluations

| After | Data reaching the scope | Rule triggered | Decision |
| :--- | ---: | :--- | :--- |
| BD3 (2026-10-24) | 4 (up from 3) | both: the count rose a second time, and all three highs sit in code BD2's fixes added | Delete the two predictors (#71); cookies on view loads by `crossorigin="anonymous"`; pass 4 reviews the result. If pass 4 still finds host-adaptation data findings, take up the served-document mode. |
| BD4 (2026-10-24) | 5 (up from 4) | both again: the count rose a third time, and the three highs (BD4:ISO-1, BD4:ISO-3, BD4:CHL-2) sit in #71's code (`host-site.ts`, `host-csp.ts`); BD4:DOC-2 and BD4:DOC-3 sit in the exception of #73 | Owner, 2026-10-24: sealed mode becomes the default and the board's scope, and strict's network findings no longer block a clean pass (`OR-2026-10-24-board-scope`). The predictors are deleted: the cookie carriers (#75), the policy read (#76) and the same-site rule's guesses (#78). Pass 5 reviews sealed mode at its default. |
| BD6, class A (2026-11-07) | both highs (BD6:ISO-1, BD6:ISO-2) reach sealed mode and are class A | the first form for class A: its data findings did not fall across passes 4, 5 and 6, each through a new channel; the drift check named it | Class A is closed by enumeration instead of by rows (above, and [research 18](../18_finding_classes/README.md#class-a-closed-by-enumeration)): every name a sealed guest can reach is classified against every inherited row (`SEALED_REACH`), with a unit test that fails on an unclassified name or row and an e2e sweep of every member on three engines. It found the `secureContext` row (closed by construction: the strict and sealed worker keeps nothing only a secure context has and reads `isSecureContext` as false, the same surface on every engine and host page) and a request-gate state that let a refused `XMLHttpRequest` reach the platform (fixed by construction). Pass 7 reviews sealed mode with the table in place. |
| BD5 (2026-10-25) | 10 reach sealed, the new scope (8 verified); not comparable with the strict series | the second form: most findings (NEW-1, DOC-3 with CHL-1, CHL-2, DOC-5, DOC-6, DOC-7) sit in the recipe and example that #84 added to the previous round; the count did not fall | Sealed mode's isolation held: no network on any engine under mutation testing and 172 extra constructs, no forged frame, and one host-state read (BD5:ISO-1, WebKit permissions). The class moved from "the library predicts host-page state" to "the host to app API hands over more than intended". By construction where the library can (#86: a view crosses with its own bytes, only the embedder's words from a failed host method, `unexpose()`; #87: no `permissions` or `storage` in the worker, strict-mode generated sources, no echo in reasons), and in the docs where only the embedder can (the pass-5 docs and test batch). Pass 6 reviews sealed mode again. |
| BD6 (2026-11-07) | 5 reach sealed (down from 10 on the same basis: it fell); all 5 verified | the second form, for 3 of the 5: LIM-2 and CHL-3 sit in the recipe that #88 rewrote, and LIM-1 in an incomplete part of #86's error-text rule. The count fell, so the first condition does not hold. ISO-1 and ISO-2 are a new channel and not fix-induced | No owner decision. By construction: the worker never reaches a refusing check of the host page's policy and the view's guest styles go through the CSSOM (class A: `cspPolicyText`, `cspReporting`; #90 and the CSSOM fix); the library's own refusals carry fixed texts (#89); an element is one app's for its life, and the recipe makes one for each mount (this pull request). The served-document mode is not taken up: it was the ISO reviewer's only full construction for ISO-2, and the worker's removal of every refusing check reaches the same result without it. Pass 7 reviews sealed mode again. |
| BD7 (2026-11-07) | 3 reach sealed (down from 5 on the same basis: it fell, a second time); all 3 verified | the second form, for CHL-2 (the fix of #89 left the library's other errors forwarding their messages) and for LIM-2, LIM-4 and LIM-5 (the code of #90 and #93). The count fell, so the first condition does not hold | No owner decision for the findings. By construction: no HTML parser in the host realm on a strict or sealed build, one registry of the host's passes over guest content (each pure and linear, with a scaling test), every standalone `import` token refused and `html` capped (the host-realm passes fix); a library error crosses as its code's fixed text from one table, made by one factory (the crossing-texts fix); one keep-predicate for URLs in markup and CSS, only URLs the view minted (a fragment only in an SVG reference), with `disablepictureinpicture` and `disableremoteplayback` forced (the URL-rule fix); and the docs fix. A subtraction pass comes before pass 8, which reviews sealed mode again. **Sealed mode switches to served documents now (`OR-2026-11-07-served-document`, above).** |
| BD8 (2026-11-28) | 1 reaches sealed (down from 3 on the same basis: it fell, a third time); verified | neither form: the count fell, and BD8:ISO-1 is not in code that pass 7's fixes added. The pass's subject grew by 6.5k lines of `src/` (the served document, design 05 steps 1 to 4: features, not fixes). The drift check was not written | By construction: every guest rule and registered stylesheet admitted against allowlists of pseudo-classes and pseudo-elements, and each control the browser filled and the model undid renewed; `:placeholder-shown` and `field-sizing` stay admitted by default (`OR-2026-11-29-autofill-presence`: `allowFieldContentStyles`, a documented limit). BD8:LIM-1 (the file install's Blob, high under exception 1) fixed. Pass 9 reviews the fixes. |
| BD9 (2026-11-29) | 3 reach sealed (up from 1: it rose); all 3 verified by a test | both: the count rose, and BD9:ISO-1, BD9:ISO-2 and the three high availability findings (BD9:LIM-1 to BD9:LIM-3) sit in code that BD8:ISO-1's fix added; LIM-1's fix rewrote the admission a second time within the pass. BD9:CHL-1 is older code: a registry exemption (`RUNS_FIRST`) whose prose reason was false and which no test enforced | The root: the library let the browser parse the guest's CSS text and tried to make it safe, and each pass found another way the judged text and the parsed text differ (BD8:TST-1, BD9:ISO-1, BD9:LIM-1 to BD9:LIM-3), all to protect one channel, whose only content is whether a field of the saved profile holds a value. **Owner, 2026-11-29: further rounds stopped; that presence (a boolean per field) is not a leak, values and lengths still are.** The defences built only for it are removed by construction (the selector allowlists, the stylesheet admission, the renewal, `allowFieldContentStyles`); the CSS depth cap, the BOM on the view's stylesheets, the `@import` of nothing cut whole and the value model stay. Not taken: a library-owned CSS grammar (about 1.5k to 2.5k lines, not needed now) and `type=search` with an unknown `autocomplete` token (costs the guest's input types). BD9:CHL-1 is fixed (the scope check names no global); open: audit `src/lib/realms.ts`'s prose exemptions, each enforced by a test or removed, and brief the next pass's isolation reviewer broadly. |
| BD10 (2026-11-30) | 4 reach sealed (up from 3: it rose, a second time in a row); all 4 reproduced | both: the count rose, and BD10:OPEN-1 (low by the owner's rating, high by the board's) sits in the scope check that BD9:CHL-1's fix added, which covered one kind of declaration. The other three are not in fix-added code | By construction, to the domain: every own writable non-configurable property refused, the prelude's steps fail closed, every name of the worker global's chain enumerated by a spec; the view admits an insertion only by the user's own act (class A, row `insertion`); `autoResize` holds a height change while the pointer is over the element. S107 (a terminated app that a DOM move rebuilt) done by the owner's decision: a termination holds until `reset()`. |
| BD11 (2026-12-01) | 2 reach sealed (4 before, on a wider basis: the owner's scope for the pass left out two kinds BD8 to BD10 counted, and the owner ruled a cooperating frame of another site out of the model, `OR-2026-12-01-cooperating-frame`); both reproduced | the second form: BD11:OPEN-1 sits in the pointer hold that BD10:EGRESS-1's fix added, which asks the host page where the pointer is and not what the guest can know of it; and BD11:EMBEDDER-1 is BD10:EGRESS-1's harm by a route that fix did not cover (the host page's scroll position instead of the element's height). The fix closed an instance, not its class. The first form is not decided on this basis | Owner, 2026-12-01: both fixed by construction, as one class, what the guest moves of the host page under the user's pointer. The scroll position: in the view, focus moves to an element that is not under the pointer only through one function that never scrolls an ancestor (`preventScroll` and the view's own reveal, `novalidate` forced, a label's activation done by the view), with its row `INHERITED_CONTEXT.scrollPosition`. The height: the coordinator's first proposal, a hold in the view after each event that carries a pointer's position, was itself a check that predicts the pointer (a resting pointer raises no event) and was not built; within one environment the auto height never decreases, which needs to know nothing of the pointer, at the cost of shrinking. BD11:EGRESS-2 is ruled outside the model and stated in THREAT-MODEL |
| BD12 (2026-12-04) | 6 reach sealed (up from 2: it rose; 4 if the owner rules the two scroll-position reads the frame's own); on a wider basis, a prior-work list checked against the ledgers and a second round on what nobody had tried; all 6 reproduced | the second form, a third pass in a row: BD12:EMBEDDER-1 and BD12:EMBEDDER-3 are BD11:EMBEDDER-1's harm by a route its fix did not cover (the browser's reveal of the caret at the user's key, where the fix took the scrolling out of the view's own focus calls), and BD12:EMBEDDER-5 sits in the pointer hold that pass 11 kept for growth, which still predicts when the user clicks. The first form is not decided: the count fell at BD11 and rose here on a wider basis | Decided by the owner on 2026-12-05 (`OR-2026-12-05-host-window-box`, `OR-2026-12-05-autoresize-layout`, `OR-2026-12-05-cursor-image`). The two scroll-position reads are the frame's own knowledge, the `autoResize` shift is a stated limit of that opt-in, and the cursor image is documented with its bound, so of the 6 only BD12:EMBEDDER-1 and BD12:EMBEDDER-3 were for a fix: one check at the view's keys, over every lever at once (a key reaches the focused field only where the focus the user's own act gave left it, or where the browser reports it wholly visible), with Tab the user's own navigation. The fix's own probes found its residual, `caretInField` (a CSS rule that moves the caret inside an unmoved field that is not wholly in the window): the second form's sign once more, found this time before a pass did. On 2026-12-06 the owner ruled the class a stated limit (`OR-2026-12-06-keys`) (a user's key in a view field scrolls the host page to its caret, within the element's box, as in any frame), and the check was removed. The lesson: a check on a field's box predicts the browser's reveal, which follows the caret, and the guest moves what the check does not see, so a check that cannot read what the browser acts on closes nothing against an adversary. The coordinator's note at the pass asked for the class (what of the element's geometry, focus and drawing reaches the host page's scroll, layout and pointer) to be closed by enumeration over the user's acts and the guest's levers, as class A was after pass 6; the rulings split it by the act instead: what moves the host page with no act of the user's is closed (BD11:EMBEDDER-1), and what the browser does at the user's own key, Tab and pointer is a stated limit with its bound (the `scrollPosition`, `cursorImage` and `hostWindow` rows) |
