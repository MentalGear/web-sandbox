# Design: one app per element, the hand-offs, and the served document

**Status: built, and reviewed by the S74 board's passes 8 to 13.** The code as it is: [API.md](../API.md), [THREAT-MODEL.md](../THREAT-MODEL.md),
[ARCHITECTURE.md](../../ARCHITECTURE.md). Steps 1 to 4 of [05](05-build-order.md) are built, each row marked so, and the
view's value model for form controls ([04](04-forms-and-autofill.md)); step 5, the review, is done (the board's passes 8 to 13, [BACKLOG S74](../backlog/S74.md#s74)).

**The owner's rulings** ([RULINGS.md](../RULINGS.md)). Sealed mode alone is the default build ([ADR-009](../ADR-009-network-modes-build-flag.md)):
the ruling puts cooperative mode, worker mode and strict mode's network options behind the build flag
([`OR-2026-11-07-network-modes-build-flag`](../RULINGS.md#or-2026-11-07-network-modes-build-flag)), and strict mode whole
([`OR-2026-12-13-strict-behind-flag`](../RULINGS.md#or-2026-12-13-strict-behind-flag)). Sealed mode's document becomes a static file the embedder serves,
with its policy in a `<meta>` tag and no `srcdoc` fallback ([`OR-2026-11-07-served-document`](../RULINGS.md#or-2026-11-07-served-document)). The binding method is named `start`
([`OR-2026-11-18-method-name-start`](../RULINGS.md#or-2026-11-18-method-name-start)). The rest of the design was accepted in outline before its review ([`OR-2026-11-18-design-in-outline`](../RULINGS.md#or-2026-11-18-design-in-outline)), and the five
answers of the review that change a public name or an accepted promise approved after it ([`OR-2026-11-18-review-1-answers`](../RULINGS.md#or-2026-11-18-review-1-answers);
[below](#decided-after-review-1)).

**Reviewed.** Three adversarial reviews of the design ([1](../archive/reviews/DESIGN-REVIEW-1.md),
[2](../archive/reviews/DESIGN-REVIEW-2.md), [3](../archive/reviews/DESIGN-REVIEW-3.md), with their
probes beside them) are archived, and so is what each changed ([the index as it stood then](../archive/design/INDEX-2026-11.md)).
Three answers of review 2 change a public name or a decision the owner made: the owner approved all three
([`OR-2026-11-19-review-2-answers`](../RULINGS.md#or-2026-11-19-review-2-answers); [decided after review 2](#decided-after-review-2-and-the-first-two-steps)).

**Measured as drawn.** [Research 31](../research/31_served_startup/README.md) built the served document's shape and
start-up order as a fixture on the three engines; [what it changed](../archive/design/INDEX-2026-11.md#what-research-31-changed).

## What the design is for

Seven review passes found the same three kinds of finding in sealed mode, and each kind has one root:

| Kind of finding | Root | This design's answer |
| :--- | :--- | :--- |
| One app's methods, files, pending writes or late calls reach the next app on the same element | An app is assembled on the element in several calls, and nothing ends what the last app left | [01](01-one-element-one-app.md): one element runs one app, given once |
| The embedder turns guest data into something with the host page's authority (a navigation, a `blob:` document, a typed file), and the documented recipe for it is wrong | Guest data arrives as ordinary data, and every step that carries authority is hand-written by the embedder | [02](02-what-an-app-hands-over.md): the steps that carry authority are the library's; guest data stays data |
| The sandbox's documents inherit the host page's context (its policy, its origin's records, its realm's parsers) | The view is a `srcdoc` document, which is the host page's in every way the browser inherits | [03](03-served-document.md): the view lives in a served file whose only policy is its own, and guest content never runs with an origin's authority |

A fourth, found while measuring the third: the browser's autofill writes the user's data into a guest's form fields.
That one is built ([04](04-forms-and-autofill.md)) and is here because the served document depends on it.

## The files

| File | Holds |
| :--- | :--- |
| [01-one-element-one-app.md](01-one-element-one-app.md) | `start()`, the app and the embedder's grants, what leaves the element, the lifecycle, commits, events |
| [02-what-an-app-hands-over.md](02-what-an-app-hands-over.md) | `links`, no `Blob` from the guest, a write's type, `GuestBytes`, `unknown`, the registry of guest values |
| [03-served-document.md](03-served-document.md) | `sealed-document.html`, `documentUrl`, who is trusted with it, what is inside the file, the start-up order and gates, the thinner host |
| [04-forms-and-autofill.md](04-forms-and-autofill.md) | The value model (built), and what the served document still has to show for it |
| [05-build-order.md](05-build-order.md) | The order of the work, the tests each step brings, what is measured before what is promised |
| [The invariants](../THREAT-MODEL.md#the-invariants-of-one-app-per-element) | I1 to I18, each with its rung and its structural test, in the threat model |
| [The reviews and the index's history](../archive/design/INDEX-2026-11.md) | what the three reviews changed, and what research 31 changed; the reviews are in [archive/reviews](../archive/README.md#reviews) |

## Decided after review 1

Each changes a public name or a promise the owner had accepted. The owner approved all five as recommended
([`OR-2026-11-18-review-1-answers`](../RULINGS.md#or-2026-11-18-review-1-answers)); the table keeps the alternatives not chosen.

| # | Decision | Decided | The alternative, not chosen |
| :--- | :--- | :--- | :--- |
| 1 | The app and the grants as two arguments: `start(app, grants)`, with the types `SandboxApp` and `SandboxGrants` in place of one value with a `config` (finding 6) | yes | `links`, `guestWrites` and `capabilities` stay in the value an app bundle is naturally stored as, and "the embedder lists the links" is a convention |
| 2 | A read-only `started` on the element (finding 12) | yes | an embedder cannot tell a new element from a bound one outside its document, and a framework's double set-up has no guard to write |
| 3 | `GuestBytes.download()` answers a `File` named by the library, in place of a `Blob` (finding 13). **Does not do what it was for** (review 2, finding 3, run): two engines of three ignore the name. Its replacement, `save()`, is approved ([02](02-what-an-app-hands-over.md#guestbytes)) | yes | the name stays the embedder's to choose, and the natural choice is the guest's path |
| 4 | `documentUrl` optional, defaulting to the bundle's own copy of the file (finding 2) | yes, once the bundlers that matter are measured to serve it; until then it stays required. **Measured** ([research 32](../research/32_document_asset/README.md)): most do not, so it stays required | every embedder names a URL, and may name one on a host that adds a trust root |
| 5 | Guest data as DOM events that do not bubble, with I5 as restated (finding 5) | keep the events | handlers given with the grants, called by the element, so that no event object travels the tree |

## Decided after review 2 and the first two steps

The owner approved each as recommended ([`OR-2026-11-19-review-2-answers`](../RULINGS.md#or-2026-11-19-review-2-answers)); the table keeps the alternatives not chosen.

| # | Decision | Decided | The alternative, not chosen |
| :--- | :--- | :--- | :--- |
| 1 | `GuestBytes.save(): void` in place of `download()` (review 2, finding 3) | yes | `download()` stays, and the name holds only when the embedder copies it into a link's `download` attribute |
| 2 | `commitGuestWrites()` commits all of its list or none, and answers `boolean` (review 2, finding 10) | yes | stale values are skipped one by one, and the embedder cannot tell which were committed |
| 3 | A host page that is not on `http(s)` (review 2, finding 13; [research 34](../research/34_non_http_host/README.md)) | no `srcdoc` path. `documentUrl` is `http(s)`, or a URL of the host page's own origin where that origin is not opaque (Electron's `file:` and an app's own standard scheme, where the guard was measured to hold); a browser's `file:` page and an extension's page name an `http(s)` copy ([03](03-served-document.md#the-public-surface); [05](05-build-order.md), 3.10, built as `documentUrlRefusal`: the page's own origin as it reads it, `self.origin`, neither `"null"` nor an extension's) | a `srcdoc` path for those pages, which keeps the code step 4 deletes |
| 4 | A `Blob` or a `File` crosses in neither direction, where the design asked for the guest's direction only | yes: the measure is one list for both directions | a direction in the measure, and a host's `Blob` reaches the guest |
| 5 | `links` in strict mode as in sealed mode | yes: the mechanism is the view's, which both modes share | sealed mode alone, and a second egress table |
| 6 | Steps 1 and 2 are merged before step 3.2, and step 3 has a pull request of its own | yes: between 3.2 and 3.6 the branch is in an intermediate state ([05](05-build-order.md)) | one pull request until step 3 is whole |

## What the design does not do

- It does not stop the embedder's own code. A host method is the embedder's code with the page's rights, and
  `window.open(String(argument))` in one still works.
- It does not protect the app from the host that serves the file. Whoever answers `documentUrl` receives the app's
  files and its ports ([03](03-served-document.md#who-is-trusted-with-the-app)).
- It does not give the host page its thread back. On Firefox, WebKit, Safari, Android WebView and Chromium's headless
  shell the view shares the host page's thread wherever the served file lives
  ([research 28](../research/28_served_topology/README.md), Q4).
- It does not reach a browser extension. An extension with access to the page reads and writes every frame of it, the
  view included.
- It does not remove the permission state keyed to the top-level page (geolocation, on Chromium's view and WebKit's
  worker), and an opaque origin alone does not stop credentialed requests: the policy's `connect-src 'none'` does.
- It does not cover the network modes. Strict, cooperative and worker mode keep the documents they have; they lose the
  same members of the element ([01](01-one-element-one-app.md)), so that there is one element API.

## Not measured

Stated once here; each file repeats what concerns it.

- Safari on macOS and iOS, and Android, for everything: the served file, the popup blocker, autofill.
- The served file as it will ship: one static file per library version, with the library's real bootstrap. Research
  28's spike served the library's per-build wrapper; research 31 built this design's shape and start-up as a fixture,
  with no bundle of the library's.
- The policy check in a page that is hidden (a tab in the background) on Firefox and WebKit, whose pages the test driver
  keeps visible; on Chromium it is measured, and on an `https:` host page on all three
  ([03](03-served-document.md#policy-check-as-built)).
- `links` as designed: the click as the request, in the served file. Research 30 measured a call from the worker, in
  today's view.
- Autofill inside the served file, with the value model, in Safari, and Firefox's saved cards (measured on Chromium 158
  and Firefox 159; Playwright's WebKit has no autofill: [research 29](../research/29_autofill/README.md#measured-in-the-served-document)).
- A password manager's extension, and one when another site frames the served file.
- The check of the file on a network with latency (step 3.3 measured it on loopback, with what stands in its path on a
  host page).
- Report-only headers on the file that are not Content-Security-Policy.
- Extensions on Firefox, WebKit and Safari, and Tauri and Capacitor, as host pages (research 34 measured a browser's
  `file:` page, a Chromium extension and Electron).
