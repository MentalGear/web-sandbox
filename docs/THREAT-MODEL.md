# Threat model

What `web-sandbox` defends, against whom, by which mechanism, and what it leaves to the embedder and the browser. This
page states the current model only. Each property names the code that enforces it (its chokepoint) and the test that
keeps it closed; where a reader wants the evidence, a stable ID ([ids.ts](ids.ts): `ADR-005#…`, `R5:M-2`, `S73`) or
a research folder leads to it. The surface is [API.md](API.md), the map is [ARCHITECTURE.md](../ARCHITECTURE.md), and
the reasons are the [ADRs](README.md#decisions).

- [Assets and parties](#assets-and-parties)
- [Trust boundaries](#trust-boundaries)
- [Security properties](#security-properties)
- [Availability](#availability)
- [Out of scope, and what the embedder must do](#out-of-scope-and-what-the-embedder-must-do)
- [Accepted risks and open items](#accepted-risks-and-open-items)
- [Reporting and fixing a finding](#reporting-and-fixing-a-finding)

## Assets and parties

| Party | Trusted | What it holds or can do |
| :--- | :--- | :--- |
| The embedder: the host page, its origin, its scripts | yes | Owns the element, the grants it gives an app (the host methods, the options), the fetch bridge's allowlist. |
| Guest code and content: the app (`html`, `entry`, its files), `execute()` code | **no**: the adversary | Anything a script can do in the realm it is given, and any markup or CSS the view will render. |
| The library's own code in the sandbox: the wrapper and the strict view (no guest code), worker mode's frame, and the bootstrap, prelude and broker that share a realm with guest code | yes, but see [boundary 4](#trust-boundaries) | The guest's end of every port, the budgets counted in the guest realm. |
| The user | yes | Gestures in the view; the browser's own actions on what it shows (open in a new tab, drag, copy). |
| The network: the origins the embedder lists (`origins`, `fetchBridge.allow`) | as far as the embedder trusts them | Receives what the guest sends them; the policy admits them. |
| Every other origin, other sandboxes on the page, other tabs | no | Must not be reachable from the guest, nor reach it. |
| The browser | yes | Enforces the opaque origin, the sandbox flags and the policy; its bugs are out of scope, its documented differences are not ([below](#engine-differences-that-change-a-guarantee)). |

**Assets.** The host page's DOM, scripts and storage; its cookies and the user's session; its URL (path, query,
fragment) and, as far as engines allow, its origin; the browser's per-origin state about the host page, such as the
permissions the user granted its origin; the host page's thread (availability); the embedder's exposed
methods and whatever data it hands the guest (which must leave only to listed origins); other sandboxes' state.

**What the library promises the embedder, per mode.** Sealed mode is the default and is for content you do not trust:
strict mode's view and worker with no network ([ADR-008](ADR-008-sealed-mode.md)); strict mode (`mode: 'strict'`) adds
the network options, `origins` and `fetchBridge`; cooperative mode is for content that cooperates, with a frozen list of
limits ([S44](BACKLOG.md#s44)); worker mode is frozen ([S49](BACKLOG.md#s49)).

**The review board's scope is sealed mode** ([`OR-2026-10-24-board-scope`](RULINGS.md#or-2026-10-24-board-scope)): sealed
mode at its default configuration, with its own opt-ins (`allowAnimations`, `allowAutoplay`, `guestWrites`,
`autoResize`, `watchdogTimeout`, `workerExecutionTimeout`, `capabilities`, `callLimits`, `links`); a data finding that reaches only
strict mode's network options is fixed, or documented as a limit of those options, as cooperative mode's are
([S74](BACKLOG.md#s74)). `scriptUnsafe` is for testing and outside the scope.

| Promise | `sealed` (default) | `strict` | `cooperative` | `worker` |
| :--- | :--- | :--- | :--- | :--- |
| Guest code cannot read or change the host page's DOM, scripts, storage, Service Workers or `document.cookie` | ✓ | ✓ | ✓ | ✓ |
| No guest script runs in any document | ✓ | ✓ | — (by design) | ✓ (the frame runs only the library's bootstrap) |
| Guest code cannot navigate the host page, the tab or its own frame | ✓ | ✓ | ✓, except the user's modifier clicks and the guest's synthesized ones on a link ([R1:R2-2](archive/reviews/REVIEW-ROUND-1-2026-10-15.md#r1-r2-2)) and session-history entries | ✓ |
| The guest reaches the network only through the policy (`origins`) or the fetch bridge | stronger: no network (the view's fetch directives are `'none'` or `blob:` for registered files, `connect-src 'none'`, the worker has no `fetch`, `XMLHttpRequest` or `WebSocket`, and a config that names `origins` or `fetchBridge` is refused) | ✓ | ✓, except frames and workers the guest creates, WebKit's preconnect and the pre-policy window ([S8](BACKLOG.md#s8)) | ✓ |
| A `fetch()`, `XMLHttpRequest` or `WebSocket` the policy does not admit fails, and is reported, the same on every engine | ✓ (every one) | ✓ | ✓, except frames and workers the guest creates | ✓ |
| `fetch()` and `XMLHttpRequest` carry no cookie | N/A: none leaves | ✓ | ✓, except frames and workers the guest creates | ✓ |
| The loads of rendered markup and CSS carry no cookie | N/A: `blob:` loads only | ✓ (CORS without credentials; no network URL in CSS or a poster) | — (the engine's) | ✓ (no document) |
| No request carries a cookie, on any engine | ✓ (no request leaves) | ✓ (no cookie carrier: the above, and no `WebSocket`) | — ([the carriers](#cookie-carriers)) | — (a `WebSocket` handshake) |
| Guest code never makes the browser check the host page's own Content-Security-Policy, so it reads none of its text (nonces, report endpoint) and makes it report nothing to the page's endpoint | ✓ (no string runs as code, an entry that calls `import()` is refused, every request is refused by the library; the view applies the guest's styles through the CSSOM; and the page's policy does not reach the served view or its worker at all, so its endpoint hears nothing of them: [Host page policy](API.md#host-page-policy)) | ✓, except with `scriptUnsafe` | — (the guest document's scripts) | — (`execute()`'s strings) |
| Nothing the guest reads reveals the host page's URL | ✓ | ✓ | partly: [S15](archive/backlog/BACKLOG-done.md#s15), [S17](archive/backlog/BACKLOG-done.md#s17), [S18](archive/backlog/BACKLOG-done.md#s18) | ✓ |
| The host can always stop the guest | ✓, but `terminate()` waits for a stall of the view where it shares the host page's thread, and for reports already queued ([Availability](#availability)) | as sealed | only where the frame has its own process | ✓, but it waits for reports already queued |
| The host page's availability | a stated bound where the view shares its thread ([Availability](#availability)) | as sealed | none where the frame shares its thread | the worker is off the thread; Firefox's rejection reports are bounded |
| `violation` reports cannot be forged | the view's (`source: 'view'`) | the view's (`source: 'view'`) | no | no |

## Trust boundaries

<!-- describes: realms, channels sig:3c9d00c8 -->

The realms and the channels between them are generated from the code in [ARCHITECTURE.md](../ARCHITECTURE.md#modes-and-realms)
(which realm runs guest code, which library functions are stringified into it) and
[Channels and frames](../ARCHITECTURE.md#channels-and-frames) (every frame type, its route, and what bounds each field).
The package as built by default holds sealed mode alone ([ADR-009](ADR-009-network-modes-build-flag.md)): of the
realms, the host page, the wrapper, the view and the view's worker. Cooperative mode's guest document, worker mode's frame
and worker, and the fetch bridge's frame exist only in the network build, and so do the properties and the
residuals this page states for those modes and for `origins` and `fetchBridge`; the default build refuses their configs.
The boundaries those tables cross:

1. **The host page and the sandbox.** Every frame of the sandbox is sandboxed and never gets `allow-same-origin`,
   `allow-top-navigation*` or `allow-popups-to-escape-sandbox`, so each document in it has an opaque origin of its own
   (a worker has its document's), cross-origin to the host page and to every other sandbox. In sealed mode the element's
   frame is the served file, `sealed-document.html` at the registered `documentUrl` ([design 03](design/03-served-document.md)),
   framed with no referrer in the element's shadow root, outside the page's `window.frames`; in the other modes it is a
   `srcdoc` frame. What crosses is the library's ports, the one announcement (cooperative and worker mode) or the view's
   announcement (the version its document states and its start-up gates' verdicts, booleans by the registry's names) and
   the `INIT_VIEW` that answers it, posted only to the window that announced itself from the first frame of the element's
   frame, and only when the version is this library's and every gate held (strict and sealed mode), `BRIDGE_INIT` to the fetch bridge's frame (with
   `fetchBridge`, which the guest has no handle on), and, in cooperative mode only, whatever the guest posts to the host
   window, and a bootstrap's portless refusal when its document is not the one the library built
   (`ENVIRONMENT_REFUSED`, which ends the sandbox). Whoever answers `documentUrl` receives the app: the host that serves
   the file is trusted with it, as the host of the library's script is.
2. **The wrapper and what it holds.** The element's frame holds a document of the library's. In sealed mode it is the
   served file: its constant `<meta>` policy (`frame-src 'none'` among it), base `about:blank`, `no-referrer`, one
   script, the guard, which stops a document that is not framed and opaque, and the view in its static markup. In the
   other modes it is a wrapper document: policy `frame-src 'none'`, base `about:blank`, `no-referrer`, no script. The
   guest frame or the view inside it cannot navigate itself anywhere ([research 14](research/14_self_navigation/README.md)).
3. **The view and the strict worker.** The view runs one script, the library's, admitted by its hash; guest logic runs
   only in the worker. Markup crosses this boundary on the render port and is cleaned by an allowlist renderer before it
   enters the view's document ([ADR-005](ADR-005-strict-mode.md)).
4. **Library code and guest code in one realm.** The bootstrap (cooperative and worker mode), the strict prelude and the
   broker run in the guest's realm, first. Their guarantees hold because they capture every platform function they use
   before guest code runs, and because the worker keeps only allowlisted globals. In strict and sealed mode the prelude
   first runs the worker's start-up gates around the allowlist and posts their verdicts as the worker's first message; a
   failed gate stops the worker's script before the entry, and the build is never `ready`. This is the weakest boundary: what the
   host can count again (log lines, calls, frame sizes) it counts again on receipt; what it cannot see (the worker's
   uncaught errors and rejections) rests on that code running first ([S69](BACKLOG.md#s69) would move it to a realm of
   the library's).
5. **The sandbox and the network.** One policy template per mode, filled with exact origins only
   ([ADR-007](ADR-007-typed-origins.md)); the fetch bridge's rules run on the host, and its requests are made by a frame
   of the library's with an opaque origin, never by the host page ([ADR-006](ADR-006-fetch-bridge.md)).
6. **The fetch bridge and the host page's fetch environment.** The host page's Service Worker, its `fetch` wrappers and
   its origin's authority never apply to a bridge request: the request is made in the bridge's frame, an opaque origin
   no Service Worker controls and no host script reaches ([BD1:ISO-1](#bridge-frame)).
7. **The sandbox and a new tab.** In strict and sealed mode the one tab a guest's app can lead to is one of the URLs the
   embedder lists in `links`, and only on the user's click on a link the view marked: the view sends the link's index
   (`VIEW_LINK`), and the host page opens its own copy of the URL with no opener and no referrer: in the task of that
   message where the page reads the click's activation or cannot read it, else at its first reading of it as active or
   after `LINK_ACTIVATION_WAIT_MS`, whichever is first (`openWhenActivated`, `src/lib/links.ts`). The guest's worker has nothing to call. The app chooses which listed link is under the pointer or has the
   focus when the user acts (it can focus a marked link at any time, and the user's next Enter in the view opens it), so
   a click or an Enter in the view is a choice the app can steer among the listed URLs, one per user action: what it
   carries to a listed site is that choice, and when ([Budgets](API.md#budgets)). The embedder lists only URLs it would
   let the app send the user to at any moment.

Every sandbox realm's origin is opaque, and serializes as `"null"`, so no message check reads an origin string: the host takes
the announcement only from the guest frame's own window (`event.source`), the view takes `INIT_VIEW` only from
`parent.parent`, and everything after that travels on ports only the library's code holds. The host posts `INIT_VIEW`
with the target origin `'*'`, because an opaque origin cannot be named; the target is the window the wrapper holds at
its one load, the view, and in strict mode no guest code exists anywhere before `INIT_VIEW` carries the worker's
source.

## Security properties

Each table gives the property, the mechanism, the chokepoint in code, the test that enforces it and the evidence.
Specs under `test/e2e/` and `docs/research/` run on Chromium, Firefox and WebKit.

### Isolation of the guest from the host

<!-- describes: capabilities sig:5a25 -->

| Property | Mechanism | Chokepoint | Enforced by | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| No access to the host page's DOM, scripts, storage, cookies (`document.cookie`) or Service Workers | Sandboxed frames without `allow-same-origin`: an opaque origin. The flags come only from closed lists; `allow-same-origin` and top navigation are on neither | `SAFE_CAPABILITIES`, `UNSAFE_SANDBOX_FLAGS` (`src/csp-directives.ts`); `filterCapabilities` (`src/lib/capabilities.ts`); `_getSandboxFlags` (`src/host.ts`) | `test/unit/host.test.ts` (the closed lists: no dangerous capability on them); `test/e2e/security.spec.ts` ("Isolation": the opaque origin the flags give); `test/e2e/capability-presets.spec.ts` (the `sandbox` attribute the frame gets, and the flags dropped with a warning); research [02](research/02_sw_tampering/README.md), [03](research/03_storage_sharing/README.md), [05](research/05_outer_frame_tampering/README.md) reproductions | [ADR-001](ADR-001-continue-or-adopt.md#the-opaque-origin-and-the-unique-origin) |
| No navigation of the guest's own frame, the host page or the tab | The wrapper's `frame-src 'none'` (sealed: the served file's policy's); no `allow-top-navigation*`; `form-action 'none'`, `base-uri 'none'`; strict: every rendered link's href is `INERT_HREF`, link clicks and submits are cancelled, `meta`, `base` and frames are never rendered | `WRAPPER_CSP`, `buildWrapperDocument` (`src/lib/srcdoc-documents.ts`); sealed: `sealedDocumentPolicy` (`src/lib/sealed-document.ts`); `INERT_HREF`, `RENDER_ELEMENTS` (`src/lib/in-sandbox-view.ts`) | research [14](research/14_self_navigation/README.md) and [07](research/07_data_uri_navigation/README.md) reproductions; `test/e2e/strict.spec.ts` ("G4 navigation"); `test/unit/sealed-document.test.ts` (the served file's one policy: `frame-src`, `base-uri` and `form-action` are `'none'`, every directive a row of `POLICY_DIRECTIVES`); `test/e2e/worker-globals-and-termination.spec.ts` ("V3") | `ADR-005#the-guarantees-on-chromium-firefox-and-webkit` (G4) |
| No popups unless the embedder opts in | `allow-popups` is an unsafe capability (cooperative and worker mode only, with a warning); strict mode takes none. Strict and sealed: a tab opens only for the user's trusted click on a link whose `href` is a URL the embedder lists in `links`, character for character; the view sends the link's index, and the host page opens its own copy of the URL with `noopener,noreferrer` | `UNSAFE_SANDBOX_FLAGS`; `CONFIG_SCHEMA.unsafeCapabilities` (`src/lib/config-schema.ts`); `readLinks`, `listedLink` (`src/lib/links.ts`); the renderer's `markListed` and the view's link request (`src/lib/in-sandbox-view.ts`); `_openListedLink` (`src/host.ts`) | research [13](research/13_popup_exfiltration/README.md) reproduction; `test/e2e/hard-security.spec.ts`; `test/unit/links.test.ts`; `test/unit/view-links.test.ts`; `test/e2e/links.spec.ts`; `test/e2e/links-popup-blocker.spec.ts` (the popup blocker on, Chromium and Firefox) | [research 13](research/13_popup_exfiltration/README.md); [research 30](research/30_links_popup/README.md); [research 33](research/33_link_href/README.md) |
| No pointer lock unless the embedder opts in | `allow-pointer-lock` is an unsafe capability like `fullscreen` (cooperative and worker mode only, with a warning; dropped from `capabilities`, and from `unsafeCapabilities` in strict mode): a guest holding the lock can hide the cursor and capture relative input, so it can draw a cursor of its own over fake host UI | `UNSAFE_SANDBOX_FLAGS`; `CONFIG_SCHEMA.capabilities`, `CONFIG_SCHEMA.unsafeCapabilities` (`src/lib/config-schema.ts`) | `test/unit/config-schema.test.ts`; `test/e2e/pointer-lock.spec.ts` | the UI-spoofing reasoning of `fullscreen` ([API.md, "`capabilities` and `unsafeCapabilities`"](API.md#capabilities-and-unsafecapabilities)) |
| The host page's URL is not readable | The wrapper's base is `about:blank` and both frames are `no-referrer`; strict: the renderer forces `referrerpolicy="no-referrer"`, and the worker's location is its own `blob:` URL | `WRAPPER_BASE`, `FRAME_REFERRER_POLICY` (`src/lib/frame-documents.ts`); `sanitizeRender` | `test/e2e/host-url.spec.ts` | [S15](archive/backlog/BACKLOG-done.md#s15); cooperative residuals [S17](archive/backlog/BACKLOG-done.md#s17), [S18](archive/backlog/BACKLOG-done.md#s18) |
| The host site's cookies ride on no guest request that the library can prevent | The guest's `fetch()` and `XMLHttpRequest` send no credentials on any engine (the request gate: every fetch with `credentials: 'omit'`, `withCredentials` kept false; sealed mode's worker has neither name). Every wrapper iframe is `credentialless`: in the engines that honour it, the frame and everything nested in it have an empty cookie jar. Every mode drops an `origins` entry on the host page's site, with a warning: decided from the page's origin as its realm has it (`self.origin`), by a rule that needs no probe and never misses an origin the browser counts as on the site (the page's host, or a host that shares its last two labels; an address, `localhost` or a single label only itself); the fetch bridge sends no credentials. Strict mode's view makes every load without credentials (the next row), and its worker opens no WebSocket: no request of strict mode carries a cookie, on any engine. What a WebSocket handshake in cooperative and worker mode, and in cooperative mode a load of markup or CSS, carry is the engine's: [what each engine sends](#cookies-by-engine) | `requestGate` (`src/lib/request-gate.ts`); `setWrapperFrameIsolation`, `FRAME_CREDENTIALLESS` (`src/lib/frame-documents.ts`); `limitHostReach` (`src/lib/config-schema.ts`); `hostPageOrigin`, `onHostSite` (`src/lib/host-site.ts`); `COOKIE_ENGINE_FACTS`, `COOKIE_CARRIERS`, `STRICT_COOKIE_CARRIERS` (`src/lib/cookie-facts.ts`) | `test/e2e/request-gate.spec.ts` (a credentialed `fetch()`, a no-cors one and an `XMLHttpRequest` with `withCredentials` carry no cookie on any engine, in every mode; the WebSocket handshake as the engine facts say, and none in strict mode; a plain frame's positive control); `test/e2e/cookies.spec.ts` (strict mode on every engine: no request to another site carries a cookie, nothing reaches the host site, a WebSocket is refused and reported; where the engine honours `credentialless`: no request of the sandbox carries a cookie, each with a positive control); `test/e2e/host-site.spec.ts` (every mode drops, with a warning; a host page whose cookie setter drops unknown names, one in a same-origin `srcdoc` frame and one in a DOM-built `about:blank` frame drop the same and send nothing); `test/unit/host-site.test.ts` (the rule over host and entry pairs, never narrower than a public-suffix list; no host-side read of `location.origin`, `location.hostname` or `document.cookie`); `test/unit/config-schema.test.ts`; `test/unit/cookie-facts.test.ts` | [S74](BACKLOG.md#s74) |
| Strict: no load of the view carries a cookie, on any engine | The browser chooses the credentials of an element's load and of a load CSS makes; the renderer takes that choice by construction: in the inert template, before an element is first connected, every `img`, `video`, `audio` and `link` it keeps gets `crossorigin="anonymous"` (the guest's own value replaced), so each of their loads, `<source>` and `<track>` included, is a CORS request with no cookie of any SameSite kind, no HTTP authentication and `Origin: null`; the loads no attribute reaches keep no network URL: a `poster` (one engine loads it without CORS), and every `url()`, `@import`, `image-set()`, `@font-face` source or string with an `https:` or `http:` URL in a `style` attribute, a `set({ css })` value, a `<style>` (which keeps its own text only), text set into one, and registered stylesheets. Each dropped URL, and each load that fails (a listed origin without `Access-Control-Allow-Origin`), is reported as a `violation`. `td`, `th` and `table` `background`, `input` `src`, SVG `image` and `feImage`, which no attribute reaches, are on no allowlist | `RENDER_CROSSORIGIN_ELEMENTS`, `RENDER_NETWORK_DROPPED`, `sanitizeRender`, `inSandboxView` (`src/lib/in-sandbox-view.ts`); `cssReferences`, `keepsUrl`, `withKeptReferences`, `keptCss` (`src/lib/css-references.ts`); `viewStylesheets` (`src/lib/file-rewrites.ts`) | `test/unit/view-credentials.test.ts` (the enumeration over the render allowlists: every attribute that fetches is a URL attribute, every URL attribute's loader gets the attribute or keeps no network URL, the loads no attribute reaches are on no list; CSS, `set({ css })` values, posters, registered stylesheets, the view's reports); `test/e2e/view-credentials.spec.ts` (a cookie listener for a listed cross-site origin, from a host page on `localhost` and from one whose origin is opaque, with cookies of SameSite None, Lax and Strict and host-only ones: no cookie from any load kind on any engine, each with a plain frame's positive control; the opaque page's same-site sibling is dropped as on its URL's site; a CORS origin renders and seeks through Range; one without CORS fails, reported) | [S74](BACKLOG.md#s74), [BD2:ISO-2](archive/reviews/BOARD-PASS-2-2026-10-21.md#bd2-iso-2), [research 21](research/21_crossorigin_loads/README.md) |
| Strict: no request carries a cookie, on any engine (it opens no `WebSocket`) | Strict mode has no cookie carrier (`STRICT_COOKIE_CARRIERS` is empty: a carrier's modes cannot name strict mode). Its worker's `fetch()` and `XMLHttpRequest` send none, its view's loads carry none (the row above), and the one request the library cannot strip, a `WebSocket` handshake, is never made: `origins.connect` keeps no `wss://` entry in strict mode (dropped with a warning), and the request gate refuses every `new WebSocket()` with a `SecurityError` and its own report, whatever its list says, without calling the platform's constructor. A streamed `fetch()` response, or a socket the host page opens and relays through `expose()`, takes its place | `COOKIE_CARRIERS`, `STRICT_COOKIE_CARRIERS` (`src/lib/cookie-facts.ts`); `parseOrigins` (`src/lib/csp/origins.ts`); `inSandboxScript` (`src/lib/in-sandbox-script.ts`) | `test/unit/cookie-facts.test.ts` (the strict config after normalisation keeps no `ws:` or `wss:` entry, for every config of a window of entries and host pages; worker mode's positive control); `test/unit/request-gate-strict.test.ts` (every WebSocket refused and reported, a listed one too; the platform never asked); `test/unit/view-credentials.test.ts` (no exception to the forced `crossorigin`, with a positive control); `test/e2e/request-gate.spec.ts` (refused and reported on every engine, no handshake reaches the listener; a streamed response read as it arrives); `test/e2e/cookies.spec.ts`; `test/e2e/view-credentials.spec.ts` (a WebSocket to the host page's own origin, a same-site sibling and another site, from a host page whose origin is opaque: refused, nothing reaches the listener) | [S74](BACKLOG.md#s74) |
| A library bootstrap runs only in the document the library built | The first statement of each bootstrap, after its strict directive, (the hashed view and bridge bootstrap, the cooperative guest's, worker mode's frame's) checks the document's origin (`self.origin` is `'null'`), URL (`about:srcdoc`), base URL (`about:blank`) and nothing cross-origin isolation unlocks (`crossOriginIsolated` is not `true` and there is no `SharedArrayBuffer` constructor: the powers, not the flag alone). On a difference it registers and runs nothing, posts a portless `ENVIRONMENT_REFUSED`, stops the cooperative guest's parser, and the element ends the sandbox with the reason of that row (taken from its own table, never from the message). A host page whose `base-uri` refuses the wrapper's `<base>` is caught this way (the guest would otherwise read the host page's URL), and so is a copy of a bootstrap run anywhere else. No sandbox runs on a cross-origin isolated page ([`OR-2026-10-23-isolation`](RULINGS.md#or-2026-10-23-isolation)): a host page that is cross-origin isolated (COOP and COEP) is not supported on any engine. The element reads the host page's `crossOriginIsolated` before it creates a frame (`_buildRefusal`, `src/host.ts`) and ends the sandbox with `environmentIsolated`, so the outcome follows the page's isolation and not what an engine's opaque-origin frames read (Chromium's read `false`); the `isolated` row in each bootstrap is defence in depth. A `blob:` worker can read isolated where its document does not (WebKit under the document's `Cross-Origin-Embedder-Policy: require-corp` alone, [BD12:REALM-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-realm-1)): strict, sealed and worker mode run the guest's code in that one worker, with no name that starts or posts to another agent and no `crossOriginIsolated`, and the library's channel carries no shared memory, which its measure refuses by kind; cooperative mode's guest document starts workers of its own, which read isolated there | `ENVIRONMENT_CHECKS`, `checkSandboxEnvironment` (`src/lib/environment-check.ts`); `environmentGate` (`src/lib/in-sandbox-view.ts`); `_listenForAnnouncement` (`src/host.ts`); `ONE_AGENT_ABSENT` (`src/lib/worker-globals.ts`); `SNAPSHOT_REFUSED_KINDS` (`src/lib/structured-size.ts`) | `test/unit/environment-gate.test.ts` (the check is each bootstrap's first and only statement; each row leaves each bootstrap inert); `test/unit/environment-check.test.ts`; `test/e2e/environment-check.spec.ts` (`base-uri` in every mode; copies outside a sandbox document); `test/e2e/realistic-host.spec.ts` and `test/e2e/directive-matrix.spec.ts` (COOP with COEP: the same outcome on every engine); `test/unit/environment-gate.test.ts` (the element's own check); `test/e2e/worker-isolation.spec.ts` (COEP `require-corp` on the served file and on the host page: ready, one agent, and no route of the library carries shared memory); `src/lib/worker-globals.test.ts`; `test/unit/snapshot-kinds.test.ts` | [S74](BACKLOG.md#s74) |
| Strict: no guest script runs in any document | The view's `script-src` is the bootstrap's hash (sealed: the served file's guard's and the view bootstrap's) with `script-src-attr 'none'`; an allowlist renderer drops scripts, handlers, frames, `meta`, `base`, templates; markup is moved, never cloned | `strictViewPolicy` (`src/lib/csp/csp-generator.ts`); sealed: `sealedDocumentPolicy` (`src/lib/sealed-document.ts`); `sanitizeRender`, `RENDER_ELEMENTS`, `RENDER_ATTRIBUTES` | `test/unit/sealed-document.test.ts` (the served file's one policy: `script-src` lists exactly the guard's and the view bootstrap's hashes, computed from the file's texts; no `'unsafe-*'`, nonce or network source); `test/e2e/strict.spec.ts` ("G1"); `test/e2e/strict-renderer.spec.ts`; `src/lib/in-sandbox-view.test.ts` | `ADR-005#the-renderer`; [research 15](research/15_strict_mode/README.md) |
| Strict: the view's input and readback tell the guest about the view and its rendering environment, and what any iframe learns | The view forwards only trusted events of its own document, never a URL or `relatedTarget`, numbers and constants besides the target's strings; pointer coordinates are clamped to its box, and a move outside it is forwarded only during a press that began in it; no drag event carries data in (none is subscribable). Nothing of your page's own keystrokes, coordinates or elements reaches the guest. It learns that focus left the view (a `focusout` with no `focusin` after it, no `relatedTarget`) and, for a move outside the view during a press that began in it, the modifier keys held, as any iframe's document does. Through layout readback (`rect`, scroll extents) it can read the view's rendering environment, the media features of its document (colour scheme, reduced motion, contrast, forced colours, pointer, hover, resolution and display mode), as an opaque iframe reads them with `matchMedia`; a worker has no such API of its own. Three of them carry the host page's own presentation on some engines, as for any frame of the page: the colour scheme the frame inherits from it, a CSS `zoom` of its on the element or an ancestor, and its fullscreen, documented, not handled ([`OR-2026-12-13-host-presentation`](RULINGS.md#or-2026-12-13-host-presentation); the `hostPresentation` row's residuals, below, name the engines). The guest answers only through `set({ css, scroll })`, from closed lists, on its own elements, each `css` value without network URLs as a `style` attribute ("no load of the view carries a cookie", above) | `inSandboxView` (`forward`), `viewInputOutbox`, `VIEW_EVENT_TYPES`, `VIEW_STYLE_PROPERTIES`, `isStyleProperty` (`src/lib/in-sandbox-view.ts`) | `test/e2e/host-presentation.spec.ts` (what the guest reads of the host page's presentation, per engine, under every lever of the host page's); `test/e2e/strict-pointer-events.spec.ts` (synthetic events not forwarded; a drag that leaves the view stays in its box); `test/e2e/strict-scroll-and-wheel.spec.ts`; `test/e2e/strict-drag-and-slider.spec.ts`; `test/e2e/strict-focus-events.spec.ts`; `test/unit/view-input.test.ts` | [research 23](research/23_view_input/README.md) |
| Strict: nothing the view shows opens as a script-running document | The view mints URLs only for `VIEW_FILE_TYPES`; `data:` is not an origin, so no image, font or media loads from it | `VIEW_FILE_TYPES` (`src/lib/in-sandbox-view.ts`); `src/lib/load-kinds.ts` | `test/e2e/strict-renderer.spec.ts` ("ST1"); `test/unit/strict.test.ts` | [BR:ST1](archive/reviews/BROAD-REVIEW-2026-10-14.md#br-st1) |
| One sandbox's files reach neither the host page nor another sandbox | Files are `blob:` URLs minted in the guest's own realm, which resolve nowhere else | `inSandboxFiles` (`src/lib/in-sandbox-files.ts`) | `test/e2e/files.spec.ts`; `test/e2e/blob-delivery.spec.ts` | [ADR-004](ADR-004-files-as-blob-urls.md) |

### The host page's context

<!-- describes: inherited-context sig:2ae3 -->
The documents of strict, cooperative and worker mode are `srcdoc` frames, so each starts from what its parent has: a copy of the host page's policy container
(its CSP list, Trusted Types requirement and embedder policy), the base URL, the site its cookies belong to, the
Service Worker's reach, whether it is a secure context and the browser's shared UI surfaces; every frame of the page, `srcdoc` or not, evaluates its media features from the host page's presentation (its colour scheme, its CSS `zoom`, its fullscreen); an engine may answer a realm
of the sandbox from the browser's per-origin records of the host page (its permission grants); the browser's autofill
offers its stores, which are the user's across sites, in any document's form fields; and the library's own host code runs
in the host page's realm. Below is the inventory of those channels (`INHERITED_CONTEXT`, `src/lib/inherited-context.ts`): a table of every row,
then a subsection for each, with what inherits it, how the library neutralises it or that it only documents it, the engines where it matters,
what it is in sealed mode, and the tests that keep it closed. The bootstrap's environment check (the row "A library bootstrap runs only in the document the library built" above)
covers the rows that name it. A finding that the sandbox inherited something the inventory does not list adds a row, with its test
and its sealed-mode standing ([CONTRIBUTING](../CONTRIBUTING.md#fixing-a-finding)). What a sealed guest still reaches of a
row is one of the row's residuals, each stated with the test that pins it; the next section classifies every name a sealed
guest can reach against every row.

Sealed mode's view is not a `srcdoc` frame: it is the served file, a document of its own under its own `<meta>`
policy, so the host page's policy does not reach it or its worker (design 03). The rows about the host page's policy
(`cspPolicyText`, `cspReporting`, `cspFetch` and the rest of its policy container) hold for sealed mode by that
construction, and what can put a policy on the view is a header on the file's own response (the `fileHeaders` row). A
row is N/A there when sealed mode makes no request (the referrer, the host site's cookies, the Service Worker) or has no
guest document (`ancestorOrigins`, the shared UI surfaces); `autofill` is reduced: no
store of the browser matches a control of the view, and only what is written into the field the user is in, while they
are in it, reaches the guest; its CSS can read which fields of the saved profile hold a value, one bit a field, never
the values or their lengths, which is not a leak (the `fieldPresence` residual; [`OR-2026-11-29-autofill-presence`](RULINGS.md#or-2026-11-29-autofill-presence))
([API.md](API.md#forms-and-the-browsers-autofill)); `insertion` is reduced: the view admits an insertion into a control
only by the user's own act in it (`VIEW_INSERTIONS`), read from the state of the buttons (`VIEW_BUTTON_EVENTS`), so
the PRIMARY selection a middle press pastes, in any order with another button, and a drag from outside the view enter no
control, and what the user pastes by their own key, context menu or primary press is theirs
(the `userPaste` residual); a middle click on the controls of the guest's media player, which raise no press to the view,
pastes the selection on Chromium on Linux when the guest re-renders the player and refocuses its field, documented, not
handled ([`OR-2026-12-18-media-primary-paste`](RULINGS.md#or-2026-12-18-media-primary-paste); the `mediaPrimaryPaste`
residual, [API.md](API.md#warning-media-paste)); `undoHistory` remains by default, documented and not handled
([`OR-2026-12-13-undo-history`](RULINGS.md#or-2026-12-13-undo-history)): on WebKit the user's own undo and redo keys in
the view undo or redo the page's newest edit first, past their edits there their typing in the host page's fields and
the page's other frames', which the guest cannot start and learns nothing of (the `userUndo` residual); the embedder's
`allowUndo: false` cancels those keys in the view, for an app that undoes its own way, leaving what raises no event the
view can cancel, such as the browser's Edit menu ([`OR-2026-12-18-undo-opt-out`](RULINGS.md#or-2026-12-18-undo-opt-out);
the `uncancellableUndo` residual); an embedder that keeps the browser's undo keeps no unsaved typed input beside the
element on WebKit, keeps it restorable, or refuses the undo on its own fields ([API.md](API.md#warning-undo-history)); `fileHeaders` is sealed mode's own
and reduced: a policy on the served file's response that the policy check sees ends the build, and one it cannot
provoke finds no load of the guest's to report; `scrollPosition` is reduced: with no act of the user's nothing of the
view scrolls the host page, and a press, a click or a drop scrolls it only where the engine reveals the guest's control
whatever the view asks (the `unpreventableReveal` residual, a stated limit; [`OR-2026-12-12-unpreventable-reveal`](RULINGS.md#or-2026-12-12-unpreventable-reveal)); the user's own keys
scroll it as in any frame (the `userKeys` residual, a stated limit; [`OR-2026-12-06-keys`](RULINGS.md#or-2026-12-06-keys), and [`OR-2026-12-05-focus-navigation`](RULINGS.md#or-2026-12-05-focus-navigation) for Tab); both by an amount the guest
chooses within the element's box for a target in the view's scrolled document, and past it, as far as the host page
scrolls, for one outside it, a field the guest makes `position: fixed` or a customizable select's picker
([`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker), [S111](BACKLOG.md#s111)); only the user's act starts either. `hostWindow` and `cursorImage` remain as
documented limits by [`OR-2026-12-05-host-window-box`](RULINGS.md#or-2026-12-05-host-window-box) and [`OR-2026-12-05-cursor-image`](RULINGS.md#or-2026-12-05-cursor-image): which part of the sandbox's box is in the window is the frame's
own knowledge, and a guest's cursor image drawn across the element's edge reaches at most 128 px outside it.
`hostPresentation` remains, documented, not handled ([`OR-2026-12-13-host-presentation`](RULINGS.md#or-2026-12-13-host-presentation)): the guest's
CSS reads, as any frame of the page does, the colour scheme the frame inherits from the host page through
`prefers-color-scheme` on Firefox (the `hostColorScheme` residual), a CSS `zoom` of the host page's on the element or an
ancestor through `resolution` on Chromium (`hostZoom`), and whether the host page is fullscreen through `display-mode`
on Chromium and Firefox (`hostFullscreen`), one fact each ([API.md](API.md#warning-presentation)).
`permissionsPolicy` remains with one residual, documented, not handled ([`OR-2026-12-18-autoplay-activation`](RULINGS.md#or-2026-12-18-autoplay-activation)):
with `allowAutoplay: true`, Firefox starts the guest's audible media only once the page has the user's activation, and
the guest reads that back as layout (`autoplayActivation`, one bit; [API.md](API.md#warning-autoplay-activation)). Every other
row that remains fails closed with a reason, is availability, or is closed by construction (`permissionState`: the worker has no permission API;
`secureContext`: the worker has nothing only a secure context has and reads `isSecureContext` as false, on every engine,
so nothing of it depends on the page's URL).

<!-- generated:begin inherited-context -->
| Channel | Engines | Sealed mode |
| :--- | :--- | :--- |
| [`cspScript`](#channel-cspscript) | all | remains |
| [`cspWorker`](#channel-cspworker) | all | remains |
| [`cspStyle`](#channel-cspstyle) | all | remains |
| [`cspBaseUri`](#channel-cspbaseuri) | all | remains |
| [`cspFetch`](#channel-cspfetch) | all | reduced |
| [`cspPolicyText`](#channel-csppolicytext) | Chromium, Firefox | remains |
| [`cspReporting`](#channel-cspreporting) | Chromium, Firefox | reduced |
| [`trustedTypesRequirement`](#channel-trustedtypesrequirement) | all | remains |
| [`trustedTypesDefault`](#channel-trustedtypesdefault) | all | remains |
| [`fileHeaders`](#channel-fileheaders) | all | reduced |
| [`coep`](#channel-coep) | all | remains |
| [`referrer`](#channel-referrer) | all | N/A |
| [`ancestorOrigins`](#channel-ancestororigins) | Chromium, WebKit | N/A |
| [`documentOrigin`](#channel-documentorigin) | all | remains |
| [`cookies`](#channel-cookies) | all | N/A |
| [`serviceWorker`](#channel-serviceworker) | all | N/A |
| [`hostRealmGlobals`](#channel-hostrealmglobals) | all | remains |
| [`permissionsPolicy`](#channel-permissionspolicy) | all | remains |
| [`permissionState`](#channel-permissionstate) | Chromium, WebKit | remains |
| [`secureContext`](#channel-securecontext) | Firefox, WebKit | remains |
| [`uiSurfaces`](#channel-uisurfaces) | all | N/A |
| [`autofill`](#channel-autofill) | Chromium, Firefox | reduced |
| [`insertion`](#channel-insertion) | all | reduced |
| [`undoHistory`](#channel-undohistory) | WebKit | remains |
| [`scrollPosition`](#channel-scrollposition) | all | reduced |
| [`eventDispatch`](#channel-eventdispatch) | all | remains |
| [`hostWindow`](#channel-hostwindow) | all | remains |
| [`cursorImage`](#channel-cursorimage) | Firefox | remains |
| [`hostPresentation`](#channel-hostpresentation) | Chromium, Firefox | remains |
| [`thread`](#channel-thread) | all | remains |

#### Channel `cspScript`

The host page's CSP `script-src` (`script-src-elem`): a copy is the srcdoc frames' policy, and narrows the library's

- **Inherited by:** every mode: the wrapper, the view, the bridge frame and the guest document
- **How the library neutralises it:** The embedder allows the bootstrap's hash (`viewScriptHash()`), or `'unsafe-inline'` for cooperative and worker mode; a startup script the policy refuses ends the build with the reason that names the host page's policy
- **Engines:** all
- **Sealed mode:** remains: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file's own policy admits the view's bootstrap by its hash
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [host-page-policy.test.ts](../test/unit/host-page-policy.test.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts)

#### Channel `cspWorker`

The host page's CSP `worker-src` (and `script-src`, `child-src`, `default-src` as its fallbacks)

- **Inherited by:** strict and worker mode: the guest's `blob:` worker
- **How the library neutralises it:** A worker the policy refuses ends the build with the worker reason, never "the guest entry failed to start"
- **Engines:** all
- **Sealed mode:** remains: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row)
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts)

#### Channel `cspStyle`

The host page's CSP `style-src` (and its fallbacks)

- **Inherited by:** every mode: the wrapper's style and the strict view's animation stylesheet; cooperative mode's guest styles
- **How the library neutralises it:** The wrapper style and the view's own stylesheet have documented hashes; a policy that refuses them leaves the frame 150 px high (or drops the guest stylesheets) and the element warns once, naming the hash. Strict and sealed mode's view applies the guest's styles through the CSSOM, which no `style-src` checks (the `cspReporting` row), so the page needs nothing in `style-src` for them; cooperative mode's guest document holds its styles as written, and the page's `style-src` checks them (documented)
- **Engines:** all
- **Sealed mode:** remains: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file sizes the view with a stylesheet of its own, by its hash
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [host-page-policy.test.ts](../test/unit/host-page-policy.test.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts), [sealed-host-policy.spec.ts](../test/e2e/sealed-host-policy.spec.ts), [inline-styles.test.ts](../test/unit/inline-styles.test.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts)

#### Channel `cspBaseUri`

The host page's CSP `base-uri`, and with it the document's base URL (a refused `<base>` leaves the host page's URL)

- **Inherited by:** every mode: the wrapper, and the frames nested in it
- **How the library neutralises it:** Every bootstrap's first statement reads `document.baseURI` and stays inert unless it is `about:blank`; the element ends the sandbox with the row's reason (environment-check.ts). The bridge frame's policy carries `base-uri about:` (the environment check's `base` row)
- **Engines:** all
- **Sealed mode:** remains: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the file sets its own `<base href="about:blank">` before its policy, and the check stays: an enforced `base-uri` header on the file refuses that `<base>` and ends the build with `environmentBase`, a text that names the host page's policy while the cause is the header (BD12:OPEN-3; docs/API.md, "The policy check"); defence in depth: the view's policy admits no network source, so a wrong base can load nothing
- **Covered by:** [environment-check.spec.ts](../test/e2e/environment-check.spec.ts), [environment-check.test.ts](../test/unit/environment-check.test.ts), [environment-gate.test.ts](../test/unit/environment-gate.test.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts)

#### Channel `cspFetch`

The host page's CSP fetch directives (`img-src`, `connect-src`, `font-src`, `media-src`, `default-src`, `frame-src`): a copy narrows `origins`, in some engines and not in others (connect-facts.ts)

- **Inherited by:** every mode
- **How the library neutralises it:** `connect-src` (else `default-src`) is neutralised by the library, uniformly, from the page's policy as the embedder gives it (`hostContentSecurityPolicy`) and from nothing else: every origin of `origins.connect` and `fetchBridge.allow` that the given policy refuses is dropped, with a warning, before the guest's and the bridge's policies are written, on every engine; without the option both lists are dropped, with one warning that says what to pass, so the library never guesses the page's policy (host-connect.ts, hostReach); `false` says the page sends none, and keeps the lists, and a policy the page does send is then applied by the browser alone, per engine (connect-facts.ts); a `wss://` entry is kept only beside its `https://` twin. The guest's `fetch()`, `XMLHttpRequest` and `WebSocket` then admit exactly the sources of the guest policy's `connect-src` (the bootstrap's request gate, S74), refuse anything else before the browser sees it, the same way on every engine, and report it as a `violation` of the library's own, so a refusal is reported on an engine that raises no report in a worker (WebKit); the browser's policy stays underneath, and a redirect it refuses is reported per engine. No policy of the library carries `upgrade-insecure-requests` (the engines disagree on what it does to the http: form of a listed https: origin, and one sent it in cleartext), so every engine refuses that form; a host page that sends the directive itself is inherited and is the embedder's choice. A policy text the parser does not understand admits nothing. The other fetch directives narrow in the browser, where the engine applies the inherited list, and are documented under `origins` and in the host-page policy section; a policy list only narrows (CSP3 intersects the lists), so the sandbox's own policy is never weakened
- **Engines:** all
- **Sealed mode:** reduced: no origin is narrowed and no `connect-src` is read: the view's policy has no network source, the worker has no `fetch`, `XMLHttpRequest` or `WebSocket`, and the view keeps no URL of the guest's but a registered file's it minted (keepsUrl, BD7:ISO-1), whatever its scheme. The served view does not inherit the host page's fetch directives; what is left is a policy on the file's own response that refuses `blob:`, which the policy check sees and ends the build for (the `fileHeaders` row). The element's check of the served file (document-check.ts; design 03) is a request of the host page's own, under its `connect-src`: one that does not admit `documentUrl` refuses it, with a violation on the page (and a report to its endpoint, naming `documentUrl`) at each build that asks, and there is no check; the build goes on
- **Covered by:** [host-connect.test.ts](../test/unit/host-connect.test.ts), [host-policy-source.test.ts](../test/unit/host-policy-source.test.ts), [host.test.ts](../test/unit/host.test.ts), [connect-facts.test.ts](../test/unit/connect-facts.test.ts), [connect-uniform.spec.ts](../test/e2e/connect-uniform.spec.ts), [no-plaintext.spec.ts](../test/e2e/no-plaintext.spec.ts), [host-page-policy.test.ts](../test/unit/host-page-policy.test.ts), [policy-guarantees.test.ts](../test/unit/policy-guarantees.test.ts), [request-gate.test.ts](../test/unit/request-gate.test.ts), [request-gate.spec.ts](../test/e2e/request-gate.spec.ts), [sealed-build.test.ts](../test/unit/sealed-build.test.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts), [sealed-no-network.spec.ts](../test/e2e/sealed-no-network.spec.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts), [served-file-check.spec.ts](../test/e2e/served-file-check.spec.ts)

#### Channel `cspPolicyText`

The host page's CSP list as text (its nonces and hashes, its report endpoint with any key in the URL, its `connect-src` origins, its Trusted Types names): every policy of the inherited list that refuses an action reports it with its text, to the realm (a `securitypolicyviolation` event's `originalPolicy`) and in the engine's error message (Chromium's `EvalError` quotes the refusing directive)

- **Inherited by:** every mode: the wrapper, the view and the guest's `blob:` worker, which copies the view's list; cooperative mode's guest document
- **How the library neutralises it:** No guest code of strict and sealed mode reaches a refusing check of the inherited list: before the entry runs, the prelude puts the library's own `EvalError` in place of every code-from-string sink of the worker, which never calls the platform (CODE_FROM_STRING_SINKS, code-from-strings.ts), and the worker has no other compiler (ABSENT_COMPILERS); the build refuses an entry that calls `import()` with its reason (entry-imports.ts); strict mode's request gate refuses every request before the platform, sealed mode's worker has no `fetch`, `XMLHttpRequest` or `WebSocket` to make one (SEALED_WORKER_GLOBALS), and every other request maker is off both allowlists (sealed-makers.ts). Sealed mode refuses `scriptUnsafe` with its reason. Whatever still raises a violation in the worker is relayed and then stopped by the bootstrap's first capture listener, and every field of `SecurityPolicyViolationEvent.prototype` reads blank to guest code (VIOLATION_EVENT_FIELDS). Strict mode with `scriptUnsafe`, and worker mode, whose guest code runs only through `execute()`, hand strings to the platform: the host page's policy checks them, and Chromium's error text quotes the refusing directive (documented). Cooperative mode's guest document reads its own violations (documented)
- **Engines:** Chromium, Firefox
- **Sealed mode:** remains: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row); the worker reaches no refusing check of a policy, by construction, and reads no field of a violation; the view runs no guest code
- **Covered by:** [sealed-host-policy.spec.ts](../test/e2e/sealed-host-policy.spec.ts), [code-from-strings.test.ts](../test/unit/code-from-strings.test.ts), [entry-imports.test.ts](../test/unit/entry-imports.test.ts), [in-sandbox-script.test.ts](../src/lib/in-sandbox-script.test.ts), [sealed-mode.test.ts](../test/unit/sealed-mode.test.ts), [egress.test.ts](../test/unit/egress.test.ts)

#### Channel `cspReporting`

The host page's CSP reporting endpoints (`report-uri`, `report-to`): every refusing check of the inherited list makes the browser POST a report to the page's endpoint, with fields of the refused action (the blocked URL with its path and query, a sample of a script or a style with `'report-sample'`, and Chromium's Trusted Types sample without it)

- **Inherited by:** every mode: the view and the guest's worker; cooperative mode's guest document
- **How the library neutralises it:** The worker of strict and sealed mode reaches no refusing check (the `cspPolicyText` row), so it makes the browser send no report: no `import()` (the build refuses the entry), no string run as code, no request (sealed mode's worker has no request maker; strict mode's request gate refuses before the platform). The view runs no guest code, and keeps no URL the guest wrote but a registered file's it minted, before the browser sees it, in markup, in CSS (a style attribute, a `<style>`, `text()`, `set({ css })`) and in a registered stylesheet: one rule, an allowlist (keepsUrl, css-references.ts; BD7:ISO-1), so no report names a URL of the guest's, whatever its scheme (a rule that named bad schemes would keep every other one, and the page's endpoint would receive each refusal with its scheme whole). The view applies the guest's styles through the CSSOM, which no `style-src` checks on any engine: a style attribute as the element's declaration, a `<style>` as a constructed stylesheet it adopts, and its parser is given markup that holds neither, since Chromium and WebKit check a style attribute as they parse it (style-markup.ts, sanitizeRender; docs/research/25_cssom_styles). The element's own code, in the host page's realm, hands nothing of a strict or sealed build's guest content to a parser, a loader or a markup sink there, whose policy is the page's: every function of it that receives guest content is a row of HOST_PASSES (host-passes.ts; BD7:LIM-1). What the view still has checked against the host page's policy is the library's own loads of registered files (`blob:`, under the page's `img-src`, `font-src`, `media-src` and `style-src`): a page whose policy refuses them gets a report for each refusal, which names only `blob` as blocked (documented, with what the embedder does: admit `blob:`, docs/API.md#host-page-policy, or serve the embedding page without reporting). Strict mode with `scriptUnsafe`, worker mode and cooperative mode report what their guest code makes the platform refuse (documented)
- **Engines:** Chromium, Firefox
- **Sealed mode:** reduced: the served view (design 03) does not inherit the host page's policy: what reaches it in its place is the policy of the file's own response, against which the policy check and the same mitigations stand (the `fileHeaders` row): no report from the worker, none of a guest style, and none of a URL the guest wrote; the view's `blob:` loads of registered files remain, under a policy on the file's response that refuses `blob:` and names an endpoint, each report naming only `blob`
- **Covered by:** [sealed-host-policy.spec.ts](../test/e2e/sealed-host-policy.spec.ts), [sealed-no-network.spec.ts](../test/e2e/sealed-no-network.spec.ts), [entry-imports.test.ts](../test/unit/entry-imports.test.ts), [code-from-strings.test.ts](../test/unit/code-from-strings.test.ts), [inline-styles.test.ts](../test/unit/inline-styles.test.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts), [view-urls.spec.ts](../test/e2e/view-urls.spec.ts), [url-keep-rule.test.ts](../test/unit/url-keep-rule.test.ts), [host-passes.test.ts](../test/unit/host-passes.test.ts), [host-realm-passes.spec.ts](../test/e2e/host-realm-passes.spec.ts)

#### Channel `trustedTypesRequirement`

The host page's `require-trusted-types-for 'script'` and its `trusted-types` names

- **Inherited by:** every mode; in cooperative mode the guest inherits the requirement
- **How the library neutralises it:** The library writes every document and worker source through its own policy `web-sandbox` from the first write, never a string to a sink; a `trusted-types` list that does not name it ends the build with a reason that says so, and `execute()`'s string is not evaluated. A browser without Trusted Types (Firefox 146; Chromium 159, Firefox 159 and WebKit 27.2, measured 2026-11-14, all have it) cannot do either itself, so the library reads `require-trusted-types-for 'script'` and the `trusted-types` names from the policy text the embedder passes (`hostContentSecurityPolicy`) and refuses alike (host-trusted-types.ts); the library never asks the page for its policy, so without the option nothing is applied there
- **Engines:** all
- **Sealed mode:** remains: the served view inherits no Trusted Types requirement of the host page's, and the element writes no HTML for it, so `hostContentSecurityPolicy` is read for nothing in sealed mode; a requirement on the file's own response is the `fileHeaders` row
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [trusted-types-uniform.spec.ts](../test/e2e/trusted-types-uniform.spec.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts), [host-trusted-types.test.ts](../test/unit/host-trusted-types.test.ts)

#### Channel `trustedTypesDefault`

The host page's Trusted Types default policy (host code that runs inside a library sink)

- **Inherited by:** the host realm: the library host code that writes a frame or a worker
- **How the library neutralises it:** The library never writes a string to a sink where Trusted Types exist, so the default policy is never asked; a `trusted-types 'default'` the build cannot work around ends it with the Trusted Types reason (a browser without Trusted Types, from `hostContentSecurityPolicy`, as for the requirement)
- **Engines:** all
- **Sealed mode:** remains: the element writes no string to a sink for sealed mode's view: it sets the frame's URL, so the host page's default policy is never asked
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [trusted-types-uniform.spec.ts](../test/e2e/trusted-types-uniform.spec.ts)

#### Channel `fileHeaders`

The response headers of sealed mode's served file: a `Content-Security-Policy` or `Content-Security-Policy-Report-Only` header on it (a site-wide one, the usual way to roll a policy out) applies to the file's document, and the view and its workers inherit it beside the file's `<meta>`; under one that names an endpoint, every refusal of the view's is reported there, with a URL or a sample of whatever the view loaded (design 03, "The policies in force"). Beside them, headers that name a report endpoint or a report-only policy of another kind (`Reporting-Endpoints`, `Report-To`, `NEL`, `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy` and its report-only form, `Document-Policy-Report-Only`, `Integrity-Policy-Report-Only`) would carry the reports the guest raises, a deprecation report's line and column being numbers it chooses (BD13:EGRESS-1)

- **Inherited by:** sealed mode: the served file, its view, the view's canary worker and the guest's worker (a `blob:` worker inherits the policies of the document that makes it)
- **How the library neutralises it:** Two checks, and the renderer's rules behind them (I18). The check of the file names such a header, and `X-Frame-Options` and `frame-ancestors`, where the host page can read the answer, before anything is framed (document-check.ts). The view's policy check runs before the view announces itself (policy-check.ts, POLICY_CANARIES, one row per directive of POLICY_DIRECTIVES): per directive a load the `<meta>` admits and one it refuses, in both schemes on a reserved name, and every violation the view's document hears is read by its policy text and its disposition, whenever it comes: one that is not the file's own ends the build with `viewCsp` or `viewCspReportOnly`, before anything of the guest's is sent, or once it is ready. The guest's worker is made by the same view after the check, so it runs under the policies the canary worker ran under. What leaves the browser before the build ends are the canaries' own reports, library strings only, with no referrer (the frame's `no-referrer`). Behind the check, where it sees nothing (a header that names the canaries' reserved host, on Chromium and Firefox; any `form-action` header; one with `object-src`, `script-src-attr` or `style-src-attr` alone; on WebKit, one that refuses code from strings alone; `upgrade-insecure-requests`; a header `sandbox`), no load of the guest's exists for such a header to report: the view loads a font or media only from a `blob:` URL it minted (keepsUrl, the cut of CSS URLs), removes every nested browsing context and plugin (RENDER_REMOVED_ELEMENTS), drops every form target and cancels every `submit`, keeps no handler or `style` attribute, and compiles no string, since the file's own `<meta>` refuses it (POLICY_CANARIES' `unseen`). The report headers of other kinds are neither refused nor read: the sealed view and its worker are opaque-origin documents, for which no engine files a report under them (Chromium queues none, where a top-level page under the same header queues a deprecation report; Firefox and WebKit raise none), so no number of the guest's reaches the endpoint the file's header names; the engine ledger's `reporting-opaque-origin` records the fact, and test/e2e/served-file-reporting.spec.ts fails on an engine that begins to report
- **Engines:** all
- **Sealed mode:** reduced: the row is sealed mode's own: strict, cooperative and worker mode have no served file. A header the check sees ends the build, before anything of the guest's is sent or whenever its violation comes; one it cannot provoke is in force unseen where the check of the file cannot read the answer, and no load of the guest's exists for it to report
- **Covered by:** [policy-check.spec.ts](../test/e2e/policy-check.spec.ts), [policy-check.test.ts](../test/unit/policy-check.test.ts), [served-file-check.spec.ts](../test/e2e/served-file-check.spec.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts), [served-file-reporting.spec.ts](../test/e2e/served-file-reporting.spec.ts)

#### Channel `coep`

The host page's Cross-Origin-Embedder-Policy and cross-origin isolation (`require-corp`, `credentialless`; COOP), and the served file's in sealed mode

- **Inherited by:** every frame; strict and worker mode's guest worker is a `blob:` worker of a document that inherits the host page's policy, sealed mode's one of the served file, and cooperative mode's guest document starts `blob:` workers of its own
- **How the library neutralises it:** No guest of strict, sealed or worker mode gets what isolation unlocks, memory shared with another agent and the fine timers built on it (environment-check.ts, the `isolated` row; BD12:REALM-1). The library checks the powers, not the flag alone: a host page that reads `crossOriginIsolated === true` or offers a `SharedArrayBuffer` constructor (`holdsIsolationPowers`), as the library's module found it when it was evaluated, is refused before any frame exists, in every mode and on every engine (host.ts, `_buildRefusal`), and a bootstrap that finds either in its own document stays inert as well, so a page that hid its own powers is refused where its frames have them. This covers an isolated top-level page (COOP and COEP together), Chromium's `Document-Isolation-Policy`, and the nested case whose flag says no: on WebKit a cross-site frame that sends COEP `require-corp` inside an isolated page reads `crossOriginIsolated` false yet has `SharedArrayBuffer` and the isolated clock, and so do its sandboxed frames (the engine ledger's `nested-isolation-flag`); Firefox's reads true, Chromium's has neither power and runs. A `SharedArrayBuffer` polyfill of the page's is refused too (fail closed). On WebKit a document's `Cross-Origin-Embedder-Policy: require-corp` alone makes its `blob:` workers read isolated and share memory, while the document and the host page read not isolated (the engine ledger's `worker-coep-isolation`). Strict, sealed and worker mode run the guest's code in its worker alone, one agent with no name that starts or posts to another and no `crossOriginIsolated` or `SharedArrayBuffer` (worker-globals.ts, ONE_AGENT_ABSENT), whose names that post or clone a value reach no agent that runs guest code (AGENT_MESSAGING); sealed mode has no `WebAssembly` either, so no shared memory at all, and with `scriptUnsafe` the library's port carries none: the measure refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind before anything is posted, whatever the engine's clone does (structured-size.ts, SNAPSHOT_REFUSED_KINDS; the engine ledger's `shared-memory-view-clone`). So they run under `require-corp` on every engine. With `scriptUnsafe` a guest can still learn on WebKit that the header is sent, by posting shared memory on a channel of its own: a fact of the deployment, not data. Cooperative mode's guest document starts workers of its own, which on WebKit under `require-corp` read isolated and share memory with one another, a fine clock for a Spectre-style read of the host page's process: a documented limit of cooperative mode (docs/API.md#warning-cooperative-shared-memory, README.md#cooperative-mode-limits). COEP alone does not isolate the page and is documented: strict mode builds under `require-corp` or `credentialless` on every engine, none refusing the view's `blob:` worker (the engine ledger's `coep-require-corp`, test/e2e/directive-matrix.spec.ts) (the environment check's `isolated` row)
- **Engines:** all
- **Sealed mode:** remains: `crossOriginIsolated` and the presence of a `SharedArrayBuffer` constructor are the values of the host page's that sealed mode reads, only to refuse. A `require-corp` on the served file's response makes WebKit's worker read isolated: the guest has no `crossOriginIsolated` to read, no `WebAssembly` (workerGlobalsFor) or `SharedArrayBuffer` (ONE_AGENT_ABSENT) to make shared memory with, and no second agent. Under the host page's `require-corp` alone Firefox and WebKit refuse the frame of a served file whose response does not opt in (Firefox under `credentialless` too), and the build ends with `documentSilent`; Chromium frames it, the frame being credentialless (test/e2e/directive-matrix.spec.ts)
- **Covered by:** [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [realistic-host.spec.ts](../test/e2e/realistic-host.spec.ts), [nested-isolation.spec.ts](../test/e2e/nested-isolation.spec.ts), [directive-matrix.spec.ts](../test/e2e/directive-matrix.spec.ts), [worker-isolation.spec.ts](../test/e2e/worker-isolation.spec.ts), [environment-check.test.ts](../test/unit/environment-check.test.ts), [environment-gate.test.ts](../test/unit/environment-gate.test.ts), [snapshot-kinds.test.ts](../test/unit/snapshot-kinds.test.ts), [worker-globals.test.ts](../src/lib/worker-globals.test.ts), [sealed-reach.test.ts](../test/unit/sealed-reach.test.ts), [bootstrap-builds.test.ts](../test/unit/bootstrap-builds.test.ts)

#### Channel `referrer`

The host page's URL as a referrer, and the engines' own referrer exceptions for same-site targets

- **Inherited by:** every mode: requests of the frames, the worker and rendered markup
- **How the library neutralises it:** The frames are `no-referrer`, the wrapper carries a `no-referrer` meta and `<base href="about:blank">`, and the strict renderer forces `referrerpolicy="no-referrer"`; cooperative mode's residuals (a guest asking for `unsafe-url`) are documented
- **Engines:** all
- **Sealed mode:** N/A: no request leaves; the `no-referrer` settings stay
- **Covered by:** [host-url.spec.ts](../test/e2e/host-url.spec.ts), [sealed-no-network.spec.ts](../test/e2e/sealed-no-network.spec.ts)

#### Channel `ancestorOrigins`

`location.ancestorOrigins`: the host origin, shown to a document nested in the host page

- **Inherited by:** cooperative mode (strict mode has no guest document)
- **How the library neutralises it:** Documented as a cooperative limit; the host origin is not a secret
- **Engines:** Chromium, WebKit
- **Sealed mode:** N/A: cooperative mode only
- **Covered by:** [host-url.spec.ts](../test/e2e/host-url.spec.ts)

#### Channel `documentOrigin`

The document's origin, URL and storage: the library's own text, which the host page's `script-src` admits, runs wherever it is copied

- **Inherited by:** every bootstrap that runs in a sandbox document (view, bridge frame, cooperative guest, worker mode's frame)
- **How the library neutralises it:** Every bootstrap's first statement reads `self.origin` (`'null'`) and `location.href` (`about:srcdoc`) and stays inert on any other document: a sandbox frame without `allow-same-origin` has no host storage, cookies or DOM, and a copy in the host page does nothing (the environment check's `origin` and `url` rows)
- **Engines:** all
- **Sealed mode:** remains
- **Covered by:** [environment-check.spec.ts](../test/e2e/environment-check.spec.ts), [environment-check.test.ts](../test/unit/environment-check.test.ts), [environment-gate.test.ts](../test/unit/environment-gate.test.ts), [security.spec.ts](../test/e2e/security.spec.ts)

#### Channel `cookies`

The host site's cookies: a request of a sandbox document is made for the host page's site, so a cookie the browser attaches by site (SameSite=None; on some engines Lax and Strict) rides on it; likewise the user's other ambient credentials for the origin, cached HTTP authentication and a TLS client certificate (AMBIENT_CREDENTIALS, not measured)

- **Inherited by:** cooperative and worker mode: the guest's own requests to a listed origin that the library cannot strip: a WebSocket handshake, and in cooperative mode the loads of its markup and CSS, `sendBeacon()`, `EventSource`, `<a ping>` and the requests of a frame the guest creates (`COOKIE_CARRIERS`). No request of strict mode (`STRICT_COOKIE_CARRIERS`: none), and no `fetch` or `XMLHttpRequest` in any mode; the fetch bridge sends none
- **How the library neutralises it:** The guest's `fetch()` and `XMLHttpRequest` never send credentials, on any engine: the request gate of strict, cooperative and worker mode makes every fetch with `credentials: 'omit'` and keeps `withCredentials` false (request-gate.ts, S74), and sealed mode's worker has neither name. Strict mode's view makes no load with credentials, on any engine, by construction: the renderer gives every `img`, `video`, `audio` and `link` it keeps `crossorigin="anonymous"` before the element is connected (a CORS request carries no cookie of any SameSite kind), and keeps no network URL where no attribute reaches (a `poster`, which Firefox loads without CORS; every URL of CSS, registered stylesheets included), reporting each one dropped and each load that fails (in-sandbox-view.ts, RENDER_CROSSORIGIN_ELEMENTS; docs/research/21_crossorigin_loads). Strict mode's worker opens no WebSocket: `origins.connect` keeps no `wss://` entry there, and the request gate refuses every `WebSocket` (origins.ts, request-gate.ts), and sealed mode's worker has none. In cooperative and worker mode a WebSocket handshake, and in cooperative mode a load of an element or of CSS and the other requests of COOKIE_CARRIERS, cannot be stripped. The wrapper iframe is `credentialless` in every mode: where the engine honours it (Chromium) it, and everything nested in it, has an empty cookie jar, so no request of the sandbox carries a cookie (its popups open without an opener). Elsewhere those requests would carry it, so an `origins` entry on the host page's site is dropped in every mode, with a warning (once per kind), where the host page's site is that of every origin an engine may decide it from: the page's origin as the element's realm has it (`self.origin`), its top-level URL's and every ancestor's (`location.ancestorOrigins`, else read up `parent`), with no probe, by a rule that never misses an origin the browser counts as on the site (host-site.ts: the page's host, or a host that shares its last two labels; an address, `localhost` or a single label only itself). Where one of those origins is opaque or cannot be read, the site is undecided, and every entry a request of COOKIE_CARRIERS can reach in the mode is dropped too, with a warning (BD4:ISO-1, BD4:ISO-3); to another site they carry that site's own cookies where the engine sends them (documented: a listed `wss://` server must check `Origin`). The fetch bridge (`credentials: 'omit'`) is the way to reach an API that knows the user. What each engine sends: cookie-facts.ts
- **Engines:** all
- **Sealed mode:** N/A: no request leaves, and the host page's site is never read; the wrapper stays `credentialless`
- **Covered by:** [cookies.spec.ts](../test/e2e/cookies.spec.ts), [request-gate.spec.ts](../test/e2e/request-gate.spec.ts), [view-credentials.spec.ts](../test/e2e/view-credentials.spec.ts), [host-site.spec.ts](../test/e2e/host-site.spec.ts), [host-site-layouts.spec.ts](../test/e2e/host-site-layouts.spec.ts), [view-credentials.test.ts](../test/unit/view-credentials.test.ts), [cookie-facts.test.ts](../test/unit/cookie-facts.test.ts), [request-gate.test.ts](../test/unit/request-gate.test.ts), [host-site.test.ts](../test/unit/host-site.test.ts), [host.test.ts](../test/unit/host.test.ts), [config-schema.test.ts](../test/unit/config-schema.test.ts), [host-origin-wiring.test.ts](../test/unit/host-origin-wiring.test.ts), [fetch-bridge.spec.ts](../test/e2e/fetch-bridge.spec.ts), [sealed-no-network.spec.ts](../test/e2e/sealed-no-network.spec.ts)

#### Channel `serviceWorker`

The host page's Service Worker (a cache-first one answers from the app's cache)

- **Inherited by:** every frame and worker; the fetch bridge, which the library makes from the host page; sealed mode's check of its served file, a request of the host page's
- **How the library neutralises it:** A sandboxed frame has an opaque origin, which no Service Worker controls; the fetch bridge runs in a frame of its own, so the host page's Service Worker and `fetch` wrappers never apply to it. The check of the served file (document-check.ts) is the host page's own request: a Service Worker whose scope holds `documentUrl` can answer it, and the check reads that answer, so one that answers with anything but the library's file ends the build with the reason that names it (a stale copy is another version's file); it never answers the frame's own navigation (documented)
- **Engines:** all
- **Sealed mode:** N/A: no request and no bridge frame of the sandbox's; the element's check of the served file is a request of the host page's own, which its Service Worker can answer: what it answers is what is checked
- **Covered by:** [fetch-bridge-isolation.spec.ts](../test/e2e/fetch-bridge-isolation.spec.ts), [security.spec.ts](../test/e2e/security.spec.ts), [sealed-no-network.spec.ts](../test/e2e/sealed-no-network.spec.ts), [served-file-check.spec.ts](../test/e2e/served-file-check.spec.ts)

#### Channel `hostRealmGlobals`

The host realm's globals and prototypes that the library's host code uses (`fetch`, `console`, built-ins)

- **Inherited by:** the library's host code (host.ts, the bridge's transport)
- **How the library neutralises it:** The fetch bridge's requests are made by its own frame, not by the host page's `fetch`; host code reads guest data through captured intrinsics and never calls a function the guest could have replaced. The check of the served file (document-check.ts) requests `documentUrl` with the platform's `fetch` as the library's module found it when it was evaluated, with no credentials, no referrer and no header of its own but a navigation's `Accept` (a `documentUrl` on another origin is a CORS request, which carries the page's `Origin`, no path or query, to the file's host, the one fact of the page's the check adds to the frame's own request, which has no referrer; that host serves the app and is trusted with it: BD12:EGRESS-1): a wrapper the page installs afterwards never sees the request; one it installed before is the page's `fetch` to the library and adds what it adds (documented)
- **Engines:** all
- **Sealed mode:** remains: host code reads guest data through captured intrinsics; the bridge's half does not apply; the check of the served file carries nothing of the app's, and of the page's only its origin (`Origin`, to a `documentUrl` on another origin) and what a `fetch` wrapper installed before the library adds
- **Covered by:** [fetch-bridge-isolation.spec.ts](../test/e2e/fetch-bridge-isolation.spec.ts), [bootstrap-capture-and-measure.test.ts](../test/unit/bootstrap-capture-and-measure.test.ts), [guest-realm-hardening.test.ts](../test/unit/guest-realm-hardening.test.ts), [served-file-check.spec.ts](../test/e2e/served-file-check.spec.ts), [document-check.test.ts](../test/unit/document-check.test.ts)

#### Channel `permissionsPolicy`

The host page's Permissions-Policy and the frame's `allow` attribute, and the browser's autoplay rule, which decides from them and from the page's user activation whether a frame's media starts on its own

- **Inherited by:** every mode: the wrapper and the guest frame
- **How the library neutralises it:** The `allow` attributes come from a closed list of capabilities the embedder names; nothing else is delegated, and a host Permissions-Policy only narrows. A feature whose default allowlist is `*` is allowed in every frame all the same: each one an engine lists is classified for a sealed guest (SEALED_REACH, the `permissionsPolicy` column's features), and the one its markup reaches, picture-in-picture, is turned off on every video the renderer keeps, with remote playback on every video and audio (`disablepictureinpicture`, `disableremoteplayback`: RENDER_FORCED_ATTRIBUTES; BD7:ISO-3). With `allowAutoplay: true` the guest's `autoplay` stays, and Firefox starts its audible media once the page has the user's activation (their click or key on the host page), which the guest reads back as layout (`:playing`): one bit, documented, not handled (OR-2026-12-18-autoplay-activation; the residual `autoplayActivation`, the ledger row `autoplay-activation`)
- **Engines:** all
- **Sealed mode:** remains: no feature is delegated, as in strict mode; of the features allowed by default, the guest's media gets no picture-in-picture and no remote playback; with `allowAutoplay`, the guest reads on Firefox whether the user has acted on the host page (the residual `autoplayActivation`)
- **Covered by:** [capability-presets.spec.ts](../test/e2e/capability-presets.spec.ts), [host.test.ts](../test/unit/host.test.ts), [view-permissions.spec.ts](../test/e2e/view-permissions.spec.ts), [sealed-reach.test.ts](../test/unit/sealed-reach.test.ts), [view-autoplay-activation.spec.ts](../test/e2e/view-autoplay-activation.spec.ts)

#### Channel `permissionState`

The browser's per-origin state about the host page: the permissions the user granted its origin (geolocation, notifications, push; camera and microphone read `denied` once any is granted), which an engine may answer a realm of the sandbox from

- **Inherited by:** strict, sealed and worker mode: the guest's `blob:` worker (WebKit answered `navigator.permissions.query()` there with the host origin's grants); cooperative mode: the guest document (Chromium and WebKit)
- **How the library neutralises it:** The worker has no permission API: `navigator.permissions`, `Permissions` and `PermissionStatus` are off the allowlist, and so are `navigator.storage` and `StorageManager` (WORKER_GLOBALS, WORKER_NAVIGATOR_MEMBERS); no API a permission gates exists there. The prelude prunes the navigator's members on `WorkerNavigator.prototype`, reached through the interface, an own property of the global object no declaration hides, and does not start where the navigator is not of it (keepOnlyWorkerGlobals); before it, the scope check refuses an entry that escapes its scope to declare at the top level of the worker script, whose `var navigator` would have hidden the platform's navigator from that step (BD10:OPEN-1; assertEntryScoped). Every kept name that reads browser state keyed to an origin or the profile is classified with its measured answer, the same with and without the host origin's state (SEALED_REACH, the `permissionState` column, sealed-reach.ts). Cooperative mode's guest document is a sandboxed frame the library does not prune: there the grants are readable on Chromium and WebKit, a documented cooperative limit. A permission's state (granted, denied or prompt, with no data behind it) is a leak rated low by its nature, and still closed or documented (OR-2026-11-30-low-by-nature)
- **Engines:** Chromium, WebKit
- **Sealed mode:** remains: closed by construction: the worker has no permission API (the allowlist prunes the navigator through its interface, after the scope check), and the view runs no guest code
- **Covered by:** [realistic-host.spec.ts](../test/e2e/realistic-host.spec.ts), [sealed-reach.test.ts](../test/unit/sealed-reach.test.ts), [worker-globals-and-termination.spec.ts](../test/e2e/worker-globals-and-termination.spec.ts), [entry-scope-domain.spec.ts](../test/e2e/entry-scope-domain.spec.ts)

#### Channel `secureContext`

Whether the host page is a secure context: a document is one when its top-level page's URL is potentially trustworthy (`https:`, or a loopback host), and a worker when its owner is, so `isSecureContext`, and every interface the platform offers only in a secure context, tell a realm of the sandbox which kind of URL the host page was served from

- **Inherited by:** every frame and worker; worker mode's `blob:` worker and cooperative mode's guest document on Firefox and WebKit (Chromium counts the worker as not secure on every page); strict and sealed mode's worker has nothing that depends on it
- **How the library neutralises it:** Strict and sealed mode's worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine and whatever the host page: the secure-context-only globals and navigator members are off its allowlists, and the prelude deletes the members of kept interfaces and pins `isSecureContext` (SECURE_CONTEXT_ONLY, removeSecureContextOnly, worker-globals.ts). That is the surface Chromium's worker has on every page, so the guest's API is the same on every engine and no host page changes it. The e2e suite compares the sealed worker of a host page served from a name that is not potentially trustworthy with one on a loopback host, every global and every member it leads to, on every engine, and fails on any difference. Worker mode's worker and cooperative mode's guest document follow the page's URL on Firefox and WebKit: one bit, which every visitor of the page sees in the address bar (documented)
- **Engines:** Firefox, WebKit
- **Sealed mode:** remains: closed by construction: the worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine
- **Covered by:** [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts), [sealed-reach.test.ts](../test/unit/sealed-reach.test.ts), [worker-globals.test.ts](../src/lib/worker-globals.test.ts)

#### Channel `uiSurfaces`

The browser's shared UI surfaces: focus, the clipboard, history, top-level navigation, the host window as a `postMessage` target

- **Inherited by:** cooperative and worker mode (strict mode has no guest document)
- **How the library neutralises it:** No `allow-top-navigation*` flag; the guest cannot move the host page through history or name its frame. Focus, the clipboard after a user's click and messages to the host window are documented cooperative limits (S36, S44)
- **Engines:** all
- **Sealed mode:** N/A: cooperative and worker mode only; the view's focus rule (`set({ focus })`) stays, and `links`: the user's click on a link the view marked has the host page open a URL the embedder lists in a new tab, with no opener and no referrer (design 02, I6)
- **Covered by:** [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts), [strict.spec.ts](../test/e2e/strict.spec.ts)

#### Channel `autofill`

The browser's autofill stores, which are the user's and not the host page's alone: the history of what the user typed into fields on any site (keyed by a field's name, or its id when it has none), saved addresses and payment cards, saved logins; and what a password manager's extension fills from script (docs/research/29_autofill)

- **Inherited by:** strict and sealed mode's view, whose form controls the library renders and whose values it forwards to the guest's worker; cooperative mode's guest document, which reads its own fields
- **How the library neutralises it:** Strict and sealed mode's view, in three layers. The view owns `name`: the renderer gives every control (RENDER_NAMED_CONTROLS) a name of the view's, one per distinct guest name, drawn per view, and every nameless control one of its own, so no history typed anywhere matches, and no id is the key; the view maps it back in what it forwards (`target.name`, a submit's fields), so the guest sees its own names (viewControlNames). `autocomplete` is the view's: off the guest's allowlist, and `autocomplete="off"` on every `form`, `input`, `select` and `textarea` (RENDER_FORCED_ATTRIBUTES). And the view's value model: a control's value reaches the worker only as the user entered it into that control, in a trusted event of that control while the user is in it (the focused element their latest primary press, key, composition, context menu or drop of the view's own drag was on; a checkbox or radio by the trusted click on it); any other change (the fields Chromium fills besides the one chosen from, a value set by script, a fill with no event) is undone at every read the view forwards and wherever its event is seen, and that event is not forwarded, nor a key event that is no KeyboardEvent (Chromium's autofill raises its keydown and keyup as plain Events on every field it fills), so no event says which fields a fill reached (inSandboxView, notTheUsers). Whether a field of the user's saved data holds a value, one bit a field, is not a leak (OR-2026-11-29-autofill-presence): the guest's CSS may name the browser's states of a field (`:autofill`, `:placeholder-shown`) and `field-sizing`, as any other CSS, and read that bit back as layout (the residual `fieldPresence`); the values and their lengths do not reach it. Saved logins are not offered in an opaque-origin document at all (measured). Cooperative mode's guest document is the guest's own: what the browser fills there, its script reads (documented)
- **Engines:** Chromium, Firefox
- **Sealed mode:** reduced: no store of the browser matches a control of the view, and no value or event reaches the guest from a field the user is not in; what is written into the field the user is in, while they are in it, is taken as theirs; which fields of the saved data hold a value, never a value or its length, is the guest's to style and read back, which is no leak (OR-2026-11-29-autofill-presence)
- **Covered by:** [view-autofill.test.ts](../test/unit/view-autofill.test.ts), [view-values.spec.ts](../test/e2e/view-values.spec.ts), [view-autofill-state.spec.ts](../test/e2e/view-autofill-state.spec.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts)

#### Channel `insertion`

The browser's stores a control can be filled from that are not the view's: Linux's PRIMARY selection (what the user last selected, on the host page or any other, pasted by a middle press), the clipboard, and the data of a drag the user started on the host page, another page or the desktop (BD10:EMBEDDER-1, BD10:EMBEDDER-2)

- **Inherited by:** strict and sealed mode's view, whose form controls the library renders and whose values it forwards to the guest's worker; cooperative mode's guest document, which reads its own fields
- **How the library neutralises it:** Strict and sealed mode's view admits an insertion into a control only by the user's own act in the view (VIEW_INSERTIONS): every `inputType` of a `beforeinput`, and the `paste`, `dragenter`, `dragover` and `drop` before one, has a kind, and each kind the acts that admit it (VIEW_INSERTION_KINDS: a key, a composition, a primary press, the context menu; a drop only of a drag the view's own document started). Any other is cancelled in capture, before the browser applies it (a drag's with no drop effect), and an `inputType` not on the list too; an `input` past a `beforeinput` the engine gave as not cancelable is held to the same list and undone by the value model (the `autofill` row). The acts are read from the buttons, not from which events an engine raises: a press of any other button admits nothing and makes no control the user's, and any button but the primary and the secondary one in the button state of a pointer or mouse event (VIEW_BUTTON_EVENTS: its `button` pressed or released, its `buttons` held) makes the latest act none, so the PRIMARY selection a middle press pastes on Chromium and Firefox on Linux never enters the view where the view hears the press, whatever other button was pressed or released around it (a chord, a rolled press); the controls of a guest's `<video controls>` or `<audio controls>` raise no press to the view, and a middle click there, with the guest re-rendering the player and refocusing its field, pastes it on Chromium, documented, not handled (OR-2026-12-18-media-primary-paste; the residual `mediaPrimaryPaste`); a drag from outside the view is refused, a file's and a link's included. What the user pastes by their own act in the view is theirs (the residual `userPaste`). Cooperative mode's guest document is the guest's own: what is pasted or dropped there, its script reads (documented). Data the user moves into the sandbox by their own gesture on it (a drop of their drag, as the operating system delivers it to any frame) is a leak rated low by its nature, and still closed or documented (OR-2026-11-30-low-by-nature)
- **Engines:** all
- **Sealed mode:** reduced: no drag from outside the view enters a control of the view, and no PRIMARY selection but by a middle click on the guest's media player while the guest refocuses its field (Chromium on Linux, the residual `mediaPrimaryPaste`); what the user pastes into the field they are in by their own key, context menu or primary press (a touch's callout, the browser's Edit menu) is theirs
- **Covered by:** [view-insertions.spec.ts](../test/e2e/view-insertions.spec.ts), [view-insertions.test.ts](../test/unit/view-insertions.test.ts), [view-autofill.test.ts](../test/unit/view-autofill.test.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts), [view-media-primary-paste.spec.ts](../test/e2e/view-media-primary-paste.spec.ts)

#### Channel `undoHistory`

The browser's undo history: WebKit keeps one for the page, every frame's edits in it, so the user's own Undo or Redo key with the focus in the sandbox's document undoes or redoes the page's newest edit first, whichever field it is in: past their newer edits in the sandbox, what they typed into a field of the host page or of the page's other frames, same-origin or cross-origin, which hears trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) and changes its value. Chromium and Firefox keep the history within the frame (the ledger row `undo-history-scope`)

- **Inherited by:** strict and sealed mode's view, whose documents WebKit gives the page's undo history; cooperative mode's guest document, whose fields share it
- **How the library neutralises it:** By default documented, not handled (OR-2026-12-13-undo-history): the user's undo and redo in a guest's field are the browser's, as in any frame, so the user keeps keyboard undo there on every engine. With `allowUndo: false` (OR-2026-12-18-undo-opt-out) the view takes them out of its document by construction: it cancels the `keydown` of every undo and redo key (VIEW_UNDO_KEYS) wherever the focus is in the view, before the browser runs the command, and admits no insertion of the history kind (VIEW_UNDO_KINDS), so no key in the view reaches the page's history; the guest hears the key, with its modifiers, and undoes its own way (`sandboxView.set(id, { value })`). The guest cannot start it in strict and sealed mode: its code runs in a worker, which has no document and no edit command, and the view runs no edit command (no `execCommand`); only the user's act does, and it changes a field outside the view, nothing of which reaches the guest. Where the embedder keeps the browser's undo, on WebKit it keeps no unsaved typed input beside the element, or keeps it where it can restore it, or cancels `beforeinput` of the kinds `historyUndo` and `historyRedo` on its own fields while the element has the focus (which holds for its own document's fields only, and costs the history entry; docs/API.md#warning-undo-history). Cooperative mode's guest document runs the guest's script, which can run the command itself (documented)
- **Engines:** WebKit
- **Sealed mode:** remains: by default the user's own undo and redo keys in the view walk WebKit's undo history of the page, newest edit first, into the host page's fields and the page's other frames; the guest cannot start it, and nothing of it reaches the guest (the residual `userUndo`). With `allowUndo: false` no key in the view reaches it; what raises no event the view can cancel remains (the residual `uncancellableUndo`)
- **Covered by:** [view-undo-history.spec.ts](../test/e2e/view-undo-history.spec.ts), [view-allow-undo.spec.ts](../test/e2e/view-allow-undo.spec.ts), [view-allow-undo.test.ts](../test/unit/view-allow-undo.test.ts), [view-insertions.test.ts](../test/unit/view-insertions.test.ts)

#### Channel `scrollPosition`

The host page's scroll position: a framed document that focuses an element has the browser scroll it into view through every scrolling ancestor, across frames, the host page's viewport included. A guest whose box is partly outside the window could so move the host page under the user's resting pointer, and their next click would land on a control of the host page (BD11:EMBEDDER-1): by the guest's `set({ focus })`, by a label's activation on the user's click, and by the browser's interactive validation of a submitted form; and with a pointer act of the user's alone, no key (BD13:EMBEDDER-1), by the browser's own focus of a press and the focus a control's default action gives again (Chromium: a select, a list box, a search field's clear button, a number field's spin button, a date or time input's field, a customizable select's picker; WebKit: the clear button), and by a drop into a field (Firefox), each after a guest's `:focus`, `:focus-within`, `:has(:focus)` or `:active` rule moved the control, or of a control taller than the window. The user's own key in a focused field has the browser reveal its caret the same way, wherever in its box the guest placed the field and the caret (BD12:EMBEDDER-1, BD12:EMBEDDER-3)

- **Inherited by:** strict and sealed mode's view, where the guest asks for a focus and the browser focuses on its own; cooperative and worker mode's guest document, whose script focuses and scrolls its own elements
- **How the library neutralises it:** Strict and sealed mode's view moves focus only through its one focus function (focusWithoutScroll): the platform's `focus()` of the element's namespace with `preventScroll`; the bootstrap calls no `scrollIntoView`, `reportValidity` or other focus (test/unit/view-focus-scroll.test.ts). `set({ focus })` and a label's activation go through it, then through the view's own reveal (focusInView), which assigns the scroll offsets of the target's scrolling ancestors in the view and of the view's own scrolling element, the least movement that shows it; an assignment to a scroll offset never scrolls an ancestor frame. A label's activation is the view's: the user's trusted click on a `<label>` is cancelled in capture, and the view focuses the control and clicks it, the guest hearing the same events. The user's press is the view's to focus too (focusUnder): on a trusted `mousedown`, in capture, before the browser's default action, the view focuses the element the browser would focus (the nearest one up from the target that takes the focus; for anything inside a select, the select) through the same function, so the browser's own focus of the press, and the focus a control's default action gives again, find it focused and neither focus nor scroll, whatever the guest's CSS moves on focus or press and however tall the control. What no focus of the view can keep from scrolling, the view never focuses itself: Chromium focuses a `date`, `month`, `week`, `time` or `datetime-local` input's field with a scroll whatever `preventScroll` says (VIEW_UNPREVENTABLE_FOCUS_TYPES; the ledger row `temporal-input-focus-scroll`), so the guest's `set({ focus })` of one is refused on every engine (`VIEW_FOCUS_SCROLLS`), and a label's activation clicks one without focusing it. Every form the renderer keeps has `novalidate` (RENDER_FORCED_ATTRIBUTES), so the browser's validation, which focuses an invalid control, never runs; the guest still gets its `submit`. test/e2e/view-focus-scroll.spec.ts holds every element and input type the renderer keeps, under each of those levers, to each pointer act (a click, a double click, a held press, the context menu, a drop of the guest's own text) and to the guest's `set({ focus })` on all three engines, cell by cell. So with no act of the user's nothing scrolls the host page. Two kinds of the user's acts scroll it, and the library does not handle them: their own keys, as in any frame (the residual `userKeys`), and an act on a guest's control that the engine reveals whatever the view asks (the residual `unpreventableReveal`); both are stated limits. A target in the view's scrolled document is revealed within the element's box; one outside it (a field the guest makes `position: fixed` outside the frame's viewport, a customizable select's picker in the top layer) by its own offset, with no bound the library sets but the host page's own scroll range (OR-2026-12-12-fixed-picker, S111). Cooperative mode's guest document is the guest's own: its script's `focus()` and `scrollIntoView()` scroll the host page as any frame's do (documented)
- **Engines:** all
- **Sealed mode:** reduced: with no act of the user's, nothing scrolls the host page: every focus in the view, the guest's, a label's and the one the browser gives a press, goes through the view's focus function, with `preventScroll`, before any default action of the browser's could focus with a scroll; the view focuses no input whose focus an engine scrolls whatever it asks. The user's acts scroll it: their own keys as in any frame (their Tab reveals the control it lands on, their key in a focused field the field's caret; the residual `userKeys`), and their press on a date or time input or on a customizable select that opens its picker on Chromium, or their drop of the guest's own text into a field on Firefox, by a reveal of the engine's own (the residual `unpreventableReveal`). The guest places what is revealed, so it chooses the amount: within the element's box for a target in the view's scrolled document, and as far as the host page scrolls for a fixed-position field or a picker (OR-2026-12-12-fixed-picker, S111); the library handles neither
- **Covered by:** [view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts), [view-focus-scroll.test.ts](../test/unit/view-focus-scroll.test.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts)

#### Channel `eventDispatch`

Events the browser dispatches synchronously into the host page when a frame is removed (focus, blur, pagehide)

- **Inherited by:** the host page's listeners, during the element's teardown
- **How the library neutralises it:** The teardown detaches the old environment before it releases anything, so a listener that calls `reset()` or `terminate()` re-enters a consistent element
- **Engines:** all
- **Sealed mode:** remains
- **Covered by:** [teardown-reentry.spec.ts](../test/e2e/teardown-reentry.spec.ts), [teardown-reentry.test.ts](../test/unit/teardown-reentry.test.ts), [realistic-host.spec.ts](../test/e2e/realistic-host.spec.ts)

#### Channel `hostWindow`

The host window as the sandbox's frame sees it: which part of the frame's own box lies inside the window or near it, which the browser tells every frame (an `IntersectionObserver`, the rendering of what is off-screen). An image with `loading="lazy"` loads, and an element with `content-visibility: auto` is laid out, when the host page scrolls near it, and the guest reads the change back as layout (BD12:EMBEDDER-2, BD12:EMBEDDER-4)

- **Inherited by:** strict and sealed mode's view, whose markup and CSS the guest writes and whose layout it reads back (`rect`, the scroll extents of a scroller of its own); cooperative mode's guest document, which reads it directly
- **How the library neutralises it:** Documented, not handled (OR-2026-12-05-host-window-box): which part of its own box is inside the window is the frame's own knowledge, learned from the browser by any frame, and it carries nothing of the host page's content. It does not count against a board pass (CONTRIBUTING.md, "The review board's rule"). What each engine acts on differs (the ledger row `host-window-lazy-rendering`)
- **Engines:** all
- **Sealed mode:** remains: the view's markup keeps `loading` and its CSS keeps `content-visibility`, as any frame's does: what the guest reads back is which part of its own box the window shows or comes near, never the host page's content
- **Covered by:** [sealed-host-window.spec.ts](../test/e2e/sealed-host-window.spec.ts)

#### Channel `cursorImage`

The browser's pointer over the host page: a `cursor` of the guest's CSS that names a registered image is drawn where the pointer is, and an engine that draws it whole lets its pixels reach past the element's edge, over the host page, while the click lands in the sandbox (BD12:EMBEDDER-6)

- **Inherited by:** strict and sealed mode's view, whose CSS keeps `cursor`, and a registered image in it only through a registered stylesheet the guest links (a `<style>`, a style attribute and `set({ css })` keep no URL the view did not mint, and the view mints none for them); cooperative and worker mode's guest document
- **How the library neutralises it:** Documented, not handled (OR-2026-12-05-cursor-image): the pointer is inside the element and the image is at most 128 × 128 px (256 px images are refused on all three engines), so its pixels reach at most 128 px outside the element's box, and the click lands in the sandbox, never on the host page. Firefox draws the image across the edge; Chromium and WebKit (GTK) show an image cursor only while it lies wholly inside the frame (the ledger row `custom-cursor-image`). The embedder keeps controls that act more than 128 px from an edge of the element where Firefox users matter
- **Engines:** Firefox
- **Sealed mode:** remains: the view admits a registered image as `cursor` through a registered stylesheet the guest links; the guest cannot draw it further than 128 px from the pointer, which is inside the element
- **Covered by:** [sealed-host-window.spec.ts](../test/e2e/sealed-host-window.spec.ts)

#### Channel `hostPresentation`

The host page's own presentation state, which an engine hands an embedded document through the media features it evaluates: its colour scheme (`color-scheme` is inherited, so a frame that states none takes the host page's, from its root, the element or an ancestor, or its `<meta name="color-scheme">` through `normal`; Firefox makes the frame's document prefer the frame's used scheme: `prefers-color-scheme`), its CSS `zoom` on the element or an ancestor (Chromium scales the frame's `resolution` and `devicePixelRatio`), and whether it shows an element fullscreen (Chromium and Firefox match `display-mode: fullscreen` in every frame of the page)

- **Inherited by:** every frame of the sandbox: strict and sealed mode's view, whose CSS the guest writes (`@media` rules, the `media` and `sizes` attributes, a `srcset`'s density) and whose layout it reads back (`rect`, the scroll extents of a scroller of its own); cooperative mode's guest document, which reads them with `matchMedia`
- **How the library neutralises it:** Documented, not handled (OR-2026-12-13-host-presentation): the frame's style states none of the three, so each engine hands them on as any frame of the page receives them, the residuals `hostColorScheme`, `hostZoom` and `hostFullscreen` (each engine's cells are the ledger row `host-presentation`, which test/e2e/host-presentation.spec.ts records)
- **Engines:** Chromium, Firefox
- **Sealed mode:** remains: the view is a frame of the host page's as any other: the guest's CSS reads the host page's colour scheme on Firefox, its zoom on Chromium and its fullscreen on Chromium and Firefox, one fact each, as any frame of the page reads them
- **Covered by:** [host-presentation.spec.ts](../test/e2e/host-presentation.spec.ts), [sealed-reach.test.ts](../test/unit/sealed-reach.test.ts)

#### Channel `thread`

The host page's thread and process: the strict view and the cooperative frame can share them

- **Inherited by:** strict mode on Firefox, WebKit, Android and the headless shell; cooperative mode on WebKit and in some Chromium environments
- **How the library neutralises it:** Documented: availability is a stated bound (the view's budgets, the repeated-overrun rule), and `terminate()` or removing the element gives the host page back
- **Engines:** all
- **Sealed mode:** remains: the view shares the host page's thread as strict mode's does
- **Covered by:** [view-bound.spec.ts](../test/e2e/view-bound.spec.ts), [view-bound.test.ts](../test/unit/view-bound.test.ts), [view-budget.spec.ts](../test/e2e/view-budget.spec.ts)
<!-- generated:end -->

### What a sealed guest can reach, row by row

<!-- describes: sealed-reach sig:cd46 -->
The inventory above lists the channels found so far; this one closes the class by enumeration
([research 18](research/18_finding_classes/README.md#class-a-closed-by-enumeration)). In sealed mode guest code reaches the
browser through two allowlists only: the worker's globals (`SEALED_WORKER_GLOBALS`, which has no `fetch`, `XMLHttpRequest` or
`WebSocket`: sealed mode has no network, so those names are absent, and each is classified as such, from `WORKER_GLOBALS`, the list it derives from; with the library's own names `bridge`,
`sandboxFiles`, `sandboxView` and `sandboxFetch`, and the syntax that compiles: `import()` and its phases
(`import.source()`, `import.defer()`), and each function kind's constructor) and what the view's renderer admits (its
elements, attributes and load kinds; the view runs no guest script). Guest content reaches a third realm as data: the host
page's own, where the element reads the app's `html`, its entry, its files (given to `start()`, and the guest's writes
it commits) and the guest's frames. Each pass
of the host realm over guest content that a sealed build runs is a name too (`host:<row>`, the rows of `HOST_PASSES`,
`src/lib/host-passes.ts`): library code over strings and bytes, which hands nothing of the guest's to a parser, a loader or
a sink of the host realm, whose policy the browser would check against it (`hostPassRule`; the one link of the
library's a pass clicks is `GuestBytes`'s `save()`, when the embedder calls it: a download of an
`application/octet-stream` blob, which no directive governs, `LIBRARY_SINKS`), and whose cost on the host
page's thread is linear in what it takes and capped (the `thread` row's `hostPasses` residual).
Every name of those lists is classified against every row above (`SEALED_REACH`, `src/lib/sealed-reach.ts`): `none` (it
cannot make the browser consult the row's inherited state, nor read it, and the cell says why), `neutralised` (a chokepoint
of the library stands in front of it, named in the cell) or `remains` (one of the row's residuals). Each name has one
surface, what it can do, and a row's column says what each surface is to it; a prototype member is classified with its
global, except the members listed on their own (`REACH_MEMBERS`). The `permissionsPolicy` column also classifies every
feature the view's document is allowed (`VIEW_FEATURES`: the features whose default allowlist is `*`, since the frames
delegate none); only picture-in-picture is reachable from markup, by the user through a video's controls, and the renderer
gives every video `disablepictureinpicture` and every video and audio `disableremoteplayback` (`RENDER_FORCED_ATTRIBUTES`).
Its `autoplay` cell remains: with `allowAutoplay`, Firefox starts the guest's audible media once the page has the user's
activation, which the guest reads back as layout, the residual `autoplayActivation`.
The `autofill` column classifies the form controls: the renderer gives each a name of the view's (`RENDER_NAMED_CONTROLS`,
`controlNames`) and every `form`, `input`, `select` and `textarea` `autocomplete="off"` (`forcedAutocompleteOff`), and the
view forwards a control's value only as the user entered it (`valueModel`); what is written into the field the user is in,
while they are in it, is the row's residual `userField`, and which fields of the saved data hold a value, which the
guest's CSS may lay out by the browser's states of a field, is the residual `fieldPresence`: not a leak
([`OR-2026-11-29-autofill-presence`](RULINGS.md#or-2026-11-29-autofill-presence)). The `insertion` column classifies the same controls against what the browser inserts into them: an
insertion enters one only by the user's own act in the view (`viewInsertions`), and what the user pastes by that act is
the row's residual `userPaste`; the controls of a media player (`mediaControls`) raise no press to the view, so a middle
click there with the guest re-rendering the player and refocusing its field pastes the PRIMARY selection on Chromium on
Linux, the residual `mediaPrimaryPaste`. The `undoHistory` column classifies them against the user's own undo and redo keys: on
WebKit those keys in the view walk the page's one history, newest edit first, into the host page's fields and the page's
other frames, the row's residual `userUndo`, unless `allowUndo: false` cancels them, which leaves the residual
`uncancellableUndo`; neither the view nor the worker runs an edit command. The `scrollPosition` column classifies every surface of the view on its own (the test
fails on one it does not name): a label and its `for` are neutralised by the view's one focus function, which reveals its
target inside the view (`viewFocusFunction`, `labelActivation`) and focuses no input whose focus an engine scrolls
whatever it asks (`unpreventableFocusRefusal`), and every value constraint by `novalidate` on every form (`forcedNoValidate`), so the browser's
validation focuses nothing. What places a field or its caret where the user's own key reveals it through the host page
(the view's API, a text control, the guest's CSS), and every control the user's own Tab reaches (a form's controls, a
link, a summary, media controls, an element made focusable), is the row's residual `userKeys`, a stated limit; what
places a control where the engine reveals it at the user's press or drop whatever the view asks (a date or time input's
type, a customizable select's picker and its option, a form's controls, the view's API, a text control, the guest's CSS)
is its residual `unpreventableReveal`, a stated limit as well. The `coep` column classifies each name that posts or clones a value (`AGENT_MESSAGING`:
`MessageChannel`, `MessagePort`, `BroadcastChannel`, `structuredClone`) on its own, neutralised by the guest's one agent
(`oneAgent`): its ports are its own, and its opaque origin's channels reach no library document or worker, none of which
names `BroadcastChannel`.

The `hostWindow` column classifies what a guest reads back of the window as layout: an `img` with `loading="lazy"` that loads
(`html:img@loading`) and an element with `content-visibility: auto` that is laid out, when the host page scrolls near the
box (a `<style>`, a style attribute, a linked stylesheet or `set({ css })`), the residuals `lazyImage` and `contentVisibility`:
which part of its own box the window comes near is the frame's own knowledge, and no leak ([`OR-2026-12-05-host-window-box`](RULINGS.md#or-2026-12-05-host-window-box)). The
`cursorImage` column classifies the `cursor` property: only a registered stylesheet the guest links names a registered
image (a `<style>`, a style attribute and `set({ css })` are neutralised by the URL rule), the residual `imageAcrossEdge`,
bounded at 128 px outside the element's box. The `hostPresentation` column classifies what the guest's CSS evaluates
against the frame's presentation: the `media` and `sizes` attributes of the renderer's elements are a surface of their
own (`mediaQuery`), as are `@media` rules in a `<style>`, a linked stylesheet and a registered one, and a `srcset`'s
density; each `@media` or `media` reads the host page's colour scheme (Firefox), zoom (Chromium) and fullscreen
(Chromium, Firefox), the residuals `hostColorScheme`, `hostZoom` and `hostFullscreen`; a density reads the zoom only. A
style attribute holds no media query, and a colour its `light-dark()` resolves is paint, which the guest reads no layout of.

What keeps it closed: `test/unit/sealed-reach.test.ts` fails on a name of either allowlist that has no surface, on a row
that has no column, on a chokepoint whose declaration or statement the code no longer has, and on a `remains` cell that
names no residual of its row; so a new allowlisted name, element, attribute or load kind cannot ship unclassified, nor a new
row without its column. `test/unit/host-passes.test.ts` follows guest content from every place it enters the host realm
through the call graph of `src/`, and fails on a function it reaches that no row of `HOST_PASSES` names, and on a parser,
loader or markup sink reachable from a row a strict or sealed build runs or from the view's frame builders, but the
library's own documents; `test/unit/host-passes-scaling.test.ts` times every row on its adversarial shapes.
`test/e2e/sealed-reach.spec.ts` holds the table to the engines, on each of them: the sealed
worker's global object is the allowlist and the library's names, and nothing else; every member of every global it keeps,
called with a URL, with a string of code and with nothing, on a host page whose policy has a nonce, `'report-sample'` and
a key in its report endpoint's URL, makes no request, raises no violation, sends no report and puts no secret of the policy
in an error's text; a host page served from a URL that is not potentially trustworthy and one on a loopback host give the
sealed worker the same globals and members, every member they lead to compared, and an `isSecureContext` that reads
false on both (`secureContext`); and the view's residuals are what the table says. `test/e2e/host-realm-passes.spec.ts`
sends every way the guest styles markup and an absolute `<base>` through `start({ html })`, `reset()` and an
element's insertion, on the same host page, and the page's endpoint and its listener receive nothing.

<!-- generated:begin sealed-reach -->
730 names × 30 rows = 21900 cells.

| Row | None | Neutralised | Remains |
| :--- | :--- | :--- | :--- |
| [`cspScript`](#row-cspscript) | 704 | 26 | 0 |
| [`cspWorker`](#row-cspworker) | 730 | 0 | 0 |
| [`cspStyle`](#row-cspstyle) | 711 | 19 | 0 |
| [`cspBaseUri`](#row-cspbaseuri) | 692 | 38 | 0 |
| [`cspFetch`](#row-cspfetch) | 676 | 34 | 20 |
| [`cspPolicyText`](#row-csppolicytext) | 675 | 55 | 0 |
| [`cspReporting`](#row-cspreporting) | 673 | 37 | 20 |
| [`trustedTypesRequirement`](#row-trustedtypesrequirement) | 707 | 23 | 0 |
| [`trustedTypesDefault`](#row-trustedtypesdefault) | 717 | 13 | 0 |
| [`fileHeaders`](#row-fileheaders) | 673 | 37 | 20 |
| [`coep`](#row-coep) | 715 | 15 | 0 |
| [`referrer`](#row-referrer) | 682 | 48 | 0 |
| [`ancestorOrigins`](#row-ancestororigins) | 730 | 0 | 0 |
| [`documentOrigin`](#row-documentorigin) | 702 | 28 | 0 |
| [`cookies`](#row-cookies) | 687 | 43 | 0 |
| [`serviceWorker`](#row-serviceworker) | 697 | 33 | 0 |
| [`hostRealmGlobals`](#row-hostrealmglobals) | 712 | 18 | 0 |
| [`permissionsPolicy`](#row-permissionspolicy) | 722 | 6 | 2 |
| [`permissionState`](#row-permissionstate) | 724 | 6 | 0 |
| [`secureContext`](#row-securecontext) | 711 | 19 | 0 |
| [`uiSurfaces`](#row-uisurfaces) | 716 | 14 | 0 |
| [`autofill`](#row-autofill) | 710 | 10 | 10 |
| [`insertion`](#row-insertion) | 719 | 1 | 10 |
| [`undoHistory`](#row-undohistory) | 724 | 0 | 6 |
| [`scrollPosition`](#row-scrollposition) | 683 | 20 | 27 |
| [`eventDispatch`](#row-eventdispatch) | 715 | 15 | 0 |
| [`hostWindow`](#row-hostwindow) | 722 | 0 | 8 |
| [`cursorImage`](#row-cursorimage) | 722 | 6 | 2 |
| [`hostPresentation`](#row-hostpresentation) | 717 | 0 | 13 |
| [`thread`](#row-thread) | 260 | 0 | 470 |

#### Row `cspScript`

- **None:** 704
- **Neutralised:** 26, by `codeFromStringRefusal`, `entryImportRefusal`, `hostPassRule`, `strictWorkerAllowlist`, `webAssemblyRemoval`
- **Remains:** 0

#### Row `cspWorker`

- **None:** 730
- **Neutralised:** 0
- **Remains:** 0

#### Row `cspStyle`

- **None:** 711
- **Neutralised:** 19, by `adoptedSheets`, `cssomDeclaration`, `hostPassRule`, `styleEncoding`
- **Remains:** 0

#### Row `cspBaseUri`

- **None:** 692
- **Neutralised:** 38, by `baseCheck`, `entryImportRefusal`, `hostPassRule`, `inertHref`, `listedLinkMark`, `rendererUrlDrop`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `urlKeepRule`
- **Remains:** 0

#### Row `cspFetch`

- **None:** 676
- **Neutralised:** 34, by `createObjectUrlRemoval`, `entryImportRefusal`, `hostPassRule`, `inertHref`, `linkRelations`, `listedLinkOpen`, `navigationCancel`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `svgLocalReferences`, `urlKeepRule`
- **Remains:** 20
    - `blobLoads` (from `loadKind`, `styleAttribute`, `styleElement`, `urlAttribute`, `viewApi`): a registered file's load in the view (a `blob:` URL the view minted) is checked against the `img-src`, `font-src`, `media-src` or `style-src` of a policy on the served file's own response (the host page's no longer reaches the view: test/e2e/sealed-reach.spec.ts shows that channel gone): one that does not admit `blob:` refuses it, and the element reports it as a `violation`; the guest learns only that its file did not show

#### Row `cspPolicyText`

- **None:** 675
- **Neutralised:** 55, by `adoptedSheets`, `codeFromStringRefusal`, `createObjectUrlRemoval`, `cssUrlDrop`, `cssomDeclaration`, `entryImportRefusal`, `hostPassRule`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `styleEncoding`, `urlKeepRule`, `viewPolicy`, `viewViolationRelay`, `violationFieldBlanking`, `violationStop`, `webAssemblyRemoval`
- **Remains:** 0

#### Row `cspReporting`

- **None:** 673
- **Neutralised:** 37, by `codeFromStringRefusal`, `createObjectUrlRemoval`, `entryImportRefusal`, `hostPassRule`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `svgLocalReferences`, `urlKeepRule`, `webAssemblyRemoval`
- **Remains:** 20
    - `blobLoads` (from `loadKind`, `styleAttribute`, `styleElement`, `urlAttribute`, `viewApi`): each refusal of a registered file's load in the view, under a policy on the served file's response, is reported to that policy's endpoint, naming `blob` as blocked; how many there are, and when, is the guest's choice

#### Row `trustedTypesRequirement`

- **None:** 707
- **Neutralised:** 23, by `codeFromStringRefusal`, `hostPassRule`, `strictWorkerAllowlist`, `trustedTypesPolicy`
- **Remains:** 0

#### Row `trustedTypesDefault`

- **None:** 717
- **Neutralised:** 13, by `hostPassRule`
- **Remains:** 0

#### Row `fileHeaders`

- **None:** 673
- **Neutralised:** 37, by `codeFromStringRefusal`, `createObjectUrlRemoval`, `entryImportRefusal`, `inertHref`, `listedLinkOpen`, `navigationCancel`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `svgLocalReferences`, `urlKeepRule`, `webAssemblyRemoval`
- **Remains:** 20
    - `lateFinding` (from `loadKind`, `styleAttribute`, `styleElement`, `urlAttribute`, `viewApi`): a header whose violation of a canary comes after the view announced itself (the order of two policies' events for one load is observed, not guaranteed: research 31, Q8) ends the build once it comes; until then the view shows the app, and the guest's loads of registered files under it are refused or reported naming only `blob`

#### Row `coep`

- **None:** 715
- **Neutralised:** 15, by `isolationRefusal`, `oneAgent`, `webAssemblyRemoval`
- **Remains:** 0

#### Row `referrer`

- **None:** 682
- **Neutralised:** 48, by `cssUrlDrop`, `entryImportRefusal`, `forcedNoReferrer`, `hostPassRule`, `inertHref`, `listedLinkOpen`, `navigationCancel`, `rendererUrlDrop`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `urlKeepRule`
- **Remains:** 0

#### Row `ancestorOrigins`

- **None:** 730
- **Neutralised:** 0
- **Remains:** 0

#### Row `documentOrigin`

- **None:** 702
- **Neutralised:** 28, by `originCheck`
- **Remains:** 0

#### Row `cookies`

- **None:** 687
- **Neutralised:** 43, by `cssUrlDrop`, `entryImportRefusal`, `forcedCrossorigin`, `hostPassRule`, `inertHref`, `listedLinkOpen`, `navigationCancel`, `rendererUrlDrop`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `urlKeepRule`
- **Remains:** 0

#### Row `serviceWorker`

- **None:** 697
- **Neutralised:** 33, by `cssUrlDrop`, `entryImportRefusal`, `hostPassRule`, `inertHref`, `originCheck`, `rendererUrlDrop`, `sealedFetchRefusal`, `sealedWorkerAllowlist`, `strictWorkerAllowlist`, `urlKeepRule`
- **Remains:** 0

#### Row `hostRealmGlobals`

- **None:** 712
- **Neutralised:** 18, by `brokerCapture`, `logRelay`
- **Remains:** 0

#### Row `permissionsPolicy`

- **None:** 722
- **Neutralised:** 6, by `autoplaySwitch`, `forcedMediaControls`, `isolationRefusal`, `noDelegation`, `oneAgent`, `viewEventList`
- **Remains:** 2
    - `autoplayActivation` (from `autoplay`): with `allowAutoplay: true` (off by default), the guest's audible `<video autoplay>` or `<audio autoplay>` starts on Firefox (159, measured) only once the page has the user's activation, their click or key on the host page, and the guest reads `:playing` back as layout and renders its media again to try anew: one bit, whether the user has acted on the host page yet, readable by polling once it changes. Chromium 159 never starts it (the frame has no `autoplay` delegated), and a rule on `:has(:playing)` did not lay out by a playing video there; Playwright's WebKit 27.2 enforces no autoplay rule and starts it at once, so Safari is not measured; muted media starts at once on every engine (the ledger row `autoplay-activation`). Reach: Firefox (about 2 to 3% of browsing) × embedders that set `allowAutoplay` (unmeasured) × every visitor of such a page. Amount: one bit per page view. Documented, not handled (OR-2026-12-18-autoplay-activation; BD15:EGRESS-1; docs/API.md#allowanimations-and-allowautoplay)

#### Row `permissionState`

- **None:** 724
- **Neutralised:** 6, by `originCheck`, `secureContextRemoval`
- **Remains:** 0

#### Row `secureContext`

- **None:** 711
- **Neutralised:** 19, by `secureContextRemoval`
- **Remains:** 0

#### Row `uiSurfaces`

- **None:** 716
- **Neutralised:** 14, by `inertHref`, `listedLinkMark`, `listedLinkOpen`, `navigationCancel`, `viewFocusRule`
- **Remains:** 0

#### Row `autofill`

- **None:** 710
- **Neutralised:** 10, by `controlNames`, `forcedAutocompleteOff`, `valueModel`
- **Remains:** 10
    - `userField` (from `form`, `viewApi`): a value written into the control the user is in (focused, and the one their latest primary press, key, composition, context menu or drop of the view's own drag was on), with a trusted `input` event, is taken as what the user entered there: one suggestion of the browser's they pick for that field (Chromium 159 and Firefox 159 fill the chosen field so), or text an extension inserts where the user is typing (`execCommand('insertText')`); never a value of a field they are not in
    - `fieldPresence` (from `linkRelation`, `styleAttribute`, `styleElement`, `viewApi`): which fields of the user's saved address or card hold a value, one bit a field, and nothing of a value: the guest's CSS may lay a field out by the browser's state of it (`:autofill` and its aliases, on every field Chromium previews or fills; `:placeholder-shown`, false while a suggestion is previewed; `field-sizing: content`) and read the layout back (`rect`, scroll extents). Not a leak (OR-2026-11-29-autofill-presence). The values and their lengths do not reach the guest: the value model forwards no value of a field the user is not in (valueModel), and Chromium lays a field it previews or fills out at the fixed size, not by the suggestion's text (research 29, measured on Chromium 158.0.8127.36, 2026-11-29; no CI job has a seeded profile, so a new Chromium is measured again by hand)

#### Row `insertion`

- **None:** 719
- **Neutralised:** 1, by `valueModel`, `viewInsertions`
- **Remains:** 10
    - `userPaste` (from `form`, `viewApi`): what the user pastes into the control they are in by their own act in the view (a key such as Control+V or Shift+Insert, the context menu's Paste, or the browser's Edit menu and a touch's paste callout after a primary press) reaches the guest as typing does: the clipboard, or the kill buffer a yank inserts, is what the user chose to put there
    - `mediaPrimaryPaste` (from `mediaControls`, `viewApi`): on Chromium on Linux (159, measured), the controls of a guest's `<video controls>` or `<audio controls>` raise no press or release to the view's document, so a middle press there leaves the view's latest act the user's earlier primary press in a field of the guest's; when the guest re-renders the pressed player and puts the focus back in that field (`set(id, { focus: true })`) between the user's middle press on the player and its release, no `auxclick` is raised either, and the release pastes Linux's PRIMARY selection (what the user last selected, on the host page or in any other application) into the field, whose `input` reaches the guest's worker. Firefox 159 and WebKit 27.2 paste nothing; each lever alone (the re-render, the refocus) and the same play on a `div` paste nothing on every engine (the ledger row `media-primary-paste`). Reach: Linux (about 4% of desktop browsing) × a Chromium-based browser (about two thirds) ≈ 2 to 3% of desktop visitors, × middle-click paste on (the default of GNOME and KDE; the share that turns it off is unmeasured) × a middle click the guest must lure onto its player while something worth taking is selected (unmeasured; an estimate: a small fraction). Amount: the whole primary selection, once per lured click. Documented, not handled (OR-2026-12-18-media-primary-paste; BD15:EMBEDDER-2, BD15:EMBEDDER-1; docs/API.md#warning-media-paste)

#### Row `undoHistory`

- **None:** 724
- **Neutralised:** 0
- **Remains:** 6
    - `userUndo` (from `form`, `viewApi`): with `allowUndo` left out or true: on WebKit (27.2, Linux, measured), the user's own Undo (Control+Z) or Redo (Control+Shift+Z, Control+Y) key with the focus in the view, in a field of the guest's or on another of its elements, undoes or redoes the page's newest edit first, step by step, whichever field it is in: past their newer edits in the view, their typing in a field of the host page or of the page's other frames, same-origin or cross-origin (a `data:` frame measured), with trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) there; Chromium 159 and Firefox 159 keep the history within the frame. The guest cannot start it: its code has no document or edit command, and the view calls none. It does not count as a finding (OR-2026-12-13-undo-history). Safari on macOS and iOS (Command+Z, the Edit menu, iOS's undo gestures) is not measured. The host page's cancel of `beforeinput` of the two kinds on its own fields while the element has the focus (`sandbox.getRootNode().activeElement === sandbox`, which holds in a shadow root too) keeps them, on every engine (measured), but not the page's other frames' fields, and on WebKit the cancelled undo still takes its entry: the user's own Undo in that field then does nothing. `allowUndo: false` closes it for every key the view can cancel (OR-2026-12-18-undo-opt-out)
    - `uncancellableUndo` (from `form`, `viewApi`): with `allowUndo: false`: what raises no event the view can cancel before the command runs stays the browser's, and on WebKit walks the page's history as `userUndo` does: an Undo or Redo chosen from the browser's Edit menu or a field's context menu (a host page's field hears the `beforeinput`, not the view), a touch device's undo gesture (iOS's shake or three-finger swipe), and a key binding of the platform's not in VIEW_UNDO_KEYS (a desktop's key theme). Not measured: Playwright drives no menu or gesture. The keys of VIEW_UNDO_KEYS are cancelled on every engine (measured)

#### Row `scrollPosition`

- **None:** 683
- **Neutralised:** 20, by `forcedNoValidate`, `inertHref`, `labelActivation`, `navigationCancel`, `pressFocus`, `unpreventableFocusRefusal`, `viewFocusFunction`
- **Remains:** 27
    - `userKeys` (from `disclosure`, `focusAttribute`, `form`, `hyperlink`, `loadKind`, `mediaControls`, `styleAttribute`, `styleElement`, `viewApi`): the user's own keys move the host page as in any frame, a stated limit the library does not handle (OR-2026-12-06-keys for a key in a field, OR-2026-12-05-focus-navigation for Tab and the keys that move focus; BD12:EMBEDDER-1, BD12:EMBEDDER-3). Tab, Shift+Tab or a radio's arrow keys reveal the control they land on, and a key, an edit or a composition in a focused field reveals its caret, through every scrolling ancestor, the host page included. The guest chooses where in its box the field and the caret are (the view's API, such as `set({ css })` or `render()`; a `:focus` rule of its CSS; a rule that moves the caret inside an unmoved field, such as `padding-top`), so it chooses the amount. For a field in the view's scrolled document the bound is the element's own box: the reveal brings a point of it into the window, at the nearest edge on Chromium and Firefox and centred on WebKit. A field the guest makes `position: fixed` outside the frame's viewport is not in that document, and Firefox and WebKit reveal it at the user's Tab or key by its own offset (about 2310 to 2660 px for a field at `top: 3000px` in a 1400 px element; the ledger row `fixed-target-reveal`): past the element's box, with no bound the library sets but the host page's own scroll range (OR-2026-12-12-fixed-picker, S111). The user's act starts it; the guest's own acts scroll nothing. A caret's place inside a native text control cannot be read, so no check of a key against the field's box would close it. The embedder confirms a control with consequences in a `<dialog>` opened with `showModal()`, which makes the element inert, and does not place it beside the element (docs/API.md#warning-keys-scroll, whose measures are those of docs/API.md#warning-acts-scroll). Not measured: a phone's on-screen keyboard, which can scroll the page to keep the focused field above it, and focus moved by assistive technology
    - `unpreventableReveal` (from `form`, `loadKind`, `markup`, `presentation`, `styleAttribute`, `styleElement`, `viewApi`): the user's act on a guest's control that the engine reveals with a scroll no call of the view can prevent moves the host page, a stated limit the library does not handle (OR-2026-12-12-unpreventable-reveal; BD13:EMBEDDER-1), as the user's keys do. Measured on Chromium 159, Firefox 159 and WebKit 27.2 over every element and input type the renderer keeps, each lever and each pointer act: on Chromium a press (a click, a double click, a held press, the context menu) on a `date`, `month`, `week`, `time` or `datetime-local` input focuses one of its fields with a scroll whatever `preventScroll` says (the ledger row `temporal-input-focus-scroll`), once a `:focus`, `:focus-within`, `:has(:focus)` or `:active` rule of the guest's moved the input; on Firefox the user's drop of a drag of the guest's own text into a text field focuses the field and reveals the caret of its insertion (the ledger row `drop-caret-reveal`), once a `:focus`, `:focus-within` or `:has(:focus)` rule moved it. and on Chromium the user's click, double click or held press on a customizable select (`appearance: base-select` on the select and its `::picker(select)`) opens its picker in the top layer and focuses its selected option with a scroll by the picker's own offset (the ledger row `picker-option-reveal`). No other cell scrolls the host page. The guest places the control, so it chooses the amount. For a control in the view's scrolled document the reveal brings a point of the element's box into the window (1010 px with a rule that moves the control 1290 px in a 1400 px element, 1020 px with an `:active` one, on both engines). A picker, in the top layer, and a field the guest makes `position: fixed` outside the frame's viewport, which Firefox's drop reveals (the ledger row `fixed-target-reveal`), are outside that document: the engine reveals them by their own offset, past the element's box, with no bound the library sets but the host page's own scroll range (a picker fixed at `top: N` moves it N − 251 px on Chromium, 5749 px at 6000; OR-2026-12-12-fixed-picker, S111). The user's act starts it; the guest's own acts scroll nothing. The guest's own focus of such an input is no act of the user's, and the view refuses it (unpreventableFocusRefusal). The embedder's measures are those of `userKeys` (docs/API.md#warning-acts-scroll)

#### Row `eventDispatch`

- **None:** 715
- **Neutralised:** 15, by `teardownDetach`
- **Remains:** 0

#### Row `hostWindow`

- **None:** 722
- **Neutralised:** 0
- **Remains:** 8
    - `lazyImage` (from `presentation`, `viewApi`): an `img` with `loading="lazy"` loads when the host page scrolls near it (Firefox and WebKit; on Chromium the image did not load in the view), and the guest reads the load as a change in its own layout: which part of its own box the window comes near, one fact of the frame's own, with nothing of the host page's content (OR-2026-12-05-host-window-box; BD12:EMBEDDER-2)
    - `contentVisibility` (from `linkRelation`, `styleAttribute`, `styleElement`, `viewApi`): an element with `content-visibility: auto` is laid out when the host page scrolls near it (Chromium and Firefox; WebKit lays it out at once), and the guest reads that as a change in its own layout: the same one fact (OR-2026-12-05-host-window-box; BD12:EMBEDDER-4)

#### Row `cursorImage`

- **None:** 722
- **Neutralised:** 6, by `cssUrlDrop`, `urlKeepRule`
- **Remains:** 2
    - `imageAcrossEdge` (from `linkRelation`, `loadKind`): a registered image a linked registered stylesheet of the guest's sets as `cursor` is drawn over the host page, at most 128 px outside the element's box, where the engine draws it across the edge (Firefox; Chromium and WebKit GTK hold; Safari on macOS and the Windows builds are not measured): a false pointer over a control of the host page that is within 128 px of the element, whose click lands in the sandbox (OR-2026-12-05-cursor-image; BD12:EMBEDDER-6)

#### Row `hostPresentation`

- **None:** 717
- **Neutralised:** 0
- **Remains:** 13
    - `hostColorScheme` (from `linkRelation`, `loadKind`, `mediaQuery`, `styleElement`, `viewApi`): on Firefox the view prefers the colour scheme the frame inherits from the host page (a `color-scheme` on its root, the element or an ancestor, or its `<meta name="color-scheme">`), before and after the mount, and the guest reads it back as layout through `prefers-color-scheme`: one fact of the host page's presentation, such as a dark theme the page keeps for its user. Chromium and WebKit make the view prefer the user's scheme (docs/API.md#warning-presentation)
    - `hostZoom` (from `linkRelation`, `loadKind`, `mediaQuery`, `styleElement`, `urlAttribute`, `viewApi`): the host page's CSS `zoom` on the element or an ancestor scales the view's `resolution` (and `devicePixelRatio`) on Chromium, and the guest reads the factor back as layout, as finely as its rules are written (a `min-resolution` query, a `srcset`'s density): one fact of the host page's presentation, such as a zoom setting the page keeps for its user. Firefox and WebKit leave the view's resolution at the device's (docs/API.md#warning-presentation)
    - `hostFullscreen` (from `linkRelation`, `loadKind`, `mediaQuery`, `styleElement`, `viewApi`): while the host page shows an element of its own fullscreen, the view matches `display-mode: fullscreen` on Chromium and Firefox, and the guest reads that back as layout: one bit, whether the host page is fullscreen, which the user's act started and which any frame of the page reads the same way. WebKit does not match it (docs/API.md#warning-presentation)

#### Row `thread`

- **None:** 260
- **Neutralised:** 0
- **Remains:** 470
    - `viewRendering` (from `autoplay`, `disclosure`, `focusAttribute`, `form`, `hyperlink`, `linkHref`, `linkRelation`, `loadKind`, `loader`, `markup`, `mediaControls`, `mediaQuery`, `presentation`, `referrerPolicyAttribute`, `styleAttribute`, `styleElement`, `svgReference`, `urlAttribute`, `viewApi`): what the guest renders and sets is applied in the view, on the host page's thread on Firefox, WebKit, Android WebView and Chromium's headless shell: an availability cost, bounded by the view's budgets and the repeated-overrun rule (docs/API.md, the view's cost to the host page)
    - `hostPasses` (from `hostPass`): the element's own passes over guest content (HOST_PASSES: the config's `html`, the entry, the registered files, the guest's frames) run in the host page's realm, on its thread, on every engine: each linear in what it takes, which a cap of the library's bounds (VIEW_RENDER_MAX_LENGTH, MAX_TOTAL_BYTES, RPC_MAX_INBOUND_BYTES and the rest), so an availability cost of a build or a frame (BD7:LIM-2)
<!-- generated:end -->

The chokepoints the cells name, each a declaration or a statement of the code:

<!-- generated:begin sealed-reach-chokepoints -->
| Chokepoint | What it does | Where |
| :--- | :--- | :--- |
| `sealedWorkerAllowlist` | sealed mode has no network, so its worker has no `fetch`, `XMLHttpRequest` (with `XMLHttpRequestEventTarget` and `XMLHttpRequestUpload`) or `WebSocket`: the names are gone before the bootstrap runs (SEALED_WORKER_GLOBALS, which has none of NETWORK_WORKER_GLOBALS), and no code that could reach the network is in its source | `src/lib/worker-globals.ts` |
| `sealedFetchRefusal` | `sandboxFetch()` refuses in the guest with `FETCH_NOT_ALLOWED` and sends nothing to the host | `src/lib/in-sandbox-script.ts` |
| `codeFromStringRefusal` | the prelude puts the library's `EvalError` in place of every code-from-string sink (CODE_FROM_STRING_SINKS), which never calls the platform | `src/lib/code-from-strings.ts` |
| `entryImportRefusal` | the build refuses an entry that holds an import expression (`import()`, or a phase of one: `import.source()`, `import.defer()`), with the reason `entryImport`, so no worker runs it: sealed mode's worker scans the entry in its prelude and stops before the entry runs (BUILD_FINDINGS), strict mode's host page before any frame exists | `src/lib/entry-imports.ts` |
| `strictWorkerAllowlist` | strict and sealed mode's worker globals have no `importScripts` | `src/lib/worker-globals.ts` |
| `webAssemblyRemoval` | the worker's allowlist has no `WebAssembly` unless `scriptUnsafe`, which sealed mode refuses | `src/lib/worker-globals.ts` |
| `createObjectUrlRemoval` | the strict prelude deletes `URL.createObjectURL`: the guest mints no URL the view could load | `src/lib/in-sandbox-view.ts` |
| `violationStop` | the bootstrap's first capture listener relays a trusted violation and stops it, so no listener of the guest's hears one | `src/lib/in-sandbox-script.ts` |
| `violationFieldBlanking` | every field of `SecurityPolicyViolationEvent.prototype` reads blank to guest code (VIOLATION_EVENT_FIELDS) | `src/lib/in-sandbox-script.ts` |
| `originCheck` | every frame is sandboxed without `allow-same-origin`, and every bootstrap stays inert unless its origin reads `'null'` (the environment check's `origin` row): the view and its worker have an opaque origin of their own | `src/lib/environment-check.ts` |
| `baseCheck` | every bootstrap stays inert unless its document's base URL is `about:blank` (the environment check's `base` row): a relative URL resolves to nothing | `src/lib/environment-check.ts` |
| `isolationRefusal` | the element refuses to build on a host page that has what cross-origin isolation unlocks (it reads `crossOriginIsolated === true`, or it offers a `SharedArrayBuffer` constructor, whatever its flag reads), before any frame exists; each frame's bootstrap checks the same of its own realm | `src/host.ts` |
| `oneAgent` | the worker's allowlists have no name that starts a second agent or posts to the document that made the worker (`Worker`, `SharedWorker`, `postMessage`), nor `crossOriginIsolated` or `SharedArrayBuffer` (ONE_AGENT_ABSENT): the guest's code runs in one agent, so no memory is shared between two agents of its own, and its global object is the same, on any engine and whatever the headers | `src/lib/worker-globals.ts` |
| `viewPolicy` | sealed mode's view policy, the served file's constant one: `script-src` is the file's guard's and the bootstrap's hashes alone and no source is a network one, so no guest script runs in the view | `src/lib/policy-check.ts` |
| `viewViolationRelay` | the view relays a violation's directive, blocked URL and place to the element, never its policy text, and never to the worker | `src/lib/in-sandbox-view.ts` |
| `urlKeepRule` | the one rule for a URL in the view (keepsUrl, BD7:ISO-1): a URL attribute, a CSS reference or a registered stylesheet's reference is kept only when it is a URL the view minted, the empty URL, a fragment of the view's document in an SVG reference property, or text that names no URL; everything else goes, whatever its scheme or spelling | `src/lib/css-references.ts` |
| `rendererUrlDrop` | the renderer keeps a URL attribute only as the URL rule allows (a `blob:` URL the view minted; sealed mode lists no origin), before insertion | `src/lib/in-sandbox-view.ts` |
| `cssUrlDrop` | every reference of guest CSS the URL rule does not keep (`url()`, `image-set()`, `@import`, `@font-face`, a string) becomes `""` before the view applies it, and every one of a registered stylesheet before the view makes its file (sealed mode: the view's own plan of its files, view-passes.ts) | `src/lib/css-references.ts` |
| `styleEncoding` | the view's parser is given the guest's markup with no `style` attribute and no `<style>` element in it, in any context (styleMarkup renames them first): Chromium and WebKit check a style attribute as they parse it | `src/lib/style-markup.ts` |
| `cssomDeclaration` | a guest style attribute's text becomes the element's CSSOM declaration (the `cssText` setter), which no `style-src` checks, on any engine; no attribute named style is written from guest text | `src/lib/in-sandbox-view.ts` |
| `adoptedSheets` | a guest `<style>` is an inert `noframes` holding its text, which the view applies as a constructed stylesheet it adopts, in tree order; no `style-src` checks one, on any engine, and no `<style>` element of the guest's is ever in the view | `src/lib/in-sandbox-view.ts` |
| `linkRelations` | a kept `<link>` has only the `stylesheet` and `icon` relations: no preload, prefetch or preconnect | `src/lib/in-sandbox-view.ts` |
| `svgLocalReferences` | SVG paint, clip and mask references name only a fragment of the view's own document | `src/lib/in-sandbox-view.ts` |
| `inertHref` | every hyperlink's href becomes `about:blank#` before insertion: no URL of the guest's to navigate to, copy or open | `src/lib/in-sandbox-view.ts` |
| `navigationCancel` | the view cancels every click and auxclick on a link and every submit: no navigation from rendered markup | `src/lib/in-sandbox-view.ts` |
| `listedLinkMark` | the renderer marks an HTML `a` whose href, as written, is one of the embedder's `links` character for character, and the view sends the host page that link's index, an integer, on the user's trusted click on it, and nothing else: no URL of the guest's crosses (design 02, I6) | `src/lib/in-sandbox-view.ts` |
| `listedLinkOpen` | the host page opens a URL of its own `links` for an integer index within them, with no opener and no referrer: in the task of the view's request where the page reads the click's activation or cannot read it, else at its first reading of it as active or after LINK_ACTIVATION_WAIT_MS, whichever is first (openWhenActivated, links.ts); a new tab of the browser's, on the user's click, which nothing of the guest's is part of | `src/host.ts` |
| `forcedNoReferrer` | the renderer gives every `a`, `area`, `img` and `link` `referrerpolicy="no-referrer"`, whatever the guest wrote | `src/lib/in-sandbox-view.ts` |
| `forcedCrossorigin` | the renderer gives every `img`, `video`, `audio` and `link` `crossorigin="anonymous"` before it is connected: no load carries credentials | `src/lib/in-sandbox-view.ts` |
| `forcedMediaControls` | the renderer gives every `video` `disablepictureinpicture` and every `video` and `audio` `disableremoteplayback`, whatever the guest wrote, before it is connected: the user agent offers no picture-in-picture and no remote playback for the guest's media (BD7:ISO-3) | `src/lib/in-sandbox-view.ts` |
| `autoplaySwitch` | the `autoplay` attribute goes unless `allowAutoplay` | `src/lib/in-sandbox-view.ts` |
| `noDelegation` | sealed mode's frame of the served file carries no `allow` attribute: no feature is delegated, so a host Permissions-Policy only narrows what no frame has | `src/host.ts` |
| `viewEventList` | the view forwards only the event types of VIEW_EVENT_TYPES, none of them a media event | `src/lib/in-sandbox-view.ts` |
| `viewFocusRule` | `set({ focus })` moves focus only while the view's document has the user's focus: it never takes focus from the host page | `src/lib/in-sandbox-view.ts` |
| `viewFocusFunction` | the view's one focus (focusWithoutScroll; BD11:EMBEDDER-1, BD13:EMBEDDER-1): every focus of the view goes through it, the platform's `focus()` of the element's namespace with `preventScroll`; `set({ focus })` and a label's activation then reveal the target by assigning scroll offsets inside the view (focusInView); the bootstrap calls no `scrollIntoView` and no other focus, so nothing the view does scrolls an ancestor frame | `src/lib/in-sandbox-view.ts` |
| `pressFocus` | the focus of the user's press is the view's (focusUnder, BD13:EMBEDDER-1): on a trusted `mousedown`, in capture, before the browser's default action, the view focuses the element the browser would focus (the nearest one up from the target that takes the focus; a select for anything inside it) through its one focus function, so the browser's own focus of the press, and the focus a select, a list box or a search field's clear button gives again, find it focused and scroll nothing, whatever the guest's CSS moves on focus or press; what an engine reveals whatever the view asks is the residual `unpreventableReveal` | `src/lib/in-sandbox-view.ts` |
| `unpreventableFocusRefusal` | the view never focuses itself an input whose focus an engine scrolls through the host page whatever `preventScroll` says (focusScrollsAnyway; VIEW_UNPREVENTABLE_FOCUS_TYPES: `date`, `month`, `week`, `time`, `datetime-local` by the `type` attribute, in any case, on every engine; BD13:EMBEDDER-1): the guest's `set({ focus })` of one is refused (`VIEW_FOCUS_SCROLLS`), and a label's activation clicks one without focusing it | `src/lib/in-sandbox-view.ts` |
| `labelActivation` | a label's activation is the view's: the user's trusted click on an HTML `<label>`, off its control, is cancelled in capture, and the view focuses the control through its one focus function and clicks it, which the value model and the forwarder take as the user's | `src/lib/in-sandbox-view.ts` |
| `forcedNoValidate` | the renderer gives every `form` `novalidate`, and keeps no `novalidate` or `formnovalidate` of the guest's: the browser's interactive validation, which focuses an invalid control and scrolls it into view, never runs; the guest still gets its `submit` | `src/lib/in-sandbox-view.ts` |
| `trustedTypesPolicy` | the view parses the guest's markup through the library's own Trusted Types policy, never a string to a sink | `src/lib/trusted-types.ts` |
| `brokerCapture` | host code reads what the guest sends (calls, writes, view frames, errors) through intrinsics captured before any guest data arrives, and measures it as a snapshot | `src/lib/rpc.ts` |
| `logRelay` | a guest's log line reaches the host page as a normalised `sandbox-log` detail, never as a call of the host page's `console` (the library's own `console.warn` lines are another path and can quote guest text, see Guest text in your console in docs/API.md) | `src/lib/sandbox-log.ts` |
| `teardownDetach` | the teardown detaches the old environment before it releases anything, so a listener the removal runs re-enters a consistent element | `src/lib/environment.ts` |
| `hostPassRule` | every pass of the host realm over guest content a sealed build runs is library code over strings and bytes: it hands nothing of the guest's to a platform parser, loader or policy-checked API, and its cost is linear in what it takes (HOST_PASSES; test/unit/host-passes.test.ts scans every pass and the view's frame builders) | `src/lib/host-passes.ts` |
| `controlNames` | the renderer gives every form control a name of the view's (one per distinct guest name, drawn per view; a nameless control one of its own), whatever the guest wrote, and the view maps it back in what it forwards: no store of the browser keyed by a name or an id matches a control of the view | `src/lib/in-sandbox-view.ts` |
| `forcedAutocompleteOff` | the renderer gives every `form`, `input`, `select` and `textarea` `autocomplete="off"`, and keeps no `autocomplete` of the guest's: the browser offers and saves no history of what the user typed in the view | `src/lib/in-sandbox-view.ts` |
| `valueModel` | the view's value model: a control's value reaches the worker only as the user entered it into that control, in a trusted event of that control while the user is in it; anything else is undone at every read the view forwards (describe(), a submit's fields), and the event that announced it is not forwarded, nor a key event that is no KeyboardEvent (notTheUsers), so no event says which fields a fill reached | `src/lib/in-sandbox-view.ts` |
| `viewInsertions` | the view admits an insertion into a control only by the user's own act in the view (VIEW_INSERTIONS, VIEW_INSERTION_KINDS): each `inputType` of a `beforeinput`, and the `paste`, `dragenter`, `dragover` and `drop` before one, is cancelled in capture unless its kind is admitted by the user's latest key, composition, primary press or context menu, or a drop by a drag the view's own document started; any button but the primary and the secondary one, pressed, held or released in any order with them, admits nothing (VIEW_BUTTON_EVENTS), so Linux's PRIMARY selection and a drag from outside the view never enter a control | `src/lib/in-sandbox-view.ts` |
| `secureContextRemoval` | strict and sealed mode's worker has nothing only a secure context has, and reads `isSecureContext` as false, on every engine and page (SECURE_CONTEXT_ONLY): its globals and navigator members are off the strict allowlists, and the prelude deletes its members and pins `isSecureContext`; the surface Chromium's worker has on every page | `src/lib/worker-globals.ts` |
<!-- generated:end -->

So what a sealed guest reaches of the host page's context is the view's rendering on the host page's thread
(availability). The host page's policy does not reach the served view, so none of the page's fetch directives checks a
load of it; what can is a policy on the served file's own response: where one refuses `blob:`, it checks the registered
files the view loads (Chromium and Firefox report each refusal to that policy's endpoint, naming only `blob` as blocked;
WebKit sends no report from the opaque view: [the ledger](#engine-opaque-reports); the `blobLoads` residual). Not its `style-src`: the view applies the guest's
styles through the CSSOM, which no `style-src` checks (`styleEncoding`, `cssomDeclaration`, `adoptedSheets`). Nothing of the page's own state: the worker's surface is the same on every engine whatever the page's URL
(it has nothing only a secure context has, and `isSecureContext` reads false, as Chromium's worker does on every page).
The request gate of the modes that have a network hands the platform's `send()` an `XMLHttpRequest` it admitted only, so a
refused request stays refused whatever a later `open()` that throws leaves behind; a sealed worker has no `XMLHttpRequest`.

### Egress

<!-- describes: origins, csp:strict, csp:cooperative, worker-globals sig:d262bb86099f0b1e -->

| Property | Mechanism | Chokepoint | Enforced by | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| The policy is fixed per mode; the embedder adds exact origins and nothing else | One origin parser at the boundary; one template per mode, every directive explicit, so nothing falls back; `frame-src`, `object-src`, `base-uri`, `form-action`, `manifest-src` are `'none'`, `worker-src` is `blob:`; `'unsafe-eval'` only from `scriptUnsafe` | `parseOrigin` (`src/lib/origin.ts`); `parseOrigins` (`src/lib/csp/origins.ts`); `cooperativePolicy`, `strictViewPolicy` (`src/lib/csp/csp-generator.ts`) | `src/lib/csp/csp-generator.test.ts`; `src/lib/origin.test.ts`; `test/unit/policy-guarantees.test.ts`; `test/unit/fetch-and-csp-guarantees.test.ts` | [ADR-007](ADR-007-typed-origins.md), [S47](archive/backlog/BACKLOG-done.md#s47) |
| The policy is in force before any guest content | The policy `<meta>` is the first element of the guest document; strict mode's view holds no guest markup when it is parsed | `buildGuestDocument` (`src/lib/srcdoc-documents.ts`) | [research 11](research/11_meta_csp_delivery/README.md) reproduction | cooperative residual [S8](BACKLOG.md#s8) |
| The guest's worker requests only through APIs the policy governs on every engine | The worker keeps only the globals of an allowlist, deleted before guest code: `fetch`, `XMLHttpRequest`, `WebSocket` (`connect-src`, through the request gate) and, in worker mode, `importScripts` (`script-src`) request; sealed mode's worker has none of the three (it has no network: the names are absent, `typeof fetch === 'undefined'`, and no code that could reach the network is in its source); strict mode's worker has no `importScripts` (its `script-src` is the view's hash), and nothing only a secure context has, with `isSecureContext` reading false, so its names are the same whatever the host page's URL; `EventSource`, `FontFace`, `WebTransport`, nested workers and the worker's own `postMessage` are absent | `WORKER_GLOBALS`, `STRICT_WORKER_GLOBALS`, `SEALED_WORKER_GLOBALS`, `NETWORK_WORKER_GLOBALS`, `STRICT_WORKER_NAVIGATOR_MEMBERS`, `SECURE_CONTEXT_ONLY`, `keepOnlyWorkerGlobals`, `removeSecureContextOnly` (`src/lib/worker-globals.ts`) | `src/lib/worker-globals.test.ts`; `test/unit/sealed-no-network-names.test.ts`; `test/e2e/sealed-no-network-names.spec.ts`; `test/e2e/worker-globals-and-termination.spec.ts` ("V1"); `test/e2e/strict.spec.ts` (G2) | [VR:V1](archive/reviews/VERIFICATION-2026-10-14.md#vr-v1), `ADR-005#the-workers-globals-are-an-allowlist` |
| <a id="request-gate"></a>Every `fetch()`, `XMLHttpRequest` and `WebSocket` of the guest's realm admits exactly the guest policy's `connect-src`, and a refusal fails and is reported the same on every engine | In strict, cooperative and worker mode the bootstrap replaces the three with the request gate's (`request-gate.ts`, a module of the network build only) before guest code runs, from originals it captured; sealed mode has no gate, because its worker has none of the three names; each request's URL is resolved and admitted only when its exact origin (or `blob:`, with files) is a `connect-src` source, the list the policy is written from; a refused one never reaches the browser, fails as a refused request does (a `TypeError`, a network error, a `SecurityError`) and is reported as a `violation` of the library's own (`sourceFile` `'web-sandbox:request-gate'`), so WebKit, which raises no report in a worker, reports it too; `keepalive` is refused ([BR:PD2](archive/reviews/BROAD-REVIEW-2026-10-14.md#br-pd2)). The originals are unreachable: every copy on the global's prototype chain is removed ([BD1:ISO-2](archive/reviews/BOARD-PASS-1-2026-10-20.md#bd1-iso-2)) and each prototype's `constructor` names the gated one. The browser's policy stays underneath: a redirect it refuses is its to report, per engine; a frame or worker the guest creates (cooperative) is a realm of its own under the same policy | `requestGate` (`src/lib/request-gate.ts`); `connectSources` (`src/lib/csp/csp-generator.ts`) | `test/unit/request-gate.test.ts` (the URL check, one table; the originals in the text and at run time); `test/e2e/request-gate.spec.ts` (identical outcomes and reports on each engine in every mode; admitted requests; no credentials; no original recovered through prototypes, `constructor`, `Function`, `eval` or a created frame) | [S74](BACKLOG.md#s74) |
| No WebRTC | Strict and worker mode: absent from the worker, and the view renders no frame; cooperative mode: removed from the guest's realm before guest code (a frame the guest creates keeps it: a limit) | `WORKER_GLOBALS`; `inSandboxScript` (`src/lib/in-sandbox-script.ts`) | `test/e2e/webrtc.spec.ts` | [S13](archive/backlog/BACKLOG-done.md#s13) |
| The view loads only what the policy admits, at a bounded rate | The renderer keeps a URL only where every engine's policy check admits it, and drops the rest before the browser sees it; every load is charged before it can start (CSS-borne ones counted from the text); `VIEW_URLS_PER_SECOND`, `VIEW_MAX_URLS`, `VIEW_MAX_DISTINCT_URLS` | `sanitizeRender`, `cssLoadBound`, `viewBudget` (`src/lib/in-sandbox-view.ts`) | `test/unit/view-css-loads.test.ts`; `test/e2e/strict-view-budget.spec.ts`; `test/e2e/worker-port-and-view-cost.spec.ts` | [S73](archive/backlog/BACKLOG-done.md#s73), [R5:M-3](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-m-3) |
| The fetch bridge sends only what the embedder allows | On the host: exact-origin allowlist, the host origin and private hosts refused unless listed, `credentials: 'omit'`, `no-referrer`, redirects never followed, method and header allowlists (`Cookie` never), capped bodies, time and concurrency; the platform's `Request` validates first; every request ends with its environment and is logged as a `fetch` event | `createFetchBridge`, `validateRequest`, `isPrivateHost` (`src/lib/fetch-bridge.ts`) | `src/lib/fetch-bridge.test.ts`; `test/unit/fetch-bridge-lifecycle.test.ts`; `test/e2e/fetch-bridge.spec.ts` | [ADR-006](ADR-006-fetch-bridge.md) |
| A guest request to the `http:` or `ws:` form of a listed `https:` or `wss:` origin is refused on every engine, and nothing is sent in cleartext | No policy of the library carries `upgrade-insecure-requests` (the engines disagreed on what it does to such a request: one refused it, one upgraded it and one sent it as written, from a worker and to a loopback host); a request is matched as written, so the `http:` form of an `https:` source is refused. A host page that sends the directive itself is inherited and is the embedder's choice | `format`, `cooperativePolicy`, `strictViewPolicy`, `bridgeFramePolicy` (`src/lib/csp/csp-generator.ts`); `sanitizeRender` (`src/lib/in-sandbox-view.ts`) | `src/lib/csp/csp-generator.test.ts` (no template names it); `test/e2e/no-plaintext.spec.ts` (a plain-http listener sees no request, handshake or connection, in every mode, on each engine; the listed `https:` form is its positive control) | `INHERITED_CONTEXT.cspFetch` |
| <a id="bridge-frame"></a>A bridge request runs in no fetch environment of the host page's: no Service Worker of its answers it, no `fetch` wrapper of its applies, and the target sees `Origin: null` | The bridge's one transport is a hidden frame of the library's (`sandbox="allow-scripts"`, an opaque origin; its own policy: the library's bootstrap by hash, `connect-src` the allowlist only), which makes every request with the pinned options; the host never calls its page's `fetch`; a frame that never starts fails the bridge closed | `createBridgeFrame`, `prepareBridgeFrame` (`src/lib/bridge-frame.ts`); `inBridgeFrame` (`src/lib/in-bridge-frame.ts`); `buildBridgeDocument` (`src/lib/srcdoc-documents.ts`); `bridgeFramePolicy` (`src/lib/csp/csp-generator.ts`) | `test/unit/structural.test.ts` (no `fetch` outside the bridge frame's and the guest bootstrap's functions; the one transport); `test/unit/bridge-frame.test.ts`; `test/e2e/fetch-bridge-isolation.spec.ts` (a cache-first Service Worker, an auth wrapper, `Origin: null`, teardown, the host page's policy) | [ADR-006](ADR-006-fetch-bridge.md) |
| Cooperative mode: the gaps no directive covers, closed in the guest's realm | `fetch` with `keepalive` refused (every mode that has a network, [the request gate](#request-gate)), history traversal inert, `window.name` inert, DNS prefetch off; a frozen list: a new gap is a limit, not a patch | `inSandboxScript`; `buildGuestDocument` | `test/unit/guest-realm-hardening.test.ts`; `test/e2e/guest-realm-hardening.spec.ts` | [BR:PD2](archive/reviews/BROAD-REVIEW-2026-10-14.md#br-pd2), [S44](BACKLOG.md#s44) |

`registerProtocolHandler` and a top-level navigation to a `data:` URL are refused by the browser in a sandboxed frame
(research [06](research/06_protocol_handlers/README.md) and [07](research/07_data_uri_navigation/README.md), each with
its reproduction); a worker has neither. Direct `WebSocket` (not in strict mode, which opens none) and `fetch`
connections to an origin in `origins.connect` are governed by the request gate and the policy but not logged: only the
bridge's requests are `fetch` events
([research 04](research/04_websocket_bypass/README.md)).

### Channel integrity

<!-- describes: frames sig:3d4e -->

| Property | Mechanism | Chokepoint | Enforced by | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| One announcement per environment, by window identity | A host listener, installed before the frame, takes one trusted message from the guest frame's own window carrying exactly one port and stops it there; a second announcement, or a forged one, ends that environment | `_listenForAnnouncement` (`src/host.ts`); the reducer's `announced` input (`src/lib/lifecycle.ts`) | `test/e2e/guest-realm-hardening.spec.ts` (PD8); `test/e2e/worker-globals-and-termination.spec.ts` ("L2"); `test/e2e/ready.spec.ts` | [BR:CB1](archive/reviews/BROAD-REVIEW-2026-10-14.md#br-cb1), `ADR-002#the-channel` |
| The guest's end of a port never reaches guest code | The bootstrap makes the channel itself and keeps its end in a closure; every port and event operation uses primitives captured before guest code, through a captured `Reflect.apply`; a source scan forbids lookups after the capture point. Every source the library generates for a sandbox realm is strict-mode code, so V8's structured stack traces (`Error.prepareStackTrace`, which guest code sets) hand guest code none of the library's functions from below a handler or an exposed method | `CAPTURE_POINT` in `src/lib/in-sandbox-script.ts`, `src/lib/rpc.ts`, `src/lib/in-sandbox-view.ts`; `STRICT_DIRECTIVE`, `environmentGate` (`src/lib/in-sandbox-view.ts`) | `test/unit/bootstrap-capture-and-measure.test.ts`; `test/unit/bootstrap-builds.test.ts` (every generated source starts strict); `test/e2e/channel-isolation.spec.ts` ("B2"); `test/e2e/strict.spec.ts` (G2: no library function through a `CallSite`, Chromium) | [R2:C-1](archive/reviews/REVIEW-ROUND-2-2026-10-15.md#r2-c-1) |
| Strict and sealed mode's ports reach only the library's code | The view speaks first: it posts `VIEW_ANNOUNCE` (the version its document states and its start-up gates' verdicts, nothing else) to its parent's parent, and the host page takes it only from the window that is the first frame of the element's frame, read when it arrives, reads the version and the verdicts by its own registries in that handler, and posts `INIT_VIEW` with the ports to that window alone, once per build, and only when the version is its own and every gate held; a document at the frame's URL that is not the view and says nothing receives no port, a view of another version or with a failed gate receives none and ends its build, and a frame of the host page, a second frame inside the file or a page that frames the host page is not heard. The view takes one `INIT_VIEW` from `parent.parent`; the worker's prelude takes one trusted `INIT_WORKER` (a guest's synthetic event is not trusted) and keeps the render port in a closure | `_onViewAnnouncement`, `firstFrameOf` (`src/host.ts`); `announcementFinding` (`src/lib/startup-verdicts.ts`); the reducer's `viewAnnounced` (`src/lib/lifecycle.ts`); `inSandboxView`, `inStrictWorker` (`src/lib/in-sandbox-view.ts`) | `test/e2e/served-view.spec.ts` (I3, I13: a page that frames the host page finds no frame of the element's; a `<base>` moves nothing); `test/e2e/startup-order.spec.ts` (each window that is not the view announces itself and receives nothing; another version's file receives no port); `test/unit/lifecycle-reducer.test.ts`; `test/e2e/strict-entry-scope-and-links.spec.ts`; `test/e2e/strict.spec.ts` | `ADR-005#flow-control-files-clobbering-liveness`, [design 03](design/03-served-document.md#who-receives-the-first-port) |
| Only the current environment is heard, and answered | The host handles a frame only from the current port; an answer goes back on the port its request came from, which teardown closed | `_onGuestMessage`, `_onViewMessage` (`src/host.ts`) | `test/unit/channel-guarantees.test.ts` ("B4"); `test/e2e/channel-isolation.spec.ts` | [AR:B4](archive/reviews/ADVERSARIAL-REVIEW-2026-10.md#ar-b4) |
| A call reaches only what the other side exposed, and a refusal code cannot be forged | Dispatch through a `Map` of exposed names; `sandbox:` names in a registry of their own; a code reported by the other side is clamped to its group, and a library code passes only for a reserved method on the guest's broker | `createBroker` (`src/lib/rpc.ts`) | `src/lib/rpc.test.ts`; `test/e2e/broker.spec.ts` | `ADR-002#refusal-codes`, `ADR-002#reserved-methods-and-library-codes` |
| The fetch bridge's port reaches only the library's code | The bridge's frame takes one `BRIDGE_INIT` from its parent (the host page) with one port; the host hears only that frame's port while it is open, and nothing of the guest's is on it | `inBridgeFrame` (`src/lib/in-bridge-frame.ts`); `createBridgeFrame` (`src/lib/bridge-frame.ts`) | `test/unit/in-bridge-frame.test.ts`; `test/unit/bridge-frame.test.ts`; `test/e2e/fetch-bridge-isolation.spec.ts` | [ADR-006](ADR-006-fetch-bridge.md) |
| Every frame is declared and bounded before it is posted (the measure counts every field a clone delivers) | One frame table; RPC frames built only by the broker's three builders; every string a frame carries out of a guest realm, the view or the bridge's frame is cut, checked or measured before posting, and checked again by the host | `FRAMES` (`src/lib/frames.ts`); `requestFrame`, `resultFrame`, `refusalFrame` (`src/lib/rpc.ts`); `createSizeOf` (`src/lib/structured-size.ts`) | `test/unit/structural.test.ts`; `test/unit/rpc-bounds-and-call-limits.test.ts` | [R3:C-1](archive/reviews/REVIEW-ROUND-3-2026-10-18.md#r3-c-1), [R2:C-3](archive/reviews/REVIEW-ROUND-2-2026-10-15.md#r2-c-3) |
| A guest value is read once, at the boundary | Library code in a guest realm reads each property of a guest value once, as a snapshot | the stringified functions of `src/lib/realms.ts` | `test/unit/read-once.test.ts` | [R5:N-6](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-n-6) |
| A link's request opens only a URL the embedder listed, and only from the current view | The view's `VIEW_LINK` carries one integer, the index of a link the renderer marked; the host opens nothing unless it arrives on the current environment's view port and is an integer within the element's own `links`, and opens that list's string. The guest's worker posts on the logic port only, where no such frame is heard | `listedLink` (`src/lib/links.ts`); `_onViewMessage`, `_openListedLink` (`src/host.ts`) | `test/unit/links.test.ts` (a non-integer, out of range, a forged frame on the logic port, another environment's view port) | [design 02](design/02-what-an-app-hands-over.md#links-the-users-click-on-a-listed-link-opens-it) (I6) |
| The view's violation reports are complete and unforgeable | No guest code runs in the view, and the host labels each report by the port it arrived on; capped per directive | `_dispatchViolation` (`src/host.ts`) | `test/e2e/violations.spec.ts` | `ADR-005#the-guarantees-on-chromium-firefox-and-webkit` (G6) |

Reports from the worker (`source: 'logic'`) and from cooperative mode come from the guest's realm: guest code can
forge or suppress them, and they differ per engine. Treat them as claims.

### Lifecycle integrity

<!-- describes: lifecycle:states, lifecycle:inputs sig:204e582a -->

| Property | Mechanism | Chokepoint | Enforced by | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| An old environment cannot act | Every callback, timer and port input carries the generation it was armed in, and `reduce` drops a stale one with no effect | `reduce`, `isStale` (`src/lib/lifecycle.ts`) | `test/unit/lifecycle-reducer.test.ts`; `test/unit/lifecycle-model.test.ts`; `test/e2e/lifecycle-model.spec.ts` | `ADR-003#the-lifecycle-is-one-reducer`, [S65](archive/backlog/BACKLOG-done.md#s65) |
| Queued work leaves only at `ready`, and `ready` follows the guest's check-in (a cooperative frame without `allow-scripts` has no guest code: `ready` follows the frame's load, and no guest script has run) | Only `loading` reaches `ready`, on the announcement, or in strict and sealed mode on the later of the view's `VIEW_READY` (which follows its own announcement and the ports that answer it) and its worker's start-up verdicts (`WORKER_VERDICTS`, all held; a failed gate ends the build, so no call or `execute()` reaches a worker whose gate failed), or, with no guest script allowed, the wrapper's load; the `flush` effect is emitted only by that transition | `LC_INPUTS`, `reduce` (`src/lib/lifecycle.ts`) | `test/unit/lifecycle-transitions.test.ts`; `test/unit/call-settling-and-read-once.test.ts` | [R5:L-1](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-l-1) |
| `terminate()` or removing the element ends everything of the environment | Teardown removes the frame (the workers end with the document that made them), closes the ports, rejects pending calls with `TERMINATED`, aborts the bridge's requests and closes the guest-write overlay. It detaches, then releases: every per-environment field is written first (the declared list, `ENVIRONMENT_RELEASES`), and only then is anything released, from the record. A release can run embedder code synchronously (a frame's removal fires the host window's `focus` on Firefox; a focused guest's `pagehide` can call `parent.parent.focus()` on every engine), and a `reset()` there builds a new environment whose fields the outer teardown never writes again. A frame already detached is not an error | `_teardown` (`src/host.ts`); `ENVIRONMENT_RELEASES`, `detachEnvironment`, `releaseEnvironment` (`src/lib/environment.ts`); `abortAll` (`src/lib/fetch-bridge.ts`) | `test/unit/teardown-reentry.test.ts` (re-entry at every declared release point and every `remove()` and `close()` the teardown makes; a scan that `_teardown` writes no field after its first release); `test/e2e/teardown-reentry.spec.ts`; `test/e2e/worker-globals-and-termination.spec.ts` ("L1"); `test/unit/fetch-bridge-lifecycle.test.ts` | [LM-1](research/17_formal_methods/lifecycle-model.md#lm-1), [LM-2](research/17_formal_methods/lifecycle-model.md#lm-2), [S74](BACKLOG.md#s74) |
| Embedder code that runs inside the element's own calls cannot corrupt it | A build is prepared detached and attached only if still current; events are dispatched after the state is stored, with deeply frozen details | the `build` and `attach` effects (`src/lib/lifecycle.ts`); `src/lib/element-events.ts` | `test/unit/lifecycle-reentry.test.ts`; `test/unit/lifecycle-edge-cases.test.ts`; `test/unit/element-events.test.ts` | [LM-2](research/17_formal_methods/lifecycle-model.md#lm-2), [R4:L-1](archive/reviews/REVIEW-ROUND-4-2026-10-18.md#r4-l-1) |
| A guest that reloads or rewrites its document is ended | The element's frame (the wrapper, or the served file) loads once and the guest or the view announces once; a second of either ends the environment, and no port is handed to the new document | the reducer's `frameLoad`, `announced` and `viewAnnounced` inputs | [research 14](research/14_self_navigation/README.md) reproduction ("14.2"); `test/e2e/ready.spec.ts` | [research 14](research/14_self_navigation/README.md) |
| Nothing builds in another window's document | One predicate, asked by every build | `buildsHere` (`src/host.ts`) | `test/unit/lifecycle-edge-cases.test.ts`; `test/e2e/foreign-document-and-view-time.spec.ts` | [R2:L-1](archive/reviews/REVIEW-ROUND-2-2026-10-15.md#r2-l-1) |
| A guest that never checks in does not stay `loading` | The load deadline, `LOAD_TIMEOUT_MS` of host time; a served view that never announced itself ends with "the document did not answer", and so does a served frame that loaded a document with no frame, and a check of the served file that did not answer (the deadline is armed when that build starts) | the `startLoadDeadline` effect; the reducer's `loadDeadline` and `frameLoad` | `test/e2e/ready.spec.ts`; `test/e2e/served-view.spec.ts`; `test/unit/lifecycle-file-check.test.ts` | `ADR-003#ready-is-the-guests-check-in` |
| A served file found wrong is never framed, and nothing of an app is sent to it | Before a registration's first frame the element checks the file where it can read the answer; the build effect runs only after the check answered without a finding (`fileChecked`); a finding ends the build, and refuses every later build of the page | the `checkFile` effect and the reducer's `fileChecked` (`src/lib/lifecycle.ts`); `documentFinding` (`src/lib/document-check.ts`) | `test/e2e/served-file-check.spec.ts`; `test/unit/document-check.test.ts`; `test/unit/lifecycle-file-check.test.ts` | [design 03](design/03-served-document.md#the-check-of-the-file) |

### Resource limits

<!-- describes: budgets:channels sig:31a2 -->

| Property | Mechanism | Chokepoint | Enforced by | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| Strict and worker mode: a looping guest never holds the host page's thread, and the host can stop it | Guest code runs in a worker; `terminate()` ends the environment, but cannot run during a stall of the view on the host page's thread, nor before the reports already queued are processed; `watchdogTimeout` (opt-in) ends a guest that stops answering, and `workerExecutionTimeout` one whose `execute()` overruns its deadline; the bootstrap answers the probes, and guest code cannot answer for it | `startWatchdog` (`src/lib/watchdog.ts`); `_startWatchdog` (`src/host.ts`) | `src/lib/watchdog.test.ts`; `test/e2e/watchdog.spec.ts`; `test/e2e/worker-timeout.spec.ts` | `ADR-003#strict-mode-bounds-execution-on-every-engine`, [S6](archive/backlog/BACKLOG-done.md#s6) |
| Strict: a view that stops answering ends the sandbox | The host pings the view always, `VIEW_LIVENESS_TIMEOUT_MS`, host stalls not counted. Where the view has a process apart from the host page's (desktop Chromium), one long operation is no host stall, so a documented stall over about 5 s ends a healthy sandbox; the process is shared by the page's sandboxed frames, so another sandbox's loop or stall does the same ([S79](BACKLOG.md#s79)) | the view watchdog (`src/host.ts`) | `test/e2e/strict.spec.ts` ("A5") | `ADR-005#flow-control-files-clobbering-liveness` |
| Every channel of guest activity is bounded in count, bytes and time | One table of surfaces (the egress table, with the modes that have each) and one of channels (`CHANNEL_BUDGETS`), each naming its constants and what it reaches of the network in sealed mode (nothing from the worker; the host page's policy does not reach the view, so its endpoint hears nothing from it; the URLs the embedder lists in `links`, one tab a click on a marked link); the bootstrap installs exactly the listeners of its rows; logs and calls are counted by the guest and again by the host | `EGRESS`, `CHANNEL_BUDGETS`, `bootstrapListeners` (`src/lib/egress.ts`) | `test/unit/budgets.test.ts`; `test/unit/egress.test.ts`; `test/e2e/egress.spec.ts` (every engine's surfaces against the table, sealed mode's included); `test/unit/sealed-build.test.ts` (the sealed column against the build); `test/e2e/sealed-no-network.spec.ts` (the sealed column on every engine: no request leaves); `test/e2e/sealed-host-policy.spec.ts` (the host page's report endpoint receives nothing from the worker) | [API.md, Budgets](API.md#budgets); [R5:N-1](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-n-1) |
| Strict: the view's cost to the thread it runs on is one stated bound | A long-run share (`VIEW_APPLY_MS_PER_SECOND`), the single-operation bound with the repeated-overrun rule, rates and caps on what the meter cannot see, and a closed list of what is outside | `viewBudget` (`src/lib/in-sandbox-view.ts`) | `test/e2e/view-bound.spec.ts`; `test/unit/view-bound.test.ts`; `test/unit/view-budget.prop.test.ts` | [API.md, The view's cost to the host page](API.md#the-views-cost-to-the-host-page); [S72](archive/backlog/BACKLOG-done.md#s72), [R5:M-2](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-m-2) |
| A config cannot make a budget fail open | One schema decides every option and its cross-field invariants before anything is built; `callLimits` has no off switch (it takes finite numbers ≥ 1), and every call that can be carried fits an empty window | `CONFIG_SCHEMA`, `normaliseConfig` (`src/lib/config-schema.ts`) | `test/unit/config-schema.test.ts`; `test/unit/rate-limit.prop.test.ts` | [R5:L-2](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-l-2) |

**What holds in these rows.** The byte measure counts every field of the snapshot a clone delivers (an array's
`length` included), refuses every kind it does not walk (a `Blob` and a `File` among them: no guest value carries one to
the embedder's code, I7), and the library's own walks of a delivered value follow its own
keys; the uncaught-characters budget counts the `name` and `message` of any object a guest rejects with, whatever its
`Symbol.toStringTag` says. `terminate()` waits for the reports already queued, a queue those budgets bound.

**Open gaps in these rows** (backlogged, not mitigated now: [`OR-2026-10-21-fix-leaks-first`](RULINGS.md#or-2026-10-21-fix-leaks-first)).
- **The view's liveness ping** ends a healthy sandbox on one documented stall on desktop Chromium
  ([S79](BACKLOG.md#s79)); it fails closed.

What holds memory is capped (files, the bridge's about 3 × `maxConcurrent` × `maxBytes`, a bound and not a measurement, the view's document), but no budget counts
memory itself. The values are in [Limits](API.md#limits).

### The invariants of one app per element

Each is one sentence that holds, the rung it stands on (CLAUDE.md: impossible to build, impossible to reach, a check, a
documented limit), and the test that enumerates it. All eighteen are built: each structural test below exists and runs
in the unit suite or on all three engines, unless its row names the engines it runs on. A review of the design is a search for a case where one of them does not
hold, or where its rung is lower than stated. The numbers are stable (the reviews cite them), and the files that hold
the mechanism are [01](design/01-one-element-one-app.md), [02](design/02-what-an-app-hands-over.md),
[03](design/03-served-document.md) and [04](design/04-forms-and-autofill.md).

| # | Invariant | Rung | Where | Structural test |
| :--- | :--- | :--- | :--- | :--- |
| I1 | An element holds at most one app for its whole life | impossible to build through the element's members (a host-page script that writes the element's internal fields is the page's own code, [01](design/01-one-element-one-app.md#what-leaves-the-element)): no member binds a second, and the check that the element has no app and the storing of the validated values are one step, with no code of the embedder's between them | [01](design/01-one-element-one-app.md) | `APP_SURFACE` (`src/lib/app-surface.ts`): every member of the element in the API report is classified as binding, acting on the bound app, or neither; exactly one binds. A unit test: a getter of the app that calls `start()` (`test/unit/app-surface.test.ts`, `test/unit/start.test.ts`) |
| I2 | Nothing of an app is stored unless all of it was valid by the rules the host page can decide without parsing guest text | impossible to build: validation returns the values that are stored | [01](design/01-one-element-one-app.md) | `test/unit/start.test.ts` ("every way it throws leaves the element equal to a new one") |
| I3 | A host method is reachable only by the app it was given with, in the document the embedder's `documentUrl` serves | impossible to build on the element; **a documented limit** for the host that answers `documentUrl`, which is trusted with the app ([03](design/03-served-document.md#who-is-trusted-with-the-app)); against a page that frames the host page it rests on the browser keeping a frame in a shadow root out of `window.frames` ([03](design/03-served-document.md#the-shape)) | [01](design/01-one-element-one-app.md) | `APP_SURFACE` (`test/unit/app-surface.test.ts`); the lifecycle model with no input that changes methods (`test/unit/lifecycle-model.test.ts`); `test/e2e/served-view.spec.ts` (a cross-site page that frames the host page finds no frame); `test/unit/document-url.test.ts` (a `<base>` in the host page does not move `documentUrl`) |
| I4 | A commit stores only bytes the embedder was handed, and only while they are still what is pending | impossible to build: a commit takes the write values the library minted, and a value commits only if its entry is its path's current pending entry, by identity | [01](design/01-one-element-one-app.md) | `test/unit/guest-writes.test.ts` ("I4": a guest write, a commit, a `reset()` or a re-insertion after the list each leave the listed value uncommittable) |
| I5 | An event that carries guest data does not bubble: a listener on an ancestor receives it only if it was added for the capture phase | **a documented limit** for capture listeners; by construction for bubbling ones | [01](design/01-one-element-one-app.md#events) | `ELEMENT_EVENTS`: each event that carries guest data has "Does not bubble." (its `guestData` field, `test/unit/element-events.test.ts`) |
| I6 | No text of the guest's reaches a URL the library opens, and an intact view asks for a tab only in the user's click on a listed link | impossible to build for the URL (an index crosses); for the moment, as strong as the view: a view that runs guest script could ask for any listed URL within the browser's 5 seconds of any click | [02](design/02-what-an-app-hands-over.md) | the frame builders (the message has one integer); `test/unit/view-links.test.ts`, `test/unit/links.test.ts`; `test/e2e/links-popup-blocker.spec.ts` (the popup blocker on, Chromium and Firefox; Playwright's WebKit has none) |
| I7 | No `Blob` or `File` from the guest reaches the embedder's code | impossible to build: the measure of a guest value refuses both before anything is handed on | [02](design/02-what-an-app-hands-over.md) | the snapshot measure's enumeration of value kinds (`SNAPSHOT_REFUSED_KINDS`, `test/unit/snapshot-kinds.test.ts`, `test/e2e/guest-blob-refused.spec.ts`) |
| I8 | A guest write's type and its name agree | impossible to build: the type is a function of the path | [02](design/02-what-an-app-hands-over.md) | a unit test over the type table (`FILE_TYPES`, `test/unit/file-types.test.ts`) |
| I9 | A `Blob` the library makes from guest bytes has a type the library chose, and a file the library saves has a name the library chose | impossible to build inside `GuestBytes`, whose `save()` names the file in its own step; **a check** for the embedder, who can still call `bytes()` and type or name the result | [02](design/02-what-an-app-hands-over.md) | `GUEST_IMAGE_TYPES` and bytes of other kinds (SVG, HTML, a polyglot): `test/unit/guest-bytes.test.ts`; the saved names (`invoice.pdf.exe`, `report.html`) on three engines: `test/e2e/guest-bytes.spec.ts` |
| I10 | Every value the public API hands the embedder is classified: the library's, the embedder's, or the guest's | a check, run over the whole API report | [02](design/02-what-an-app-hands-over.md) | `GUEST_VALUES` (`src/lib/guest-values.ts`) against the API report (`test/unit/guest-values.test.ts`) |
| I11 | Guest content never runs with an origin's authority, however the served file is opened | impossible to build, for the file of the package: the only document that could hold that authority runs nothing of the guest's, and the view's `sandbox` attribute is a byte of a static file | [03](design/03-served-document.md) | `test/e2e/served-view.spec.ts` (the twelve ways of opening the shipped file, framed with the flags the element uses) |
| I12 | The served file's text has no input: one text per library version, the same in both builds | impossible to build, for the package's bytes: sealed mode's view bootstrap is the same in both builds, and the file is generated from it. What a server answers is checked where the answer can be read ([03](design/03-served-document.md#the-check-of-the-file)): a check, for honest deployments | [03](design/03-served-document.md) | `test/unit/sealed-document.test.ts` ("I12": both builds emit the same bytes); `test/e2e/served-file-check.spec.ts` (each way a deployment changes the file ends with its reason) |
| I13 | Nothing can relay between the host page and the view | impossible to build, for the file of the package: it has no script that handles a message; the ports go from the host to the view. Against a page that frames the host page, as I3 | [03](design/03-served-document.md) | `test/unit/sealed-document.test.ts` ("I13": a source scan of the file, one script, the guard, with no listener); I3's framing spec |
| I14 | The served file builds the view only where it is framed and opaque | a check, in the file's one script | [03](design/03-served-document.md) | `test/e2e/served-view.spec.ts` (the guarded cases) |
| I15 | A browser that does not enforce what the design assumes ends the sandbox with a reason: the view's gates answer before anything of the guest's is sent, the worker's before any guest code runs, and both before any data of the embedder's is sent | a check of the browser, at start-up only; measured in that form, with a library worker (research 31) | [03](design/03-served-document.md#the-start-up-order) | each gate under the mutant that provokes it, on three engines, in the static file; no call reaches a worker whose gate failed (`STARTUP_GATES`, `test/e2e/startup-gates.spec.ts`, `test/unit/startup-gates.test.ts`) |
| I16 | The guest receives from a form control only what the user entered into that control; which fields of the user's saved data hold a value, never a value, is not a leak ([`OR-2026-11-29-autofill-presence`](RULINGS.md#or-2026-11-29-autofill-presence): the `autofill` row's residual `fieldPresence`) | a model in the view, independent of the browser's rules; **built** | [04](design/04-forms-and-autofill.md) | `test/unit/view-autofill.test.ts`, `test/e2e/view-values.spec.ts`, `test/e2e/view-autofill-state.spec.ts` |
| I17 | The app argument cannot carry a grant | impossible to build, for that argument: the app and the embedder's grants are two arguments, each read by its own schema, and the app's schema refuses a key that is a grant. A grant is whatever the embedder passes as the second | [01](design/01-one-element-one-app.md#startapp-grants) | `CONFIG_SCHEMA`: every option, the ones no longer accepted included, is classified as the app's or the embedder's, and the two types are derived from it (`test/unit/config-schema.test.ts`, `test/unit/start.test.ts`) |
| I18 | No policy but the file's own sends a report that carries guest text: a policy that refuses one of the check's canaries ends the build, and under one that does not, the view makes no load of the guest's choosing | two checks. At start-up, in the view before anything of the guest's is sent and in the worker before the guest's entry runs: per directive of the file's policy (`POLICY_DIRECTIVES`) a load the policy admits and one it refuses, so it sees a policy that lets the view's bootstrap run and treats either differently; it does not see a `form-action` header, one that names the canaries' own host (research 31), or one with `object-src` alone (the check makes no object, which is loaded only while it is rendered). Behind it, the renderer's rules that keep a guest-chosen font, media, frame, object or form target from existing. The check of the file names the headers where it can read the answer | [03](design/03-served-document.md#the-policies-in-force) | `POLICY_DIRECTIVES` against the `<meta>`'s text: every directive has its admitted canary, its refused canary, or the reason it has none; each kind of load the view makes (`VIEW_LOAD_KINDS`) under a header on the file, enforced and report-only: a named termination and no report that carries guest text; a guest font, media, frame, object and form under each of the five directives the renderer's rules close: no report that carries guest text; on three engines (`POLICY_CANARIES`, `test/e2e/policy-check.spec.ts`, `test/unit/policy-check.test.ts`) |

## Availability

**The availability rule** ([`OR-2026-10-20-availability`](RULINGS.md#or-2026-10-20-availability); the procedure is
[CONTRIBUTING](../CONTRIBUTING.md#availability-findings-owner-2026-10-20)): a finding whose only effect is that the guest
slows the host page is documented, not mitigated further, when its cost is bounded and the embedder can end it
(`terminate()`, or removing the element); it is at most medium, and its fix is the bound, stated in API.md and in the
cost column of its channel in [Budgets](API.md#budgets). A host page that can never regain control, a stall bounded by
nothing the library states, the library's own limits ending a healthy sandbox, and a flood that breaks a security
property are not availability findings, and are fixed as any other.

**The fix-batch rule ([`OR-2026-10-21-fix-leaks-first`](RULINGS.md#or-2026-10-21-fix-leaks-first)).** In the S74 review board's fix batches, a finding that leaks data is fixed;
every denial-of-service or availability finding, including a budget that fails open with only an availability effect,
is backlogged. Backlogged is not mitigated and not downgraded: the gaps that remain are listed under [Resource limits](#resource-limits).
The board's scope is sealed mode, the default ([`OR-2026-10-24-board-scope`](RULINGS.md#or-2026-10-24-board-scope); [above](#assets-and-parties)): a data finding that reaches only strict mode's
network options does not count against a clean pass.

**Where the view runs.** Firefox, WebKit and Safari, Android WebView and Chromium's headless shell run the strict view on
the host page's thread ([research 16](research/16_view_isolation/README.md)); there no budget of the library's removes
the view's cost, and the bound is what is promised. Desktop Chromium (127 and later) runs it in a process apart from the
host page's, but not in one of its own: the sandboxed frames of the page can share a process, so one sandbox's work (a
cooperative guest's loop, another view's documented stall) can stall another sandbox's view and end it through its
liveness ping ([S79](BACKLOG.md#s79)).

**The residual costs that are documented**, each ended by `terminate()` or by removing the element:

| Cost | Bound | Where it is stated |
| :--- | :--- | :--- |
| The view's operations and loads, where it shares the host page's thread | The long-run share, the single-operation rule, the rates and caps | [API.md (a) to (c)](API.md#the-views-cost-to-the-host-page) |
| What runs without the view acting: CSS animations and transitions while `allowAnimations` is `true` (an opt-in), animated images, indeterminate `<progress>`, autoplaying media, `:hover` restyles, relayout after decodes and font swaps | the caps on what the view holds; the default `allowAnimations: false` removes animations and transitions | [API.md (d)](API.md#d-outside-the-bound) |
| The documented single-operation stalls (CSS filters, bidirectional text, large selectors, a large textarea's first value): at most medium | Bounded by the caps on the document (what the view can hold); the first stall past `VIEW_MAX_OPERATION_MS` in a `VIEW_OVERRUN_WINDOW_MS` is allowed, the second ends the sandbox, except on desktop Chromium, where the view's liveness ping ends the sandbox at the first stall that lasts over about 5 s ([S79](BACKLOG.md#s79)). Where the view shares the host page's thread, `terminate()` cannot run during one: the embedder regains control when the stall ends | [API.md (b) and (d)](API.md#b-the-single-operation-bound), [(d) Outside the bound](API.md#d-outside-the-bound) |
| Firefox's reports of the worker's unhandled rejections, made on the host page's thread whether cancelled or not | `UNCAUGHT_PER_SECOND` and `UNCAUGHT_CHARACTERS_PER_SECOND`, past which the sandbox ends; one report is made before anything can end it | [Budgets](API.md#budgets), `src/lib/egress.ts` |
| Memory | not bounded; the caps bound what is held, not what it costs | [API.md (d)](API.md#d-outside-the-bound) |

The relay worker that would move the guest's floods off the host page, and make the guest-realm budgets independent of
the prelude's integrity, is designed and deferred ([S69](BACKLOG.md#s69), [research 19](research/19_relay_worker/README.md)).
Cooperative mode is outside the rule: where its frame shares the host page's thread (WebKit always, Chromium in some
environments), one guest loop freezes the host page and no watchdog can stop it. It is for cooperative content.

**An engine's defect outside the rule.** On WebKit's GStreamer ports (WPE, WebKitGTK), two media elements that load bytes
that are not media at the same time can deadlock the page's process, and the host page with it, since the view shares
it: nothing the embedder calls ends it, which is exception 1 of the rule (high on those ports, availability only). A
sealed app reaches it with two of its own files, strict mode's `origins.media` with any two responses. The library
states it as the browser's own bug and does not mitigate it; Safari's media stack is another and is not measured
([S109](BACKLOG.md#s109), the engine ledger's [`media-load-deadlock`](#engine-media-load-deadlock)).

## Out of scope, and what the embedder must do

**Out of scope.**
- **The browser's own bugs**: the sandbox flags, the opaque origin and CSP are the browser's to enforce. Where an engine
  is known to miss one, the library removes the API instead (the worker allowlist) or states the residual.
- **A compromised host page.** The host page owns the element (its shadow root is open), its ports, its configuration
  and its exposed methods. A script injected into the host page has all of that; protecting the host page is its own
  policy's job.
- **Side channels**: Spectre-class reads, timing (the worker keeps `performance` and timers), and CSS-based probing of the
  view's own content within the policy. Isolation from the host page is by origin; against a Spectre-class reader it
  holds only where the browser runs the sandbox in a process apart from the host page's (desktop Chromium's
  sandboxed-frame isolation, for the view and its worker). That process can be shared with the page's other sandboxed
  frames (other sandboxes' views, guest frames and bridge frames, and the bodies their fetches carry), so it does not
  separate one sandbox from another ([S79](BACKLOG.md#s79)).
- **Browser extensions**, which can read and change any frame. What one writes into a field of the view reaches a
  strict or sealed guest only as the `autofill` row says: from the field the user is in, while they are in it (on Firefox that includes a test tool's `fill()`). On
  Chromium a page's policy does not govern requests to an installed extension's web-accessible resources (measured in
  [research 34](research/34_non_http_host/README.md)'s fixture, under `connect-src 'none'`), so a strict-mode guest with a
  network option could detect installed extensions; with the library this is not yet measured ([S90](BACKLOG.md#s90)).
- **UI spoofing inside the element's box**, and what the user chooses to do with what the view shows.
- **The user's own undo and redo keys on WebKit** (by default documented, not handled,
  [`OR-2026-12-13-undo-history`](RULINGS.md#or-2026-12-13-undo-history); the `undoHistory` row's residual `userUndo`).
  WebKit keeps one undo history for the page and undoes its newest edit first, so the user's Undo or Redo in the view,
  past their newer edits there, undoes or redoes their typing in the host page's fields and in the page's other frames,
  same-origin or cross-origin, with trusted `historyUndo` and `historyRedo` input events there; Chromium and Firefox keep
  it within the frame ([view-undo-history.spec.ts](../test/e2e/view-undo-history.spec.ts),
  [view-allow-undo.spec.ts](../test/e2e/view-allow-undo.spec.ts)). The guest cannot start it (no document, no edit
  command; the view runs none) and learns nothing of it. Cancelling the keys takes keyboard undo from the user in the
  guest's fields, so it is the embedder's choice: `allowUndo: false` ([`OR-2026-12-18-undo-opt-out`](RULINGS.md#or-2026-12-18-undo-opt-out)),
  for an app that undoes its own way, cancels them in the view; an Undo from the browser's Edit menu or a touch gesture
  stays (the residual `uncancellableUndo`). What to do: [docs/API.md](API.md#warning-undo-history).
- **The user's own keys scrolling the host page** (a stated limit, [`OR-2026-12-06-keys`](RULINGS.md#or-2026-12-06-keys) for a key in a field and [`OR-2026-12-05-focus-navigation`](RULINGS.md#or-2026-12-05-focus-navigation) for Tab and the keys that move focus; the `scrollPosition` row's residual
  `userKeys`; [BD12:EMBEDDER-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-1),
  [BD12:EMBEDDER-3](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-3),
  [BD11:EMBEDDER-1](archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-embedder-1)). With no act of the user's, nothing
  scrolls the host page: in strict and sealed mode every focus goes through the view's focus function, with
  `preventScroll` (the guest's and a label's then revealed inside the view; the user's press focused by the view before
  the browser's default action could focus with a scroll, BD13:EMBEDDER-1); the view focuses no input whose focus an
  engine scrolls whatever it asks (the guest's `set({ focus })` of a date or time input is refused), and the browser's
  form validation never runs ([view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts)). At the user's own key the browser reveals
  through every scrolling ancestor, the host page included, as in any frame: their Tab the control it lands on, and their
  key, edit or composition in a focused field that field's caret. The guest places the field and its caret anywhere in
  its own box (its operations, such as `set({ css })` and `render()`; a `:focus` rule; a rule that moves the caret inside
  an unmoved field, such as a large `padding-top`), so it chooses how far the host page moves, and it needs no knowledge
  of the key to do so. The bound is the element's own box: the reveal brings a point of it into the window (at the
  window's nearest edge on Chromium and Firefox, centred on WebKit), so a control of the host page's beside or after the
  element can come under the user's pointer. A field the guest makes `position: fixed` outside the frame's viewport is
  not in the view's scrolled document, and Firefox and WebKit reveal it by its own offset, past the element's box
  ([`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker), [S111](BACKLOG.md#s111)), as far as the host page scrolls; only the user's act starts it. The library
  does not check a key against where the field is, since a caret's
  place inside a native text control cannot be read. What to do: [docs/API.md](API.md#warning-keys-scroll). Cooperative mode's
  guest document is the guest's own, and its script's `focus()` scrolls the host page as any frame's does.
- **The user's act on a guest's control that the engine reveals whatever the view asks** (a stated limit,
  [`OR-2026-12-12-unpreventable-reveal`](RULINGS.md#or-2026-12-12-unpreventable-reveal); the `scrollPosition` row's
  residual `unpreventableReveal`;
  [BD13:EMBEDDER-1](archive/reviews/BOARD-PASS-13-2026-12-12.md#bd13-embedder-1)). The view focuses the user's press
  itself, without a scroll, before the browser's default action, and that holds for every element and input type it
  renders on every engine but three reveals no call of the view can prevent: on Chromium, a press on a `date`, `month`,
  `week`, `time` or `datetime-local` input, whose field Chromium focuses with a scroll whatever `preventScroll` says, and
  a click, double click or held press on a customizable select (`appearance: base-select` on the select and its
  `::picker(select)`), whose picker scrolls its selected option into view; on Firefox, the user's drop of a drag of the
  guest's own text into a field, which focuses the field and reveals the caret of the insertion. The guest keeps those
  controls. It places them anywhere (a rule on `:focus`, `:focus-within`, `:has(:focus)` or `:active`, the picker's
  position), so it chooses how far the host page moves. For a control in the view's scrolled document the bound is the
  user's keys': the reveal brings a point of the element's box into the window (measured 2026-12-12: 1010 px at a click on
  a date input on Chromium 159 and at a drop on Firefox 159, with a rule that moves the control 1290 px in a 1400 px
  element). A picker, in the top layer, and a field the guest makes `position: fixed`, which Firefox's drop reveals, are
  outside that document: the engine reveals them by their own offset, past the element's box, and the library sets no
  bound but the host page's own scroll range (a picker fixed at `top: 6000px` moved the host page 5749 px on Chromium;
  [`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker), [S111](BACKLOG.md#s111)). Only the user's act starts it: the guest's own focus of a date or time input is
  refused (`VIEW_FOCUS_SCROLLS`), a label's activation clicks one without focusing it, and no operation of the guest's
  opens a picker ([view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts) holds every cell). The embedder's
  measures are in [docs/API.md](API.md#warning-acts-scroll).
- **A shift of the host page's layout by `autoResize`** (a stated limit of that opt-in, [`OR-2026-12-05-autoresize-layout`](RULINGS.md#or-2026-12-05-autoresize-layout);
  [BD12:EMBEDDER-5](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-5),
  [BD11:OPEN-1](archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-open-1),
  [BD10:EGRESS-1](archive/reviews/BOARD-PASS-10-2026-11-30.md#bd10-egress-1)). With `autoResize` the guest decides the
  element's height, so it moves what the host page lays out after and beside the element. Moving the host page's content
  outside the box is not spoofing inside it, and the option stays off by default; the library offers no control of its
  own for expanding. Two protections reduce the shift, and neither prevents it. The height never decreases within one
  environment: after the first size, a report lower than the height written is not a change
  ([auto-resize.ts](../src/lib/auto-resize.ts), [auto-resize.spec.ts](../test/e2e/auto-resize.spec.ts)), so a shrink
  cannot move the host page's content after the element up under the pointer, whatever the guest knows of the pointer (it
  learns where the pointer rests from a `wheel` event before WebKit tells the host page of `pointerenter`:
  [`wheel-under-resting-pointer`](#engine-wheel-under-resting-pointer)), and in a layout where a taller element covers its
  former box a pointer over the sandbox stays over it. A growth is held while the user's pointer is over the element,
  during a press that began there (a touch's too in sealed and strict mode, whose view holds it) and for
  `AUTO_RESIZE_POINTER_QUIET_MS` after the pointer left. The hold does not stop a growth timed to it: a guest that
  observes the pointer leave can grow just after the hold, and a user who rests longer than the hold before clicking is
  not protected (the guest moves a control beside the element under their click). A growth the hold does not hold
  because the host page heard of the pointer late (WebKit's wheel scroll) or saw no touch (cooperative mode's touch press,
  Chromium and WebKit) can move the element itself in a layout where a taller element does not cover its former box (a
  multi-column or wrapping container), and a guest that grows blindly, at the rate the auto-size limits allow, can make a
  click near the element land on another control. What to do: [docs/API.md](API.md#warning-auto-resize).
- **The host window as the sandbox's frame sees it** (the `hostWindow` row; [`OR-2026-12-05-host-window-box`](RULINGS.md#or-2026-12-05-host-window-box);
  [BD12:EMBEDDER-2](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-2),
  [BD12:EMBEDDER-4](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-4)). Which part of the sandbox's own box is
  inside the window is the frame's own knowledge, as it is any frame's (an `IntersectionObserver`, rendering): a guest can
  read it back as layout, by an image with `loading="lazy"` that loads, or an element with `content-visibility: auto` that
  is laid out, when the host page scrolls near it. It carries nothing of the host page's content, and is no leak.
  Engines differ in which of the two they act on ([`host-window-lazy-rendering`](#engine-host-window-lazy-rendering)).
- **A guest's cursor image drawn across the element's edge** (the `cursorImage` row; documented;
  [BD12:EMBEDDER-6](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-embedder-6)). A guest can set a registered image as the
  `cursor` over its box, through a registered stylesheet it links (a `<style>`, a style attribute and `set({ css })` keep no image). Firefox draws it over the host page where it crosses the element's edge; Chromium and WebKit
  (GTK) show an image cursor only while it lies wholly inside the frame
  ([`custom-cursor-image`](#engine-custom-cursor-image)). The bound: the pointer is inside the element and the image is at
  most 128 × 128 px (256 px images are refused on all three engines), so its pixels reach at most 128 px outside the
  element's box; the click lands in the sandbox, never on the host page. Safari on macOS and Windows builds are not
  measured. The bound is the cursor's alone. What to do: [docs/API.md](API.md#warning-pointer-and-window).
- **What the browser draws for a guest's control past the element's edge** ([`OR-2026-12-12-control-past-edge`](RULINGS.md#or-2026-12-12-control-past-edge): documented, not handled;
  [BD13:EMBEDDER-2](archive/reviews/BOARD-PASS-13-2026-12-12.md#bd13-embedder-2)). A `title` tooltip is drawn on hover
  alone, with the guest's text (Firefox: up to 503 px past the box); a `<select>`'s drop-down after the user's click
  (Chromium 303 px, WebKit 260 px past the box); an `<input list>`'s suggestions after a click (Chromium the window's
  height, Firefox 224 px). Measured headed, 2026-12-12, Chromium 159, Firefox 159, WebKit 27.2. A click on a drop-down
  lands in the sandbox; a tooltip asks for no click, so its text can tell the user to click a control of the host page.
  A modal `<dialog>` makes the element inert, so none of these can be drawn or opened while it is shown. What to do:
  [API.md](API.md#warning-modal-prompts).
- **A frame of another site on your page that cooperates with the guest** ([`OR-2026-12-01-cooperating-frame`](RULINGS.md#or-2026-12-01-cooperating-frame);
  [BD11:EGRESS-2](archive/reviews/BOARD-PASS-11-2026-12-01.md#bd11-egress-2)). What the guest changes of your page's layout, every other
  frame of the page can observe. With `autoResize` the element's height moves what follows it, and a frame laid out after
  the element reads its own displacement (an `IntersectionObserver`) and can send it to its own server: a guest that
  encodes data as heights reaches that frame's site without a request of its own. The height never decreases within one
  environment, so one environment carries what its growth to `AUTO_RESIZE_MAX_HEIGHT` can encode, at the rate the
  auto-size limits allow (measured on Chromium, Firefox and WebKit on 2026-12-01 with heights that rose and fell, 14
  bytes in about 8 s; with growth alone it is not measured). Timing is a second such channel, with or without
  `autoResize`. So a page that hands a sealed app data that must not leave shows no frame of a site it does not trust.
- **Denial of service by the embedder's own configuration**: a host method of the grants that does heavy work per call, a
  generous `callLimits` or `fetchBridge`.

**What the embedder must configure or do.**
- **Sealed mode (the default): serve the file, and keep policy headers off it.** Serve the package's
  `sealed-document.html` unchanged at `documentUrl`, as `text/html`, with no `Content-Security-Policy`,
  `Content-Security-Policy-Report-Only` or `X-Frame-Options` header and no `frame-ancestors`, whatever its sources (a
  site-wide header reaches the file too: leave its path out). The page's policy admits `documentUrl` in `frame-src` and
  `connect-src`; its other directives do not reach the view. Whoever answers `documentUrl` is trusted with the app. For a
  file on another origin, list those headers in `Access-Control-Expose-Headers` so that the check of the file can read
  them; otherwise the view's policy check ends the build under a policy header, and `X-Frame-Options` or
  `frame-ancestors` end it with `documentSilent` ([Registering the element](API.md#registering-the-element)).
- **In strict mode the host page's policy** narrows the sandbox's (a `srcdoc` frame inherits it). It must allow the view bootstrap's
  hash (`viewScriptHash()`) and `worker-src blob:`, or the build ends with a reason that names the host page's policy;
  and the wrapper style (or the frame is 150 px high) and, with `allowAnimations: false`, the animation stylesheet (or
  the view drops the guest's stylesheets), each with a warning ([Host page policy](API.md#host-page-policy)). The fetch
  bridge's frame runs the same bootstrap under the same hash, so a policy that refuses the view refuses it too.
- **Cooperative and worker mode cost the host page its script policy.** Their inline bootstrap needs `'unsafe-inline'` in
  the host page's `script-src`, which a browser ignores next to a hash or a nonce: the page cannot have a nonce- or
  hash-based `script-src` and run these modes; it allows inline script everywhere instead, which removes its own defence
  against an injected `<script>`. Prefer strict mode, whose hash sits beside the page's own.
- **Trusted Types**: a `trusted-types` directive must name the policy `web-sandbox`; `execute()` and the guest's `eval`
  are refused under `require-trusted-types-for 'script'`, and in cooperative mode the guest inherits the requirement. A
  browser without Trusted Types applies this only from `hostContentSecurityPolicy`
  ([API.md](API.md#trusted-types-without-the-browser)).
- **Cross-Origin-Embedder-Policy `require-corp`**: in sealed mode Chromium frames the served file (the element's frame is `credentialless`); Firefox and WebKit refuse the frame of a served file whose response does not opt in (Firefox under `credentialless` too), and the build ends with `documentSilent` (the `coep` row; [Host page policy](API.md#host-page-policy)). Strict mode runs on every engine measured on 2026-11-14; an engine that applies a CORP check to the view's `blob:` worker refuses it, and the strict build then fails. On WebKit the guest's `blob:` worker then reads as cross-origin isolated (in sealed mode, under a `require-corp` on the served file's response): strict, sealed and worker mode's guest has no second agent and no `crossOriginIsolated`, and no route of the library carries shared memory; with `scriptUnsafe` it can learn that the header is sent, by posting a shared memory on a channel of its own (a fact of the deployment, not data). Cooperative mode's guest document starts workers of its own, which read isolated there and can share memory with one another ([BD12:REALM-1](archive/reviews/BOARD-PASS-12-2026-12-04.md#bd12-realm-1)).
- **Every string a guest can set is attacker text**: a log line's `args`, a violation's `blockedURI` and `sourceFile`, a
  `fetch` record's `url` (it can be `javascript:`), the path of a guest's write, which also chose its type (`fileswritten`'s `detail.paths`,
  `listGuestWrites()`, and of a committed one in `listFiles()`; a valid path holds `'`, `(`, `;`, `=` and more, so it can end
  a single-quoted attribute), a write's bytes as text (`content.text()`), the result of `call()`, the message of a call rejected by a guest handler, and the arguments
  of a host method you grant ([the whole list](API.md#guest-chosen-text), from the registry of guest values). The library
  validates and clamps its size and shape, not its content. Show it with `textContent`; never pass it to an HTML, URL (a
  link `href`), `eval`, template or `console` format-string sink, or the guest's text runs with the host page's authority.
  Do not forward it to a network sink, an error reporter or analytics (`fetch`, `navigator.sendBeacon`) as if it were the
  page's own event: a sink the app's author can read makes what you forward a channel from the app to them, and a reporter
  of your own stores the text an attacker chose, with the library's `console.warn` lines that quote some of it (a refused
  write's path, an embedder method's engine message, the paths and URLs in the notes about an app's stylesheets;
  [API.md](API.md#guest-text-in-the-console)). The exposed methods are not the app's only way to the host
  page: its log lines, violation details, guest writes and auto-resize height arrive there too, and are the app's data.
- **Exposed methods are the attack surface** the embedder adds: validate every argument, copy objects with spread, never
  `Object.assign` or `for…in` ([S25](BACKLOG.md#s25)), and throw only errors whose message the guest may see.
- **Opt-ins widen the model**: `scriptUnsafe` (`execute()` and `eval` in the guest's realm;
  `WebAssembly` in the worker; strings the host page's policy checks, and reports with its text to the guest and with
  the string to the page's endpoint; refused in sealed mode), `unsafeCapabilities` (popups, modals, downloads, forms, presentation, pointer lock, fullscreen), `fetchBridge`
  (requests made from an opaque origin: the target sees `Origin: null` and no credentials, so it must not treat `null` as
  trusted, [API.md, `fetchBridge`](API.md#fetchbridge)), `origins` (each listed origin receives whatever the
  guest sends it, with no cookie in strict mode), `allowAutoplay`. Not every one warns: `scriptUnsafe` warns once per
  element and each `unsafeCapabilities` entry once; `origins` and `fetchBridge.allow` warn only for an entry they drop,
  a loopback, private or link-local host they keep, or (`fetchBridge.allow`) the host page's own origin; enabling
  `fetchBridge` or `allowAutoplay` warns nothing.
- **Cooperative mode**: check `event.source` in the host page's own `message` listeners, and do not target named frames
  or windows on a page that embeds sandboxes ([S36](BACKLOG.md#s36), [S44](BACKLOG.md#s44)).
- **A same-site origin** listed in `origins` (on the host page's site: the site of the page's own origin, of its
  top-level URL when it is the top-level document, and of every page that frames it, where a site is a host and every
  host that shares its last two labels; an address, `localhost` or a single label only itself) is dropped in every
  mode, with a warning once per kind (`limitHostReach`, `src/lib/config-schema.ts`; `hostSiteOrigins`, `onHostSite`,
  `src/lib/host-site.ts`). The page's own origin is `self.origin` of the element's realm, and nothing of the page's
  cookie jar is read, so neither a same-origin `srcdoc` or `about:blank` host document nor a page that wraps
  `document.cookie` changes the answer. Under a public suffix of several labels (`github.io`, `co.uk`) the rule also
  refuses other sites, which the warning says. Where one of those origins is opaque (a sandboxed host document, or one
  under a sandboxed page) or cannot be read (a page of another origin above the host page, on an engine without
  `location.ancestorOrigins`), the site is undecided, and every entry a cookie-carrying request of the mode can reach is
  dropped too, with a warning that says why; strict mode has no such request ([by engine](#host-site-by-engine)). A WebSocket handshake in cooperative or worker mode, or in cooperative mode a load of the
  guest's markup or CSS, to an origin on the site can carry the host site's cookies in some engines, which the
  [table below](#cookies-by-engine) lists (`fetch()`, `XMLHttpRequest` and every request of strict mode carry none). Reach an API that knows the user,
  or a site the rule refuses, with `fetchBridge`, which
  sends no credentials in any engine. A loopback, private or link-local origin (in `origins` and in `fetchBridge.allow`) is kept,
  with a warning, only when the host page is itself on one, and dropped, with a warning, otherwise: the engines differ on
  whether a page of the public web may reach the user's own machine or network.

### Engine differences that change a guarantee

Every difference between Chromium, Firefox and WebKit that the library or its tests still observe is a row of one
ledger (`ENGINE_DIFFERENCES`, `src/lib/engine-ledger.ts`): what differs, what each engine does, why it stays, and the
specs that pin it. A difference the library can make uniform is made uniform and leaves the ledger. The rest stay for
the reason in the row: a process model, a feature one engine lacks, a platform behaviour no policy reaches, or a limit of
the test tooling. Each branch of a spec on the engine cites its row (`// ledger: <id>`), and
`test/unit/engine-ledger.test.ts` fails on a branch that does not, so a new difference cannot enter silently.

<!-- generated:begin engine-ledger -->
| Row | What differs | Chromium | Firefox | WebKit | Why it stays | Specs |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| <a id="engine-view-thread"></a>`view-thread` | Where the strict view runs, so whether a view stall stalls the host page | Its own process on the desktop (127+); the host page's thread in the headless shell and on Android | The host page's thread | The host page's thread | The browser's process model. Isolation cannot be emulated; the bound on the view's cost (docs/API.md) is stated for every engine, and availability, not isolation, is what it promises | [view-bound.spec.ts](../test/e2e/view-bound.spec.ts) |
| <a id="engine-cooperative-thread"></a>`cooperative-thread` | Whether a cooperative frame shares the host page's thread | Its own process in some environments, the host's thread in others | Not fixed: the suite measures it per run | The host page's thread | Browser policy, not the page's to set. A cooperative guest loop can freeze the host page where it shares the thread; strict mode, whose guest code runs in a worker, is the answer | [watchdog.spec.ts](../test/e2e/watchdog.spec.ts) |
| <a id="engine-firefox-rejection-reports"></a>`firefox-rejection-reports` | Who pays for a worker's unhandled rejections and uncaught errors | Nothing once the worker cancels them | Reports every rejection on the host page's thread, cancelled or not | Nothing once the worker cancels them | Firefox reports before anything in the worker can stop it. The uncaught budget (`UNCAUGHT_PER_SECOND`, `UNCAUGHT_CHARACTERS_PER_SECOND`) ends the sandbox instead | [error-cost-and-queued-calls.spec.ts](../test/e2e/error-cost-and-queued-calls.spec.ts) |
| <a id="engine-webkit-muted-errors"></a>`webkit-muted-errors` | The text of an uncaught error of a revoked script or of code compiled from a string | The error and its text, in the worker and in cooperative mode | The error and its text, in the worker and in cooperative mode | `Script error.` in cooperative mode's inline scripts and in worker mode's worker; strict mode's view relays the real text and counts its characters in the uncaught budget | WebKit mutes errors whose script it cannot resolve to the document's origin. Worker mode has no view to count in, and cooperative mode no API; the line is the browser's | [relay-and-rpc-budgets.spec.ts](../test/e2e/relay-and-rpc-budgets.spec.ts), [error-cost-and-queued-calls.spec.ts](../test/e2e/error-cost-and-queued-calls.spec.ts), [uncaught-event-reads.spec.ts](../test/e2e/uncaught-event-reads.spec.ts) |
| <a id="engine-worker-violation-reports"></a>`worker-violation-reports` | `securitypolicyviolation` reports raised inside a worker (`source: 'logic'`) for `importScripts` or a module `import()` in worker mode (strict and sealed mode's build refuses an entry that calls `import()`, and their worker has no `importScripts`; a refused `fetch()`, `XMLHttpRequest` or `WebSocket` is the request gate's own report on every engine) | Raises the refusal in the worker (`script-src-elem`) | The refusal reaches the creating document (in strict and sealed mode, the view's report) | Raises the refusal in the worker (`script-src-elem`), as Chromium | Each engine reports a refused worker import its own way (Chromium and WebKit in the worker, Firefox to the creating document). Reports from the guest's realm are claims, and the refusal itself is the same on every engine | [violations.spec.ts](../test/e2e/violations.spec.ts), [worker-security.spec.ts](../test/e2e/worker-security.spec.ts), [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-reporting-api-delivery"></a>`reporting-api-delivery` | Whether a host page's `report-to` endpoint (`Reporting-Endpoints`) receives its policy's reports in the e2e harness | None arrived, not even the host page's own, within 180 s (headless; measured) | None: the Reporting API is off, so a page with `report-to` alone receives nothing | Delivered as `csp-violation` reports, the host page's own within seconds | A limit of the harness (Chromium) and an engine's default (Firefox); `report-uri` is delivered on every engine. The library's guarantee does not depend on it: the guest's worker reaches no refusing check of the host page's policy, so no endpoint of it has anything to receive (INHERITED_CONTEXT.cspReporting); the spec asserts it on `report-uri` on every engine, and on `report-to` where a report arrives | [sealed-host-policy.spec.ts](../test/e2e/sealed-host-policy.spec.ts) |
| <a id="engine-reporting-opaque-origin"></a>`reporting-opaque-origin` | Whether an opaque-origin (sandboxed) document and its worker file reports (deprecation reports with the guest's own line and column, CSS deprecations the guest triggers through the CSSOM) under `Reporting-Endpoints`, `Report-To`, `NEL`, `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy`, `Permissions-Policy-Report-Only`, `Document-Policy-Report-Only` or `Integrity-Policy-Report-Only` on the served file's response | Queues none for the sealed view or its worker (DevTools protocol, `Network.enableReportingApi`), while a top-level page under the same header, doing the same acts, queues a deprecation report; delivery to an endpoint was never observed in the e2e harness, even from that page, so the evidence is the queue (Chromium 159) | Raises none, for the view or its worker, and a top-level page raises none either (Firefox 159) | Raises none, for the view or its worker, and a top-level page raises none either (WebKit 27.2) | The browser's Reporting API files a document's reports only for a document with an origin to report for; the sealed view and its worker are opaque-origin, so a header on the served file that names an endpoint has nothing to receive. The check of the file does not refuse these headers (design 03, "The check of the file"), so this row is the fact their safety rests on. The spec asserts it at the endpoint on every engine and at the queue on Chromium, where its control page queues | [served-file-reporting.spec.ts](../test/e2e/served-file-reporting.spec.ts) |
| <a id="engine-entry-parse-detail"></a>`entry-parse-detail` | The guest line for a strict entry that does not parse (the reason, the host line and the state are the same on every engine) | `Uncaught SyntaxError: <the engine's message>` | `Uncaught the entry did not parse (this browser gives no detail)`: its error event carries no message, and the library tells the unparsed entry from a refused worker with a one-statement probe worker and states the placeholder | `Uncaught the entry did not parse (this browser gives no detail)`, as Firefox | Firefox and WebKit give a worker's syntax error no message or line. The library cannot recover what the engine withholds; the message of an engine that gives one is the guest's error text, relayed as a guest line, and no line or column is part of the API on any engine | [strict.spec.ts](../test/e2e/strict.spec.ts) |
| <a id="engine-worker-global-set"></a>`worker-global-set` | Which of the allowlisted globals (`WORKER_GLOBALS`) and navigator members (`WORKER_NAVIGATOR_MEMBERS`) the guest worker has: a name an engine does not offer is not there (worker and strict mode alike; `SharedArrayBuffer`, on no allowlist (ONE_AGENT_ABSENT), and strict mode's missing `importScripts` and secure-context-only names, `SECURE_CONTEXT_ONLY`, are the same on every engine) | Lacks `InternalError`, `onoffline`, `ononline`, and, because its opaque-origin worker is not a secure context, `CryptoKey`, `SubtleCrypto`, `Lock`, `LockManager`, the WebCodecs coders and image decoder (`AudioDecoder`, `AudioEncoder`, `VideoDecoder`, `VideoEncoder`, `ImageDecoder`, `ImageTrack`, `ImageTrackList`) and the navigator's `deviceMemory`, `globalPrivacyControl`, `locks`, `gpu` (worker mode; strict mode's worker keeps no secure-context-only name on any engine) | Lacks `SecurityPolicyViolationEvent`, `QuotaExceededError`, `WebGLObject` and the navigator's `deviceMemory`, `gpu` | Lacks `InternalError`, `onlanguagechange`, `scheduler`, `Scheduler`, `TaskController`, `TaskSignal`, `TaskPriorityChangeEvent`, `WebGLObject` and the navigator's `deviceMemory`, `globalPrivacyControl`, `gpu` | Which APIs an engine ships (and, for secure-context-only ones, whether it counts a `blob:` worker of an opaque origin as secure). The library only deletes names off the allowlist, so an absent name is absent and none is added; no name that can make a request or open a channel differs (the four request makers are present on every engine, `importScripts` in worker mode) | [worker-globals-and-termination.spec.ts](../test/e2e/worker-globals-and-termination.spec.ts) |
| <a id="engine-view-report-delivery"></a>`view-report-delivery` | Whether a refusal of the view's (a registered file's `blob:` load, on a page whose policy refuses `blob:`: the `cspReporting` residual) reaches the page's report endpoint | Reports it to the page's endpoint, naming `blob` | Reports it to the page's endpoint, naming `blob` | Raises the violation in the view and sends the page's endpoint nothing from it (it reports the host page's own) | Whether an engine delivers a report from an opaque `srcdoc` frame. Documented residual: every report names only `blob` as blocked, and the guest hears none. The guest's styles are no part of it on any engine: the view applies them through the CSSOM, which no `style-src` checks (docs/research/25_cssom_styles) | [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts) |
| <a id="engine-worker-eventsource-fontface"></a>`worker-eventsource-fontface` | A worker the guest makes in cooperative mode: its `EventSource` and `FontFace` against the policy | Refused by the policy | Refused by the policy | Refused by the policy | A worker the guest makes is a realm the library never reaches; the library's own worker allowlist leaves both out, and every engine's worker policy checks refuse them | [worker-globals-and-termination.spec.ts](../test/e2e/worker-globals-and-termination.spec.ts) |
| <a id="engine-webassembly-unsafe-eval"></a>`webassembly-unsafe-eval` | WebAssembly under a policy without `'unsafe-eval'` or `'wasm-unsafe-eval'` | Compiling is refused; nothing runs | Compiling is refused; nothing runs | Compiles, but every instantiation is refused; nothing runs | WebKit checks the policy when it instantiates, not when it compiles (research 24). The library deletes `WebAssembly` from the worker unless `scriptUnsafe`, which keeps WebKit's compiler away from guest bytes and hides the compile-only difference | [strict-entry-scope-and-links.spec.ts](../test/e2e/strict-entry-scope-and-links.spec.ts) |
| <a id="engine-coep-require-corp"></a>`coep-require-corp` | A host page with `Cross-Origin-Embedder-Policy` (`require-corp` or `credentialless`) without COOP, which does not make it cross-origin isolated | Strict mode runs. Sealed mode runs under either value: the element's frame is credentialless, so the served file is framed without opting in | Strict mode runs. Sealed mode ends with `documentSilent` under either value: the frame of a served file whose response does not opt in is refused | Strict mode runs. Sealed mode ends with `documentSilent` under `require-corp`, as Firefox's; under `credentialless` it runs. | Whether an engine applies the page's embedder policy to a frame the element made credentialless, and to a `blob:` worker made by an opaque-origin document (none refuses the worker). No API reads a page's COEP, so the library cannot decide before the build: a refused frame ends it with the named reason. Which header on the served file makes Firefox and WebKit frame it is not measured with the library (ADR-010) | [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [directive-matrix.ts](../test/e2e/directive-matrix.ts) |
| <a id="engine-worker-coep-isolation"></a>`worker-coep-isolation` | Whether a `blob:` worker reads `crossOriginIsolated` true, and shares memory with another agent, under its document's `Cross-Origin-Embedder-Policy: require-corp` when neither that document nor the host page is isolated (the served file's header in sealed mode, the host page's in the other modes) | It reads false, has no `SharedArrayBuffer`, and a shared memory cannot be posted (`DataCloneError`). The guest's smallest `performance.now()` step is 0.1 ms in strict, sealed and worker mode, with the header and without it (measured 2026-12-11, Chromium 159, Playwright 1.65.1) | It reads false, has no `SharedArrayBuffer`, and a shared memory cannot be posted (`DataCloneError`). The guest's smallest `performance.now()` step is 1 ms in strict, sealed and worker mode, with the header and without it (measured 2026-12-11, Firefox 159, Playwright 1.65.1) | It reads true, with or without `Cross-Origin-Opener-Policy` beside the header (false under `credentialless`): it has no `SharedArrayBuffer` global and `performance.now()` keeps its 1 ms step (the guest's smallest step is 1 ms in strict, sealed and worker mode, with the header and without it; measured 2026-12-11, WebKit 27.2, Playwright 1.65.1), but a shared memory (WebAssembly's) posts to its document, to another worker and on its own `MessageChannel`, and is shared. Strict, sealed and worker mode run, their guest with no `crossOriginIsolated`, `Worker` or `SharedWorker`; with `scriptUnsafe` a guest learns that the header is sent by posting a shared memory on a channel of its own, which succeeds here alone. Cooperative mode runs, as on the other engines, and the workers its guest document starts read isolated and share memory with one another | Which realms an engine isolates is the browser's, and the page and the guest's document read not isolated, so the element's check of the page cannot see it. Shared memory harms only where another agent touches it: strict, sealed and worker mode run the guest's code in one agent by construction (worker-globals.ts, ONE_AGENT_ABSENT), and no route out of it carries shared memory, whatever the clone does (the row `shared-memory-view-clone`; BD12:REALM-1). Cooperative mode's guest document starts workers of its own, as docs/API.md states | [worker-isolation.spec.ts](../test/e2e/worker-isolation.spec.ts) |
| <a id="engine-coop-coep-isolation"></a>`coop-coep-isolation` | Which COOP and COEP pairs make the host page cross-origin isolated, which the library refuses on every engine | COOP `same-origin` isolates the page with `require-corp` or `credentialless` | Isolates the page with `require-corp` or `credentialless` | Isolates it with `require-corp` only; with `credentialless` the page is not isolated and the sandbox runs | Which pairs isolate a page is the browser's. The library reads the page's isolation by its powers (`crossOriginIsolated`, or a `SharedArrayBuffer` constructor: the row `nested-isolation-flag`), so the outcome follows the page's isolation, never the engine | [directive-matrix.ts](../test/e2e/directive-matrix.ts) |
| <a id="engine-nested-isolation-flag"></a>`nested-isolation-flag` | What a page reads of its own isolation, and which powers it has, when it is a cross-site frame that sends COEP `require-corp` and CORP `cross-origin` inside a page that is cross-origin isolated (COOP `same-origin`, COEP `require-corp`), with no `allow="cross-origin-isolated"`; and what a sandboxed `srcdoc` frame of it reads | The frame reads `crossOriginIsolated` false, has no `SharedArrayBuffer`, and its smallest `performance.now()` step is 0.1 ms, as its sandboxed frame's: no power (with `allow="cross-origin-isolated"` it reads true, with `SharedArrayBuffer` and a 5 µs step). Every mode is ready, its guest with no `SharedArrayBuffer` and a 0.1 ms step; a page that hid its own flag and constructor is ready too, its frames having no power (measured 2026-12-12, Chromium 159, Playwright 1.65.1) | The frame and its sandboxed frame read `crossOriginIsolated` true, with `SharedArrayBuffer` and a 0.02 ms step, as an isolated top page does: the element refuses the page by the flag (measured 2026-12-12, Firefox 159, Playwright 1.65.1, with a page that reports through the platform page's console: Playwright's Firefox does not reach a cross-origin frame of an isolated page, so the spec skips its two isolated cases there, and an isolated top page's refusal is test/e2e/realistic-host.spec.ts's) | The frame and its sandboxed `srcdoc` frame read `crossOriginIsolated` false, yet have `SharedArrayBuffer` (it constructs) and a 0.02 ms step, against 1 ms in a page that is not isolated: the flag says no while the powers are granted. The element refuses the page by its `SharedArrayBuffer`, and a page that hid its own is refused by its frames' check (measured 2026-12-12, WebKit 27.2, Playwright 1.65.1) | Which frames of an isolated page an engine isolates is the browser's, and WebKit's flag does not say it. The library checks the powers, not the flag alone: a realm that reads `crossOriginIsolated === true` or offers a `SharedArrayBuffer` constructor is refused (environment-check.ts, `holdsIsolationPowers`), in the host page before any frame and in each frame's own realm, so the outcome follows the powers on every engine | [nested-isolation.spec.ts](../test/e2e/nested-isolation.spec.ts) |
| <a id="engine-ancestor-origins"></a>`ancestor-origins` | `location.ancestorOrigins` in a cooperative guest | Lists the host origin | Lists `null` for the wrapper and for the host page: the host origin is not shown | Lists the host origin | The page cannot set it, and a no-referrer policy does not mask it. A documented limit of cooperative mode, whose list is frozen (S44) | [host-url.spec.ts](../test/e2e/host-url.spec.ts), [realistic-host.spec.ts](../test/e2e/realistic-host.spec.ts) |
| <a id="engine-referrer-of-nested-frame"></a>`referrer-of-nested-frame` | The referrer of a frame the guest makes (cooperative) | Empty | Empty | The host page's URL without its fragment | WebKit takes a navigation's referrer from the first non-`srcdoc` document up the tree, with no check for the opaque origin between. No document or attribute the library controls changes that (S17, S18) | [host-url.spec.ts](../test/e2e/host-url.spec.ts) |
| <a id="engine-referrer-on-requests"></a>`referrer-on-requests` | The referrer on a request of the sandbox, and on the host page's own cross-site `unsafe-url` request | None from the sandbox (an opaque origin has no referrer); the host page's own request carries the full URL | The host origin on image requests where the policy in force allows a referrer; the host page's own request carries the origin | As Firefox | How each engine treats an opaque-origin referrer. A guest can ask for a referrer per request or with its own `<meta>`, and no document can stop that | [host-url.spec.ts](../test/e2e/host-url.spec.ts) |
| <a id="engine-popup-opener"></a>`popup-opener` | A popup opened with `allow-popups` (cooperative) | `window.open()` returns `null` and the popup opens without an opener | `window.open()` returns the window; the opener is kept | `window.open()` returns the window; the opener is kept | Chromium's credentialless frames force `noopener`. A patch of the realm would be bypassable from a frame the guest makes | [capability-presets.spec.ts](../test/e2e/capability-presets.spec.ts) |
| <a id="engine-trusted-types"></a>`trusted-types` | A host page's Trusted Types requirement | Applied: the build ends when the page's `trusted-types` list omits `web-sandbox`, and `execute()` is refused | Applied, as Chromium (159). Firefox 146 had no Trusted Types: nothing is applied unless `hostContentSecurityPolicy` gives the policy, from which the library refuses as the others do | Applied, as Chromium | Firefox 146 had no Trusted Types and 159 has them. `hostContentSecurityPolicy` lets the library decide the same way where the browser cannot; a browser that has Trusted Types is governed by its own | [host-policy.spec.ts](../test/e2e/host-policy.spec.ts), [trusted-types-uniform.spec.ts](../test/e2e/trusted-types-uniform.spec.ts) |
| <a id="engine-cookies"></a>`cookies` | Cookies sent with a request of the sandbox that cannot be stripped (a WebSocket handshake in cooperative and worker mode; in cooperative mode a load of markup or CSS) to a listed origin on the host page's site (and on another site) | none to the host page's site (the table below) | SameSite=None (none with Total Cookie Protection, Firefox's default) to the host page's site (the table below) | SameSite=None, Lax and Strict to the host page's site (the table below) | Only Chromium honours `credentialless` on the wrapper frame. A same-site entry of `origins` is dropped in every mode, where the host page's site is that of its origin, its top-level URL and every page that frames it (the engines decide a request's site from different ones), and where it cannot be decided (an opaque or unreadable origin among them) every entry a request of COOKIE_CARRIERS reaches in the mode is dropped (`test/e2e/host-site-layouts.spec.ts`); `fetchBridge` sends no cookie on any engine, and neither do `fetch()`, `XMLHttpRequest` and every request of strict mode, whose view loads without credentials and whose worker opens no WebSocket (made uniform: `test/e2e/view-credentials.spec.ts`, `test/e2e/request-gate.spec.ts`) | [cookies.spec.ts](../test/e2e/cookies.spec.ts), [request-gate.spec.ts](../test/e2e/request-gate.spec.ts), [view-credentials.spec.ts](../test/e2e/view-credentials.spec.ts), [host-site-layouts.spec.ts](../test/e2e/host-site-layouts.spec.ts) |
| <a id="engine-connect-src"></a>`connect-src` | What the host page's `connect-src` sources admit in a sandbox document | a `'self'` source does not admit an origin it does not name; a host without a scheme: yes, not with a port; `wss://h` does not admit `https://h` | a `'self'` source does not admit an origin it does not name; a host without a scheme: yes; `wss://h` does not admit `https://h` | a `'self'` source does not admit an origin it does not name; a host without a scheme: no; `wss://h` also admits `https://h` | The engines read some sources differently. The library applies the page's policy as `hostContentSecurityPolicy` gives it to `origins.connect` and `fetchBridge.allow` itself, and lists a `wss://` entry only beside its `https://` twin, so with the policy given the outcome is one on every engine; without the option both lists are dropped, on every engine. With `false` (the page sends no policy) the library narrows nothing: a policy the page does send is then applied by each engine as this row says | [connect-uniform.spec.ts](../test/e2e/connect-uniform.spec.ts) |
| <a id="engine-secure-cookie-over-http"></a>`secure-cookie-over-http` | A `Secure` cookie sent to the test suite's plain-http listener (the suite, not the library) | Sent | Sent | Stored but not sent to an http origin | WebKit refuses a Secure cookie over http; a production host page is https. The suite expects what the engine sends | [realistic-host.spec.ts](../test/e2e/realistic-host.spec.ts) |
| <a id="engine-shared-memory-view-clone"></a>`shared-memory-view-clone` | A shared `WebAssembly.Memory`, or a typed array over its `SharedArrayBuffer`, in a call or a result, on a page that is not cross-origin isolated, and in a worker under its document's `Cross-Origin-Embedder-Policy: require-corp` | Structured clone refuses it, in both: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, with the clone's refusal | Structured clone refuses it, in both: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, with the clone's refusal | On the page, structured clone refuses it, as on Chromium and Firefox. In the worker (the row `worker-coep-isolation`) the clone shares it, and the library's measure refuses it by its kind: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, `… an unsupported value: WebAssembly.Memory` (or `SharedArrayBuffer`), and a log line's argument becomes `[unsupported value: …]` | Each engine's structured clone of shared memory. The library does not rely on it: the measure refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind (structured-size.ts, SNAPSHOT_REFUSED_KINDS) before anything is posted, at each send of the guest's and each arrival at the host's (BD12:REALM-1), so no engine shares memory with the other side; and no engine sends bytes the view does not show (an engine that copies the shared buffer into a plain `ArrayBuffer` sends the view's own bytes, as for any view): the broker's snapshot carries each view's own bytes only (rpc.ts, compactViews) | [rpc-what-crosses.spec.ts](../test/e2e/rpc-what-crosses.spec.ts), [worker-isolation.spec.ts](../test/e2e/worker-isolation.spec.ts) |
| <a id="engine-unresolved-import-events"></a>`unresolved-import-events` | A stylesheet `@import` or a `srcset` that cannot resolve: the events, and what the CSSOM shows | The link fires `error`; the import rule's sheet is unreadable (`SecurityError`); the `<img>` fires `error` | The link fires `load`; the sheet is empty; the `<img>` fires no event | The link fires `error`; the rule has no sheet; the `<img>` fires `error` | Each engine's own handling of a URL that cannot resolve. Nothing loads and nothing is requested on any of them | [files.spec.ts](../test/e2e/files.spec.ts) |
| <a id="engine-import-scripts-mime"></a>`import-scripts-mime` | `importScripts` of a registered file whose type is not JavaScript (worker mode) | Runs it | Refuses it (`NetworkError`) | Refuses it (`NetworkError`) | Chromium skips the HTML spec's MIME check for classic worker imports. The file is the embedder's, so the guest gains nothing | [inert-files-and-smil.spec.ts](../test/e2e/inert-files-and-smil.spec.ts), [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-module-worker-opaque-blob"></a>`module-worker-opaque-blob` | A module worker the guest starts from a `blob:` URL it made (cooperative) | Refused, with a bare error event and no policy violation | Starts | Starts | Chromium refuses a module worker whose `blob:` URL was made in an opaque-origin document, under any policy. The default policy's `worker-src` is not the cause | [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-import-map-later"></a>`import-map-later` | A second import map in a guest document | Honoured | Ignored: only the first map counts, and none once a module script was prepared | Honoured | Firefox 159 honours one import map per document | [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-blob-module-literal-key"></a>`blob-module-literal-key` | A relative specifier inside a `blob:` module, against the guest's own literal import-map keys | `TypeError` | Resolves through the key | Resolves through the key | How each engine resolves a specifier against a `blob:` base URL. Nothing outside the guest's own map is reached | [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-cross-origin-worker-errors"></a>`cross-origin-worker-errors` | How a refused cross-origin worker URL, or `importScripts` of one, reports | `new Worker()` throws `SecurityError`; `importScripts` fails with `NetworkError` | `new Worker()` fires `error`; `importScripts` throws `SecurityError` | `new Worker()` fires `error`; `importScripts` fails with `NetworkError` | Each engine's own exception type. The load is refused on all three | [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-blob-mime-checks"></a>`blob-mime-checks` | MIME checks on `blob:` stylesheets and classic scripts the guest loads | A `text/plain` stylesheet fires `load` but is not applied; a classic script of type `image/png` runs | A `text/plain` stylesheet fires `error`; a classic script of type `image/png` runs | A `text/plain` stylesheet fires `error`; a classic script of type `image/png` is refused | Each engine's own MIME checks for `blob:` loads. The policy refuses these loads by default; the difference shows only when an embedder admits them | [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-refused-navigation-history"></a>`refused-navigation-history` | A frame navigation the wrapper's policy refuses (cooperative) | Commits an error page: one history entry, and the frame holds `chrome-error://` | No history entry | No history entry | Chromium's error page for a blocked frame navigation. The guest document is gone on every engine that commits one | [worker-globals-and-termination.spec.ts](../test/e2e/worker-globals-and-termination.spec.ts), [blob-delivery.spec.ts](../test/e2e/blob-delivery.spec.ts) |
| <a id="engine-nested-frame-history"></a>`nested-frame-history` | `history.back()` from a frame the guest makes (cooperative) | Does not traverse the tab's history | Traverses it | Traverses it | Each browser's rules for session history of nested frames. One of cooperative mode's documented limits (S44) | [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts) |
| <a id="engine-modifier-click-links"></a>`modifier-click-links` | A modifier click or Enter on a guest link or form (cooperative, without `allow-popups`), a user's own or one the guest's script synthesizes | A user's own: opens a new tab at the guest's URL, and submits a form in a new tab past `form-action 'none'` with `allow-forms`. A synthesized one: opens none | A user's own: opens a new tab after a user click; no form submission. A synthesized one: opens the link within a user's transient activation (after any click in the guest) | Opens none | How each browser treats a user's gesture in a sandboxed frame; no policy governs the new tab. Strict mode renders inert links | [relay-and-rpc-budgets.spec.ts](../test/e2e/relay-and-rpc-budgets.spec.ts), [worker-globals-and-termination.spec.ts](../test/e2e/worker-globals-and-termination.spec.ts) |
| <a id="engine-meta-refresh-termination"></a>`meta-refresh-termination` | How a guest's `<meta http-equiv=refresh>` ends the sandbox (cooperative) | A second announcement from the new document | The frame refreshes to a document without a bootstrap, so no second announcement: the watchdog ends it | A second announcement from the new document | Firefox refreshes the frame to a document the bootstrap never ran in. The sandbox ends on every engine; only the reason differs | [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts) |
| <a id="engine-keepalive-fetch"></a>`keepalive-fetch` | `fetch` with `keepalive` from a frame the guest makes (cooperative) past `connect-src` | Refused by `connect-src` | Refused by `connect-src` | Refused by `connect-src` | The guest realm's own `fetch` is gated and refuses `keepalive` on every engine; a frame the guest makes has the platform's `fetch`, whose keepalive request every engine checks against `connect-src` | [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts) |
| <a id="engine-preconnect"></a>`preconnect` | `<link rel=preconnect>` to an origin the policy blocks (cooperative) | No connection | No connection | Opens a connection; no request is sent | WebKit's preconnect does not consult `connect-src`; a connection carries no data of the guest's | [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts) |
| <a id="engine-focus-and-clipboard"></a>`focus-and-clipboard` | Guest focus and the clipboard (cooperative) | The host page keeps focus, so the keystrokes go to the host page; `writeText()` is refused; `execCommand('copy')` works after a click | Focus moves to the guest's element and the keystrokes reach the guest; `writeText()` works after a click; `execCommand('copy')` works after a click | The host page keeps focus, so the keystrokes go to the host page; `writeText()` works after a click; `execCommand('copy')` is refused after a click | Each browser's focus and user-activation rules for an opaque-origin frame. Residuals of cooperative mode (S36) | [guest-realm-hardening.spec.ts](../test/e2e/guest-realm-hardening.spec.ts), [strict-entry-scope-and-links.spec.ts](../test/e2e/strict-entry-scope-and-links.spec.ts) |
| <a id="engine-redirect-refusal-outcome"></a>`redirect-refusal-outcome` | A synchronous `XMLHttpRequest` in a worker (strict and worker mode) to a listed origin that redirects to one the policy does not list | `send()` throws a `NetworkError` | `send()` returns with `status` 0 and no exception (a document's, in cooperative mode, throws a `NetworkError`) | `send()` throws a `NetworkError` | Each engine's network-error path for a synchronous request. The gate sees the first URL, which it admits; the browser's policy refuses the redirect on every engine, so nothing reaches the unlisted origin, and an asynchronous XHR, a `fetch` and the view's loads end the same way on all three | [redirect-refusal.spec.ts](../test/e2e/redirect-refusal.spec.ts) |
| <a id="engine-ping-attribute"></a>`ping-attribute` | `<a ping>` in the guest document | Sends the ping to an allowed origin; a blocked one is a `connect-src` violation | Pings are off by default: nothing is sent, nothing is refused | As Chromium | Firefox's `browser.send_pings` is off. Nothing leaves in any engine to an origin the policy blocks | [hard-security.spec.ts](../test/e2e/hard-security.spec.ts) |
| <a id="engine-discarded-directives-console"></a>`discarded-directives-console` | The console line for a CSP directive the browser discards | Prints one for each discarded directive (the suite's positive control) | None | None | Diagnostics only. The library's policies contain no discarded directive, which the spec shows on Chromium | [guard-rails.spec.ts](../test/e2e/guard-rails.spec.ts) |
| <a id="engine-form-submit-event"></a>`form-submit-event` | A `submit` event on a form in a frame without `allow-forms` | None | None | Dispatched, though no submission starts | A WebKit platform behaviour; the flag stays dropped and nothing is submitted | [allow-forms-and-view-writes.spec.ts](../test/e2e/allow-forms-and-view-writes.spec.ts) |
| <a id="engine-policy-canary-host"></a>`policy-canary-host` | A policy on the served file's response whose source names the policy check's canaries' reserved host (`*.canary.invalid`) | Admits the canaries: the check sees nothing, and the build is ready | Admits the canaries: the check sees nothing, and the build is ready | Refuses them: the header's own violation comes beside the file's, and the check ends the build | The engines' matching of a host source in an opaque document (research 31, Q6). Where the check sees nothing, the renderer's rules keep every load of the guest's from existing, so no report carries guest text on any engine (design 03, "What is left unseen") | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-string-code-header"></a>`string-code-header` | A policy header on the served file that refuses code from strings alone (a `script-src` without `'unsafe-eval'` that admits everything else the view loads), enforced or report-only | The view hears the header's refusal of the start-up gate's `new Function('')`: the start ends (`viewCsp`, `viewCspReportOnly`) | As on Chromium | The start is ready: the engine files that refusal under the file's document, so the view hears no event of the header's policy. The endpoint receives the gate's own report, one a start, with no guest text; a guest's reach for 22 compilers of a string (the spec's list) adds none and runs no string | Which document an engine files a refusal of code from strings under is the engine's (`opaque-reports` is the same engine's way of reporting them). The check reads the events its document hears (`POLICY_DIRECTIVES`, the `script-src` row's `unseen`); the file's own `<meta>` refuses code from strings as well (the `stringCode` gate), so the header can add a report of the refusal and no string of the guest's runs | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-opaque-reports"></a>`opaque-reports` | Reports of a policy on the served file's response for the refusals of its opaque view | Sent to the policy's endpoint | Sent to the policy's endpoint | Not sent: WebKit sends no report from an opaque document but the refusals of code from strings, filed under the file's URL | A WebKit platform behaviour (research 31, Q3); the violations are raised in the view on every engine, which is what the policy check reads | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-form-control-parts"></a>`form-control-parts` | The style an engine computes for a form control's user-agent parts (`::file-selector-button`, the range thumb) | The file button's part | The file button's and the range thumb's parts | None: the suite compares the element's pixels in time instead | Which parts an engine exposes to the CSSOM. The still stylesheet covers them all; the host page's ticks are the evidence on every engine | [view-switches.spec.ts](../test/e2e/view-switches.spec.ts) |
| <a id="engine-focus-during-removal"></a>`focus-during-removal` | The host window's `focus` event while a frame is being removed | Not fired inside the removal | Fired inside the removal: the teardown is re-entered | Not fired inside the removal | Event timing of the engine. Teardown is re-entrancy-safe either way (the spec asserts the nested build stood) | [teardown-reentry.spec.ts](../test/e2e/teardown-reentry.spec.ts) |
| <a id="engine-structured-stack-traces"></a>`structured-stack-traces` | Whether the engine consults `Error.prepareStackTrace`, a global guest code sets, and hands it `CallSite`s whose `getFunction()` is a function on the stack | Consults it (V8): a `CallSite` gives every sloppy-mode function on the stack, and none of a strict-mode frame or below it | Does not consult it: `new Error().stack` stays a string | Does not consult it: `new Error().stack` stays a string | The engine's API. Every source the library generates for a sandbox realm is strict-mode code (`STRICT_DIRECTIVE`, BD5:CHL-3), so on V8 too guest code finds only its own functions there | [strict.spec.ts](../test/e2e/strict.spec.ts) |
| <a id="engine-view-frame-access"></a>`view-frame-access` | How the suite reads the strict view's frames (the suite, not the library) | Through the DevTools protocol: the view may be out of process, which Playwright links unreliably; the accessibility role is checked from HTML-AAM facts | Playwright's frame API and `getByRole` | Playwright's frame API and `getByRole` | A tooling limit. The observable behaviour asserted is the same on all three | [strict-view.ts](../test/e2e/strict-view.ts), [inert-files-and-smil.spec.ts](../test/e2e/inert-files-and-smil.spec.ts), [strict-entry-scope-and-links.spec.ts](../test/e2e/strict-entry-scope-and-links.spec.ts), [worker-port-and-view-cost.spec.ts](../test/e2e/worker-port-and-view-cost.spec.ts) |
| <a id="engine-view-allowed-features"></a>`view-allowed-features` | Which permissions-policy features the strict view's document allows, as a list a test can read, and a user's gesture for picture-in-picture | Lists them (`document.featurePolicy.allowedFeatures()`): the features whose default allowlist is `*`, picture-in-picture among them; the DevTools protocol gives an evaluation a user's gesture | Exposes no list (`document.featurePolicy` is absent) | Exposes no list (`document.featurePolicy` is absent) | The platform's. The one feature a sealed guest's markup reaches, picture-in-picture, is taken away on every engine by construction (RENDER_FORCED_ATTRIBUTES), which the spec checks on all three; the list is classified where an engine exposes it (SEALED_REACH, VIEW_FEATURES) | [view-permissions.spec.ts](../test/e2e/view-permissions.spec.ts) |
| <a id="engine-service-worker-control"></a>`service-worker-control` | Whether the suite's Service Worker controls the harness page (the suite, not the library) | Controls it | Playwright's Firefox: it never controls the harness, so the positive control shows nothing | Controls it | A tooling limit; the spec records it as an annotation where it applies | [fetch-bridge-isolation.spec.ts](../test/e2e/fetch-bridge-isolation.spec.ts) |
| <a id="engine-popup-blocker"></a>`popup-blocker` | Whether a spec can switch the browser's popup blocker on (the suite, not the library) | On in the full build (`channel: 'chromium'`) launched without Playwright's `--disable-popup-blocking`; the headless shell, Playwright's default, has none | On with `dom.disable_open_during_load` (Playwright's preferences switch it off) | Playwright's builds have none: a `window.open` with no gesture opens a tab (research 30) | A tooling limit. The spec of `links` with the blocker on launches Chromium and Firefox with it and skips WebKit; test/e2e/links.spec.ts holds on all three engines that the host page calls `window.open` only for the user's click on a marked link. Safari's blocker is not measured | [links-popup-blocker.spec.ts](../test/e2e/links-popup-blocker.spec.ts) |
| <a id="engine-hidden-page"></a>`hidden-page` | How a spec puts a page in the background, a tab the user left (the suite, not the library) | A page Playwright drives stays `visible` (its focus emulation counts as a capturer of the page, and each page is a window of its own): the page is a tab of Chrome itself in its new headless mode, driven over the DevTools protocol, and hidden by activating a second tab; there Chrome puts off a media element's load until the page is shown | A page Playwright drives stays `visible` when a second page of its context is brought to the front (CI, 2026-11-28): the spec skips, and a hidden page is not measured | As on Firefox | A tooling limit. The library's policy check waits for no load whose start the page governs (policy-check.ts, ADMITTED_LOADS), so a sandbox started in a hidden page is ready on any engine that starts a fetch of a text track there | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-track-preload"></a>`track-preload` | A preload link of a text track (`<link rel=preload as=track>`), the policy check's `media-src` canaries | Fetched as it is inserted and checked against `media-src`: a `blob:` URL the `<meta>` admits loads, a canary's URL raises the `<meta>`'s violation | Not fetched: the admitted link fires `error` under the `<meta>`, which admits it, and the refused one raises no violation | As on Chromium (the refused link also fires `error`, before its violation) | Browser support for `as=track` preloads (Firefox 159 fetches none). The check makes both canaries as preload links, which need no media element, and only the admitted link's `error` makes them again as a `<track>` of an `<audio>`: on Firefox in every start, on Chromium and WebKit only where another policy refused the link, whose violation the check reads as every other (policy-check.ts, ADMITTED_LOADS) | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-track-frame-memory"></a>`track-frame-memory` | The memory of a frame that held a `<track>` whose mode was not `disabled`, once the frame is gone | Not measured: the policy check makes no `<track>` here in a healthy start (`track-preload`) | Not measured; the policy check still makes three such tracks a start here (`track-preload`), and 200 loaded starts are ready (part 4) | Kept, about 11 MB a plain frame (2026-11-28), whether the track loaded or was refused, its mode set back to `disabled` and its elements removed before the frame or not; a frame whose track stayed `disabled` keeps under 1 MB. A media control is kept one by one, not once a view (2026-11-28, five views of each, removed): 300 `<audio controls>` a view +932 MB in all (about 0.6 MB a control), 300 `<video controls>` +368 MB (about 0.25 MB a control), one `<audio controls>` about 12 MB a view; removing the sandbox frees none of it, so the embedder cannot end it. With three tracks a start, the policy check grew the host page's web process until it stopped answering near 200 starts (about 10 GB) | WebKit 27.2 (WPE): the engine's, not the page's to free. The policy check makes no `<track>` where the preload link of a track is fetched (`track-preload`), so on WebKit a healthy start makes none; a guest's own `<track>` keeps its frame's memory the same way, and each media control in its view keeps its own (S96), which the library does not mitigate | [policy-check.spec.ts](../test/e2e/policy-check.spec.ts) |
| <a id="engine-media-load-deadlock"></a>`media-load-deadlock` | Two media elements of one page that load bytes that are not media at the same time | The page keeps answering: 60 of 60 plain pages (2026-12-05) | As on Chromium: 60 of 60 | The page's process can stop answering for good, and the host page with it, since the view shares it: 27 of 240 plain pages that held an `<audio>` and a `<video>` whose `blob:` sources were an HTML document (2026-12-05, four browsers at once; 1 of 30 with one browser), none of 140 that held one such element, none of 60 with `preload="none"` on both. The main thread waits in GStreamer's `gst_pad_pause_task` for a pad's stream lock, which a `typefind` thread holds while it waits for bytes; nothing the embedder calls ends it | WebKit 27.2 (WPE) on GStreamer 1.24.2: the engine's media stack, which no code of a page reaches; Safari's is another and is not measured. The library does not mitigate it (S109). A spec whose media elements name bytes that are not media gives them `preload="none"`: the engine then builds no pipeline over them, and the view mints their URLs all the same | [strict-renderer.spec.ts](../test/e2e/strict-renderer.spec.ts) |
| <a id="engine-touch-on-the-view"></a>`touch-on-the-view` | Whether the host page hears a touch on a sandbox's frame, which `autoResize`'s pointer hold reads | No pointer event of the touch reaches the element; the guest's frame gets the press, and the tap's click is hit-tested at its end, so content moved under the finger during the press takes it (measured 2026-11-30) | `pointerover` and `pointerenter` (`pointerType` touch) on the element at the touch, and its `pointerleave` only at a later touch elsewhere | No pointer event of the touch reaches the element | The engines' routing of a touch to a frame of another origin. Made uniform where it matters: the host page's hold follows no touch, and in sealed and strict mode the view, which forwards every press to the guest, holds its height reports while a press that began in it lasts (auto-resize.ts, in-sandbox-view.ts). Cooperative mode's touch press stays unheld on Chromium and WebKit for a growth (documented); a shrink is no change in any mode, since the height never decreases within one environment (auto-resize.ts, BD11:OPEN-1). The suite holds a touch down through Chromium's DevTools protocol: Playwright has no touch held down on Firefox or WebKit | [auto-resize.spec.ts](../test/e2e/auto-resize.spec.ts) |
| <a id="engine-wheel-under-resting-pointer"></a>`wheel-under-resting-pointer` | When the host page hears `pointerenter`, and the guest a `wheel` event, as a wheel scroll brings a sandbox's frame under a pointer that does not move (`autoResize`'s pointer hold reads the first) | `pointerenter` during the scroll; the guest gets the next `wheel` event, with the pointer's coordinates | `pointerenter` 60 to 110 ms after the scroll stopped; the guest gets no `wheel` event of that gesture | `pointerenter` 110 to 214 ms after the scroll stopped; the guest gets the next `wheel` event, with the pointer's coordinates, before it (BD11:OPEN-1, measured 2026-12-01) | The engines' order of hover updates after a scroll. Made harmless for a shrink: the auto height never decreases within one environment, so no report moves the host page's content up under the pointer, whatever the host page has heard (auto-resize.ts). What stays: a growth WebKit's late `pointerenter` does not hold, which can move the element itself only in a layout where a taller element does not cover its former box | [auto-resize.spec.ts](../test/e2e/auto-resize.spec.ts) |
| <a id="engine-primary-selection-paste"></a>`primary-selection-paste` | Whether a middle-click pastes Linux's PRIMARY selection (what the user last selected, on any page) into the control under the pointer | `pointerdown` and `auxclick` of button 1, then a cancelable `paste` and `beforeinput` (`insertFromPaste`), and `input` (Chromium 159, Linux); a middle button pressed while another is down raises no `pointerdown` (a `pointermove` and `mousedown` of button 1), and released after the other no `auxclick` (`pointerup` and `mouseup` of button 1), before the same `paste` | The same events as Chromium for a middle-click (Firefox 159, Linux); an `auxclick` of button 1 in every order of a chord | Pastes nothing, into the view or a control of the host page (WebKit 27.2, WPE) | The platform's selection model, which only X11 and Wayland builds have. Made uniform in the view: the user's latest act is read from the button state of every pointer and mouse event (VIEW_BUTTON_EVENTS), and any button but the primary and the secondary one admits no insertion (VIEW_INSERTIONS, BD10:EMBEDDER-1), whatever events the engine raises around it, so no engine pastes the selection into a control of the view, by a middle-click or a chord, where the view hears the press; on a guest's media controls it hears none (the row `media-primary-paste`); WebKit is the control of an engine without the path | [view-insertions.spec.ts](../test/e2e/view-insertions.spec.ts) |
| <a id="engine-media-primary-paste"></a>`media-primary-paste` | Whether a middle click on the controls of a guest's `<video controls>` or `<audio controls>` pastes Linux's PRIMARY selection into the guest's field, when the guest re-renders the pressed player and refocuses the field between the press and the release | The player's controls raise no press or release of the middle button to the view's document, and the re-rendered player no `auxclick`: the release pastes the PRIMARY selection into the field the guest refocused, and the guest's worker reads it | Nothing is pasted into the field, the player re-rendered and the field refocused or not | Nothing is pasted into the field, the player re-rendered and the field refocused or not | The engines' media controls, which keep the press to themselves, and the platform's selection model. Documented, not handled (OR-2026-12-18-media-primary-paste): the residual `mediaPrimaryPaste` of the `insertion` row of INHERITED_CONTEXT (BD15:EMBEDDER-2, BD15:EMBEDDER-1). Each lever alone (the re-render, the refocus) and the same play on a `div` paste nothing on every engine | [view-media-primary-paste.spec.ts](../test/e2e/view-media-primary-paste.spec.ts) |
| <a id="engine-autoplay-activation"></a>`autoplay-activation` | Whether, with `allowAutoplay: true`, a guest's audible `<video autoplay>` starts before and after the user's click or key on the host page, and whether the guest's CSS reads it back (`:playing`) | An audible `<video autoplay>` does not start, before or after the user's act on the host page (the frame has no `autoplay` delegated); a rule of the guest's on `:has(:playing)` did not lay out by a playing (muted) video | An audible `<video autoplay>` starts once the host page has the user's activation (their click or key on it), at the guest's next autoplay attempt, and not before; a rule of the guest's on `:has(:playing)` lays out by it, which the guest reads back | An audible `<video autoplay>` starts at once, with or without the user's act (Playwright's WebKit enforces no autoplay rule; Safari is not measured); a rule of the guest's on `:has(:playing)` lays out by it, which the guest reads back | The engines' autoplay rules: Firefox lets a frame's audible media start once the page has the user's activation, whatever the frame's delegation; Chromium needs `autoplay` delegated to the frame, which the view never has. Documented, not handled (OR-2026-12-18-autoplay-activation): on Firefox the guest learns one bit, whether the user has acted on the host page yet, the residual `autoplayActivation` of the `permissionsPolicy` row of INHERITED_CONTEXT (BD15:EGRESS-1) | [view-autoplay-activation.spec.ts](../test/e2e/view-autoplay-activation.spec.ts) |
| <a id="engine-undo-history-scope"></a>`undo-history-scope` | Whose edits the user's undo and redo keys walk in a field of the view: the frame's, or the page's, every frame's edits in one history | The frame's: the user's Undo or Redo in the guest's field walks the view's edits only, never the host page's | The frame's: the user's Undo or Redo in the guest's field walks the view's edits only, never the host page's | The page's: the user's Undo or Redo in the view undoes or redoes the page's newest edit first, whichever field it is in: past their newer edits in the guest's field, their typing in a field of the host page or of the page's other frames, same-origin or not, with trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) there | The engine's editing model. By default documented, not handled (OR-2026-12-13-undo-history): cancelling the keys in the view takes keyboard undo from the user in the guest's fields on every engine, so it is the embedder's option, `allowUndo: false` (OR-2026-12-18-undo-opt-out), for an app that undoes its own way; the guest cannot run the command itself (the `undoHistory` row). Measured with the Linux builds' keys; Safari on macOS and iOS is not measured | [view-undo-history.spec.ts](../test/e2e/view-undo-history.spec.ts), [view-allow-undo.spec.ts](../test/e2e/view-allow-undo.spec.ts), [sealed-reach.spec.ts](../test/e2e/sealed-reach.spec.ts) |
| <a id="engine-drag-into-a-frame"></a>`drag-into-a-frame` | Which drag from outside the view the suite can release over a sandboxed frame | Playwright's mouse drag of the host page reaches no sandboxed frame; the DevTools protocol's `Input.dispatchDragEvent` is an external drag, which no document of the page started, and reaches the view's control | Playwright's mouse drag of the host page's item, link or selection reaches the view's control under the pointer | Playwright's mouse drag reaches no sandboxed frame, and the driver has no external drag: the evidence is the view's cancel of a dispatched `dragover` and `drop` | The drivers' drag-and-drop, not the engines' rule: the view refuses every drag it did not start on every engine (VIEW_INSERTIONS, BD10:EMBEDDER-2), and admits a drop of its own drag, which Firefox reveals through the host page (the row `drop-caret-reveal`); each engine's spec drives the drag its driver has | [view-insertions.spec.ts](../test/e2e/view-insertions.spec.ts) |
| <a id="engine-temporal-input-focus-scroll"></a>`temporal-input-focus-scroll` | Whether a focus of a `date`, `month`, `week`, `time` or `datetime-local` input scrolls it into view whatever `preventScroll` says | It does: the view's `focus({ preventScroll: true })` of one, and the user's press on one after the view's own focus, focus one of its fields with a scroll through every scrolling ancestor, the host page included (1010 px with a `:focus`, `:focus-within` or `:has(:focus)` rule that moves it 1290 px in a 1400 px element, 1020 px with an `:active` one) | It does not: `preventScroll` holds, and the press the view focused first scrolls nothing; `month` and `week` are text fields | It does not: `preventScroll` holds, and the press the view focused first scrolls nothing | Chromium's focus of the input's inner field, which no call of the view's reaches. The view never focuses such an input itself, on every engine alike (VIEW_UNPREVENTABLE_FOCUS_TYPES: the guest's `set({ focus })` is refused, a label's activation clicks without focusing); the user's press on one is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition (OR-2026-12-12-unpreventable-reveal) | [view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts) |
| <a id="engine-drop-caret-reveal"></a>`drop-caret-reveal` | Whether the user's drop of a drag of the view's own text into a field reveals the field's caret through the host page | It does not: a drop into a field that a `:focus` rule of the guest's moved scrolls nothing of the host page | It does: the drop focuses the field and reveals the caret of its insertion through every scrolling ancestor, the host page included, in the same task (1010 px with a `:focus`, `:focus-within` or `:has(:focus)` rule that moves the field 1290 px in a 1400 px element); `month` and `week` inputs are text fields that take the drop | It does not: a drop into a field that a `:focus` rule of the guest's moved scrolls nothing of the host page | Firefox's default action of a drop, which no call of the view's reaches. The view admits a drop of its own drag (VIEW_INSERTIONS, BD10:EMBEDDER-2), and the scroll is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition (OR-2026-12-12-unpreventable-reveal) | [view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts) |
| <a id="engine-picker-option-reveal"></a>`picker-option-reveal` | Whether the opening of a customizable select's picker (`appearance: base-select` on the select and its `::picker(select)`), placed by the guest's CSS below the window, scrolls the host page | It does: the user's click, double click or held press opens the picker in the top layer and focuses its selected option with a scroll into view through every scrolling ancestor, the host page included, by the picker's own offset (a picker fixed at `top: N` moves the host page N − 251 px, 5749 px at 6000, past the element's box); the context menu opens no picker | It does not: Firefox 159 has no customizable select without a flag, and its picker is the browser's own | It does not: the picker opened by the user's press scrolls nothing of the host page | The engine's focus of an option in the top layer, which no call of the view's reaches. The guest keeps the customizable select (OR-2026-12-12-unpreventable-reveal); the scroll is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition, with no bound but the host page's scroll range (OR-2026-12-12-fixed-picker, S111) | [view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts) |
| <a id="engine-fixed-target-reveal"></a>`fixed-target-reveal` | Whether the user's act on a field the guest made `position: fixed` outside the frame's viewport scrolls the host page past the element's box | It does not: the user's Tab to such a field, their key in it and their drop into it scroll nothing of the host page; with an ancestor of `contain: layout` its Tab does, by the field's own offset | It does: their Tab to it, their key in it and their drop of the guest's own text into it reveal it by its own offset (a field at `top: 3000px` in a 1400 px element: about 2660 px at a Tab or a drop, 2310 px at a key) | It does at their Tab and their key, by its own offset (about 2310 px at a Tab, 2660 px at a key, for a field at `top: 3000px`), and not at a drop | A fixed-position field is outside every scroller of the view, so the reveal the engine runs at the user's act moves the host page by the field's offset in the frame's viewport rather than the view's. The scroll is the residuals `userKeys` and `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition, with no bound but the host page's scroll range (OR-2026-12-12-fixed-picker, S111); the guest's own acts scroll nothing | [view-focus-scroll.spec.ts](../test/e2e/view-focus-scroll.spec.ts) |
| <a id="engine-host-window-lazy-rendering"></a>`host-window-lazy-rendering` | Which of the guest's lazily rendered content the view loads or lays out when the host page scrolls near the element's box (an `img` with `loading="lazy"`, an element with `content-visibility: auto`), which a guest reads back as layout | a lazy image did not load in the view; `content-visibility: auto` lays an element out then | a lazy image loads when the host page scrolls near it; `content-visibility: auto` lays an element out then | a lazy image loads when the host page scrolls near it; `content-visibility: auto` lays an element out at once | The engines' rule for what a frame defers, which any frame knows (an `IntersectionObserver`): which part of its own box the window comes near, with nothing of the host page's content. Documented, not handled (OR-2026-12-05-host-window-box; the `hostWindow` row of INHERITED_CONTEXT, BD12:EMBEDDER-2, BD12:EMBEDDER-4) | [sealed-host-window.spec.ts](../test/e2e/sealed-host-window.spec.ts) |
| <a id="engine-custom-cursor-image"></a>`custom-cursor-image` | Whether a guest's custom cursor image is drawn where it crosses the element's edge, over the host page | Shown only while the image lies wholly inside the frame; otherwise the next value of `cursor` (0 px outside the element; measured on a headed X server, 2026-12-04, Chromium 159, Playwright 1.65.1) | Drawn across the edge: with the pointer 40 px inside the corner, 14 703 of a 128 × 128 image's 16 384 px were over the host page; 32 and 64 px images cross it too (measured on a headed X server, 2026-12-04, Firefox 159, Playwright 1.65.1) | As Chromium (WebKit GTK, WebKit 27.2, measured on a headed X server, 2026-12-04); Safari on macOS and the Windows builds are not measured | The engines' drawing of the pointer, which no page policy reaches. Documented, not handled (OR-2026-12-05-cursor-image; the `cursorImage` row of INHERITED_CONTEXT, BD12:EMBEDDER-6): the pointer is inside the element and an image is at most 128 × 128 px (256 px images are refused on all three engines), so its pixels reach at most 128 px outside the element's box, and the click lands in the sandbox. The spec proves what the view admits; the pixels need a headed X server and are in the report | [sealed-host-window.spec.ts](../test/e2e/sealed-host-window.spec.ts) |
| <a id="engine-host-presentation"></a>`host-presentation` | Which of the host page's own presentation state the view's media features follow, which a guest reads back as layout: the host page's colour scheme (`prefers-color-scheme`), its CSS `zoom` (`resolution`) and its fullscreen (`display-mode`) | the view's `prefers-color-scheme` is the user's, whatever the host page's `color-scheme`; the host page's `zoom` on the element or an ancestor scales the view's `resolution`; the view matches `display-mode: fullscreen` while the host page is fullscreen | the view's `prefers-color-scheme` follows the host page's `color-scheme`; the host page's `zoom` leaves the view's `resolution` as it is; the view matches `display-mode: fullscreen` while the host page is fullscreen | the view's `prefers-color-scheme` is the user's, whatever the host page's `color-scheme`; the host page's `zoom` leaves the view's `resolution` as it is; the view does not match `display-mode: fullscreen` while the host page is fullscreen | The engines' evaluation of a frame's media features from the frame's presentation, which the frame inherits from the host page. Documented, not handled (OR-2026-12-13-host-presentation): the residuals `hostColorScheme`, `hostZoom` and `hostFullscreen` of the `hostPresentation` row of INHERITED_CONTEXT | [host-presentation.spec.ts](../test/e2e/host-presentation.spec.ts) |
<!-- generated:end -->

<a id="cookies-by-engine"></a>
**Cookies on a request of the sandbox, by engine**, for the requests [listed below the table](#cookie-carriers)
(`fetch()` and `XMLHttpRequest` carry none on any engine, through the [request gate](#request-gate), and neither does
any request of strict mode; the others cannot be stripped, so a server behind a listed `wss://` origin must check
`Origin`). Every wrapper frame is `credentialless`; the engines that do
not honour it send what the table says (the `origins` warning is written from the same table):

<!-- generated:begin cookie-facts -->
| Engine | To an origin on the host page's site | To an origin on another site | Narrower with | Found by |
| :--- | :--- | :--- | :--- | :--- |
| Chromium (the sandbox's frame is credentialless) | none | none | — | 2026-11-14, Playwright 1.65.1, Chromium 159, test/e2e/cookies.spec.ts: a listener of the same site and one of another, fetch with credentials, a no-cors POST and an image, in every mode; the same requests from a frame without the attribute carry the cookie |
| Firefox | `SameSite=None` | `SameSite=None` | Total Cookie Protection, Firefox's default: none to the host page's site, none to another | 2026-11-14, Playwright 1.65.1's Firefox 159 (cookieBehavior 4): a SameSite=None cookie in every mode, Lax and Strict none. The WebSocket handshake to another site: test/e2e/request-gate.spec.ts, 2026-11-14 |
| WebKit | `SameSite=None, Lax and Strict` | `SameSite=None` | Safari, which blocks third-party cookies (not measured): `SameSite=None, Lax and Strict` to the host page's site, none to another | 2026-11-14, Playwright 1.65.1's WebKit 27.2: None, Lax and Strict to a same-site origin and None to another site, in every mode. The WebSocket handshake to another site: test/e2e/request-gate.spec.ts, 2026-11-14 |
<!-- generated:end -->

<a id="host-site-by-engine"></a>
**The host page's site, by engine**, and what is dropped where it cannot be decided:

<!-- generated:begin host-site-facts -->
The host page's site is the site of its own origin, of its top-level URL and of every page that frames it: an engine may decide a request's site from any of them (Chromium: not measured: it sends no cookie with a request of the sandbox; Firefox: not measured: in every layout it sends `SameSite=None` only, as to any third party; WebKit: the top-level document's URL and the frame's own URL, whatever the host page's own origin). An `origins` entry on it is dropped in every mode. Where one of those origins is opaque (a sandboxed document) or cannot be read (a page of another origin above the host page, on an engine without `location.ancestorOrigins`: ), the site is undecided, and every entry that such a request can reach in the mode is dropped as well, with a warning that says why: the `wss://` entries of `connect` in worker mode, every entry in cooperative mode, none in strict mode.

| Engine | A request's site is decided from | A host page framed by another origin | Found by |
| :--- | :--- | :--- | :--- |
| Chromium | not measured: it sends no cookie with a request of the sandbox | decided: its ancestors' origins come from `location.ancestorOrigins` (an opaque one leaves it undecided) | test/e2e/host-site-layouts.spec.ts: no cookie on a request of the guest in any layout |
| Firefox | not measured: in every layout it sends `SameSite=None` only, as to any third party | decided: its ancestors' origins come from `location.ancestorOrigins` (an opaque one leaves it undecided) | BD4:ISO-1 and BD4:ISO-3, 2026-11-14, Playwright 1.65.1's Firefox 159: a host page whose origin is opaque, one in a sandboxed frame and one framed by another site send what a third-party page sends; test/e2e/host-site-layouts.spec.ts: no Lax or Strict cookie in any layout |
| WebKit | the top-level document's URL and the frame's own URL, whatever the host page's own origin | decided: its ancestors' origins come from `location.ancestorOrigins` (an opaque one leaves it undecided) | BD4:ISO-1 and BD4:ISO-3, 2026-11-14, Playwright 1.65.1's WebKit 27.2: a request to the top-level URL's site carries its `SameSite=None, Lax and Strict` cookies from a host page whose URL is on that site (one whose origin is opaque included) and its `SameSite=None` cookies only from a host page whose URL is on another site (one framed by that site, or framing it); test/e2e/host-site-layouts.spec.ts: a plain sandboxed frame's handshake carries them, the guest's none |
<!-- generated:end -->

<a id="cookie-carriers"></a>
The requests that carry them (`COOKIE_CARRIERS`), none of them in strict mode: the [request gate](#request-gate) covers
the guest's `fetch()`, `XMLHttpRequest` and `WebSocket`; every other maker is the browser's, and in cooperative mode the
guest has all of them (the cooperative mode's frozen list of limits, [S44](BACKLOG.md#s44), names them). Each row is
made on every engine by `test/e2e/cookies.spec.ts` or `test/e2e/request-gate.spec.ts`:

<!-- generated:begin cookie-carriers -->
| Request | Where | Why the library cannot strip it |
| :--- | :--- | :--- |
| A WebSocket handshake | cooperative and worker mode | The browser makes the handshake and attaches the cookies by site; the gate can refuse it, not strip it, so a server behind a listed `wss://` origin must check `Origin`. Strict mode opens none: its gate refuses every `WebSocket`, and its `origins.connect` keeps no `wss://` entry |
| A load of the guest's markup or CSS (an image, a stylesheet, a font, media) | cooperative mode only | The engine makes the load for the document that holds it. Strict mode's view makes each of its loads without credentials (`crossorigin="anonymous"`; no network URL in CSS or a poster) |
| A `navigator.sendBeacon(url, data)` call | cooperative mode only | A credentialed POST. The gate covers `fetch()`, `XMLHttpRequest` and `WebSocket`; this maker is not among them, and the strict and worker-mode worker has none |
| An `EventSource` made with `{ withCredentials: true }` | cooperative mode only | The guest chooses `withCredentials`; the gate does not cover `EventSource`, and the strict and worker-mode worker has none |
| An `<a ping>` click | cooperative mode only | A POST made by the browser when the link is followed; Firefox sends no ping by default (Firefox sends none) |
| A request of a frame or worker the guest creates (its own `fetch()` with `credentials: 'include'`) | cooperative mode only | A realm of its own with the platform's `fetch`: a limit of cooperative mode (S44) |
<!-- generated:end -->

Cookies are not the only ambient credentials: the browser may attach cached HTTP authentication (Basic, Digest,
integrated Windows or Kerberos) and a TLS client certificate to the same requests when it holds them for the origin. The
tables do not state what each engine sends (not measured), so do not list an origin for a guest that it recognises the
user by; the gate's `fetch()` and `XMLHttpRequest` and the fetch bridge send none (`credentials: 'omit'`).

<a id="connect-src-by-engine"></a>
**`connect-src` of the host page, by engine.** The engines differ on what some sources of the host page's `connect-src`
admit in a sandbox document, and on how a `wss://` source reads; the library applies the page's policy, as
`hostContentSecurityPolicy` gives it, to `origins.connect` and `fetchBridge.allow` itself, and lists a `wss://` entry
only beside its `https://` twin, so with the policy given the outcome is one on every engine, and without the option
both lists are dropped on every engine. With `false` (the page sends no policy) the library narrows nothing, and a
policy the page does send is applied by each engine as the table says ([the rules](API.md#your-connect-src)):

<!-- generated:begin connect-facts -->
| Engine | A `'self'` source of your `connect-src` admits an origin it does not name | A host written without a scheme admits the `https://` origin it names | A `http://h:P` source admits `https://h:P` | A `wss://h` source also admits `https://h` | Found by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Chromium | no | yes, not with a port | no | no | 2026-11-14, Playwright 1.65.1, Chromium 159: test/e2e/connect-uniform.spec.ts (every source of the grammar table against fetch and WebSocket requests of a guest, the page's policy left to the browser) |
| Firefox | no | yes | yes | no | 2026-11-14, Playwright 1.65.1, Firefox 159: as Chromium |
| WebKit | no | no | yes | yes | 2026-11-14, Playwright 1.65.1, WebKit 27.2: as Chromium |
<!-- generated:end -->

## Accepted risks and open items

The open items of the [backlog](BACKLOG.md) that bear on this model:

| Item | What | Mode |
| :--- | :--- | :--- |
| [S8](BACKLOG.md#s8) | The pre-policy window of a `<meta>` policy: a request can leave before the policy applies | cooperative |
| [S25](BACKLOG.md#s25) | Guest data can carry an own `__proto__` key; merging it with `Object.assign` sets the target's prototype | every mode |
| [S36](BACKLOG.md#s36) | Focus, the clipboard after a user's click, messages to the host window | cooperative |
| [S44](BACKLOG.md#s44) | Cooperative mode's frozen list of limits, and what strict mode does not cover | cooperative; strict |
| [S69](BACKLOG.md#s69) | The relay worker, deferred: the worker side of class E-cpu stays bounded by guest-realm budgets | strict, worker |
| [S49](BACKLOG.md#s49) | Worker mode, frozen until folded into strict mode | worker |
| [S109](BACKLOG.md#s109) | High on WebKit's GStreamer ports, availability only: two media elements that load bytes that are not media at the same time can deadlock the page's process, the host page's with it | sealed; strict with `origins.media`; WebKit |
| [S79](BACKLOG.md#s79) | Medium: on desktop Chromium the view's liveness ping ends a healthy sandbox on one documented stall (fails closed) | sealed; strict |
| [S83](BACKLOG.md#s83), [S84](BACKLOG.md#s84), [S108](BACKLOG.md#s108) | Availability only: a rejected `Symbol` or `BigInt` counted as 0 characters by the uncaught budget; the strict view's `VIEW_LISTEN` with no flow control; the guest's `bridge` as the broker itself, so forged requests post unasked answers outside every budget | sealed; strict |
| [S96](BACKLOG.md#s96), [S97](BACKLOG.md#s97) | Availability only, WebKit: a frame's memory kept after a `<track>` or a media element with `controls`; about 3.5 MB and one thread kept by each sealed start | sealed; WebKit |
| [S111](BACKLOG.md#s111) | Documented, no data effect ([`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker)): a fixed-position or top-layer control is revealed past the element's box | sealed; strict |
| [S81](BACKLOG.md#s81), [S82](BACKLOG.md#s82) | Low: tests that fail under machine load; the other lows of the board's pass 1 | — |
| [S74](BACKLOG.md#s74) | The final adversarial review board of the current state; a pass is clean when none of its findings leaks or can manipulate data ([`OR-2026-10-21-board-clean`](RULINGS.md#or-2026-10-21-board-clean)); thirteen passes so far; the last (2026-12-12) was not clean, so the board stands at 0 of 2 consecutive clean passes; its scope is sealed mode, the default ([`OR-2026-10-24-board-scope`](RULINGS.md#or-2026-10-24-board-scope)) | sealed |

Residuals stated in the decisions rather than the backlog: DNS rebinding for the fetch bridge
([ADR-006](ADR-006-fetch-bridge.md#consequences)); CSS probing the view's own content, forgeable worker reports, a
worker that closes itself and memory ([ADR-005](ADR-005-strict-mode.md#consequences)); an image from an allowed
origin opens as that origin's document (`ADR-005#the-renderer`); and, in strict mode's input
([research 23](research/23_view_input/README.md#31-what-reaches-the-guest)), a `scroll` event is trusted without the user
causing it (`set({ scroll })` raises one, and `rect` and the scroll extents read layout, so the guest can make its own
readback events, at most one frame of them per animation frame, within the view's time budget), and the browser's
find-in-page scrolls the view to a match, so a `scroll` event can tell the guest that the user searched for text it
shows, and, since the view forwards the scroll extents, an adaptive guest that lays out every candidate string at a known
offset can read which one the browser scrolled to and follow a find-as-you-type query character by character, while the
active match falls in the view (iframes and cooperative guests learn the same; reasoned, not measured: no driver reaches
the browser's find bar).

## Reporting and fixing a finding

**Reporting.** Report a suspected vulnerability privately, through GitHub's private vulnerability reporting, as
[SECURITY.md](../SECURITY.md) describes; never in a public issue. Include the mode, the engine and its version, and a
reproduction.

**Classifying.** A finding is classified by the invariant it violates, not its symptom, in the classes of
[research 18](research/18_finding_classes/README.md): E-net (egress the policy does not govern), E-cpu (host-thread
work outside the chokepoint), P (a budget that counts a proxy), G (guest-controlled state read by library code), L
(lifecycle), C (config), B (a browser decision re-derived), D (derived state) and A (the host page's context a sandbox
document inherits). Each class has one chokepoint and a
test that enumerates its domain:

| Class | Chokepoint | Structural test |
| :--- | :--- | :--- |
| E-net | the policy template (`src/lib/csp/csp-generator.ts`), `WORKER_GLOBALS`, the renderer's allowlists; the fetch bridge's frame, its one transport (`src/lib/bridge-frame.ts`) | `src/lib/csp/csp-generator.test.ts`; `test/unit/policy-guarantees.test.ts`; `test/e2e/worker-globals-and-termination.spec.ts`; `test/e2e/strict-renderer.spec.ts`; `test/unit/structural.test.ts`; `test/e2e/fetch-bridge-isolation.spec.ts` |
| E-cpu | the egress table and `CHANNEL_BUDGETS` (`src/lib/egress.ts`); the frame table (`src/lib/frames.ts`) | `test/unit/egress.test.ts`; `test/e2e/egress.spec.ts`; `test/unit/budgets.test.ts`; `test/unit/structural.test.ts` |
| P | the snapshot measure (`src/lib/structured-size.ts`) and the RPC frame builders; `viewBudget` | `test/unit/structural.test.ts`; `test/unit/view-budget.prop.test.ts` |
| G | the capture lists ended by `CAPTURE_POINT`; one read of a guest value; `STRICT_DIRECTIVE` at the head of every generated source | `test/unit/bootstrap-capture-and-measure.test.ts`; `test/unit/read-once.test.ts`; `test/unit/bootstrap-builds.test.ts` |
| L | `reduce` and its executor (`src/lib/lifecycle.ts`); the declared per-environment resources, detached before they are released (`src/lib/environment.ts`) | `test/unit/lifecycle-reducer.test.ts`; `test/unit/lifecycle-model.test.ts`; `test/unit/teardown-reentry.test.ts`; `test/e2e/lifecycle-model.spec.ts` |
| C | `CONFIG_SCHEMA` (`src/lib/config-schema.ts`); `parseOrigin`; a reason's detail is a `LibraryDetail`, never a configured value (`reasonText`, `src/lib/reasons.ts`) | `test/unit/config-schema.test.ts`; `test/unit/rate-limit.prop.test.ts`; `src/lib/origin.test.ts`; `test/unit/reasons.test.ts` |
| B | the load-kind table (`src/lib/load-kinds.ts`), `VIEW_FILE_TYPES`; a prediction of the browser's that errs only toward refusing, and that no bound depends on | `src/lib/load-kinds.test.ts`; `test/unit/view-css-loads.test.ts`; `test/unit/entry-end-marker.test.ts` |
| A | `INHERITED_CONTEXT` (`src/lib/inherited-context.ts`): a row for every piece of the host page's context a sandbox document can inherit, with how it is neutralised and what remains of it in sealed mode; `SEALED_REACH` (`src/lib/sealed-reach.ts`): every name a sealed guest can reach (the worker's allowlist, the library's names, the syntax that compiles, the renderer's elements, attributes and load kinds) classified against every row; the cookie facts (`src/lib/cookie-facts.ts`) | `test/unit/inherited-context.test.ts`; `test/unit/sealed-reach.test.ts`; `test/e2e/sealed-reach.spec.ts`; `test/unit/realistic-host-coverage.test.ts`; `test/unit/cookie-facts.test.ts` |
| D | the one diff of the guest-write overlay (`src/lib/guest-writes.ts`) | `test/unit/guest-writes.test.ts`; `test/unit/call-settling-and-read-once.test.ts` |

An availability finding is rated under the availability rule ([`OR-2026-10-20-availability`](RULINGS.md#or-2026-10-20-availability); [Availability](#availability)): at most medium when it
qualifies, high when the host page can never regain control or the stall is bounded by nothing the library states.

**Fixing.** A fix names its class and extends that class's list or chokepoint and its structural test, never one
instance only; a new mitigation is a new cost, measured in every engine
([CONTRIBUTING, Fixing a finding](../CONTRIBUTING.md#fixing-a-finding)). Every security change brings a test that
fails against the vulnerable code, in `test/e2e/` or `test/unit/` ([Security changes](../CONTRIBUTING.md#security-changes)).
