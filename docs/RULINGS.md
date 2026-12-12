# The owner's rulings

A ruling is a dated decision of the owner's about what counts as a finding and what is accepted as a documented limit.
The review board, the agents and the docs apply rulings and cite them by ID; none of them changes one. A ruling is
added, changed or withdrawn only by the owner's word, and a new one is entered here with its date. The board's
procedure (what a clean pass is made of, how fix batches run) is in [CONTRIBUTING.md](../CONTRIBUTING.md#availability-findings-owner-2026-10-20);
this page holds the decisions that procedure applies.

An ID has the form `OR-<date>-<slug>` (`OR-2026-12-06-keys`) and resolves to its entry here (`docs/ids.ts`). **Rule** is
the owner's text, kept as stated where it was first written down (the parenthesis that named the date and the findings
is the **Date** and **Covers** fields); **Reason** is given only where the text gives one; **Documented for embedders
in** says where an embedder reads the limit.

- [What counts as a finding](#what-counts-as-a-finding)
- [Availability](#availability)
- [The host page's scroll and overlap](#the-host-pages-scroll-and-overlap)
- [What a guest never gets](#what-a-guest-never-gets)
- [The scope of the board](#the-scope-of-the-board)

## What counts as a finding

### <a id="or-2026-10-21-board-clean"></a>`OR-2026-10-21-board-clean` · What a clean pass is

- **Date:** 2026-10-21
- **Rule:** A board pass is **clean** when none of its confirmed findings leaks data or can manipulate it, at any severity, a docs gap that leads embedders into such a leak included. A DoS or availability finding, the exception 3 kind (a budget failing open with only an availability effect) included, is backlogged: it does not count against a pass and keeps the severity the verifier confirmed. Docs drift, test gaps and correctness bugs with no data effect do not count either, and are fixed right away where that makes sense.
- **Covers:** [S74](BACKLOG.md#s74)
- **Documented for embedders in:** [THREAT-MODEL, "Reporting and fixing a finding"](THREAT-MODEL.md#reporting-and-fixing-a-finding)

### <a id="or-2026-11-29-autofill-presence"></a>`OR-2026-11-29-autofill-presence` · Whether an autofill field holds a value

- **Date:** 2026-11-29
- **Rule:** Whether a field of the user's autofill data holds a value is not a leak; its values, and anything that reveals a value's content or length, are.
- **Covers:** —
- **Documented for embedders in:** [API, "Forms and the browser's autofill"](API.md#forms-and-the-browsers-autofill)

### <a id="or-2026-11-30-low-by-nature"></a>`OR-2026-11-30-low-by-nature` · Leaks that are low by their nature

- **Date:** 2026-11-30
- **Rule:** Some leaks are low severity by their nature: the state of a permission the user granted the host page's origin (granted, denied or prompt, with no data behind it), and data the user moves into the sandbox by their own gesture on it (a drop of their drag, as the operating system delivers it to any frame). They are rated low and still fixed or documented, as the board's rule says.
- **Covers:** —
- **Documented for embedders in:** [THREAT-MODEL, "The host page's context"](THREAT-MODEL.md#the-host-pages-context)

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

## Availability

### <a id="or-2026-10-20-availability"></a>`OR-2026-10-20-availability` · Slowing the host page is documented, not mitigated

- **Date:** 2026-10-20
- **Rule:** A finding whose only effect is that the guest slows the host page (CPU share, stalls, memory) is **documented, not mitigated further**, when both hold: the cost is bounded, by a documented limit or by the caps on what the view and the guest can hold; and the embedder can end it, since `terminate()`, or removing the element, gives the host page back. Such a finding is at most medium.
- **Reason:** The view shares the host page's thread on Firefox, WebKit, Safari, Android WebView and Chromium's headless shell, so no budget of the library's removes that cost: past a stated bound, chasing it gives diminishing returns.
- **Covers:** [S69](BACKLOG.md#s69)
- **Documented for embedders in:** [API, "The view's cost to the host page"](API.md#the-views-cost-to-the-host-page) and [the budgets table](API.md#budgets)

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
- **Documented for embedders in:** [API, the `autoResize` option](API.md#registering-the-element)

### <a id="or-2026-12-05-focus-navigation"></a>`OR-2026-12-05-focus-navigation` · Tab and the keys that move focus

- **Date:** 2026-12-05
- **Rule:** Tab and the other keys that move focus to another control are the user's own navigation: their reveal scrolls the host page as in any frame, wherever the guest placed the control, and does not count.
- **Covers:** —
- **Documented for embedders in:** [API, "Warning: some acts of the user's on the app's controls scroll your page"](API.md#warning-acts-scroll)

### <a id="or-2026-12-06-keys"></a>`OR-2026-12-06-keys` · A user's key in a field of the sandbox

- **Date:** 2026-12-06
- **Rule:** A user's key in a field of the sandbox scrolls the host page to that field's caret, as in any frame: the guest places the field and its caret anywhere in its own box, so it chooses the amount, within what brings a point of the element's box into the window, and the library does not check a key against where the field is, since a caret's place inside a field cannot be read. It is documented with the embedder's measures and does not count. A scroll of the host page with no act of the user's is not this, and is fixed.
- **Reason:** A caret's place inside a field cannot be read, so a key cannot be checked against where the field is.
- **Covers:** [BD12:EMBEDDER-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-1), [BD12:EMBEDDER-3](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-3)
- **Documented for embedders in:** [API, "Warning: some acts of the user's on the app's controls scroll your page"](API.md#warning-acts-scroll)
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
- **Documented for embedders in:** [THREAT-MODEL, "Out of scope, and what the embedder must do"](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do); [API, "Ask for the user's trust in a modal dialog"](API.md#modal-prompts)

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

## The scope of the board

### <a id="or-2026-10-24-board-scope"></a>`OR-2026-10-24-board-scope` · The board's scope is sealed mode

- **Date:** 2026-10-24
- **Rule:** The board clears after two consecutive clean passes, and only findings that reach sealed mode, the default (at its default configuration, or with its own opt-ins), count toward one: a data finding that reaches only strict mode's network options (`origins`, `fetchBridge`) is fixed or documented as a limit of those options.
- **Covers:** [S74](BACKLOG.md#s74)
- **Documented for embedders in:** [THREAT-MODEL, "The review board's scope is sealed mode"](THREAT-MODEL.md)
