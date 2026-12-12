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

- [**ADR-001 — Continue, or adopt an existing solution?**](ADR-001-continue-or-adopt.md) —
  the build-vs-adopt case, an axis-by-axis comparison of opaque vs unique origins, a
  [field scan of 2026 entrants](ADR-001-continue-or-adopt.md#field-scan--august-2026), and the
  hybrid strategy (adopt the commodity layers, keep the differentiator).
- [**ADR-002 — How should host and guest call each other?**](ADR-002-host-guest-broker.md) —
  why the call broker was built in-house rather than adopted, its design choices, and the
  guarantees they give.
- [**ADR-003 — How does the host observe and control a sandbox's lifecycle?**](ADR-003-lifecycle-and-liveness.md) —
  per-instance events, the lifecycle states, `terminate()` / `reset()`, and the opt-in liveness
  watchdog with what it can and cannot bound.
- [**ADR-004 — Files are guest-realm blob URLs**](ADR-004-files-as-blob-urls.md) — why the
  virtual-files Service Worker was removed, how registered files reach the guest, and the
  alternatives rejected.
- [**ADR-005 — Strict mode**](ADR-005-strict-mode.md) — guest logic in a worker, a view that runs
  only the library's hash-admitted bootstrap (the default, sealed mode, is it with no network): the guarantees, the renderer, flow control, the probe findings that
  shaped it, the residuals, and why cooperative mode's limits are a frozen list.
- [**ADR-006 — A host-mediated fetch bridge**](ADR-006-fetch-bridge.md) — `sandboxFetch()`: why a
  reserved broker method, the bridge discipline (no credentials, no redirects, exact origins, caps), the
  `fetch` log and what the bridge cannot hide.
- [**ADR-007 — Typed origins**](ADR-007-typed-origins.md) — the guest policy is a fixed template per mode and the
  embedder lists exact origins per kind of load (`origins`); why that replaced the raw-CSP `connectionsAllowed` and
  its guard rails, the accepted origin grammar, what became unrepresentable.
- [**ADR-008 — Sealed mode**](ADR-008-sealed-mode.md) — the default has no network: strict mode's view and worker with
  no network code on its path, a config with no mode that names `origins` or `fetchBridge` refused with a reason that
  names `mode: 'strict'`, and the review board's scope.
- [**ADR-009 — The network modes behind a build flag**](ADR-009-network-modes-build-flag.md) — the package is sealed mode
  alone: strict, cooperative and worker mode, `origins` and `fetchBridge` are in the build only with
  `WEB_SANDBOX_NETWORK_MODES=1`, by two entries and a classified module graph, never a run-time switch.
- [**ADR-010 — Sealed mode's view is a static file the embedder serves**](ADR-010-served-document.md) —
  `sealed-document.html`, served unchanged at `documentUrl` with no header that sets a policy on it, its policy a
  constant `<meta>`, no `srcdoc` fallback: who is trusted with the file, the check of the file and of the policies in
  force, the bundlers and the host pages that can use it.

## Planning

- [**BACKLOG.md**](BACKLOG.md) — the open work: what is not done, is deferred or waits for the owner, and the
  limits documented as accepted. Finished items are in the archive.
- [**design/**](design/README.md) — the design, built and reviewed: one app per element (`start(app)`), what an app hands
  to the host page, and the served document (D8), with the invariant each part must hold and the order of the work.
  [05](design/05-build-order.md) says which rows are built, and each built row's "As built" note in its part says what
  the code does where the design left it open.

## Research

- [research/](research/README.md) — the documented attack vectors 01 to 14 with reproductions, and the design probes, measurements and
  evaluations 15 to 34 (strict mode, view isolation, the relay worker, the served document, sealed mode, autofill, links,
  bundlers, non-http hosts), the formal-methods evaluation and the finding classes. The reproductions run with
  `bun run test:e2e`.

## Archive

- [**archive/**](archive/README.md) — history, not current state: the security review reports (adversarial, broad,
  focused, verification, review rounds 1 to 5), the done backlog items, and the finished research notes. A finding or a
  backlog item cited by ID (`R5:M-2`, `S44`) resolves there through [ids.ts](ids.ts).

## Reading order

To integrate the sandbox, read the [API reference](API.md). To work on it, start with
[ARCHITECTURE.md](../ARCHITECTURE.md) for the current state and the [backlog](BACKLOG.md) for the open work, then
[ADR-001](ADR-001-continue-or-adopt.md) for why the project exists in the form it does. The
research index is the primary asset — ADR-001 argues it is the hardest part to replicate.
