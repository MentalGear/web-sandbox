# 03 · The served document

**Status: built** (every row of [step 3](05-build-order.md#step-3--the-served-document), each with an "As built" note here
that says what holds). This file is the mechanism of [ADR-010](../ADR-010-served-document.md), which holds the decision,
its reasons and its consequences. [The invariants](../THREAT-MODEL.md#the-invariants-of-one-app-per-element) I11 to I15 and I18 are this file's; the owner's
decisions are in [the folder's index](README.md); what the reviews changed is [archived](../archive/design/INDEX-2026-11.md).
The measurements are [research 27](../research/27_served_document_headerless/README.md) and
[research 28](../research/28_served_topology/README.md), on Chromium 159, Firefox 159 and WebKit 27.2,
[research 31](../research/31_served_startup/README.md), which built this file's shape and start-up as a fixture on the
same three engines, and [research 32](../research/32_document_asset/README.md) on the bundlers.

## The root

Sealed mode's view is a `srcdoc` document today. A `srcdoc` document is the host page's in every way the browser
inherits: its Content-Security-Policy applies to it, its Trusted Types policy governs how the library writes it, and the
library's code that prepares guest content runs in the host page's realm. `INHERITED_CONTEXT`
(`src/lib/inherited-context.ts`) lists what the sandbox inherits, row by row, and much of sealed mode's code exists to
step around one row or another.

The owner's decision ([`OR-2026-11-07-served-document`](../RULINGS.md#or-2026-11-07-served-document)): the view's document is a static file the embedder serves, with its own policy in a `<meta>`
tag. No response headers are needed, and there is no `srcdoc` fallback in the default build.

## The public surface

```ts
defineWebSandbox(options: { tagName?: string; documentUrl: string | URL }): typeof WebSandbox
```

| Piece | What it is |
| :--- | :--- |
| `sealed-document.html` | One static file per library version, the same in both builds, shipped in the package and exported as `./sealed-document.html`. The embedder serves it unchanged |
| `documentUrl` | Where the embedder serves it. Given once, at registration, and required. A relative one is resolved against the document's own URL (`document.URL`), never its base URL: a `<base>` element, which markup injection can add without any script, would otherwise point every element of the page at another host (review 2, finding 1). It must be `http:` or `https:`, and carries no user name, password or fragment; anything else throws. It may carry a query, and a path of the embedder's choosing |
| New termination reasons | Named when built. The cases: the file is not the library's (missing, another page, modified, another version's, each named where [the check of the file](#the-check-of-the-file) can read it); a policy that is not the file's own is in force; the document did not answer; a start-up gate failed |

- `documentUrl` is not part of the app or the grants ([01](01-one-element-one-app.md#startapp-grants)): data that
  describes an app can never choose the document that renders it.
- A second `defineWebSandbox()` for a tag that is already defined does nothing when its `documentUrl` is the same, and
  throws when it differs.
- **One text in both builds.** Today the view's bootstrap differs between the builds: the build with the network modes
  adds the fetch bridge's branch (`viewBootstrapSource`). Sealed mode has no bridge, so its view's bootstrap is the
  form without it in both builds, and the file is generated from that one text (I12).
- **A file of another version.** The view announces the library version its bootstrap was built for, a constant
  written into it, before the host page sends anything of the guest's ([below](#the-start-up-order)). So an old file in
  a cache ends with a named reason, not with a view that half works. This is a check of the version an honest copy
  states about itself, and of nothing else; [the check of the file](#the-check-of-the-file) is the one that reads its
  bytes. Serving the file at a URL that changes with the version (a hashed asset, or a query) avoids the stale copy.
  It is a constant because the view cannot compute a digest everywhere: under a host page that is not a secure context
  (`http:` on a name that is not loopback), `crypto.subtle` was undefined in the view on all three engines (research 31,
  Q1b).
- **Schemes.** `documentUrl` is on `http:` or `https:`, or of the host page's own origin where that origin is neither
  opaque nor an extension's (as built, below), and there is no `srcdoc` fallback ([`OR-2026-11-07-served-document`](../RULINGS.md#or-2026-11-07-served-document)). A host page that is
  not on `http(s)` itself (a `file:` page, a browser extension's own page, an app shell on a scheme of its own) names
  an `http(s)` copy of the file: with one, the design ran from every such host page tried, a `file:` page on all three
  engines, a Chromium extension's page and Electron ([research 34](../research/34_non_http_host/README.md), measured). With the file beside the host page instead:
  - **a browser's `file:` page**: the view, the worker, the ports and the gates work, but the guard cannot: `self.origin`
    reads `"null"` there with the sandbox and without it, on all three engines, so I14 does not hold, and on Chromium
    and WebKit the host page cannot read the file for [the check](#the-check-of-the-file);
  - **a Chromium extension**: the file runs only as a sandbox page of the manifest with a narrowed policy (the
    extension's own policy refuses its scripts anywhere else, and the default sandbox policy refuses the worker, which
    the policy check reports), and there a request of a guest realm for the extension's own files passes the `<meta>`;
  - **Electron**, on `file:` and on a standard, secure scheme of the app's: everything held, the guard included, since
    a document's origin there is not `"null"`.

  Today's build, for comparison, runs sealed mode on a browser's `file:` page only as one classic script (the published
  module loads there on Firefox alone), on Electron, and in an extension only as a sandbox page with a narrowed policy.
  The owner's decision ([`OR-2026-11-19-review-2-answers`](../RULINGS.md#or-2026-11-19-review-2-answers), 3): no `srcdoc` path, and `documentUrl` may also be a URL of the host page's own origin where that
  origin is not opaque, which admits Electron and no browser's `file:` page
  (built as [05](05-build-order.md)'s 3.10).

  **As built (step 3.10).** One rule, `documentUrlRefusal` (`src/lib/document-url.ts`), in the function that reads
  `documentUrl` before anything is defined or stored: `http:` or `https:` on any host page; or else the URL's scheme,
  host and port are the host page's own origin as the page reads it (`self.origin`), and that origin is neither `"null"`
  nor a browser extension's (`EXTENSION_SCHEMES`); no user name or password, and no fragment. The page's address and
  origin are read once, together (`hostPage()`: `document.URL` and `self.origin`). What the text above left open:

  - **"Own origin" is the page's reading, never the URL parser's.** The parser's `origin` of a `file:` URL is `"null"`
    in some engines (so it equals an opaque page's) and `"file://"` in others, that of a `blob:` URL is its creator's
    (so it equals an `http(s)` page's), and that of an app shell's scheme is `"null"` wherever the engine does not know
    the scheme as standard. So the URL's side is built from its own scheme and host (`scheme://host[:port]`), which
    never reads `"null"` and never another scheme's origin, and is compared with `self.origin`, which the browser
    computes from the document's real origin: a browser's `file:` page reads `"null"` (refused, the guard cannot hold
    there), Electron's reads `"file://"` and an app shell's `"app://bundle"` (admitted, the guard measured to hold).
  - **An extension's page is not opaque**, so "own origin, not opaque" alone would admit it; decision 3 sends it to an
    `http(s)` copy, since the file runs there only as a sandbox page with a narrowed policy, where the guest's realms
    read every file of the extension under the `<meta>` (research 34). So the rule refuses the browsers' extension
    schemes by name (`chrome-extension:`, `moz-extension:`, `safari-web-extension:`), with a reason of their own.
    That is a list of names, not a construction: the page reads nothing that tells an extension's page from an app
    shell's, so an extension scheme a browser adds needs a row in `EXTENSION_SCHEMES`. `documentUrl` is the embedder's
    own value, so the list keeps an embedder from a wrong deployment and is no boundary against the guest.
  - **Each refusal names what to do.** An opaque host page (a browser's `file:` page, a sandboxed frame, a `data:` page)
    and an extension's page are refused with the rule that names an `http(s)` copy of the file; a URL off `http(s)` of
    another origin than the page's (a `blob:` or `data:` URL, another scheme, another host) with the rule of the origin.
  - **The check of the file** is unchanged: on a scheme whose requests the page's `fetch` cannot make (a browser's
    `file:` page on Chromium and WebKit, research 34), the request fails and there is no check; on Electron's `file:`
    and its `app:` (registered with `supportFetchAPI`) the page reads the file, and the check is the one of an
    `http(s)` URL.

  The specs: `test/unit/document-url.test.ts` (the rule over every scheme against every kind of host page origin),
  `test/unit/document-check-own-scheme.test.ts` (the check on an app shell's scheme, refused and answered),
  `test/e2e/document-url-host.spec.ts` (three engines: a browser's `file:` page with the file beside it, a page a
  `sandbox` policy makes opaque and a `data:` page, each refused and each ready with an `http` copy; an `http` page's
  `file:` and own `blob:` URL refused), and research 34's Electron probe against the library
  ([`probe-electron-library.mjs`](../research/34_non_http_host/probe-electron-library.mjs)).

"No backend, no server config" becomes "one static file, no response headers that set a policy on it"
([below](#the-policies-in-force)).

## Who is trusted with the app

The element frames whatever answers `documentUrl`, and sends the document there the app's files, its ports and, through
the ports, the reach of its host methods. A frame's content cannot be checked from outside: there is no integrity
attribute for a frame, and a cross-origin document cannot be read. So the host that answers `documentUrl` is trusted
with the app, exactly as the host that serves the library's own script is. A documented limit.

- **On the origin that serves the library's script, the file adds no one to trust.**
- **A second hostname adds a host that is trusted with the app.** A name that later points somewhere else (a deleted
  bucket behind a CNAME, a CDN's copy) hands the app to whoever answers. [Below](#optional-the-file-on-a-second-hostname).
- **`documentUrl` stays required.** The owner's decision ([`OR-2026-11-18-review-1-answers`](../RULINGS.md#or-2026-11-18-review-1-answers), 4) made it optional,
  defaulting to the bundle's own copy (`new URL('./sealed-document.html', import.meta.url)`), once the bundlers were
  measured to serve it. Research 32 measured them: Vite's production build and Next.js serve the file unchanged by
  default; webpack's production build minifies it, Rollup, esbuild and Bun do not copy it, and Vite's dev server,
  Parcel and Bun's dev server rewrite it, with no setting found for the last three. So the condition does not hold. The
  docs carry a recipe per bundler, and the plainest, which no bundler's handling of an imported asset touches: the
  file goes into the directory the site serves static files from, and is not imported (a dev server's static directory
  is not measured).

## The check of the file

Tools treat a file named `.html` as a page to process: research 32 found a dev server that inserts its client's script
ahead of the file's policy tag, a bundler that minifies the file and one that rewrites it. A site-wide policy header
that refuses the view's bootstrap stops the view before it can say anything (review 2, finding 5), and a server that
answers every path with the app's own page answers this one too. From outside the frame all of these look alike: no
answer.

So, once per registration and before the first frame, the element requests `documentUrl` itself where it can read the
answer (the same origin, or a server that allows it), and compares the whole file's digest with the constant the library
was built with, and reads the response's headers.

| What it finds | The build ends with |
| :--- | :--- |
| no file, or a type that is not HTML | the file is missing |
| other bytes | the file is not the library's: modified, or another version's (the reason names the tools that rewrite HTML) |
| a `Content-Security-Policy` or `Content-Security-Policy-Report-Only` header, `X-Frame-Options`, a `frame-ancestors` | that header, by name |

- **A check, for honest deployments.** It reads what the server answers this request; a hostile server answers the
  frame differently. It adds no trust and removes none: the file's host is trusted either way (above).
- **Where the answer cannot be read** (another origin without permission to read, or a host page whose own policy
  refuses the request) there is no check, and the cases above end as "the document did not answer", whose text lists
  them.
- The request carries no credentials, and its result is kept for the registration.
- **It is the only check that sees the file's bytes.** A copy that lost its guard, or whose view lost its `sandbox`
  attribute, differs from the library's file in nothing the view or the worker can observe from inside
  ([the guard](#inside-the-file)); and the headers [the policy check](#the-policies-in-force) cannot provoke are named
  only here.

**Measured** (research 31, Q1): a host page's `fetch()` of the file read the status, the content type,
`X-Frame-Options`, `Content-Security-Policy` with its `frame-ancestors`, `Content-Security-Policy-Report-Only` and the
body, on all three engines, so each case of the table can be told from the others before the file is framed, and under
a report-only header no canary's report is ever sent.

**As built (step 3.3).** `src/lib/document-check.ts`, with the reasons `documentMissing`, `documentNotHtml`, `documentChanged`,
`documentFrameAncestors`, `documentFrameOptions`, `documentCsp` and `documentCspReportOnly`; the specs are
`test/e2e/served-file-check.spec.ts` (three engines), `test/unit/document-check.test.ts`,
`test/unit/document-check-kept.test.ts` and `test/unit/lifecycle-file-check.test.ts`. What the text above left open:

- **How the library knows the file's bytes: one generation, given to every loader.** The file's bytes depend on how the
  view's functions are printed, which is the printing of whatever loaded the sources: Bun's for the build, Vite's for
  the e2e server's pages, vitest's for the unit tests. So no copy of the library computes the digest from its own
  sources, and none carries the file's text. `servedDocument()` (`scripts/served-document.ts`) runs the generator the way
  the build does (Bun, from the sources on disk, in a process of its own) and hashes it with the library's own
  synchronous SHA-256 (`documentDigest`, which the check uses as well: `crypto.subtle` is absent on an insecure host
  page). The build writes those bytes into `dist/` and defines their digest in the bundle, and refuses to write a
  bundle that does not hold it; Vite's server and vitest put the same digest into `src/lib/document-digest.ts` as they
  serve it (`servedDocumentDigestPlugin`), and again after any file of `src/` changed. So the digest and the file cannot
  disagree in the bundles of either build, in Vite's server or in vitest, and a reused e2e server whose `dist/` was
  rebuilt from the current sources accepts the file, while one whose `dist/` is older than the sources refuses it,
  `documentChanged`, rather than run a view of other sources. A loader that gives no digest ends the build instead of
  passing a file it cannot compare. Rejected: a checked-in constant kept equal by a test (it is the third copy of what
  the generator already decides); generating the file in the browser (the bundle would carry the view's text, which [a
  thinner host](#a-thinner-host) takes out of it).
- **When, and what the first build waits for: the build's first step, before anything is prepared or framed.** The
  request is made by the first build that needs it, not by `defineWebSandbox()`: a page that registers and never starts
  a sealed app makes none. That build is `loading` from its start, arms its load deadline once (the deadline bounds the
  wait as well), and its build effect runs only when the check answers: the lifecycle's input `fileChecked` and effect
  `checkFile`, so terminate(), reset() and removal during the wait end it as any `loading` build, and the answer that
  comes after is stale (the reducer drops it; the model in `test/model/` holds the element to it, and to never being
  `ready` before the check answered). A file found wrong is therefore never framed, so a fallback page's own scripts never
  run in the element's frame. Rejected: framing in parallel and holding the view's announcement until the check answers.
  It saves the request's time on the first build only, and it loads a document known wrong where the check can read it,
  and makes "the document did not answer" race the check's reason. Builds that wait at once share one request.
- **Kept for the registration: an answer, for the page's life; no answer is not kept.** A pass or a finding is the
  registration's (one registration per page): every later build of every element frames at once after a pass, and is
  refused at once, with the same reason and no request, after a finding. A finding stays until the page loads again:
  the comparison is with the library this page loaded, and a deploy that fixes the file is one a page loads (a deploy of
  a new version, seen by a page that still runs the old library, is a real mismatch until then). A request that was not
  answered (a network failure, a refusal by the page's own `connect-src`, another origin that does not allow the read,
  which `fetch` does not tell apart) is no answer: the next build asks again. Under a `connect-src` that refuses
  `documentUrl` that is one violation, and one report to the page's endpoint naming `documentUrl`, per build.
- **What the request carries and inherits** (`INHERITED_CONTEXT`, the rows `hostRealmGlobals`, `serviceWorker` and
  `cspFetch`): `credentials: 'omit'` (the frame, credentialless on Chromium, gets no cookie either), no referrer, the
  redirects and the HTTP cache as the frame's navigation has them, and one header of its own, a navigation's `Accept: text/html`
  (CORS-safelisted, so no preflight), so a server that answers by what is accepted answers as it answers the frame. It is
  made with the platform's `fetch` as the library's module found it when it was evaluated: a wrapper the page installs
  afterwards never sees it, one installed before is the page's `fetch` to the library and adds what it adds (measured:
  the Authorization header of such a wrapper reached the server; none from one installed after). That stays a
  documented limit (docs/API.md, the registration section, says how to avoid it). A `documentUrl` on another origin is a
  CORS request, which the browser sends with `Origin: <the page's origin>`, never a path or a query, to the file's host:
  the one fact of the page's that the check adds to what the frame's own request carries (it has no referrer), told to the
  host that serves the app and is [trusted with it](#who-is-trusted-with-the-app) ([BD12:EGRESS-1](../archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-egress-1)). An `XMLHttpRequest` is no better (the
  page can wrap it as well), and a `fetch` taken from a fresh realm, a same-origin `about:blank` frame of the host page's,
  would make the library's one frame that is not a sandbox's (`test/unit/frame-isolation.test.ts` holds every frame of
  `src/` to being one), would still be under a Service Worker that controls the page, and would not stop a page that
  patches frame creation: the wrapper is the embedder's own code, and the header it adds goes to `documentUrl`'s host,
  which is trusted with the app already. The host page's
  `connect-src` applies to it, and so does a Service Worker whose scope holds `documentUrl`, whose answer is then what is
  checked (one that answers with another page ended the build with `documentChanged`, the server seeing no request).
- **Which headers are refused, and why those** (`REFUSED_DOCUMENT_HEADERS`): `Content-Security-Policy` (the view and its
  worker run under it beside the `<meta>`), `Content-Security-Policy-Report-Only` (it reports to an endpoint of its own),
  each whatever its text, and `X-Frame-Options`, whatever its value (a policy on framing whose answer depends on the host
  page's ancestors, which the host page cannot read on every engine; `SAMEORIGIN` on a same-origin file would frame, and
  is refused all the same, as the file is served with no header that sets a policy on it). A `frame-ancestors` directive
  in either policy header is named first. Every other header passes: `Cross-Origin-Resource-Policy` and
  `Cross-Origin-Embedder-Policy`, which Firefox and WebKit may need on the file under a host page's embedder policy
  (which ones, with the library, is not measured: [ADR-010](../ADR-010-served-document.md) has the nearest measurement), and `Permissions-Policy`, which can only narrow. Headers that open a report channel of another kind are not named, because no
  report of the sealed view or its worker is filed under them: `Reporting-Endpoints`, `Report-To`, `NEL`,
  `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy` and its report-only twin, `Document-Policy-Report-Only`
  and `Integrity-Policy-Report-Only` pass the check, and an opaque-origin document and its worker file no report under them
  on any engine (the ledger row `reporting-opaque-origin`, pinned by `test/e2e/served-file-reporting.spec.ts`, which also
  checks the Reporting API's queue on Chromium); report-only headers of the Content-Security-Policy kind are the policy
  check's (the list above, "the check sees policies of the Content-Security-Policy kind").
- **The order of the findings:** the status and the type, then the bytes, then the headers, so a fallback page that
  carries the site's policy is named as another page, the cause to fix first. Another origin with CORS: the bytes and
  the type are checked, and its headers only where it exposes them (`Access-Control-Expose-Headers`).
- **Not built:** a `Content-Disposition: attachment` on the file is not named (the frame shows nothing, and the build
  ends with "the document did not answer").

**Measured** (step 3.3, `test/e2e/served-file-check.spec.ts`, 2026-11-20, two runs): the check adds 5 to 8 ms to a
page's first build on Chromium, 5 to 11 ms on Firefox and 20 to 52 ms on WebKit, against a later build that makes none
(medians of 12; docs/API.md#registering-the-element has the figures). With a cacheable file Chromium's frame took the check's response
from the cache, and Firefox and WebKit requested the file again. Against a library that makes no check, 23 of the
spec's and the realistic host's 26 tests of it failed on Chromium (the three that passed are the positive control, the
40 clean starts and the measure). A server that answers the check and the frame's navigation otherwise is judged by what the
check read: the file to the check and another page to the frame ended with "the document did not answer"; the reverse,
with `documentChanged`, a frame that would have worked refused, on all three engines.

**Not measured:** a host page's Service Worker in the path of the frame's navigation (it never answers the sandboxed
frame's own navigation, on all three engines: review 2, probe 3).

## The shape

```
host page
└─ <web-sandbox>, shadow root
   └─ <iframe src=documentUrl sandbox="allow-scripts allow-forms …">                     F, the served file
      └─ <iframe sandbox="allow-scripts allow-forms allow-orientation-lock" srcdoc="…">  C, the view, in F's static markup
         └─ Worker(blob:)                                                                the guest's logic, started by C
```

- **F runs nothing of the guest's, and no script but a guard.** The view, C, is an element of F's static markup, with a
  `sandbox` attribute that has no `allow-same-origin`. C's bootstrap is the library's, pinned by hash in F's policy. C
  starts the worker.
- **The sandbox flags.** A nested frame has the restrictions of its own attribute and of every frame above it. So C's
  static attribute carries the most the library ever grants a view (`STRICT_VIEW_FLAGS` and the safe capabilities:
  scripts, forms, the orientation lock), and the element narrows it per app with F's attribute: scripts and forms
  always, a capability only when the app's grants have it. With F framed `allow-scripts` alone, the view received no
  `submit` on Chromium and Firefox (review 1, finding 4, run), and with `allow-forms` on F it received it on all three
  (research 31, Q4). A hostile page that frames F with more flags gives C nothing: C never has more than its own
  attribute (research 31, Q4: popups, top navigation, modals, downloads, each with its positive control). WebKit does
  not know the `allow-orientation-lock` token, logs it as invalid and applies the others.
- **The host page and C speak directly, and C speaks first**: C announces itself to its parent's parent, and the host
  page answers only the window that is the first frame of the element's own frame
  ([the start-up order](#the-start-up-order), steps 2 and 3). C accepts messages only from its parent's parent, as
  today's view does. The ports go from the host page to C, and C hands one to the worker. F handles no message.
- **The frame of F is in the element's shadow root, and that is load-bearing.** A frame in a shadow tree is not
  in the page's `window.frames`, so a site that frames the host page cannot reach F's frame and navigate it to a document
  of its own, which would then answer the handshake and receive the app. Measured on all three engines (review 2,
  finding 8; research 31, Q5, in this design's start-up order): with the frame in a shadow root, open or closed, the framing page
  saw no frame, before F's first load and after it; with the same frame in the light DOM
  it replaced F before its load, received the app and its files, called a host method and received the user's state.
  Today's view rests on the same property. The handshake authenticates nothing, so this is what keeps other sites out
  of it, and it gets a test of its own ([05](05-build-order.md), step 3).
- **One load.** The element accepts one load of F's frame per build; a second load ends the build, as today's rule for
  the view's frame does (ADR-003, `frameLoad`). A check, and only of what happens after the first load: a replacement
  before it shows the host page one load (research 31, Q5), and the shadow root is what covers that.
- **No referrer.** F's frame has `referrerpolicy="no-referrer"`, so the file's host does not receive the host page's
  URL, and neither does a report endpoint: without it, the reports of F on all three engines, and of C on Firefox,
  carried the host page's full URL with its query in their `referrer` field; with it, none did (research 31, Q3).

**Measured** (research 28, Q1): with F static, C and its worker were opaque and reached nothing of the embedder's
origin in all twelve ways of opening F that research 27 lists (Q2: framed, navigated to and opened as a popup, by the
embedder and by another site, sandboxed and not), on all three engines; eleven on WebKit, whose browser closed in the
twelfth (the sandboxed popup). In the form where F itself ran a script, or started the worker, that code took the
embedder's origin in seven of the twelve. With F framed as the element frames it (`allow-forms` among its flags) the
twelve ways gave the same cells, one for one, on all three engines (research 31, Q4).

## Inside the file

| Piece | What it is | Rung | Measured |
| :--- | :--- | :--- | :--- |
| No script of F's own | C in F's static markup; C starts the worker | impossible to build, for the package's file: F runs nothing, an attacker cannot add a script to a static file, and C's `sandbox` attribute is a byte of that file | above |
| The guard | F's one script, before C's markup: if the document is not opaque (`self.origin !== 'null'`) or is the top-level document, `window.stop()`. It is synchronous and has no listener | a check, which reports nothing | C was built only when F was framed sandboxed, on all three engines |
| A constant policy | One `<meta>` text per library version: scripts by hash, the still stylesheet by hash, `blob:` for the four kinds of file, `worker-src blob:`, `connect-src 'none'`, everything else `'none'`. No `'unsafe-inline'`, and no generator in the default build | impossible to build, for the policy's text | works with F opaque or not, on all three |
| The channel | ports from the host page to C | impossible to build a relay | the round trip is today's; start-up is 3 to 5 ms more on loopback |
| The start-up order and gates | below | a check, of the browser | below |

**The file as generated** (`src/lib/sealed-document.ts`, step 3.1; the view answered in it on all three engines, run
outside the suite). F's head holds, in order: the charset; `<base href="about:blank">`, before the policy, whose
`base-uri` is `'none'`; the policy; the referrer policy; the guard. C is a `srcdoc` and inherits F's base URL, which
without the `<base>` would be the embedder's URL of the file, query included, and the view's environment check expects
`about:blank`. C's document is written into the `srcdoc` attribute with `&`, `"`, `<` and `>` escaped, so F's bytes hold
one `<script` and one `<iframe`. C has no `<meta>` of its own: one policy, F's.

**Open for step 3.2: C's size in F.** C is 300 by 150 pixels in F on all three engines: the attributes `width` and
`height` do not give a frame its height in a standards-mode document, and the constant policy admits no stylesheet of
F's. The construction that keeps the policy constant is one more constant text admitted by hash, a sizing stylesheet in
F with its row in `POLICY_DIRECTIVES`; a quirks-mode F and a script that sizes C are the alternatives, and neither C
(opaque to F) nor the host page (F is opaque to it) can size C from outside. Also seen once on WebKit, not repeated:
with `allow-same-origin` on F's frame, the guard's `window.stop()` kept the host page's `load` event from firing for
30 seconds; 3.2 and 3.4 measure it, since a guarded case ends with "the document did not answer".

**As built (step 3.2).** What holds now, where the text above was silent or the code had to decide:

- C fills F by F's one stylesheet, the wrapper's sizing rule (`SEALED_DOCUMENT_STYLE`), admitted by its hash (`POLICY_DIRECTIVES`,
  `style-src`); C fills F and auto-resize sizes the element through it on all three engines (`test/e2e/served-view.spec.ts`).
- The element's shadow root is open. What keeps a page that frames the host page from F's frame is that the
  frame is in a shadow tree, which `window.frames` does not list, open or closed: measured on all three engines, the
  framing page read the host page's `length` as 0 and found no window at index 0, and a frame in the light DOM was found
  (the spec's positive control, and the same spec fails with the element's frame moved to the light DOM). A closed root
  would add nothing against the host page's own scripts, which reach the element's fields ([01](01-one-element-one-app.md#what-leaves-the-element)).
- The view speaks first in strict mode too: the two views run one bootstrap function, so both announce themselves
  (`VIEW_ANNOUNCE`, with the version and the verdicts since 3.4) and the host page answers only the first frame
  of the element's frame (the reducer's `viewAnnounced`). A view that announces itself twice, or once its build is
  ready, ends the build (`secondAnnouncement`); a reloaded view ends it at once this way, before the
  liveness budget could. A served frame that loads a document with no frame ends at once with "the document did not answer",
  as does a deadline with no announcement.
- The wrapper-style warning is given only in strict mode, where the element wrote the wrapper and the host page's
  `style-src` can refuse its style; F's sizing sheet is admitted by F's own policy. The view can check in before its
  frame's size has reached it (Firefox, in the directive matrix: 150 px at the check-in, and the frame filled a moment
  later), so the warning rests on the view's own finding of the refusal, not on its size (step 3.4, below).
- A second load of F ends the build with `secondLoad` on Chromium and WebKit; on Firefox the reloaded view's second
  announcement arrives first and ends it with `secondAnnouncement`.
- In the build with the network modes, an element registered without `documentUrl` runs the network modes only, and
  `start()` of a sealed app throws with the reason `noDocumentUrl`.
- The guarded cases did not hold the host page's `load` here: the twelve ways wait for the navigation's commit, not
  `load`, so the WebKit observation above (30 s with `allow-same-origin` on F) is not measured again; the element never
  frames F so.
- Under the host page's `Cross-Origin-Embedder-Policy: require-corp` (without COOP), measured with the directive matrix:
  see docs/API.md#host-page-policy.

**What the constant policy gives up.** Today's per-build policy admits `blob:` only for the kinds of file the app
registered. A constant policy admits it for all four kinds, and the renderer's URL rule (`keepsUrl`) is then the only
thing that keeps a `blob:` URL of the wrong kind out: that narrowing moves from the policy to a check.

**What the constant policy keeps necessary.** It has no `'unsafe-inline'` for styles, so the view applies guest styles
through the CSSOM, as it does today under a host page's `style-src`. That code stays ([05](05-build-order.md), step 4).

**What the guard does not cover.** Another site can frame F sandboxed and drive the library with its own content. That
content runs opaque, with no authority of the embedder's, but it is at the embedder's URL. A documented limit: in that
case the address bar is the other site's.

**What nothing inside sees.** The guard stops a wrongly framed F and says nothing: the host page sees no answer. And a
copy of the file without its guard, framed without `sandbox` or with `allow-same-origin`, passed every gate and the
policy check and received content, on all three engines (research 31, Q2): C is opaque by its own attribute, so nothing
in C or the worker can tell that F holds the embedder's origin. F runs nothing of the guest's there, so no data moves;
but a file that lost its guard is found only by [the check of the file](#the-check-of-the-file), where it can read.

## The policies in force

The file's `<meta>` is not the only policy that can reach the view. **A policy in the response headers of the file
applies to F, and C and the worker inherit it** (research 27, Q3; review 1, finding 1, run). An embedder who sets
`Content-Security-Policy-Report-Only` for the whole site, the usual way to roll a policy out, sets it on this file too.
Under such a header, with no mitigation, the view and the worker sent reports to the site's endpoint on Chromium and
Firefox, and a report carried a URL and a sample of the guest's choosing. That is the `cspReporting` row of
`INHERITED_CONTEXT` again, arriving through the file's own server in place of the host page.

The design's answer has three parts, in the order of the ladder.

1. **The row exists.** `INHERITED_CONTEXT` gains a row for the policy the file's response carries, with its column in
   `SEALED_REACH`. The served document does not close the policy rows by construction: it replaces "the host page's
   policy" by "the file's response headers" as what is inherited.
2. **A check that ends the build (I18).** The view, before the host page sends anything of the guest's, and the worker,
   before the guest's entry runs ([the start-up order](#the-start-up-order)), each make the loads of
   [the list below](#what-the-policy-check-provokes), with fixed library strings, and listen for
   `securitypolicyviolation`. A violation whose policy is not the file's own `<meta>` text, or whose disposition is not
   the `<meta>`'s, means another policy is in force, enforced or report-only, and the view announces it; the build ends
   with a reason that names the header. What leaves the browser before that are the reports of those canaries, which
   carry library strings only (research 31, Q3 and Q6: every field of every report was a library string, a scheme, or
   the file's URL, and the referrer was empty). Policies are fixed when the document is created, so no policy
   can appear after the check; a policy the check provokes nothing under is in force unseen, and the next part is what
   stands behind the check there.
3. **The mitigations stay.** Everything the view and the element do today so that no report carries guest text (the
   entry scan's refusal of `import()`, the refusal of code from strings, the cut of CSS URLs, the CSSOM styles, the
   rule that the view loads only `blob:` URLs it minted, the removal of nested frames and objects, the dropped form
   targets and the cancelled `submit`) stays behind the check. Their tests move from the host page's policy, which no
   longer reaches the view, to the file's headers: the realistic host and the directive matrix
   (`test/e2e/directive-matrix.ts`) set each directive on the file's response, enforced and report-only, and expect a
   working sandbox or a named termination, and no report that carries guest text.

### What the policy check provokes

Each directive of the file's policy has up to two canaries: a load the `<meta>` **admits** (a `blob:` URL of the
library's), which a stricter outside policy refuses, and a load the `<meta>` itself **refuses**, which raises the
`<meta>`'s own violation and, under an outside policy that would report a guest's URL for that directive, a second one.
The directives are one list, `POLICY_DIRECTIVES`: each with its admitted canary, its refused canary, or the reason it
has none, and a test enumerates the `<meta>`'s text against it, so a directive added to the file's policy is classified
or the test fails.

- **A refused canary is a fixed URL on a reserved name, one host per kind, in both schemes**
  (`http://font.canary.invalid/…` and its `https:` twin). The host names its canary where a report is cut down to the
  origin. Both schemes, because a header such as `font-src https: blob:` admits an `https:` canary and would still
  report a guest's `http:` URL.
- **No canary leaves the browser.** Under the `<meta>` none reached the network, in any of 57 cases on any engine, with
  a control that reached it without the `<meta>` (research 31, Q6).
- **The check has no clock.** An event is attributed by what it carries, never by when or where it arrives: a refused
  canary by its own host and scheme in the blocked URL, which names it on all three engines in whichever realm the
  event is filed. The view announces itself once every refused canary has raised the `<meta>`'s event and every
  admitted load has done what the `<meta>` lets it do; a load that has not answered yet is "not yet", never "another
  policy". An event whose policy text or disposition is not the `<meta>`'s ends the build whenever it arrives, after
  the verdict too. The only time limit is the host page's load timeout
  ([the start-up order](#the-start-up-order), step 6).
- **Why no clock** (research 31, Q8). A check that counts the events in a window of time ended a healthy sandbox: the
  fixture's refused a clean file in 3 of 400 starts on Firefox, which files a worker's refused script loads in the
  view's document, at whatever time the worker reaches them; three fell into a window that expected one. The check by
  content refused none of 400 there, nor on Chromium. Its one remaining time limit, 600 ms for a canary worker's
  answer, refused 5 of 200 starts on WebKit on a loaded machine; a form without it was not seen to fail or to fix it
  (the failure did not recur in 100 starts each).

Measured under 80 policies on the file's response for the admitted canaries (research 31, Q3) and 57 for the refused
ones (Q6), in the view and in the worker, on all three engines:

| | |
| :--- | :--- |
| The admitted canaries see | every policy that refuses one of them: enforced and report-only, with `report-uri` and with `report-to`, each single-directive `'self'` policy, Trusted Types enforced and report-only, and a header that repeats the `<meta>`'s own text (report-only, by its disposition) |
| The refused canaries add | every header the admitted ones missed under which a guest's URL would be reported: report-only and enforced `font-src`, `media-src`, `frame-src` and `object-src` at the `<meta>`'s own values and at `https: blob:`, `default-src` with `'self' blob:` or `https: blob:`, and `child-src blob:`, on all three engines; `worker-src` through a `data:` worker; `form-action` on Firefox and WebKit |
| A canary worker of the view's own | started before the view announces itself. The app's worker starts after the verdict, so a `worker-src` header is otherwise seen only once the app is in the view |
| No refused canary | `manifest-src`: no engine fetches a manifest linked in a framed document, so there is no load to refuse and none of a guest's to report. A network URL for `worker-src`: a worker of another origin fails before the policy is asked, with no request; the `data:` worker stands in. **`form-action`**: on Chromium the refused form replaced the view with an error page, so the check submits no form on any engine |
| Does not see | a header that admits both canary URLs and still refuses a guest's: one that names the canaries' own host (Chromium, Firefox), any `form-action` header, and one with `object-src`, `script-src-attr` or `style-src-attr` alone; on WebKit, one that refuses code from strings alone, under which the file's own `<meta>` still refuses every string. A `frame-ancestors` that admits the host page; `upgrade-insecure-requests`; a header `sandbox`; a policy that admits every URL on the network (`*`), under which nothing of a guest's was reported either |
| WebKit | raises the events in the view and in the worker, so the check sees there what it sees on the other two, and the headers that name the canaries' host as well; it sends no report from an opaque document but the refusals of code from strings, filed under the file's URL |
| Cost | the check by content, both sets at once, decided 28, 45 and 55 ms after issuing its canaries at the median (Chromium, Firefox, WebKit; 200 starts each), and 41, 65 and 135 ms on a loaded machine; the fixture's check with its two fixed waits took 71, 71 and 90 ms |
| Side effects | none outside the view: the refused frames exist in the view while the check runs and are removed, the file's frame count stays one, and the host page sees no second load |

**An enforced header with the `<meta>`'s exact text** raises events the check cannot tell from the `<meta>`'s by text
or disposition. It refuses what the `<meta>` refuses, and having the `<meta>`'s text it names no report endpoint, which
the `<meta>` does not either (`POLICY_DIRECTIVES` has no report directive, and its test fails for one). So nothing is
sent under it, and the check does not look for it. It could: a `fetch` canary raised exactly one event per load under
the `<meta>` alone and two under that header, in 100 of 100 starts per engine with no false positive (research 31, Q8).
The check of the file names the header where it can read the answer.

**The order of two policies' events for one load.** Under each of six headers the check should see, the header's event
came before the `<meta>`'s or with it, never after (research 31, Q8: 100 starts per engine and header), so a check
that answers when its expected events are in had seen the header in every start. That is an observed order, not a
guaranteed one, which is why the listener stays after the verdict.

**What is left unseen, and what closes it.** Under three kinds of header the check passes and a guest's load, if the view
ever made it, would be reported on Chromium and Firefox (the full URL under `font-src`, `media-src` and `form-action`,
the origin under `frame-src` and `object-src`):

- a header that names the canaries' reserved host. An honest deployment has no reason to write one, and the host that
  serves the file is [trusted with the app](#who-is-trusted-with-the-app) already;
- any `form-action` header, which a site-wide policy often has;
- a header with `object-src` alone: the check makes no object ([as built](#policy-check-as-built): an object is loaded
  only while it is rendered, so its violation is not one the check can wait for).

Where [the check of the file](#the-check-of-the-file) can read the answer, it names each before the file is framed.
Where it cannot, each is closed by a rule of the renderer, which is why I18 is two checks and not one:

| Directive | The rule that keeps the load from existing |
| :--- | :--- |
| `font-src`, `media-src` | the view loads a font or media only from a `blob:` URL it minted (`keepsUrl`, the cut of CSS URLs); a minted URL carries nothing of the guest's |
| `frame-src`, `object-src` | the renderer removes nested browsing contexts (`RENDER_REMOVED_ELEMENTS`) |
| `form-action` | the renderer drops `action`, `formaction`, `method` and `target`, and the view cancels every `submit` in the capture phase |

Step 3.6 brings the test of those rules: a guest font, media, frame, object and form under each of the five headers,
enforced and report-only, and no report that carries guest text.

**A fourth kind, on WebKit: code from strings.** A header that refuses code from strings alone (a `script-src` without
`'unsafe-eval'` that admits everything else the view loads) is seen by Chromium and Firefox, which hear its refusal of the
`stringCode` gate's `new Function('')` in the view and end the build. WebKit files that refusal under the file's document,
so the view hears no event of the header's policy and the start is ready. What a guest could do under it is nothing the
rules above need: the file's own `<meta>` refuses code from strings as well, so no string of the guest's is compiled, and
the endpoint receives the gate's own report, one a start, with no guest text (the ledger's `string-code-header`;
`test/e2e/policy-check.spec.ts`, part 1c, runs a guest that reaches for every compiler of a string).

<a id="policy-check-as-built"></a>**As built (step 3.6).** `src/lib/policy-check.ts` holds the file's policy (POLICY_DIRECTIVES, which the generator reads),
the canaries derived from it (POLICY_CANARIES, rendered below) and what the check finds (POLICY_FINDINGS); the view runs
the check (`inSandboxView`: its violation listener and `runPolicyCheck`), the host reads it (`policyFinding`,
startup-verdicts.ts), and a finding ends the build with `viewCsp` or `viewCspReportOnly`; the INHERITED_CONTEXT row
`fileHeaders` has its column in SEALED_REACH. The specs are `test/e2e/policy-check.spec.ts` (three engines),
`test/unit/policy-check.test.ts`, and the sealed cases of the directive matrix and the realistic host on the file's
response. What the text above left open:

- **The canaries have a registry of their own, derived from POLICY_DIRECTIVES, not rows of STARTUP_GATES.** Its rows
  are the `<meta>`'s directives, all of them (`satisfies` a record of every directive, and the unit test holds the
  `<meta>`'s text to it), so a directive added to the policy is a type error until it is classified. A gate is a
  verdict on the browser, final at start-up, in both modes; a finding of the check names a policy, can come at any time,
  and exists in sealed mode only. What reaches the host is the same kind of value: a name and a boolean per row of
  POLICY_FINDINGS (`csp`, `cspReportOnly`), true where no policy of that kind was seen, and the host takes the reason
  from its own registry.
- **How a finding reaches the host, whenever it comes.** Before the announcement it is in the announcement (`policy`,
  read after the version and the gates). After it, the view posts VIEW_POLICY on the view port, once; one that came
  between the announcement and INIT_VIEW is posted first on the port, and the view then shows nothing and starts no
  worker. The host ends the build with a `terminate`, in whatever state it is: no second announcement, so no
  `secondAnnouncement`.
- **The view knows the file's policy because the file states it.** The generator writes the `<meta>`'s text, from the
  one value, into an attribute of C's root element beside the version (`POLICY_ATTRIBUTE`), outside every hashed text;
  the view compares every violation's `originalPolicy`, its directives with their words separated by one space, with
  it. No hash is computed in the view (`crypto.subtle` is absent under an insecure host page, and the view cannot hash a
  text that holds its own hash). A copy whose `<meta>` a tool changed, and not the attribute, is another policy to its
  own view.
- **Which events are the canaries'.** Until INIT_VIEW nothing of the guest's exists in the view, so every violation of
  the file's text is the library's: taken, neither reported nor charged, and counted by the check; after it, a refused
  canary's late one is known by its host, and a gate's by the rule of step 3.5. An event of another text, or with the
  disposition `report`, is a finding, never a `violation` of the guest's. A refused track canary's `error`, which the
  view otherwise reports as a failed load, is known by its host too. The guest's worker hears none of the check's
  events: the canaries run in the view and its own canary worker.
- **One host per load and scheme** (`font-http.canary.invalid`, `font-https.canary.invalid`), not per load: an engine that
  upgrades the `http:` canary (`upgrade-insecure-requests`, Chromium's upgrade of mixed media) or cuts it to its origin
  still names the canary it was issued as. The check waits for each refused load in one scheme at least: on an `https:`
  host page the `http:` twin may raise nothing where an engine blocks it as mixed content before any policy is asked (on
  Chromium, Firefox and WebKit measured, it still raised the violations), and a header that names only `https:` sources
  admits one scheme: the check does not need both.
- **The worker's half is the view's canary worker.** A `blob:` worker inherits the policies of the document that makes
  it, which are fixed when that document is created, so the guest's worker, made later by the same view, runs under
  exactly the policies the canary worker ran under, and the canary worker's findings come before anything of the guest's
  is sent. Canaries in the guest's prelude could not answer before the entry: their events come in tasks, after the
  worker's whole script. On Firefox the worker's refusals are filed in the view's document anyway (research 31, Q8), where
  the listener reads them as every other.
- **After the gates, only where they held.** A browser that does not enforce the file's policy has ended the build with
  a gate's reason already, and the check's network canaries are made only where the policy refuses them.
- **No clock.** The check answers once each refused load has raised the file's own violation, every admitted load has
  settled and the canary worker has answered, or at once on a finding; the elements, URLs and workers it made go then.
  The only time limit is the load deadline.
- **Only loads the platform starts when they are issued** (`ADMITTED_LOADS`, `REFUSED_LOADS`). The check waits for each
  admitted load to settle and each refused one to raise its violation, so no load whose start the embedder's page
  governs can be one of them. Two kinds of element load are not:
  - HTML loads an `<object>` or `<embed>` only while it is being rendered: in a sandbox whose parent has `display: none`
    (a tab of the page that is not shown, as the playground's second sandbox is) Chromium makes no load and raises no
    violation, so a check with an object canary never answers there, and the build ends at the load deadline as
    `documentSilent` (measured 2026-11-20; Firefox and WebKit raise it there, and under `visibility: hidden` and in a
    parent of no size all three do). A canary made and not waited for would be seen by the order of two tasks, so there
    is none: `object-src` has no canary, and the renderer's rule stands behind it as it does behind `form-action`.
  - HTML leaves a media element's fetch to the browser: Chrome puts it off in a page that is hidden (a tab in the
    background) until the page is shown, so an `<audio>` canary neither loaded nor failed there, and a sandbox started
    in a background tab ended at the load deadline as `documentSilent` (measured 2026-11-28, Chrome for Testing 158 in
    its new headless mode, with the tab hidden before the element was inserted and just after: 2 of 2 each; the same
    page shown was ready). Chrome's headless shell, which the suite drives, has no such deferral. `media-src`'s two
    canaries are a fetch of a text track instead, which HTML starts as it is asked for and checks against `media-src`: a
    preload link of a track (`<link rel=preload as=track>`), which Chromium and WebKit fetch as it is inserted, with no
    media element. Firefox 159 fetches no preloaded track: it fires the admitted link's `error` under the `<meta>`,
    which admits it, and the refused one raises no violation (`track-preload` in the engine ledger). So the admitted
    link's `error` makes both canaries again as a `<track>` of an `<audio>` with no source of its own, whose text track
    HTML fetches once its mode is not `disabled`; on Chromium and WebKit that error comes only from another policy's
    refusal, whose violation the check reads as every other. The `<audio>` has `crossorigin="anonymous"`: a track is
    fetched in the mode its media element's `crossorigin` names, and with none Firefox makes a same-origin fetch, whose
    check refuses a canary's URL before the policy is asked, so no violation comes; a CORS fetch is asked of the policy
    first on every engine.
  - A `<track>` is made only where the preload failed, because WebKit 27.2 does not give back the memory of a frame that
    held a `<track>` whose mode was not `disabled` once the frame is gone (`track-frame-memory` in the engine ledger): a
    plain sandboxed frame with one such track, made and removed 60 times, left the web process about 11 MB larger per
    frame, whether the track loaded or was refused, with or without `crossorigin`, in an `<audio>` or a `<video>`, in
    the document or detached, and with its mode set back to `disabled` and the elements removed before the frame; a
    frame with nothing, with an `<audio>` and no track, or with the track left `disabled` grew by under 1 MB, and
    `<audio controls>` by about 9 MB (2026-11-28). Three such tracks a start grew the host page's web process by 16 to
    30 MB a start, faster as it grew: past about 200 starts in one process (10 GB) it stopped answering, its timers with
    it, so neither of part 4's in-page bounds fired and the test ended at its 600 s timeout, there or in the 48 page
    loads that follow the loaded starts. With the preload, 60 starts grow it as much as 60 of a check that provokes
    nothing (627 MB against 591), and part 4 passed 6 runs of 6 on WebKit (2026-11-28, medians from insertion 97 to
    134 ms under load).

  `test/e2e/policy-check.spec.ts` starts a sandbox in each of the three kinds of parent (part 4b) and in a page that is
  hidden (part 4c), and `test/unit/policy-check.test.ts` holds the check's source to no object, embed,
  video or source element, no media element with a resource of its own, both `media-src` canaries as preload links of
  a track, and a `<track>` only in the admitted link's `error`.
- **What the engines did that the text above did not say.** Under an enforced header the file's own `<base>`, which
  precedes its `<meta>`, is refused too, so a header with `base-uri` (the `<meta>`'s exact text among them) ends the build
  with `environmentBase` before the check; a `trusted-types` list that does not name `web-sandbox` is seen once the view
  makes its Trusted Types policy, after its announcement, and ends the build then; Firefox logs the admitted font's
  rejection by its font sanitizer. WebKit sees a header that names the canaries' host (`policy-canary-host` in the engine
  ledger).
- **On an `https:` host page** (part 4d), where the `http:` canaries still raised violations on each engine, so a
  build with no `https:` twin passes it too (the twin stays for a header that names only `https:` sources, or an engine
  that blocks mixed content first): 20 starts of 20 are
  ready on each engine (2026-11-28; medians from insertion 71 to 78 ms on Chromium, 98 on Firefox, 90 on WebKit, the
  last two in CI), and a header at the `<meta>`'s own value (`img-src`, `font-src`, `media-src blob:`), which only the refused
  canaries see, ends the build with its kind's reason. A media element's resource as the canary crashed the renderer
  of Chromium's headless shell 158 in the two `media-src blob:` cases, the host page's tab with it, in 2 runs of 2
  (2026-11-28); a track's fetch passes them on every engine.
- **In a page that is hidden** (part 4c): on Chromium the page is a tab of Chrome itself, which Playwright cannot drive
  without keeping it visible (its focus emulation counts as a capturer of the page), driven over the DevTools protocol
  and hidden by activating a second tab (`test/e2e/background-tab.ts`): five starts of five ready, 75 to 135 ms. On
  Firefox and WebKit a page Playwright drives stays `visible` when a second page of its context is brought to the front
  (CI, 2026-11-28), so the part skips there and a hidden page is not measured on them (`hidden-page` in the engine
  ledger). Part 4's loaded starts on WebKit are said under "Only loads the platform starts when they are issued"
  above; part 4 stops at the first start that is not ready, or at five minutes, and says which.
- **Measured** (2026-11-20, `test/e2e/policy-check.spec.ts`): 200 starts per engine with three cores busy, none refused;
  its cost from insertion to `ready` against a file whose check provokes nothing is within the spread of a first start on
  Chromium and WebKit and 10 to 16 ms on Firefox (docs/API.md#registering-the-element). Against the check's mutants: with
  another policy's violations ignored, 38 of the 43 tests of parts 1 and 3 failed on Chromium (the five that passed expect
  an outcome that is not the check's); with no late VIEW_POLICY, both of part 3; with the URL rule keeping network URLs,
  the four font and media cases of part 2, each with a report that carried the guest's URL.

<!-- describes: policy-canaries, policy-findings sig:0530720b -->
<!-- generated:begin policy-canaries -->
| Directive | The `<meta>`'s sources | Admitted canary | Refused canary | Why one is missing | What the check does not see, and what stands behind it |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `default-src` | `'none'` | none | none | it governs no load of the view's: the file names every fetch directive a load of the view's is checked against. A header's `default-src` is seen through the canaries of the directives it stands for |  |
| `script-src` | the hash of the guard text, the hash of the view text | the view's own bootstrap | `script`: `http://script-http.canary.invalid/web-sandbox-canary` and `https://script-https.canary.invalid/web-sandbox-canary` | the admitted load is the view's own bootstrap: a policy that refuses it stops the view before it runs (`documentSilent`), and one that only reports it raises its event in the view. Code from strings is the `stringCode` gate's canary, whose events are read as every other, but on WebKit (below) | on WebKit, a header that refuses code from strings alone (a `script-src` without `'unsafe-eval'` that admits everything else the view loads): the engine files the `stringCode` gate's refusal under the file's document, so the view hears no event of the header's policy and the start is ready. The file's own `<meta>` refuses code from strings as well (the gate), so no string of the guest's is compiled, and the endpoint receives only the gate's own report (the engine ledger's `string-code-header`) |
| `script-src-attr` | `'none'` | none | none | an event handler attribute is no load: its refusal names no URL, and the view compiles none (the renderer keeps no handler attribute) | a header that names `script-src-attr` alone: no handler of the guest's exists in the view for it to refuse or sample (the renderer drops every `on*` attribute) |
| `style-src` | the hash of the still text, the hash of the sizing text, `blob:` | `style`: from a `blob:` URL of the view's own | `style`: `http://style-http.canary.invalid/web-sandbox-canary` and `https://style-https.canary.invalid/web-sandbox-canary` |  | a header that names `style-src-attr` alone: the view's parser is given no `style` attribute (style-markup.ts renames it before the parse) and the view applies the guest's styles through the CSSOM, which no `style-src` governs, so no inline style of the guest's exists for it to refuse or sample |
| `img-src` | `blob:` | `image`: from a `blob:` URL of the view's own | `image`: `http://image-http.canary.invalid/web-sandbox-canary` and `https://image-https.canary.invalid/web-sandbox-canary` |  |  |
| `font-src` | `blob:` | `font`: from a `blob:` URL of the view's own | `font`: `http://font-http.canary.invalid/web-sandbox-canary` and `https://font-https.canary.invalid/web-sandbox-canary` |  | a header that names the canaries' own host (`*.canary.invalid`), on Chromium and Firefox: the view loads a font only from a `blob:` URL it minted (keepsUrl, the cut of CSS URLs), which carries nothing of the guest's |
| `media-src` | `blob:` | `track`: from a `blob:` URL of the view's own | `track`: `http://track-http.canary.invalid/web-sandbox-canary` and `https://track-https.canary.invalid/web-sandbox-canary` | both canaries are a fetch of a text track, not a media element's resource: a browser may put off a media element's fetch (Chrome does in a page that is hidden), and the check would wait for it. Each is a preload link of a track, which Chromium and WebKit fetch with no media element; where the admitted one fails (Firefox fetches no preloaded track), both are made again as a `<track>` of an `<audio>`, whose frame's memory WebKit does not give back | a header that names the canaries' own host, on Chromium and Firefox: the view loads media only from a `blob:` URL it minted (keepsUrl) |
| `connect-src` | `'none'` | none | `connect`: `http://connect-http.canary.invalid/web-sandbox-canary` and `https://connect-https.canary.invalid/web-sandbox-canary` | `'none'` admits nothing to load |  |
| `worker-src` | `blob:` | `worker`: from a `blob:` URL of the view's own | `dataWorker`: a `data:` worker | the refused canary is a `data:` worker: a worker of a network URL fails before the policy is asked, with no request (research 31, Q6) |  |
| `frame-src` | `'none'` | none | `frame`: `http://frame-http.canary.invalid/web-sandbox-canary` and `https://frame-https.canary.invalid/web-sandbox-canary` | `'none'` admits nothing to load | a header that names the canaries' own host, on Chromium and Firefox: the renderer removes every nested browsing context (RENDER_REMOVED_ELEMENTS) |
| `object-src` | `'none'` | none | none | HTML loads an `<object>` or `<embed>` only while it is being rendered, which the embedder's layout decides: in a sandbox that is not rendered (`display: none`) Chromium makes no load and raises no violation, so a check that waited for one would never answer there, and one that did not wait would see such a header only by the order of two tasks | an `object-src` header alone (a header's `default-src` is seen through the other canaries): the renderer removes every object and embed (RENDER_REMOVED_ELEMENTS), so no load of the guest's exists for it to report |
| `base-uri` | `'none'` | none | `base`: `http://base-http.canary.invalid/web-sandbox-canary` and `https://base-https.canary.invalid/web-sandbox-canary` | `'none'` admits no `<base>`; the `base` gate's `<base>` is refused too |  |
| `form-action` | `'none'` | none | none | a refused form replaced the view with an error page on Chromium (research 31, Q6), so the check submits no form on any engine | any `form-action` header: the renderer drops `action`, `formaction`, `method` and `target`, and the view cancels every `submit` in the capture phase, so no form of the guest's navigates |
| `manifest-src` | `'none'` | none | none | no engine fetches a manifest a framed document links, so there is no load to refuse, and none of a guest's to report |  |
<!-- generated:end -->

<!-- generated:begin policy-findings -->
| Finding | Violations of | Ends the build with |
| :--- | :--- | :--- |
| `csp` | another policy, disposition `enforce` (a `Content-Security-Policy` header) | `viewCsp`: the view of the file at documentUrl runs under a Content-Security-Policy that is not the file's own (a header on the file's response, which the view and its worker inherit beside the file's <meta>): serve the file with no Content-Security-Policy header (see docs/API.md#registering-the-element) |
| `cspReportOnly` | another policy, disposition `report` (a `Content-Security-Policy-Report-Only` header) | `viewCspReportOnly`: the view of the file at documentUrl runs under a Content-Security-Policy-Report-Only header on the file's response, which would report the view's loads to its endpoint: serve the file without one (see docs/API.md#registering-the-element) |
<!-- generated:end -->

**Not measured:** a form canary aimed at a frame of the view's own, which might leave the view standing on Chromium; a
header with both scheme sources (`font-src http: https: blob:`), which admits both canaries as `*` does; a header that
refuses only the canary whose event arrives last.

What "serve it unchanged" excludes, for the docs: a `Content-Security-Policy` or
`Content-Security-Policy-Report-Only` header on the file, `X-Frame-Options` or a `frame-ancestors` that refuses the host
page, a content type that is not HTML, and any tool that rewrites the file. Where [the check of the file](#the-check-of-the-file)
can read the answer, each ends the build with its own reason. Where it cannot: a report-only header, and an enforced one
that still lets the view's bootstrap run, end it through the view's check; an enforced header that refuses the
bootstrap, a refused framing and a wrong type stop the view before it exists, and end as "the document did not answer".

The check sees policies of the Content-Security-Policy kind. Other report-only headers on the file
(`Permissions-Policy-Report-Only`, `Cross-Origin-Embedder-Policy-Report-Only`, `Document-Policy`, network error logging)
are not seen by the view; the check of the file can name them. No report under them that carries guest text was
constructed (the view loads only `blob:` URLs it minted), and none is measured.

## The start-up order

1. The element checks the file where it can ([above](#the-check-of-the-file)), starts to listen for the view's
   announcement, and only then frames `documentUrl`. It posts nothing at the frame's load.
2. **The view speaks first.** It runs its gates and its policy check and posts one message to its parent's parent: the
   library version it was built for, and each verdict. The message holds nothing else, and nothing in it is a secret.
3. The host page takes that message only from the window that is the first frame of the element's own frame
   ([below](#who-receives-the-first-port)), and reads the version and the verdicts. Only then, and in the same step,
   does it post a port to that window, and on it the app: the files, the worker's source, the second port. The view
   takes a port only from its parent's parent.
4. The view starts the worker. The worker is made from the app (its source holds the guest's entry and files, and the
   policy admits no code from strings, so a worker of the library's alone could not be given the guest's code later). So
   the worker's gates and its half of the policy check run in the worker's prelude, **before the guest's entry runs**,
   and the worker reports its verdicts on the logic port.
5. The element becomes `'ready'`, and sends the calls that were waiting, only after the worker's verdicts. No data of
   the embedder's reaches a worker whose gates failed.
6. A view that does not announce itself within the load timeout ends the build with "the document did not answer". Where the
   check of the file could not run, the host page cannot tell why from outside: a missing file, a server that answers
   every path with another page, a header that refuses the framing or the bootstrap, and a host policy whose
   `frame-src` does not admit `documentUrl` all look alike. The reason's text lists them.

So the view holds nothing of the guest's before its own gates have answered, no guest code runs before the worker's
have, and no data of the embedder's is sent before both. A file of another version receives no port and nothing of the
guest's. A hostile document at `documentUrl` can announce whatever it likes; that is the trust of
[the file's host](#who-is-trusted-with-the-app), which no order of messages changes.

**As built (step 3.4).** `src/lib/startup-verdicts.ts` reads the announcement and the worker's verdicts; the reducer's
`viewAnnounced` (with its `finding`), `viewReady` and `workerVerdicts` act on them (`src/lib/lifecycle.ts`); the gates'
registry is `STARTUP_GATES` (`src/lib/startup-gates.ts`, filled by step 3.5); the specs are `test/e2e/startup-order.spec.ts`
(three engines), `test/unit/lifecycle-reducer.test.ts` ("the start-up order") and the model runs with a start-up finding
(`test/unit/lifecycle-transitions.test.ts`, `test/model/reducer-runner.ts`, `startup`). What the text above left open:

- **The version is the file's digest: one value.** The view cannot hold the digest of the file that holds it, and the
  check of the file must compare every byte, so the file states its digest of itself: the generator lays the file out
  with the version empty, takes that text's SHA-256, and writes it into one attribute of C's root element
  (`VERSION_ATTRIBUTE`, `data-web-sandbox-version`), outside every text the policy admits by hash, so the policy is the
  same whatever the attribute says (`renderSealedDocument`). The check of the file holds a file to it by taking the
  digest out of that attribute, the file's one statement of a version, and hashing the rest (`holdsDigest`,
  `src/lib/document-digest.ts`): the same bytes with the digest anywhere else are another file. The view announces the
  attribute as its version. So the library carries one constant, given to every loader as row 3.3's digest is
  (`scripts/served-document.ts` reads it from the generated file, `statedDigest`), and there are no two values that must
  agree. Rejected: a version written into the bootstrap (it changes the script's hash, so the file could not hold the
  digest of itself, and the library would carry a second constant), and the package's `version` (one value per release,
  which a file generated from other sources of the same release shares).
- **What "another version" means where the check could not read the bytes.** A view whose document states another
  digest, or none, is another version's file: the host page posts it nothing and ends the build with `documentVersion`.
  It is a check of what a copy states about itself, nothing more: a copy rewritten by a tool keeps the version it was
  generated with, which is why a meta mutant still reaches the gates (3.5), and why the check of the file, where it can
  read, is what refuses such a copy (`documentChanged`). Where the check read the file and passed, the version always
  matches.
- **Strict mode's view states no version.** Its document is the `srcdoc` this very element writes in the same step, so it
  is of this version by construction; the host compares the version for the served file only, and both views read
  their verdicts by the same registry, per mode.
- **The host reads the announcement in the handler that tested its source**: `_onViewAnnouncement` computes the finding
  (the version, then each of the view's gates of the build's mode, the first that is not exactly `true` naming its
  reason) and steps `viewAnnounced{source, finding}`; with a finding the reducer ends the build and posts nothing, with
  none it posts INIT_VIEW to that window in the same step. A forged announcement can only end its own build.
- **How the worker's verdicts travel, and when.** The logic port reaches the worker in INIT_WORKER, which a worker
  handles only after its whole script, the entry included, has run, so no verdict can travel on that port before the
  entry. The worker's prelude instead posts its verdicts on its own global, as its first message, before any code of the
  guest's exists; the view takes the first message of its worker only (it stops listening after it, so nothing the guest
  posts later is heard), copies the registry's names as booleans, and hands them on on the view port after its check-in
  (`WORKER_VERDICTS`, `FRAMES`). A failed gate posts its verdicts and then throws, cancelled in the worker, so nothing
  after it in the worker's script runs and the view hears no entry error.
- **`'ready'` and the waiting calls.** The reducer's build has `checkedIn` and `workerHeld`; the build is `ready`, and
  the `flush` effect runs, only once both are true, in either order. A failed worker verdict ends the build while it is
  `loading`, so no call and no `execute()` is ever posted to that worker, and the guest's entry never ran there. An entry
  that does not parse sends no verdicts, so its build ends with "the guest entry failed to start" while `loading`, where
  it was `ready` for a moment before.
- **The wrapper-style warning.** The view's size at its check-in can precede the host page's layout of the frame (row
  3.2), so the size is no evidence of anything. The warning's one cause, a host page's `style-src` that refuses the
  wrapper's style, is found by the view itself: the policies it inherits are the wrapper's, its own policy admits any
  inline style, so a `<style>` of the wrapper's very text is admitted in the view exactly where the wrapper's was
  (`wrapperStyleInForce`); VIEW_READY says `wrapperStyleRefused`, and the element warns only then. The view reads the
  policy's decision from the CSSOM (`admitted`: a refused `<style>` gets no sheet), never from a computed style, which a
  document not laid out yet does not have on Firefox (every property reads `''`); the still stylesheet's check and the
  style gate read it the same way, and `test/unit/structural.test.ts` keeps every other computed style out of `src/`.
  A check-in at 150 px whose view found no refusal warns nothing, and neither does one before the view was laid out
  (`test/e2e/view-size-warning.spec.ts` makes the check-in precede the frame's size, and precede the view's layout;
  `test/unit/view-size-check.test.ts`).

**Measured** (research 31, Q1 and Q7, a fixture of this order with a library worker): it works on all three engines. The
right file announced itself and received the app in 100 of 100 starts per engine, half of them with the host page's
thread busy for 200 ms after insertion; a file of another version received nothing. The view speaking first costs the
same as the host page speaking first: 93, 120 and 288 ms against 93, 121 and 286 ms from the frame's insertion to the
verdict (Chromium, Firefox, WebKit; medians of 24 alternating starts on a shared machine), where a start with no gates
and no check took 22, 32 and 34 ms. The gates are 2 to 4 ms of the difference, and the fixture's check waited 60 ms in
two fixed waits; with [the check by content](#what-the-policy-check-provokes) and no gates, insertion to the verdict
took 41, 75 and 108 ms (Q8). **Not measured:** the worker's gates in a worker made from the
app's source; the policies a worker inherits are fixed when it is created, so the same events are expected.

### Who receives the first port

**Only a window that announced itself as the view, from the first frame of the element's own frame.** The host page's
test is `event.source === frame.contentWindow[0]`, read inside `try`, and a throw is "not the view": the read throws
while the file has not loaded, when the document that answered has no frame, and when the element is out of the
document; it never gave `undefined` (research 31, Q7, the same on all three engines). The port is posted to
`event.source`, in the handler that made the test: it goes to the browsing context that spoke, or nowhere.

| Who posts a version and verdicts | The host page | Receives |
| :--- | :--- | :--- |
| the view | accepts | the port and the app |
| another frame of the host page; the file's own document; a second frame inside the file; a page that frames the host page | ignores, and still accepts the view afterwards | nothing |
| a document at `documentUrl` that is not the file and says nothing: a server's fallback page, with or without a frame of its own | never hears an announcement; the build ends with "the document did not answer" | nothing, no port either |
| a frame at index 0 of a document at `documentUrl` that is not the file, announcing the right version and clean verdicts | accepts | the port and the app |
| another site that frames the file | is not involved | the view's one message: the version and the verdicts |

- **Not `event.source.parent === frame.contentWindow`**: that is true for every frame inside the file, a second one
  included.
- **The last accepting row is the trust of [the file's host](#who-is-trusted-with-the-app)**: a document that answers
  `documentUrl` and speaks the view's protocol is that host's doing. The check of the file refuses it where it can
  read the answer (the body is not the library's file). Against a page that frames the host page, what keeps its
  document out of index 0 is the shadow root ([the shape](#the-shape)): with the frame in the light DOM, that
  page's document announced itself and received the app, in this order as in the other (Q7).
- So a document that is not the library's view and does not claim to be receives no port: impossible to reach, for
  every window that is not at index 0 of the element's frame; a documented limit for one that is.

**Not measured:** the view announcing itself before the frame's `load` event (it never did in 150 starts per engine, and
the listener is in place before the frame exists, so nothing depends on it); a fallback page whose own frame sits at
another index than 0.

## The start-up gates

Canaries that confirm the browser enforces what the design assumes, run by the view before it announces itself and by the
worker's prelude before the entry runs. F runs none: its only script is the guard. Research 28 (Q7) measured twelve: origin, framing, code from
strings, connect, image, style, base, frame, cookie, storage, parent, and the worker's network names. A canary that the
browser does not refuse ends the build with a termination reason.

| | |
| :--- | :--- |
| Measured | with the file static and the gates in the view and the worker, each tripped under the mutant that provokes it, the same on all three engines (research 31, Q2): no `<meta>`, a weakened `script-src`, `connect-src`, `img-src`, `style-src` or `base-uri`, the worker's allowlist step skipped, a view that is not opaque |
| Cost | 2 to 4 ms of start-up at the median, without the frame canary |
| Left out | the frame canary: it is blind to its own directive while `script-src` holds, and it cost 1.6 s where research 28 measured it |
| Not covered by a gate | a mutant of `frame-src`, `worker-src`, `default-src`, `font-src`, `media-src`, `object-src`, `form-action` or `manifest-src` alone; the [policy check](#what-the-policy-check-provokes) sees each of them, because the mutant's text is not the file's. The file's own realm has no gate ([above](#inside-the-file)). Nothing that changes after start-up is seen |

The gates are defence in depth after the construction, never in place of it: they answer "the browser has a bug or a
setting that dissolves the policy", for the cases a canary can provoke.

**As built (step 3.5).** One registry, `STARTUP_GATES` (`src/lib/startup-gates.ts`), rendered here; the view's canaries
(a table in `inSandboxView`) and the worker's (`workerGates`, two tables around the allowlist) are keyed by its names; the
worker's listener for its canaries' violations (`takeGateViolations`) is the one part that outlives the start of guest
code, and is under the capture scan (class G); the
bootstrap and the worker's source are given the names each mode runs (`gatesOf`), and the host reads the verdicts by them
(`startup-verdicts.ts`); `test/unit/startup-gates.test.ts` holds the tables to the registry, and
`test/e2e/startup-gates.spec.ts` runs each gate under its mutant on three engines, and each of the file's mutants again in
a part of the page that is not shown, where the view is not laid out.

<!-- describes: startup-gates sig:05cc -->
<!-- generated:begin startup-gates -->
| Gate | Runs in | Modes | Provokes | Passes | Fails | Ends the build with | Its mutant |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `opaque` | worker | sealed, strict | reads the worker's `self.origin` (the view's own is the environment check's, environment-check.ts, the `origin` row: it runs first, and ends the build with `environmentOrigin`) | `'null'`: the worker has an opaque origin | an origin: the worker holds an origin's authority | `gateOpaque`: a start-up gate failed: the sandbox's worker has an origin, not an opaque one: this browser did not keep the sandbox sandboxed, so the guest's entry did not run | none through the element alone: a view that is not opaque (its `sandbox` attribute with `allow-same-origin`, in a copy without its guard, framed without `sandbox`) is refused by the environment check before it starts a worker; test/unit/startup-gates.test.ts runs the canary |
| `framing` | view | sealed, strict | compares the view's window with its parent and its parent's parent | all three differ: the view is a frame of a frame, as the file or the wrapper holds it | the view is the top-level document, or its frame is | `gateFraming`: a start-up gate failed: the sandbox's view is not a frame of a frame: it is not in the frame the library built, so nothing of the app was sent | none through the element, which always frames the file: a file opened at the top level without its guard has no host page to announce itself to; test/unit/startup-gates.test.ts runs the view top-level, where it fails |
| `stringCode` | view, worker | sealed (it provokes a refusal of the view's policy: strict mode's view inherits the host page's policy, which would report the canary to the host page's endpoint, and admits what the embedder's network options name) | builds a function from the empty string (`new Function('')`) | it throws: the policy runs no code from strings | the function is built (in the worker also: its global object has no `Function` to ask) | `gateStringCode`: a start-up gate failed: the sandbox's view or its worker can run a string as code, which its policy forbids: this browser did not enforce it, so nothing of the app was sent | `'unsafe-eval'` in `script-src`; no `<meta>` |
| `connect` | view | sealed (it provokes a refusal of the view's policy: strict mode's view inherits the host page's policy, which would report the canary to the host page's endpoint, and admits what the embedder's network options name) | requests a `blob:` URL of the view's own with `fetch` (the worker has no name that makes a request: the allowlist took them, and `allowlist` confirms it) | the request is refused, before it leaves the realm | the request is answered | `gateConnect`: a start-up gate failed: a request of the sandbox's view was not refused, though its policy forbids every connection: this browser did not enforce it, so nothing of the app was sent | `connect-src * data: blob:`; no `<meta>` |
| `image` | view | sealed (it provokes a refusal of the view's policy: strict mode's view inherits the host page's policy, which would report the canary to the host page's endpoint, and admits what the embedder's network options name) | loads a `data:` image (an empty SVG) | the image's `error` event | its `load` event | `gateImage`: a start-up gate failed: the sandbox's view loaded an image its policy forbids: this browser did not enforce it, so nothing of the app was sent | `img-src * data: blob:`; no `<meta>` |
| `style` | view | sealed (it provokes a refusal of the view's policy: strict mode's view inherits the host page's policy, which would report the canary to the host page's endpoint, and admits what the embedder's network options name) | inserts a `<style>` of a text the policy does not admit by hash | the element gets no style sheet (its `sheet` is null), whether or not the view is laid out | it gets one | `gateStyle`: a start-up gate failed: the sandbox's view applied a stylesheet its policy forbids: this browser did not enforce it, so nothing of the app was sent | `style-src 'unsafe-inline' blob:`; no `<meta>` |
| `base` | view | sealed (it provokes a refusal of the view's policy: strict mode's view inherits the host page's policy, which would report the canary to the host page's endpoint, and admits what the embedder's network options name) | inserts a `<base href="http://gate.invalid/">` (a reserved name: nothing is requested) | the document's base URL is unchanged | it is the canary's | `gateBase`: a start-up gate failed: the sandbox's view took a <base> its policy forbids: this browser did not enforce it, so nothing of the app was sent | `base-uri *`; no `<meta>` |
| `cookie` | view | sealed, strict | writes a cookie of a fixed name, for 5 seconds | the write throws, or the cookie is not kept | it is kept | `gateCookie`: a start-up gate failed: the sandbox's view kept a cookie, which an opaque document cannot: this browser did not keep its frames sandboxed, so nothing of the app was sent | none through the element: the environment check refuses a view that is not opaque first (`opaque`); test/unit/startup-gates.test.ts runs the canary |
| `storage` | view, worker | sealed, strict | `localStorage` in the view, `indexedDB.open` in the worker | it throws | a store opens, or the worker has no `indexedDB` factory with an `open` to ask | `gateStorage`: a start-up gate failed: the sandbox's view or its worker opened a store, which an opaque document cannot: this browser did not keep its frames sandboxed, so nothing of the app was sent | none through the element: the environment check refuses a view that is not opaque first (`opaque`); test/unit/startup-gates.test.ts runs the canary |
| `parent` | view | sealed, strict | reads its parent's document | the read throws: the parent is of another origin | the parent's document is read | `gateParent`: a start-up gate failed: the sandbox's view read its parent's document: this browser did not keep its frames apart, so nothing of the app was sent | none through the element: the environment check refuses a view that is not opaque first (`opaque`); test/unit/startup-gates.test.ts runs the canary |
| `allowlist` | worker | sealed, strict | reads, right after the globals allowlist, every name of the worker's global and of its prototypes (what the allowlist prunes) | each is a name of the allowlist (sealed mode's has none that makes a request: no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `importScripts`), a prototype's `constructor`, or a constant | a name off the allowlist is still there | `gateAllowlist`: a start-up gate failed: the sandbox's worker still had a name off its globals allowlist after the allowlist ran: the guest's entry did not run, and no call was sent | a name off the allowlist given back between the allowlist and this gate (the worker's source with `fetch` put back) |
<!-- generated:end -->

What the text above left open:

- **Which gates strict mode runs.** Its view runs the same bootstrap, but its document is a `srcdoc` of the host page's,
  which inherits the host page's policy: a canary that provokes a policy (`raises`) would be refused, and reported to the
  host page's endpoint, by a policy the library did not write, and strict mode's own policy admits what the embedder's
  network options name. So those gates run in sealed mode only, and strict mode runs the ones that read the sandbox:
  framing, cookie, storage, parent, and in the worker opaque, storage and the allowlist. The view tells which list is its own
  by the version its document states (the served file states one, strict mode's view none); the host reads the verdicts
  of its build's mode only, so no gate can end a healthy strict build.
- **The view's origin is the environment check's.** The view's bootstrap checks its origin first (environment-check.ts,
  the `origin` row, S74), before any gate, and ends the build with `environmentOrigin`; so the view runs no opaque gate,
  and its cookie, storage and parent gates, which a view that is not opaque would trip, are reached only past a browser
  whose origin reads opaque and is not: no mutant through the element provokes them, and the unit test runs them.
- **Where the worker's gates run.** First in the prelude, right after the scope check: the canaries that need the
  worker's own names (opaque, code from strings, storage) before the globals allowlist; the allowlist gate right after
  it; then the verdicts are the worker's first message, and a failed gate throws there, so nothing after it in the
  worker's script runs. The worker has no connect canary: a sealed worker's source names no request maker
  (`test/unit/sealed-no-network-names.test.ts`), and needs none, since the allowlist took every one; what research 31
  ran as the worker's "network names" gate is the allowlist gate, which checks that every name of the worker's global
  and its prototypes is the allowlist's, in both modes, without naming the request makers it confirms are gone.
- **The canaries' own violations.** Five view canaries and one of the worker's are refused by the file's policy and raise
  a `securitypolicyviolation`. The realm takes one event per such gate, by its directive (`raises`), ahead of the
  listener that reports violations, so a start dispatches no violation of the library's canaries (the view takes them
  in its listener; the worker's prelude adds one, ahead of the bootstrap's, which reads through getters captured before
  any guest code and leaves once it took them all). Under a second policy that refuses a canary too, its second event is
  the policy check's finding, never a report of the guest's: in the view by its text (step 3.6); in the worker the same
  policies are the view's, which the check saw first.
- **What the browser logs.** Every engine logs each refusal a canary provokes to its developer console (four to seven
  lines a sealed start; no page script reads them, the element's `violation` events carry none). The design did not
  foresee it, and step 3.6's per-directive canaries add more; the realistic host's and the package's specs take exactly
  those lines out of their quiet-console checks (`test/e2e/startup-canaries.ts`).
- **No canary reaches the network.** Every canary's URL is `data:`, a `blob:` URL of the view's own (its one `fetch`,
  `connectCanary`, which class E-net's scan lists), or
  `http://gate.invalid/` as a base URL, which requests nothing; the spec records every request of a start, under the
  library's file and under a file with no `<meta>`, and finds none but the page's and the file's.
- **Cost.** Once per build, bounded by `LOAD_TIMEOUT_MS` (no constant of its own: a gate that never answers leaves the
  view silent, and the build ends as the document that did not answer). With the wait for the worker's verdicts, a page's
  later build went from 35, 67 and 38 ms to 41, 74 and 31 ms from insertion to `ready` (Chromium, Firefox, WebKit;
  2026-11-20, medians of 12, load average 3.9; docs/API.md#registering-the-element). Not compared in one page: there is
  no build without the gates to compare with.
- **The mutants.** A mutated file states the library's version (a tool that rewrote the file leaves it so) and is served
  where the check of the file cannot read it. "F framed without `sandbox`" is the host page's own code keeping the
  attribute off the element's frame, and "the worker's allowlist step skipped" is the page's code giving the worker
  `fetch` back between the allowlist and its gate: a host page's script reaches the element's members
  ([01](01-one-element-one-app.md#what-leaves-the-element)), so each precondition is one the test makes.

## A thinner host

With the view in a document of its own, the passes over guest content that run in the host page's realm today
(`HOST_PASSES`, `src/lib/host-passes.ts`) can leave it.

| Pass | In this design |
| :--- | :--- |
| the entry scan, the module rewrite, the assembly of the worker's source | move out of the host page: into the worker's prelude, before the entry runs, where the code allows it; otherwise into C |
| the stylesheet scans and cut | move into C, which applies the sheets |
| the policy built from the kinds of file | goes: the policy is constant |
| writing the frame's `srcdoc` through Trusted Types | goes: the host page sets a URL |
| the options' copy and schema, the file store and its quota, the validation and measure of every typed message that comes back, guest writes, log lines, violations | stay: they are the element's own state, or the host page acts on them |

**The quota.** Today the quota counts what each module's rewrite and each stylesheet's references add, and finds it by
lexing in the host page (`rewriteCost`). With the lexers in C, the host page's quota counts the bytes given, which
`start()` can refuse synchronously, and C refuses a build whose rewritten files pass a bound the library states; that
refusal is a termination reason ([01](01-one-element-one-app.md#startapp-grants)).

**Why the worker and not the view, where there is a choice.** In the served document the view holds the value model
for forms, which is the only layer between Chromium's autofill and the guest ([04](04-forms-and-autofill.md)), the
index of `links` and the view's port. A parser of guest text that runs in the view puts a parser bug next to all of
them; the same parser in the guest's own worker puts it where the guest's code already runs (review 2, finding 11).

**Reasons that come from a parse.** A build that ends because of what a parse found (an `import()` in the entry, a
stylesheet nested past `VIEW_MAX_CSS_DEPTH`, the bound on rewritten files) ends with an identifier the view or the worker sends and text the host page holds. A path in
it is the guest's, and is classified as such in `GUEST_VALUES` ([02](02-what-an-app-hands-over.md)).

From reading the code; not measured.

**As built (step 3.7).** A sealed build's host realm reads no text of the guest's: `HOST_PASSES` says per mode where each
pass runs, and each row strict mode runs and sealed mode does not names where sealed mode runs it instead (`inSealed`).
Per pass, where it went and why:

| Pass | In sealed mode | Why there |
| :--- | :--- | :--- |
| the entry scan | the worker's prelude, after the scope check, before the gates post their verdicts (`entryHoldsNoImport`, over the entry's text the prelude is given as a literal: the one string the view decoded and joined into the source, so the scan judges what the worker runs (BD8:TST-1)); its finding goes in the worker's first message beside the verdicts (`WORKER_VERDICTS.findings`), and the prelude stops there | the code allows it: the prelude runs before any of the guest's code, with the platform's names |
| the entry scan, for an entry that does not parse | a worker the view starts only then, whose source holds the entry as a string literal, the same text the view joined, and nothing to run of the guest's (`scanEntry`, `options.entryScan`); its finding goes in `VIEW_FINDINGS` | an entry that does not parse stops its own script, the prelude with it (Chromium does not parse `import.source()` or `import.defer()`), so the prelude's scan never runs; the scan stays out of the view's document |
| the module rewrite | nowhere: a sealed store reads no file (`FileQuota` `bytes`) | nothing in sealed mode reads a rewrite: a JavaScript file has no URL in the worker (`urlTypes`) and the view gets none |
| the assembly of the worker's source | the view (`workerSource`, `view-passes.ts`): the host page gives the library's prelude, a function of the global, the files and the entry's text that holds nothing of the guest's (`_workerPrelude`), and the view finds the entry, decodes it once (UTF-8, a leading BOM taken off, an invalid sequence as U+FFFD), calls the prelude with the app's files as given and that text, and joins the same text and the marker | the code does not allow the worker: the worker is made from that text, and its policy admits no code from strings and its allowlist no `importScripts`, so the entry and the files the entry reads synchronously must be in its script; the view decodes, encodes and joins, and parses nothing of the text |
| the stylesheet scans and the cut | the view, before it makes a file (`viewFilesPlan`): each stylesheet's references to the app's files, their order, the cut of every URL the one rule does not keep, its depth (one nested past `VIEW_MAX_CSS_DEPTH` ends the build with `cssTooDeep`, `VIEW_FINDINGS`), and what the element warns of (`VIEW_FILE_NOTES`, in the texts of strict mode's warnings, once per element) | the view applies the sheets and mints the URLs the slots become; its renderer already runs this tokenizer and this rule over every `<style>` and style value of the guest's, so a registered stylesheet adds text of the same kind to the same parser; in the worker, the edits would cross to the view from a realm that then runs guest code |
| the policy from the kinds of file, the `srcdoc` and Trusted Types | none (steps 3.2 to 3.6); since step 4 the default build has none of their code ([05](05-build-order.md#step-4--delete-what-the-served-document-made-unreachable)) | the served file's policy is constant |

What a sealed build's host realm still does with the app's text is store it: `start()` and a commit check each path and
count the bytes given, and `_sealedViewInit` hands the files as given, the entry's path and `html` to `INIT_VIEW` (the
`sealedBuild` row, which carries and passes over nothing).

**As built (step 4).** What strict mode's host page still runs of these passes is the network modes' code, so the default
build does not have it: the element's class (`src/host.ts`) keeps sealed mode's path, and strict mode's view in its
`srcdoc` wrapper, its init and worker source, its policy and the scan of its entry are methods of `NetworkMethods`
(`src/lib/network-host.ts`); the file store (`files.ts`) reads no file of its own, and the network modes hand theirs a
reading of the files (`FileRewrites`, `src/lib/file-rewrites.ts`: the module rewrite with es-module-lexer, the
stylesheets' references, their slots and order, and strict mode's cut), so no store of the default build can read one.
The `srcdoc` documents (`src/lib/srcdoc-documents.ts`), the host page's HTML sink and Trusted Types policy
(`src/lib/html-sinks.ts`) and the policy generator (`src/lib/csp/csp-generator.ts`) are `network` modules. Sealed mode's
policy from the kinds of file is deleted. `test/unit/default-build.test.ts` holds the default bundle to none of it.

- **The quota.** `start()` and `commitGuestWrites()` count the bytes given against `MAX_TOTAL_BYTES`, synchronously, and
  refuse with `FILES_QUOTA_EXCEEDED`. The view counts the files as it rewrites them (every file's bytes, a slot as the
  48 bytes of its URL, a cut URL as `""`) against `MAX_REWRITTEN_BYTES`, the same number, before it makes a file, and a
  build past it ends with `viewFilesTooLarge` (`VIEW_FINDINGS`), before the worker starts. An app the network modes'
  quota takes is within the bound (that quota counts every reference that could name a file at its path plus 72 bytes;
  a slot adds at most 48 and a cut replaces the URL by `""`, which adds a byte to a URL of one character, which the
  72 bytes per reference cover): `test/unit/view-passes.test.ts` holds it on 3000 generated apps. An app only the bytes-given quota takes can pass
  the bound: stylesheets of one-character URLs at `MAX_TOTAL_BYTES` end with `viewFilesTooLarge`.
- **The files.** The view makes every file of the plan as a Blob of one part (`inSandboxFiles`, BD8:LIM-1): a
  stylesheet's kept byte ranges and the texts of its slots and cuts are copied into one array, sized from its edits
  before anything is copied, and that array is the Blob. The edits are as many as the stylesheet's references, and
  Chromium's cost for a Blob joined from a part per edit grows faster than their number, in time and in memory, on the
  host page's thread where the view shares it; one part makes the install a copy, linear in the file.
- **The reasons.** `BUILD_FINDINGS` (`src/lib/build-findings.ts`) is the one registry of what these passes find: per
  finding the realms that send it, by name, as a boolean, and the reason; the host reads only the registry's names, each
  as exactly true (`buildFinding`). No reason names a path or a value of the guest's (the reasons registry's rule), so a
  reason from a parse is the library's text whole, and nothing new is the guest's in `GUEST_VALUES`.
- **What a sealed app sees change.** An entry that holds an import expression builds a frame and ends `loading` with
  `entryImport` at the worker's verdicts (before, no frame was built); each `reset()` builds and ends so again, where
  the no-repeat rule knew it before building. An app whose stylesheets' references pass the bound is taken by `start()`
  and its build ends with `viewFilesTooLarge` (before, `start()` threw `FILES_QUOTA_EXCEEDED`); a guest write of such a
  stylesheet commits. The warning about a JavaScript file the lexer could not read is not said (sealed mode lexes none).
  The worker's `sandboxFiles.url()` of a stylesheet serves its bytes as registered (before, with the worker's own URLs in
  its slots, which a sealed worker cannot load: it has no request maker). Strict mode is as it was: its host page runs the
  passes, and its worker's source is the same text.
- **Tests.** `test/unit/host-passes.test.ts` (the rows per mode, `inSealed`, the sealed frame's call graph, the store's
  quota), `test/unit/sealed-host-passes.test.ts` (a sealed app's whole life in the host page calls none of the lexers,
  the scans or the cut; strict mode calls each), `test/unit/view-passes.test.ts` (the plan against the host's pipeline,
  the bound, the joined source, the registry, the cost, the install's Blobs of one part),
  `test/unit/startup-gates.test.ts` (the findings in the first message), `test/unit/sealed-build.test.ts` (the
  prelude's scan ends the build), and on three engines `test/e2e/sealed-thin-host.spec.ts` (the host realm decodes none
  of the app's text; the slot, the cut and the warnings; the bound; the import refusal; a stylesheet of 32 768 cuts is
  ready, the host page's longest stall within that of one the view makes no edit in) with the specs that held the behaviour before (`sealed-no-network`, `sealed-host-policy`,
  `startup-gates`).
- **Measured** (examples; 2026-11-28, Chromium 158 headless shell, a shared 4-core VM, load average 1.2 to 1.9). The
  passes, in a page of Chromium (best of 7): for 2 MiB of stylesheets that name an image and the network, the host page
  spent 476 ms (the store's reading 232 ms, the snapshot and the cut 237 ms) and now spends 7 ms, and the view 389 ms;
  for 2 MiB of modules with relative imports, 161 ms and now 6 ms, with nothing in the view but the 2 ms join; for an
  8 MiB entry of `import//`, 1322 ms (the scan 731 ms, the source's literal 524 ms) and now 28 ms, with the scan's 710 ms
  in the worker and the join's 508 ms in the view. A start of a sealed app (insertion to `ready`, medians of 5):
  `start()` took 82, 201 and 795 ms and now 4, 10 and 15 ms (256 KiB of stylesheets, 2 MiB of modules, 4 MiB of
  `//import`); to `ready`, 4.1 s against 3.9 s for the stylesheets, where the view's application of the sheet, the same
  before and after, is most of it. Where the view shares the host page's thread (Firefox, WebKit, Chromium's headless
  shell), the view's passes are that thread's time too: the longest task of the stylesheets' start was 2.6 s before and
  3.3 s after, since the plan now runs in the view's task: that 3.3 s is of 256 KiB of stylesheets with a Blob of a part
  per edit, which Chromium joins at a cost that grows faster than the edits (512 KiB of cuts held the host page 46 s);
  the install is one part now (BD8:LIM-1), and the same shape with 32 768 cuts held the host page's longest stall
  139 to 191 ms (Chromium 158 headless shell, 2026-11-28).
- **Measured on Firefox and WebKit** (2026-11-28, Firefox 159 and WebKit 27.2, the host page's longest stall, 8 MiB at the
  caps, the plan, the install, the admission and the join in one task): 1 M cut URLs in the cap, ready, 10.3 to 15.1 s
  and 10.6 to 12.2 s; 160 k slots, 4.1 to 4.6 s and 2.9 to 4.1 s; slots past the cap, ended by the plan with
  `viewFilesTooLarge`, 4.7 to 5.7 s and 2.4 to 2.8 s; an 8 MiB entry (the join), 0.34 to 0.57 s and 0.34 to 0.49 s; a
  small app, at most 0.11 s. Once per build and linear, bounded by `MAX_TOTAL_BYTES`; the embedder cannot end it where
  the view shares the host page's thread. docs/API.md lists it in
  [(d)](../API.md#d-outside-the-bound), with the browser's parse of a stylesheet the guest links (1.0 to 1.8 s for 3.5
  MiB).

## Optional: the file on a second hostname

`documentUrl` may be on another site than the host page.

- **What it gives:** a wrongly opened file then holds that host's authority, never the embedder's app's origin
  (impossible to reach).
- **What it costs:** a second host that is [trusted with the app](#who-is-trusted-with-the-app).
- **What it does not give:** the host page's thread. A loop in F or C stalled the host page for its whole length on the
  headless shell, Firefox and WebKit, whatever the file's site.

Allowed, and not recommended over the code's own origin.

## What the served document does not change, and what it adds

- **Does not change:** the permission state keyed to the top-level page (Chromium's view and WebKit's worker read the
  host page's geolocation grant), the secure-context bit, the host page's thread on the engines named above.
- **Does not govern, on Chromium:** a `chrome-extension:` URL. Under the file's `connect-src 'none'` and `img-src blob:`
  a guest realm that could make a request read the web-accessible resources of installed extensions, from an `http`
  host page too ([research 34](../research/34_non_http_host/README.md), in its fixture). The library's worker has no name that makes a request and its view loads only
  URLs it minted, so what holds there is those two lists, not the policy; with the library and an installed extension
  this is not measured.
- **Adds:** a URL any site can frame; a requirement on the host page's policy (`frame-src` must admit `documentUrl`); a
  deployment step; a policy the file's server can add; a host trusted with the app; the WebKit browser closing in one
  wrong-way case.
- **Makes worse, unless [04](04-forms-and-autofill.md) holds:** a served file has an `http(s)` URL, so Chromium's
  autofill treats the view's fields as a page's.

## The network build

Sealed mode is the same code in both builds, so it is served in both, from the same file. Strict, cooperative and worker
mode keep the documents they have today, with everything those need: the `srcdoc` path and its Trusted Types handling,
the policy generator, and the host passes strict mode uses. So the build with the network modes has two view
bootstraps, sealed mode's and strict mode's (which has the fetch bridge's branch), and each has its own hash under its
own name; `viewScriptHash()` there is strict mode's.

## Not measured

- Safari, Android, and a shipping browser's third-party storage settings.
- The file as it will ship: research 28's spike ran the library's per-build wrapper as a served file, and research 31
  a fixture of this design with no bundle of the library's: its guest loads reached the browser directly, not through
  the renderer, the cut of CSS URLs or the view's `submit` handling.
- The policy check in a page that is hidden (a tab in the background) on Firefox and WebKit, whose pages the test
  driver keeps visible (measured on Chromium, and on an `https:` host page on all three: [above](#policy-check-as-built)), and a form canary that leaves the view
  standing on Chromium.
- The worker's gates in a worker made from the app's source (its half of the check is the view's canary worker:
  [above](#what-the-policy-check-provokes)).
- The Reporting API (`report-to`) on Chromium, whose positive control failed; downloads on Firefox and WebKit, the
  same.
- The check of the file in Safari, and on a network with latency (its cost was measured on loopback: step 3.3).
- Extensions on Firefox, WebKit and Safari; Tauri and Capacitor; Electron beyond its defaults (research 34 measured a
  browser's `file:` page, a Chromium extension and Electron 45).
- The library, with an extension installed, against `chrome-extension:` URLs.
- A password manager's extension when another site frames the file: whether it offers the embedder's saved login in a
  form that site drives there (review 2, open question).
- Report-only headers that are not Content-Security-Policy.
- The host page's Trusted Types and a host policy without `frame-src` for the file, with the library.
- The window before F's `<meta>` applies.
- Memory, and any cost of the extra document beyond start-up time.
