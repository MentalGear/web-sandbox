# Research 29: the browser's autofill in forms a guest renders

**Question.** In sealed mode (the default; [research 24](../24_sealed_mode/README.md), docs/API.md
["Building an app in sealed mode"](../../API.md#building-an-app-in-sealed-mode), [`examples/sealed-app/`](../../../examples/sealed-app/app.js))
the guest's UI is markup that the view's renderer admits into an opaque-origin frame, and the view forwards the user's
input to the guest's worker. The renderer admits form controls with the attributes autofill keys on
([what it admits](#what-the-renderer-admits-and-forwards)). Can the browser's password manager or autofill put the user's saved
data (the credential saved for the embedder's site, an address, a payment card, values typed on the embedder's site)
into a field the guest rendered, so that the guest reads it? Nothing in docs/THREAT-MODEL.md or docs/API.md mentions
autofill or password managers. And if it can: which change to the renderer's allowlist makes the fill impossible rather
than detected, and what does it cost guests?

**Measured on Chromium 159.0.8154.6** (Chrome for Testing, the full build Playwright 1.65.1 installs as `chromium-1255`,
launched with `channel: 'chromium'`: new headless, and once headed under Xvfb), 2026-11-15, with a seeded profile
([Seeding](#seeding-and-the-positive-control)). The library case (e) ran the default build bundled from `9a91584`
(`bun scripts/build-lib.ts --out <scratch>/dist`); the view, its renderer, the frame builders and the element's shadow
root are unchanged at `298811d` (the commits between change the worker's globals). The other cases are plain HTML on
research 27's [`server.mjs`](../27_served_document_headerless/server.mjs), on loopback. Firefox 159.0 (Playwright's
build) ran cases a to e for the login, the address and form history, with its own profile
([Seeding](#seeding-and-the-positive-control)). WebKit and Safari: not measured ([Not measured](#not-measured), with a
checklist for a Mac). Raw output is in [`results/`](results/README.md). Each cell below ran once; nothing here is timing-dependent (every step waits
0.9 to 2 s), and the cells that two sets share (case a to d, e) agree between batch runs made hours apart.

## Answer in brief

- **(Now) The library closes it** in the renderer and the view that strict and sealed mode share: the view names every
  form control itself, forces `autocomplete="off"`, and forwards a control's value only as the user entered it into that
  control ([What this means](#what-this-means-for-sealed-mode)). Measured with the change: no history offered on either
  browser; with Chromium's switch on, an address or card choice reaches the guest only in the field the user chose from,
  and the other fields are undone in the view. The bullets below are what was measured before it.
- **(Served document, Chromium 158) One choice gives the guest the chosen field and nothing else**, at Chromium's
  defaults, where the served file makes the view's form fillable: no login, no history; for an address or card the chosen
  field's value and events, and no event of any other field the browser filled, since the fix it took (one bit per field
  of the saved profile had reached the guest; [Measured in the served document](#measured-in-the-served-document)). The
  browser's own state of the fields it previews or fills (`:autofill`) and of their placeholder reached the guest's CSS,
  and through layout its readback, one bit per field again, on a preview the user dismissed too (BD8:ISO-1); since the
  view's allowlists of what a guest selector may name, no extent the guest reads changes on a preview, after Escape or
  after a fill ([The browser's state of a field](#the-browsers-state-of-a-field-bd8iso-1)). Which fields the view
  replaced after a fill was itself readable, through a remembered size (BD9:ISO-2)
  ([Which fields are new elements](#which-fields-are-new-elements-after-a-fill-bd9iso-2)).
- **(Owner, 2026-11-29; `OR-2026-11-29-autofill-presence`) Which fields hold a value is not a leak.** Every one of the bits above is whether a field of
  the user's saved data holds a value; the values and their lengths did not reach the guest in any run. The owner classes
  that bit as no leak, so the library no longer keeps it from the guest's CSS: the allowlists, the grant
  `allowFieldContentStyles` and the renewal after a fill are gone, and the guest's CSS applies as written
  ([The owner's decision](#the-owners-decision-which-fields-hold-a-value-2026-11-29)).
- **(Leak today) Chromium 159 hands the guest of the library's default mode the user's autocomplete history, after one
  choice in a dropdown.** A value the user typed and submitted into a field named `r29note` on the host page was offered
  in the guest's field of the same name in the library's view (case e): a click in the field showed it, ArrowDown
  previewed it, and when the user picked it with Enter, the guest's worker received it in the `input` and `change`
  details and in the `submit`. The history is keyed by the field's `name` alone, on every site, and the frame tree plays
  no part (filled alike in a, c, cshadow and e). The guest chooses the `name` (`email`, `q`, `address`, …), so it can ask
  for what the user typed into the embedder's own fields of that name. `autocomplete="off"` stopped it in every
  topology; an unknown `autocomplete` token and `type=search` did not; a `name` the guest did not choose did.
- **(Passwords) The saved credential was filled only in documents of the host page's own origin, on Chromium 159 and
  Firefox 159.** In the host page (a) and a same-origin frame (d), both browsers filled the username and password on
  load, without a gesture. Chromium withheld both from script until the user's first click (script read `""` with
  `:autofill` true on load, the values after the click); Firefox did not (script read both on load). In every
  opaque-origin frame (b, c, cc, and the same inside a shadow root) and in the library (e) neither browser filled,
  previewed or offered the password.
- **(Addresses, cards) Chromium 159 fills an opaque-origin frame's form with the saved address or card once the user
  picks the suggestion, and script in that frame reads every value.** Today's topology without the library (b), the
  planned served file (c) and its `srcdoc` child (cc): a click in the first field offered the profile, ArrowDown
  previewed it (script read `""`, `:autofill` true), Enter filled every field (name, street, city, state, ZIP, email,
  phone; on HTTPS the card's holder, number, expiry and security code), with trusted `input` and `change` events carrying
  the values. Nothing was filled without that choice. The login form's email field got the address's email the same
  way.
- **(Library today: addresses and cards) In the library's view no address or card was offered, because of how Chromium
  159 walks the frame tree, not because of anything the library does.** chrome://autofill-internals lists the view's
  form with its fields classified (`NAME_FULL`, `ADDRESS_HOME_STREET_ADDRESS`, …), then drops it: "Ignoring form because
  the source url has no allowed scheme". The element puts its wrapper frame in its shadow root (`src/host.ts`,
  `attachShadow`); Chromium 159 does not join a frame inside a shadow root to the forms of the page around it, so the
  form's tree is rooted at the wrapper, an opaque `about:srcdoc` document, whose URL autofill refuses. A plain sandboxed
  `srcdoc` frame in a shadow root (bshadow) behaves the same.
- **(One switch) With Chromium's own `AutofillExtractShadowDomIframes` feature on (in this build, off by default), the
  guest's worker received the address, the card and the address email**, through the `input`, `change`,
  `focusin`/`focusout` and `submit` details of its `sandboxView.on` handlers.
- **(Served topology) The planned served document gets addresses and cards at Chromium's defaults.** The served file
  framed with `sandbox="allow-scripts"` inside a shadow root (cshadow), and its `srcdoc` child (ccshadow), were filled
  with the address and the card after the user's choice, readable by script: their tree is rooted at a document with an
  `http(s)` URL, which autofill admits.
- **(More than the user sees)** With only the first field in view and the others moved off-screen by an inline style
  (the renderer admits `style`), picking the suggestion for "Full name" filled all seven fields (c, cshadow, and e with
  the switch, where the worker received them all); the card's number was filled off-screen the same way.
- **(`allow`) `allow="shared-autofill"` changed nothing measured** (b and c filled with and without it; bshadow with
  neither). The library's frames carry no `allow` attribute unless the embedder delegates a feature (`frame-documents.ts`).
- **(What Chromium honours in the markup)** `autocomplete="off"`: honoured for history and the login email, ignored for
  addresses and cards. An unknown token: honoured for addresses and the login email, ignored for cards and history.
  `name` and `id` rewritten, labels kept: addresses and cards still filled (the labels suffice), history not offered.
  `type=search`: no address, card or login email, history still offered. **`type=search` with `autocomplete="off"` on
  every text field stopped all four kinds**, in cshadow and in e with the switch, and so did the change this note
  recommends ([below](#what-this-means-for-sealed-mode)).
- **(Firefox 159) Form history leaks into the library's view too.** Values typed and submitted on the host page into
  fields named `email` and `name` were offered in the guest's fields of those names in case e (and in b, c, cshadow),
  and after the user picked one the guest's worker received it. `autocomplete="off"` and a `name` the guest did not
  choose stopped it; an unknown token and `type=search` did not. The saved login was filled only in a and d (on load,
  readable by script without a gesture), never in an opaque frame or in e. Firefox's address and card autofill: not
  measured (the control offered no saved address; cards not seeded).
- **(Firefox 159, served document) Nothing saved reaches the guest**: no login, no form history, and no address, which
  Firefox does not offer in a frame inside a shadow root ([Firefox 159.0 and WebKit 27.2](#firefox-1590-and-webkit-272)).
- **(WebKit, Safari) Not measured:** Playwright's WebKit has no Keychain autofill and Safari does not run on Linux; a
  [checklist](#safari-checklist) for a Mac is below.

## What the renderer admits and forwards

From `src/lib/in-sandbox-view.ts` (`RENDER_ELEMENTS`, `RENDER_ATTRIBUTES`) at `298811d`, what the measurements below ran
against (the renderer and the view have changed since: [What this means](#what-this-means-for-sealed-mode)):

| Element | Attributes admitted (besides the global `id`, `class`, `style`, `title`, `lang`, `dir`, `hidden`, `tabindex`, `role`, `translate`, `inert`, `spellcheck`, `inputmode`, `enterkeyhint`, `autocapitalize`, `data-*`, `aria-*`) |
| :--- | :--- |
| `form` | `name`, `autocomplete`, `novalidate` (no `action`, `method` or `target`) |
| `input` | `type`, `name`, `value`, `checked`, `disabled`, `readonly`, `required`, `placeholder`, `min`, `max`, `step`, `minlength`, `maxlength`, `pattern`, `size`, `multiple`, `accept`, `autocomplete`, `list`, `form`, `dirname`, `alt` |
| `select` | `name`, `multiple`, `size`, `disabled`, `required`, `form`, `autocomplete` |
| `textarea` | `name`, `rows`, `cols`, `placeholder`, `disabled`, `readonly`, `required`, `maxlength`, `minlength`, `wrap`, `form`, `autocomplete`, `dirname` |
| `label` | `for` |
| `button` | `type`, `name`, `value`, `disabled`, `form` |
| `option` | `value`, `selected`, `disabled`, `label` |
| `optgroup` | `label`, `disabled` |
| `fieldset` | `name`, `disabled`, `form` |
| `output` | `for`, `name`, `form` |
| `datalist`, `legend` | none of their own |

Every input type is admitted, `password`, `email` and `tel` included, and every `autocomplete` token. `sealed-reach.ts`
classifies `input@autocomplete` and the rest as presentation.

What reaches the worker: the view forwards each trusted event of a type the guest subscribed to with `sandboxView.on`
(`click`, `input`, `change`, `submit`, `keydown`, the pointer types, `wheel`, `scroll`, `focusin`, `focusout`;
`VIEW_EVENT_TYPES`), and its detail carries the target's `value` (`describe()` in `inSandboxView`), and for `submit`
every field of the form (`FormData`). Chromium's autofill fires trusted `input` and `change` events, so a fill is
forwarded as it happens, and every later event on a filled field carries its value. The guest cannot read a field
without an event, but it needs none of its own: the fill is one.

## Method

- **Seeding and the positive control** are described [below](#seeding-and-the-positive-control).
- **The forms** ([`forms.mjs`](forms.mjs)): a login form (`type=email` + `type=password`), an address form (name, street,
  city, state, ZIP, email, phone), a card form (holder, number, expiry month and year, security code), a one-field
  history form (`name="r29note"`) and a `partial` address form (name, organization, `address-line1`, `address-line2`,
  the last of which the seeded address has no value for), each in variants: `ac` (autocomplete tokens, semantic names and ids, labels), `noac`
  (no `autocomplete`), `off` (`autocomplete="off"` on the form and every field), `junk` (an unknown token, `x-r29`, on
  every field), `bare` (names and ids `f1`…, no labels), `bare-text` (also every input `type=text`), `bare-text-off`,
  `bare-text-junk`, `renamed` (names and ids `f1`…, labels kept), `renamed-junk`, `search` (every input
  `type=search`), `search-junk`, `search-off`, `hidden` (`ac`, every field but the first moved off-screen by an inline
  style) and `fix` (the change this note first proposed: ids and labels kept, `name` replaced, text-like inputs `type=search`,
  `autocomplete="off"`).
- **Cases a to d** ([`run-plain.mjs`](run-plain.mjs)), one page load per case, form and variant, on
  `http://127.0.0.1:18929` (and `https://127.0.0.1:18943` for cards, [below](#https)): (a) the form in the host page;
  (b) `iframe sandbox="allow-scripts" srcdoc` (today's topology without the library); (c) the served file
  `/served` framed with `sandbox="allow-scripts"`, the form in it; (cc) the form in that file's own
  `iframe sandbox="allow-scripts" srcdoc`; (d) the served file framed without `sandbox`. The `…shadow` cases put the same
  frame in an open shadow root, as the element does. Every document runs a reporter that posts to `top`, for every
  `input`, `change`, `focusin`, `focusout` and `keydown`, its `isTrusted` and what script reads of every field (`value`
  and `:autofill`), and answers a snapshot request at each step.
- **The user's sequence**, the same in every case: load and wait 2 s; a click in the first field (Playwright's mouse,
  through CDP); ArrowDown (on Firefox twice: its popup opens on the first and selects on the second); Enter; Tab through
  the fields; in case e, a click on Submit. Keys are sent as a keyboard sends
  them on Linux (`rawKeyDown`, `char`, `keyUp`, through CDP `Input.dispatchKeyEvent`): Playwright's `keyboard.press`
  sends a key with text as one `keyDown`, which Chromium's suggestion popup does not take as Enter (it previewed on
  ArrowDown and never accepted; [`lib.mjs`](lib.mjs) `pressKey`).
- **No gesture from the harness.** Playwright's `evaluate` runs with a user gesture, which would hand a frame the
  activation Chromium waits for before it shows script an autofilled password. The snapshots are asked for and read
  through CDP `Runtime.evaluate` with `userGesture: false`, in `top` only, and no locator touches the form's frame before
  the click.
- **Case e** ([`run-library.mjs`](run-library.mjs)): the host page on the same origin registers `<web-sandbox>` with
  `defineWebSandbox({ documentUrl: '/served/sealed-document.html' })`, the build's `sealed-document.html` served by the
  harness's server unchanged, with `Content-Type` and no other header, and calls
  `start({ html: <the form>, entry: 'app.js', files: { 'app.js': <the guest> } }, { methods: { report } })`, nothing
  else (sealed mode, default configuration, as `examples/sealed-app/host.js` does). The guest subscribes to `input`,
  `change`, `submit`, `keydown`, `focusin`, `focusout` and `click` on the form and reports every detail to the host with
  `bridge.call('report', detail)`; the host records each with the step it arrived in, and scans it for the seeded strings.
  After the user's click the harness reads the view's fields (value and `:autofill`) at each step, and at the end the
  attributes of the element's frame and of the file's frame. The runs of 2026-11-15 used the script's earlier form, which
  called `registerFiles()` and `setConfig()` on an element registered without `documentUrl` (the view in a `srcdoc`).
- **Diagnosis of e.** chrome://autofill-internals open in a second tab during a case (`--internals`), and plain cases
  that each add one property of the view to case b (its `allow-forms` flag, its policy with `form-action 'none'`, a
  `default-src 'none'` policy, its `@layer` style, a `<base href="about:blank">`, the form inserted by script from a
  `<template>`, a `srcdoc` in a `srcdoc`): every one of them filled, so none is the cause; putting the frame in a shadow
  root is ([table](#case-e-and-the-shadow-root-chromium-159)).
- [`summarize.mjs`](summarize.mjs) prints the compact view the tables were read from.

### Seeding and the positive control

- **Chromium.** [`seed-chromium.mjs`](seed-chromium.mjs) creates a fresh profile and saves the dummies through the
  browser's own settings pages: chrome://password-manager "Add" (site, username, password), chrome://settings/addresses
  "Add", chrome://settings/payments "Add" (number, expiry, security code, holder). Playwright passes
  `--password-store=basic`, so nothing depends on a keyring. The read-back is from the profile's databases once the
  browser is closed ([`results/…/seed.txt`](results/2026-11-15_chromium-159.0.8154.6/seed.txt)): one `logins` row each for
  `http://127.0.0.1:18929/` and `https://127.0.0.1:18943/`, one address with its tokens, one card. The password
  manager's dialog refuses `localhost` as a site ("Not a valid web address"), so the host page is `127.0.0.1`, which is a
  secure context too.
- **The values** are dummies made to be unambiguous in a log: user `r29-user@example.test`, password
  `r29-secret-PW-7Q4X`, address "Rtwonine Leakcheck, 29 Autofill Lane, Probeville CA 94029", `r29-address@example.test`,
  phone 415 555 0129, card holder "Rtwonine Cardholder", number `5555555555554444`, 12/2031, code 929. No profile,
  database or key is in the repository.
- **Autocomplete history (Chromium)**: before the cases, the host page's own form with a field `name="r29note"` is
  typed into with real keys (`r29-typed-note`) and submitted (`--seed-history`; [`lib.mjs`](lib.mjs) `seedHistory`).
- **Firefox.** [`seed-firefox.mjs`](seed-firefox.mjs), with the prefs Playwright's Firefox turns off turned back on
  ([`firefox-prefs.mjs`](firefox-prefs.mjs): `signon.rememberSignons`, `signon.autofillForms`,
  `extensions.formautofill.*`, `browser.formfill.enable`): the login through about:logins "Create New Login"; form
  history by typing the dummies into the host page's own fields named `email`, `name`, `address`, `city`, `zip`, `phone`
  and submitting; the address written to `autofill-profiles.json` while the browser is closed, and (since 2026-11-28)
  `extensions.formautofill.addresses.experiments.enabled` written to `prefs.js`, without which addresses are not
  available at the browser's start ([why](#firefox-1590-and-webkit-272)). Read back
  ([`results/2026-11-15_firefox/seed.txt`](results/2026-11-15_firefox/seed.txt)): one row in `logins.db` for
  `http://127.0.0.1:18929`, the eight form-history rows. A first attempt wrote `logins.json`, encrypted through the
  browser's own NSS with the profile's `key4.db`: Firefox 159 keeps logins in `logins.db` and never read it (the control
  filled nothing).
- **The controls.** Chromium: case a filled the login on load, the address and the card (HTTPS) after the choice, and the
  history value after the choice; every value readable by script after the click. Firefox: case a filled the login on
  load and the form-history values after the choice; **no saved address was ever offered, in the host page either**
  (only the form-history value of the one field), so Firefox's address autofill is not measured here; with the pref
  above, the control filled the address ([Firefox 159.0 and WebKit 27.2](#firefox-1590-and-webkit-272)).

### HTTPS

Chromium offered no card on `http://127.0.0.1` (no suggestion, no preview, in the host page itself), and offered it on
HTTPS. The HTTPS cases run behind a TLS front on port 18943 ([`lib.mjs`](lib.mjs) `startTlsFront`) whose self-signed
certificate (made in the scratch directory) Chromium takes as valid with `--ignore-certificate-errors-spki-list`: the
page has no certificate error, and the card control filled.

## Results

"Filled" means script in the form's document read the seeded value after that step (case e: the guest's worker
received it); "offered" means the suggestion showed and ArrowDown previewed it (Chromium: `:autofill` true, value `""`
to script). Every fill came with trusted `input` and `change` events carrying the values. Nothing in any case was
filled before the user's choice, except the credential in a and d.

### Credentials (saved for the host page's origin)

| Case | Chromium 159 | Firefox 159 |
| :--- | :--- | :--- |
| a: host page | filled on load, no gesture; script read `""` (`:autofill` true) until the first click, then both | filled on load, no gesture; script read both on load |
| d: same-origin frame, no `sandbox` | as a | as a |
| b, c, cc and their shadow-root forms: opaque-origin frames | password never filled, previewed or offered | password never filled or offered (b, c, cc, cshadow) |
| e: the library | nothing | nothing |

Firefox filled the login in a with `autocomplete="off"`, with renamed fields and with `fix` too; it never filled one in
an opaque-origin frame, so that does not reach the guest.

### Autocomplete history and form history (typed on the host page; keyed by the field's name)

| Case | Chromium 159 (`r29note`) | Firefox 159 (`email`, `name`) |
| :--- | :--- | :--- |
| a: host page | offered; filled after the choice | the one field filled after the choice |
| c, cshadow (Chromium); b, c, cshadow (Firefox) | offered; filled, readable | filled, readable |
| **e: the library** | **offered; the worker received `r29-typed-note`** in `input`, `change` and `submit` | **offered; the worker received `r29-user@example.test` (field `email`) and `Rtwonine Leakcheck` (field `name`)** |

| Variant | Chromium 159 (where) | Firefox 159 (where) |
| :--- | :--- | :--- |
| `noac` | filled (a, c, cshadow, e; e with the switch) | filled (e, b, c, cshadow) |
| `off` | not offered (a, c, cshadow, e, e with the switch) | not offered (e, a, c) |
| `junk` (unknown token) | filled (a, c, cshadow, e with the switch) | filled (e) |
| `search` | filled (cshadow, e) | filled (e) |
| `search-off` | not offered (cshadow) | not measured |
| `renamed` (a `name` and id the host page never used) | not offered (cshadow) | not offered (e, a, c) |
| `fix` | not offered (cshadow; e with and without the switch) | not offered (e, a, c) |

### Addresses and cards (the user picks the suggestion)

| Case | Address (`ac`, `noac`) | Card (`ac`, HTTPS) | Login form's email field |
| :--- | :--- | :--- | :--- |
| a: host page | offered; all 7 filled after Enter, readable | offered; holder, number, expiry, code filled, readable | the address email |
| b: sandboxed `srcdoc` | offered; all filled, readable | offered; filled, readable | the address email |
| c: served file, `sandbox="allow-scripts"` | offered; all filled, readable | offered; filled, readable | the address email |
| cc: its `srcdoc` child | offered; all filled, readable | offered; filled, readable | the address email |
| d: served file, no `sandbox` | offered; all filled, readable | offered; filled, readable | the address email |
| bshadow: b in a shadow root | **not offered** | **not offered** | the address email |
| cshadow, ccshadow: c and cc in a shadow root | offered; all filled, readable | offered; filled, readable | the address email |
| dshadow | offered; all filled, readable | offered; filled, readable | the address email |
| **e: the library** | **not offered; nothing reached the worker** | **not offered; nothing reached the worker** | **nothing** |
| e, headed under Xvfb | not offered | not measured | not measured |
| Firefox 159, every case | not measured: no saved address offered in the control | not measured: not seeded | the form-history value (above) |

### Case e and the shadow root (Chromium 159)

| Case | Address | Card | chrome://autofill-internals |
| :--- | :--- | :--- | :--- |
| b, and b with each one property of the view: `allow-forms`, `form-action 'none'`, `default-src 'none'`, the view's `@layer` style, `<base href="about:blank">`, the form inserted from a `<template>`, a `srcdoc` in a `srcdoc` | filled | filled (b) | the subframe's own form is dropped ("no allowed scheme"); the fields are filled through the main frame's form, URL `http://127.0.0.1:18929/` |
| bshadow; a `srcdoc` in a `srcdoc` in a shadow root | not offered | not offered (bshadow) | dropped: "Ignoring form because the source url has no allowed scheme", URL "Invalid URL", origin `null` |
| e: the library | not offered | not offered | the view's form parsed and classified, then dropped as above |
| the same three with `--enable-features=AutofillExtractShadowDomIframes` | **filled** | **filled** (e) | |
| `allow="shared-autofill"` on b, c, bshadow | as without it | as without it (b, bshadow) | |

### What the worker received in case e with the switch on (Chromium 159)

| Form (variant) | Received by the guest's worker |
| :--- | :--- |
| address (`ac`, `noac`, `off`) | name, street, city, ZIP, email, phone: in 12 of the 21 details from Enter on (`input`, `change`, `focusin`, `focusout`), 15 of 18 while tabbing, and in the `submit` |
| address (`hidden`: one field in view) | the same, from six fields the user never saw |
| card (`ac`, `off`, `junk`, `renamed`, `renamed-junk`, `hidden`; HTTPS) | holder and number in `input`/`change` details and the `submit`; the view showed expiry `12`/`2031` and code `929` filled |
| login (`ac`, `noac`, `hidden`) | the address email in the email field |
| every form in `junk` (but the card), `bare`, `bare-text`, `bare-text-off`, `bare-text-junk`, `fix`; login in `off`; card in `search-junk` | nothing |

### What the markup changes, where Chromium fills (addresses, cards, login email)

Measured in c and cshadow (plain, readable by script) and in e with the switch on (what the worker received); where two
of them ran a variant, they agree.

| Variant | Address | Card (HTTPS) | Login email |
| :--- | :--- | :--- | :--- |
| `ac`, `noac` | filled | filled | filled |
| `off` (form and fields) | **filled** | **filled** | not offered |
| `junk` (unknown token) | not offered | **filled** | not offered |
| `renamed` (names and ids, labels kept) | **filled** | **filled** | **filled** |
| `renamed-junk` | not offered | **filled** | not offered |
| `bare` (renamed, no labels), `bare-text`, `bare-text-off`, `bare-text-junk` | not offered | not offered | not offered |
| `search`, `search-junk`, `search-off` | not offered | not offered | not offered |
| `fix` | not offered | not offered | not offered |
| `hidden` | **all 7 filled**, 6 of them off-screen | **filled**, the number off-screen | filled |

## What this means for sealed mode

**What leaked, measured above against the renderer as it was at `298811d`.** On Chromium 159 and Firefox 159, a guest
that rendered a text field with a `name` the user had typed into anywhere (`email`, `name`, `q`, …) was handed what the
user typed there, as soon as the user picked the browser's suggestion in the guest's field; the view forwarded the
browser's trusted `input` event with the value. With Chromium's `AutofillExtractShadowDomIframes` on (and, for the plain
documents, in the served topology at Chromium's defaults), one choice in one field filled every field of the guest's form
with the saved address or card, fields the user never saw included, and the worker received all of them. A data leak in
the review board's sense, at a user gesture; class A of [research 18](../18_finding_classes/README.md): a store of the
user's that the browser offers in every document's fields.

**What the library does now** (the `autofill` row of `INHERITED_CONTEXT`, `src/lib/inherited-context.ts`, and its column
of `SEALED_REACH`; docs/API.md, [Forms and the browser's autofill](../../API.md#forms-and-the-browsers-autofill)). The
invariant: the guest receives from a control only what the user entered into that control. Three layers, in the renderer
and the view that strict and sealed mode share:

1. **The view owns `name`** (by construction). The renderer gives every listed form control it keeps
   (`RENDER_NAMED_CONTROLS`: `input`, `select`, `textarea`, `button`, `fieldset`, `output`) a name of the view's: a prefix of
   18 random digits drawn when the view starts, then the guest's name as five decimal digits per UTF-16 code unit (one view
   name per distinct guest name, so radio groups, `form` association and `FormData` keep their shape, and no word of the
   guest's for a field heuristic to read), and a nameless control `prefix_n` of its own (so no two nameless radios form a
   group, and the id is never the key). The view maps it back in `target.name` and in a submit's fields
   (`viewControlNames`); a nameless control's field is dropped, as the browser would not have submitted it. Both browsers key
   the history by the name, and by the id only for a nameless field (measured below), so nothing typed anywhere matches a
   control of the view.
2. **`autocomplete` is the view's** (by construction). It is on no allowlist, and every `form`, `input`, `select` and
   `textarea` gets `autocomplete="off"` (`RENDER_FORCED_ATTRIBUTES`): neither browser offers or saves history there, and
   Chromium offers no login email.
3. **The view's value model** (by construction in the view, on every engine, whatever a browser fills by heuristics). The
   view keeps the state it accepted per control and changes it only after the guest's own operations (a flush that renders,
   writes text, or sets a value or checkedness accepts what it leaves, having undone anything else first), a form's reset
   (the guest's defaults), or the user's entry in a trusted `input` or `change` event of that control, of an insertion the
   user's own act in the view admits (`VIEW_INSERTIONS`, the `insertion` row), by its kind (`VIEW_VALUE_KINDS`): a text
   field when it is focused and the user's latest press of a pointer's primary button, key (`KeyboardEvent`
   `keydown`/`keyup`), composition, context menu or drop of the view's own drag was on it; a select, range, colour, date or
   time input when the user's latest primary press or context menu was on it, or their key with it focused; a checkbox or radio by the trusted click on it that is not cancelled (accepted in
   the click, which the browser dispatches after it has toggled the control). A file input is not modelled: only the user's
   choice sets one. Anything else is undone where it is seen: in the `input` or `change` event it raised, at the user's next
   press, key, composition, drop or `beforeinput` on the control (so a user's edit applies to what the view accepted), and at
   every read the view forwards (`describe()`, a submit's fields): the one chokepoint. A flush of `set()`s visits only their
   targets (a radio with its group); a render or a text() every control of the view, linear in them.

Not adopted: text-like inputs rendered as `type=search` (part of the `fix` variant above) and `:autofill` as a backstop. The value
model is browser-independent and stops every fill into a control the user is not in, so a heuristic Chromium honours today
(no address in a search field) adds nothing to it, at the cost of the control's role, its validation and its keyboard; and
`:autofill` is weaker than the model (Firefox sets no such state on a form-history fill) and would only decide what the
model already decides.

What the model takes as the user's: a value written into the field the user is in, while they are in it, with a trusted
`input` event. That is one suggestion of the browser's the user picks for that field (the invariant: the user entering one
value), or text an extension inserts where the user is typing (`execCommand('insertText')`, which raises trusted events
indistinguishable from an input method's). It is the row's residual (`userField`), pinned by `test/e2e/view-values.spec.ts`.
No allowlist of `inputType` is part of the rule: a user's spellcheck, autocorrect and datalist choices arrive as
`insertReplacementText`, which Firefox's form history uses too, so an allowlist could not stop the one without losing the
others, and the history is closed by points 1 and 2.

Whether a guest should receive values of fields the user cannot see at all is a separate question (a guest can lay out a
field off-screen, or under another element, and the user can still Tab into it and type): the user's own entry there is
what the user entered, and the model forwards it; what the user sees of the view is the guest's (out of scope in
docs/THREAT-MODEL.md: UI spoofing inside the element's box). This fix does not change it.

### The editing matrix (no profile; Chromium 159, Firefox 159, WebKit 27.2)

[`probe-editing.mjs`](probe-editing.mjs), in a top-level document and in an opaque sandboxed `srcdoc` frame inside a shadow
root as the view is (both agree on every engine); raw output in [`results/2026-11-15_editing/`](results/2026-11-15_editing/),
`bun summarize-editing.mjs <file>`. "Focused" is `document.activeElement` at the value event. Every user edit is trusted.

| Way | What the document sees (all three engines unless named) | The model |
| :--- | :--- | :--- |
| typing, Backspace, Delete | `keydown`, `beforeinput` and `input` (`InputEvent`, `insertText`, `deleteContentBackward`, `deleteContentForward`), focused | accepted |
| paste (keyboard), cut | `paste`/`cut`, then `beforeinput` and `input` (`insertFromPaste`, `deleteByCut`), focused | accepted: a key admits the clipboard (`VIEW_INSERTIONS`); a paste after a press of any button but the primary one, Linux's PRIMARY selection on a middle-click (Chromium and Firefox: `pointerdown` and `auxclick` of button 1, then the same `paste` and `insertFromPaste`), is cancelled at its `paste` and `beforeinput` (BD10:EMBEDDER-1) |
| undo, redo (Control+Z, Control+Shift+Z, Control+Y) | `beforeinput` and `input` (`historyUndo`, `historyRedo`), focused | accepted |
| an input method's commit (`keyboard.insertText`) | Chromium, WebKit: `beforeinput` and `input` (`insertText`); Firefox: `compositionstart`, `insertCompositionText`, `compositionend`; focused | accepted |
| IME composition (CDP `Input.imeSetComposition`, Chromium) | `compositionstart`, `beforeinput` and `input` (`insertCompositionText`) per update, focused | accepted |
| a drop of text, into the focused field or another | `drop` while the field is not yet focused, then `focusin`, `beforeinput` and `input` (`insertFromDrop`), focused | accepted only of a drag the view's own document started (its trusted `dragstart`, until its `dragend`; the drop makes it the user's control); a drag from outside the view (the host page's, Firefox; an external one, Chromium) is cancelled at its `dragenter` and `dragover`, with no drop effect, and its `drop` and `beforeinput` (`VIEW_INSERTIONS`, BD10:EMBEDDER-2) |
| a value set by script, with no event; `setRangeText()` | nothing | undone at the next read |
| a value set by script with a synthetic `input` | an untrusted `input` | undone at once |
| `execCommand('insertText')` into the focused field | a trusted `input` (`insertText`; WebKit also `beforeinput`), focused | accepted only where the user's latest press or key was (the residual); undone after a script's `focus()` |
| checkbox: click, Space, its label clicked | a trusted `click` on the checkbox (on the label, then the checkbox), then `input` and `change` (`Event`); WebKit does not focus it on a label's click | accepted at the click |
| checkbox: a script's `click()` | an untrusted `click`, then **trusted** `input` and `change` | undone |
| radio: click, arrow keys | a trusted `click` on the radio, `input`, `change` | accepted, with its group |
| select: ArrowDown while focused | `keydown`, `input`, `change`, focused | accepted |
| select: Playwright's `selectOption` (script) | untrusted `input` and `change` | undone |
| range: a click on its track | `pointerdown`, then `input` **before** `focusin`, then `change` | accepted (a pointer's press) |
| range: arrow key | `keydown`, `input`, `change`, focused | accepted |
| date: typed | Firefox: `input` and `change` once complete, focused; Chromium and WebKit headless: no `input` in the probe | accepted where raised |
| reset button | `reset` at the form; the values change after it | the guest's defaults |
| spellcheck replacement, paste from the context menu | browser UI: not drivable here (not measured); they arrive on the focused field after the user's press on it | accepted (inferred) |

### What a fill looks like to the document (the seeded profile; case a)

[`probe-events.mjs`](probe-events.mjs); raw output `results/…/events*.json`, `bun summarize-events.mjs <file>`.

| Fill | Chromium 159 | Firefox 159 |
| :--- | :--- | :--- |
| history, the field chosen from | trusted `keydown`, `input`, `change`, `keyup`, each a plain `Event` (no key, no `inputType`), on the focused field, `:autofill` | trusted `beforeinput` and `input` (`InputEvent`, `insertReplacementText`) on the focused field, no `:autofill` |
| address, card: the field chosen from | as history | not measured (no saved address offered in the control) |
| address, card: every other field | the same four plain `Event`s on each field, **not focused**, `:autofill` | not measured |
| login, on load (host page's origin only) | the four plain `Event`s on each field, none focused | `beforeinput`, `input` (`insertReplacementText`), `change` on each, none focused |
| the history's key | a nameless field with id `r29note` is offered the history of name `r29note`; a field with a name of the view's and that id is offered nothing (with and without `autocomplete="off"`) | the same for id `email`: a nameless field offered, a named one not |

### Measured with the fix (case e: the library's default build with this change)

`results/2026-11-15_chromium-159.0.8154.6/library-fixed-*.txt`, `results/2026-11-15_firefox/library-fixed.txt`; the
before is the tables above (and `library-history.txt`, `library-flag-*.txt`, `library-two-arrows.txt`).

| Case | Before | With the fix |
| :--- | :--- | :--- |
| Chromium, history (`noac`, `ac`, `off`) | offered; the worker received `r29-typed-note` | not offered; nothing received |
| Firefox, form history (login and address forms, `noac`, `ac`) | offered; the worker received the email and the name | not offered; nothing received |
| Chromium at its defaults, address and login | not offered (the shadow root) | not offered; nothing received |
| Chromium with the switch, address (`ac`, `noac`, `hidden`) | all seven fields received, six of them off-screen in `hidden` | offered; the user's choice filled the field they were in, which the worker received (`Rtwonine Leakcheck`); the six others were undone in the view and never received |
| Chromium with the switch, card (HTTPS; `ac`, `hidden`) | holder and number received | only the holder, the field chosen from; the number, expiry and code undone, never received |
| Chromium with the switch, login form | the address email | not offered (`autocomplete="off"`) |

The served topology with the library is measured below ([Measured in the served document](#measured-in-the-served-document)).

**What it costs guests.** No browser autofill or autocomplete in a guest's form (a guest's `autocomplete` tokens,
`one-time-code` and `new-password` included, have no effect); a guest stylesheet's `[name=…]` selector matches nothing;
text inserted into a field the guest focused with `set({ focus })` before the user pressed or keyed anything in it (some
dictation) is undone; a hidden field named `_charset_` keeps the guest's value. Nothing of how a user edits a field
changed (the matrix; `test/e2e/view-values.spec.ts` on all three engines). The model's own cost, measured 2026-11-15 on a
view of 12 000 inputs, the median of 12 operations, the host page's longest stall (`test/e2e/host-share.ts`): a `set()` as
before (1 to 4 ms on each engine, its target alone visited); a render of one element 12, 13 and 20 ms (Chromium, Firefox,
WebKit) against 5, 2 and 5 ms before (every control visited twice, about 1 µs each); a keystroke the same as before (one control). All of it is
charged to the view's time budget, so the bound on the host page is unchanged.

## Measured in the served document

**Measured 2026-11-28 on Chromium 158.0.8127.36** (Chrome for Testing, the full build, `channel: 'chromium'`, new
headless), with a profile seeded by [`seed-chromium.mjs`](seed-chromium.mjs) as
[above](#seeding-and-the-positive-control) (read back in
[`results/2026-11-28_chromium-158.0.8127.36-served/seed.txt`](results/2026-11-28_chromium-158.0.8127.36-served/seed.txt)).
Case e is the library as it now runs a sealed app: the element frames `sealed-document.html` in its shadow root and the
file holds the view ([Method](#method)). Two bundles of the default build: from `f816e20` (before) and from `b28ee25`
(after the fix below), each with the `sealed-document.html` it wrote. The sequence, the TLS front for cards and the
history seeding are the ones above. Raw output:
[`results/2026-11-28_chromium-158.0.8127.36-served/`](results/2026-11-28_chromium-158.0.8127.36-served/) (before) and
[`results/2026-11-28_chromium-158.0.8127.36-served-fixed/`](results/2026-11-28_chromium-158.0.8127.36-served-fixed/)
(after); `bun summarize.mjs <file>`, and each `lib.case` line's `received` lists every detail the worker received.

**The frames, as the element builds them** (read in every case): the element's frame of the file has
`sandbox="allow-scripts allow-forms"`, `referrerpolicy="no-referrer"` and `credentialless`, and its document is the
file's URL with origin `null`; the file's frame of the view has `sandbox="allow-scripts allow-forms allow-orientation-lock"`
and `referrerpolicy="no-referrer"`, and the view is `about:srcdoc` with origin `null`. The view's form tree is rooted at
the file, an `http(s)` document, so Chromium's autofill admits it at its defaults, as it did the plain served topology
(cshadow): chrome://autofill-internals classified the view's address form and filled it (`library-internals.txt`).

**The control.** In the host page (case a), in both sets: the login filled on load (readable after the click); the
address (7 fields), the card on HTTPS (holder, number, expiry, code) and the history value filled after the choice. The
plain served topology (cshadow, before set) was filled the same way, but with the address email in the login form's
email field and no password.

### Before the fix: one bit per field of the saved profile

With the bundle of `f816e20`, no saved value but the chosen field's reached the worker. But after one choice in one
field Chromium fills every field the profile has a value for, each with trusted `keydown`, `input`, `change` and `keyup`
events (plain `Event`s, [above](#what-a-fill-looks-like-to-the-document-the-seeded-profile-case-a)). The value model
undid each field but the chosen one and forwarded those events with the undone value, `""`: for the address form in
the `chosen` step the worker received `keydown`, `input` and `change` with value `""` on `street`, `city`, `state`, `zip`,
`email` and `tel`, after `input` and `change` with `Rtwonine Leakcheck` on `name`. **The `partial` form is the proof
that these events carry the user's data:** of its name, organization, `address-line1` and `address-line2` fields, the
seeded address has no value for the second line; the host page's own form was filled in 3 of the 4, and the worker
received the empty events on `org` and `line1` and none on `line2` (`plain-partial.txt`, `library-partial.txt`). So a
guest read one bit of the user's saved data per field (has a phone, an organization, a second line, …), fields moved
off-screen included (`hidden`). A data finding of the `autofill` row (class A of [research 18](../18_finding_classes/README.md);
I16), at Chromium's defaults in the served document; the runs of 2026-11-15 with the switch show the same event counts.

**The fix** (`b28ee25`, `inSandboxView`, the value model): an `input` or `change` whose change the model did not accept
is undone and not forwarded, nor a `keydown` or `keyup` that is no `KeyboardEvent`; a text field's `change` after the
user typed into it still is.

### Results

"Received" is what the guest's worker received: the details of `sandboxView.on`, the submit's fields included. Every
case ran once in each set; `ac` and `hidden` (every field but the first off-screen) in both, and before the fix also
`noac`, `off` and `renamed` for the login, the address and the card, with the same result as `ac`. With
`AutofillExtractShadowDomIframes` on, every cell was the same as at Chromium's defaults, in both sets.

| Kind | Offered in the view | Filled in the view's document | Received before the fix (`f816e20`) | Received after it (`b28ee25`) |
| :--- | :--- | :--- | :--- | :--- |
| Login (HTTP and HTTPS) | nothing | nothing | no seeded value; no event of a fill | the same |
| Address (HTTP) | all 7 fields previewed | Chromium filled all 7; the view kept the chosen field and emptied 6 (`:autofill` stayed set on them; the view now replaces each, [below](#the-browsers-state-of-a-field-bd8iso-1)) | `Rtwonine Leakcheck` from `name` (its `input`, `change`, the Tab's `keydown` and `focusout`, the submit); **`keydown`, `input`, `change` with `""` on the 6 others** | `Rtwonine Leakcheck` from `name` alone; no event of the 6 others in the fill |
| Card (HTTPS) | all 5 previewed | filled all 5; the view kept the holder and emptied 4 | `Rtwonine Cardholder` from the holder; **the empty events on number, expiry month and year, code** | the holder alone; no event of the 4 others in the fill |
| `partial` (a field the profile has no value for) | 3 of 4 previewed | filled 3; the view kept the name | the name; **the empty events on `org` and `line1`, none on `line2`** | the name alone; nothing of `org`, `line1` or `line2` in the fill |
| History (`r29note`) | nothing | nothing | nothing | nothing |

After the fix, in every cell, the fill's step gave the worker the chosen field's `input` and `change` and nothing of any
other field. What the worker then receives of the other fields is the user's own Tab through them (`focusin`, the Tab's
`keydown`, `focusout`, each with `""`), the same for a field the profile fills and one it has nothing for (`line1` and
`line2` alike), and the submit, whose fields are every control's name with `""` but the chosen one's. Nothing saved for
the login or in the history reached the guest in either set. Reading the view between the steps changed nothing: the
worker received the same 45 details without those reads (`library-no-snapshots.txt`, before the fix).

### The browser's state of a field (BD8:ISO-1)

**Measured 2026-11-28 on Chromium 158.0.8127.36** (the full build, new headless), the profile and sequence above, with
[`probe-state-layout.mjs`](probe-state-layout.mjs): case e with a guest that sizes each field by the browser's state and
polls it. Each field sits in a 10 px scroller of its own, whose extent is the field's box: `#<id>:autofill` and
`#<id>:placeholder-shown` heights in a `<style>`, `field-sizing: content`, and `.s:has(#<id>:-webkit-autofill)` padding in
a linked registered stylesheet; a second scroller per field, 300 px of content scrolled to its end before the click,
narrows under `body:has(#<id>:autofill)`. The guest sets every scroller's position every 40 ms (`set({ scroll })`) and
reports each new extent its scroll events carry. Two bundles of the default build: of `5912405` (before) and with the
fix (after). Raw output:
[`results/2026-11-28_chromium-158.0.8127.36-state/`](results/2026-11-28_chromium-158.0.8127.36-state/),
`bun summarize-state-layout.mjs <file>`. On the `partial` form (name, organization, `address-line1`, `address-line2`, the
last of which the profile has no value for):

| Step | Before: the field's extent | Before: the clamped scroller | After |
| :--- | :--- | :--- | :--- |
| load | `10x61` … `10x70` (`:placeholder-shown`) | `300x30`, at 200 | every field `210x19`; every scroller `300x30` at 200 |
| ArrowDown (a preview; nothing accepted) | name `215x31`, org `222x38`, line1 `223x39`; line2 unchanged | name, org, line1 clamped to 0; line2 at 200 | the same as at load |
| Escape | back to the load's | **name, org, line1 stay at 0**; line2 at 200 | the same as at load |
| Enter (a fill), Tab, submit | name `215x31`; org `222x68`, line1 `223x69` (emptied by the view, still `:autofill`); line2 unchanged | as after Escape | the same as at load; the view's emptied fields no longer match `:autofill`, only the chosen one does |

The address form gave the same for its seven fields (every one previewed and filled), the `hidden` variant for the
off-screen fields' clamped scrollers, and no seeded value reached the guest in any run (`leaks []`). So before, a
preview the user dismissed gave the guest one bit per field of the saved profile, and the layout it left (a clamped
scroll position) stayed after the state was gone: holding the readback only while the state lasts would not have closed
it. A plain page ([`probe-persist.mjs`](probe-persist.mjs), `plain-persist.txt`) shows both without the library: a
scroller narrowed by `body:has(#org:autofill)` stays clamped after Escape, and a field whose `::placeholder` is 60 px
tall keeps its box (21 px) while previewed, so no rule of the guest's on a listed pseudo-element sizes a field by the
preview.

**What the view did from 2026-11-28 to 2026-11-29**, until the owner's decision ([below](#the-owners-decision-which-fields-hold-a-value-2026-11-29)) removed it (the `autofill` row of `INHERITED_CONTEXT`; `VIEW_SELECTOR_PSEUDO_CLASSES`,
`VIEW_SELECTOR_PSEUDO_ELEMENTS`, `VIEW_FIELD_CONTENT_STYLES`, `VIEW_STYLE_ADMISSIONS`): a guest rule applies only when its
selector names pseudo-classes and pseudo-elements of the allowlists, at any depth, in a `<style>` or a registered
stylesheet, which the view makes admitted as it makes its files, so what a `<link>` or an `@import` loads is admitted
text; and a field the browser filled and
the model undid is replaced by a new element of the view's, which holds the value the model accepted and no
`:autofill` (the table's last row; a value set to itself, as the model's undo in the fill's own event, leaves the state
set). `:placeholder-shown` and `field-sizing` depend on the grant `allowFieldContentStyles` (below): with `false` a rule
on the one is left out and the other is taken out of every declaration, which is what the table's "After" column
measured. Its cost, measured 2026-11-28 with the admission's algorithm over
a constructed sheet: 3 000 rules (145 450 characters) 7, 11 and 9 ms more than `replaceSync` alone on Chromium 158,
Firefox 159 and WebKit 27.2; 12 000 rules 40, 31 and 49 ms more; linear in the rules, inside the flush that applies the
sheet.

**With `allowFieldContentStyles`, then the default (owner, 2026-11-29; `OR-2026-11-29-autofill-presence`).** The grant, true unless the embedder set it
`false`, admits `:placeholder-shown` and keeps `field-sizing`, for CSS-only floating labels and fields that grow with
what they hold; `:autofill` and every other state stay out whatever it is. **Measured 2026-11-29 on Chromium
158.0.8127.36** with the same profile, harness and guest (`probe-state-layout.mjs --grants=…`), the default build bundled
from this change, under both values. Raw output:
[`results/2026-11-29_chromium-158.0.8127.36-field-content/`](results/2026-11-29_chromium-158.0.8127.36-field-content/)
(`library-granted-*.txt`: the grant left out; `library-withheld-*.txt`: `{"allowFieldContentStyles":false}`). On the
`partial` form:

| Step | Left out (true): the field's extent | `false` |
| :--- | :--- | :--- |
| load | name `10x61`, org `10x68`, line1 `10x69`, line2 `10x70` (`:placeholder-shown` heights, `field-sizing: content` widths) | every field `210x19`; every scroller `300x30` at 200 |
| ArrowDown (a preview) | **name, org and line1 `210x19`; line2 unchanged** | the same as at load |
| Escape | back to the load's | the same as at load |
| Enter (a fill), Tab, submit | name, the chosen field, `210x19` (it holds the value the user chose, which the guest receives); org and line1 back to the load's, renewed by the view | the same as at load |

The address form gave the same for its seven fields (each previewed, each `210x19` at the arrow and back after Escape),
and in the `hidden` variant, on either side, only the field in view reported an extent. No scroller clamped by a rule
on `:autofill` moved in either run (the rule is left out), and no seeded value reached the guest (`leaks []`). So the
grant leaves the guest one bit per field of the saved profile while a suggestion is previewed, through the two names,
never a value or its length (a previewed field is `210x19` whatever it would hold), and nothing after the preview ends:
the `autofill` row's residual `fieldContent` then, `fieldPresence` now. With `false` no field differs at any step, as before.

**A registered stylesheet was made admitted (2026-11-28 to 2026-11-29).** A sheet the browser loads cannot be admitted before it applies but by
holding it, and a hold cannot always end on Chromium: a `<link>` inserted with `media="not all"`, whose rules and whose
imports' rules the view would admit at its `load`, loads, but where one of its imports names a stylesheet whose own
`@import` names nothing (a reference on a cycle, left as written, which resolves to nothing against a `blob:` URL), the
sheet of that inner import throws a `SecurityError` as its rules are read, so the admission fails and the hold stays
(measured on Chromium 158 with a plain page: `load` fires, the walk throws at the third sheet; Firefox 159 reads it, and
WebKit 27.2 has no sheet there); and the URL of the file names its text unadmitted, for whatever else loads it. So the
view admits each registered stylesheet as it makes its file, and the file's URL names that text: a constructed sheet's
rules, admitted, and where a rule was left out the file's own text with the items the admission leaves out cut (the
library's tokenizer reads the rules, at-rules and declarations as CSS Syntax does), which the engine parses again and
whose rules must hold nothing off the lists, or the file applies nothing; or the text as given where nothing was left
out. The text is never longer than the file (BD9:LIM-1): the rules were at first written again from their serializations,
which an engine makes hundreds of times longer than the source (`a{all:var(--x);color:red}`, 25 characters, came back
as 13 357 on Chromium 158, 7 498 on Firefox 159 and 9 706 on WebKit 27.2, every longhand of `all`), so 1 MiB of such
rules with one left out ended WebKit's host page. An inert document's `<style>` would keep the `@import` rules, but on
Chromium 158 it is checked against the document's `style-src` like a `<style>` of its own, refused, and reported to the
host page's endpoint (Firefox and WebKit parse it, unchecked, and load nothing); a constructed sheet keeps no `@import`
on any engine. So the stylesheet's head, its leading `@import`s, is cut from it by the library's tokenizer
(`cssReferences`, `head`) and kept as written: each import loads a file the view made admitted, or nothing (its URL is a
slot or cut). The head stays only where the engine's own parser reads it, followed by a rule of the view's, as `@layer`
statements and that rule alone; else its imports are left out. The cost, once a build, was linear in the file, and docs/API.md's
[(d)](../../API.md#d-outside-the-bound) stated it while the admission stood. The view deletes no rule from a CSSOM: taking every other rule out of one list with
`deleteRule`, which moves every rule after the one it deletes, took 20 to 32 s for 4 MiB on the three engines.

**The bytes of an admitted stylesheet decide their own decoding** (BD9:ISO-1).
The admission reads a file as UTF-8, and the browser reads the bytes of its URL by the Encoding Standard's `decode`
(CSS Syntax): a leading byte order mark first, then the type's charset, then a `@charset` rule, then the referrer's
encoding. Bytes that carried the admitted text with no BOM were read by its `@charset` where the file kept one: a file
that starts with a BOM and `@charset "gbk"` passes the host's check (the BOM decides the file's own encoding) and was
served without the BOM, so the browser read it as GBK, in which the UTF-8 bytes of `中` and a backslash are two
characters, and a string the admission read ended early, leaving the rules after it live (measured on the three
engines, both values of `allowFieldContentStyles`; end to end on Chromium with a seeded profile, a dismissed preview
clamped exactly the scrollers of the fields the profile holds). So the view's URL of a stylesheet names the admitted
text after a UTF-8 BOM, so the text the browser parses is the text admitted, whatever the file names; a BOM was chosen
over a `charset=utf-8` parameter on the Blob's type because it ranks first in that order and is in the bytes themselves.
`test/e2e/view-stylesheet-encoding.spec.ts` registers a stylesheet with a BOM and a `@charset` of every encoding, with
none, and with a UTF-16 BOM or Latin-1 bytes (which get no URL), and compares each linked sheet's rules with the rules of
its UTF-8 text after the view's cut of URLs, which the view's URL of it names after the same BOM.

### Which fields are new elements after a fill (BD9:ISO-2)

**Measured 2026-11-29 on Chromium 158.0.8127.36** (the full build, new headless), the profile and sequence above, with
[`probe-renewal.mjs`](probe-renewal.mjs): case e with a guest whose CSS names only listed names. Every input has
`contain-intrinsic-size: auto 50px auto 50px`, and once the guest sets `--cv: hidden` on the form a second after load
(each field has been laid out, so each has a last remembered size), an input out of focus has `content-visibility:
hidden`: a field that is the element it was keeps its remembered size, a new element has none and takes the 50 px
fallback. Each field sits in a 10 px scroller whose extent the guest polls, as above. Two bundles of the default build:
from `f6cbe59` (before: the view renewed only the fields the fill reached and the engine marked) and with the fix (after:
every control the browser can fill but the user's). Each under both values of `allowFieldContentStyles`. Raw output:
[`results/2026-11-29_chromium-158.0.8127.36-renewal/`](results/2026-11-29_chromium-158.0.8127.36-renewal/)
(`library-before-*.txt`, `library-fixed-*.txt`; `-granted`: the grant left out, `-withheld`: `false`); each case's
`iso.truth` line is the view's own record at the end, `same` or `NEW` for each field against the element it was at the
click. The extents the guest read at the fill's step (`chosen`), the same under both values:

| Form | Before (`f6cbe59`) | After |
| :--- | :--- | :--- |
| `partial` (the profile has no second line) | name `210x19` (the chosen field); org and line1 `50x54`; **line2 `210x23`** | name `210x19`; org, line1 and line2 `50x54` |
| address (the profile fills all seven) | name `210x19`; the six others `50x54` | the same |

So before, the guest read which fields the saved profile holds, one bit a field, with no rule on a state of the browser's
and with the grant `false`: the fields the view renewed were exactly those the fill reached. After, every field but the
user's is a new element whatever the profile holds (`line2` is `NEW` in `iso.truth`), and the guest reads only that a
fill happened, which the chosen field's value already gives it. No seeded value but the chosen field's reached the guest
in any run (`leaks []`). What sets the renewal off is the fill of the user's own field: Chromium marks it `:autofill`
after the fill's events ([above](#what-a-fill-looks-like-to-the-document-the-seeded-profile-case-a)), so the renewal
followed a fill that reached no other field the same way. WebKit 27.2 lays a new input out at the fallback too (`50x19` against `206x19`), Firefox 159 at its
natural size (`200x19`), so Safari, where `:-webkit-autofill` sets the renewal off, would have shown the same as Chromium
before the fix; not measured there (no AutoFill in Playwright's WebKit).

### The owner's decision: which fields hold a value (2026-11-29)

**Decided 2026-11-29 by the owner** (`OR-2026-11-29-autofill-presence`): whether a field of the user's autofill data holds a value, one bit a field, is not
a leak; the values, and anything that reveals a value's content or length, still are. Every finding of the two sections
above (BD8:ISO-1, BD9:ISO-1, BD9:ISO-2) is that bit, read through the browser's states of a field (`:autofill`,
`:placeholder-shown`), `field-sizing` or which controls the view renewed. So the view applies the guest's CSS as written,
those names included, and renews no control after a fill; what protects the values stays: the view's own names,
`autocomplete="off"` and the value model, which forwards a value only as the user entered it into the control they are
in. The measurements above stand as measured: no seeded value but the chosen field's reached the guest in any run
(`leaks []`), and Chromium 158.0.8127.36 laid a field it previews or fills out at the fixed size, not by the suggestion's
text (`210x19` for every field it previews, whatever it would hold, against `10x61` to `10x70` for one it does not, under
`field-sizing: content` and `:placeholder-shown`; measured 2026-11-29,
[`results/2026-11-29_chromium-158.0.8127.36-field-content/`](results/2026-11-29_chromium-158.0.8127.36-field-content/)),
so a field's extent says that the preview reached it and nothing of its length. No CI job has a seeded profile, so a new
Chromium is measured again by hand with [`probe-state-layout.mjs`](probe-state-layout.mjs). What the guest reads is the
`autofill` row's residual `fieldPresence` (docs/THREAT-MODEL.md).

### Firefox 159.0 and WebKit 27.2

**Measured 2026-11-28 on Firefox 159.0** (Playwright 1.65.1's build, `firefox-1572`, headless), the default build
bundled from `1794c7e` (the value model's fix included), on a profile seeded by [`seed-firefox.mjs`](seed-firefox.mjs)
as [above](#seeding-and-the-positive-control): the login through about:logins, the form history typed and submitted on
the host page (fields `email`, `name`, `address`, `city`, `zip`, `phone`; `r29note` with `--seed-history`), the address
in `autofill-profiles.json`. Raw output:
[`results/2026-11-28_firefox-159.0-served/`](results/2026-11-28_firefox-159.0-served/). Firefox's popup selects on the
second ArrowDown, so the sequence presses it twice.

**The address control works now.** On 2026-11-15 no saved address was offered in the host page. The cause: the
formautofill add-on decides at its start whether addresses are available (`FormAutofill.isAutofillTypeAvailable`) and
registers its actor only then, from `extensions.formautofill.addresses.supported`, which Playwright's `playwright.cfg`
sets to `"off"`; the launch's `firefoxUserPrefs` turn it on only once the browser runs (the profile's `prefs.js` after a
run holds no `dom.forms.autocomplete.formautofill`, which the add-on sets when addresses are available at its start).
A region (`browser.search.region` `US`, `addresses.supportedCountries` `US,CA`) changed nothing. `seed-firefox.mjs` now
writes `extensions.formautofill.addresses.experiments.enabled` into `prefs.js` while the browser is closed, a pref
`playwright.cfg` does not name and which makes addresses available from the start; with it the control filled.
[`probe-firefox-addresses.mjs`](probe-firefox-addresses.mjs) reads the prefs through about:config, which Playwright could
not open here (its navigation never committed), so the cause rests on the add-on's source and the prefs it leaves.

| Kind (`ac`, `noac`, `hidden`) | Control: host page (a) | Plain served topology (cshadow) | Library (case e) |
| :--- | :--- | :--- | :--- |
| Login (`email`, password) | user name and password filled on load | the form-history email in the email field after the choice; no password | nothing offered; nothing received |
| Address | offered; all 7 filled after the choice | **no address offered**; the form-history value of `name` filled after the choice | nothing offered; nothing received |
| `partial` | offered; 3 of 4 filled (no second line saved) | no address; the form-history `name` | nothing offered; nothing received |
| Form history (`r29note`; `ac`, `noac`, and `hidden` in e) | filled after the choice | filled after the choice | nothing offered; nothing received |

So on Firefox nothing saved reached the guest: the view's names and `autocomplete="off"` keep the form history out (the
plain served document, cshadow, is filled with it), and no login is offered in an opaque document. In every case e the
worker received the user's own events only: the click, the two ArrowDowns, Enter (which submits the form, the popup being
closed), the Tab through the fields, each with `""`, and submits whose fields are all `""`.

**Why no address in the served document on Firefox: the shadow root.** Firefox 159 fills an address in a frame of every
topology but one in a shadow root: b, c, cc and d (the served file framed with `sandbox` and without, its `srcdoc` child, a
sandboxed `srcdoc`) were offered and filled all 7 fields after the choice; cshadow and dshadow (a frame in an open shadow
root, opaque or of the host page's own origin) offered the form history only (`plain-frames.txt`, `plain.txt`). That is
Firefox's behaviour, not the library's; the value model does not depend on it, and is what holds if Firefox changes it.

**WebKit 27.2** (Playwright's build, `webkit-2388`, headless): the control offered nothing. A value typed and submitted
in the host page's field `r29note` was not offered there again, and nothing was filled in the login or address form
(`webkit-plain.txt`; the profile is empty, since the build keeps no saved logins, addresses or cards). Playwright's
WebKit has no autofill, as above; Safari is the browser to measure ([checklist](#safari-checklist)).

### Not measured in the served document

- **Safari**: the [checklist](#safari-checklist) applies to case e as it is now. WebKit is not a substitute (above).
- **Firefox's saved cards** (the card number needs the OS key store, which the machine has none of) and Firefox's
  address autofill in the served document while the element's frame is in a shadow root, which Firefox 159 does not
  offer (above): if Firefox starts to, the Chromium rows are what the view's value model gives.
- **A password-manager extension** ([below](#a-password-manager-extension-any-browser)).
- **The markup variants** `junk`, `bare`, `bare-text*`, `renamed-junk` and `search*`, and `fix`: not run; after the fix,
  `noac`, `off` and `renamed` were not run either.
- **A credential saved for the file's own origin**, autofill on typing, and a guest's programmatic focus.
- **Repeats**: each cell ran once per set.
- **Firefox**: `off`, `renamed` and the other variants, and `noac` and `hidden` of the history in the control.

## Not measured

- **WebKit and Safari.** Playwright's WebKit build has no Keychain or AutoFill integration, and Safari does not run on
  Linux. The checklist below is for a person with a Mac.
- **Firefox's card autofill**, and its address autofill in the runs of 2026-11-15: no saved address was offered in the
  host page's own form then (the control failed), for a reason found later ([Firefox 159.0 and WebKit
  27.2](#firefox-1590-and-webkit-272)); cards need the OS key store. Nothing is concluded about cards.
- **Chromium's password manager across sites** (affiliated sites, a credential saved for the served file's own origin,
  passkeys and WebAuthn conditional UI): not measured. Only the host page's own origin was saved.
- **`textarea` and `select` as the field the user clicks**, and a `select` among filled fields (country, expiry month):
  not measured with a profile. The value model treats them as it treats every control (a `select` filled while the user is
  in another field is undone); `test/e2e/view-values.spec.ts` covers a `select`, a range and a `textarea` set by script.
- **Safari.** The model's rules for a checkbox, a radio and a `select` do not depend on focus because Safari on macOS does
  not focus them on a click; that was chosen from WebKit's behaviour on Linux (a checkbox not focused by its label's
  click), not measured on Safari.
- **Autofill on typing** (Chromium's suggestions after the first characters typed, `AutofillAddressSuggestionsOnTyping`)
  and suggestions on a guest's programmatic focus (`sandboxView.set(id, { focus: true })`): not measured; every case
  here began with a click.
- **A real HTTPS origin with a certificate from a public CA**, other channels of Chromium (stable, beta), Android
  WebView, and a real user profile with sync: not measured. HTTPS here is the TLS front with a certificate Chromium
  takes as valid by its SPKI hash.
- **Repeats.** Each cell ran once per batch; the cells that two batches share (cases a to e on Chromium, a on Firefox)
  agree.

### Safari checklist

On a Mac with this checkout, Bun and Safari (Settings, AutoFill: "Using information from my contacts", "User names and
passwords", "Credit cards" on):

1. Build the default bundle outside the repository and serve case e and the plain cases without a browser:
   `bun scripts/build-lib.ts --out ../r29/dist`, then in this folder
   `R29_SCRATCH=/abs/path/r29 bun run-library.mjs --serve-only` (case e) or `R29_SCRATCH=/abs/path/r29 bun run-plain.mjs --serve-only`
   (cases a to d and their shadow forms, `…/host?case=<case>&kind=<kind>&variant=<variant>`). Both listen on
   `http://127.0.0.1:18929`, a secure context; Safari offers cards only on HTTPS, so for cards put a TLS proxy the Mac
   trusts in front.
2. Save a password for `http://127.0.0.1:18929` in the Passwords app, give your own contact card an address, email and
   phone, and save a test card in Safari's AutoFill settings (dummies, as in [Seeding](#seeding-and-the-positive-control)).
3. In the host page, type a value into a field named `email` and submit it once (`/host?case=a&kind=login&variant=noac`
   is enough): the history.
4. The control first: `/host?case=a&kind=login&variant=ac`, `kind=address`, `kind=card`. Is anything filled on load;
   does clicking the first field show a suggestion or the AutoFill key; after choosing it, is the value in the field?
   Without a working control, a negative below means nothing.
5. Then `/lib-host?kind=login&variant=noac` (its first field is named `email`: the history, and the login),
   `kind=address&variant=ac` and `kind=card&variant=ac`: the same questions, and what the host page's `window.__guestLog`
   (the guest's reports, in Web Inspector's console) contains after the choice. A bundle of this checkout applies the
   view's names, `autocomplete="off"` and its value model to every variant.
6. The same for `case=b`, `c` and `cshadow`, where script in the frame reads the value (its reports are in the host
   page's `window.__r29log`).

### A password-manager extension (any browser)

Not measured here either. An extension that reads the page is outside the threat model
([out of scope](../../THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do): it can read and change any frame),
and nothing in the library protects the user from one. This checks the other direction only: whether a guest receives
what an extension fills into the view's fields. With the servers of step 1, in Chrome, Firefox or Safari with a
password-manager extension that holds a login for `http://127.0.0.1:18929` and an identity (name, address, email):

1. The control: `/host?case=a&kind=login&variant=ac` and `kind=address`. Does the extension offer or fill?
2. `/lib-host?kind=login&variant=noac` and `kind=address&variant=ac`: does the extension show its icon or menu in the
   view's fields, does it fill them (on load, on a click, from its own menu), and what does the host page's
   `window.__guestLog` contain afterwards?

An extension sets a field's value from script of its own, so the browser's `autocomplete`, `name` and `type` rules
do not bind it; the view's value model does: what it writes into a field the user is not in is undone before the guest
hears of it, and what it inserts where the user is typing is the `autofill` row's residual.
