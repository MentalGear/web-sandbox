# Backlog

The work of `web-sandbox` that is not finished, and the finished items' records: one file per item in this folder, named
by its ID (`S79.md`, `T10.md`, `B5.md` for the cited `BL:B5`). An item's header (its first lines, between the `---`
fences) holds its ID, title and status, and the index below is generated from the headers: finishing an item is a change
of its header's `status`, and `bun run docs:gen` regenerates the index. A cited ID (`S6`, `BL:B5`) resolves to its file
([ids.ts](../ids.ts)). The current state of the library is in [ARCHITECTURE.md](../../ARCHITECTURE.md) and
[API.md](../API.md), not here.

Whether this project should continue at all, rather than adopting an existing solution, is answered separately in
[ADR-001](../ADR-001-continue-or-adopt.md). This backlog assumes its conditional "continue".

**Priority**: P0 blocks everything else · P1 next · P2 planned · P3 opportunistic.
**Effort**: S ≈ hours · M ≈ days · L ≈ week+.

**Status**: `open` (to do or in progress) · `waiting` (after another step, or for a decision) · `deferred` · `documented`
(a limit stated as accepted) · `accepted` · `done` · `closed` (obsolete). An item's `detail` says what its status
needs said.

## Items

<!-- generated:begin backlog-index -->
### Open

| Item | Status | What |
| :--- | :--- | :--- |
| [S49](S49.md) | ⏳ open (P3 · M) | Fold worker mode into strict mode with `entry` |
| [S60](S60.md) | ⏸️ waiting, after we are done | Repository and docs clean-up, then independent adversarial reviews |
| [S69](S69.md) | 💤 deferred, ([`OR-2026-10-19-relay-deferred`](../RULINGS.md#or-2026-10-19-relay-deferred)) | Build the relay worker |
| [S74](S74.md) | ⏸️ waiting, after every phase is done | A final independent adversarial review board |
| [S79](S79.md) | ⏳ open (P2 · M · medium) | Desktop Chromium: the view's liveness ping ends a healthy sandbox on one documented stall |
| [S81](S81.md) | ⏳ open (P3 · S · low) | Tests that fail under heavy machine load |
| [S82](S82.md) | ⏳ open (P3 · M · low) | S74 pass 1: the low findings, one checklist |
| [S83](S83.md) | ⏳ open (P2 · S · high, availability only) | A rejected Symbol or BigInt is counted as 0 characters by the uncaught budget |
| [S84](S84.md) | ⏳ open (P2 · S · medium, availability only) | The strict view's `VIEW_LISTEN` has no flow control: an `on()`/`off()` loop is uncounted |
| [S85](S85.md) | ⏳ open (P3 · S · low, availability only) | The strict view's input outbox scans every slot on each event |
| [S87](S87.md) | ⏳ open (P3 · S · low, availability only) | A `fileswritten` listener that calls `listGuestWrites()` copies every pending write's bytes each time |
| [S89](S89.md) | ⏳ open (P3 · S · low, availability only) | A resizable `ArrayBuffer`'s maximum is reserved by the browser before any receiver measures it |
| [S90](S90.md) | ⏳ open (P3 · M · to measure) | On Chromium a page's Content-Security-Policy does not govern requests to an installed extension's web-accessible resources |
| [S91](S91.md) | ⏳ open (P3 · M · low) | A hidden page (a background tab) is not measured on Firefox and WebKit |
| [S92](S92.md) | ⏳ open (P3 · M · low, compatibility) | Which headers on the served file let Firefox and WebKit frame it under a host page's Cross-Origin-Embedder-Policy |
| [S93](S93.md) | ⏳ open (P3 · S · low, docs) | Dev servers' static directories: the recipe's caveats are from docs and source, not measured |
| [S94](S94.md) | ⏸️ waiting, decide (P3 · S · low) | Refusing every origin off http(s) except those named, in place of a list of extension schemes |
| [S95](S95.md) | ⏳ open (P3 · S · low) | `animatingProperties` reads a computed style, which is empty in a document not laid out on Firefox |
| [S96](S96.md) | ⏳ open (P3 · M · medium, availability only) | WebKit keeps a frame's memory when it held a `<track>` whose mode was not `disabled`, or a media element with `controls` |
| [S97](S97.md) | ⏳ open (P3 · M · low, availability only) | WebKit: each sealed start adds about 3.5 MB and one `CryptoQueue` thread to the web process |
| [S98](S98.md) | ⏳ open (P3 · S · low) | The media-src canary's fallback on Firefox rests on Firefox not fetching a preloaded track |
| [S99](S99.md) | ⏳ open (P3 · S · low, cosmetic) | Console noise and one start error text that names only the host page's policy |
| [S100](S100.md) | ⏳ open (P3 · S · low, no data effect) | The library's own console lines name the broken rule and quote no guest text |
| [S101](S101.md) | ⏳ open (P3 · S · low, correctness) | An entry that leaves its scope with a top-level `let` of a global name posts clean verdicts, so the build is `ready` and then ends |
| [S103](S103.md) | ⏳ open (P3 · S · low, to measure) | A WebVTT `STYLE` block is CSS the view never cuts |
| [S105](S105.md) | ⏳ open (P3 · S · low, availability only, to measure) | The worker's source holds the entry twice, once as a JSON literal that can be 6 times the entry |
| [S108](S108.md) | ⏳ open (P2 · S · medium, availability only) | The guest's `bridge` is the broker itself: forged requests to its own methods post unasked answers outside every budget |
| [S109](S109.md) | ⏳ open (P2 · M · high on WebKit's GStreamer ports, availability only; Safari to measure) | WebKit (WPE): two media elements that load bytes that are not media at the same time can deadlock the page's process |
| [S112](S112.md) | ⏳ open (P3 · M · style, no data effect) | The S76 review's proposals |
| [T10](T10.md) | ⏳ open (P2 · M) | A run reruns every spec for every change, from files served live |
| [T11](T11.md) | ⏳ open (P1 · M · test gap in the default mode) | The sealed variants of the e2e suite and the lifecycle model run in sealed mode; one Chromium overrun run does not yet |
| [T12](T12.md) | ⏳ open (P3 · S · low, test gap) | V3's link actions attribute a request to an action by a fixed wait |

### Limits documented as accepted

| Item | Status | What |
| :--- | :--- | :--- |
| [S8](S8.md) | documented, accepted risk (cooperative mode; a limit, S44) (P3) | Pre-policy egress window |
| [S25](S25.md) | documented, (by design) | Guest data can carry own `__proto__` keys |
| [S36](S36.md) | documented, (a cooperative-mode limit, S44) | Focus, clipboard and messages to the host window |
| [S44](S44.md) | documented, (limits) | Cooperative-mode limits, one frozen list |
| [S111](S111.md) | documented, (`OR-2026-12-12-fixed-picker`; a fix only if the owner asks) | A fixed-position or top-layer control is revealed past the element's box |

### Finished

| Item | Status | What |
| :--- | :--- | :--- |
| [T1](T1.md) | ✅ done | The entire e2e suite is dark |
| [T2](T2.md) | ✅ done | `test/unit` never runs, and is red when it does |
| [T3](T3.md) | ✅ done | `bun test` and `bun run build` fail on stale paths |
| [T4](T4.md) | ✅ done | Presets are not wired into the tests |
| [T5](T5.md) | ✅ done | Egress specs rely on request routing that can miss guest requests |
| [T6](T6.md) | ✅ done | Two CPU-heavy unit tests failed once on a loaded machine |
| [T7](T7.md) | ✅ done | A host-load test that fails on a loaded machine at the base too |
| [T8](T8.md) | ✅ done | An e2e run could test another checkout's code |
| [T9](T9.md) | ✅ done | Every host measure through one module, and no bound that measures the machine |
| [S1](S1.md) | ✅ done | Worker mode escapes the sandbox CSP |
| [S2](S2.md) | ✅ done | User markup can delete the injected CSP |
| [S3](S3.md) | ✅ done | The session id is readable by sandboxed code |
| [S4](S4.md) | ✅ done | `scriptUnsafe` has no guard rail |
| [S5](S5.md) | ✅ done | No CSP violation reporting |
| [S6](S6.md) | ✅ done | No execution budget in iframe mode |
| [S7](S7.md) | ✅ done | Silently ignored CSP directives |
| [S9](S9.md) | ✅ done | `base-uri` and `form-action` are silently unrestricted |
| [S10](S10.md) | ✅ done | The guest frame can navigate itself to carry data out |
| [S11](S11.md) | ✅ done | A fresh port is handed to whatever document loads next |
| [S12](S12.md) | ✅ done | Risky capabilities are on the allow-list |
| [S13](S13.md) | ✅ done | No WebRTC egress guarantee |
| [S14](S14.md) | ✅ done | **script-src 'self'** admits other origins in the guest |
| [S15](S15.md) | ✅ done | The guest can read the host page's URL |
| [S16](S16.md) | ✅ done | An empty directive array can widen the policy |
| [S17](S17.md) | ✅ done | WebKit shows a frame the guest creates the host page URL |
| [S18](S18.md) | ✅ closed | WebKit sends the host page URL to same-site origins when the guest asks |
| [S19](S19.md) | ✅ done | A configured value or key could add CSP directives |
| [S20](S20.md) | ✅ done | Bootstrap check and config hygiene |
| [S21](S21.md) | ✅ done | The channel: one trusted INIT_PORT, a port guest code cannot reach |
| [S22](S22.md) | ✅ done | Logs, re-entrancy, fetch headers, calls in flight |
| [S23](S23.md) | ✅ done | Strict mode: the entry's scope and the prelude's lists |
| [S24](S24.md) | ✅ done | Strict view residuals: CSS references, the shared violation cap, browser link actions |
| [S26](S26.md) | ✅ done | A build that fails is a termination; the config is a copy |
| [S27](S27.md) | ✅ done | A committed inert file could run as a script of the next build |
| [S28](S28.md) | ✅ done | Guest writes: rate windows, stale marks, a synchronous throw, a documented disagreement |
| [S29](S29.md) | ✅ done | SVG animation re-animated a checked attribute in the strict view |
| [S30](S30.md) | ✅ done | `workerExecutionTimeout` could be evaded |
| [S31](S31.md) | ✅ done | Error text in reasons, assigned config keys, two eval writers, a refused config stored; fetch per build |
| [S32](S32.md) | ✅ done | The guest announces its port; a second announcement ends the environment |
| [S33](S33.md) | ✅ done | Lifecycle: calls queued while loading, a bounded load, one answer per build, one document |
| [S34](S34.md) | ✅ done | Policy: no `data:` workers; every policy step widens only its own kinds |
| [S35](S35.md) | ✅ done | Guest-realm hardening: keepalive, history traversal, `window.name`, DNS prefetch |
| [S37](S37.md) | ✅ done | No global lookups on EXECUTE; answers from the build; one fetch refusal text; packaging; presets; parse properties |
| [S38](S38.md) | ✅ done | The strict renderer was a list of what to remove |
| [S39](S39.md) | ✅ done | A file the strict view showed could open as a script-running document |
| [S40](S40.md) | ✅ done | One render could stall the host by fan-out; the view's document was unbounded |
| [S41](S41.md) | ✅ done | An event detail was bounded per string, not in total |
| [S42](S42.md) | ✅ accepted | CSS paint cost in the strict view can stall the host page |
| [S43](S43.md) | ✅ done | A guest worker keeps only allowlisted globals |
| [S45](S45.md) | ✅ done | Verification gaps: the policy steps' input, a strict entry's first log lines, tests that could not fail, CI |
| [S46](S46.md) | ✅ done | `ready` is the guest's check-in |
| [S47](S47.md) | ✅ done | The guest policy is a template; the embedder lists origins |
| [S48](S48.md) | ✅ done | Strict is the default; `'iframe'` is renamed `'cooperative'`; cooperative mode's limits are frozen |
| [S50](S50.md) | ✅ done | The host page's policy reaches the sandbox's frames |
| [S51](S51.md) | ✅ done | One console relay; byte budgets on log lines and RPC messages |
| [S52](S52.md) | ✅ done | The strict view's budget: characters, work per second, a linear renderer |
| [S53](S53.md) | ✅ done | Review round 1, the low findings and the cooperative residual |
| [S54](S54.md) | ✅ done | The owner's decisions after review round 1: images the guest writes, `text()`/`set()`, the view's hash, `allow-forms` |
| [S55](S55.md) | ✅ done | Review round 2: captured intrinsics, a snapshot measure, host-page refusals, lifecycle gaps, the view's time |
| [S56](S56.md) | ✅ done | Review round 3 |
| [S57](S57.md) | ✅ done | Review round 3: whole RPC frames, a call budget, the view's time, animations and autoplay |
| [S58](S58.md) | ✅ done | Review round 4 |
| [S59](S59.md) | ✅ done | Evaluate machine-checked proofs (Lean) |
| [S61](S61.md) | ✅ done, 2026-10-19 | Property, model-based and structural tests (from research 17) |
| [S62](S62.md) | ✅ done | Review round 4: the worker's only way out, values read once, the view's URL budget, build completion after load |
| [S63](S63.md) | ✅ done | Review round 5 |
| [S64](S64.md) | ✅ done | Review round 5's fixes, as slices of their classes |
| [S65](S65.md) | ✅ done, 2026-10-19 | One lifecycle reducer, with the model-based suite (S61.2) |
| [S66](S66.md) | ✅ done | Probe a trusted relay worker |
| [S67](S67.md) | ✅ done | One config schema |
| [S68](S68.md) | ✅ done | State the view's cost bound |
| [S70](S70.md) | ✅ done | For the owner: three edges the schema found |
| [S71](S71.md) | ✅ done | LM-1, a `fetch` record after its environment's teardown |
| [S72](S72.md) | ✅ done | The repeated-overrun rule (owner's decision on the 2 s limit) |
| [S73](S73.md) | ✅ done, 2026-10-19 | CSS-borne loads charged before they start |
| [S75](S75.md) | ✅ done, 2026-10-19 | A strict entry that ran was taken for one that failed (WebKit) |
| [S76](S76.md) | ✅ done, 2026-12-13 | Self-explaining code, generated reference docs: the owner's review |
| [S77](S77.md) | ✅ done (P2 · M · **high**) | The byte measure counts a proxy: a `File`'s name, a `Blob`'s type, a sparse array's `length` |
| [S78](S78.md) | ✅ done (P2 · S · **high**) | A tagged rejection reason evades the uncaught-characters budget on Firefox |
| [S80](S80.md) | ✅ done (P2 · S · medium) | The event-read scan was never built; the guest's event getters are unguarded by any test |
| [S86](S86.md) | ✅ done (P2 · S · low, test tooling) | Playwright's Firefox driver crashes on a navigation commit for a frame it has not seen attach |
| [S88](S88.md) | ✅ done | Upgrade Playwright for Ubuntu 26.04 runners |
| [S102](S102.md) | ✅ done | Research 15's probe P7 bounds the removal's own stall, timed in the page |
| [S104](S104.md) | ✅ closed (P3 · M · low, availability only) | The renewal after a fill is quadratic in the controls of one form on Firefox and WebKit |
| [S106](S106.md) | ✅ closed (P3 · M · medium, availability only) | 8 MiB of `all:var()` rules with one left out holds the host page 15 to 22 s at start-up on Firefox and WebKit |
| [S107](S107.md) | ✅ done (P3 · S · low) | A terminated app is built again, host methods included, when its element is only moved in the DOM |
| [S110](S110.md) | ✅ closed (P3 · M · low, compatibility) | The view admits no drop and keeps no date or time input |
| [B1](B1.md) | ✅ done | Promise-based RPC in both directions |
| [B2](B2.md) | ✅ done | Lifecycle: `terminate()`, `reset()`, state |
| [B3](B3.md) | ✅ done | Per-instance events — fixes a live defect |
| [B4](B4.md) | ✅ done | The library never registers its element |
| [B5](B5.md) | ✅ done | Host-mediated `sandbox.fetch` bridge |
| [B6](B6.md) | ✅ done | Content auto-sizing |
| [B7](B7.md) | ✅ done | Refusals carry a reason only the local side can set |
| [B8](B8.md) | ✅ done | Behaviour the API reference surfaced |
| [C1](C1.md) | ✅ done | In-sandbox VFS API |
| [C2](C2.md) | ✅ done | MIME types and binary files |
| [C3](C3.md) | ✅ done | File lifecycle and cap |
| [C5](C5.md) | ✅ done | Guest writes |
| [D1](D1.md) | ✅ done | Ship an installable package |
| [D2](D2.md) | ✅ done | CI |
| [D3](D3.md) | ✅ done | API reference |
| [H1](H1.md) | ✅ done | Duplicate documents |
| [H2](H2.md) | ✅ done | Naming drift |
| [H3](H3.md) | ✅ done | Type check is not part of the build |
| [H4](H4.md) | ✅ done | Research index |
| [H5](H5.md) | ✅ done | Missing repo basics |
<!-- generated:end -->

Review rounds, the capability snapshot, the first order of work and the first list of what was already done are in
[the archive](../archive/README.md).

---

## Parity Reference

Where the items above come from. This table covers the solutions named in the repo's original
comparisons; for the 2026 entrants (`quickjs-wasi`, `@tanstack/ai-isolate-quickjs`, `zushi`,
`lifo`, BrowserPod) see the
[field scan in ADR-001](../ADR-001-continue-or-adopt.md#field-scan--august-2026). Legend: ✅ shipped · 🟡 partial · ❌ missing · ➖ n/a by design.

| Capability | web-sandbox | websandbox | Penpal | Zoid | cross-origin-embed |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Isolation with no server config | ✅ opaque origin | 🟡 | ➖ | ➖ | ❌ wildcard DNS |
| Private `MessageChannel` | ✅ | ❌ | 🟡 | ✅ | ❌ |
| Promise-based RPC | ✅ **B1** | ✅ | ✅ | ✅ | ➖ |
| Typed package / `d.ts` | ✅ **D1** | ✅ | ✅ | ✅ | ✅ |
| Headless (worker) execution | ✅ **S1** | ❌ | ❌ | ❌ | ❌ |
| Virtual files | ✅ **C1** | ❌ | ➖ | ❌ | ❌ |
| Host-mediated network | ✅ **B5** | ❌ | ➖ | ✅ | ❌ |
| Auto-sizing | ✅ **B6** | ❌ | 🟡 | ✅ | ✅ |
| Execution quotas | ✅ **S6** (time, strict mode; memory open) | ❌ | ➖ | ❌ | ➖ |

We lead on four rows: isolation without server config, headless (worker) execution and virtual
files outright, and execution quotas as the only solution with any support (a time bound on every
engine in strict mode; memory is still open). Those four,
plus the private channel (matched only by Zoid), are the rows the backlog must not regress.

Larger bets that follow from the same comparison, both **P3**: an **opt-in host-served mode** that
delivers CSP as an HTTP **header** while keeping the opaque origin via the `sandbox` attribute —
which closes S7, S8 and most of S2 at once, and needs no wildcard DNS (see
[ADR-001](../ADR-001-continue-or-adopt.md); note this is *not* the unique-origin model, which is a
downgrade on the origin axis); and
a **logic tier evaluation** (upgraded from a speculative spike): as of the
[2026-08 field scan](../ADR-001-continue-or-adopt.md#field-scan--august-2026) this is a solved,
MIT-licensed commodity — evaluate [`vercel-labs/quickjs-wasi`](https://github.com/vercel-labs/quickjs-wasi)
(VM snapshot/restore, which also serves B2's `reset()`) and `@tanstack/ai-isolate-quickjs`, with
[`reearth/zushi`](https://github.com/reearth/zushi) as the reference for how a QuickJS logic tier
meets an opaque-origin UI tier. Do not write a JS engine.

---

## Rejected / Out of Scope

| Proposal | Source | Why not |
| :--- | :--- | :--- |
| Wildcard DNS + SSL as the **default** | `cross-origin-html-embed` | Destroys the local-first property, the one thing no competitor offers. Opt-in only. |
| Iframe-scoped Service Worker ("hub" model) | Considered internally | Needs a sandbox origin that can register SWs, re-opening privilege escalation. See [`ARCHITECTURE_COMPARISON.md`](../archive/research/ARCHITECTURE_COMPARISON.md). |
| Service-Worker VFS (host-level hub) | The original virtual-files design | Never served a file: the opaque-origin `srcdoc` guest is never a client of any Service Worker. The worker was also served as untranspiled TypeScript, partitioned as a third-party iframe, and lost files sent before it loaded. Replaced by guest-realm blob URLs, [ADR-004](../ADR-004-files-as-blob-urls.md). |
| Service Worker update integrity (was C4) | [`SW-verify-before-update.md`](../archive/research/SW-verify-before-update.md) | No Service Worker is left to protect (ADR-004). |
| `allow-same-origin` for API compatibility | `websandbox` | Root cause of findings 01, 02 and 05. Enforced by T2's deny-list test. |
| Agent runtime in the trusted base | [`RESEARCH_SANDBOXING.md`](../archive/research/RESEARCH_SANDBOXING.md) | Keep the base dumb; agents load as user code so their bugs stay inside the sandbox. |
| BrowserPod / CheerpX as a dependency | [2026-08 field scan](../ADR-001-continue-or-adopt.md#field-scan--august-2026) | Proprietary licence — free only for personal and open-source use. Disqualified as a dependency. |
| Building a full OS / Linux tier | Same | BrowserPod and `lifo` are years ahead, and it is not this project's problem. |
| Writing our own JS engine / VM tier | Same | `quickjs-wasi` and `@tanstack/ai-isolate-quickjs` are MIT and maintained. Adopt, don't build. |
| Nonce-based CSP instead of `'unsafe-inline'` | General best practice | No benefit under an opaque origin with immutable `srcdoc` CSP — [`CSP_CONFIG_RATIONALE.md`](../archive/research/CSP_CONFIG_RATIONALE.md) §3. |
| App identity from a hash of the source | [Lunet](https://gozala.io/lunet) | The embedder already knows what it loaded; two tenants with identical code would share storage, and any edit loses the data. If storage needs scoping, the embedder passes a namespace. |
| Declarative argument rules per method (UCAN policy) | [Dialog DB](https://github.com/dialog-db/dialog-db) | In UCAN a third party writes the policy; here the embedder writes both policy and handler, so checking arguments in code is strictly more expressive. |
| Method-first names so read-only is a prefix | Dialog DB | There are no grants to narrow; an exposed name is the whole grant. |
| UCAN delegation between host and guest | Dialog DB | One host, one guest, no third party: holding the one-shot port already is the authority. Would add keys, signatures and a clock to a self-contained broker. |
| React/Vue adapters (was part of D3) | Backlog D3 | Owner's decision: a custom element already works in every framework, and wrappers would be a second API surface to keep in step with the element. |
| Server-side session quotas (rate limit, TTL, LRU) | [Finding 08](../research/08_session_exhaustion/README.md), `IMPROVEMENTS.md` §1 | The local-first architecture has no server. Becomes P1 the moment a hosted mode ships; recorded so the requirement is not lost with the server that was removed. |
