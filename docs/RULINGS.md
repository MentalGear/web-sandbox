# The owner's rulings

A ruling is a dated decision of the owner's about what counts as a finding and what is accepted as a documented limit.
The review board, the agents and the docs apply rulings and cite them by ID; none of them changes one. A ruling is
added, changed or withdrawn only by the owner's word, and a new one is entered here with its date. The board's
procedure (what a clean pass is made of, how fix batches run) is in [CONTRIBUTING.md](../CONTRIBUTING.md#availability-findings-owner-2026-10-20);
this page holds the decisions that procedure applies.

An ID has the form `OR-<date>-<slug>` (`OR-2026-12-06-keys`) and resolves to its entry here (`docs/ids.ts`). **Rule** is
the owner's text, kept as stated where it was first written down (the parenthesis that named the date and the findings
is the **Date** and **Covers** fields); **Reason** is given only where the text gives one; **Documented for embedders
in** says where an embedder reads the limit; **Recorded in** says where the text was first written down, for a ruling that is not CONTRIBUTING.md's.

- [What counts as a finding](#what-counts-as-a-finding)
- [Availability](#availability)
- [The host page's scroll and overlap](#the-host-pages-scroll-and-overlap)
- [What a guest never gets](#what-a-guest-never-gets)
- [The modes and the builds](#the-modes-and-the-builds)
- [The code and the docs](#the-code-and-the-docs)
- [The public API and its design](#the-public-api-and-its-design)
- [The scope of the board](#the-scope-of-the-board)

## What counts as a finding

### <a id="or-2026-10-21-board-clean"></a>`OR-2026-10-21-board-clean` · What a clean pass is

- **Date:** 2026-10-21
- **Rule:** A board pass is **clean** when none of its confirmed findings leaks data or can manipulate it, at any severity, a docs gap that leads embedders into such a leak included. A DoS or availability finding, the exception 3 kind (a budget failing open with only an availability effect) included, is backlogged: it does not count against a pass and keeps the severity the verifier confirmed. Docs drift, test gaps and correctness bugs with no data effect do not count either, and are fixed right away where that makes sense.
- **Covers:** [S74](BACKLOG.md#s74)
- **Documented for embedders in:** [THREAT-MODEL, "Accepted risks and open items"](THREAT-MODEL.md#accepted-risks-and-open-items) (the S74 row)

### <a id="or-2026-11-29-autofill-presence"></a>`OR-2026-11-29-autofill-presence` · Whether an autofill field holds a value

- **Date:** 2026-11-29
- **Rule:** Whether a field of the user's autofill data holds a value is not a leak; its values, and anything that reveals a value's content or length, are.
- **Covers:** —
- **Documented for embedders in:** [API, "Forms and the browser's autofill"](API.md#forms-and-the-browsers-autofill)

### <a id="or-2026-11-30-low-by-nature"></a>`OR-2026-11-30-low-by-nature` · Leaks that are low by their nature

- **Date:** 2026-11-30
- **Rule:** Some leaks are low severity by their nature: the state of a permission the user granted the host page's origin (granted, denied or prompt, with no data behind it), and data the user moves into the sandbox by their own gesture on it (a drop of their drag, as the operating system delivers it to any frame). They are rated low and still fixed or documented, as the board's rule says.
- **Covers:** —
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#the-host-pages-context) (the `permissionState` and `insertion` rows)

### <a id="or-2026-12-01-cooperating-frame"></a>`OR-2026-12-01-cooperating-frame` · A cooperating frame of another site

- **Date:** 2026-12-01
- **Rule:** A frame of another site on the host page that cooperates with the guest is outside the threat model: a channel that needs one (the height of `autoResize` read by such a frame, timing) is stated in THREAT-MODEL and does not count.
- **Covers:** [BD11:EGRESS-2](archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-egress-2)
- **Documented for embedders in:** [THREAT-MODEL, "Out of scope, and what the embedder must do"](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do)

### <a id="or-2026-12-05-host-window-box"></a>`OR-2026-12-05-host-window-box` · Which part of the box is inside the window

- **Date:** 2026-12-05
- **Rule:** Which part of the sandbox's own box is inside the host window is the frame's own knowledge, not a leak: any frame learns it from the browser, it carries nothing of the host page's content (a lazy image that loads, or `content-visibility: auto` that lays out, when the host page scrolls near it), and it does not count.
- **Covers:** [BD12:EMBEDDER-2](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-2), [BD12:EMBEDDER-4](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-4)
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#the-host-pages-context) (the `hostWindow` column)

### <a id="or-2026-12-13-host-presentation"></a>`OR-2026-12-13-host-presentation` · The host page's presentation state

- **Date:** 2026-12-13
- **Rule:** color scheme, zoom and fullscreen state are not relevant, just document.
- **Covers:** [BD14:REALM-1](archive/reviews/BOARD-PASS-14-2026-12-13.md#bd14-realm-1), found by EGRESS too: the host page's presentation state a frame receives from the browser is documented, not handled, and does not count against a board pass; the `hostPresentation` row of `INHERITED_CONTEXT` (`src/lib/inherited-context.ts`) and its residuals `hostColorScheme`, `hostZoom` and `hostFullscreen`
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#channel-hostpresentation) (the `hostPresentation` row); [API, "Warning: the app can read your page's colour scheme (Firefox), CSS `zoom` (Chromium), fullscreen (Chromium, Firefox) and that it is printed"](API.md#warning-presentation)
- **Recorded in:** the owner's answer in this session, after board pass 14

### <a id="or-2026-12-13-undo-history"></a>`OR-2026-12-13-undo-history` · The user's undo in a guest field on WebKit

- **Date:** 2026-12-13
- **Rule:** the user not being able to use undo commands in a guest frame is too high - cancel it.
- **Covers:** [BD14:EMBEDDER-2](archive/reviews/BOARD-PASS-14-2026-12-13.md#bd14-embedder-2): on WebKit the user's own Undo or Redo key in a guest field reaches the host page's undo history; the fix that cancels the keys in the view is not made, and the residual is documented
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#the-host-pages-context)
- **Recorded in:** the owner's answer in this session, after board pass 14

### <a id="or-2026-12-18-undo-opt-out"></a>`OR-2026-12-18-undo-opt-out` · An option that turns off the browser's undo in the guest's fields

- **Date:** 2026-12-18
- **Rule:** Document it, but also add an option to deacticate undo on the guest and recommend the guest to handle its own undo.
- **Covers:** [BD15:DOCS-1](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-docs-1) to [BD15:DOCS-4](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-docs-4), the gaps in the measure that [`OR-2026-12-13-undo-history`](#or-2026-12-13-undo-history) documents: an embedder option, off by default, with which the view cancels the browser's undo and redo in the guest's fields, so WebKit's per-page undo history is never reached from them; the guest that sets it handles its own undo. The default stays the browser's undo, as `OR-2026-12-13-undo-history` rules
- **Documented for embedders in:** [the option `allowUndo`](API.md#option-allowundo), [the undo warning](API.md#warning-undo-history) and its [Before-you-ship row](API.md#ship-undo); the `undoHistory` row of the [threat model](THREAT-MODEL.md#the-host-pages-context), its residuals `userUndo` and `uncancellableUndo`
- **Recorded in:** the owner's answer in this session, after board pass 15

### <a id="or-2026-12-18-media-primary-paste"></a>`OR-2026-12-18-media-primary-paste` · A middle click on the guest's media player (Chromium on Linux)

- **Date:** 2026-12-18
- **Rule:** Document the other ones.
- **Reason:** "This seems quite far-fetched exfiltration vector." Its reach is Linux with a Chromium browser (about 2 to 3% of desktop visitors) and then a middle click the guest must lure onto its player.
- **Covers:** [BD15:EMBEDDER-2](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-embedder-2) and [BD15:EMBEDDER-1](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-embedder-1): the view hears no press or release on the controls of the guest's `<video controls>` or `<audio controls>`, so a middle click there with the guest re-rendering the player and refocusing its field pastes the primary selection into the field. Documented as a residual of the `insertion` row, not fixed; a later pass reports this route again only where it reaches past it (another element that hides the press, or no lure needed)
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#channel-insertion) (the `insertion` row's residual `mediaPrimaryPaste`); [API, "Warning: on Linux with a Chromium browser, a middle click on the app's video or audio player can paste what the user last selected into the app's field"](API.md#warning-media-paste) and its row in [Before you ship](API.md#ship-media-paste)
- **Recorded in:** the owner's answer in this session, after board pass 15

### <a id="or-2026-12-18-autoplay-activation"></a>`OR-2026-12-18-autoplay-activation` · With `allowAutoplay`, whether the user has acted on the host page (Firefox)

- **Date:** 2026-12-18
- **Rule:** Document the other ones.
- **Covers:** [BD15:EGRESS-1](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-egress-1): with `allowAutoplay: true`, the guest reads on Firefox whether its audible autoplay started, which follows the user's click or key on the host page (one bit). Documented, not fixed
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#channel-permissionspolicy) (the `permissionsPolicy` row's residual `autoplayActivation`); [API, "With `allowAutoplay: true`, on Firefox the app learns whether the user has clicked or typed on your page yet"](API.md#warning-autoplay-activation), the Configuration table's [`allowAutoplay`](API.md#option-allowautoplay) and the [opt-ins row](API.md#ship-opt-ins) of Before you ship
- **Recorded in:** the owner's answer in this session, after board pass 15

### <a id="or-2026-12-18-host-print"></a>`OR-2026-12-18-host-print` · The host page printed

- **Date:** 2026-12-18
- **Rule:** Document the other ones.
- **Covers:** [BD15:EGRESS-2](archive/reviews/BOARD-PASS-15-2026-12-18.md#bd15-egress-2): printing the host page lays the view out again, which the guest sees (its lazy image loads, a second scroll event; one bit, Chromium). The same kind as [`OR-2026-12-13-host-presentation`](#or-2026-12-13-host-presentation); documented, not fixed
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#channel-hostpresentation) (the `hostPresentation` row's residual `hostPrint`); [API, "Warning: the app can read your page's colour scheme (Firefox), CSS `zoom` (Chromium), fullscreen (Chromium, Firefox) and that it is printed"](API.md#warning-presentation) and its row in [Before you ship](API.md#ship-presentation)
- **Recorded in:** the owner's answer in this session, after board pass 15

### <a id="or-2026-10-21-fix-leaks-first"></a>`OR-2026-10-21-fix-leaks-first` · Fix what leaks data now; backlog the rest

- **Date:** 2026-10-21
- **Rule:** fix only what leaks data now; every DoS or availability finding goes to this backlog, high ones included, rated as the verifiers confirmed them.
- **Covers:** [S74](BACKLOG.md#s74), pass 1 (S77 to S82); the board's fix batches since
- **Documented for embedders in:** [THREAT-MODEL, "Availability"](THREAT-MODEL.md#availability) and [the resource limits' open gaps](THREAT-MODEL.md#resource-limits)
- **Recorded in:** the S74 entry of the backlog, on pass 1 ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s74-history)); THREAT-MODEL, "Availability" states it as "In the S74 review board's fix batches, a finding that leaks data is fixed; every denial-of-service or availability finding, including a budget that fails open with only an availability effect, is backlogged. Backlogged is not mitigated and not downgraded"

### <a id="or-2026-12-13-ask-before-fix"></a>`OR-2026-12-13-ask-before-fix` · The owner approves every fix before it starts

- **Date:** 2026-12-13
- **Rule:** before starting any fix, the user (I) must be asked and a cost-to-fix trade-off presented with the possible exploit steps and impact / scope.
- **Reason:** "it appears we have come to a point where we only find small issues."
- **Covers:** every fix of a finding, whatever found it (a board pass, a review, a test, CI, a reading of the docs), at any severity; it comes before the "fixed right away" of [`OR-2026-10-21-board-clean`](#or-2026-10-21-board-clean) and the "fix now" of [`OR-2026-10-21-fix-leaks-first`](#or-2026-10-21-fix-leaks-first), which say what is fixed once the owner agrees. The procedure is CLAUDE.md, "Before starting a fix", and CONTRIBUTING.md, "Fixing a finding"
- **Documented for embedders in:** — (a rule of the work, not of the library)
- **Recorded in:** the owner's answer in this session, after board pass 14

### <a id="or-2026-12-18-impact-numbers"></a>`OR-2026-12-18-impact-numbers` · Every exfiltration vector states its impact in absolute numbers

- **Date:** 2026-12-18
- **Rule:** for each exfiltration vector also indicate how big the impact is in absolute numbers.
- **Reason:** a rating alone does not say how many users a leak reaches; the owner asked "how many?" of a leak in board pass 15 whose chain of conditions (Linux, a Chromium browser, the primary selection on, a lured middle click) leaves a small share of users.
- **Covers:** every finding that leaks data, wherever it is reported (a board pass, a review, the presentation of a fix under [`OR-2026-12-13-ask-before-fix`](#or-2026-12-13-ask-before-fix)). Its impact is given as numbers, beside its rating:
  - **Reach**: the share of users exposed, as the chain of its conditions (platform, browser, a setting and its default, the act the user must do), each with its figure and the figure's source, and their product. A condition no source measures is named as unmeasured, with an estimate marked as one, never left out.
  - **Amount**: what moves and how much per act (characters, bytes or bits), and whether and how often it repeats without a new act of the user's.
- **Documented for embedders in:** — (a rule of the work, not of the library)
- **Recorded in:** the owner's answer in this session, during board pass 15

## Availability

### <a id="or-2026-10-20-availability"></a>`OR-2026-10-20-availability` · Slowing the host page is documented, not mitigated

- **Date:** 2026-10-19 (exception 1 amended 2026-10-20)
- **Rule:** A finding whose only effect is that the guest slows the host page (CPU share, stalls, memory) is **documented, not mitigated further**, when both hold: the cost is bounded, by a documented limit or by the caps on what the view and the guest can hold; and the embedder can end it, since `terminate()`, or removing the element, gives the host page back. Such a finding is at most medium.
- **Reason:** The view shares the host page's thread on Firefox, WebKit, Safari, Android WebView and Chromium's headless shell, so no budget of the library's removes that cost: past a stated bound, chasing it gives diminishing returns.
- **Covers:** [S69](BACKLOG.md#s69)
- **Documented for embedders in:** [API, "The view's cost to the host page"](API.md#the-views-cost-to-the-host-page) and [the budgets table](API.md#budgets)

### <a id="or-2026-10-19-relay-deferred"></a>`OR-2026-10-19-relay-deferred` · The relay worker is deferred

- **Date:** 2026-10-19
- **Rule:** deferred. The floods it would move are already bounded (the worker's `postMessage()` is gone; the uncaught budget ends the sandbox), so under the rule for availability findings (CONTRIBUTING.md) the remaining cost is documented. The design is kept for the case where a bound is found not to hold (backlog S69).
- **Covers:** [S69](BACKLOG.md#s69)
- **Documented for embedders in:** [API, "The view's cost to the host page"](API.md#the-views-cost-to-the-host-page)
- **Recorded in:** [research 19](research/19_relay_worker/README.md), "Decision (owner, 2026-10-19)", and the heading of S69. The rule it applies is [`OR-2026-10-20-availability`](#or-2026-10-20-availability)

### <a id="or-2026-10-19-repeated-overrun"></a>`OR-2026-10-19-repeated-overrun` · The sandbox ends only after repeated overruns

- **Date:** 2026-10-19
- **Rule:** the sandbox ends only after repeated overruns.
- **Covers:** S72 ([archived](archive/backlog/BACKLOG-done.md#s72)): the view's 2 s operation limit (`VIEW_MAX_OPERATION_MS`, `VIEW_OVERRUN_WINDOW_MS`)
- **Documented for embedders in:** [API, "The view's cost to the host page"](API.md#the-views-cost-to-the-host-page)
- **Recorded in:** S72, "The owner decided (2026-10-19) that the sandbox ends only after repeated overruns" ([archive](archive/backlog/BACKLOG-done.md#s72))

### <a id="or-2026-10-23-host-decides-liveness"></a>`OR-2026-10-23-host-decides-liveness` · The host decides liveness

- **Date:** 2026-10-23
- **Rule:** The host decides liveness; nothing the view reports can extend a deadline indefinitely, since the view's thread is busy with renders the guest asks for. A design that meets it uses only what the host knows itself: while the host has a render in flight to its view, the per-operation rule applies instead of the ping; one registry on the host page, shared by every sandbox, records a render in flight anywhere on the page, so another sandbox's stall is told apart; and the host's own hard cap always holds. Availability-only and failing closed, so it stays here until the owner picks it up.
- **Covers:** [S79](BACKLOG.md#s79)
- **Documented for embedders in:** [API, "The single-operation bound"](API.md#b-the-single-operation-bound); [THREAT-MODEL, "Resource limits"](THREAT-MODEL.md#resource-limits)
- **Recorded in:** the S79 entry of the backlog, "Design constraint for a fix (owner, 2026-10-23)", as it stood at `f2cc623` (docs/BACKLOG.md); the entry now cites this ID

## The host page's scroll and overlap

### <a id="or-2026-12-05-cursor-image"></a>`OR-2026-12-05-cursor-image` · A guest's cursor image across the edge

- **Date:** 2026-12-05
- **Rule:** A guest's cursor image drawn across the element's edge is documented, not handled: its pixels reach at most 128 px outside the element's box and the click lands in the sandbox.
- **Covers:** [BD12:EMBEDDER-6](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-6)
- **Documented for embedders in:** [THREAT-MODEL, "Out of scope, and what the embedder must do"](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do)

### <a id="or-2026-12-05-autoresize-layout"></a>`OR-2026-12-05-autoresize-layout` · The layout shift of `autoResize`

- **Date:** 2026-12-05
- **Rule:** The shift of the host page's layout by `autoResize` is a stated limit of that opt-in: the library offers no control of its own for expanding, the option's docs say to put confirmations in an overlay or to fix the height, and it does not count.
- **Covers:** [BD12:EMBEDDER-5](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-5), [BD11:OPEN-1](archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-open-1), [BD10:EGRESS-1](archive/reviews/BOARD-PASS-10-2026-11-30.md#bd10-egress-1)
- **Documented for embedders in:** [API, "Warning: with `autoResize` the guest decides the element's height"](API.md#warning-auto-resize)

### <a id="or-2026-12-05-focus-navigation"></a>`OR-2026-12-05-focus-navigation` · Tab and the keys that move focus

- **Date:** 2026-12-05
- **Rule:** Tab and the other keys that move focus to another control are the user's own navigation: their reveal scrolls the host page as in any frame, wherever the guest placed the control, and does not count.
- **Covers:** —
- **Documented for embedders in:** [API, "Warning: the user's own keys scroll your page, as in any frame"](API.md#warning-keys-scroll)

### <a id="or-2026-12-06-keys"></a>`OR-2026-12-06-keys` · A user's key in a field of the sandbox

- **Date:** 2026-12-06
- **Rule:** A user's key in a field of the sandbox scrolls the host page to that field's caret, as in any frame: the guest places the field and its caret anywhere in its own box, so it chooses the amount, within what brings a point of the element's box into the window, and the library does not check a key against where the field is, since a caret's place inside a field cannot be read. It is documented with the embedder's measures and does not count. A scroll of the host page with no act of the user's is not this, and is fixed.
- **Reason:** A caret's place inside a field cannot be read, so a key cannot be checked against where the field is.
- **Covers:** [BD12:EMBEDDER-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-1), [BD12:EMBEDDER-3](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-3)
- **Documented for embedders in:** [API, "Warning: the user's own keys scroll your page, as in any frame"](API.md#warning-keys-scroll)
- **Limited by:** [`OR-2026-12-12-fixed-picker`](#or-2026-12-12-fixed-picker): a field the guest fixes outside the frame's viewport is revealed past the element's box.

### <a id="or-2026-12-12-fixed-picker"></a>`OR-2026-12-12-fixed-picker` · A fixed field or picker outside the frame's viewport

- **Date:** 2026-12-12
- **Rule:** A field or a customizable select's picker the guest fixes outside the frame's viewport is revealed by its own offset, past the element's box, at the same acts of the user's. It is a bug of that bound, documented and not fixed because the fix costs more than the behaviour it corrects.
- **Reason:** The fix costs more than the behaviour it corrects.
- **Covers:** [S111](BACKLOG.md#s111)
- **Documented for embedders in:** [API, "Warning: some acts of the user's on the app's controls scroll your page"](API.md#warning-acts-scroll)

### <a id="or-2026-12-12-unpreventable-reveal"></a>`OR-2026-12-12-unpreventable-reveal` · A reveal no call of the view can prevent

- **Date:** 2026-12-12
- **Rule:** The same holds for a user's act on a guest's control that the engine reveals with a scroll no call of the view can prevent: a press on Chromium's date and time inputs, the opening of a customizable select's picker, Firefox's drop of the guest's own text into a field. The guest keeps these controls; the scroll is documented with the embedder's measures and does not count. The view still prevents every such scroll it can (it focuses a press itself, without a scroll), and the guest's own focus of such a control, which is no act of the user's, is refused.
- **Covers:** [BD13:EMBEDDER-1](archive/reviews/BOARD-PASS-13-2026-12-12.md#bd13-embedder-1)
- **Documented for embedders in:** [API, "Warning: some acts of the user's on the app's controls scroll your page"](API.md#warning-acts-scroll)

### <a id="or-2026-12-12-control-past-edge"></a>`OR-2026-12-12-control-past-edge` · What the browser draws for a control past the edge

- **Date:** 2026-12-12
- **Rule:** What the browser draws for a guest's control past the element's edge, a `title` tooltip on hover, a `<select>`'s drop-down or an `<input list>`'s suggestions, is documented, not handled, as the cursor is ([OR-2026-12-05-cursor-image](#or-2026-12-05-cursor-image)), and does not count.
- **Covers:** [BD13:EMBEDDER-2](archive/reviews/BOARD-PASS-13-2026-12-12.md#bd13-embedder-2)
- **Documented for embedders in:** [THREAT-MODEL, "Out of scope, and what the embedder must do"](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do); [API, "Warning: the browser draws the app's tooltips, drop-downs and suggestion lists outside your page's rendering"](API.md#modal-prompts)

### <a id="or-2026-12-12-scroll-overlap-default"></a>`OR-2026-12-12-scroll-overlap-default` · A new scroll or overlap finding is documented by default

- **Date:** 2026-12-12
- **Rule:** A new finding whose only effect is that the guest scrolls the host page, or that a tooltip or a native control of the guest's draws over the host page, with no security implication besides, is documented by default and not fixed: a warning in docs/API.md where the embedder reads it, and the threat model's line. It does not count, and the owner is told of it and decides whether it is fixed. This applies to new findings; what is already fixed stays fixed.
- **Covers:** the instruction to agents in [CLAUDE.md](../CLAUDE.md#host-scroll-and-overlap-findings)
- **Documented for embedders in:** [API, "Warning: some acts of the user's on the app's controls scroll your page"](API.md#warning-acts-scroll)

## What a guest never gets

### <a id="or-2026-10-23-isolation"></a>`OR-2026-10-23-isolation` · What cross-origin isolation unlocks

- **Date:** 2026-10-23
- **Rule:** A guest never gets what cross-origin isolation unlocks: memory shared with another agent (`SharedArrayBuffer`), the precise timers built on it and other powers the library's policies do not account for. A host page that is cross-origin isolated is refused, in every mode and on every engine.
- **Reason:** a guest that shared a process with a fine clock and shared memory could read the host page's memory (a Spectre-class read).
- **Covers:** [BD12:REALM-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-realm-1); the `coep` row of `INHERITED_CONTEXT` and the `isolated` row of the environment check (`src/lib/environment-check.ts`), which check the powers, not the flag alone
- **Documented for embedders in:** [API, "Host page policy"](API.md#cross-origin-isolated-host)

## The modes and the builds

### <a id="or-2026-10-23-same-on-every-engine"></a>`OR-2026-10-23-same-on-every-engine` · The API behaves the same on every engine

- **Date:** 2026-10-23
- **Rule:** the API behaves the same on every engine.
- **Covers:** the rows of [the capabilities clipped because of a finding](research/22_review_trajectory/clipped-capabilities.md) driven by it after board pass 2 (`upgrade-insecure-requests`, the host page's `connect-src` and `'self'`, the strict part of origins on the host page's site, loopback and private origins, the Blob type limit, the `allowAnimations` default); [`OR-2026-10-23-isolation`](#or-2026-10-23-isolation) applies it to cross-origin isolation
- **Documented for embedders in:** [API, "Mode limits"](API.md#mode-limits)
- **Recorded in:** [research 22, clipped-capabilities.md](research/22_review_trajectory/clipped-capabilities.md), as "the owner's 2026-10-23 ruling that the API behaves the same on every engine", as it stood at `80cf489` (it now cites this ID); that sentence is the only text of it

### <a id="or-2026-10-24-sealed-default"></a>`OR-2026-10-24-sealed-default` · Sealed mode is the default

- **Date:** 2026-10-24
- **Rule:** **A new mode, `mode: 'sealed'`, becomes the default**, and the review board's scope. It is strict with no network: the same view, worker, renderer and bootstrap, with a view policy whose every fetch directive is `blob:` or `'none'` and `connect-src 'none'`. The network (`origins`, the fetch bridge, the bridge frame, the host-site and host-policy decisions) is not on its path.
- **Covers:** [research 24](research/24_sealed_mode/README.md); [ADR-008](ADR-008-sealed-mode.md); [`OR-2026-10-24-board-scope`](#or-2026-10-24-board-scope), which is this decision's rule for the board
- **Documented for embedders in:** [API, "Modes"](API.md#modes)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), "Answer" (decided by the owner on 2026-10-24)

### <a id="or-2026-10-24-mode-required-for-network"></a>`OR-2026-10-24-mode-required-for-network` · A config that names the network needs `mode: 'strict'`

- **Date:** 2026-10-24
- **Rule:** A config with no `mode` that names `origins` or `fetchBridge` is refused, with the reason of the API.
- **Covers:** [research 24](research/24_sealed_mode/README.md), D1; the reason of the refusal names the fix (`mode: 'strict'`)
- **Documented for embedders in:** [API, "Modes"](API.md#modes)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), "Decisions of the owner (2026-10-24)", D1

### <a id="or-2026-10-24-no-webassembly"></a>`OR-2026-10-24-no-webassembly` · No WebAssembly in sealed v1

- **Date:** 2026-10-24
- **Rule:** No WebAssembly in sealed v1; an `allowWebAssembly` opt-in later. **Decision: (c) for sealed v1.** `WebAssembly` stays deleted.
- **Reason:** The WebKit result breaks "the host can always stop the guest", and no library code repairs it short of instrumenting every module ([research 24](research/24_sealed_mode/README.md), M4).
- **Covers:** [research 24](research/24_sealed_mode/README.md), D2 and §3.3
- **Documented for embedders in:** [API, "Guest globals"](API.md#guest-globals)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), D2 (the table) and §3.3 ("Decision (owner, 2026-10-24): (c) for sealed v1")

### <a id="or-2026-10-24-sealed-public-names"></a>`OR-2026-10-24-sealed-public-names` · `SealedSandboxConfig` and `NetworkSandboxOptions`

- **Date:** 2026-10-24
- **Rule:** New public names: `SealedSandboxConfig` and `NetworkSandboxOptions` (the interface that carries `fetchBridge` for strict, cooperative and worker).
- **Covers:** [research 24](research/24_sealed_mode/README.md), D3; the public names are reviewed in [etc/web-sandbox.api.md](../etc/web-sandbox.api.md) (see [`OR-2026-10-19-public-names`](#or-2026-10-19-public-names))
- **Documented for embedders in:** [API, "Configuration"](API.md#configuration)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), D3

### <a id="or-2026-10-24-sandbox-fetch-sealed"></a>`OR-2026-10-24-sandbox-fetch-sealed` · `sandboxFetch` in sealed mode

- **Date:** 2026-10-24
- **Rule:** `sandboxFetch` exists in sealed and rejects with `FETCH_NOT_ALLOWED` in the guest's realm and sends nothing; the host's reserved method has no bridge and refuses a raw `bridge.call('sandbox:fetch')` the same way.
- **Covers:** [research 24](research/24_sealed_mode/README.md), D4
- **Documented for embedders in:** [API, "Modes"](API.md#modes)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), D4

### <a id="or-2026-10-24-file-quota"></a>`OR-2026-10-24-file-quota` · The 8 MiB file quota stays

- **Date:** 2026-10-24
- **Rule:** The 8 MiB file quota stays for v1.
- **Covers:** [research 24](research/24_sealed_mode/README.md), D7
- **Documented for embedders in:** [API, "Files"](API.md#files)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), D7

### <a id="or-2026-10-24-strict-no-cookie-carrier"></a>`OR-2026-10-24-strict-no-cookie-carrier` · Strict mode has no cookie carrier

- **Date:** 2026-10-24
- **Rule:** Strict mode has no cookie carrier at all: its worker opens no WebSocket, and the per-origin exception `origins.withoutCors` is removed.
- **Covers:** [BD4:ISO-1](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-iso-1), [BD4:ISO-3](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-iso-3), [BD4:DOC-2](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-doc-2), [BD4:DOC-3](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-doc-3), [BD4:DOC-1](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-doc-1) (a duplicate of BD4:ISO-1), [BD4:LIM-2](archive/reviews/BOARD-PASS-4-2026-10-24.md#bd4-lim-2) (refuted once `origins.withoutCors` was removed: its route needed it); `STRICT_COOKIE_CARRIERS`; rows 36 and 44 of [the clipped capabilities](research/22_review_trajectory/clipped-capabilities.md)
- **Documented for embedders in:** [THREAT-MODEL, "Isolation of the guest from the host"](THREAT-MODEL.md#isolation-of-the-guest-from-the-host)
- **Recorded in:** the S74 entry of the backlog, on pass 4 ("After pass 4 (owner, 2026-10-24) strict mode has no cookie carrier at all", [archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s74-history))

### <a id="or-2026-11-07-served-document"></a>`OR-2026-11-07-served-document` · Sealed mode's view is a served document

- **Date:** 2026-11-07
- **Rule:** Sealed mode switches to the served-document mode ([research 20](research/20_served_document_mode/README.md)) now, without waiting for a trigger: its documents start a policy of their own, so the host page's policy is no longer inherited ([research 22](research/22_review_trajectory/README.md)).
- **Covers:** [ADR-010](ADR-010-served-document.md); [the design](design/README.md); supersedes the owner's decision to shelve the served-document mode (D6 of [research 24](research/24_sealed_mode/README.md): "The served-document mode is shelved: sealed answers research 22's trigger for the default")
- **Documented for embedders in:** [API, "Registering the element"](API.md#registering-the-element)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), "Decisions of the owner (2026-11-07)", D8; the design's index and [ADR-010](ADR-010-served-document.md) cite it. Its refinement: the design's index says it with "no `srcdoc` fallback"

### <a id="or-2026-11-07-network-modes-build-flag"></a>`OR-2026-11-07-network-modes-build-flag` · The network modes stay, behind a build flag

- **Date:** 2026-11-07
- **Rule:** Cooperative mode, worker mode and strict mode's network options (`origins`, `fetchBridge`) stay as they are, behind a build flag that is off by default.
- **Covers:** [ADR-009](ADR-009-network-modes-build-flag.md); that strict mode is behind the flag whole, so that the default build is sealed mode alone, is [`OR-2026-12-13-strict-behind-flag`](#or-2026-12-13-strict-behind-flag)
- **Documented for embedders in:** [API, "Builds"](API.md#builds)
- **Recorded in:** [research 24](research/24_sealed_mode/README.md), "Decisions of the owner (2026-11-07)", D9

### <a id="or-2026-12-13-strict-behind-flag"></a>`OR-2026-12-13-strict-behind-flag` · Strict mode is behind the build flag whole

- **Date:** 2026-12-13
- **Rule:** yes, strict behind flag
- **Covers:** [ADR-009](ADR-009-network-modes-build-flag.md), decision 4: strict mode is behind the flag whole, not only its network options, so the default build is sealed mode alone; it confirms ADR-009's reading of [`OR-2026-11-07-network-modes-build-flag`](#or-2026-11-07-network-modes-build-flag)
- **Documented for embedders in:** [API, "Builds"](API.md#builds)
- **Recorded in:** the owner's answer in the session of pull request 103, to the question whether strict mode as a whole stays behind the build flag

### <a id="or-2026-12-12-cooperative-shared-memory"></a>`OR-2026-12-12-cooperative-shared-memory` · Shared memory of a cooperative guest's workers

- **Date:** 2026-12-12
- **Rule:** in cooperative mode it is a documented limit.
- **Covers:** [BD12:REALM-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-realm-1) in cooperative mode (strict, sealed and worker mode closed it by construction)
- **Documented for embedders in:** [API, the warning of cooperative shared memory](API.md#warning-cooperative-shared-memory) and [the mode limits](API.md#mode-limits)
- **Recorded in:** the S74 entry of the backlog, on pass 12 ("in cooperative mode it is a documented limit (owner, 2026-12-12)", [archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s74-history))

## The code and the docs

### <a id="or-2026-10-18-no-lean"></a>`OR-2026-10-18-no-lean` · No Lean in the repository's checks

- **Date:** 2026-10-18
- **Rule:** No Lean in the repository's checks. This note and its proof of concept are kept as a record. The cheaper techniques it points to are planned for later (S61). The view's time budget is described as a long-run average, not a per-second bound.
- **Covers:** [research 17](research/17_formal_methods/README.md); S59
- **Documented for embedders in:** — (a decision about the repository's own checks)
- **Recorded in:** [research 17](research/17_formal_methods/README.md), "Decision (owner, 2026-10-18)"

### <a id="or-2026-10-18-finding-classes"></a>`OR-2026-10-18-finding-classes` · A fix names its class

- **Date:** 2026-10-18
- **Rule:** All recommendations adopted: round 5's fixes are made as the first slices of their classes' designs; every fix names its class and extends that class's list or structural test; the plan after round 5 is the order below (backlog S64–S69).
- **Covers:** [research 18](research/18_finding_classes/README.md); CONTRIBUTING.md, "Fixing a finding"
- **Documented for embedders in:** —
- **Recorded in:** [research 18](research/18_finding_classes/README.md), "Decided (owner, 2026-10-18)"

### <a id="or-2026-10-19-current-state-docs"></a>`OR-2026-10-19-current-state-docs` · The code and the docs state the current state only

- **Date:** 2026-10-19
- **Rule:** The code and the docs state the current state only; history is archived, and reached on demand through stable IDs. Four layers, each linking to the one below: **Code:** types, TSDoc and short comments. A comment says what holds now and why, plus a stable ID to the decision or finding (`ADR-005#…`, `R5:M-2`). Measured numbers stay only where they justify a constant today. **Reference:** generated. api-extractor and api-documenter for the public surface, with a checked-in API report that fails CI on an unreviewed public change. Tables rendered from code for config, limits, budgets, reasons and events. **Current docs:** handwritten prose, with generated regions. README, a new one-page ARCHITECTURE.md, the security and threat model, and ADRs that state each decision as it stands. **Archive:** `docs/archive/` holds review reports, finished research, done backlog items and superseded ADR text. Git history stays the final archive.
- **Covers:** [S76](archive/backlog/BACKLOG-done.md#s76); CONTRIBUTING.md, "Code and docs: the current state"
- **Documented for embedders in:** —
- **Recorded in:** the S76 entry of the backlog, "The plan (owner, 2026-10-19)" ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s76-history))

### <a id="or-2026-10-19-values-first"></a>`OR-2026-10-19-values-first` · Values first, types derived

- **Date:** 2026-10-19
- **Rule:** **Single source of truth, by construction: values first, types derived from them.** Anything a doc renders exists as a runtime value: `CONFIG_SCHEMA`, `CHANNEL_BUDGETS`, the egress table, and the new `FRAMES` table, realms registry and registries for limits, reasons and host lines. The types are derived from those values (`as const`, `typeof`, `satisfies`), so the generator imports values and needs no compiler.
- **Covers:** [S76](archive/backlog/BACKLOG-done.md#s76)
- **Documented for embedders in:** —
- **Recorded in:** the S76 entry of the backlog, "the owner's decisions on [step 0]", where the owner "adopted all of the report's recommendations" ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s76-history))

### <a id="or-2026-10-19-measured-numbers"></a>`OR-2026-10-19-measured-numbers` · A measured figure is an example, never a pin

- **Date:** 2026-10-19
- **Rule:** **B. Measured numbers.** A doc states each bound itself, rendered from code and checked by tests. A measured figure may stand beside the bound as an example, with its date and engine, but is never generated and never pinned by a test.
- **Covers:** [S76](archive/backlog/BACKLOG-done.md#s76); CONTRIBUTING.md, "Measured figures"
- **Documented for embedders in:** —
- **Recorded in:** the S76 entry of the backlog, decision B of step 0 ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s76-history))

### <a id="or-2026-10-19-budget-cost-column"></a>`OR-2026-10-19-budget-cost-column` · The budgets table's cost column states bounds only

- **Date:** 2026-10-19
- **Rule:** The column rendered from `CHANNEL_BUDGETS` states bounds only (a share, a cap, a constant). The measured figures move to a handwritten note under the table, dated and naming the engines.
- **Covers:** [`OR-2026-10-19-measured-numbers`](#or-2026-10-19-measured-numbers), which it follows
- **Documented for embedders in:** [API, "Budgets"](API.md#budgets)
- **Recorded in:** the S76 entry of the backlog, "The budgets table's cost column (owner, 2026-10-19, following B)" ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s76-history))

### <a id="or-2026-10-19-public-names"></a>`OR-2026-10-19-public-names` · Which names are public

- **Date:** 2026-10-19
- **Rule:** **C. Public names.** `StrictSandboxConfig`, `CooperativeSandboxConfig`, `WorkerSandboxConfig`, `WebSandboxEventMap` and `RpcLibraryCode` are exported as types. `ALLOWED_CAPABILITIES` is marked internal. `ElementBase` is hidden from the declaration files. **C, continued (owner, 2026-10-19).** `SandboxConfigOptions`, the base the three mode configs extend (the options every mode takes), is exported too, so the API report has no forgotten export.
- **Covers:** [S76](archive/backlog/BACKLOG-done.md#s76); the public API's report (`etc/web-sandbox.api.md`), which fails CI on a public name nobody approved
- **Documented for embedders in:** [API, "Configuration"](API.md#configuration)
- **Recorded in:** the S76 entry of the backlog, decision C of step 0 ([archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s76-history))

## The public API and its design

### <a id="or-2026-11-18-method-name-start"></a>`OR-2026-11-18-method-name-start` · The binding method is named `start`

- **Date:** 2026-11-18
- **Rule:** The binding method is named `start`.
- **Covers:** [the design](design/README.md); `WebSandbox.start`
- **Documented for embedders in:** [API, "Registering the element"](API.md#registering-the-element)
- **Recorded in:** [design/README.md](design/README.md), "Decided by the owner", as it stood at `80cf489` ("The binding method is named `start` (2026-11-18)"); the index now cites this ID

### <a id="or-2026-11-18-design-in-outline"></a>`OR-2026-11-18-design-in-outline` · The design is accepted in outline

- **Date:** 2026-11-18
- **Rule:** The owner accepted the rest of the design in outline on 2026-11-18, before its review.
- **Covers:** [the design](design/README.md), files 01 to 05, as they stood before their review (the review's answers are the next two rulings)
- **Documented for embedders in:** [API](API.md)
- **Recorded in:** [design/README.md](design/README.md), "Decided by the owner", as it stood at `80cf489` ("The owner accepted the rest of the design in outline on 2026-11-18, before its review"); the index now cites this ID

### <a id="or-2026-11-18-review-1-answers"></a>`OR-2026-11-18-review-1-answers` · The five answers of the design's review 1

- **Date:** 2026-11-18
- **Rule:** Each changes a public name or a promise the owner had accepted. The owner approved all five as recommended, on 2026-11-18. (1) The app and the grants as two arguments: `start(app, grants)`, with the types `SandboxApp` and `SandboxGrants` in place of one value with a `config` (finding 6): yes. (2) A read-only `started` on the element (finding 12): yes. (3) `GuestBytes.download()` answers a `File` named by the library, in place of a `Blob` (finding 13). **Does not do what it was for** (review 2, finding 3, run): two engines of three ignore the name. Its replacement, `save()`, is approved ([02](design/02-what-an-app-hands-over.md#guestbytes)): yes. (4) `documentUrl` optional, defaulting to the bundle's own copy of the file (finding 2): yes, once the bundlers that matter are measured to serve it; until then it stays required. **Measured** ([research 32](research/32_document_asset/README.md)): most do not, so it stays required. (5) Guest data as DOM events that do not bubble, with I5 as restated (finding 5): keep the events.
- **Covers:** [the design's index](design/README.md#decided-after-review-1); the replacement of answer 3, `save()`, is [`OR-2026-11-19-review-2-answers`](#or-2026-11-19-review-2-answers), 1; `documentUrl` stays required because [research 32](research/32_document_asset/README.md) measured that most bundlers do not serve the file
- **Documented for embedders in:** [API, "Registering the element"](API.md#registering-the-element)
- **Recorded in:** [design/README.md](design/README.md), "Decided after review 1": its first paragraph as it stood at `80cf489` (it now cites this ID), and the table's Decision and Decided columns

### <a id="or-2026-11-19-review-2-answers"></a>`OR-2026-11-19-review-2-answers` · The six answers of the design's review 2 and the first two steps

- **Date:** 2026-11-19
- **Rule:** The owner approved each as recommended, on 2026-11-19. (1) `GuestBytes.save(): void` in place of `download()` (review 2, finding 3): yes. (2) `commitGuestWrites()` commits all of its list or none, and answers `boolean` (review 2, finding 10): yes. (3) A host page that is not on `http(s)` (review 2, finding 13; [research 34](research/34_non_http_host/README.md)): no `srcdoc` path. `documentUrl` is `http(s)`, or a URL of the host page's own origin where that origin is not opaque (Electron's `file:` and an app's own standard scheme, where the guard was measured to hold); a browser's `file:` page and an extension's page name an `http(s)` copy ([03](design/03-served-document.md#the-public-surface); [05](design/05-build-order.md), 3.10, built as `documentUrlRefusal`: the page's own origin as it reads it, `self.origin`, neither `"null"` nor an extension's). (4) A `Blob` or a `File` crosses in neither direction, where the design asked for the guest's direction only: yes: the measure is one list for both directions. (5) `links` in strict mode as in sealed mode: yes: the mechanism is the view's, which both modes share. (6) Steps 1 and 2 are merged before step 3.2, and step 3 has a pull request of its own: yes: between 3.2 and 3.6 the branch is in an intermediate state ([05](design/05-build-order.md)).
- **Covers:** [the design's index](design/README.md#decided-after-review-2-and-the-first-two-steps); `documentUrlRefusal` (answer 3)
- **Documented for embedders in:** [API, "Registering the element"](API.md#registering-the-element)
- **Recorded in:** [design/README.md](design/README.md), "Decided after review 2 and the first two steps": its first sentence as it stood at `80cf489` (it now cites this ID), and the table's Decision and Decided columns

### <a id="or-2026-11-30-termination-holds"></a>`OR-2026-11-30-termination-holds` · A termination holds until `reset()`

- **Date:** 2026-11-30
- **Rule:** a termination holds until `reset()`, whatever the element's moves.
- **Covers:** S107 ([archived](archive/backlog/BACKLOG-done.md#s107), "option 1"); [ADR-003](ADR-003-lifecycle-and-liveness.md)
- **Documented for embedders in:** [API, "Lifecycle"](API.md#lifecycle)
- **Recorded in:** [ADR-003](ADR-003-lifecycle-and-liveness.md)'s status line, and S107's "Done (owner, 2026-11-30): option 1, a termination holds until `reset()`"

## The scope of the board

### <a id="or-2026-10-19-review-board"></a>`OR-2026-10-19-review-board` · A final independent review board

- **Date:** 2026-10-19
- **Rule:** an independent adversarial review board of the whole repository and its docs, with reviewers from several model families (Opus, Sonnet and Haiku; S60's independent reviews are folded in), once S65, the rest of S61, S76 and S60 are merged.
- **Covers:** [S74](BACKLOG.md#s74), [S60](BACKLOG.md#s60)
- **Documented for embedders in:** [THREAT-MODEL, "Accepted risks and open items"](THREAT-MODEL.md#accepted-risks-and-open-items) (the S74 row)
- **Recorded in:** the heading of S74 in the backlog as it stood, kept in [archive/backlog/BACKLOG-history.md](archive/backlog/BACKLOG-history.md#s74-history) ("after every phase is done (owner, 2026-10-19)"), the first paragraph of [S74](BACKLOG.md#s74), and S60

### <a id="or-2026-10-24-board-scope"></a>`OR-2026-10-24-board-scope` · The board's scope is sealed mode

- **Date:** 2026-10-24
- **Rule:** The board clears after two consecutive clean passes, and only findings that reach sealed mode, the default (at its default configuration, or with its own opt-ins), count toward one: a data finding that reaches only strict mode's network options (`origins`, `fetchBridge`) is fixed or documented as a limit of those options.
- **Covers:** [S74](BACKLOG.md#s74)
- **Documented for embedders in:** [THREAT-MODEL, "The review board's scope is sealed mode"](THREAT-MODEL.md)
