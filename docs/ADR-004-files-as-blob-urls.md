# ADR-004: Files are guest-realm blob URLs

**Status**: Accepted · **Date**: 2026-10-13 · Amended by [ADR-010](ADR-010-served-document.md): sealed mode's view
policy is the served file's constant one, which admits `blob:` for every kind of the view's files.

## Context

The host registers files, and guest code loads them. The guest is a sandboxed `srcdoc` document with an opaque origin,
nested in an opaque wrapper, under a host page. It is never a client of a Service Worker: a Service Worker handles
navigations in its scope and subresource requests from clients it controls, and the guest can neither be controlled by
one nor register one of its own ([research 02](research/02_sw_tampering/README.md)). So files cannot be served to it by
a worker; they have to be made in the guest's own realm.

The [blob delivery probe](archive/research/blob-delivery-probe.md) measured this before it was built: what each engine
loads from a `blob:` URL, under which directive, with which MIME type, and which realms a `blob:` URL resolves in.

| Need | What provides it |
| :--- | :--- |
| The guest can list, read and address files | `sandboxFiles` in every environment |
| Binary content keeps its type | a MIME table that is never empty, and a type override |
| The store is bounded and released | a cap, and a lifecycle that follows the environment |
| Nothing the guest can read addresses another sandbox's files (S3) | no session id, no host origin, no `<base>` in the guest document |

## Decision

1. **Files are part of the app.** The element keeps a store, given whole with the app to `start()` (its `files`) and
   changed afterwards only by a commit of the guest's writes; `listFiles()` returns `{ path, type, size }`. The store
   survives `reset()`, `terminate()` and removal. Every environment build takes one snapshot of it; a
   frame that is already running never changes. `fileschanged` fires synchronously with `{ paths }`, once per commit that
   changed something.
2. **One literal, guest-realm blobs, before any markup.** The snapshot is embedded in the bootstrap as one inline
   literal, `[[path, type, base64, edits?], ...]` (`edits` only for a file whose references are rewritten, below). The
   bootstrap decodes each entry, creates a `Blob` with its type and a `blob:` URL in the guest's own realm,
   synchronously, before the parser reaches guest markup. The guest gets `sandboxFiles.list()`, `url(path)`,
   `read(path)` and `text(path)`. In worker mode the same literal goes into the worker's source, and the worker builds
   its own blobs and its own `sandboxFiles`, so `importScripts`, `fetch` and `read()` work there.
3. **Paths are validated, never normalised.** A path is accepted only if it is 1–256 characters of non-empty segments
   made of `[A-Za-z0-9._~!$&'()*+,;=@-]`, with no `.` or `..` segment, and `new URL(p, 'https://vfs.invalid/')` keeps it
   unchanged. So `%`, `\`, `:`, `?`, `#`, whitespace, controls and non-ASCII are refused, as are leading, trailing and
   doubled slashes. The guest's lookup is an exact `Map` lookup of the string it passes: anything else — missing,
   traversal, encoded, absolute, another instance's path, a non-string — is `NOT_FOUND`.
4. **A MIME table that is never empty.** 35 extensions map case-insensitively to a type; anything else is
   `application/octet-stream`. Never the empty type: every engine applies a typeless blob as a stylesheet.
   `{ content, type }` overrides the type with a `type/subtype` token.
5. **`blob:` only where a registered type loads.** The guest policy gains `blob:` only for the files registered in a
   build, and only in the directive of each kind of load their types are for: JavaScript → `script-src`, `text/css` →
   `style-src`, `image/*` → `img-src`, `font/*` → `font-src`, `audio/*`, `video/*` and `text/vtt` → `media-src`, and any
   file → `connect-src`. The policy generator reads the one load-kind table below; every directive is explicit, so
   nothing falls back and `blob:` for one kind reaches no other ([ADR-007](ADR-007-typed-origins.md)). An embedder cannot
   set a directive to `'none'` to keep a registered type from loading: the files registered are what the embedder chose
   to give the guest, and to keep a file out, it is not registered. `base-uri` is always `'none'` (S9).
6. **Refusals carry a code.** `start()` throws `INVALID_PATH`, `INVALID_FILE` or `FILES_QUOTA_EXCEEDED` for the app's
   files, and a commit `INVALID_PATH`, `FILES_NOT_ALLOWED` or `FILES_QUOTA_EXCEEDED`; the guest's lookups throw or reject with `NOT_FOUND`, minted in the guest,
   with a message that names nothing but the code. All are plain `Error`s with an own `code` (the shape of
   [ADR-002](ADR-002-host-guest-broker.md)'s refusals). They are not `RpcErrorCode`: no broker is involved. Each batch is
   validated whole against the store it would produce before anything changes.
7. **A cap.** 8 MiB in total, at most 1000 files, paths of at most 256 characters: module constants
   (`MAX_TOTAL_BYTES`, `MAX_FILES`, `MAX_PATH_LENGTH`), not configuration. Raise one only after `files.spec.ts` passes at
   the new value in all three engines. Time to `ready` and memory grow with size: memory is about 3–3.5× the file bytes
   across host and guest (the host's base64, the srcdoc string, the guest's blobs). Example, measured when the cap was set
   (2026-10-13; Chromium 141, Firefox 146, WebKit 26): 8 MiB loaded byte-exact in both modes, time to `ready` about
   0.5–1.6 s.
8. **The API always exists; the policy changes only with files.** `sandboxFiles` is installed in every environment, in
   every mode. With nothing registered, `list()` is empty and every lookup is `NOT_FOUND`, so guest code never meets a
   `ReferenceError` that depends on host state. The policy with no files has no `blob:` beyond `worker-src`, and the
   guest document differs only by the empty files bootstrap, still inside the security block after the CSP meta (S2).

`virtualFilesUrl` is not an option: a config that passes it gets one warning per element and the field is dropped.

The mechanism lives in [`src/lib/files.ts`](../src/lib/files.ts) (store, paths, MIME),
[`src/lib/in-sandbox-files.ts`](../src/lib/in-sandbox-files.ts) (the guest side) and
[`src/lib/csp/csp-generator.ts`](../src/lib/csp/csp-generator.ts) (the policy). The proof is their unit tests,
[`test/unit/files.test.ts`](../test/unit/files.test.ts) (the host's output, including the no-files policy and document) and
[`test/e2e/files.spec.ts`](../test/e2e/files.spec.ts) (every load type, containment, isolation between sandboxes, no
egress, lifecycle, worker mode and the cap, on Chromium, Firefox and WebKit).

### What a reference may name: one table of load kinds

A registered file reaches the guest as a `blob:` URL typed by the store, and the browser decides what a load of it
does. For one kind it decides nothing: Chromium, Firefox and WebKit run a parser-inserted `<script src="blob:…">`
whatever the blob's type. So the library decides, at the one place every reference is resolved: a reference names a
file only when the file's type is admitted for the kind of load the referencing element or rule makes
(`src/lib/load-kinds.ts`).

| Kind | Admits | Loads | Directive |
| :--- | :--- | :--- | :--- |
| script | JavaScript types | `<script src>`, `modulepreload`, `preload as=script`, module imports | `script-src` |
| style | `text/css` | stylesheet `<link>`, `preload as=style`, `@import` | `style-src` |
| image | `image/*` | `img`, `srcset`, `poster`, icon links, CSS `url()` outside `@font-face`, `preload as=image` | `img-src` |
| font | `font/*` | `url()` in `@font-face`, `preload as=font` | `font-src` |
| media | `audio/*`, `video/*` | `audio`, `video`, `source src`, `preload as=audio\|video` | `media-src` |
| track | `text/vtt` | `track` | `media-src` |
| fetch | any | `preload as=fetch` (and `sandboxFiles.read()`) | `connect-src` |

- A reference to a registered file of a type its load does not admit is not a reference: it stays as written and fails
  closed, with one warning. A link with several loading relations must be admitted for each; a preload without a usable
  `as` names nothing.
- The chokepoints: `resolveReference(value, files, kinds)` for markup and inline CSS, `FileStore.snapshot()` for
  registered stylesheets (each CSS reference carries its kind from the tokenizer), the strict renderer (it gets the table
  as data), the import map and the strict entry (`isJavaScriptType`, the table's script row), and `fileKinds()`, which
  gives a type `blob:` in exactly the directives of the loads that may name it. Admission and resolution cannot drift
  apart.
- **Host-registered files are bound by it too**: a host that registers `x.js` as `text/plain` gets a text file, never a
  script.
- **Limits**: committed `text/css` is inert and still CSS, so it restyles markup of the next build that links it (it
  runs nothing; CSS cannot set attributes or run script). And code that passes `sandboxFiles.url()` to a script element
  or `importScripts()` itself chooses what it loads (Chromium runs a `text/plain` file both ways; Firefox and WebKit
  refuse it in `importScripts()`): that is the running code's decision, not a reference the library resolves.

Tests: `src/lib/load-kinds.test.ts` (every kind × every type, for the table, markup, stylesheets and the renderer),
`test/unit/rate-limits-and-config.test.ts`, `test/e2e/inert-files-and-smil.spec.ts`.

## Markup references

Guest markup can name a registered file the way a page names a file next to it on a server: `<script src="app.js">`,
`<link rel="stylesheet" href="./style.css">`, `<img src="/img/logo.svg">`.

1. **The host resolves, the guest parses.** Before the frame exists, the host parses the guest markup with `DOMParser`
   (in the host window; this is the network build's path, `src/lib/markup-references.ts` being a `network` module: sealed and strict mode parse no guest markup in the host window) and resolves these attributes against the virtual document URL `https://vfs.invalid/index.html`:
   `script[src]`; `link[href]` when a `rel` token is `stylesheet`, `icon`, `preload` or `modulepreload`; `src` of `img`,
   `source`, `video`, `audio` and `track`; `video[poster]`. Only elements in the HTML namespace count. An attribute whose
   resolved URL is `https://vfs.invalid/` plus a registered path, exactly, and whose file the reference's load admits,
   becomes a sentinel `vfs-slot-<nonce>-<index>`, with a 128-bit nonce drawn per build. The document is serialised and cut
   at the sentinels into parts, `[markup, path, markup, …, markup]`
   ([`src/lib/markup-references.ts`](../src/lib/markup-references.ts)).

The rest of the mechanism, kept in [the ADR's archive](archive/adr/ADR-004-history.md#markup-references): the bootstrap writes the parts with the
guest's own `blob:` URLs in one `document.write()`, after the blobs exist; a markup with no reference is built exactly as
before; what it resolves, how it re-serialises, and what fails closed and is left as written. Guarantee: a reference names a
registered file only for the kind of load its type is for ([the table above](#what-a-reference-may-name-one-table-of-load-kinds)),
and parsing the markup on the host runs nothing.

## The module graph

A relative specifier never resolves inside a `blob:` module, and no import map is consulted for it, so in the network build
registered JavaScript is rewritten at registration, on the host: every relative specifier of a static or string-literal import
becomes a full URL under `https://vfs.invalid/`, and the guest's one import map, registered by the bootstrap, maps each such
URL to the file's own `blob:` URL (`src/lib/module-specifiers.ts`, `src/lib/import-map.ts`, `src/lib/in-sandbox-files.ts`).
`read()` stays faithful to the registered bytes, the quota counts what the rewrite adds, and what the rewrite cannot read
(a computed `import(expr)`, a module worker, a specifier left as written) fails closed. The mechanism, the reasons for
`es-module-lexer` and its costs are in [the ADR's archive](archive/adr/ADR-004-history.md#the-module-graph).

## CSS references and `srcset`

A relative URL inside a `blob:` stylesheet resolves against an opaque base, so in the network build a registered
stylesheet's `url()` and `@import`, the guest's inline styles and `srcset` candidates are cut at the host, by a CSS tokenizer, into slots the guest
fills with its own `blob:` URLs (`src/lib/css-references.ts`, `src/lib/srcset.ts`). A reference to anything but a
registered file of the right type is left as written and loads nothing under the policy; the quota counts what the slots
add. In sealed mode the view cuts the references itself (`src/lib/view-passes.ts`; design 03, "A thinner host"). The
mechanism, the engines' reports and the alternatives are in [the ADR's archive](archive/adr/ADR-004-history.md#css-references-and-srcset).

## Guest writes

A guest changes files only when the embedder opted in (`guestWrites: true`), never past the host's path rules and cap,
and nothing it writes is kept, loaded or run until the host says so. Writes and removals go through one reserved broker
method, bound to the build they arrived in; the store's one mutation is `FileStore.apply()`, and a write's type is a
function of its path (I8). The guest sees its acknowledged writes in `list()`, `read()` and `text()`; a written path has no
URL, except that the strict view shows raster images, decoded only. Commits go through
[`commitGuestWrites()`](API.md#guest-writes) and are by identity of the current pending entry, all or none
([design 01](design/01-one-element-one-app.md#files-and-commits), I4). The mechanism, the alternatives and the tests are in
[the ADR's archive](archive/adr/ADR-004-history.md#guest-writes).

## Strict mode

The strict view runs no guest script and its worker is a classic script admitted by `worker-src blob:` alone
([ADR-005](ADR-005-strict-mode.md)), so files reach the two realms differently.

- **The worker gets every file**, through `sandboxFiles` (`list`, `url`, `read`, `text`), from the same snapshot literal as
  worker mode. `url()` serves the worker's own `fetch()` (with `blob:` in `connect-src`).
- **The view gets the files that are not JavaScript, and only of the types that are never a document.** Its bootstrap
  mints its own `blob:` URLs from them (the same `inSandboxFiles`, so stylesheet `url()` and `@import` slots are filled
  with the view's URLs). `VIEW_FILE_TYPES` (`src/lib/in-sandbox-view.ts`) lists them per kind of load: CSS, raster images,
  fonts, audio, video and WebVTT, with no prefixes (`+xml` types are never listed). A user can open a shown image or video
  in a new tab, a navigation the view cannot cancel; a registered SVG opened that way ran its script top-level, outside the
  policy. Every other file stays the worker's (`sandboxFiles`), and the policy adds `blob:` for it only to `connect-src`.
  No JavaScript file is ever given to the view, and `blob:` is never added to `script-src` in strict mode: nothing
  executable can come from a file.
- **Rendered markup names files by path.** The renderer resolves the reference attributes of cooperative mode
  (`markup-references.ts`, the table itself, minus `<script src>`: `link[href]`, `img`, `source`, `video`, `audio`,
  `track` `src`, `video[poster]`) against `https://vfs.invalid/index.html`, by the same rules, and writes the view's URL in.
  A `<link>` survives only as a stylesheet or icon naming such a URL.
- **Only the view's own `blob:` URLs are kept** (A8). Every position the view loads from (a URL attribute, CSS, a
  registered stylesheet) keeps a URL only when it is exactly one the view minted, by the one rule for a URL in the view
  (`keepsUrl`, `src/lib/css-references.ts`; BD7:ISO-1), so any other `blob:` URL goes, however it is spelled. The worker cannot mint new
  ones: its prelude removes `URL.createObjectURL` after the file URLs exist, and the worker's own source URL is revoked
  once its script ran (ADR-005), so the only `blob:` URLs in the origin are the library's, for registered files — which
  also bounds what CSS could name.
- **Classic only.** No module graph, no import map, no `importScripts` (refused by the hash-only `script-src`); the entry
  is a registered JavaScript file appended to the worker's source on the host.
- **Sealed mode's policy is the served file's**, a constant `<meta>` ([ADR-010](ADR-010-served-document.md)): `blob:`
  for every kind of the view's loads whatever the app registered, `img-src blob:` with or without `guestWrites`, and
  `connect-src 'none'` (the worker reads its files with `sandboxFiles.read()`, which makes no request). There the rule
  above, which keeps only a URL the view minted for a file its kind admits, is the narrowing per kind
  ([design 03](design/03-served-document.md), "What the constant policy gives up").
- **Not supported (fail closed):** `srcset`, `style=""` and `<style>` references (use a registered stylesheet, whose
  references are resolved), references in `<template>` (removed), `<script src>` and modules (no script in the view), a
  `blob:` URL from the worker's `sandboxFiles.url()` rendered into the view (removed).

**The view shows raster-image guest writes.** Without this, a strict plugin could not show an image it made, such as a
chart drawn on an `OffscreenCanvas`: it could write the PNG but not name it in a render until the host committed it and
rebuilt. The view shows the guest's pending or committed writes whose store type is a raster image, by path, in the same
environment.

- **One chokepoint, one constant.** `VIEW_WRITE_TYPES` (`src/lib/in-sandbox-view.ts`) is `VIEW_FILE_TYPES` ∩
  `RASTER_IMAGE_TYPES`: `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`. Never `image/svg+xml` or any
  other type: a raster image opened on its own is an image, never a document. The view checks it before it mints
  (`showWrite`); the host reads the same constant only to decide whether to send the bytes at all.
- **The URL is the view's, made from the bytes the host holds.** When the element records a write or a removal in strict
  mode, it posts `VIEW_WRITE { id, path, mime, bytes }` on the view port: the store type and, for those types only, a copy
  of the recorded bytes, transferred. The guest never supplies a URL or a type the store did not give, and its worker still
  cannot mint one (`sandboxFiles.url()` of a written path stays `NOT_FOUND`).
- **Decoded only.** The view's load kinds admit these types for image loads alone (`img`, `poster`, icon links; the
  renderer's table), so a written PNG named by `<video>`, a stylesheet `<link>` or `<track>` stays as written. With
  `guestWrites`, the view's `img-src` gains `blob:`.
- **The path resolves as the guest's own `sandboxFiles` lists it.** A later write replaces the URL and revokes the old one;
  a removal, or a write of another type, revokes it and leaves the path naming nothing (a registered file the guest
  replaced or removed included). A revoked URL is no longer the view's, so markup naming it keeps no `src` (A8). A rebuild
  starts from the registered files.
- **Ordered by construction.** The view answers `VIEW_WRITTEN { id }` once it holds the change, and only then is the
  guest's `write()` answered: a render after `await sandboxFiles.write()` finds the URL, whatever the order of two ports
  would be. A teardown before the answer ends the wait. The overlay's caps (bytes, rate, quota) bound what the view holds.

The guarantee, as it stands: **the view renders no `blob:` content but registered files and raster-image guest writes,
decoded only.**

Tests: `test/e2e/strict.spec.ts` ("files"), on all three engines: an image and a stylesheet named by path load with
view-minted URLs and the stylesheet's own `url()` resolves; the view lists no JavaScript file; the worker lists and reads
every file; a worker-minted `blob:` URL, also obfuscated, is removed; the policy has `blob:` for images and styles and
never in `script-src`. Unit: `src/lib/in-sandbox-view.test.ts` (resolution, link rules, `blob:` filtering),
`src/lib/csp/csp-generator.test.ts`, `test/unit/strict.test.ts`, `test/unit/allow-forms-and-view-writes.test.ts` (the type set, the
host-to-view transfer and its wait, minting, replacement and revocation, the policy), `test/e2e/allow-forms-and-view-writes.spec.ts`
(three engines: an `OffscreenCanvas` PNG by its natural size read from outside, replace and remove, SVG, HTML and
JavaScript writes that do not resolve beside a PNG that does, the recorder silent but for its control) and
`test/e2e/guest-writes.spec.ts`.

## Alternatives considered

### Keep the Service Worker and fix it

Rejected: an opaque-origin `srcdoc` guest cannot be a client of any Service Worker, and it cannot register one of its
own (research 02). A fix could reach a worker's own faults, never this one: it is the architecture.

### `data:` URLs

Rejected: every reference would carry the whole file. A 4 MiB file is a 5.6 MB URL each time guest code uses it, copied
into every attribute, stylesheet rule and import map entry. A `blob:` URL is short, is created once per build, resolves
only in the realm that minted it, and is freed with that realm.

### Blobs created by the host page

Rejected by measurement: a `blob:` URL minted by the host page is refused by the guest's blob store for every load type,
in every engine, with `blob:` allowed (probe, section 4). The URLs have to be created in the guest's own realm.

### Inlining file contents into the guest markup

Rejected: it works only for files that guest markup names, and only by rewriting that markup into a different document
(inline `<style>` and `<script>` behave differently from fetched ones, and a module has no URL to resolve imports
against). It also gives guest code no way to list or read files.

### Delivering files over the broker after the port exists

Rejected for the initial set: the port arrives only after the frame has loaded, by which time guest markup and its module
scripts have already run, and Firefox honours only the first import map of a document (probe, section 3). The broker is
the route for writes.

### A `<script type="application/json">` data element

Rejected: the bootstrap would find it with a DOM lookup, and guest markup could shadow or precede an element the
bootstrap looks up. An argument to the bootstrap call cannot be reached by markup.

### `config.files`, Blob values, live pushes

- **Files in the config**: `setConfig()` rebuilds the config from the defaults, so files would vanish with an unrelated
  config change, and the config's deep merge mangles a `Uint8Array`.
- **`Blob` values**: reading one is asynchronous, which races `reset()` and breaks the one-snapshot rule.
- **Pushing changes into a running guest**: Firefox's single import map cannot be extended, the guest would see some
  files from one snapshot and some from another, and it needs the broker after load. A rebuild gives one consistent view.

## Consequences

- A guest reaches its files by `sandboxFiles.url()`, `read()`, `text()` and `list()`, in every mode, from its first script
  on.
- Containment is by construction: an exact lookup in a map built from validated paths has nothing to traverse, and every
  miss looks the same.
- Isolation between sandboxes is by construction too: a guest's `blob:` URL resolves neither in another sandbox nor on the
  host page, and the guest document carries no session id, no host origin and no `<base>` (S3).
- `blob:` adds no egress: blob-loaded code and stylesheets run under the guest policy, and every attempt to reach a
  non-allowlisted origin is refused with a CSP violation (probe, section 5, and `files.spec.ts` section 4).
- Releasing the frame releases its blobs: they belong to the guest document or worker, and teardown destroys that realm.

Costs and limits:

- **Guest markup and stylesheets name files only through the references above**: markup attributes, relative imports
  between modules, CSS `url()` and `@import`, and `srcset`, each with the limits listed there. `<template>` contents and
  URLs built at run time do not resolve; guest code uses `sandboxFiles.url()` for those.
- **Every guest carries the files bootstrap** (`inSandboxFiles`), files or not. That is the price of an API that exists
  regardless of host state.
- **Changes need a rebuild.** A file committed while the guest runs reaches it at the next build (`reset()`, an
  insertion).
- **Chromium cannot start a module worker from a guest `blob:` URL**, under any policy (probe, section 1). Classic workers
  and `importScripts` work everywhere.

### Revisit if

- browsers let a sandboxed opaque-origin document be controlled by a Service Worker; or
- Firefox ships multiple import maps, which would let files reach a running guest without a rebuild.

History: [the first text of this decision and its amendments](archive/adr/ADR-004-history.md).
