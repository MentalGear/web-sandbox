# API migrations

History, not current state. What changed for an embed written against an earlier shape of the API, as [docs/API.md](../API.md)
told it when the changes were made; the three tables are kept as they were. The package is not published yet, so no
released version needs them. The API reference says what holds now; this file is not kept in step with it (see the
[archive's rules](README.md)).

## Migrating to one app per element

What changes for an embed written against `setConfig()`:

| You have | Now | What to do |
| :--- | :--- | :--- |
| `setConfig(config)`, with `registerFiles()` before or after it | [`start(app, grants)`](../API.md#startapp-grants), once per element. The app is its own content (`html`, `entry`, `files`); the grants are everything you decide (`mode` and its options, `methods`) | split the config: what the app's author wrote goes in the first argument, what you allow in the second |
| `expose(name, fn)` and `unexpose()` | `grants.methods`, copied when `start()` is called | give every host method to `start()` |
| a second `setConfig()`, a `load()`, or other files, on the same element | an element runs one app; `reset()` builds that app again, and a second `start()` throws | make a new element for another app or other grants; `started` says whether an element has its app |
| a config the element could not take ended with `terminated` | `start()` throws a `TypeError` and nothing is stored | catch it where you call `start()` |
| `execute(code)` | only in the network build ([Builds](../API.md#builds)) | call a method the app publishes with `bridge.expose()`, or use that build |
| a listener for `sandbox-log`, `violation`, `fileswritten`, `fileschanged` or `fetch` on an ancestor or on `window` | these events do not bubble | listen on the element, or in the capture phase |
| `commitGuestWrites(paths)` | [`commitGuestWrites(writes)`](../API.md#commitguestwriteswrites-options) takes the values `listGuestWrites()` returned and commits all of them or none; it answers `false` when one is stale | list, check and commit the values; on `false`, list again |
| a pending write's `content` as a `Uint8Array`, or a write posted or cloned as it is | `content` is a `GuestBytes`, which is not cloneable | `content.bytes()` for the bytes (post these), `text()`, `image()` to show a raster image, `save()` to let the user keep the file |
| in the guest, `sandboxFiles.write(path, { content, type })` | refused with `INVALID_FILE`: a write's type is its path's | name the file by the type it has |
| a `Blob` or a `File` among the arguments or the result of `call()` or of a host method, in either direction | refused (`ARGS_NOT_TRANSFERABLE`, `RESULT_NOT_TRANSFERABLE`), and so is a resizable `ArrayBuffer` | send the bytes (`await blob.arrayBuffer()`) |
| `call<T>()` and `callWithTimeout<T>()` | both answer `Promise<unknown>` | narrow the result in your code: it is the guest's data |

## Migrating to sealed as the default

What changes for an embed written when strict mode was the default:

| You have | Now | What to do |
| :--- | :--- | :--- |
| no `mode`, and no `origins`, `fetchBridge`, `scriptUnsafe: true`, no `execute()` and `html` of at most 262144 characters | sealed mode: the same view, worker and API, nothing visible changes. A `<script>` or `on…` handler in `html` behaves as in strict mode: it never runs, and the one warning says `sealed mode (the default) runs no script in html; …`. A sealed guest has no `fetch`, `XMLHttpRequest` or `WebSocket` (`typeof fetch === 'undefined'`), so a guest that calls `fetch()` throws a `ReferenceError` where it was refused before: read a file with `sandboxFiles.read()` or `text()`, and feature-detect the names rather than catching | an app that fetched its own files, or that tried the network and handled the refusal: read the files with `sandboxFiles`, drop the network code, or use `mode: 'strict'` in the network build |
| no `mode`, with `origins` or `fetchBridge`, in a build with the network modes | refused: `start()` throws, nothing is stored, with the message `` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` ``; in TypeScript, a type error | add `mode: 'strict'` |
| no `mode`, with `origins` or `fetchBridge`, or any config with `mode: 'strict'`, `'cooperative'` or `'worker'`, in the default build (the package as built by default: [Builds](../API.md#builds)) | refused: `start()` throws, nothing is stored, with the message `strict, cooperative and worker mode, origins and fetchBridge are the network modes, which this build of the package does not have: build it with WEB_SANDBOX_NETWORK_MODES=1 (WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib)`; in TypeScript, a type error | build the package with the flag, or drop the network options and stay in sealed mode |
| no `mode`, with `scriptUnsafe: true` (which `execute()` needs) | refused: `start()` throws, nothing is stored, with the message `` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'`, in a build with the network modes (WEB_SANDBOX_NETWORK_MODES=1) ``; in TypeScript, a type error. Sealed mode runs only the app's `entry`: without `scriptUnsafe`, `execute()` does nothing | add `mode: 'strict'`, in a build with the network modes |
| no `mode` (or `mode: 'strict'`), with `html` longer than 262144 characters (`VIEW_RENDER_MAX_LENGTH`) | refused in both modes: `start()` throws, nothing is stored, with the message `html is longer than 262144 characters, the most the view renders at once: render the rest from the entry` | render the rest from the entry, in renders of at most that size |
| no `mode` (or `mode: 'strict'`), with `links` that break one of its rules | refused in both modes: `start()` throws, nothing is stored, with the message `links is refused: …` and the rule (see [Links](../API.md#links)) | list each URL as `new URL(url).href` spells it, `https:` and without credentials, at most `MAX_LINKS` of them |
| no `mode`, in the network build, on an element registered without `documentUrl` (`defineWebSandbox({})`) | refused: `start()` throws, nothing is stored, with the message `sealed mode's view is the served sealed-document.html, and this element was registered without documentUrl: pass it to defineWebSandbox() (see docs/API.md#registering-the-element)` | serve the file and pass its URL to `defineWebSandbox()`, or name a network mode |
| `mode: 'strict'`, `'cooperative'` or `'worker'`, in the network build | unchanged | nothing |
| TypeScript that types a config with no mode as `StrictSandboxConfig` | `mode` is required there | add `mode: 'strict'`, or type it `SealedSandboxConfig` |
| a host page policy that lists origins for the sandbox in `img-src`, `connect-src` and so on | sealed mode needs none of them | keep `blob:`; drop the origins if nothing else of the page needs them |

## Migrating to the served document

What changes for an embed written when sealed mode's view was a document the element wrote into your page
([Registering the element](../API.md#registering-the-element) has each rule in full):

| You have | Now | What to do |
| :--- | :--- | :--- |
| `defineWebSandbox()`, or `defineWebSandbox('my-sandbox')` | `defineWebSandbox({ tagName, documentUrl })`: one object. In the default build `documentUrl` is required, and anything else throws a `TypeError` that names the rule ([the refusals](../API.md#define-refusals)) | serve the package's `sealed-document.html` (`web-sandbox/sealed-document.html`, `dist/sealed-document.html`) from your site, unchanged, and give its URL once: `defineWebSandbox({ documentUrl: '/static/sealed-document.html' })` |
| nothing to serve for the sandbox | sealed mode's view is that file, framed by its URL. The element compares it with the digest the library was built with where it can read it, and the view states its version; a file of another version, or a changed one, ends the build with its own reason | copy the file with every version of the package, to a URL that changes with the version, served as `text/html` |
| a site-wide `Content-Security-Policy`, `Content-Security-Policy-Report-Only` or `X-Frame-Options` header | on the file's response it ends the build: the view and its worker would run under it, and its endpoint would receive their refusals (`the file at documentUrl is served with …`, or `the view of the file at documentUrl runs under …`) | serve the file's path without those headers, and with no `frame-ancestors`, whatever its sources; on another origin, list them in `Access-Control-Expose-Headers` so that the check of the file names them |
| for sealed mode, the view bootstrap's hash in your page's `script-src`, `blob:` in its `worker-src`, the library's style hashes | your page's policy does not reach sealed mode's view, which runs under the file's own policy. It must admit `documentUrl` in `frame-src`; admitting it in `connect-src` too lets the element check the file before it frames it | add `documentUrl` to `frame-src` (and `connect-src`); keep the hashes only for strict mode ([Host page policy](../API.md#host-page-policy)) |
| the network build, registered with no argument | an element registered without `documentUrl` runs the network modes only: `start()` of a sealed app throws | pass `documentUrl` if the page starts sealed apps |
| a host page that is not on `http:` or `https:` (a `file:` page, an extension's page, an app shell's own scheme) | `documentUrl` is `http(s)`, or a URL of the page's own origin where that origin is neither opaque nor an extension's | where the refusal says so, name an `http(s)` copy of the file |
| a listener that waits for `ready` and then for `terminated` when the guest's worker cannot start (your page's policy refuses `blob:` workers, or the entry is refused) | such a build is never `ready`: it ends with `terminated` alone, since `ready` waits for the worker's start-up verdicts | listen for `terminated` from the start, not only after `ready` |
| code that matches the reason of a strict view that reloaded (`the sandbox view stopped responding`, after the liveness budget) | it ends at once, with `the guest frame announced itself again (it reloaded or rewrote its document)` | match the new reason |
| a quiet browser console on a sealed start | each sealed start logs the refusals of the library's own canaries (its start-up gates and its policy check), which no script can read or silence | nothing in production; a test that asserts a quiet console leaves out the lines that name `canary.invalid`, `gate.invalid` and the file's own policy |
| a page with `Cross-Origin-Embedder-Policy: require-corp` and no `Cross-Origin-Opener-Policy: same-origin` | Chromium frames the file; Firefox and WebKit refuse the frame of a file whose response does not opt in | see [the row of that header](../API.md#host-page-policy) |
