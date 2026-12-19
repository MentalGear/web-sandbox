# Architecture

How `web-sandbox` is put together, on one page. It is the map; the [API reference](docs/API.md) is the surface, and the
decision records say why each part is built the way it is: [ADR-002](docs/ADR-002-host-guest-broker.md) (the broker),
[ADR-003](docs/ADR-003-lifecycle-and-liveness.md) (lifecycle and liveness), [ADR-004](docs/ADR-004-files-as-blob-urls.md)
(files), [ADR-005](docs/ADR-005-strict-mode.md) (strict mode), [ADR-006](docs/ADR-006-fetch-bridge.md) (the fetch bridge),
[ADR-007](docs/ADR-007-typed-origins.md) (typed origins), [ADR-008](docs/ADR-008-sealed-mode.md) (sealed mode, the
default), [ADR-009](docs/ADR-009-network-modes-build-flag.md) (the other modes behind a build flag) and
[ADR-010](docs/ADR-010-served-document.md) (sealed mode's view, a static file the embedder serves). What the design defends, and what it leaves to the
embedder and the browser, is the [threat model](docs/THREAT-MODEL.md).

The tables below are generated from the values the code declares (`bun run docs:gen`), so they cannot drift from it.
Each section of prose says which declarations it describes; when one changes, `bun run docs:check` fails until the
section has been read (see [CONTRIBUTING](CONTRIBUTING.md#generated-docs-and-their-markers)).

## Modes and realms

<!-- describes: realms sig:3c9d -->

Guest content never runs in the host page's realm. The element builds a **wrapper** frame it owns (`frame-src 'none'`,
an inert base URL, no referrer) and puts the guest inside it, in a frame with an opaque origin and a Content-Security-Policy
that is one fixed template per mode, to which the embedder adds only exact origins ([ADR-007](docs/ADR-007-typed-origins.md)).
In sealed mode the wrapper is the file the embedder serves, `sealed-document.html`, whose policy is a constant `<meta>`
with no input, and the view a frame of its static markup ([ADR-010](docs/ADR-010-served-document.md)).
What differs between the modes is which realm the guest's code runs in, and whether it has a network:

- **sealed** (the default): strict mode's view and worker, with no network
  ([below](#sealed-mode-strict-mode-with-no-network), [ADR-008](docs/ADR-008-sealed-mode.md)).
The package as built by default holds sealed mode alone; the three modes below are the **network modes**, which are
in the build only with its flag on ([Two builds](#two-builds-the-network-modes-behind-a-flag)):

- **strict**: in a worker. The frame around it, the view, runs one script, the library's own, admitted by its hash, and
  draws what the worker renders. No guest script ever runs in a document, and the worker runs no string as code. Named
  with `mode: 'strict'`; it adds the network options, `origins` and `fetchBridge`, and keeps `scriptUnsafe` for testing.
- **cooperative**: in the guest document, for content that cooperates, within a frozen list of documented limits.
- **worker**: in a worker spawned by a frame with no guest markup. Frozen, to be folded into strict mode.

In every mode but sealed, with `fetchBridge`, the element adds one more frame of its own beside the wrapper: the **bridge frame**,
hidden, with an opaque origin and no guest code, which makes each request the host decided, so no Service Worker or
`fetch` wrapper of the host page applies to it ([ADR-006](docs/ADR-006-fetch-bridge.md)).

Every bootstrap that runs in a document of the library's (the view's and the bridge frame's, the cooperative guest's,
worker mode's frame's) first checks that the document is the one the library built: an opaque origin, `about:srcdoc`,
the base `about:blank`, and nothing cross-origin isolation unlocks (`crossOriginIsolated` is not `true` and there is no
`SharedArrayBuffer`; `src/lib/environment-check.ts`, S74). If a check fails the bootstrap stays inert, tells the host
page, and the element ends the sandbox with the reason of that check.

Each realm is declared once, with the functions the library stringifies into it (a realm cannot import from the host's
bundle, so those functions close over nothing, and the tests scan their text).

<!-- generated:begin realms -->
| Realm | What it is | Guest code | Code stringified into it | Channels |
| :--- | :--- | :--- | :--- | :--- |
| `host` | The host page's window: the element, its listeners, and the host end of every port. | no | — | `announcement`, `logic-port`, `view-port`, `view-init`, `bridge-init`, `bridge-port` |
| `wrapper` | The sandbox frame's document: in sealed mode the served file (sealed-document.ts), which holds the view in its static markup; in the network modes the `srcdoc` wrapper (srcdoc-documents.ts), which holds the guest frame or strict mode's view. It runs no script of the guest's. | no | — | — |
| `cooperative` | Cooperative mode's guest document: the bootstrap, then the guest's markup and scripts. | yes | `inSandboxScript`, `requestGate`, `createBroker`, `createSizeOf`, `inSandboxFiles`, `inSandboxImportMap`, `inSandboxMarkup`, `checkSandboxEnvironment` | `announcement`, `logic-port` |
| `worker-frame` | Worker mode's frame document: it spawns the guest's worker and announces its port; no guest code or markup. | no | `workerBootstrap`, `checkSandboxEnvironment` | `announcement`, `worker` |
| `worker` | Worker mode's guest worker: the globals allowlist and the bootstrap, then the guest's code. | yes | `inSandboxScript`, `requestGate`, `createBroker`, `createSizeOf`, `inSandboxFiles`, `keepOnlyWorkerGlobals` | `logic-port`, `worker` |
| `view` | The view document of strict and sealed mode: it renders the guest's markup, spawns the guest's worker, and runs no guest code; in sealed mode it also makes its files from the app's (the stylesheet scans and the cut) and joins the worker's source (view-passes.ts). | no | `inSandboxFiles`, `inSandboxView`, `sanitizeRender`, `viewBudget`, `cssLoadBound`, `cssReferences`, `withKeptReferences`, `keepsUrl`, `styleMarkup`, `viewInputOutbox`, `viewControlNames`, `isStyleProperty`, `viewFilesPlan`, `workerSource`, `checkSandboxEnvironment` | `announcement`, `view-init`, `view-port`, `render-port`, `worker` |
| `strict-worker` | The guest worker of strict and sealed mode: the scope check, in sealed mode the scan of the entry, the globals allowlist, the bootstrap, the prelude and the code-from-string refusal, then the guest's entry. | yes | `inSandboxScript`, `requestGate`, `createBroker`, `createSizeOf`, `inSandboxFiles`, `keepOnlyWorkerGlobals`, `removeSecureContextOnly`, `assertEntryScoped`, `inStrictWorker`, `refuseCodeFromStrings`, `isStyleProperty`, `takeGateViolations`, `workerGates`, `entryHoldsNoImport`, `importExpressionAt`, `pastTrivia` | `logic-port`, `render-port`, `worker` |
| `bridge-frame` | The fetch bridge's frame (bridge-frame.ts): a hidden frame of the element's with an opaque origin, which makes every request the host decided; no guest code or markup, and the guest has no handle on it. | no | `checkSandboxEnvironment`, `inBridgeFrame` | `announcement`, `bridge-init`, `bridge-port` |
<!-- generated:end -->

<!-- generated:begin stringified -->
| Function | Module | Realms |
| :--- | :--- | :--- |
| `inSandboxScript` | `src/lib/in-sandbox-script.ts` | `cooperative`, `worker`, `strict-worker` |
| `requestGate` | `src/lib/request-gate.ts` | `cooperative`, `worker`, `strict-worker` |
| `createBroker` | `src/lib/rpc.ts` | `cooperative`, `worker`, `strict-worker` |
| `createSizeOf` | `src/lib/structured-size.ts` | `cooperative`, `worker`, `strict-worker` |
| `inSandboxFiles` | `src/lib/in-sandbox-files.ts` | `cooperative`, `worker`, `strict-worker`, `view` |
| `inSandboxImportMap` | `src/lib/in-sandbox-files.ts` | `cooperative` |
| `inSandboxMarkup` | `src/lib/in-sandbox-files.ts` | `cooperative` |
| `keepOnlyWorkerGlobals` | `src/lib/worker-globals.ts` | `worker`, `strict-worker` |
| `removeSecureContextOnly` | `src/lib/worker-globals.ts` | `strict-worker` |
| `workerBootstrap` | `src/lib/worker-bootstrap.ts` | `worker-frame` |
| `assertEntryScoped` | `src/lib/in-sandbox-view.ts` | `strict-worker` |
| `inStrictWorker` | `src/lib/in-sandbox-view.ts` | `strict-worker` |
| `refuseCodeFromStrings` | `src/lib/code-from-strings.ts` | `strict-worker` |
| `inSandboxView` | `src/lib/in-sandbox-view.ts` | `view` |
| `sanitizeRender` | `src/lib/in-sandbox-view.ts` | `view` |
| `viewBudget` | `src/lib/in-sandbox-view.ts` | `view` |
| `cssLoadBound` | `src/lib/in-sandbox-view.ts` | `view` |
| `cssReferences` | `src/lib/css-references.ts` | `view` |
| `withKeptReferences` | `src/lib/css-references.ts` | `view` |
| `keepsUrl` | `src/lib/css-references.ts` | `view` |
| `styleMarkup` | `src/lib/style-markup.ts` | `view` |
| `viewInputOutbox` | `src/lib/in-sandbox-view.ts` | `view` |
| `viewControlNames` | `src/lib/in-sandbox-view.ts` | `view` |
| `isStyleProperty` | `src/lib/in-sandbox-view.ts` | `view`, `strict-worker` |
| `takeGateViolations` | `src/lib/startup-gates.ts` | `strict-worker` |
| `workerGates` | `src/lib/startup-gates.ts` | `strict-worker` |
| `entryHoldsNoImport` | `src/lib/entry-imports.ts` | `strict-worker` |
| `importExpressionAt` | `src/lib/entry-imports.ts` | `strict-worker` |
| `pastTrivia` | `src/lib/entry-imports.ts` | `strict-worker` |
| `viewFilesPlan` | `src/lib/view-passes.ts` | `view` |
| `workerSource` | `src/lib/view-passes.ts` | `view` |
| `checkSandboxEnvironment` | `src/lib/environment-check.ts` | `cooperative`, `worker-frame`, `view`, `bridge-frame` |
| `inBridgeFrame` | `src/lib/in-bridge-frame.ts` | `bridge-frame` |
<!-- generated:end -->

## Strict mode: the worker and the view

<!-- describes: realms, channel:view-port, channel:render-port, channel:view-init sig:3c9db1be42cb49d7 -->

Strict mode splits what a guest needs into two realms that cannot run each other's code.

- **The worker** has the guest's logic and no DOM. It keeps only the globals an allowlist names, so a network API an
  engine forgot to police does not exist there. Sealed mode's has no `fetch`, `XMLHttpRequest` or `WebSocket` at all;
  strict mode keeps them behind the request gate.
- **The view** has the DOM and none of the guest's code. It does four things:
  - It cleans the markup the worker asks to render and moves it into its document. Whatever it keeps loads without
    credentials ([API.md](docs/API.md#the-views-loads)).
  - It applies the guest's styles through the CSSOM, never as an inline style, which the host page's policy would
    check ([API.md](docs/API.md#guest-styles)).
  - It names the guest's form controls itself and forwards a control's value only as the user entered it. The browser's
    autofill therefore reaches no guest but as the user's own field, and its CSS learns which fields hold a value,
    never a value ([API.md](docs/API.md#forms-and-the-browsers-autofill)).
  - It enforces the view's budgets.

The worker and the view talk on the render port, which the host is not on, so the host's own code never carries a
render. The view's work still runs on the host page's thread where the browser places the view there, and is bounded
([API.md](docs/API.md#the-views-cost-to-the-host-page)). The host talks to each on a port of its own, and watches the
view for liveness always and the worker's with `watchdogTimeout`.

The view speaks first. It announces itself to the host page with the version its document states and its start-up
gates' verdicts (`src/lib/startup-gates.ts`). In sealed mode's served file it adds its policy check's
(`src/lib/policy-check.ts`: whether a policy other than the file's own is in force; one found later is posted on the
view port and ends the build then). The host page hands it the ports and the app only if they are its own.

The worker's prelude runs its own gates before the guest's entry and posts their verdicts as its first message, which
the view hands on. The build is `ready`, and what waited for it is sent, only after them
([design 03](docs/design/03-served-document.md#the-start-up-order)).

The view's port also carries the user's click on a link the embedder listed (`links`): the link's index, which the host
turns into its own copy of the URL and opens in a new tab ([API.md](docs/API.md#links)). The guest can therefore draw
but not script, and a flood of drawing is bounded where it is applied. See [ADR-005](docs/ADR-005-strict-mode.md) and,
for the render path, [ADR-002](docs/ADR-002-host-guest-broker.md).

## Sealed mode: strict mode with no network

<!-- describes: csp:sealed, options, inherited-context, budgets:channels sig:8de86bcfbc3931a2 -->

Sealed mode, the default (no `mode`, or `mode: 'sealed'`), is strict mode's view and worker with no network
([research 24](docs/research/24_sealed_mode/README.md), [ADR-008](docs/ADR-008-sealed-mode.md)). It is not strict mode
with its network options left empty: the sealed path never reaches the code that would read or open a network, so there is nothing to leave empty.

- **The config.** `origins` and `fetchBridge` are not sealed options: a sealed config that names either, with the mode
  written or left out, is refused whole, with its reason, and so is one that sets `scriptUnsafe: true`; the network
  options' rules never run in sealed mode (`readIn`, `src/lib/config-schema.ts`). Those two rules are
  the only ones that read the host page (its origin and its site, from `src/lib/host-site.ts`, through `readHostPage` in
  `src/host.ts`, which `normaliseConfig` calls only when such a rule asks), so a sealed `start()` reads nothing of it.
- **The check of the served file.** Before a registration's first frame, the build waits for the element's own request
  for `documentUrl` (`src/lib/document-check.ts`, the lifecycle's `checkFile` effect and `fileChecked` input), which
  compares the whole file with the digest every loader of the library is given (`src/lib/document-digest.ts`,
  `scripts/served-document.ts`: the file states it of itself, as its version, and the bytes without it hash to it) and
  reads its headers; a finding ends the build with its reason, nothing framed. Where it could not read the answer, the
  view's announcement states the version, and a view of another version receives no port. The
  request carries nothing of the app's, and is the host page's: its `connect-src` and its Service Worker apply to it
  (the `cspFetch`, `serviceWorker` and `hostRealmGlobals` rows of the host page's context).
- **The build.** `_prepareBuild` turns to sealed mode's own path, `_prepareSealedFrame`, before anything of the network
  is asked: no `_reach` (the host page's policy is applied to nothing), no bridge frame, no request gate and no list for one.
  It frames the served file by its URL and writes no document: the view and its worker run strict mode's code under the
  file's constant policy (`POLICY_DIRECTIVES`, `src/lib/policy-check.ts`, below), which has no input an origin could
  come from (`blob:` for the four kinds of file, `connect-src 'none'`). What strict mode's build does besides (its
  `srcdoc` view and wrapper, the policy from the kinds of file, the host page's Trusted Types rule, the scan of its
  entry, and the file store's lexing of each file at registration, `src/lib/file-rewrites.ts`) is the network modes'
  code (`src/lib/network-host.ts`, `src/lib/srcdoc-documents.ts`, `src/lib/html-sinks.ts`,
  `src/lib/csp/csp-generator.ts`), which the default build does not have: its store counts the bytes given and reads no
  file in any mode, and its bundle has no lexer of guest text.
- **The worker.** It has no `fetch`, `XMLHttpRequest` or `WebSocket`, nor the two `XMLHttpRequest` helper interfaces:
  its allowlist (`SEALED_WORKER_GLOBALS`, `src/lib/worker-globals.ts`) is strict mode's without the network names
  (`NETWORK_WORKER_GLOBALS`), which the worker's first statement deletes, so `typeof fetch === 'undefined'`. Its bootstrap
  is given `sealed` and no request gate (a module of the network build, `src/lib/request-gate.ts`): nothing of the sealed
  worker's source names, captures or installs a request maker. `sandboxFetch()` rejects in the guest with
  `FETCH_NOT_ALLOWED` and sends nothing to the host. A guest can still call the reserved method itself
  (`bridge.call('sandbox:fetch')`); the host's handler has no bridge in a sealed build and refuses it with the same code,
  and no request is made. The prelude's last statement puts the library's `EvalError` in place of every code-from-string
  sink (`src/lib/code-from-strings.ts`), and its prelude refuses an entry that calls `import()` before the entry runs
  (`src/lib/entry-imports.ts`; the finding ends the build: `src/lib/build-findings.ts`), so nothing the worker does makes the browser check the policy it inherits from its view (the
  served file's, with any header on its response), with that policy's text and its report endpoints; a violation the
  browser still raises there is relayed and stopped before guest code hears it.
- **The view.** It is built from `INIT_VIEW` and runs strict mode's code, so what holds of it is a list:
  - *What it is given.* `INIT_VIEW` carries no origins, the library's prelude of the worker's source and the app's files
    as given. The view makes its files from them (the stylesheets' references to the app's files, and the URLs it cuts)
    and joins the worker's source (`src/lib/view-passes.ts`), so the host page reads no text of the guest's
    ([design 03](docs/design/03-served-document.md#a-thinner-host)).
  - *URLs.* Every URL the guest writes, in markup, in CSS or in a registered stylesheet, is kept only as the one rule
    for a URL in the view allows (`keepsUrl`, `src/lib/css-references.ts`): a registered file's URL the view minted, or
    a fragment in an SVG reference. What it shows therefore loads from `blob:`.
  - *Styles.* Its parser is never given a `style` attribute or a `<style>` element (`src/lib/style-markup.ts`), and the
    guest's styles are applied through the CSSOM, so the host page's `style-src` checks and reports none of them.
  - *Form controls.* They carry names of the view's and `autocomplete="off"`, and the view forwards a control's value
    only as the user entered it, so no store of the browser's autofill reaches the guest from a field the user is not
    in. Its CSS may name the browser's states of a field (`:autofill`, `:placeholder-shown`, `field-sizing`), so it can
    read which fields of the user's saved address or card hold a value, never the values: not a leak, by the owner's
    decision (2026-11-29) ([API.md](docs/API.md#forms-and-the-browsers-autofill)).
  - *Insertions.* What enters a control at all is an insertion the user's own act in the view admits
    (`VIEW_INSERTIONS`): Linux's PRIMARY selection, which a middle press pastes, and a drag from outside the view are
    cancelled before the browser applies them, except a middle click on the controls of the guest's media player, which
    raise no press to the view: on Chromium on Linux, with the guest re-rendering the player and refocusing its field, it
    pastes the selection; documented, not handled (the `mediaPrimaryPaste` residual,
    [`OR-2026-12-18-media-primary-paste`](docs/RULINGS.md#or-2026-12-18-media-primary-paste)).
  - *Undo.* The user's undo and redo keys in a guest's field are the browser's by default, as in any frame: on WebKit,
    whose undo history is the page's, they reach the host page's fields and the page's other frames past the user's
    newer edits in the view, which the guest cannot start (it has no edit command); documented, not handled (the
    `undoHistory` row, [`OR-2026-12-13-undo-history`](docs/RULINGS.md#or-2026-12-13-undo-history)). With the embedder's
    `allowUndo: false` the view cancels those keys (`VIEW_UNDO_KEYS`) and admits no undo of its fields, and the guest,
    which hears the keys, undoes its own way ([`OR-2026-12-18-undo-opt-out`](docs/RULINGS.md#or-2026-12-18-undo-opt-out)).
  - *Scroll.* With no act of the user's, nothing of the view scrolls the host page. Focus moves to an element that is not
    under the user's pointer only through the view's one focus function (`focusInView`, with `preventScroll`, revealing
    its target inside the view), which `set({ focus })` and a label's activation use, and every form has `novalidate`,
    so the browser's validation never focuses a field. The user's own keys scroll it as in any frame, their Tab to the
    control it lands on and their typing to the field's caret, by an amount the guest chooses within the element's box
    (the `scrollPosition` row's residual `userKeys`, a stated limit).
  - *Presentation.* The guest's CSS reads, as any frame of the page does, the colour scheme the frame inherits from the
    host page (Firefox), a CSS `zoom` of the host page's on the element or an ancestor (Chromium) and whether the page is
    fullscreen (Chromium, Firefox), and that the page is printed (its `print` media, and on Chromium its lazy images
    loaded for the print): the `hostPresentation` row's residuals, documented, not handled
    (`OR-2026-12-13-host-presentation`, `OR-2026-12-18-host-print`; [API.md](docs/API.md#warning-presentation)).
- **Links.** The one way out of sealed mode that is not the embedder's own code is a grant of the embedder's:
  `links` (`src/lib/links.ts`). The view marks an HTML `a` whose `href` is a listed URL, character for character, keeps
  every `href` inert, and on the user's trusted click on a marked link sends the host page the link's index; the host
  page opens its own copy of that URL in a new tab, with no opener and no referrer. Nothing of the guest's is part of
  the URL, and the guest's worker has nothing to call.
- **The host page.** The one fact of the page's a sealed build reads is whether it has what cross-origin isolation
  unlocks (`crossOriginIsolated`, or a `SharedArrayBuffer` constructor), only to refuse (as in every mode); it reads nothing of `hostContentSecurityPolicy`, since it writes no HTML sink of the host page's and
  applies no list of the page's policy. Which inherited channels
  remain in sealed mode is the sealed column of the [host page's context](docs/THREAT-MODEL.md#the-host-pages-context),
  and what each channel of guest activity reaches of the network, the sealed column of [Budgets](docs/API.md#budgets).
  What the guest's code and markup can reach of each inherited channel is classified name by name
  ([`SEALED_REACH`](docs/THREAT-MODEL.md#what-a-sealed-guest-can-reach-row-by-row)); the worker has nothing only a
  secure context has, and reads `isSecureContext` as false, so its surface does not depend on the page's URL on any
  engine (`SECURE_CONTEXT_ONLY`, `src/lib/worker-globals.ts`).
- **The file's own headers.** A policy on the served file's response is inherited by the view and its worker beside the
  file's `<meta>` (the `fileHeaders` row). The check of the file names it where it can read the answer; elsewhere the
  view's policy check (`src/lib/policy-check.ts`) provokes, per directive of the `<meta>`, a load it admits and one it
  refuses, reads every violation by its policy text and disposition, and a policy that is not the file's ends the build
  with `viewCsp` or `viewCspReportOnly`, before anything of the app is sent or whenever its violation comes.

`test/unit/sealed-build.test.ts` holds this by construction and by run: the call graph of the sealed path reaches none of
the network code, the host page is never asked, and each check has strict mode with a network as its positive control.

<!-- generated:begin csp-sealed -->
```
default-src 'none'; script-src 'sha256-<guard>' 'sha256-<bootstrap>'; script-src-attr 'none';
style-src 'sha256-<still>' 'sha256-<sizing>' blob:; img-src blob:; font-src blob:; media-src blob:;
connect-src 'none'; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
manifest-src 'none'
```
<!-- generated:end -->

## Two builds: the network modes behind a flag

<!-- describes: build-flag, build-modules, reason:networkModesOff sig:3eae64c28ed4 -->

The package is built two ways, chosen by one flag that is off by default ([ADR-009](docs/ADR-009-network-modes-build-flag.md);
`NETWORK_MODES_FLAG`, `src/lib/build-flag.ts`):

<!-- generated:begin builds -->
| Build | How it is built | Entry | Modes | What it has |
| :--- | :--- | :--- | :--- | :--- |
| default (the package as built by default) | `bun run build:lib` | `src/index.ts` | `sealed` | sealed mode alone; `origins` and `fetchBridge` are refused; 53 modules of `src/` |
| network | `WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib` | `src/network.ts` | `sealed`, `strict`, `cooperative`, `worker` | every mode, with `origins` and `fetchBridge`; 79 modules of `src/` |
<!-- generated:end -->

- **Two entries.** `src/index.ts` is the default build's and `src/network.ts` the network build's; both export
  `src/sealed.ts`, the API every build has. What a build holds is what its entry reaches: every module of `src/` is
  classified once (`BUILD_MODULES`, `src/lib/build-modules.ts`, the Build column of the [module map](#module-map)) as
  sealed mode's, the network modes', or a registry that no build imports, and the default entry reaches sealed mode's
  modules only. No constant is folded and nothing is removed after the fact: the default entry has no import that leads
  to a module of the network modes, so the default bundle cannot hold one. `scripts/build-lib.ts` writes a bundle only if
  the bundler kept code of the build's own modules and no other.
- **One element, and a seam.** The element's class (`src/host.ts`) has sealed mode's build path and everything every
  mode shares. What the network modes add are methods of the element (`NetworkMethods`, `src/lib/network-host.ts`: the
  builds of cooperative and worker mode and of strict mode's view in its `srcdoc` wrapper with its network, the scan of
  strict mode's entry, the host page's Trusted Types rule, the fetch bridge's start, the guest frame's announcement,
  `execute()` itself, its frame and its deadline) and five values (`src/lib/network-modes.ts`: the config rules of
  `origins` and `fetchBridge`, the reader of the host page, the detail of an `origins` refusal, the bridge frame's part
  of the hashed bootstrap, and the file store's reading of the app's files, `src/lib/file-rewrites.ts`). The network build's entry installs the methods on the element's prototype and fills the
  slot as it is imported (`src/lib/network-install.ts`); the class calls nine of the methods, each only where the build
  has it (one accessor, null while the slot is empty; the lifecycle's effect looks the method up on the class's
  prototype). In the default build nothing fills the slot and the element has none of the methods.
- **The config.** The schema declares every option, the network ones too (their defaults and modes). In the default
  build grants that name a network mode or option are refused before any option is read
  (`networkModesOffRefusal`, `src/lib/config-schema.ts`): `start()` throws, with a message that names the flag, and no
  rule of a network option exists to run in any mode.
- **The bootstrap.** The hashed script is the view's and, in the network build, the fetch bridge frame's too; the
  default build's has the view alone, so each build has its own `viewScriptHash()`. Sealed mode's view bootstrap, the
  view alone, is one text in both builds (`sealedViewBootstrap()`, `src/lib/sealed-document.ts`, a registry no build
  imports), and `scripts/build-lib.ts` writes `sealed-document.html` from it beside the bundle, the same bytes in both
  (design 03, I12); the package exports it as `./sealed-document.html`, and no code of the element reads it.
- **What is shared stays shared.** The functions stringified into the guest's worker and the view, the broker, the
  lifecycle reducer and the environment's teardown are the same text in both builds. They keep their branches for
  cooperative and worker mode and for strict mode's network, which the default build cannot reach: it stringifies the
  guest's bootstrap for strict mode's worker with `sealed` alone, hands it no request gate (that function is a network
  module's, stringified in by the network build only), and hands the view no network.

`test/unit/default-build.test.ts` holds this: every module is classified, the default entry reaches sealed mode's alone
(at run time, and for a type), no function of a network module is in the default bundle, and the refusal applies nothing.
Each test runs against its build: a unit test of a network mode imports `@src/network`, and an e2e test names its build
(`test.use({ build })`, `test/e2e/fixture.ts`), on a page where a config of the other build's modes throws.

## Channels and frames

<!-- describes: channels, frames sig:00c83d4e -->

Realms talk on channels, and every message on them is a frame of a declared type. A frame is declared once, with the
channels it may cross, the realms at its ends, and for each field what bounds it. What a frame carries out of a guest
realm or the view is cut, checked or measured before it is posted, and the host checks it again on receipt, so the guest
chooses a value but never its size; so is what the bridge frame carries of a response the guest's target chose. The
stringified code writes the frame types as literals; a test keeps them equal to the declaration.

How a field is bounded:

- **not a string**: a number, a boolean, or nothing of the guest's.
- **constant**: a string of the library's, from a closed set.
- **cut**: a string the guest chose, cut to a fixed length before it is posted.
- **checked**: a value the guest chose, refused past a fixed size before anything is posted.
- **measured**: a snapshot, measured whole against a byte budget before it is posted.
- **host**: the host's own value, sent into a realm; the guest never chose it.

<!-- generated:begin channels -->
| Channel | Kind | Spoken in | What it is for | Frame types |
| :--- | :--- | :--- | :--- | :--- |
| `announcement` | window message | `host`, `cooperative`, `worker-frame`, `view`, `bridge-frame` | A library frame's message to the host page's window, before any port: the guest frame's one announcement (the logic port, or worker mode's refusal), the view's announcement, and any bootstrap's refusal of an environment other than the one built. | 3 |
| `logic-port` | MessagePort | `host`, `cooperative`, `worker`, `strict-worker` | The host and the guest: calls both ways, execute(), liveness, and the guest bootstrap's lines and reports. | 9 |
| `view-port` | MessagePort | `host`, `view` | Strict mode: the host and the view, which runs no guest code; the view's check-in, reports and liveness, and the user's click on a listed link. | 22 |
| `render-port` | MessagePort | `view`, `strict-worker` | Strict mode: the view and the guest's worker; the host is not on this path. | 8 |
| `view-init` | window message | `host`, `view` | Strict and sealed mode: the host hands the view its two ports, once per build, in answer to its announcement. | 1 |
| `worker` | worker message | `worker-frame`, `worker`, `view`, `strict-worker` | A frame and the worker it spawned: the worker gets its ports, and worker mode's worker says it started. | 4 |
| `bridge-init` | window message | `host`, `bridge-frame` | The fetch bridge: the host hands the bridge's frame its port, once per build. | 1 |
| `bridge-port` | MessagePort | `host`, `bridge-frame` | The fetch bridge: the host and the bridge's frame, which makes every request the host decided; the guest is not on this path. | 8 |
<!-- generated:end -->

<!-- generated:begin frames -->
| Frame | Route | Fields (what bounds each) | Purpose |
| :--- | :--- | :--- | :--- |
| `SANDBOX_PORT` | `announcement`: cooperative, worker-frame → host | `refused` (constant) | The guest frame's announcement: the logic port, transferred; or why worker mode's worker could not start. |
| `ENVIRONMENT_REFUSED` | `announcement`: cooperative, worker-frame, view, bridge-frame → host | `refused` (constant) | A bootstrap found its document other than the one the library built (environment-check.ts) and stayed inert: the sandbox ends with the reason of the check that failed. No port. |
| `INIT_PORT` | `worker`: worker-frame → worker | — | Worker mode's frame hands its worker the logic port. |
| `WORKER_STARTED` | `worker`: worker → worker-frame | — | Worker mode's worker attached its port: the frame may announce it. |
| `VIEW_ANNOUNCE` | `announcement`: view → host | `version` (constant), `verdicts` (not a string), `policy` (not a string) | The view speaks first (design 03, "The start-up order"): once its start-up gates have answered it announces itself to its parent's parent before it has a port, and the host page posts INIT_VIEW only to the window that announced itself from the first frame of the element's frame, and only when the version and the verdicts are its own (startup-verdicts.ts). It holds nothing else, and nothing in it is a secret. |
| `VIEW_POLICY` | `view-port`: view → host | `policy` (not a string) | The served file's view saw a policy that is not the file's own after it announced itself (policy-check.ts; design 03, "What the policy check provokes"): posted once, whenever the violation came, and first on the view port when it came before INIT_VIEW, which then starts nothing. The host ends the build with the reason of the first finding. |
| `WORKER_VERDICTS` | `worker`: strict-worker → view<br>`view-port`: view → host | `verdicts` (not a string), `findings` (not a string) | The verdicts of the worker's start-up gates (startup-gates.ts, workerGates): the worker's first message, posted by its prelude before any code of the guest's exists, which the view hands on to the host after its check-in. The build is `ready` only once they held. |
| `VIEW_FINDINGS` | `view-port`: view → host | `findings` (not a string) | Sealed mode's view found, in the app's files it was given, what ends the build (build-findings.ts, BUILD_FINDINGS): a stylesheet nested past VIEW_MAX_CSS_DEPTH, or the files with their stylesheets rewritten past MAX_REWRITTEN_BYTES, posted before its check-in, when it makes no file and starts no worker; or, for an entry that did not start before its worker's first message (it did not parse, so its prelude never ran), an import expression its own scan worker found in it. Posted once. The host ends the build with the reason of the first finding. |
| `VIEW_FILE_NOTES` | `view-port`: view → host | `notes` (cut) | What sealed mode's view noted of the app's stylesheets as it made its files (view-passes.ts, ViewFileNote): a stylesheet it could not read, a reference to a file of the wrong type, a cycle, the URLs it cut. The element says each as the warning strict mode's host page says from its own reading, once per element and text. |
| `INIT_VIEW` | `view-init`: host → view | `workerSource` (host), `entryDone` (host), `viewFiles` (host), `workerPrelude` (host), `appFiles` (host), `entry` (host), `html` (host), `autoResize` (host), `allowAnimations` (host), `allowAutoplay` (host), `allowUndo` (host), `origins` (host), `links` (host) | The host hands the view the logic and view ports, at the view's announcement, with what the build shows: posted to the window that announced itself, which is the first frame of the element's frame. |
| `INIT_WORKER` | `worker`: view → strict-worker | — | The view hands the guest's worker the logic port and the render port. |
| `EXECUTE` | `logic-port`: host → cooperative, worker, strict-worker | `code` (host) | execute(): code for the guest to run. |
| `PING` | `logic-port`: host → cooperative, worker, strict-worker | `n` (not a string) | A liveness probe of the host's: the watchdog's (n > 0) or workerExecutionTimeout's (n < 0). |
| `PONG` | `logic-port`: cooperative, worker, strict-worker → host | `n` (not a string) | The bootstrap's answer to a PING, before the broker: answering at all is the signal. |
| `RPC_REQ` | `logic-port`: cooperative, worker, strict-worker → host<br>`logic-port`: host → cooperative, worker, strict-worker | `id` (not a string), `method` (checked), `args` (measured) | A call: bridge.call() from the guest, call() from the host. Built by requestFrame only (rpc.ts). |
| `RPC_RES` | `logic-port`: cooperative, worker, strict-worker → host<br>`logic-port`: host → cooperative, worker, strict-worker | `id` (checked), `ok` (not a string), `value` (measured), `error` (cut), `code` (constant) | A call's answer, on the port its request came from. Built by resultFrame and refusalFrame only (rpc.ts). |
| `LOG` | `logic-port`: cooperative, worker, strict-worker → host | `level` (constant), `args` (measured), `own` (not a string) | A console line of the guest's, or one of the relay's own (`own`): sandbox-log. |
| `VIOLATION` | `logic-port`: cooperative, worker, strict-worker → host<br>`view-port`: view → host | `directive` (cut), `blockedURI` (cut), `sourceFile` (cut), `lineNumber` (not a string), `columnNumber` (not a string) | A Content-Security-Policy violation report: violation. Labelled by the port it arrived on in strict mode. |
| `RESIZE` | `logic-port`: cooperative → host<br>`view-port`: view → host | `height` (not a string) | The content's height, for autoResize: from cooperative mode's bootstrap, or the view (strict and sealed mode). |
| `UNCAUGHT_PAST_BUDGET` | `logic-port`: worker, strict-worker → host<br>`view-port`: view → host | — | The guest raised more uncaught errors and rejections in a second than their budget: the sandbox ends. |
| `VIEW_READY` | `view-port`: view → host | `width` (not a string), `height` (not a string), `stillStyleRefused` (not a string), `wrapperStyleRefused` (not a string) | The view's check-in, its first frame: the build is ready once its worker's verdicts have held too. |
| `VIEW_INITIAL` | `view-port`: view → host | `dropped` (constant) | What the initial view (the configuration's `html`) dropped that the author may not expect: the element warns once from it, and reads no markup itself (BD7:LIM-1). Posted once a build, after the initial render, when it dropped something. |
| `VIEW_LINK` | `view-port`: view → host | `index` (not a string) | The user's trusted click on a link the view marked (`links`; design 02, I6): the request for that listed URL, which the host opens in a new tab in the task of this frame. The guest's worker has nothing to send it with. |
| `VIEW_PING` | `view-port`: host → view | `n` (not a string) | The view's liveness probe (VIEW_LIVENESS_TIMEOUT_MS). |
| `VIEW_PONG` | `view-port`: view → host | `n` (not a string) | The view's answer to a VIEW_PING. |
| `VIEW_WRITE` | `view-port`: host → view | `id` (host), `path` (host), `mime` (host), `bytes` (host) | A guest write the host recorded, for the view to show (a raster image gets a URL of its own there). |
| `VIEW_WRITTEN` | `view-port`: view → host | `id` (not a string) | The view shows the write: the guest may now be told it stands. |
| `VIEW_FIRST_OVERRUN` | `view-port`: view → host | — | An operation of the view overran VIEW_MAX_OPERATION_MS, with no other in the window: one host line an environment. |
| `VIEW_OVERRUN` | `view-port`: view → host | — | A second overrun within VIEW_OVERRUN_WINDOW_MS: the sandbox ends. |
| `VIEW_CSS_TOO_DEEP` | `view-port`: view → host | — | A CSS text of the guest's nested past VIEW_MAX_CSS_DEPTH reached the view (keptCss): the `html`'s, as the initial view rendered it before the worker started, or a later render's, text()'s or set()'s, of which nothing applied. Posted once; the view applies nothing more, and the host ends the sandbox with the reason `cssTooDeep`, in strict and sealed mode. |
| `GUEST_ERROR` | `view-port`: view → host | `message` (cut) | The entry failed to start, with its error text: the sandbox ends, and the text follows as a guest line. |
| `GUEST_UNCAUGHT` | `view-port`: view → host | `message` (cut) | A later uncaught error of the worker's that only the view can describe: a guest line. |
| `GUEST_TEXT_DROPPED` | `view-port`: view → host | — | The view dropped a guest error text past its per-second window: one warn line an environment. |
| `TRUSTED_TYPES_REFUSED` | `view-port`: view → host | — | The host page's trusted-types directive does not name the view's policy: the build ends. |
| `WORKER_REFUSED` | `view-port`: view → host | — | The host page's policy refuses the view's blob: worker: the build ends. |
| `VIEW_STARTED` | `render-port`: strict-worker → view | — | The worker's prelude holds the render port: the view revokes the worker's source URL. Always its first frame. |
| `VIEW_RENDER` | `render-port`: strict-worker → view | `html` (checked), `into` (checked) | sandboxView.render(): markup for the view to clean and show. |
| `VIEW_TEXT` | `render-port`: strict-worker → view | `into` (checked), `text` (checked) | sandboxView.text(): an element's text, as one text node. |
| `VIEW_SET` | `render-port`: strict-worker → view | `id` (checked), `value` (checked), `checked` (not a string), `focus` (not a string), `scroll` (not a string), `css` (checked) | sandboxView.set(): a form control's value or checked state, focus, or an element's scroll position or inline style. |
| `VIEW_LISTEN` | `render-port`: strict-worker → view | `types` (constant), `marks` (checked) | The event types the worker's sandboxView.on() handlers listen to, and the elements their options name (pointerCapture, rect, preventDefault). |
| `VIEW_ACK` | `render-port`: view → strict-worker | `refused` (constant), `dropped` (constant) | The view applied a flush of operations: the worker's next one may go. What it refused, by name, and what an applied render dropped (BD5:NEW-3). |
| `VIEW_EVENT` | `render-port`: view → strict-worker | `details` (cut) | Events of the types the worker listens to, as details, in the order they were raised: a discrete one behind the continuous ones the view coalesced before it, or those alone (at most one such frame unacknowledged, VIEW_INPUT_IN_FLIGHT). |
| `VIEW_EVENT_ACK` | `render-port`: strict-worker → view | — | The worker's prelude dispatched a VIEW_EVENT and its handlers have returned: the view may send the next continuous events. |
| `BRIDGE_INIT` | `bridge-init`: host → bridge-frame | `maxBytes` (host) | The host hands the fetch bridge's frame its port, at the frame's load. |
| `BRIDGE_READY` | `bridge-port`: bridge-frame → host | — | The bridge frame's check-in, its first frame: the frame holds its port. None within LOAD_TIMEOUT_MS: the bridge refuses every request. |
| `BRIDGE_FETCH` | `bridge-port`: host → bridge-frame | `id` (host), `url` (host), `method` (host), `headers` (host), `body` (host) | A request the host checked (fetch-bridge.ts), for the frame to make with BRIDGE_REQUEST_OPTIONS. |
| `BRIDGE_PULL` | `bridge-port`: host → bridge-frame | `id` (host) | The bridge reads the next chunk of a response's body: one a pull. |
| `BRIDGE_ABORT` | `bridge-port`: host → bridge-frame | `id` (host) | The host ended a request (its timeout, a refusal, a teardown): the frame aborts its fetch. |
| `BRIDGE_HEAD` | `bridge-port`: bridge-frame → host | `id` (not a string), `responseType` (constant), `status` (not a string), `statusText` (checked), `headers` (checked), `hasBody` (not a string) | A response's head, as the frame received it: the host decides on it (a redirect, the declared length). |
| `BRIDGE_CHUNK` | `bridge-port`: bridge-frame → host | `id` (not a string), `chunk` (checked) | The next chunk of a response's body, in answer to a BRIDGE_PULL. |
| `BRIDGE_END` | `bridge-port`: bridge-frame → host | `id` (not a string) | A response's body ended. |
| `BRIDGE_ERROR` | `bridge-port`: bridge-frame → host | `id` (not a string), `code` (constant) | A request failed in the frame: the network or CORS, a head too large, or a Request the browser refused. |
<!-- generated:end -->

## The lifecycle: one reducer, one executor

<!-- describes: lifecycle:states, lifecycle:inputs, lifecycle:effects, lifecycle:transitions sig:204e582af23e729e -->

The element's `state` is not kept by the code that reacts to the DOM. Every platform callback, timer, embedder call and
build result is an **input** to one pure function, `reduce(state, input)`, which returns the next state and a list of
**effects**; the **executor** stores the state first and then applies the effects in order, so a listener always finds
the environment it is told about in place. This is what makes the rules checkable:

- one path, one predicate: every transition is a case of `reduce`, and nothing else computes a next state;
- an input that comes from a callback or timer carries the generation of the environment that armed it, and `reduce`
  drops one from an environment that is gone, with no effect: an old environment cannot act;
- the `ready` gate has one door: only `loading` reaches `ready`, together with the flush of what waited for it;
- each input declares where it comes from and the states and modes it can arrive in, and whether the element must
  have its app (`start` binds it once; no input of a build arrives without it, and `connect`, `build` and `terminate`
  leave an element with no app `idle`); `reduce` asserts that, the model runs check it, and the diagram below is drawn
  by exploring `reduce` over exactly those pairs.

The states: `idle` (no environment: the element has no app, or is not in a document and was not terminated), `loading` (an environment is being built, and its
guest has not checked in; in sealed mode a build of a registration with no answer kept waits first for the check of the
served file, `fileChecked`, before anything is prepared or framed; in strict and sealed mode the view's announcement,
`viewAnnounced`, carries the finding of its version and gates, and the build is `ready` only once the view has checked in,
`viewReady`, and its worker's gates have held, `workerVerdicts`), `ready` (the guest checked in; its document may still be loading) and `terminated` (the
environment is gone, with a reason; only `build`, reset(), leaves it: `disconnect` and `connect` leave a terminated element
`terminated`, so a move of the element builds nothing, S107). See [ADR-003](docs/ADR-003-lifecycle-and-liveness.md).

<!-- generated:begin lifecycle-states -->
| State | Inputs that can arrive in it |
| :--- | :--- |
| `idle` | `connect`, `disconnect`, `start`, `build`, `terminate`, `dispatchStarted`, `dispatchEnded` |
| `loading` | `connect`, `disconnect`, `start`, `build`, `built`, `buildFailed`, `terminate`, `fileChecked`, `loadDeadline`, `frameLoad`, `viewAnnounced`, `announced`, `viewReady`, `workerVerdicts`, `dispatchStarted`, `dispatchEnded` |
| `ready` | `connect`, `disconnect`, `start`, `build`, `terminate`, `loadDeadline`, `frameLoad`, `viewAnnounced`, `announced`, `viewReady`, `workerVerdicts`, `dispatchStarted`, `dispatchEnded` |
| `terminated` | `connect`, `disconnect`, `start`, `build`, `buildTerminationDue`, `terminate`, `dispatchStarted`, `dispatchEnded` |
<!-- generated:end -->

<!-- generated:begin lifecycle-diagram -->
```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> idle: build, connect, disconnect, dispatchEnded, dispatchStarted, start, terminate
    idle --> loading: build, connect
    idle --> terminated: build, connect, terminate
    loading --> loading: announced, build, built, connect, dispatchEnded, dispatchStarted, fileChecked, frameLoad, terminate, viewAnnounced, viewReady, workerVerdicts
    loading --> ready: announced, frameLoad, viewReady, workerVerdicts
    loading --> terminated: announced, build, buildFailed, fileChecked, frameLoad, loadDeadline, terminate, viewAnnounced, workerVerdicts
    loading --> idle: build, connect, disconnect
    ready --> terminated: announced, build, frameLoad, terminate, viewAnnounced
    ready --> idle: build, connect, disconnect
    ready --> loading: build
    ready --> ready: connect, dispatchEnded, dispatchStarted, frameLoad, loadDeadline, terminate, viewReady, workerVerdicts
    terminated --> idle: build
    terminated --> loading: build
    terminated --> terminated: build, buildTerminationDue, connect, disconnect, dispatchEnded, dispatchStarted, terminate
```
<!-- generated:end -->

<!-- generated:begin lifecycle-inputs -->
| Input | From | Generation it carries | States it can arrive in | Modes | Fields |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `connect` | connectedCallback | — | any | any | `ctx: BuildContext` |
| `disconnect` | disconnectedCallback, adoptedCallback | — | any | any | — |
| `start` | start() | — | any | any | — |
| `build` | reset(), start() | — | any | any | `ctx: BuildContext` |
| `built` | the build effect | always | `loading` | any | `prepared: unknown` |
| `buildFailed` | the build or attach effect | always | `loading` | any | `reason: string` |
| `buildTerminationDue` | the task effect | always | `terminated` | any | — |
| `terminate` | terminate(), the element's own terminations, the executor | when armed in an environment | any | any | `reason: string`, `notices?: readonly Notice[]` |
| `fileChecked` | the check of the served file | always | `loading` | `strict` | `finding: string \| null` |
| `loadDeadline` | the load deadline | always | `loading`, `ready` | any | — |
| `frameLoad` | the wrapper's load event | always | `loading`, `ready` | any | `stillOurs: boolean`, `guest: window \| null` |
| `viewAnnounced` | the host page's message listener | always | `loading`, `ready` | `strict` | `source: window`, `finding: string \| null` |
| `announced` | the host page's message listener | always | `loading`, `ready` | `cooperative`, `worker` | `valid: boolean`, `refusal: string \| null`, `port: unknown`, `source: window` |
| `viewReady` | the view port's VIEW_READY | always | `loading`, `ready` | `strict` | `height: unknown`, `stillStyleRefused: boolean`, `wrapperStyleRefused: boolean` |
| `workerVerdicts` | the view port's WORKER_VERDICTS | always | `loading`, `ready` | `strict` | `finding: string \| null` |
| `dispatchStarted` | the executor | — | any | any | `reason: string` |
| `dispatchEnded` | the executor | — | any | any | — |
<!-- generated:end -->

<!-- generated:begin lifecycle-effects -->
| Effect | What it does | Fields |
| :--- | :--- | :--- |
| `teardown` | host.ts, `_teardown` without its generation and pending-termination lines, which are the reducer's | — |
| `discardWrites` | the guest writes' overlay is dropped | — |
| `build` | prepares the build; then `built`, or `buildFailed` if it threw | — |
| `attach` | the prepared build becomes the element's | `prepared: unknown` |
| `checkFile` | sealed mode: the check of the served file; then `fileChecked` | — |
| `startLoadDeadline` | arms the load deadline (LOAD_TIMEOUT_MS) | — |
| `stopLoadDeadline` | stops the load deadline | — |
| `sendInitView` | strict and sealed mode, at the view's announcement: the view (`target`, the window that announced itself) gets its ports (`_setupStrictChannels`) | `target: window` |
| `openChannel` | cooperative and worker mode: the announced port, or none (`_setupChannel`) | `port: unknown` |
| `closePort` | an announced port no build takes | `port: unknown` |
| `checkView` | the view's size and still-style warnings (R1:R3-1) | `height: unknown`, `stillStyleRefused: boolean`, `wrapperStyleRefused: boolean` |
| `flush` | what waited for `ready` goes to the port (`_flushQueues`) | — |
| `startWatchdogs` | the guest's and, in strict mode, the view's | — |
| `startAutoResize` | the resizer, made by the attach, writes from now on: the newest report the build sent, then each later one | — |
| `warn` | a console warning | `text: string` |
| `warnForeignDocument` | once per element (CB7) | — |
| `dispatch` | one of the lifecycle's two events | `event: 'ready'`<br>`event: 'terminated'`, `reason: string` |
| `notice` | a line, as 'sandbox-log' | `notice: Notice` |
| `step` | a nested step, synchronously | `input: LcInput` |
| `task` | a step in a task of its own | `input: LcInput` |
<!-- generated:end -->

## Budgets

<!-- describes: budgets:channels sig:31a2 -->

Everything the guest can make the host page, the view or the network do goes through a **channel**, and every channel has
a bound in count, bytes and time. The surfaces a guest can reach are listed once (the egress table), each with how it is
handled and the modes that have it (sealed mode has every surface of strict mode's but the bridge frame's); the bounds
are listed once per channel (`CHANNEL_BUDGETS`), each naming the constants behind it in the limits registry, and what it
reaches of the network in sealed mode, which is nothing from the guest's worker (the host page's policy does not reach the view, so its endpoint receives nothing from it: the
CSP channel's row), and from the view only the URLs the
embedder lists in `links`, each opened by the host page on the user's click on a marked link (a choice among them, and
its time); a test fails on a surface that relays, budgets or caps and
belongs to no channel. A bound that depends on the
platform (the view shares the host page's thread on Firefox, WebKit and Android) is stated as a bound, with the embedder's
way out: `terminate()`, or removing the element. One gap is open (owner, 2026-10-21: backlogged, not
mitigated now): on desktop Chromium the view's liveness ping ends a healthy sandbox on one long stall
([S79](docs/backlog/S79.md#s79)). The
tables are in the API reference: [Limits](docs/API.md#limits) and
[Budgets](docs/API.md#budgets).

## Module map

Each file of `src/` with the build it is part of (every build, the network build only, or none: a registry the tests and
the docs read) and the role its header comment gives.

<!-- generated:begin module-map -->
| Module | Build | Role |
| :--- | :--- | :--- |
| `src/csp-directives.ts` | every build | The capabilities (sandbox flags and Permissions Policy features) an embedder can grant the guest |
| `src/devtools.ts` | every build | Logs one sandbox's `sandbox-log` lines to the host page's console, safely |
| `src/host.ts` | every build | The `<web-sandbox>` custom element |
| `src/index.ts` | every build | Public entry point of the package, as built by default: the default build, which has sealed mode alone |
| `src/network.ts` | network | Public entry point of the package built with the network modes |
| `src/sealed.ts` | every build | The public API of sealed mode: what every build of the package exports |
| `src/lib/app-start.ts` | every build | The reading of `start(app, grants)`'s two arguments (design 01, "start(app, grants)"; I2, I17) |
| `src/lib/app-surface.ts` | none (a registry) | Every public member of the element, classified by what it does with the element's one app (design 01; I1, I3) |
| `src/lib/auto-resize.ts` | every build | Content auto-sizing, host side |
| `src/lib/bridge-frame.ts` | network | The fetch bridge's frame, host side |
| `src/lib/build-findings.ts` | every build | What sealed mode's passes over guest content find, where they run outside the host page, that ends the build (design 03, "A thinner host" and "Reasons that come from a parse") |
| `src/lib/build-flag.ts` | every build | The build flag of the network modes |
| `src/lib/build-modules.ts` | none (a registry) | Which build each module of src/ belongs to: the allowlist of the default build, with its domain enumerated |
| `src/lib/capabilities.ts` | every build | Filtering of the capabilities an embedder lists: the allowed ones are kept, every other one dropped with a warning |
| `src/lib/code-from-strings.ts` | every build | Code from strings in the guest's worker |
| `src/lib/config-schema.ts` | every build | The config schema |
| `src/lib/connect-facts.ts` | none (a registry) | What each engine does with a `connect-src` source, as one table |
| `src/lib/cookie-facts.ts` | network | Which cookies each engine sends with a request of the sandbox, as one table |
| `src/lib/css-references.ts` | every build | URL references in CSS |
| `src/lib/document-check.ts` | every build | The check of the served file (design 03, "The check of the file"; design 05, row 3.3) |
| `src/lib/document-digest.ts` | every build | The digest of `sealed-document.html` this copy of the library was built with (design 03, "The check of the file" and "A file of another version") |
| `src/lib/document-url.ts` | every build | `documentUrl` (design 03, "The public surface"): where the embedder serves `sealed-document.html`, sealed mode's view |
| `src/lib/egress.ts` | every build | The egress table |
| `src/lib/element-events.ts` | every build | The element's events |
| `src/lib/engine-ledger.ts` | none (a registry) | The engine-difference ledger |
| `src/lib/entry-imports.ts` | every build | The import expressions of a strict or sealed entry |
| `src/lib/environment-check.ts` | every build | The environment check |
| `src/lib/environment.ts` | every build | The resources of one environment, declared once |
| `src/lib/fetch-bridge.ts` | network | The host-mediated fetch bridge, host side |
| `src/lib/fetch-method.ts` | every build | The reserved method `sandboxFetch()` calls, and the refusal it answers with: every build has them |
| `src/lib/file-rewrites.ts` | network | What a file store of the network modes reads of the app's files in the host page |
| `src/lib/files.ts` | every build | The host side of file delivery: path validation, the MIME table and the store that lives on the element |
| `src/lib/frame-documents.ts` | every build | What every frame of the library's has in common, in both builds |
| `src/lib/frames.ts` | none (a registry) | The frame table |
| `src/lib/guest-bytes.ts` | every build | A guest write's content as the embedder gets it (design 02, "GuestBytes"; I9) |
| `src/lib/guest-values.ts` | none (a registry) | Every value the public API hands the embedder, classified by who chose it (design 02, "One registry of guest values"; I10) |
| `src/lib/guest-writes.ts` | every build | Guest writes, host side: the overlay of one environment |
| `src/lib/host-passes.ts` | none (a registry) | The host realm's passes over guest content, as data |
| `src/lib/host-site.ts` | network | The host page's origin and its site for cookies |
| `src/lib/html-sinks.ts` | network | The element's HTML sinks on a host page that enforces Trusted Types, which only the network modes write |
| `src/lib/import-map.ts` | network | The guest's own import maps |
| `src/lib/in-bridge-frame.ts` | network | The fetch bridge's frame, frame side: the only code that performs a request of the bridge |
| `src/lib/in-sandbox-files.ts` | every build | The guest side of the registered files, `sandboxFiles`, and of the guest writes |
| `src/lib/in-sandbox-script.ts` | every build | The guest bootstrap of every mode |
| `src/lib/in-sandbox-view.ts` | every build | Strict mode's view and worker prelude |
| `src/lib/inherited-context.ts` | none (a registry) | The host page's context, as data |
| `src/lib/lifecycle-transitions.ts` | none (a registry) | The transitions the lifecycle reducer can make |
| `src/lib/lifecycle.ts` | every build | The lifecycle of `<web-sandbox>` as one pure reducer, and the executor that applies its effects |
| `src/lib/limits.ts` | none (a registry) | The limits registry: every numeric bound the docs state, once, with its value, what it bounds and where it is enforced |
| `src/lib/links.ts` | every build | `links`, the embedder's list of URLs a click opens (design 02, "links |
| `src/lib/load-kinds.ts` | every build | Which file types each kind of load admits: the one table that both the policy and reference resolution read |
| `src/lib/long-timer.ts` | every build | The one timer for a delay that a config or a caller chooses |
| `src/lib/markup-references.ts` | network | Markup references to registered files |
| `src/lib/markup-scripts.ts` | network | Finds whether guest markup asks to run script |
| `src/lib/minted-errors.ts` | every build | The errors the library makes in the host's realm, and what a guest receives for each |
| `src/lib/mode-limits.ts` | none (a registry) | The limits of the modes, each stated once |
| `src/lib/module-specifiers.ts` | network | The module graph |
| `src/lib/network-config.ts` | network | The network modes' part of the config schema |
| `src/lib/network-host.ts` | network | The element's part of the network modes |
| `src/lib/network-install.ts` | network | Installs the network modes |
| `src/lib/network-modes.ts` | every build | The seam between the element and the network modes |
| `src/lib/network-types.ts` | network | The types of the network modes |
| `src/lib/origin.ts` | network | The one parser for an origin an embedder lists |
| `src/lib/policy-check.ts` | every build | Sealed mode's policy and its check (design 03, "The policies in force" and "What the policy check provokes"; I18) |
| `src/lib/presets.ts` | none (a registry) | Presets: the scenarios the playground offers for manual testing, and the payloads and rules the regression specs run |
| `src/lib/rate-limit.ts` | every build | The one rate limiter of the library's per-second limits that refuse |
| `src/lib/realms.ts` | none (a registry) | The realms registry |
| `src/lib/reasons.ts` | every build | The texts the element gives |
| `src/lib/references.ts` | every build | What names a registered file in markup and in CSS |
| `src/lib/request-gate.ts` | network | The request gate of strict, cooperative and worker mode |
| `src/lib/rpc.ts` | every build | β — a typed, bidirectional RPC broker that rides the MessageChannel already connecting host and guest |
| `src/lib/sandbox-log.ts` | every build | The detail of the element's 'sandbox-log' event |
| `src/lib/sealed-document.ts` | none (a registry) | Sealed mode's served document, `sealed-document.html` (design 03, "Inside the file") |
| `src/lib/sealed-reach.ts` | none (a registry) | Everything a sealed guest can reach, classified against every row of INHERITED_CONTEXT |
| `src/lib/srcdoc-documents.ts` | network | The `srcdoc` documents of the network modes, which the element writes through the one HTML sink of the library's (html-sinks.ts, setLibrarySrcdoc) |
| `src/lib/srcset.ts` | network | The URLs of a `srcset` attribute |
| `src/lib/startup-gates.ts` | every build | The start-up gates (design 03, "The start-up gates"; I15) |
| `src/lib/startup-verdicts.ts` | every build | What the host page reads of the view's announcement and of the worker's verdicts (design 03, "The start-up order") |
| `src/lib/structured-size.ts` | every build | The one measure of the byte budgets on log lines and RPC messages: how many bytes structured clone copies for a value |
| `src/lib/style-markup.ts` | every build | Guest markup the view's parser reads with no `style` attribute and no `<style>` element in it |
| `src/lib/trusted-types.ts` | every build | The name of the library's Trusted Types policy, and the refusal of it, in both builds |
| `src/lib/utils.ts` | every build | Small helpers shared across the library |
| `src/lib/view-passes.ts` | every build | Sealed mode's passes over the app's files that run in the view, not in the host page (design 03, "A thinner host"; HOST_PASSES, host-passes.ts, says per mode where each pass runs) |
| `src/lib/violation.ts` | every build | CSP violation reports from the guest |
| `src/lib/watchdog.ts` | every build | Liveness watchdog for one frame generation |
| `src/lib/worker-bootstrap.ts` | network | Worker mode's frame bootstrap: stringified and injected into the sandbox frame |
| `src/lib/worker-globals.ts` | every build | What guest code may find on a worker's global object, in worker mode, in strict mode and in sealed mode |
| `src/lib/csp/csp-generator.ts` | network | The guest policy of the network modes |
| `src/lib/csp/host-connect.ts` | network | The host page's `connect-src`, as far as the library needs it |
| `src/lib/csp/host-trusted-types.ts` | network | The host page's Trusted Types directives, as far as the library needs them (INHERITED_CONTEXT.trustedTypesRequirement) |
| `src/lib/csp/origin-kinds.ts` | every build | The kinds of load a policy has a directive for, the directive of each, and the empty policy |
| `src/lib/csp/origins.ts` | network | `origins`: what the embedder may open in the guest policy |
| `src/lib/csp/policy-text.ts` | network | The host page's Content-Security-Policy as text (`hostContentSecurityPolicy`), split into its policies |
| `src/lib/csp/script-hash.ts` | every build | The CSP hash-source of a script, computed synchronously on the host |
<!-- generated:end -->

## The playground

`bun run dev` serves the playground at `http://localhost:4444/playground/index.html` (`strictPort`), on the Vite dev
server (`vite.config.ts`), which transpiles the TypeScript sources on the fly. `bun run test:unit` runs vitest alone and
`bun run test:e2e` Playwright alone (add `--project=chromium` for one browser); use `bun run test`, not `bun test`, which is
Bun's built-in runner. The other commands are in [CONTRIBUTING.md](CONTRIBUTING.md).

- **Presets.** One scenario list serves both the playground and the regression specs: one definition per attack
  (payload, rules, research folder) in `src/lib/presets.ts`. The regression specs run the very same presets
  (`fromPreset()` in `test/e2e/presets.ts`), and a unit test fails if a security preset has no spec. The playground opens
  on a sealed-mode demo, the default mode; every preset names the mode it was written for, and says whether to use "Run
  Code" or "Run as HTML".
- **Code editor and rules editor.** The editor holds the guest's JavaScript; the rules editor holds the configuration as
  JSON (execution mode, capabilities, the `origins` the guest may load from).
- **Logs.** The `console.log` output and the security events from within the sandbox.
