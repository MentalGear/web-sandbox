# ADR-008: Sealed mode — the default has no network

**Status**: Accepted · **Date**: 2026-10-24 · Amended by [ADR-009](ADR-009-network-modes-build-flag.md): the package as
built by default holds sealed mode alone, and strict, cooperative and worker mode are in a build only with its flag on.
What this record says of strict mode describes that build. Amended by [ADR-010](ADR-010-served-document.md): sealed
mode's view is the served file `sealed-document.html`, under the file's constant `<meta>` policy; the host page's policy
does not reach the view or its worker, and a header on the file's response is the policy that can.

## Context

Strict mode ([ADR-005](ADR-005-strict-mode.md)) took guest script out of every document, and the review rounds that
followed found no data finding in it through R2 to R5. The S74 board's passes then reviewed it on a realistic host page,
and the data findings came back, one more each pass: 2, 3, 4 and 5 in BD1 to BD4
([research 22](research/22_review_trajectory/README.md)). Every one of them that reached strict mode needed one of its
two network options, `origins` or `fetchBridge`, except two that were fixed for every mode by a construction (BD2:ISO-1,
BD2:CHL-1) and one docs example (BD4:NEW-2). They came from the code that adapts the network to the host page: the
host-site decision, the narrowing by the host page's `connect-src`, the cookie and connect fact tables. That code
predicts what the browser will do on the host page, and each prediction was a new place for a finding.

Research 22's trigger asked for a default whose review does not depend on that code.
[Research 24](research/24_sealed_mode/README.md) measured what would remain if the default had no network at all: the
same view, worker, renderer and bootstrap, with no network code on the build's path, and a policy that admits no network
source. About 2 500 lines of `src/` leave the default's path, and the host page is asked one fact, whether it has what
cross-origin isolation unlocks (`crossOriginIsolated`, or a `SharedArrayBuffer` constructor), only to refuse.

## Decision

**`mode: 'sealed'` is the default. It is strict mode with no network.** A config that names no `mode` is sealed. Strict
mode keeps its network and is named with `mode: 'strict'`.

```js
sandbox.start({ entry: 'main.js', files });                                                       // sealed: no network
other.start({ entry: 'main.js', files }, { mode: 'strict', fetchBridge: { allow: ['https://api.example'] } }); // the network
```

1. **No network, by construction.** The view's policy is the served file's constant `<meta>` (`POLICY_DIRECTIVES`,
   [ADR-010](ADR-010-served-document.md)), which has no input at all: every fetch directive is `'none'`, or `blob:` for
   the view's own files, and `connect-src` is `'none'` (the worker reads its files with `sandboxFiles.read()`, which
   makes no request). The build takes a
   path of its own (`_prepareSealedFrame`) that reaches no host-site, host-policy, origin-parsing or bridge code; the
   worker has no `fetch`, `XMLHttpRequest` or `WebSocket` at all (`SEALED_WORKER_GLOBALS` is strict mode's allowlist
   without `NETWORK_WORKER_GLOBALS`, so `typeof fetch === 'undefined'` on every engine, and calling one is a
   `ReferenceError`), and no code that could reach the network is in the sealed worker's source: the bootstrap is given no
   request gate (a module of the network build), because a gate over an empty list is a predicate with nothing to admit,
   and the construction one rung up is the name's absence; there is no bridge frame; `sandboxFetch()` stays defined and rejects with `FETCH_NOT_ALLOWED` in the guest's
   realm and sends nothing. (The host's reserved `sandbox:fetch` method stays registered, as before any build, and a guest
   can call it with `bridge.call`; with no bridge in a sealed build it refuses `FETCH_NOT_ALLOWED` and makes no request.) The config schema runs no rule of a network option for a sealed config, so it reads nothing of the host page.
   A policy the library did not write can still be in force beside the file's: a header on the file's response, which
   the view and the worker inherit (`INHERITED_CONTEXT`, `fileHeaders`; the view's policy check ends the build under one
   it provokes, ADR-010), and the host page's own, which governs the element's code in the host page's realm. Every
   check of such a policy that refuses makes the browser report it, to the realm that tried and to that policy's
   `report-uri` or `report-to` endpoint (BD6:ISO-1, BD6:ISO-2). So guest code never reaches such a check, by
   construction: point 2.
2. **No string runs as code, and guest code never makes the browser check the host page's policy.** Before the entry
   runs, the worker's prelude puts the library's own refusal in place of every way the worker compiles a string (`eval`,
   `Function` and the constructor of every function kind, a timer given a string: `CODE_FROM_STRING_SINKS`), an
   `EvalError` with the library's text that never calls the platform; the worker has no other compiler
   (`importScripts`, nested workers, `WebAssembly`, `ShadowRealm` and Trusted Types are off its allowlist or removed).
   `import()` is syntax, and so is every phase of it (`import.source()`, `import.defer()`), so the build refuses an
   entry whose text holds `import` followed by `(` or `.`, with the reason `entryImport` (the view's `script-src` admits
   no module, so no import could load anything; in a classic script a static import and `import.meta` do not compile);
   the scan is linear in the entry. The element's own code, in the host page's realm, hands nothing of the guest's to a
   parser, a loader or a markup sink of that realm, which the browser would check against the page's policy: every
   function of it that receives guest content is a row of `HOST_PASSES`, the third side of the class-A table
   (`SEALED_REACH`, `host`). A sealed config with
   `scriptUnsafe: true` is refused whole, with the reason `sealedScriptUnsafe`, as one with a network option is. With
   the allowlist (which has no request maker) and no gate to ask, nothing guest code does in the worker reaches a check of the inherited list: no
   violation, no engine message, no report. What would still raise one there is relayed and stopped by the bootstrap's
   first listener, and the fields of `SecurityPolicyViolationEvent` read blank to guest code. The view runs no guest
   code, and applies the guest's styles through the CSSOM, which no `style-src` checks: its parser is never given a
   `style` attribute or a `<style>` element (ADR-005, "The renderer"), so no `style-src` in force, the file's (which has
   no `'unsafe-inline'`) or a header's, needs anything for them or reports any of them. The library's loads of
   registered files are checked against the file's policy, which admits `blob:`, and against a header on the file,
   whose refusal of one the policy check sees and ends the build for ([ADR-010](ADR-010-served-document.md)).
3. **A sealed config that names a network option is refused.** `origins` or `fetchBridge`, with any value but
   `undefined`, with `mode: 'sealed'` written or with no `mode`, refuses the whole config: nothing of it is applied, and
   the sandbox terminates with the reason ``origins and fetchBridge open the network, which sealed mode (the default)
   does not have: set `mode: 'strict'` ``. It is never read as strict mode (one key would change the mode, and open the
   network, where a reader of the config cannot see it) and never stripped (an app that relied on its network would
   lose it quietly). An option outside its modes is otherwise ignored with a warning; that rule fits options that only
   narrow, and these two would widen the mode.
4. **The types say the same.** `SandboxConfig` is a union keyed by `mode`. `SealedSandboxConfig` is the member with an
   optional `mode`, `origins?: never`, `fetchBridge?: never` and `scriptUnsafe?: false`; `StrictSandboxConfig`, `CooperativeSandboxConfig` and
   `WorkerSandboxConfig` require their `mode` and extend `NetworkSandboxOptions`, which carries `fetchBridge`. So `{}`
   is a sealed config, and `{ origins }` or `{ fetchBridge }` without `mode: 'strict'` is a type error.
5. **No WebAssembly** in sealed mode, as in strict mode: the worker's `WebAssembly` stays deleted. WebKit does not stop a
   pure WebAssembly loop when the worker is terminated or its frame removed (research 24, M4), so `terminate()` would
   lose its promise there. An `allowWebAssembly` opt-in may follow once that residual is accepted or fixed.
6. **The review board's scope is sealed mode** at its default configuration, with its own opt-ins (`allowAnimations`,
   `allowAutoplay`, `guestWrites`, `autoResize`, `watchdogTimeout`, `capabilities`,
   `callLimits`). A data finding that reaches only strict mode's network options does not count against a clean pass:
   it is fixed, or documented as a limit of those options, as cooperative mode's findings are
   ([S74](backlog/S74.md#s74)).

## Alternatives considered

- **Keep strict mode the default, sealed opt-in.** The board would keep reviewing the network code at the default, and an
  embedder who needs no network would still have to know to ask for less.
- **Infer strict mode from `origins` or `fetchBridge`.** A config's mode would depend on which keys it names, and
  `{}` would match two members of the union; one added key would open the network silently.
- **Drop the network options from a no-mode config, with a warning.** An app written for strict mode would build and
  lose its network at run time, with one console line to say so.
- **A served-document mode** ([research 20](research/20_served_document_mode/README.md)), with a document of its own
  origin instead of `srcdoc`. Shelved: sealed mode answers research 22's trigger with the code that exists.

## Consequences

- **What leaves the default's path**: the host-site and host-policy decisions, the cookie and connect fact tables,
  `origins` parsing, the fetch bridge and its frame, the request gate (its code is not in the default build), network URLs in the renderer
  (research 24, §1). Each row of the host page's inherited context does not apply in sealed mode, is reduced, or
  remains, each that remains failing closed with a reason, closed by construction (`permissionState`; `secureContext`: the worker
  keeps nothing only a secure context has and reads `isSecureContext` as false, on every engine), or costing availability
  only ([THREAT-MODEL](THREAT-MODEL.md#the-host-pages-context)). Every name a sealed guest can reach is classified against
  every row ([`SEALED_REACH`](THREAT-MODEL.md#what-a-sealed-guest-can-reach-row-by-row)).
- **What an embedder sees**: an embed with no `mode` and no network option builds sealed mode, the same view, worker and
  API, and a script in its `html` still never runs. One with `origins` or `fetchBridge` and no `mode` is refused with
  the reason above, and a type error in TypeScript; the fix is `mode: 'strict'`
  ([migration](API.md#migrating-to-sealed-as-the-default)). A sealed guest has no `fetch`, `XMLHttpRequest` or `WebSocket`
  (`typeof fetch === 'undefined'`; feature-detect, do not catch a refusal); `sandboxFiles.read()` reads a file.
- **What the app gives up**: every request, every string run as code (`eval`, `new Function`, a timer given a string:
  each throws the library's `EvalError`), `import()` and its phases (bundle the modules into the entry), an initial view
  longer than one render (`htmlTooLong`: render the rest from the entry), and `execute()`. The only code of the host page it can run is the host methods of the grants, so those
  methods are the whole surface an attacker reaches: copy arguments with spread and validate each one. What else reaches
  the host page is the app's data and attacker text: its log lines (`sandbox-log`), the details of `violation` events,
  its guest writes (`fileswritten`) and the auto-resize height. None is a request or runs code, and an embedder that
  forwards one to a network sink, an error reporter or analytics gives the app a channel to whoever reads it
  ([API.md](API.md#app-to-host)).
- **Two modes share one view**, its bootstrap and its renderer (in the served file in sealed mode, in a `srcdoc`
  document in strict mode), so drift between them is the risk. The tests that hold sealed mode to "no network" each
  fail if a network path reaches it, whatever the path (research 24's test plan): the type and the schema
  (`test/unit/sealed-mode.test.ts`), the policy template over every subset of file kinds (the same file), the build's
  wiring and a call-graph scan of its path (`test/unit/sealed-build.test.ts`), the default
  (`test/unit/default-mode.test.ts`, `test/e2e/default-mode.spec.ts`), and on Chromium, Firefox and WebKit a listener
  that must see nothing from every request maker the guest can reach (`test/e2e/sealed-no-network.spec.ts`), the
  realistic host's report endpoint, which must receive nothing from the same makers and every code-from-string sink
  (`test/e2e/sealed-host-policy.spec.ts`), and the directive matrix on the realistic host. The strict specs that use no
  network run in both modes, except those that drive their guest with `execute()`, which sealed mode does not run
  (`test/e2e/view-modes.ts`).

### Revisit if

- WebKit stops a pure WebAssembly loop on termination, or the owner accepts that residual: then `allowWebAssembly`;
- an app needs a host-pushed file other than a raster image without a rebuild, or more than the 8 MiB file quota;
- a finding reaches sealed mode through the host page's context: then the row of `INHERITED_CONTEXT` it belongs to, and
  the construction that closes it in every mode.

History: [what this ADR replaced, verbatim](archive/adr/ADR-008-history.md).
