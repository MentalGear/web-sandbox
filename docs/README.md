# Documentation

## Reference

- [**ARCHITECTURE.md**](../ARCHITECTURE.md) — how the library is put together, on one page: the modes and realms, the
  channels and frames, the lifecycle reducer and its state diagram, the budgets and the module map, with the tables
  generated from the code.
- [**THREAT-MODEL.md**](THREAT-MODEL.md) — the security model as it stands: the assets and parties, the trust
  boundaries, each security property with its mechanism, chokepoint and test, availability under the owner's rule,
  what is out of scope and what the embedder must configure, the accepted risks, and how findings are reported and
  fixed.
- [**API.md**](API.md) — the public surface: the element, every configuration option, methods, events,
  lifecycle, refusal codes, the globals guest code gets in each mode, and the limits. Its configuration, limits,
  reasons, host lines, policies and budgets are generated from the code; the rest is checked against it by
  `test/unit/api-docs.test.ts`.

## Decisions

Each ADR states its decision as it stands; how it changed is in [the archive](archive/README.md#adrs).

<!-- generated:begin adr-index -->
- [**ADR-001: Continue `web-sandbox`, or adopt an existing solution?**](ADR-001-continue-or-adopt.md) — Accepted, 2026-08-29, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-002: How should host and guest call each other?**](ADR-002-host-guest-broker.md) — Accepted, 2026-10-10.
- [**ADR-003: How does the host observe and control a sandbox's lifecycle?**](ADR-003-lifecycle-and-liveness.md) — Accepted, 2026-10-11, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-004: Files are guest-realm blob URLs**](ADR-004-files-as-blob-urls.md) — Accepted, 2026-10-13, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-005: Strict mode — guest logic in a worker, a view that runs no guest script**](ADR-005-strict-mode.md) — Accepted, 2026-10-13, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-006: A host-mediated fetch bridge**](ADR-006-fetch-bridge.md) — Accepted, 2026-10-13.
- [**ADR-007: Typed origins — the guest policy is a template, the embedder lists origins**](ADR-007-typed-origins.md) — Accepted, 2026-10-14, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-008: Sealed mode — the default has no network**](ADR-008-sealed-mode.md) — Accepted, 2026-10-24, amended by [ADR-009](ADR-009-network-modes-build-flag.md), [ADR-010](ADR-010-served-document.md).
- [**ADR-009: The network modes behind a build flag — the package is sealed mode alone**](ADR-009-network-modes-build-flag.md) — Accepted, 2026-11-14, amended by [ADR-010](ADR-010-served-document.md).
- [**ADR-010: Sealed mode's view is a static file the embedder serves — its policy in a `<meta>`, no `srcdoc`**](ADR-010-served-document.md) — Accepted, 2026-11-28.
<!-- generated:end -->

## Planning

- [**backlog/**](backlog/README.md) — one file per backlog item, whatever its status, and the index generated from their
  headers: the open work (what is not done, is deferred or waits for the owner), the limits documented as accepted and
  the finished items.
- [**design/**](design/README.md) — the design, built and reviewed: one app per element (`start(app)`), what an app hands
  to the host page, and the served document (`OR-2026-11-07-served-document`), with the order of the work (their invariants are in the [threat model](THREAT-MODEL.md#the-invariants-of-one-app-per-element)).
  [05](design/05-build-order.md) says which rows are built, and each built row's "As built" note in its part says what
  the code does where the design left it open.

## Research

- [research/](research/README.md) — the documented attack vectors 01 to 14 with reproductions, and the design probes, measurements and
  evaluations 15 to 34 (strict mode, view isolation, the relay worker, the served document, sealed mode, autofill, links,
  bundlers, non-http hosts), the formal-methods evaluation and the finding classes. The reproductions run with
  `bun run test:e2e`.

<!-- generated:begin research-index -->
- [**Research 01: CSP Bypass via Nested Iframe**](research/01_csp_bypass/README.md) — The `iframe-sandbox` relies on a dynamically generated Content Security Policy (CSP) based on query parameters (`allow` and `unsafe`) passed to `inner-frame.html`.
- [**Research 02: Service Worker Tampering**](research/02_sw_tampering/README.md) — The `iframe-sandbox` uses a Service Worker on the `sandbox.localhost` origin.
- [**Research 03: Storage Sharing**](research/03_storage_sharing/README.md) — The sandbox architecture relies on a single origin `http://sandbox.localhost:3333` for all sandbox instances.
- [**Research 04: WebSocket Bypass**](research/04_websocket_bypass/README.md) — Service Workers only intercept HTTP/HTTPS requests (fetch API).
- [**Research 05: Outer Frame DOM Tampering**](research/05_outer_frame_tampering/README.md) — The `inner-frame` executes user code.
- [**Research 06: Protocol Handlers**](research/06_protocol_handlers/README.md) — Attempted to register a custom protocol handler (`navigator.registerProtocolHandler`) from within the sandbox.
- [**Research 07: Data URI Navigation**](research/07_data_uri_navigation/README.md) — Attempted to navigate the top-level window (`window.top.location`) to a `data:` URI from within the sandbox.
- [**Research 08: Session Exhaustion (DoS)**](research/08_session_exhaustion/README.md) — The new architecture introduces Server-Side Session State to manage Unique Origins and CSP configurations.
- [**Research 09: Monkey Patch Bypass**](research/09_monkey_patch_bypass/README.md) — The decision to replace the Service Worker with "Monkey Patching" (overwriting `window.fetch`) for network logging introduces a new vulnerability.
- [**Research 10: Base Tag Hijacking**](research/10_base_tag_hijacking/README.md) — Injecting a `<base href="...">` tag allows an attacker to manipulate the base URL for relative paths.
- [**Research 11: CSP Delivery via `<meta>` — Limits and Failure Modes**](research/11_meta_csp_delivery/README.md) — The local-first architecture has no server, so the Content Security Policy is delivered as a `<meta http-equiv>` tag spliced into the `srcdoc` string (`src/host.ts:256`, injected by `createIframe()`).
- [**Research 12: Directives Dropped by the Empty-Array Rule Do Not All Fall Back**](research/12_non_fallback_directives/README.md) — `generateCSP()` omits any directive whose value is an empty array.
- [**Research 13: Popup Exfiltration**](research/13_popup_exfiltration/README.md) — `allow-popups` lets a sandboxed script exfiltrate data by opening a new window to an attacker-controlled URL.
- [**Research 14: Self-Navigation Exfiltration and Port Hand-Off**](research/14_self_navigation/README.md) — A sandboxed frame with only `allow-scripts` could carry data out by navigating itself:
- [**Research 15: Strict-mode probes, measured before building**](research/15_strict_mode/README.md) — Most of the design holds.
- [**Research 16: where the strict view runs, and what it can cost the host page**](research/16_view_isolation/README.md) — Measured on headless Playwright 1.58.1 (Chromium, its headless shell, Firefox and WebKit builds) on a 4-core VM, 2026-10.
- [**Research 17: machine-checked proofs (Lean) or tests?**](research/17_formal_methods/README.md) — Should the library use Lean proofs?
- [**Research 18: the classes behind the findings, and how to close them by construction**](research/18_finding_classes/README.md) — Do the bugs that keep coming up share a common problem class, and is there a better way to close all of them by construction?
- [**Research 19: a trusted relay worker, probed before building**](research/19_relay_worker/README.md) — In strict mode the view spawns the guest's worker, so the worker's error events and messages land on the view's thread, which is the host page's thread in Firefox, WebKit and Chromium's headless…
- [**Research 20: a served-document mode, probed before building**](research/20_served_document_mode/README.md) — Every sandbox document is a `srcdoc` frame, so each inherits the host page's policy container: its CSP (`base-uri` and `img-src` included) and Trusted Types.
- [**Research 21: forcing `crossorigin="anonymous"` on the strict view's loads**](research/21_crossorigin_loads/README.md) — The strict view's renderer keeps `img`, `picture`, `video`, `audio`, `source`, `track` and `link` elements with `http(s)` URLs from the policy's lists (`origins.images`, `media`, `styles`), and guest…
- [**Research 22: Review trajectory: is the finding curve bending?**](research/22_review_trajectory/README.md) — Every review round since 2026-10-14, counted by what each finding could do, and the coordinator's evaluation of the approach after each board pass.
- [**Research 23: pointer, wheel, scroll and focus input in strict mode**](research/23_view_input/README.md) — Can strict mode's inert view give a guest the input it needs for drag-and-drop, gestures, custom pointer sliders and virtual scrolling, with no guest code in the view and no guarantee weaker?
- [**Research 24: sealed mode, and WebAssembly in it**](research/24_sealed_mode/README.md) — Every data finding of the board's passes that reached strict mode needed one of its two network options, `origins` or `fetchBridge` (research 22).
- [**Research 25: the guest's styles under the host page's `style-src`**](research/25_cssom_styles/README.md) — The view of strict and sealed mode is a `srcdoc` document, so it inherits the host page's policy list (`INHERITED_CONTEXT.cspPolicyText`, `cspReporting`; BD6:ISO-2).
- [**Research 26: an interpreter logic tier, probed before building**](research/26_interpreter_logic_tier/README.md) — In sealed mode the content's logic runs as native JavaScript in a worker whose globals are cut down to an allowlist (ADR-008, `worker-globals.ts`).
- [**Research 27: the served document with no response headers**](research/27_served_document_headerless/README.md) — `OR-2026-11-07-served-document` (research 24) moves sealed mode to a served document: one static file the embedder serves, loaded in an `iframe[sandbox="allow-scripts"]`, with the view and the worker…
- [**Research 28: the served topology, and what it can guarantee by construction**](research/28_served_topology/README.md) — `OR-2026-11-07-served-document` (research 24) moves sealed mode from `srcdoc` documents to a served document; research 27 measured that a header-less file with a `<meta>` policy, framed with…
- [**Research 29: the browser's autofill in forms a guest renders**](research/29_autofill/README.md) — In sealed mode (the default; research 24, docs/API.md "Building an app in sealed mode", `examples/sealed-app/`) the guest's UI is markup that the view's renderer admits into an opaque-origin frame,…
- [**Research 30: the popup blocker and a host page that opens a link after the view's click**](research/30_links_popup/README.md) — A proposed option, not built: `config.links: Record<string, string>`, names mapped to exact `https:` URLs the embedder lists.
- [**Research 31: the served document's start-up, measured as the design draws it**](research/31_served_startup/README.md) — 03 · The served document now draws the served file F as a static file with a `<meta>` policy and one synchronous guard, the view C as an element of F's markup…
- [**Research 32: the package's own `sealed-document.html`, written as `new URL('./sealed-document.html', import.meta.url)`**](research/32_document_asset/README.md) — The next version ships a static file, `sealed-document.html`, that the embedder's site must serve, and the library must know its URL.
- [**Research 33: a listed link's real `href` in the view, and what the browser fetches before the click**](research/33_link_href/README.md) — 02 · What an app hands over lets an embedder list URLs (`links`); the view marks a link whose `href` is one of them, the user's click on it is the request, and the host page opens the listed URL in a…
- [**Research 34: the served document on a host page that is not on `http(s)`**](research/34_non_http_host/README.md) — The served document of 03 frames a static file F from `documentUrl`; F's `<meta>` holds the policy, its one script is the guard, its static markup holds the view C, and C starts the guest's worker…
<!-- generated:end -->

## Archive

- [**archive/**](archive/README.md) — history, not current state: the security review reports (adversarial, broad,
  focused, verification, review rounds 1 to 5, every pass of the S74 board and the design reviews), the backlog's history files, and the finished research notes. A finding cited by ID
  (`R5:M-2`) resolves there through [ids.ts](ids.ts); a backlog item (`S44`) resolves to its file in [backlog/](backlog/README.md).

## Reading order

To integrate the sandbox, read the [API reference](API.md). To work on it, start with
[ARCHITECTURE.md](../ARCHITECTURE.md) for the current state and the [backlog](backlog/README.md) for the open work, then
[ADR-001](ADR-001-continue-or-adopt.md) for why the project exists in the form it does. The
research index is the primary asset — ADR-001 argues it is the hardest part to replicate.
