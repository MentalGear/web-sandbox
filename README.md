# supra-web-sandbox

A secure, local-first sandbox for untrusted web content, built on opaque origins and a Content-Security-Policy no
guest can change. Sealed mode, the default, needs one static file served beside your app: no backend, and one header
duty, to keep policy headers off that file's path.

**Before you ship, read [Before you ship](docs/API.md#before-you-ship)**: one row for each risk the library cannot remove for you,
what to do about it and where the detail is.

## Overview

Web Sandbox runs untrusted JavaScript and markup in the browser without a backend for isolation. It leans on the browser's
own security primitives (opaque origins and a Content-Security-Policy) instead of a server round-trip.

*   **Secure by default.** [Sealed mode](#modes), the default, runs guest code only in a worker; the visible frame runs no
    guest script, and nothing of either reaches the network: no option of the mode opens it. Every guest runs in an opaque
    origin, with no access to the host origin's storage, Service Workers, DOM or scripts.
*   **Sealed mode alone, unless you build the others in.** The package as built by default holds sealed mode alone;
    strict, cooperative and worker mode, `origins` and `fetchBridge` (the network modes) are behind one build flag
    ([API.md, "Builds"](docs/API.md#builds)).
*   **What it does not cover**: what each mode leaves to the embedder and to the browser is in
    [API.md, "Mode limits"](docs/API.md#mode-limits); the residuals ruled documented, not handled, which some engines or
    the user's acts leave (the undo history, your page's presentation, find-in-page, autofill presence, a cooperating
    frame and the rest), are the rows of [API.md, "Before you ship"](docs/API.md#before-you-ship) and of the
    [threat model](docs/THREAT-MODEL.md#the-host-pages-context).

Terms the docs use (embedder, host page, app, guest, view, served file): [the glossary](docs/API.md#glossary).

## Usage

```js
import { defineWebSandbox } from 'web-sandbox';   // or './src/index.ts' from a checkout

// registers <web-sandbox>: sealed mode's view is the package's sealed-document.html, which you serve unchanged
defineWebSandbox({ documentUrl: '/static/sealed-document.html' });
const sandbox = document.createElement('web-sandbox');
sandbox.start({ html: '<h1>Hello</h1>' });      // the app, once: sealed mode, the default, shows it, runs no script in it
document.body.append(sandbox);                  // it builds once it is in the document
```

The package exports the file as `web-sandbox/sealed-document.html` (`dist/sealed-document.html`): copy it into the
directory your site serves static files from, and give its URL once, at registration
([API](docs/API.md#registering-the-element)); your page's own policy admits it in `frame-src`. How to serve it, and
who is trusted with it: [below](#serving-the-sealed-document).

An element runs one app, given once with `start(app, grants)`: the app's own content (`html`, `entry`, `files`) as the
first argument, and what you allow it (its host methods, `guestWrites`, the other options) as the second. A second
`start()` on the element throws; another app is another element ([API](docs/API.md#startapp-grants)).

**Need the network? Build the package with the network modes, and use `mode: 'strict'`.** Sealed mode has no `origins` and no
`fetchBridge`, and the package as built by default has no other mode: what each build refuses, and how to build the
network build, is in [API.md, "Builds"](docs/API.md#builds). An embed written when strict mode was the default:
[Migrating to sealed as the default](docs/archive/api-migrations.md#migrating-to-sealed-as-the-default).

**Building an app that your page drives?** Saved HTML and CSS plus the app's JavaScript, with your page as its only input
and output: [Building an app in sealed mode](docs/API.md#building-an-app-in-sealed-mode), with a runnable example in
[`examples/sealed-app/`](examples/sealed-app).

Importing the module registers nothing, so you choose the tag name. The element is a block by default; give it a
height. The package is not published yet, so `import … from 'web-sandbox'`
resolves only in a project that links or packs a checkout; from a checkout, import `./src/index.ts` (`./src/network.ts`
for the network build), or build the package
(`bun run build:lib`) and import `dist/index.js`: only the built package has the same `viewScriptHash()` in a build step and in
the browser ([Host page policy](docs/API.md#host-page-policy)). `bun run dev` serves the playground on port 4444 only
(`strictPort`).

**Your page's own policy.** Sealed mode's frame is the served file, whose one policy is its own `<meta>`: your page's
policy does not reach it, and needs only to admit `documentUrl` in `frame-src`, and in `connect-src` so that the element
can check the file (without it there is no check, and one violation per build). The frames of the other modes are
`srcdoc` documents, which inherit the host page's policy; what to allow, per mode, and the refusal each missing piece ends
with: [API.md, "Host page policy"](docs/API.md#host-page-policy).

<a id="serving-the-sealed-document"></a>
### Serving `sealed-document.html`

Sealed mode's frame is `sealed-document.html`, one static file per version of the package: no backend, and no server
configuration beyond serving it ([ADR-010](docs/ADR-010-served-document.md)). The file holds the view, an `<iframe srcdoc>`
where the app's markup renders; a test tool finds the app's DOM in the file's frame's first child frame
(`frame.childFrames()[0]` in Playwright), not in the frame of the element's shadow root.

*   **Serve it unchanged**, as `text/html`, at the URL you give as `documentUrl`, and **with no response header that sets
    a policy on it**: no `Content-Security-Policy`, no `Content-Security-Policy-Report-Only`, no `X-Frame-Options`, and
    no `frame-ancestors`, whatever its sources. A site-wide header reaches it too: leave its path out. The file holds its
    policy in a `<meta>` of its own; a header would apply beside it, and report to its endpoint, so the build ends
    instead. Your page admits `documentUrl` in `frame-src`, and in `connect-src` so that the element can check the file
    before it frames it. A URL that changes with the version (a hashed name, or a query) keeps an old copy out of caches.
*   **What goes wrong ends with a reason.** Where the element can read the file (your page's own origin, or a server that
    allows the read with CORS), a missing file, other bytes (a dev server's script, a minifier, another version's copy,
    your app's own page) end the build with a reason of their own, and nothing is framed; so do those headers, for a
    file on your page's own origin. For a file on another origin the check reads the bytes and the type, and its
    headers only if that server lists them in `Access-Control-Expose-Headers` (`content-security-policy`,
    `content-security-policy-report-only`, `x-frame-options`): expose them. Without that, a policy header is ended
    by the view's own policy check, and `X-Frame-Options` or `frame-ancestors` stop the frame, which ends the build
    with `the document at documentUrl did not answer …`. Where it cannot read the file at all (another origin without
    CORS, a `connect-src` that refuses it, a network failure) there is no check and the build goes on; a frame that then
    never announces its view ends with `the document at documentUrl did not answer …`, whose text lists the causes
    ([`terminated` reasons](docs/API.md#terminated-reasons)).
*   **Whoever answers `documentUrl` is trusted with the app**: it receives the app's files, its ports and, through them,
    the reach of your host methods, as the host that serves the library's script does. On that same origin the file adds
    no one to trust; on a second hostname (a CDN, a bucket behind a name) that host is trusted with every app too.
*   **Bundlers.** The plainest recipe is to copy the file, not import it, into the directory your site serves static
    files from. What bundlers do with it when it is imported as an asset was measured in
    [research 32](docs/research/32_document_asset/README.md): Vite's production build and Next.js serve it unchanged;
    webpack's production build minifies it unless `.html` is an `asset/resource` (or `experiments.html` is off); Rollup
    copies it only with `@web/rollup-plugin-import-meta-assets`, and esbuild and Bun not at all; Vite's dev server
    inserts its client's script into it, and Parcel and Bun's dev server rewrite it, with no setting found. The check of
    the file names a rewritten copy (`documentChanged`).
*   **Which host pages can use it.** Every host page on `http:` or `https:`. Of the others, a browser's `file:` page and
    an extension's page name an `http(s)` copy of the file (sent with `Access-Control-Allow-Origin` for the check to read
    it): beside a `file:` page, whose origin reads `"null"`, the file's guard cannot work, and an extension runs the file
    only as a sandbox page whose guest realms read the extension's files. An Electron app's `file:` page and an app
    shell's own standard, secure scheme can serve the file beside the page (measured on Electron 45 only;
    [research 34](docs/research/34_non_http_host/README.md)).
*   **Under your page's `Cross-Origin-Embedder-Policy`** without `Cross-Origin-Opener-Policy`, Chromium frames the file,
    and Firefox and WebKit refuse the frame of a file whose response does not opt in (Firefox under `credentialless`
    too), so the build ends with `the document at documentUrl did not answer …`. Which header on the file makes them
    frame it is not measured with the library ([ADR-010](docs/ADR-010-served-document.md) has the nearest measurement).
    A page that is cross-origin isolated (both headers), or that has what isolation unlocks without its flag (on
    WebKit, a cross-site frame that sends `require-corp` inside an isolated page has `SharedArrayBuffer` while it reads
    not isolated), is not supported in any mode, because no mode gives a guest `SharedArrayBuffer` or WebAssembly threads,
    and a guest that shared a process with a fine clock and shared memory could read your page's memory (a Spectre-class
    read). If your app is isolated, run the sandbox from a page that is not: a cross-origin frame (Chromium only) or a
    popup without COOP and COEP ([API.md](docs/API.md#cross-origin-isolated-host)).


### Modes

<!-- describes: options, csp:sealed sig:6bcf8de8 -->
| Mode | Guest code runs in | For |
| :--- | :--- | :--- |
| `sealed` (default) | a worker; the view, in the [served file](#serving-the-sealed-document), runs only the library's own script, admitted by its hash, and shows what the worker renders. No network: the file's constant policy admits only `blob:` for the view's files and `connect-src 'none'`, the worker has no `fetch`, `XMLHttpRequest` or `WebSocket` (`typeof fetch === 'undefined'`), and a config that names `origins` or `fetchBridge` is refused | content you do not trust ([ARCHITECTURE](ARCHITECTURE.md#strict-mode-the-worker-and-the-view) describes the view and worker it shares; [API](docs/API.md#modes)) |
| `strict` (network build) | as sealed, with the network options: `origins` and `fetchBridge` (named with `mode: 'strict'`) | content you do not trust that needs the network ([ADR-005](docs/ADR-005-strict-mode.md)) |
| `cooperative` (network build) | the guest document: its scripts, handlers and `execute()` | cooperative content: code that does not attack the page, such as your own, within the [cooperative-mode limits](docs/API.md#cooperative-mode-limits) |
| `worker` (network build) | a worker inside a hidden frame; no markup, code through `execute()` | headless code; frozen, to be folded into strict mode |

Every mode's refusals, defaults and limits are in [API.md](docs/API.md#modes). Strict mode's view and worker, which sealed mode shares:
[ARCHITECTURE.md](ARCHITECTURE.md#strict-mode-the-worker-and-the-view) and [ADR-005](docs/ADR-005-strict-mode.md). The fetch bridge:
[API.md, `fetchBridge`](docs/API.md#fetchbridge) and [ADR-006](docs/ADR-006-fetch-bridge.md).

**Two builds.** The package is sealed mode alone unless it is built with the network modes' flag; the other modes are the
network build ([API.md, "Builds"](docs/API.md#builds)). The review board reviews sealed mode alone: the network modes are
outside its scope ([`OR-2026-10-24-board-scope`](docs/RULINGS.md#or-2026-10-24-board-scope)).

**Browsers.** CI runs the suite on Chromium, Firefox and WebKit, headless; what else was measured, and what was not, is a
record, not a promise of support: [API.md, "Browsers"](docs/API.md#browsers).

## Where things are

*   **Before you ship**: [the checklist](docs/API.md#before-you-ship), one row for each risk the library cannot remove for you.
*   **Reference**: [`docs/API.md`](docs/API.md) lists every option, method, event, refusal code, guest global and limit.
*   **Threat model**: what the sandbox defends, against whom, and what it leaves to the embedder and the browser, property by
    property with the code and the test behind each: [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md). To report a
    vulnerability, see [SECURITY.md](SECURITY.md).
*   **Architecture**: realms, channels, frames, lifecycle and the module map: [ARCHITECTURE.md](ARCHITECTURE.md).
*   **Decisions and design**: the ADRs ([ADR-001](docs/ADR-001-continue-or-adopt.md) argues whether to continue this project
    rather than adopt an existing solution), and the design, its invariants, its reviews and what is built of it:
    [`docs/design/`](docs/design/README.md). Open work is in [`docs/backlog/`](docs/backlog/README.md).

### Topics with a home in the API reference

<a id="auto-sizing"></a>
*   **Auto-sizing** (`autoResize`): [API.md, `autoResize`](docs/API.md#autoresize). **Do not put a confirmation, a permission
    prompt or any control that acts where the element's height decides its position:**
    [the warning](docs/API.md#warning-auto-resize).
<a id="capabilities"></a>
*   **Capabilities** (`capabilities`, `unsafeCapabilities`, `scriptUnsafe`):
    [API.md](docs/API.md#capabilities-and-unsafecapabilities).
*   **Files** and the network build's markup references and module graph: [API.md, "Files"](docs/API.md#files);
    guest writes: [API.md](docs/API.md#guest-writes).
*   **Limits.** What each mode leaves to the embedder and to the browser is in
    [API.md, "Mode limits"](docs/API.md#mode-limits); the ruled residuals are in
    [API.md, "Before you ship"](docs/API.md#before-you-ship) and the [threat model](docs/THREAT-MODEL.md#the-host-pages-context).
    <a id="what-sealed-and-strict-mode-do-not-cover"></a>The host page's availability comes first (the view's cost is one stated bound,
    [API.md](docs/API.md#the-views-cost-to-the-host-page)), then the rest:
    [what sealed and strict mode do not cover](docs/API.md#what-sealed-and-strict-mode-do-not-cover).
    <a id="cooperative-mode-limits"></a>Cooperative mode's list is frozen and for cooperative content only:
    [cooperative-mode limits](docs/API.md#cooperative-mode-limits).

## Developing

Bun, the gates, the end-to-end suite and the playground are in [CONTRIBUTING.md](CONTRIBUTING.md); how the pieces fit,
including the playground and its presets, is in [ARCHITECTURE.md](ARCHITECTURE.md#the-playground).

## Licence

[Apache License 2.0](LICENSE). The third-party code compiled into the published bundle is listed, with its licences, in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
