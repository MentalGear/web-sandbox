# ADR-010: Sealed mode's view is a static file the embedder serves — its policy in a `<meta>`, no `srcdoc`

**Status**: Accepted · **Date**: 2026-11-28 · the owner's decision [`OR-2026-11-07-served-document`](RULINGS.md#or-2026-11-07-served-document)
([research 24](research/24_sealed_mode/README.md)), which supersedes the decision to shelve the served document

## Context

Sealed mode's view was a `srcdoc` document the element wrote into the host page ([ADR-008](ADR-008-sealed-mode.md)). A
`srcdoc` document is the host page's in everything the browser inherits: its Content-Security-Policy list with its
reporting endpoints, its Trusted Types policy, and the realm of the library's code that writes it. The review board's
data findings in sealed mode came through those lists: guest code that made the browser check the host page's policy
and report to its endpoint (BD6:ISO-1, BD6:ISO-2), and the host realm's own passes over guest content doing the same
(BD7:LIM-1, BD7:ISO-1). Each was closed by a construction for its row of `INHERITED_CONTEXT`, and each pass found the
next row ([research 22](research/22_review_trajectory/README.md)). The owner had shelved a served document
([research 20](research/20_served_document_mode/README.md)); the owner's decision [`OR-2026-11-07-served-document`](RULINGS.md#or-2026-11-07-served-document) takes it now: a document that
starts a policy of its own leaves the host page's policy behind for the view and its worker, whatever that policy is.

Research 20 measured a served document with response headers. A header needs control over the embedder's server, which
a static host or a file served beside the page may not give, and it is exactly what an embedder's site-wide settings
change without anyone looking at this file. So the question was whether the file can carry everything itself:

- **Its policy in a `<meta>`** ([research 27](research/27_served_document_headerless/README.md), Q1): a file sent with
  no header at all started a policy of its own on all three engines; under a host page whose policy refused every action
  of the probe, the served frame, its `srcdoc` child and their workers were refused none by the host's policy and were
  bound by the file's `<meta>`.
- **Its shape** ([research 28](research/28_served_topology/README.md)): F, the file, must run nothing, since F takes its
  real origin in seven of the twelve ways of opening it wrongly; C, the view, in F's static markup with a `sandbox`
  attribute of its own, and the worker started by C, stayed opaque in all twelve. A constant policy, a channel F cannot
  relay on, and start-up gates that fail closed held on all three engines.
- **Its start-up** ([research 31](research/31_served_startup/README.md)): the view speaking first, the host page answering
  only the first frame of its own frame, `allow-forms` on F for `submit`, no referrer from F, and a check of the policies
  in force that ends the build under a header it can provoke.
- **Its deployment** ([research 32](research/32_document_asset/README.md)): whether bundlers serve the file unchanged.
- **Its host pages** ([research 34](research/34_non_http_host/README.md)): whether a page that is not on `http(s)` can
  frame it.

The design that follows from them, with its invariants (I11 to I15, I18) and the order of the work, is
[design 03](design/03-served-document.md) and [05](design/05-build-order.md).

## Decision

**Sealed mode's view is `sealed-document.html`, one static file per library version, which the embedder serves
unchanged, at a URL it gives once, with no response header that sets a policy on it. The file's policy is a constant
`<meta>` of its own. There is no `srcdoc` fallback for sealed mode in either build.**

```js
import { defineWebSandbox } from 'web-sandbox';

defineWebSandbox({ documentUrl: '/static/sealed-document.html' }); // the package's web-sandbox/sealed-document.html, copied there
document.createElement('web-sandbox').start({ entry: 'main.js', files }); // sealed: the view is that file
```

1. **One file, generated, with no input.** `sealed-document.html` is written at build time from one text, sealed mode's
   view bootstrap (`sealedViewBootstrap()`, `src/lib/sealed-document.ts`), the same bytes in the default build and in
   the build with the network modes (I12), and exported by the package as `./sealed-document.html`. F's head holds the
   charset, `<base href="about:blank">`, the policy, the referrer policy and the guard; C is an `<iframe>` of F's static
   markup whose `srcdoc` holds the bootstrap. F's one script is the guard (`self.origin !== 'null' || top === self` stops
   the document), synchronous and with no listener (I13); F runs nothing of the guest's and handles no message.
2. **A constant policy.** One `<meta>` text per version, from `POLICY_DIRECTIVES` (`src/lib/policy-check.ts`): the guard
   and the bootstrap by hash, the still stylesheet and F's sizing sheet by hash, `blob:` for the view's four kinds of
   file, `worker-src blob:`, `connect-src 'none'`, every other directive `'none'`, no `'unsafe-inline'` and no report
   directive. No generator writes it per build. What that gives up: the policy admits `blob:` for all four kinds whatever
   the app registered, so the narrowing per kind is the renderer's URL rule alone (`keepsUrl`; design 03, "What the
   constant policy gives up").
3. **`documentUrl`, given once, at registration** (`defineWebSandbox({ tagName?, documentUrl })`,
   `src/lib/document-url.ts`): required in the default build; resolved against the document's own URL, never its base
   URL; `http:` or `https:`, or else of the host page's own origin where the page reads that origin (`self.origin`) as
   neither opaque nor an extension's (`documentUrlRefusal`; [`OR-2026-11-19-review-2-answers`](RULINGS.md#or-2026-11-19-review-2-answers), 3); no user name, password or
   fragment. It is neither the app's nor the grants': data that describes an app never chooses the document that
   renders it. In the build with the network modes it may be left out, and then `start()` of a sealed app throws
   (`noDocumentUrl`).
4. **The frame.** The element frames `documentUrl` in its shadow root, which `window.frames` does not list, so a page
   that frames the host page finds no frame to navigate (I3); with the flags of the app's grants, never
   `allow-same-origin`, which narrow C's static attribute (the most the library grants a view); with no referrer; once
   per build (a second load ends it). The view speaks first: it announces its version and its verdicts to its parent's
   parent, and the host page posts its ports and the app only to the window that announced itself from the first frame
   of the element's frame (`viewAnnounced`, `src/lib/startup-verdicts.ts`). The build is `ready` once the worker's
   start-up verdicts came, before any call is sent (design 03, "The start-up order").
5. **The file's host is trusted with the app.** Whatever answers `documentUrl` receives the app's files, its ports and,
   through them, the reach of its host methods. A frame's content cannot be checked from outside (there is no
   integrity attribute for a frame, and a cross-origin document cannot be read), so this is a documented limit, not a
   check: on the origin that serves the library's script the file adds no one to trust, and a second hostname adds one.
6. **The check of the file, for honest deployments.** Once per registration and before the first frame, where it can
   read the answer, the element requests `documentUrl` itself, compares the whole file with the digest every loader of
   the library is given (`scripts/served-document.ts`), and reads its headers (`src/lib/document-check.ts`,
   `REFUSED_DOCUMENT_HEADERS`): a missing file, other bytes, another version's, and a `Content-Security-Policy`,
   `-Report-Only`, `X-Frame-Options` or `frame-ancestors` on it each end the build with their own reason, and nothing is
   framed. Its reach has a limit: for a file on another origin the check reads the bytes and the type (with CORS), and its
   headers only if its server lists them in `Access-Control-Expose-Headers`; otherwise a CSP header is ended by the
   view's policy check (`viewCsp`, `viewCspReportOnly`), and `X-Frame-Options` or `frame-ancestors` stop the frame
   (`documentSilent`). Embedders should expose them. Where the answer cannot be read there is no check, and the view's own checks stand alone.
7. **The policies in force.** A policy in the file's response headers applies to F, and C and the worker inherit it
   beside the `<meta>`: that is the `fileHeaders` row of `INHERITED_CONTEXT`, with its column in `SEALED_REACH`. The view
   provokes a load per directive that the `<meta>` admits and one it refuses (`POLICY_CANARIES`), reads every violation
   by the policy text and disposition it carries, and ends the build with `viewCsp` or `viewCspReportOnly` when another
   policy is in force (I18), before anything of the app is sent or whenever it comes later. The start-up gates
   (`STARTUP_GATES`) confirm, in the view and in the worker's prelude before the entry, that the browser enforces the
   file's policy, the view's sandbox and the worker's allowlist (I15). Behind both stand the renderer's rules, which keep
   the loads a check cannot see from existing.
8. **No `srcdoc` path for sealed mode.** A host page that cannot serve the file names an `http(s)` copy of it. Strict,
   cooperative and worker mode keep their `srcdoc` documents, their Trusted Types handling, the policy generator
   ([ADR-007](ADR-007-typed-origins.md)) and the host passes they use (design 03, "The network build"). The network build
   therefore has two view bootstraps, sealed mode's and strict mode's (with the fetch bridge's branch), each hashed under
   its own name; `viewScriptHash()` is strict mode's there.

## Alternatives considered

- **Keep the `srcdoc` view** (the decision to shelve the served document). The view and the worker keep inheriting the host page's policy list, and each row of
  `INHERITED_CONTEXT` it reaches needs a construction of its own: the class the board's passes kept finding.
- **The policy in a response header** (research 20; [ADR-001](ADR-001-continue-or-adopt.md)'s CSP-delivery mode). It
  needs control over the embedder's headers, the file's policy would be the embedder's text rather than the library's
  constant, and the view could not tell it from a site-wide header. The `<meta>` is enough to start a policy of the
  file's own (research 27, Q1), and a header on the file is what the check refuses.
- **A `srcdoc` fallback where the file cannot be served.** It keeps the inherited-policy path, and its review, for the
  embedders least likely to notice which path they run. The owner's decision ([`OR-2026-11-19-review-2-answers`](RULINGS.md#or-2026-11-19-review-2-answers), 3): none; a page of its own non-opaque origin
  may use the file beside it.
- **`documentUrl` defaulting to the bundle's own copy** (`new URL('./sealed-document.html', import.meta.url)`, the
  owner's decision, [`OR-2026-11-18-review-1-answers`](RULINGS.md#or-2026-11-18-review-1-answers), 4, conditional on the bundlers).
  Research 32 found that most do not serve the file unchanged, so it stays required.
- **A script in F** that starts the worker, relays the ports or sizes C. F takes its real origin in seven of the twelve
  wrong ways of opening it (research 28, Q1), so any code of F's runs with the embedder's authority there. F runs only
  the guard; C is sized by a constant stylesheet admitted by its hash.
- **The file on another site than the host page.** Allowed, not recommended: a wrongly opened file then holds that
  site's authority instead of the embedder's, but the site is one more host trusted with the app, and it buys no thread
  of its own (a loop in F or C stalled the host page on the headless shell, Firefox and WebKit, whatever the file's site:
  research 28, Q4).

## Consequences

- **What an embedder deploys.** "No backend, no server config" becomes **one static file, no response headers that set
  a policy on it**: the package's `sealed-document.html`, unchanged, at `documentUrl`, served as `text/html` with no
  `Content-Security-Policy`, `-Report-Only` or `X-Frame-Options` and no `frame-ancestors`, whatever its sources;
  the host page's policy admits it in `frame-src`, and in `connect-src` for the check of the file. A URL that changes
  with the version keeps a stale copy out of a cache; a stale one ends with its own reason
  ([Registering the element](API.md#registering-the-element),
  [Migrating to the served document](API.md#migrating-to-the-served-document)).
- **Bundlers** (research 32, Chromium, 2026-11-18). The file goes, not imported, into the directory the site serves
  static files from: that works with every tool. Imported as an asset, Vite's production build and Next.js serve it
  unchanged by default; webpack's production build minifies it unless `.html` is an `asset/resource`; Rollup, esbuild
  and Bun do not copy it; Vite's dev server, Parcel and Bun's dev server rewrite it, with no setting found for the last
  three. The check of the file names a rewritten copy (`documentChanged`).
- **Host pages** (research 34; design 05, step 3.10). An `http(s)` copy of the file works from every host page measured:
  a browser's `file:` page on all three engines, a Chromium extension's page, Electron. The file beside the page works
  on Electron's `file:` and on an app's own standard, secure scheme (measured on Electron 45 alone; Tauri, Capacitor and
  other shells are not). A browser's `file:` page (its origin reads `"null"`, so the guard cannot tell a sandboxed F
  from one that is not) and an extension's page (the file runs there only as a sandbox page with a narrowed policy,
  where the guest's realms read the extension's files under the `<meta>`) are refused, with the reason that names an
  `http(s)` copy.
- **An embedder policy on the host page.** Under `Cross-Origin-Embedder-Policy: require-corp` without
  `Cross-Origin-Opener-Policy: same-origin`, Chromium frames the file (the element's frame is `credentialless`); Firefox
  and WebKit refuse the frame of a file whose response does not opt in, and the build ends with `documentSilent`; under
  `credentialless`, Firefox refuses it the same way (the directive matrix, `test/e2e/directive-matrix.ts`, measured
  2026-11-19). Which header on the file makes them frame it is **not measured** with the library. The nearest
  measurement is research 20's (Q2, a precursor file under a host page that was cross-origin isolated, which the
  library refuses): there Firefox framed the file only with `Cross-Origin-Embedder-Policy` (either value) and
  `Cross-Origin-Resource-Policy: cross-origin` on it, WebKit only with `Cross-Origin-Embedder-Policy: require-corp`, and
  Chromium with `Cross-Origin-Embedder-Policy` alone. The check of the file passes both headers.
- **What the host page's policy does not reach:** the view and its worker. The element's own code still runs in the
  host page's realm, and `HOST_PASSES` (`src/lib/host-passes.ts`) lists each of its functions that receives guest
  content. Those that read guest text (the entry scan, the module rewrite, the stylesheet scans and cut, the worker's
  source) run in the host page only in the network modes; sealed mode runs them in the worker's prelude and the view
  instead (each row's `inSealed`), and the `srcdoc` path is the network build's code alone (design 05, steps 3.7 and 4).
- **What it adds** (design 03, "What the served document does not change, and what it adds"): a URL any site can frame
  (the guard keeps that content opaque, and the address bar is then the other site's: a documented limit), a deployment
  step, a policy the file's server can add (the check and the policy check), a host trusted with the app, and, on
  Chromium, autofill that treats the view's fields as a page's, which the view's value model answers (I16;
  [research 29](research/29_autofill/README.md#measured-in-the-served-document)). It does not change the permission
  state keyed to the top-level page, the secure-context bit, or the host page's thread.
- **What it costs** (docs/API.md#registering-the-element has the figures): start-up within a few milliseconds of the
  `srcdoc` view's; the check of the file, one request and one SHA-256 per page before its first build; the policy check,
  once per build with no time limit of its own, measurable on Firefox only.
- **The tests that hold it**: `test/unit/sealed-document.test.ts` (one script, the guard, the constant policy, the same
  bytes in both builds), `test/e2e/served-view.spec.ts` and `test/e2e/served-document.spec.ts` (the twelve ways of
  opening the file, the shadow root, `submit`, a `<base>` in the host page), `test/unit/document-url.test.ts` and
  `test/e2e/document-url-host.spec.ts` (the rule of `documentUrl`), `test/e2e/served-file-check.spec.ts` and
  `test/unit/document-check.test.ts` (the check of the file), `test/e2e/startup-order.spec.ts` and
  `test/e2e/startup-gates.spec.ts` (the start-up order and gates), `test/e2e/policy-check.spec.ts` and
  `test/unit/policy-check.test.ts` (the policy check), the directive matrix and the realistic host on the file's
  response, and `scripts/smoke-package.sh` (the file in the package).

### Revisit if

- a browser gives frames an integrity check: then the file's host need not be trusted with the app;
- Tauri, Capacitor, Safari or Android are measured: then the host pages that can use the file beside them;
- a header on the file under a host page's embedder policy is measured with the library on Firefox and WebKit: then
  the recipe for such a host page;
- the bundlers serve the file unchanged by default: then `documentUrl` can default to the bundle's copy;
- an isolated host page is to be supported: then the file needs headers a `<meta>` cannot carry (research 27, Q4).
