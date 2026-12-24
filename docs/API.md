# API reference

The complete public surface of `web-sandbox`: the element, its configuration, methods and events, and the
globals the guest gets in each mode. For an overview start with the [README](../README.md); for why each part
is built the way it is, follow the links to the decision records (ADRs); for what the sandbox defends and what it
leaves to you, read the [threat model](THREAT-MODEL.md).

- [Glossary](#glossary)
- [Before you ship](#before-you-ship)
- [Registering the element](#registering-the-element)
- [The element](#the-element)
- [Builds](#builds)
- [Browsers](#browsers)
- [Configuration](#configuration)
- [Methods](#methods)
- [Events](#events)
- [Lifecycle](#lifecycle)
- [Refusal codes](#refusal-codes)
- [Files](#files)
- [Guest globals](#guest-globals)
- [Modes](#modes)
- [Mode limits](#mode-limits)
- [Building an app in sealed mode](#building-an-app-in-sealed-mode)
- [Limits](#limits)
- [The view's cost to the host page](#the-views-cost-to-the-host-page)
- [Host page policy](#host-page-policy)
- [Exports](#exports)
- [Examples](#examples)
- [Measured figures](#measured-figures)

---

## Glossary

<a id="glossary"></a>The docs use one term for each of these, in headings too.

| Term | Means |
| :--- | :--- |
| **embedder** | You: the developer of the page that embeds the sandbox. |
| **host page** | The page the `<web-sandbox>` element is in, and its origin, policy, cookies and code. "Your page" is the host page, said to the embedder. |
| **app** | What the element runs: the content you give `start()` as its first argument (`html`, `entry`, `files`). |
| **guest** | The app's code while it runs, in its realm (a worker, or in cooperative mode a document), and what that code can reach. "Guest-chosen" is what only the guest decided. |
| **grants** | What you allow the app: the second argument of `start()` (host methods, `guestWrites`, `origins`, the other options). |
| **environment** | The frames and worker one build of the app makes. `reset()` makes a new one; the app's files and the grants stay. |
| **view** | The library's own visible frame in sealed and strict mode. It runs only the library's script, admitted by its hash, and shows what the guest's worker renders. In sealed mode the view is an `about:srcdoc` frame inside the served file; strict mode's is a `srcdoc` document with the same bootstrap. |
| **worker** | Where guest code runs in sealed and strict mode (and alone in worker mode). |
| **served file** | `sealed-document.html`: the one static file you serve, which holds sealed mode's view. Other names for it in older text ("served document", "sealed document") mean the same file. |
| **network modes** | Strict, cooperative and worker mode, with the options `origins` and `fetchBridge`. |
| **default build** | The package as built by default: sealed mode alone. |
| **network build** | The package built with `WEB_SANDBOX_NETWORK_MODES=1`: sealed mode and the network modes ([Builds](#builds)). Text that is only true of it says so (**network build**). |

---

## Before you ship

<a id="before-you-ship"></a>One row for each risk of embedding an app you do not trust that the library cannot remove for you: what it is, where
it holds, what to do and where the detail is. The rest of this reference says how each part works; this section is what
to read before the page goes live. Rows marked **network build** are true only of the network build ([Builds](#builds)).

| Risk | Modes and engines | What to do | Detail |
| :--- | :--- | :--- | :--- |
| <a id="ship-scroll"></a>**The guest scrolls your page and moves its layout.** The user's own acts on the app's controls and keys scroll it, and `autoResize` lets the app set the element's height. | Sealed and strict mode; the reveals by engine in the warnings. Cooperative mode: the guest's `focus()` scrolls as in any frame. | Give the element a fixed height no taller than your window and keep it wholly in the window; confirm a control with consequences in a `<dialog>` opened with `showModal()`, never beside or after the element; leave `autoResize` off for such a page. | [acts](#warning-acts-scroll), [keys](#warning-keys-scroll), [`autoResize`](#warning-auto-resize) |
| <a id="ship-draws"></a>**The app's controls draw past the element's box.** A cursor image (at most 128 px past the edge, Firefox), a tooltip, a drop-down or a suggestion list, in text the app chose. | Every mode; the 128 px bound of a cursor image is sealed and strict mode's (an image only through a registered stylesheet); Firefox, Chromium and WebKit differ in what is drawn. | Put your page's own instructions, confirmations and permission prompts in a `<dialog>` opened with `showModal()`; where Firefox users matter keep controls that act more than 128 px from an edge. | [the pointer and the window](#warning-pointer-and-window) |
| <a id="ship-prompts"></a>**A prompt of your page's beside the element can be covered or acted on through the app's popups.** | Every mode and engine. | Open every prompt that asks the user's trust with `showModal()`; a non-modal `<dialog>`, a popover or a fixed box leaves the element interactive. | [modal prompts](#warning-modal-prompts) |
| <a id="ship-text"></a>**Every string the guest can set is attacker text.** A log line, a violation's `blockedURI`, a `fetch` record's `url`, a write's path and bytes, a call's result, the arguments of a host method. | Every mode. | Show it with `textContent`; never pass it to an HTML, URL, `eval`, template or `console` format-string sink; do not forward it to a network sink, an error reporter or analytics as if it were your page's own event. | [guest-chosen text](#guest-chosen-text), [in your console](#guest-text-in-the-console) |
| <a id="ship-methods"></a>**The host methods you grant are the attack surface you add.** | Every mode. | Validate every argument, copy objects with spread (`{ ...arg }`), never `Object.assign` (it turns an own `__proto__` key into a prototype change) or `for…in`, and throw only errors whose message the guest may see. | [threat model](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do) |
| <a id="ship-document-trust"></a>**Whoever answers `documentUrl` is trusted with every app.** | Sealed mode. | Serve the file from your own origin; on a second hostname (a CDN, a bucket behind a name) trust that host as you trust the host of the library's script. | [Registering the element](#registering-the-element) |
| <a id="ship-document-headers"></a>**A policy header on the served file ends the build.** | Sealed mode. | Serve `sealed-document.html` unchanged as `text/html` with no `Content-Security-Policy`, `Content-Security-Policy-Report-Only`, `X-Frame-Options` or `frame-ancestors`, a site-wide header's path left out; for a file on another origin list those headers in `Access-Control-Expose-Headers`. | [Registering the element](#registering-the-element) |
| <a id="ship-fetch-wrapper"></a>**A `fetch` wrapper installed before the library sends its token to `documentUrl`'s host.** | Sealed mode. | Load the library before such a wrapper, or have the wrapper leave `documentUrl` alone. | [Registering the element](#registering-the-element) |
| <a id="ship-isolation"></a>**A cross-origin isolated host page is refused, and a `Cross-Origin-Embedder-Policy` without isolation can end the build on Firefox and WebKit.** | The refusal of isolation: every mode and engine. A COEP without isolation ends only sealed mode's build, on Firefox and WebKit. | Run the sandbox from a page that is not isolated (a cross-origin frame, Chromium only, or a popup without COOP and COEP). Under only a COEP, Firefox and WebKit refuse the frame of a file whose response does not opt in, and which header makes them frame it is not measured with the library: test the pair you ship on each engine. | [a cross-origin isolated host page](#cross-origin-isolated-host), [Host page policy](#host-page-policy) |
| <a id="ship-policy"></a>**Your page's policy can refuse what the sandbox needs.** | Strict mode and the other **network build** modes (`srcdoc` frames inherit it); sealed mode needs only `documentUrl` in `frame-src`, and in `connect-src` so the element can check the file (without it there is no check, and one violation per build). | Allow the view bootstrap's hash (`viewScriptHash()`), `worker-src blob:` and the library's two style hashes; pass your page's policy as `hostContentSecurityPolicy` when you list `origins` or `fetchBridge.allow`; name the Trusted Types policy `web-sandbox`. | [Host page policy](#host-page-policy), [your `connect-src`](#your-connect-src) |
| <a id="ship-unsafe-inline"></a>**Cooperative and worker mode cost your page its script policy.** They need `'unsafe-inline'` in your `script-src`, which a browser ignores next to a hash or a nonce. | **Network build**, cooperative and worker mode. | Prefer sealed mode (the default) or strict mode. | [Host page policy](#host-page-policy) |
| <a id="ship-event-source"></a>**A cooperative guest can post to your page's window and creates frames of its own.** | **Network build**, cooperative mode. | Check `event.source` in your own `message` listeners; do not target named frames or windows on a page that embeds sandboxes. | [The element](#the-element), [cooperative-mode limits](#cooperative-mode-limits) |
| <a id="ship-shared-memory"></a>**In cooperative mode on WebKit under your `Cross-Origin-Embedder-Policy: require-corp`, a Spectre-style read of your page's process is a remote possibility.** | **Network build**, cooperative mode, WebKit. | Where WebKit users matter and the content is not your own, do not combine cooperative mode with `require-corp`: use sealed or strict mode. | [the warning](#warning-cooperative-shared-memory) |
| <a id="ship-links"></a>**A click or Enter in the view is a choice the app can steer among the URLs in `links`.** | Sealed and strict mode. | List only URLs you would let the app send the user to at any moment. | [`links`](#links) |
| <a id="ship-animations"></a>**`allowAnimations: true` and `allowAutoplay: true` run the app's animations and media on your page's main thread, outside the view's time budget.** | Strict and sealed mode, where the browser runs the view on your page's thread (Firefox, WebKit, Android, the headless shell). | Leave both off, the defaults; the figures are in the view's cost. | [`allowAnimations`](#allowanimations-and-allowautoplay), [the view's cost](#the-views-cost-to-the-host-page) |
| <a id="ship-thread"></a>**The view shares your page's thread** where the browser places it there, so what it renders is work on that thread. | Strict and sealed mode; Firefox, WebKit, Android, Chromium's headless shell. | Nothing to configure: the budgets bound the view's work, the costs outside them are listed, and `terminate()` ends the sandbox. | [the view's cost](#the-views-cost-to-the-host-page), [Budgets](#budgets) |
| <a id="ship-origin-null"></a>**The target of a `fetchBridge` request sees `Origin: null` and no credentials.** | **Network build**, strict, cooperative and worker mode. | Never answer `Access-Control-Allow-Credentials: true` or treat `null` as trusted. | [`fetchBridge`](#fetchbridge) |
| <a id="ship-opt-ins"></a>**Opt-ins widen the model:** `scriptUnsafe`, `unsafeCapabilities`, `origins`, `fetchBridge`, `allowAutoplay`. | `origins` and `fetchBridge` are **network build** options. `scriptUnsafe` and `unsafeCapabilities` are options of both builds that take effect only in the network modes: sealed mode refuses `scriptUnsafe: true`, and strict and sealed mode drop `unsafeCapabilities` with one warning. `allowAutoplay` is in every build, for strict and sealed mode. | Leave each off unless the app needs it. Not each one warns: `scriptUnsafe` warns once per element and each `unsafeCapabilities` entry once; `origins` and `fetchBridge.allow` warn only for an entry they drop or a loopback, private or own-origin host they keep; `allowAutoplay` does not warn, and on Firefox it tells the app whether the user has clicked or typed on your page yet ([one bit](#warning-autoplay-activation)). | [Configuration](#configuration), [threat model](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do) |
| <a id="ship-frame"></a>**A frame of another site on your page can cooperate with the guest** and read what the guest changes of your layout. | Every mode. | A page that hands a sealed app data that must not leave shows no frame of a site it does not trust. | [threat model](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do) |
| <a id="ship-undo"></a>**On WebKit the user's undo in the app can undo their typing on your page and in its other frames.** WebKit keeps one undo history for the page and undoes its newest edit first, whichever field it is in: the user's Undo or Redo in the app can undo or redo what they typed into your page's fields or another frame of the page's. The app cannot start it. | Sealed and strict mode on WebKit, with `allowUndo` left out (Safari on macOS and iOS not measured); Chromium and Firefox keep undo within the frame. | Where the app has its own undo, or needs none, set `allowUndo: false`: the view then cancels the undo and redo keys in the app, so they do not reach the page's history; an Undo from the browser's Edit menu, a field's context menu or a touch gesture still does. So where unsaved typed input of consequence sits beside the element, with the browser's undo kept or not, keep it restorable, or cancel the undo of your own fields while the element has the focus (not your page's other frames'). | [the warning](#warning-undo-history) |
| <a id="ship-autofill"></a>**On Chromium the app can learn which fields of the user's saved address or card hold a value** while they preview or take a suggestion of the browser's autofill in a field of the app, never the values or their lengths. | Sealed and strict mode, Chromium. | Nothing: not a leak, by the owner's decision (`OR-2026-11-29-autofill-presence`). | [Forms and the browser's autofill](#forms-and-the-browsers-autofill) |
| <a id="ship-presentation"></a>**The app can read your page's colour scheme, its CSS `zoom` on the element or an ancestor, whether your page is fullscreen, and that your page is printed**, through the media features its CSS evaluates and the layout a print gives the view. Documented, not handled (`OR-2026-12-13-host-presentation`, `OR-2026-12-18-host-print`). | Every mode, as any frame of your page reads them: the colour scheme on Firefox, the zoom on Chromium, the fullscreen on Chromium and Firefox, a print on every engine (one bit per print; its lazy images measured on Chromium). | Where one of them is a setting of your page's that must stay its own: no `color-scheme` on your page's root, the element or its ancestors, and no `<meta name="color-scheme">` (Firefox); no `zoom` on the element or its ancestors (Chromium). Where a print must stay your page's own, the warning says how to take the element out of it. | [The warning](#warning-presentation) |
| <a id="ship-find"></a>**The app can follow what the user searches for with the browser's find-in-page.** Find-as-you-type scrolls the view to a match the app shows, and the app reads its own scroll: an app that lays out candidate strings at known offsets can tell which one the user's query matched, character by character, while the match is in the view. Reasoned, not measured: no test driver reaches the browser's find bar. | Every mode, on every engine, as in any frame of your page. | Nothing the library can do stops the browser's find bar. Where the user may search your page for something the app must not learn, do not show the app beside it, or end the app (`terminate()`) first. | [Threat model, accepted risks](THREAT-MODEL.md#accepted-risks-and-open-items) |
| <a id="ship-media-paste"></a>**On Linux with a Chromium browser, a middle click the app lures onto its video or audio player can paste what the user last selected into the app's field**, on your page or in any other application: the whole selection, once per click. Documented, not handled (`OR-2026-12-18-media-primary-paste`). | Sealed and strict mode on Chromium on Linux: about 2 to 3% of desktop visitors (Linux about 4% of desktop browsing × a Chromium browser about two thirds), and of them only a user who middle-clicks the app's player while something worth taking is selected (unmeasured). Firefox and WebKit paste nothing. | Nothing in the configuration turns it off. Where users on Linux may have selected something the app must not learn while the app is shown, do not embed an app you do not trust whose media players they would click, or end it (`terminate()`) first. | [The warning](#warning-media-paste) |

### The warnings

Each warning below has the same form: a bold risk, what is measured, and **What to do**.

<a id="warning-acts-scroll"></a>**Warning: some acts of the user's on the app's controls scroll your page, and the app
decides how far.** Three reveals of the browser's own that no call of the view can prevent, each the user's act on the
app's control ([`OR-2026-12-12-unpreventable-reveal`](RULINGS.md#or-2026-12-12-unpreventable-reveal); the residual `unpreventableReveal` of the `scrollPosition` row in the
[threat model](THREAT-MODEL.md#the-host-pages-context); BD13:EMBEDDER-1):
- on Chromium, a press on a `date`, `month`, `week`, `time` or `datetime-local` input focuses one of its fields with a
  scroll whatever the view asked;
- on Chromium, a click, double click or held press on a customizable select (`appearance: base-select` on the select
  and its `::picker(select)`) opens its picker and scrolls its selected option into view;
- on Firefox, the user's drop of a drag of the app's own text into a field focuses the field and reveals its caret.

How far: the app places the control anywhere in its own box, by a rule on `:focus`, `:focus-within`, `:has(:focus)` or
`:active` too. For a control in the sandbox's document the reveal stops once a point of the element's box is in the
window, as for the user's keys below. A picker is in the top layer and a control the app makes `position: fixed` is
outside the sandbox's document: the browser reveals them by their own offset, past the element's box, and the library
sets no bound but how far your page scrolls ([`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker), [S111](backlog/S111.md#s111)). Measured 2026-12-12, headless, with
the element 400 × 1400 px at the top of a 1280 × 720 window and a rule that moves the control 1290 px as it takes the
focus: one click on a date input moved your page 1010 px on Chromium 159 (1020 px with an `:active` rule), and one drop
into a text field 1010 px on Firefox 159; a picker the app fixes at `top: 6000px` moved it 5749 px on Chromium; a drop
into a field fixed at `top: 3000px` about 2660 px on Firefox. Firefox and WebKit 27.2 focus a date input without a
scroll, and Chromium and WebKit reveal nothing at a drop. A reveal past the box can move your page within one act of
the user's: on Chromium, a double click on a customizable select whose picker the app placed past the element's end
landed its second click on the control after the element. Only the user's act starts such a scroll: nothing the app
does on its own scrolls your page.

**What to do:** give the element a fixed height no taller than your page's window, and keep it wholly in the window
while the user works in it, which leaves nothing of the sandbox's document to reveal. That does not stop a picker's or a
fixed-position field's reveal, which the browser moves by its own offset (measured 2026-12-12, headless, a 400 × 600 px
element wholly in a 1280 × 720 window: a picker at `top: 3000px` moved your page 2189 px on Chromium 159, a field fixed
there 2655 px at a Tab and 2303 px at a key on Firefox 159, and nothing on WebKit 27.2); such a scroll stops only at the
end of your page's scroll range. So confirm a control with consequences in a `<dialog>` opened with `showModal()` (a fixed layer or a popover avoids the
scroll, but not the app's popups: [modal prompts](#warning-modal-prompts)), never by a control beside or after the
element.

<a id="warning-keys-scroll"></a>**Warning: the user's own keys scroll your page, as in any frame, and the app decides how far.** At the user's key, edit
or composition in a focused field the browser reveals the field's caret through every scrolling ancestor, your page
included, and their Tab reveals the control it lands on. The app places the field and its caret anywhere in its own box
(`set({ css })`, a `render()`, a rule on `:focus`, a rule that moves the caret inside the field, such as a large
`padding-top`), so it chooses the amount: up to what brings a point of the element's box into the window, at the
window's nearest edge on Chromium and Firefox and centred on WebKit. A field the app makes `position: fixed` outside the
sandbox's window is outside its document, and Firefox and WebKit reveal it at the user's Tab or key by its own offset,
past the element's box, as far as your page scrolls (a field at `top: 3000px`: about 2310 to 2660 px, measured
2026-12-12 on Firefox 159 and WebKit 27.2; [`OR-2026-12-12-fixed-picker`](RULINGS.md#or-2026-12-12-fixed-picker), [S111](backlog/S111.md#s111)). The library does not check a key against where the
field is: a caret's place inside a text control cannot be read (the `scrollPosition` row of the
[threat model](THREAT-MODEL.md#the-host-pages-context); BD12:EMBEDDER-1). Measured 2026-12-05, headless, with the element
400 × 1400 px at the top of a 1280 × 720 window and the user's field pressed at its visible top, one key: a `:focus` rule
of `padding-top: 1200px` on a 1300 px textarea moved your page 556 px on Chromium 159, 557 px on Firefox 159 and 911 px on
WebKit 27.2; `font-size: 1000px` 63, 81.5 and 63 px. 

**What to do:** the measures of [the warning above](#warning-acts-scroll):
a fixed height no taller than the window, the element kept wholly in it, and a confirmation in a `<dialog>` opened with
`showModal()`, never a control beside or after the element.

<a id="warning-undo-history"></a>**Warning: on WebKit the user's undo in the app can undo their typing on your page and in its other frames.** WebKit
keeps one undo history for the page, every frame's edits in it, and undoes its newest edit first, whichever field it is
in. So the user's Undo (Control+Z) or Redo (Control+Shift+Z, Control+Y) with the focus in the app, in a field of the
app's or on another of its elements, undoes or redoes, step by step, past their newer edits in the app, what they typed
into your page's fields and into the fields of the page's other frames, same-origin or cross-origin; those fields hear
trusted `beforeinput` and `input` events of the kinds `historyUndo` and `historyRedo`, as if the user had pressed the
key there (measured 2026-12-18 on WebKit 27.2, Linux; Chromium 159 and Firefox 159 keep the history within the frame;
Safari on macOS and iOS, its Edit menu and iOS's undo gestures are not measured). The app cannot start it: its code has
no document and no edit command, and the view runs none; it is the user's own key, and nothing of it reaches the app.
By default the library leaves the browser's undo to the user in the app's fields
([`OR-2026-12-13-undo-history`](RULINGS.md#or-2026-12-13-undo-history)); [`allowUndo: false`](#option-allowundo) takes it
out of the view ([`OR-2026-12-18-undo-opt-out`](RULINGS.md#or-2026-12-18-undo-opt-out); the `undoHistory` row of the
[threat model](THREAT-MODEL.md#the-host-pages-context)).

**What to do: for an app that has its own undo, or needs none, set `allowUndo: false`, and let the app undo its own
way.** The view then cancels the undo and redo keys wherever the focus is in the app (Control+Z, Command+Z,
Control+Shift+Z, Command+Shift+Z, Control+Y, a keyboard's Undo and Redo keys) and refuses every undo or redo of its
fields, on every engine, so none of these keys in the app reaches the page's history. The app still hears each key, with
its modifiers, and sets its fields itself:

```js
// the app, in its worker: its own history of a field's values, and the undo key
const values = [''];
sandboxView.on('input', 'note', (detail) => { values.push(detail.target.value); });
sandboxView.on('keydown', 'note', ({ key, modifiers: { ctrl, meta, shift, alt } }) => {
    const undo = (ctrl || meta) && !shift && !alt && key.toLowerCase() === 'z';
    if (!undo || values.length < 2) return;
    values.pop();
    sandboxView.set('note', { value: values[values.length - 1] });
});
```

What raises no event the view can cancel stays the browser's: an Undo chosen from the browser's Edit menu or a field's
context menu, a touch device's undo gesture, and a key binding of the platform's outside the list above.

Where the app keeps the browser's undo, or for what `allowUndo: false` leaves (the menus, a touch gesture), and WebKit
users matter: keep no unsaved typed input of consequence (an amount, a recipient, a draft) in a field of your page
beside the element, or keep it where you can restore it (save it as it is typed, or in a form you can reset to its saved
state); or refuse an undo or redo of your own fields while the element has the focus, which keeps them on every engine
(measured), wherever the element is, a shadow root of yours included:

```js
// `sandbox` is your <web-sandbox> element: its root's focused element is the element while the focus is in the app
addEventListener('beforeinput', (event) => {
    const history = event.inputType === 'historyUndo' || event.inputType === 'historyRedo';
    if (history && sandbox.getRootNode().activeElement === sandbox) event.preventDefault();
}, true);
```

This keeps your own document's fields only: the fields of the page's other frames, same-origin or cross-origin, hear
their own events, which your listener does not. And on WebKit a cancelled undo still takes its entry of the history:
once the user's Undo in the app was refused for your field, their own Undo in that field does nothing. That the listener
also refuses an undo from a menu or a touch gesture is reasoned (the browser raises the same `beforeinput` for it), not
measured. (`document.activeElement === sandbox` fails for an element in a shadow root, where it is the root's host, and
`:focus-within` matches nothing while the focus is in a frame's document.)

<a id="warning-auto-resize"></a>**Warning: with `autoResize` the guest decides the element's height, so it can shift the layout around and after the element under the user's pointer.**
Do not put a confirmation, a permission prompt or any control that acts (delete, publish, pay) where the element's height
decides its position. The library offers no control of its own for expanding, and the two protections of
[`autoResize`](#autoresize) (the height never decreases, and a growth is held while the user points at the element)
reduce the shift; they do not prevent it. A guest that observes the pointer leave can grow just after the hold, and a user
who rests longer than the hold before clicking is not protected; a growth the hold does not hold, because your page heard
of the pointer late (WebKit's wheel scroll) or saw no touch (cooperative mode's touch press, Chromium and WebKit), can move
the element itself in a layout where a taller element does not cover its former box (a multi-column or wrapping
container); and a guest can grow blindly, up to `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` times a second ([Limits](#limits)).
And a page that hands a sealed app data that must not leave shows no frame of a site it does not trust: a frame laid out
after the element reads the height's changes and can send them to its own server
([threat model](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do)).

**What to do:** put such a control in a `<dialog>` opened with `showModal()` (a fixed layer or a popover avoids the
shift, but not the app's popups: [modal prompts](#warning-modal-prompts)), or give the element a fixed height and leave
`autoResize` off. The modal makes the element inert, so the app's tooltips, drop-downs and suggestion lists
cannot be drawn or opened over it.

<a id="warning-pointer-and-window"></a><a id="the-pointer-and-the-window"></a>**Warning: what the browser draws for the app's controls reaches past the element's box, in text the app chose.** The app's CSS keeps `cursor`, and an image of the
app's as a cursor only through a registered stylesheet it links (a `<style>`, a style attribute and `set({ css })` keep
no URL the view did not mint). The pointer is then inside the element and the image at most 128 × 128 px (the engines
refuse a 256 px one), so its pixels reach at most 128 px outside the element's box, and a click lands in the sandbox,
never on your page. Firefox draws the image across the element's edge; Chromium and WebKit show an image cursor only
while it lies wholly inside the frame (the `cursorImage` row of the [threat model](THREAT-MODEL.md#the-host-pages-context);
BD12:EMBEDDER-6). The 128 px are the cursor's: what the browser draws for a control of the app reaches further. A `title` tooltip, with the app's text,
is drawn on hover (Firefox: up to 503 px past the element), and a `<select>`'s drop-down or an `<input list>`'s
suggestions after the user's click (up to the window's height on Chromium); a click on one lands in the sandbox. The
library does not restrict them (BD13:EMBEDDER-2): a tooltip's text is the app's. The
app also learns which part of its own box your window shows or comes near, as any frame does: an image with
`loading="lazy"` loads, and an element with `content-visibility: auto` is laid out, when your page scrolls near it, and
the app reads the change back as layout. That is the frame's own knowledge, never your page's content (the `hostWindow`
row; BD12:EMBEDDER-2, BD12:EMBEDDER-4).

**What to do:** where Firefox users matter, keep controls that act more than 128 px from an edge of the element. Put your
page's own instructions, confirmations and permission prompts in a `<dialog>` opened with `showModal()`
([below](#modal-prompts)), never in a box beside the element.

<a id="modal-prompts"></a><a id="warning-modal-prompts"></a>**Warning: the browser draws the app's tooltips, drop-downs and suggestion lists outside your page's rendering, so a prompt of yours beside the element can be covered or acted on through them.**

**What to do:** ask for the user's trust in a modal `<dialog>`. A permission prompt, a confirmation, anything
that asks the user to rely on your page, goes in a `<dialog>` opened with `showModal()` (or any top-layer modal that makes
the rest of the page inert), never in a box beside the element:

```js
const prompt = document.querySelector('dialog#camera-prompt');
prompt.showModal(); // the page behind it, the sandbox element included, is inert
```

[examples/modal-prompt/index.html](../examples/modal-prompt/index.html) is a page to open and try: a framed guest with a
tooltip, a drop-down and a datalist, the prompt opened at once or on a timer, and a log of what the guest heard while
it was open ([modal-prompt-example.spec.ts](../test/e2e/modal-prompt-example.spec.ts) runs it on all three engines).

Why it works is inertness, not stacking. What the browser draws for a tooltip, a drop-down or a suggestion list is drawn
outside your page's rendering, so no `z-index` and no top layer covers it. While a modal dialog is open the element and
its frame are inert: the user's hover over the element reaches the dialog's backdrop, so no tooltip of the app's shows,
a click there lands on the backdrop, so no drop-down or suggestion list opens, and focus that was in the app has left it,
so the app hears no key. The app does learn when the prompt opened if the pointer was over the element: every engine
sends its frame the pointer's leave events at the last point inside it, and WebKit also sends it the pointer's first move after
that, at a point still inside the frame (probed 2026-12-12; [modal-prompt-example.spec.ts](../test/e2e/modal-prompt-example.spec.ts));
no engine sends it a point of your page, a click, a key or the focus. A popup the app had already opened closed when the dialog opened, where the capture could show it (Chromium). Measured headed, 2026-12-12,
Chromium 159, Firefox 159 and WebKit 27.2, with the prompt opened on a timer while a `<select>`'s drop-down or an
`<input list>`'s suggestions were open, and with the prompt open before the click:

| | Chromium | Firefox | WebKit |
| :--- | :--- | :--- | :--- |
| `<select>` drop-down open, prompt opens | closed | not drawn in the capture, before or after | not drawn in the capture when the prompt opened |
| `<input list>` suggestions open, prompt opens | closed | not drawn in the capture when the prompt opened | no list drawn in the capture, before or after |
| prompt open, click where the control is | nothing opens | nothing opens | nothing opens |
| prompt open, hover a `title` | no tooltip drawn in the capture, with the prompt or without it | none (without the prompt it is shown) | no tooltip drawn in the capture, with the prompt or without it |

A cell that says "not drawn in the capture" is a measure with no control: that engine's popup did not show in the
screenshot at that moment, so it says nothing of the prompt. What holds on all three engines is asserted headless
([host-overlay.spec.ts](../test/e2e/host-overlay.spec.ts)): with the dialog open, the hover and the click over the element
reach nothing of the app's, the focus stays in the dialog, and opening the dialog takes the focus out of a focused
field of the app. The prompt must be modal: a non-modal `<dialog>` (`show()`), a popover or a `position: fixed` box
leaves the element interactive, and the popups stay possible.

<a id="warning-presentation"></a>**Warning: the app can read your page's colour scheme (Firefox), CSS `zoom` (Chromium), fullscreen (Chromium, Firefox) and that it is printed.**
The app's CSS evaluates the media features of the view's document (`@media` rules, a `media` or `sizes` attribute, a
`srcset`'s density), and it reads the layout they give back (`rect`, the scroll extents of a scroller of its own), as
any frame reads its media features with `matchMedia`. Most of them are the user's: reduced motion, contrast, forced
colours, pointer and hover. Three carry your page's own state on some engines, as they do for any frame of your page,
and a print of your page lays the view out again. This is documented, not handled
([`OR-2026-12-13-host-presentation`](RULINGS.md#or-2026-12-13-host-presentation),
[`OR-2026-12-18-host-print`](RULINGS.md#or-2026-12-18-host-print)): the residuals `hostColorScheme`, `hostZoom`,
`hostFullscreen` and `hostPrint` of the `hostPresentation` row in the
[threat model](THREAT-MODEL.md#channel-hostpresentation).
- on Firefox, the view prefers the colour scheme the frame inherits from your page: a `color-scheme` on your page's
  root, on the element or on an ancestor, or your page's `<meta name="color-scheme">`, at the mount and whenever it
  changes, so the app learns a dark or light theme your page keeps for its user. Where your page states none, and on
  Chromium and WebKit always, the view prefers the user's scheme;
- on Chromium, a CSS `zoom` on the element or any ancestor scales the view's `resolution` and `devicePixelRatio`, so
  the app learns the factor, as finely as its rules are written: a zoom setting your page keeps for its user, say.
  Firefox and WebKit leave the view's resolution at the device's;
- on Chromium and Firefox, while your page shows an element of its own fullscreen, the view matches
  `display-mode: fullscreen`: one bit, which the user's act started, and which any frame of your page reads. WebKit
  does not match it;
- on every engine, while your page is printed, the view's `print` media matches, so a `@media print` rule of the app's
  applies and the layout it changes raises a scroll event the app hears; Chromium also loads the view's lazy images for
  the print, which the app reads at its next readback: one bit per print, that your page was printed. Reach: every
  visitor who prints your page while the app is shown (unmeasured; an estimate: rare); for the lazy images, a
  Chromium-based browser (about two thirds of browsing). Amount: one bit per print.

Measured 2026-12-13, headless, Chromium 159, Firefox 159 and WebKit 27.2
([host-presentation.spec.ts](../test/e2e/host-presentation.spec.ts) records each engine's cells): with the user
preferring light, `color-scheme: dark` on your page's root, on the element or in its `<meta>` made the app read dark on
Firefox and light on the other two; `zoom: 2` on the element or on the body made the view's `devicePixelRatio` 2 on
Chromium and left it at the device's on the other two. Measured 2026-12-18 on the same engines
([view-host-print.spec.ts](../test/e2e/view-host-print.spec.ts)): with your page's media emulated as print, an app's
`@media print` rule applied in the view and raised a second scroll event on all three; Chromium's `page.pdf()` loaded the
app's lazy image (its scroller's extent 30025 → 30035 px). Playwright prints on Chromium only, so a print on Firefox and
WebKit is not measured beyond the print media.

**What to do:** where one of these is a setting of your page's that must stay its own, keep it off the element's
path: state no `color-scheme` on your page's root, the element or its ancestors and no `<meta name="color-scheme">`
(style your page's theme by a class of its own instead), and set no CSS `zoom` on the element or its ancestors (the
browser's own zoom is the user's, and every page's). The fullscreen bit needs nothing. Where that your page is printed
must stay its own, remove the element in a `beforeprint` listener and put it back in an `afterprint` one (a removal ends
the app's environment, and the insertion builds it again; reasoned, not measured with a print).

<a id="warning-media-paste"></a>**Warning: on Linux with a Chromium browser, a middle click on the app's video or audio player can paste what the user last selected into the app's field.**
On Linux a middle click pastes the PRIMARY selection: whatever the user last selected, on your page or in any other
application, without copying it. The view refuses that paste wherever it hears the press
([what enters a control](#forms-and-the-browsers-autofill)), but the browser's controls of a `<video controls>` or
`<audio controls>` keep the press to themselves. On Chromium, when the app re-renders the pressed player and puts the
focus back in its field (`set(id, { focus: true })`) between the user's middle press on the player and its release,
the release pastes the selection into the field, and the app's worker reads it. This is documented, not handled
([`OR-2026-12-18-media-primary-paste`](RULINGS.md#or-2026-12-18-media-primary-paste)): the residual
`mediaPrimaryPaste` of the `insertion` row in the [threat model](THREAT-MODEL.md#channel-insertion).

- **Reach**: Linux (about 4% of desktop browsing) × a Chromium-based browser (about two thirds) ≈ 2 to 3% of desktop
  visitors (StatCounter's worldwide figures, not measured here); × middle-click paste on (the default of GNOME and KDE;
  the share that turns it off is unmeasured); × a middle click the app must lure onto its player while something worth
  taking is selected (unmeasured; an estimate: a small fraction of those users).
- **Amount**: the whole primary selection, once per click; it repeats only with another click.

Measured 2026-12-18, headless, Chromium 159, Firefox 159 and WebKit 27.2 on Linux
([view-media-primary-paste.spec.ts](../test/e2e/view-media-primary-paste.spec.ts) records each engine's cells):
`HOST-API-KEY sk_live_123456`, selected on the host page, was pasted into the app's field and reached its worker on
Chromium, on a video and an audio player, with both levers pulled during the press or on the app's own timer; Firefox
and WebKit pasted nothing; the re-render alone, the refocus alone, and the same play on a `div` pasted nothing on any
engine.

**What to do:** nothing in the configuration turns it off, and the selection is the user's, from any application, so
your page cannot keep it in. Where users on Linux with a Chromium browser may have selected something the app must not
learn while it is shown, do not embed an app you do not trust whose video or audio players they would click, or end
the app (`terminate()`) first.

---

## Registering the element

<!-- describes: api:defineWebSandbox sig:eb5d -->
```ts
import { defineWebSandbox } from 'web-sandbox';

defineWebSandbox({ documentUrl: '/static/sealed-document.html' });                        // <web-sandbox>
defineWebSandbox({ tagName: 'my-sandbox', documentUrl: '/static/sealed-document.html' }); // or a tag of your own (instead, not as well)
```

Sealed mode's view is held by a static file the package ships, `sealed-document.html`: the package exports it as
`web-sandbox/sealed-document.html` (`dist/sealed-document.html`). Serve it unchanged, from the origin that serves the
library (copy it into the directory your site serves static files from), and give its URL once, here: every element of
the page frames it.

- **Where it is resolved.** A relative `documentUrl` is resolved against the document's own URL (`document.URL`), never
  its base URL: a `<base>` in the page, which injected markup can add without any script, does not move it.
- **What it may be.** `http:` or `https:`, on any host page; or else a URL of the host page's own origin (its scheme,
  host and port) where that origin, as the page reads it (`self.origin`), is neither opaque nor a browser extension's:
  an Electron app's `file:` page or an app shell's own standard scheme (such as Electron's `app://bundle` registered as
  `standard` and `secure`) can serve the file beside the page. A browser's `file:` page (its origin reads `"null"`,
  where the file's guard cannot tell whether its frame is sandboxed), a sandboxed frame, a `data:` page and an
  extension's page name an `http(s)` copy of the file instead (sent with `Access-Control-Allow-Origin` for the check of
  the file to read it). No user name, password or fragment; a query and any path are yours (a URL that changes with the
  library's version keeps an old copy out of a cache). Anything else throws a `TypeError` that names the rule. On a
  scheme whose requests the page's `fetch` cannot make (a browser refuses some for a `file:` page), there is no check of
  the file, as for another origin without CORS.
- **Once.** A second definition of the same tag with the same `documentUrl` does nothing, and with another one throws.
- **Who is trusted with it.** Whoever answers `documentUrl` receives every app's files, its ports and, through them, the
  reach of its host methods: the host that serves it is trusted as the host of the library's own script is. On the origin
  that serves the library it adds no one.
- **The host page's policy** must admit it in `frame-src`, and should in `connect-src`, so that the element can check the
  file (without it there is no check, and one violation per build: [Host page policy](#host-page-policy)).
- **One load per build.** The element frames the file once per build (`start()`, `reset()`, an insertion), in its shadow
  root, with no referrer and the flags of the app's grants; a second load of that frame ends the build. The view speaks
  first: the element posts its ports only to the window that announced itself from the first frame of its frame, so a
  page at `documentUrl` that is not the file receives none, and the build ends with `the document at documentUrl did not
  answer …` within `LOAD_TIMEOUT_MS`. Start-up, from insertion to `ready`, is once per build ([measured](#measured-start-up)).
- **The check of the file.** Before it frames the file for the first time, the element requests `documentUrl` itself,
  where it can read the answer (the page's own origin, or a server that allows the read with CORS), and compares the
  whole file with the one the library was built with. A missing file or one that is not `text/html`, other bytes (a dev
  server's script, a minifier, a bundler that processes HTML, another version's copy, an app's own page), and a
  `Content-Security-Policy`, `Content-Security-Policy-Report-Only` or `X-Frame-Options` header on it (or a
  `frame-ancestors`, whatever its sources, in either policy) each end the build with its own reason ([`terminated` reasons](#terminated-reasons)), and
  nothing is framed, for a file whose headers the check can read: on the page's own origin all of them, on another
  origin only those its server lists in `Access-Control-Expose-Headers` (`content-security-policy`,
  `content-security-policy-report-only`, `x-frame-options`), so expose them there. Otherwise the check reads only the bytes
  and the type of such a file; a Content-Security-Policy header is ended by the view's policy check (`viewCsp`,
  `viewCspReportOnly`, below), and `X-Frame-Options` or `frame-ancestors` stop the frame (`documentSilent`). Other headers pass, `Cross-Origin-Resource-Policy` and `Cross-Origin-Embedder-Policy` among them: a
  host page's embedder policy can need headers on the file on Firefox and WebKit, and which ones is not measured with the
  library ([ADR-010](ADR-010-served-document.md#consequences) has research 20's nearest measurement). The answer is kept for the page: one request,
  however many elements build; a finding refuses every later build until the page loads again. Where the answer cannot
  be read (another origin without CORS, a `connect-src` of the page's that does not admit `documentUrl`, a network
  failure) there is no check, the build goes on, and the next build asks again; such a `connect-src` raises one
  violation on the page per build that asks, so admit `documentUrl` there too. The request carries no cookie, no
  referrer and no header of the page's, but for a `documentUrl` on another origin the browser's `Origin` (your page's
  origin, never its path or query): it is made with `fetch` as the library found it when it was loaded, so a `fetch`
  wrapper of the app's installed later does not see it. One installed before the library is the page's `fetch` as far as
  the library can tell, and adds what it adds: a wrapper that puts the user's token on every request sends it to
  `documentUrl`'s host, which is trusted with the app already. Load the library before such a wrapper, or have the
  wrapper leave `documentUrl` alone. A Service Worker of the page's whose scope holds `documentUrl` can answer the
  request, and what it answers is what is checked (a page of its own ended the build with the reason for other bytes).
  Its cost is one request and one SHA-256 of the file per page, before the first frame, bounded by `LOAD_TIMEOUT_MS`
  (a check that has not answered by then ends the build as the document that did not answer). The measured cost is in [Measured figures](#measured-the-check-of-the-file).
- **The start-up order and gates.** The view announces itself with the version its file states (the file's digest,
  which the check of the file compares too) and the verdicts of its start-up gates; a view of another version, or with a
  failed gate, is given nothing, and the build ends with its reason. The guest's worker runs gates of its own before the
  entry, and the build is `ready`, and sends the calls that waited, only once they held: a failed gate stops the worker
  before the entry and ends the build, and no call reaches it. The gates are canaries that confirm the browser enforces
  the file's policy, the view's sandbox and the worker's allowlist ([design 03](design/03-served-document.md#the-start-up-gates)):
  defence in depth after those constructions, never in their place, and run in sealed mode where they provoke the file's
  policy, since strict mode's view inherits your page's policy. No canary reaches the network, and the element dispatches
  no `violation` for one; but the browser logs each refusal it makes to its developer console, which no page script can
  read or silence: a sealed start shows four to seven such lines there (a `blob:` connection, a `data:` image, an
  inline style, a `<base>` to `http://gate.invalid/`, and on Firefox the code-from-string canaries), all naming the file's
  own policy. Their cost, and the wait
  for the worker's verdicts, are once per build and bounded by `LOAD_TIMEOUT_MS`. The measured cost is in [Measured figures](#measured-the-start-up-gates).
- **The policy check.** A `Content-Security-Policy` or `Content-Security-Policy-Report-Only` header on the file's
  response (a site-wide one reaches it too) applies to the view and its worker beside the file's own policy, and would
  report the view's loads to its endpoint. So, before it announces itself, the view makes per directive of its policy a
  load the policy admits (a `blob:` URL of its own, and a worker of its own) and one it refuses (a fixed URL on the
  reserved name `canary.invalid`, in `http:` and `https:`), and reads every violation its document hears by the policy
  text and disposition it carries ([design 03](design/03-served-document.md#what-the-policy-check-provokes)): one of
  another policy ends the build with `viewCsp` or `viewCspReportOnly`, before anything of the app is sent, or whenever
  it comes after. Where the check of the file can read the answer it names the header first; an enforced header that
  refuses the view's script stops the view before it runs (`the document … did not answer`). An enforced header whose
  `base-uri` refuses `about:` (the `<meta>`'s own text among them) refuses the file's own `<base>`, which comes before its
  `<meta>`, so the view's base URL is not `about:blank` and the build ends with `the sandbox document's base URL is not
  about:blank …` before the check: its text names the host page's policy, and the cause is the header on the file (the
  reason's row under [`terminated` reasons](#terminated-reasons) says so). No canary reaches the
  network, and the element dispatches no `violation` for one. What such an endpoint receives before the build ends are
  the canaries' own reports, library strings only, with no referrer; the check does not see a header that names
  `canary.invalid` itself, any `form-action`, or `object-src`, `script-src-attr` or `style-src-attr` alone, and under those no load of the
  guest's exists to report (the view applies the guest's styles through the CSSOM, which `style-src-attr` does not check). On WebKit it
  does not see a header that refuses code from strings alone (a `script-src` without `'unsafe-eval'` that admits everything else the
  view loads, enforced or report-only): the engine files the refusal of the start-up gate's `new Function('')` under the file's
  document, so the start is ready where Chromium and Firefox end it with `viewCsp` or `viewCspReportOnly`. No string of the
  guest's is compiled either way, since the file's own policy refuses them too, and the endpoint receives only the gate's own
  report, one a start, with no guest text (measured 2026-12-05, WebKit 27.2, a guest that reaches for every compiler of a string
  it has; `string-code-header` in the [engine ledger](THREAT-MODEL.md#engine-string-code-header)). The check makes no `<object>`: one is loaded only while it is rendered, so a sandbox in a
  part of your page that is not shown (`display: none`) would never see it refused, and the check waits only for loads
  that start wherever the sandbox is. The browser logs each refusal to its developer console: a sealed start shows,
  besides the gates' lines,
  one or two per refused canary (`script`, `style`, `image`, `font`, `media`, `connect`, `frame` and `base`,
  each to a `*.canary.invalid` host, and a `data:` worker), all naming the file's own policy, and on Firefox one for
  the check's own font, which its font sanitizer rejects. Its cost is once per
  build, bounded by `LOAD_TIMEOUT_MS`, with no time limit of its own. The measured cost is in [Measured figures](#measured-the-policy-check).
- **In the network build** it may be left out (`defineWebSandbox({})`): strict, cooperative and worker
  mode keep documents of their own, and `start()` of a sealed app on such an element throws.

<a id="define-refusals"></a>**`defineWebSandbox()`'s refusals.** Each is a `TypeError` whose message is
`[Sandbox] defineWebSandbox(): ` and the text below; nothing is defined or stored.

<!-- generated:begin define-refusals -->
| Message | Cause |
| :--- | :--- |
| `defineWebSandbox() takes one object, { tagName, documentUrl }, whose tagName is a string when given` | `defineWebSandbox()` was given something other than an object, or a `tagName` that is not a string. |
| `documentUrl is required: the URL where the page serves sealed-document.html, the view of sealed mode (see docs/API.md#registering-the-element)` | In the default build, `defineWebSandbox()` was given no `documentUrl`: sealed mode, the only mode of that build, has no view without it. |
| `documentUrl is refused: …` | `documentUrl` breaks one of its rules, which the message names after the colon: a string or a `URL`, resolved against the document's own URL (`document.URL`, never a `<base>`); on `http:` or `https:`, or else of the host page's own origin (its scheme, host and port) where that origin, as the page reads it (`self.origin`), is neither opaque nor a browser extension's: a browser's `file:` page, a sandboxed frame, a `data:` page and an extension's page name an `http(s)` copy of the file; no user name or password, and no fragment. A query and any path are the embedder's. |
| `the element is already defined with another documentUrl` | The tag is already defined by this element with another `documentUrl` (or without one). A second definition with the same one does nothing. |
<!-- generated:end -->

<!-- generated:begin api-define -->
```ts
function defineWebSandbox(definition: WebSandboxDefinition): typeof WebSandbox
```

Registers `WebSandbox` as a custom element and returns the class. Importing the package registers nothing, so you name
the file sealed mode's view is served from, and may pick the tag.

The definition is read and checked whole before anything is defined. A second call for a tag this element already
has does nothing when its `documentUrl` is the same, and throws when it differs. In the network build an
element registered without `documentUrl` runs those modes only: `start()` of a sealed app throws.

**Parameters**

- `definition`: The tag name and the served file's URL; see `WebSandboxDefinition`.

**Returns:** The `WebSandbox` class.

**Throws:** A `TypeError` for a definition that is not an object or whose `tagName` is not a string, for a missing
`documentUrl` (in the default build), for one that breaks its rules (the message names the rule), and for a tag this
element already has with another `documentUrl`; an `Error` if the name is already defined by another element; the
browser's `NotSupportedError` for a second, different name of this class, and its `SyntaxError` for a name that is not
a valid custom element name.
<!-- generated:end -->

---

## The element

<!-- describes: api:WebSandbox sig:588b -->
The element has no observed attributes. An app is given to it once, with [`start(app, grants)`](#startapp-grants): the
app's own content in the first argument, what you allow it in the second. No other member takes app content or a grant,
and another app is another element. Until `start()` the element builds nothing: inserted, reset or terminated, it stays
`idle`. In the network build it also has
[`execute()`](#executecode). It has two properties:

<!-- generated:begin api-element -->
| Property | Type | Description |
| :--- | :--- | :--- |
| `started` | `boolean` (read-only) | Whether `start()` has given this element its app: `true` from its first success on, for the rest of the element's life. `state` cannot say it, since a new element and one with its app outside the document both read `'idle'`. A framework set-up does not branch on it to restart an element: an element that has an app may hold another app than the one you mean. Let the set-up own its element: create it, `start()` it and append it, and remove it in the clean-up, with the app and the grants as the set-up's dependencies. |
| `state` | `'idle' \| 'loading' \| 'ready' \| 'terminated'` (read-only) | Where the element is in its lifecycle (`SandboxState`). It already has the new value when `ready` or `terminated` is dispatched. |
<!-- generated:end -->

<a id="the-two-frames"></a>The frame lives in an open shadow root and fills the element (`width: 100%; height: 100%`). In sealed mode
"the view" is the second of two frames: the frame of the shadow root is the served file (`documentUrl`), which holds the
view in an `<iframe sandbox srcdoc>` of its own, an `about:srcdoc` document where the app's markup renders. A test tool or a
debugger that looks for the app's DOM (a form, a field) finds it in the served file's frame's first child frame (in
Playwright, `frame.childFrames()[0]`), not in the frame of the shadow root. The element is a block
(`:host { display: block }`, a constructed stylesheet your page's `style-src` does not govern; your own CSS for the
element wins); give it a height:

```css
web-sandbox { height: 320px; }
```

With [`autoResize`](#configuration) the element sets its own `style.height`, and gives your inline height back when a
later build turns auto-sizing off. In worker mode the frame is hidden (`display: none`).

TypeScript: `document.createElement('web-sandbox')` is a `WebSandbox`, and `addEventListener` types each event's
`detail` (`WebSandboxEventMap`).

The element builds an environment only in the document of the window that defined it. Moved into another document
(`adoptNode()`, an iframe's document), it tears its environment down and stays `idle` there, with one warning; moved
back, it builds again. A terminated element stays `terminated`, there and back, until `reset()`
([Lifecycle](#lifecycle)). Its methods work there as anywhere (in every engine): `start()` keeps the app it is given for
its return and builds nothing, `reset()` builds nothing, calls reject at once with `TERMINATED`.

In cooperative mode the guest document can post messages to the host page's window (any frame can; it reaches your
own `message` listeners). Act on a message only from a sender you know, by `event.source`, never by the message's
shape. Do not give host windows or frames names that host links, forms or `window.open()` target: a frame the guest
creates can take such a name (the guest's own frame cannot; its `window.name` is inert). In sealed, strict and worker
mode the guest's code runs in a worker, which has no window to post to and makes no frame (sealed and strict mode's view
runs none of it): the library's port is its only way out ([Guest globals](#guest-globals)).

---

## Builds

<!-- describes: build-flag, reason:networkModesOff, api:SandboxConfig, api:SandboxConfigByMode sig:3eae8ed46739ac71 -->
The package has two builds, chosen by one build flag that is off by default
([ADR-009](ADR-009-network-modes-build-flag.md)):

<!-- generated:begin builds -->
| Build | How it is built | Entry | Modes | What it has |
| :--- | :--- | :--- | :--- | :--- |
| default (the package as built by default) | `bun run build:lib` | `src/index.ts` | `sealed` | sealed mode alone; `origins` and `fetchBridge` are refused; 53 modules of `src/` |
| network | `WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib` | `src/network.ts` | `sealed`, `strict`, `cooperative`, `worker` | every mode, with `origins` and `fetchBridge`; 79 modules of `src/` |
<!-- generated:end -->

- **The default build is sealed mode alone.** It is what `bun run build:lib` writes and what the package is as
  published. Its bundle holds no code of strict, cooperative or worker mode, of `origins` or of `fetchBridge` (the
  **network modes**): no origin parsing, no host-site or host-policy rule, no fetch bridge and no frame for it, no guest
  document, no `execute()`: the element has no such member there. Its declarations hold none of their types, so
  `SandboxConfig` is `SealedSandboxConfig` there and `{ mode: 'strict' }` does not type-check.
- **It refuses what it does not have.** Grants that name `mode: 'strict'`, `'cooperative'` or `'worker'`, or name
  `origins` or `fetchBridge` (with any value but `undefined`, with or without a mode), make `start()` throw a `TypeError`
  with the message
  `strict, cooperative and worker mode, origins and fetchBridge are the network modes, which this build of the package does not have: build it with WEB_SANDBOX_NETWORK_MODES=1 (WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib)`
  ([`start()`'s refusals](#start-refusals)). Nothing of the app is stored, the element still has no app, and a sealed
  app can be started on it. The grants are never read as sealed mode, and the option is never dropped.
- **The network build has every mode**, as this reference describes them. Its network modes are outside the review
  board's scope ([`OR-2026-10-24-board-scope`](RULINGS.md#or-2026-10-24-board-scope)): the board's passes review sealed
  mode, and a network mode's guarantees are this reference's and its tests', not a pass's. Build the package with the flag:

<!-- generated:begin build-flag-command -->
```sh
WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib
```
<!-- generated:end -->

  Its entry installs the network modes as the package is imported, so the same `defineWebSandbox()` gives an element
  that takes all four modes and has `execute()`, and its declarations add the three other modes to
  `SandboxConfigByMode` and export their types, and `NetworkModeMethods`. Only the value `1` turns the flag on.
- **`viewScriptHash()` is each build's own.** The default build's bootstrap is the view alone; the network build's also
  holds the fetch bridge frame's part. A host page's policy lists the hash of the build the page ships
  ([Host page policy](#host-page-policy)).
- **Which build an export belongs to** is the Build column of [Exports](#exports); which build accepts an option is the
  table of [Configuration](#configuration) it is in, and an option whose Modes do not include `sealed` takes effect only
  in the network build, the one that has those modes.

---

## Browsers

<a id="browsers"></a>What the library has been tested on, stated as a record and never as a promise of support: a browser not named under "Measured"
is a browser nothing here was run on.

- **CI runs** the whole e2e suite and the probes on every push to `main` and to a pull request, headless, on three
  engines (`playwright.config.ts`: the projects `chromium`, `firefox` and `webkit`; `.github/workflows/ci.yml`): the
  Chromium, Firefox and WebKit that the installed Playwright launches (Playwright 1.65.1: Chromium 159.0.8154.6, which
  headless is its headless shell, Firefox 159.0 and WebKit 27.2). Each engine's suite runs in three shards, and a shard
  whose inputs (every file but the Markdown ones) already passed on its engine is not run again
  ([T10](backlog/T10.md#t10)). The suite refuses to run a browser of another version than the one the installed
  Playwright expects (`test/e2e/browser-checked.ts`), so every result is of that version. The engines' differences that
  change a guarantee are in [the engine ledger](THREAT-MODEL.md#engine-differences-that-change-a-guarantee).
- **Measured beyond CI**, by hand or in a study, each where it is cited: headed Chromium 159, Firefox 159 and WebKit
  27.2 (the browser-drawn popups and the modal prompt, 2026-12-12); desktop Chromium's full build for the process
  isolation of the view ([S79](backlog/S79.md#s79) carries its probes) and for the popup blocker
  ([research 30](research/30_links_popup/README.md)); Chromium 158 for the autofill state of a field
  ([research 29](research/29_autofill/README.md): no CI job has a seeded profile); Electron 45.4.1 for the served file
  on a `file:` page and on a custom scheme ([research 34](research/34_non_http_host/README.md)).
- **Not measured:** Safari on macOS and iOS (its rules for third-party requests, the activation window of the popup blocker the
  `links` request needs, the served file), Android (Chromium on Android and Android WebView: where the view runs there
  is the browsers' documented process model, not a measurement), Edge, an Electron other than 45, and a browser with a
  setting or an extension that blocks popups or changes what a page sees. A statement of the docs about such a browser
  is the engine's documented behaviour, not a result here.

---

## Configuration

<!-- describes: options, capabilities, api:SandboxConfig, api:SandboxConfigOptions, api:StrictSandboxConfig, api:CooperativeSandboxConfig, api:WorkerSandboxConfig, api:SealedSandboxConfig, api:NetworkSandboxOptions sig:6bcf5a2567398c1adaecc6ff46caf2f1cb46 -->
[`start(app, grants)`](#startapp-grants) takes the options of a `SandboxConfig` as its two arguments: `html` and `entry`
in the app (`SandboxApp`), every other option in the grants (`SandboxGrants`). A `SandboxConfig` is the configuration of
one of the modes the [build](#builds) has (`SandboxConfigByMode`), a union keyed by `mode`. The default build has `SealedSandboxConfig`
alone; the network build adds `StrictSandboxConfig`, `CooperativeSandboxConfig` and `WorkerSandboxConfig`. Each extends
`SandboxConfigOptions`, the options every mode takes, and all but `SealedSandboxConfig` also extend
`NetworkSandboxOptions`, the options that open the network (`origins` and `fetchBridge`). What follows describes the
network build, which has every option; in the default build grants of another mode than sealed, or with either
network option, are [refused](#builds). Strict mode's `origins` has no `scripts`, a sealed config has no `origins` and no
`fetchBridge`, and its `scriptUnsafe` is `false` or left out, and a config without `mode` is a sealed config (sealed mode is the default; strict mode is named with
`mode: 'strict'`, so `{ origins }` without it does not type-check). How `start()` reads them (each argument its own
keys, over the defaults, copied, validated whole, and what it refuses) is under [`start()`](#startapp-grants) below.

- `SandboxConfig` narrows each mode: `entry`, `allowAnimations`, `allowAutoplay`, `allowUndo` and `links` only in strict and sealed mode, `workerExecutionTimeout` not in cooperative mode (sealed mode has no `execute()`, so it ignores it),
  `html` and `autoResize` not in worker mode, `unsafeCapabilities` not in strict or sealed mode, `origins` and
  `fetchBridge` not in sealed mode. Options from JSON are held to the same rules at run time: an option outside its
  modes (the Modes column) is ignored and takes its default, with one warning for `entry`, `allowAnimations`,
  `allowAutoplay`, `allowUndo`, `links`, `unsafeCapabilities` and `autoResize`, silently for `html` and `workerExecutionTimeout`. A value an
  option cannot take makes `start()` throw a `TypeError` that names the option, in every mode, except `autoResize`,
  `workerExecutionTimeout`, `allowAnimations`, `allowAutoplay` and `allowUndo`, whose values are not checked where the mode ignores
  them.
- Sealed grants that name `origins` or `fetchBridge` (with any value but `undefined`), with `mode: 'sealed'` written
  or with no `mode`, are not ignored but refused, since either would open the network the mode does not have:
  `start()` throws, with the message
  `` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` ``
  ([`start()`'s refusals](#start-refusals)), as it does for a `mode` that is not one. They are never read as strict mode
  and never stripped: one key would otherwise change the mode, or lose the network an app relies on, silently. So are
  sealed grants with `scriptUnsafe: true`, with the message
  `` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'`, in a build with the network modes (WEB_SANDBOX_NETWORK_MODES=1) ``: a string run as
  code is checked against your page's policy, which reports it ([Host page policy](#host-page-policy)).
- Each option's default, accepted values, bounds, warnings and modes are declared once (`src/lib/config-schema.ts`), and
  so are the checks across options, which hold for every config: every call that `callLimits` can carry fits an empty
  window ([below](#calllimits)); a `fetchBridge` response of `maxBytes` fits one call result; a `fetchBridge` request
  body of `maxBytes` bytes (a string body is measured at two bytes a character with the rest of its call, so one longer
  than `17301504` characters, half of `RPC_MAX_BYTES`, less half of what the rest measures, is refused
  `ARGS_NOT_TRANSFERABLE` by the guest's broker whatever `maxBytes` allows: [`fetchBridge`](#fetchbridge)), and a guest
  write of the whole file quota, fit one call, unless a `maxBytesPerSecond` below `RPC_MAX_BYTES` caps calls, which it
  says once. `watchdogTimeout` and `workerExecutionTimeout` are independent: either may be the shorter.

<!-- generated:begin configuration -->
### Options of both builds

The default build (sealed mode alone) and the build with the network modes accept these.

| Option | Type | Default | Modes |
| :--- | :--- | :--- | :--- |
| [`mode`](#option-mode) | `'strict' \| 'sealed' \| 'cooperative' \| 'worker'` | `'sealed'` | — |
| [`html`](#option-html) | `string` | `''` | strict, sealed, cooperative |
| [`capabilities`](#option-capabilities) | `SafeCapability[]` | `[]` | all |
| [`unsafeCapabilities`](#option-unsafecapabilities) | `UnsafeCapability[]` | `[]` | cooperative, worker |
| [`scriptUnsafe`](#option-scriptunsafe) | `boolean` | `false` | all |
| [`hostContentSecurityPolicy`](#option-hostcontentsecuritypolicy) | `string \| false` | none: `origins.connect` and `fetchBridge.allow` are dropped | all |
| [`entry`](#option-entry) | `string` | none | strict, sealed |
| [`watchdogTimeout`](#option-watchdogtimeout) | `number` (ms) | `0` (off) | all |
| [`workerExecutionTimeout`](#option-workerexecutiontimeout) | `number` (ms) | `0` (off) | strict, worker |
| [`autoResize`](#option-autoresize) | `boolean` | `false` | strict, sealed, cooperative |
| [`callLimits`](#option-calllimits) | `CallLimits` | 1000 calls and 64 MiB per second | all |
| [`allowAnimations`](#option-allowanimations) | `boolean` | `false` | strict, sealed |
| [`allowAutoplay`](#option-allowautoplay) | `boolean` | `false` | strict, sealed |
| [`allowUndo`](#option-allowundo) | `boolean` | `true` | strict, sealed |
| [`guestWrites`](#option-guestwrites) | `boolean` | `false` | all |
| [`links`](#option-links) | `readonly string[]` | `[]` (no link opens) | strict, sealed |

#### Option `mode`

- **Type:** `'strict' | 'sealed' | 'cooperative' | 'worker'`
- **Default:** `'sealed'`
- **Modes:** —

Where guest code runs; see [Modes](#modes). `'sealed'`, the default, is strict mode with no network: grants that name `origins` or `fetchBridge`, with the mode written or left out, make `start()` throw, with the message `` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` ``. To open the network, name `mode: 'strict'`. Any other value makes `start()` throw a `TypeError`, with the message `unknown mode: not strict, sealed, cooperative or worker`; for `'iframe'` (the name of `'cooperative'` before) the message says so.

#### Option `html`

- **Type:** `string`
- **Default:** `''`
- **Modes:** strict, sealed, cooperative

The initial view (strict and sealed mode) or the guest document (cooperative mode). In strict and sealed mode its `<script>` elements and `on…` handler attributes never run, and markup that holds any warns once per element, once the view has rendered it: ``sealed mode (the default) runs no script in `html`; …`` (in strict mode ``strict mode runs no script in `html`; …``); and markup longer than `VIEW_RENDER_MAX_LENGTH` (262144) characters, the most one render takes,  makes `start()` throw a `TypeError` with its message, before anything reads it; so does a value that is not a string. Empty means `<div id="root"></div>`. Ignored in worker mode.

#### Option `capabilities`

- **Type:** `SafeCapability[]`
- **Default:** `[]`
- **Modes:** all

Sandbox flags that keep the guest inside the frame: `allow-orientation-lock`, `allow-scripts`. Anything else makes `start()` throw a `TypeError`. Worker mode always adds `allow-scripts`; strict and sealed mode always have `allow-scripts allow-forms` (listing either there changes nothing).

#### Option `unsafeCapabilities`

- **Type:** `UnsafeCapability[]`
- **Default:** `[]`
- **Modes:** cooperative, worker

Capabilities that act outside the frame: `allow-downloads`, `allow-forms`, `allow-modals`, `allow-pointer-lock`, `allow-popups`, `allow-presentation`, `fullscreen`. Each one enabled warns once. `allow-forms` lets guest forms submit: `form-action 'none'` refuses the submission inside the frame, but one opened in a new tab by a user's own modifier click is not checked against it in Chromium. `allow-pointer-lock` and `fullscreen` let a guest hide the cursor, capture relative input or draw over the whole screen, so each can imitate host or browser UI. `fullscreen` is granted as `allow="fullscreen *"` (a Permissions Policy feature), the rest as sandbox flags. Dropped with a warning in strict and sealed mode. Without `allow-popups` guest code opens no window, but in cooperative mode the user's own Ctrl-, Shift- or middle-click, or Ctrl/Shift+Enter, on a guest link opens it in a new tab in Chromium and Firefox (platform behaviour of any sandboxed frame; see [Modes](#modes)). On Chromium the sandbox's frame is credentialless, so a popup that `allow-popups` lets the guest open has no opener: the guest's `window.open()` returns `null`, though the page opens.

#### Option `scriptUnsafe`

- **Type:** `boolean`
- **Default:** `false`
- **Modes:** all

A boolean (anything else makes `start()` throw a `TypeError`). Adds `'unsafe-eval'` to the guest policy (strings run as code; WebAssembly too) and, in the network build, enables [`execute()`](#executecode). For testing; warns once per element. Your page's policy still applies to every string, and reports each one it refuses, to the guest's realm with its text and to your report endpoint with a sample ([Host page policy](#host-page-policy)). Not in sealed mode: sealed grants with `true` make `start()` throw, with the message `` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'`, in a build with the network modes (WEB_SANDBOX_NETWORK_MODES=1) ``; without it, strict and sealed mode's worker refuses every string run as code itself, with the library's `EvalError`.

#### Option `hostContentSecurityPolicy`

- **Type:** `string | false`
- **Default:** none: `origins.connect` and `fetchBridge.allow` are dropped
- **Modes:** all

Your page's Content-Security-Policy as text (one or more policies, as a header or `<meta>` carries them), so that the library drops the `origins.connect` and `fetchBridge.allow` entries it refuses, on every engine; `false` when your page sends none. Left out, every `origins.connect` and `fetchBridge.allow` entry is dropped, with one warning: the library never asks the page for its policy. A browser without Trusted Types (such as Firefox 146; the measured Chromium 159, Firefox 159 and WebKit 27.2 have it) applies your page's `require-trusted-types-for` and `trusted-types` only from the text you pass ([Trusted Types without the browser](#trusted-types-without-the-browser)). See [Host page policy](#host-page-policy).

#### Option `entry`

- **Type:** `string`
- **Default:** none
- **Modes:** strict, sealed

The path of a JavaScript file of the app's that the worker runs first. Ignored with a warning in other modes. One that names no JavaScript file of the app's makes `start()` throw a `TypeError`. A build ends with a reason if the files do not hold it (a commit can remove it: `the guest entry is not a registered JavaScript file`; the reason does not quote the entry), and if its text holds `import` followed by `(` or `.`, in code, a string or a comment (`the guest entry calls import() or a phase of it …`): the worker's policy admits no module, and your page's policy would report the URL.

#### Option `watchdogTimeout`

- **Type:** `number` (ms)
- **Default:** `0` (off)
- **Modes:** all

Terminates a guest that stops answering for this long (`the guest stopped responding (watchdog)`). `0` is off; anything but `0` or a finite number of at least `WATCHDOG_MIN_TIMEOUT_MS` (1000) makes `start()` throw a `TypeError`: a smaller budget ends a healthy guest on the browser's timers and, under load, on the guest's thread waiting for a core. Bounds a looping guest in strict, sealed and worker mode on every browser, and in cooperative mode only where the browser runs the frame in its own process. Starts at `ready`, so it covers the guest's startup scripts too. Needs the guest bootstrap to run. [ADR-003](ADR-003-lifecycle-and-liveness.md)

#### Option `workerExecutionTimeout`

- **Type:** `number` (ms)
- **Default:** `0` (off)
- **Modes:** strict, worker

A deadline for each `execute()`, this long after the element posts the code, at which the guest's event loop must be free: the element pings the guest, and if no answer arrives within `EXECUTION_TIMEOUT_GRACE_MS` the sandbox ends: a `sandbox-log` line `Execution Timeout` (`source: 'host'`), then `terminated` with `the executed code ran longer than workerExecutionTimeout`. See [`execute()`](#executecode). Sealed mode runs no `execute()`, so the option is ignored there, silently: `watchdogTimeout` is the bound for an app that loops. `0` is off; in worker and strict mode anything but `0` or a finite number `> 0` makes `start()` throw a `TypeError`.

#### Option `autoResize`

- **Type:** `boolean`
- **Default:** `false`
- **Modes:** strict, sealed, cooperative

A boolean (anything else makes `start()` throw a `TypeError`, except in worker mode, which ignores it). The element's height follows the guest's content height as it grows, from `ready` on (the guest document may still be loading then); see [Limits](#limits) for the bounds. Within one build the height never decreases: content that gets shorter leaves empty space below it until `reset()` or the next `start()`, whose first size applies as it is. So a shrink cannot move your page's content up under the pointer. A growth is held while the user's pointer is over the element and for `AUTO_RESIZE_POINTER_QUIET_MS` after it left. **Warning: the guest decides the height, so it can shift your page's layout, and the hold reduces that and does not prevent it** (a guest that sees the pointer leave can grow just after the hold, and a user who rests longer than the hold before clicking is not protected). Put confirmations and permission prompts in a `<dialog>` opened with `showModal()` (a fixed layer or a popover avoids the shift, but not the app's popups: [modal prompts](#warning-modal-prompts)), or give the element a fixed height ([Auto-sizing](#warning-auto-resize)). A page that hands a sealed app data that must not leave shows no frame of a site it does not trust: a frame laid out after the element can read the element's height changes and send them to its own server, so the height is a channel to it ([threat model](THREAT-MODEL.md#out-of-scope-and-what-the-embedder-must-do)). In worker mode it does nothing, with one warning. Without it, the height is left to your CSS.

#### Option `callLimits`

- **Type:** `CallLimits`
- **Default:** 1000 calls and 64 MiB per second
- **Modes:** all

The per-second budget of the calls the guest makes, per environment; see [below](#calllimits).

#### Option `allowAnimations`

- **Type:** `boolean`
- **Default:** `false`
- **Modes:** strict, sealed

Whether CSS animations and transitions run in the view. **While `true`, they run on your page's main thread wherever the browser runs the view there (Firefox, Safari and WebKit, Android, Chromium without sandboxed-iframe isolation), and the view's time budget does not bound them: a guest can keep your page busy for as long as they run** (the measured figures: [the view's cost, (d)](#d-outside-the-bound)). Left out or `false` removes them: elements show their end state. A value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes. See [below](#allowanimations-and-allowautoplay).

#### Option `allowAutoplay`

- **Type:** `boolean`
- **Default:** `false`
- **Modes:** strict, sealed

Whether `<video autoplay>` and `<audio autoplay>` in the view start on their own; while `false` the `autoplay` attribute is removed and media plays only when the user starts it. With `true`, playing media costs your page's main thread where the view shares it, for as long as it plays, outside the time budget (the measured figures: [the view's cost, (d)](#d-outside-the-bound)), and on Firefox the app learns one bit of your page's: whether the user has clicked or typed on it yet, since its audible media starts only then (documented, not handled: `OR-2026-12-18-autoplay-activation`). Left out or `false` keeps it off. A value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes. See [below](#allowanimations-and-allowautoplay).

#### Option `allowUndo`

- **Type:** `boolean`
- **Default:** `true`
- **Modes:** strict, sealed

Whether the browser's undo and redo work in the app's fields. **On WebKit the page has one undo history, so while `true` the user's Undo or Redo in a field of the app can undo or redo their typing in your page's fields and in the page's other frames** ([the warning](#warning-undo-history)). Left out or `true` keeps them. `false`, for an app that undoes its own way, cancels the undo and redo keys in the view (Control+Z, Command+Z, Control+Shift+Z, Command+Shift+Z, Control+Y, a keyboard's Undo and Redo keys) and refuses every undo or redo of its fields, on every engine; the app still hears each key, with its `modifiers`, and sets its fields' values itself. An Undo from the browser's Edit menu or a field's context menu, and a touch device's undo gesture, raise no event the view can cancel and stay the browser's. A value that is not a boolean makes `start()` throw a `TypeError` in strict and sealed mode. Ignored with a warning in other modes.

#### Option `guestWrites`

- **Type:** `boolean`
- **Default:** `false`
- **Modes:** all

A boolean (anything else makes `start()` throw a `TypeError`). The guest's [`sandboxFiles.write()` and `remove()`](#sandboxfiles) are recorded by the element as pending changes of this environment; they reach the files only through [`commitGuestWrites()`](#commitguestwriteswrites-options). See [Guest writes](#guest-writes).

#### Option `links`

- **Type:** `readonly string[]`
- **Default:** `[]` (no link opens)
- **Modes:** strict, sealed

The `https:` URLs the user's click on a link of the app's opens, each in a new tab with no opener and no referrer: the app writes `<a href="…">` with a listed URL, character for character, and the element opens its own copy. At most `MAX_LINKS` (32) URLs, each equal to its own serialisation and without credentials; a list that breaks a rule makes `start()` throw a `TypeError` that names the rule, in every mode. Ignored with a warning in other modes. See [Links](#links).

### Options only the build with the network modes accepts

The default build refuses a config that names one of these ([Builds](#builds)).

| Option | Type | Default | Modes |
| :--- | :--- | :--- | :--- |
| [`origins`](#option-origins) | `SandboxOrigins` | none | strict, cooperative, worker (strict: no `scripts`) |
| [`fetchBridge`](#option-fetchbridge) | `FetchBridgeConfig` | off | strict, cooperative, worker |

#### Option `origins`

- **Type:** `SandboxOrigins`
- **Default:** none
- **Modes:** strict, cooperative, worker (strict: no `scripts`)

The exact origins the guest may load each kind from: connections, images, styles, fonts, media, scripts. Not in sealed mode: sealed grants that name it make `start()` throw. See [below](#origins).

#### Option `fetchBridge`

- **Type:** `FetchBridgeConfig`
- **Default:** off
- **Modes:** strict, cooperative, worker

Opens [`sandboxFetch()`](#sandboxfetch); the host decides each request, and a hidden frame with an opaque origin makes it (the target sees `Origin: null`). A config without it turns the bridge off (`sandboxFetch()` rejects with `FETCH_NOT_ALLOWED`). Not in sealed mode: sealed grants that name it make `start()` throw. [ADR-006](ADR-006-fetch-bridge.md)
<!-- generated:end -->

### `origins`

<!-- describes: origins, cookie-facts, csp:cooperative, csp:strict, api:SandboxOrigins, api:StrictSandboxOrigins sig:d262b002099fbb86493659f5 -->
The guest's policy is one fixed template per mode. `origins` adds exact origins to six of its directives, one list per
kind of load, and can change nothing else. Sealed mode, the default, takes none: name the mode that does.

```js
sandbox.start(app, { mode: 'strict', origins: { connect: ['https://api.example.com'], images: ['https://cdn.example.com'] } });
```

| Kind | Directive | What loads from it |
| :--- | :--- | :--- |
| `connect` | `connect-src` | `fetch()`, `XMLHttpRequest` and, in cooperative and worker mode, `WebSocket` (it needs its own `wss://` entry), each through the library's [request gate](#the-request-gate). Strict mode opens [no `WebSocket`](#strict-no-websocket). In cooperative mode also `EventSource` and `sendBeacon()`, which the browser's policy alone governs; the worker of strict and worker mode has neither. |
| `images` | `img-src` | Images, CSS backgrounds, icons. In strict mode `<img>`, `srcset` and `<picture>` only, which the origin must answer with CORS ([below](#the-views-loads)). |
| `styles` | `style-src` | Stylesheets: `<link rel=stylesheet>`, `@import`. Inline styles are always allowed. In strict mode nothing loads from it ([below](#the-views-loads)). |
| `fonts` | `font-src` | `@font-face` fonts. In strict mode nothing loads from it ([below](#the-views-loads)). |
| `media` | `media-src` | Audio, video, text tracks. In strict mode the origin must answer with CORS ([below](#the-views-loads)). |
| `scripts` | `script-src` | `<script src>`, modules, `importScripts()`. Not in strict mode. |

- **An entry is one exact origin**, `https://host[:port]`; in `connect`, in cooperative and worker mode, also
  `wss://host[:port]`; plain `http://` only for `localhost` and `127.0.0.1` (local development). A request to the `http:` or `ws:` form of a listed `https:` or `wss:`
  origin is refused by every engine: no policy of the library carries `upgrade-insecure-requests`, so nothing is upgraded
  and nothing is sent in cleartext. Case is folded and a default port dropped. The host must be written as it is meant: no IPv6 literal (a
  policy cannot name one), IPv4 shorthand, percent-encoding, non-ASCII name (write its `xn--` form) or trailing dot.
  An `xn--` label is checked by the browser's own URL parser, and engines differ on invalid Punycode: one that an engine
  refuses is dropped there, so write the form your registrar gives.
- **A scheme is matched as written, and a `wss://` entry needs its `https://` twin** (cooperative and worker mode).
  `https://api.example.com` alone admits `fetch()` and `XMLHttpRequest` to the host and no `WebSocket`. A
  `wss://api.example.com` entry is dropped with a warning unless `https://api.example.com` (the same host and port) is
  listed too; with both, `fetch()` and `WebSocket` reach the host. It is the same on every engine: they disagree on a
  `wss://` source alone (see [the engines](#connect-src-by-engine)), so the library lists only the pairs they agree on.
- <a id="strict-no-websocket"></a>**Strict mode opens no `WebSocket`, on any engine.** A handshake carries the cookies
  the browser attaches by site, which nothing can strip, so in strict mode a `wss://` entry of `connect` is dropped with
  one warning per entry, and the request gate refuses every `new WebSocket()`, a listed origin's too, with a
  `SecurityError` (`refused by the sandbox: strict mode opens no WebSocket`) and its own
  [`violation`](#violation--sandboxviolation) report, as below. (Sealed mode, which has no network at all, does not
  have `WebSocket` as a name: [`typeof WebSocket === 'undefined'`](#the-request-gate).) What takes its place:
  - **A streamed `fetch()` response.** The worker reads `response.body` as it arrives (`getReader()`), chunk by chunk, on
    every engine (`test/e2e/request-gate.spec.ts`), so a server that pushes events over one long response (server-sent
    events' format, or lines of JSON) reaches the guest through `fetch()`, without credentials. Send to the server with
    further `fetch()` requests.
  - **A socket your page opens.** Open the `WebSocket` in the host page, with the credentials it needs there, and relay
    what the guest may see with a host method of the grants and [`call()`](#callmethod-args): your page decides what
    crosses, and the guest never holds the socket.
- <a id="the-request-gate"></a>**The request gate: `fetch()`, `XMLHttpRequest` and `WebSocket` behave and report the same on
  every engine.** In every mode that has a network (strict, cooperative and worker mode: the network
  build) the guest's three request makers are the library's, put in its realm before any guest code runs. **Sealed mode
  has no gate because it has no network: its worker has no `fetch`, `XMLHttpRequest` or `WebSocket` at all** (nor
  `XMLHttpRequestEventTarget` or `XMLHttpRequestUpload`). They are not functions that refuse; the names are gone before
  the bootstrap runs, and the gate's code is not in the default build's bundle. `typeof fetch === 'undefined'` there, and
  calling one is a `ReferenceError`: an app feature-detects (`typeof fetch === 'function'`) rather than catching a refusal,
  and reaches data through [`call()`](#callmethod-args), a registered file, or a method the host page exposes.
  Each request's URL is resolved as the browser resolves it and admitted only when its scheme, host and port
  are exactly those of a `connect-src` source of the guest policy (the `connect` origins as kept, and `blob:` when files
  are registered), which is the list the policy is written from; in strict mode a `WebSocket` is never admitted. A
  refused request never reaches the browser: `fetch()`
  rejects with a `TypeError`, an `XMLHttpRequest` fails as a network error does (`loadstart`, then `readystatechange`,
  `error` and `loadend` with `readyState` 4 and `status` 0; a synchronous `send()` throws a `NetworkError`), and
  `new WebSocket()` throws a `SecurityError`, each with the library's own message. The library reports each one itself, as
  a [`violation`](#violation--sandboxviolation): `directive` `'connect-src'`, `blockedURI` the URL without credentials
  or fragment, `sourceFile` `'web-sandbox:request-gate'`, no line or column, and in strict mode `source` `'logic'`. So a
  refusal is reported on WebKit too, which raises no report in a worker. The browser's policy stays in force underneath:
  a redirect to an origin it refuses is refused and reported by the browser, per engine. The guest cannot reach the
  browser's own `fetch`, `XMLHttpRequest` or `WebSocket` (not through a prototype, a `constructor`, `Function` or a frame
  it creates); a frame or a worker it creates is a realm of its own, with the browser's request makers under the same
  policy, and reports nothing here.
- **`fetch()` and `XMLHttpRequest` send no credentials, on any engine.** Every `fetch()` is made with
  `credentials: 'omit'`, whatever the guest asks for, and `withCredentials` stays `false` (sealed mode has neither name). In cooperative and worker
  mode a `WebSocket` handshake cannot be stripped: it carries the cookies the engine attaches
  ([table below](#cookies-by-engine)), and so does, in cooperative mode, a load of the guest's markup or CSS. A server
  behind a listed `wss://` origin must check the `Origin` header (a sandbox sends `null`), as any WebSocket server must.
  **No request of strict mode carries a cookie, on any engine**: its worker's `fetch()` and `XMLHttpRequest` send none,
  it opens no `WebSocket`, and its view loads without credentials (below).
- <a id="the-views-loads"></a>**Strict mode's view loads without credentials, on every engine, so a listed `images` or
  `media` origin must answer with CORS.** The renderer gives every `<img>`, `<video>`, `<audio>` and `<link>` it keeps
  `crossorigin="anonymous"` before the element enters the document (the guest's own value, `use-credentials` included,
  is replaced), so each of their loads (`src`, `srcset`, a `<picture>`'s `<source>`, a media element's `<source>` and
  `<track>`) is a CORS request with no cookie of any kind, no HTTP authentication and `Origin: null`. The origin must
  answer `Access-Control-Allow-Origin: *` (or `null`), and for a server you cannot give CORS, fetch the asset in your page
  and give it as a file of the app's (the view shows it from a `blob:` URL); for media WebKit also needs `206` answers to `Range` requests,
  which a seek uses. A load that fails (no `Access-Control-Allow-Origin`, or a missing or undecodable file: the page
  cannot tell which) is reported as a [`violation`](#violation--sandboxviolation) with the directive of its kind
  (`img-src`, `media-src`) and its URL, within the view's cap. The loads no attribute reaches are dropped before
  insertion: a `poster` with an `https:` or `http:` URL (one engine fetches a poster without CORS, whatever the video says;
  a registered file stays), and every URL in CSS but a registered file's ([the URL rule](#the-url-rule): `url()`,
  `@import`, `image-set()`, `@font-face` `src`, any string that reads as one), in a `style` attribute, a `<style>`, text
  set into one or `set({ css })`, each reported as a `violation` of its directive (`img-src`, `style-src`, `font-src`). A
  registered stylesheet reaches the view with only its references to registered files as well, with one warning per file
  (one that is not UTF-8, or whose `@charset` names another encoding with no byte order mark before it, gets no URL in
  the view; the view reads every other one as UTF-8, whatever it names; one nested deeper than
  [`VIEW_MAX_CSS_DEPTH`](#guest-styles) ends the build). So nothing loads from
  `styles` or `fonts` in strict mode: register the stylesheets and fonts the guest needs. The rule has no exception, per origin or otherwise: an
  asset whose server does not answer with CORS is either made to answer it (`Access-Control-Allow-Origin: *`), or
  fetched by your page and given as [a file of the app's](#startapp-grants), which the view shows from a `blob:` URL.
  Cooperative mode is unchanged: the guest's document makes its own loads, with the cookies the engine attaches.
- **The host page's `connect-src` narrows `connect` and the bridge's `allow` on every engine.** The library applies your
  page's policy to the two lists itself, before it writes the guest's and the bridge's policies: an origin your
  `connect-src` (or `default-src`) does not admit is dropped with a warning. It takes your policy from
  `hostContentSecurityPolicy` alone, and without that option drops both lists: see [Your `connect-src`](#your-connect-src).
- **Anything else is dropped** with one warning per entry: `https:` and other schemes, `*` and `*.example.com`,
  `'self'` and every other keyword, `data:`, `blob:`, paths, queries, credentials, whitespace, `;`. Dropping only
  narrows: a kind left with no origin admits none (`'none'`). A key that is not a kind is dropped with a warning.
- **An origin on the host page's site is dropped in every mode**, with one warning per kind that names the kind and each
  such origin. A WebSocket handshake in cooperative or worker mode, or in cooperative mode a load of the guest's markup
  or CSS, to it can carry the host site's cookies, as the [table below](#cookies-by-engine) says, so use
  [`fetchBridge`](#fetchbridge) for an API that knows the user: it sends no credentials in any engine.
- **The host page's site is the site of every origin a browser may decide a request's site from**: the page's own
  origin (`self.origin` of the realm the element runs in, so an element in a same-origin `srcdoc` or `about:blank` frame
  has its page's origin, as its cookies do), the origin of its top-level URL when the page is the top-level document, and
  the origin of every page that frames it (`location.ancestorOrigins`, or each ancestor's `origin` read up `parent`).
  An entry on the site of any of them is dropped. So a page framed by another site's page cannot list that site, and a
  page served with `Content-Security-Policy: sandbox` cannot list its URL's site. Each engine's part is in the
  [table below](#host-site-by-engine).
- **The site of an origin is decided by one rule, with no probe and no public-suffix list.** For a host name of two
  labels or more, an entry is on the site when its host is that host or shares its last two labels: for a page on
  `app.example.com`, the page's own origin on any scheme or port, `api.example.com`, `deep.api.example.com` and
  `example.com`. A registrable domain always has at least two labels, so the rule never misses an origin the browser
  counts as on the site; under a public suffix of several labels it also refuses other sites (`bob.github.io` from a
  page on `alice.github.io`, `other.co.uk` from `www.example.co.uk`), and the warning says so. Reach such an origin with
  [`fetchBridge`](#fetchbridge), which sends no credentials. For an IP address, `localhost` or any other single-label
  host, only that host is on the site.
- **Where the host page's site cannot be decided, every entry a cookie-carrying request can reach is dropped as well**,
  with one warning per kind that names each entry (`the host page's site is undecided`), says why, and names the
  requests. The site is undecided when one of the origins above is opaque (a page served with
  `Content-Security-Policy: sandbox`, one inside `<iframe sandbox>`, or a page under such a page) or cannot be read (a
  page of another origin above the host page, on an engine without `location.ancestorOrigins`). The entries are those
  the [requests below the table](#cookie-carriers) can reach in the mode, as the [table below](#host-site-by-engine)
  lists them by mode; strict mode, whose requests carry no cookie, has none. Entries on the site of an origin that can
  be read are dropped as on the site, in every mode.
- **A loopback, private or link-local host is kept only when the host page is itself on one**: `localhost`, `127.0.0.1`,
  `10.x`, `192.168.x`, `169.254.x`, or a name that is private by convention (a single label such as `intranet`, and
  `*.local`, `*.internal` such as `host.docker.internal`, `*.lan`, `*.home.arpa`, `*.localdomain`, `*.corp`, `*.home`,
  `*.intranet`). It is the user's own machine or network, which the guest then reaches, and the engines differ on whether
  a page of the public web may do that, so on any other page such an entry (in `origins` and in `fetchBridge.allow`) is
  dropped with one warning per kind. On a page that is on one it is kept, with that warning, in every mode. A name that
  only resolves to a private address, and is not private by convention, is not recognised.

<a id="cookies-by-engine"></a>
The cookies the browser would send with a request of the sandbox that the library cannot strip, by engine, for the
requests [listed below the table](#cookie-carriers) (`fetch()`, `XMLHttpRequest` and every request of strict mode carry
none, on any engine; this is why an origin on the host page's site is dropped; the warning is written from the same
table; every wrapper frame is `credentialless`, which only some engines honour). The host page's site is that of its
origin, of its top-level URL and of every page that frames it ([below](#host-site-by-engine)):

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
The requests that carry them (`COOKIE_CARRIERS`), and the modes in which the guest can make each: none in strict mode.
The library's [request gate](#the-request-gate) covers the guest's `fetch()`, `XMLHttpRequest` and `WebSocket`; every
other maker of a request is the browser's, and in cooperative mode the guest has all of them. Each row is made on
every engine by `test/e2e/cookies.spec.ts` or `test/e2e/request-gate.spec.ts`:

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

The browser may attach credentials that are not cookies to these requests when it holds them for the origin: cached HTTP
authentication (Basic, Digest, integrated Windows or Kerberos) and a TLS client certificate. The tables do not state what
each engine sends (not measured), so do not list an origin for a guest that it recognises the user by. The guest's
`fetch()` and `XMLHttpRequest` through the gate, and the [fetch bridge](#fetchbridge), send none of these
(`credentials: 'omit'`).

- **Refused**: an `origins` that is not an object, or a kind that is not a list: the configuration could not be used, and
  the reason names the option (`(TypeError: origins.connect is not a list)`).
- **Strict mode has no `scripts`**: a type error in TypeScript (`SandboxConfig` is a union keyed by `mode`), and dropped
  with one warning at run time, for a config from JSON. With a mode chosen at run time, type `origins` as
  `StrictSandboxOrigins`.
- **Registered files** add `blob:` to the directive of each kind of load their types are for (JavaScript: `scripts`;
  `text/css`: `styles`; `image/*`: `images`; `font/*`: `fonts`; `audio/*`, `video/*`, `text/vtt`: `media`; every
  file: `connect`), whatever `origins` lists. Strict mode never adds it to `script-src`, and with `guestWrites` adds it
  to `img-src` (the view shows the raster images the guest writes).
- **`'unsafe-eval'`** is added to `script-src` by `scriptUnsafe` only.
- A `connectionsAllowed` key is ignored, with one warning: the policy is built from `origins` alone.

Every directive is always emitted (`'none'` when it admits nothing), so no browser falls back to `default-src`. With no
origins and no files, cooperative and worker mode get:

<!-- generated:begin csp-cooperative -->
```
default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none';
media-src 'none'; connect-src 'none'; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none';
form-action 'none'; manifest-src 'none'
```
<!-- generated:end -->

`'unsafe-inline'` in `script-src` admits inline scripts: the library's bootstrap is one, and it always runs. Strict
mode's view (its worker inherits it), where `<bootstrap>` is the hash of the library's one view script:

<!-- generated:begin csp-strict -->
```
default-src 'none'; script-src 'sha256-<bootstrap>'; script-src-attr 'none'; style-src 'unsafe-inline';
img-src 'none'; font-src 'none'; media-src 'none'; connect-src 'none'; worker-src blob:; frame-src 'none';
object-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'none'
```
<!-- generated:end -->

[ADR-007](ADR-007-typed-origins.md)

### `fetchBridge`

<!-- generated:begin api-fetch-bridge -->
The `fetchBridge` option: what `sandboxFetch()` in the guest may reach. Only `allow` is required.

The host decides every request, and a hidden frame of the library's with an opaque origin makes it, never the host
page: the host page's Service Worker and any wrapper of its `fetch` never see it. So the target sees `Origin: null`,
and its CORS must allow that: `Access-Control-Allow-Origin: *` or `null`, for public data only. Every sandboxed frame
on the web, an attacker's too, has the origin `null`: a target must never pair it with
`Access-Control-Allow-Credentials: true` or treat `null` as trusted. The bridge itself sends no credentials (no cookies,
no HTTP authentication), so it gets what any anonymous page gets. Every request is pinned to no credentials, no
`Referer`, no redirects (refused with `FETCH_REDIRECT`) and `cache: 'no-store'`. The frame runs the same hashed
bootstrap as the strict view, under the same hash, so a host page policy that admits the sandbox admits it, and one
that refuses the view refuses it too (strict mode then ends with the startup reason). A frame that fails to start
alone fails the bridge closed and leaves the sandbox running ([Host page policy](#host-page-policy)). The host page's own origin and loopback, private and link-local hosts are refused
unless listed. A listed public name that resolves to a private address cannot be detected
from a page. A number that is not finite or is below 1 takes its default, and one above its bound takes the bound.
See [ADR-006](ADR-006-fetch-bridge.md).

| Field | Type | Default | What it does |
| :--- | :--- | :--- | :--- |
| `allow` | `string[]` | (required) | The exact origins the guest may reach: scheme, host and optional port, like `https://api.example` or `http://localhost:8080`. An entry with a path, query, fragment, credentials or `*` is dropped with a warning, and so is a value that is not a list. An empty list refuses everything. Listing the host page's own origin or a loopback, private or link-local host works, with one warning each. The host page's `connect-src`, as `hostContentSecurityPolicy` gives it, narrows the list on every engine: an origin it does not admit by its scheme and host (`'self'` admits nothing) is dropped with a warning; without that option the whole list is dropped ([Your connect src](#your-connect-src)). |
| `maxBytes` | `number` | `1048576` (1 MiB) | Most bytes of one response body, and of one request body. At most `33554432` (32 MiB). A string request body is measured in the guest at two bytes a character, with the rest of its call, against the most one call carries, `34603008` bytes: so one longer than `17301504` characters, less half of what the rest of the call measures (its URL and headers at two bytes a character, and a few hundred bytes), is refused `ARGS_NOT_TRANSFERABLE` by `sandboxFetch()` before it reaches the bridge, whatever `maxBytes` allows. This binds with `maxBytes` above `17301504` less half of what the rest of the call measures; there, send a longer body as bytes (an `ArrayBuffer` or a typed array), which count one byte each. |
| `timeoutMs` | `number` | `10000` | Most ms for one request, response body included. At most `120000`. |
| `methods` | `string[]` | `['GET', 'HEAD', 'POST']` | The methods the guest may use, from `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`. Replaces the default list. |
| `headers` | `string[]` | none | Header names the guest may set beyond `accept`, `accept-language`, `content-language` and `content-type`. `Authorization` only this way; `Cookie`, `Host`, `Origin`, `Referer`, `Sec-*`, `Proxy-*` and other forbidden names never. |
| `maxConcurrent` | `number` | `4` | Most requests in flight at once; a request past it is refused with `FETCH_BUSY`. At most `16`. The host's memory for the bridge is bounded by about 3 times `maxConcurrent` times `maxBytes`: a response is held as the chunks read and as the joined body, and the result is cloned for the guest (a bound, not a measurement). |
<!-- generated:end -->

### `callLimits`

<!-- describes: api:CallLimits, option:callLimits, limit:RPC_MAX_BYTES sig:2e9a4b5a2670 -->
The per-second budget of the calls the guest makes (`bridge.call()`, and `sandboxFetch()` and guest writes, which are
calls too), per environment, in every mode: in any one-second window (a sliding window), at most `maxPerSecond` calls
and `maxBytesPerSecond` bytes of them, each call's whole message measured as [`call()`](#callmethod-args) measures it.
The guest's `bridge` refuses a call past it with `BUSY` before sending it, and the element answers `BUSY` to one that
arrives anyway (a guest's calls delivered late, while your page was busy, can arrive closer together than it sent
them). Your own calls to the guest are not counted.

<!-- generated:begin api-call-limits -->
| Field | Type | Default | What it does |
| :--- | :--- | :--- | :--- |
| `maxPerSecond` | `number` | `1000` | Most calls in any one-second window (a sliding window). |
| `maxBytesPerSecond` | `number` | `67108864` (64 MiB) | Most bytes of calls in any one-second window, each call's whole message measured as `call()` measures it. A value below `RPC_MAX_BYTES` (33 MiB) also caps one call: a heavier call is refused with `ARGS_NOT_TRANSFERABLE`, with one warning at `start()`. |
<!-- generated:end -->

A field left out, or `callLimits` left out, takes the default. A value that is not a finite number `>= 1` (`Infinity`,
`0`, `0.5`, a negative number, `NaN`, a string, `null`), and a `callLimits` that is not an object, make `start()` throw a
`TypeError`; there is no way to turn the budget off, nor to set one that admits no call.

The two fields are checked together: every call that can be carried fits an empty window. A call weighs its whole
message, so a `maxBytesPerSecond` below `RPC_MAX_BYTES` (33 MiB) also caps one call: a call heavier than it can never fit,
and is refused with `ARGS_NOT_TRANSFERABLE`, which is not worth retrying, by the guest's `bridge` before sending it and
by the element if it arrives anyway; such a value gives one warning at `start()`. The smallest call measures about
136 bytes, so a budget below that refuses every guest call, `sandboxFetch()` and guest writes included, with
`ARGS_NOT_TRANSFERABLE`.

### `allowAnimations` and `allowAutoplay`

<!-- describes: option:allowAnimations, option:allowAutoplay sig:a6447ce4 -->
The view (sealed and strict mode) runs on your page's main thread wherever the browser places it there, and then
everything it renders is work on that thread:

| Browser | Where the view runs |
| :--- | :--- |
| Firefox | Your page's thread. Fission isolates only cross-site frames, and the view (an opaque-origin sandboxed frame) is placed with the site that created it. |
| Safari, every WebKit browser | Your page's thread: WebKit has no site isolation. |
| Android | Chromium isolates partially; Android WebView has no out-of-process frames at all. |
| Chromium on the desktop | A process apart from your page's, from Chromium 127 (sandboxed frames are isolated). All the sandboxed frames of your page can share that one process, so one sandbox's work can stall another's view ([S79](backlog/S79.md#s79)). Your page's thread where that isolation is off, as in the headless shell. |

Rendering follows script: wherever the view's script runs on your page's thread, so does its rendering.

**`allowAnimations: true`, an opt-in: CSS animations and transitions in the view run on your page's main thread
wherever the browser runs the view there, and the view's time budget does not bound them.** A guest can keep your page
busy for as long as they run (5 000 animated elements: 80–98% of its main thread; scroll-driven animations and
transitions too; measured 2026-10-19 on headless Playwright 1.58.1, before the served view: [the view's cost, (d)](#d-outside-the-bound)). The budget bounds what the view does when the guest renders; an animation, once
rendered, runs without the view doing anything. Left out, or `false`, the default, removes animations and transitions
from the view: every element shows its end state, and the bound holds on every engine. With `false` the view puts a stylesheet of its own before
anything the guest renders, one anonymous cascade layer that sets `animation` and `transition` to `none !important` on
every element and, once the guest's CSS names it (or uses an escape or `@import`), on each pseudo-element the browser
supports that an animation applies to (not `::first-letter`, `::first-line`, the highlight pseudo-elements or scrollbar
parts, on which no animation runs), and the renderer removes every animation and transition declaration that holds
anything but a CSS-wide keyword from `style` attributes (an inline `!important` would beat any layer). A `style`
attribute whose text contains neither `animation` nor `transition` (in any case) nor a backslash is applied exactly as
written. One that does, and also has a backslash, is removed whole; any other loses only its animation and transition
declarations. One that declares `all` is removed whole whatever the switch ([below](#guest-styles)). Nothing the guest declares overrides it: its own
`!important`, its own layers, `@starting-style`, `@property`, scroll-driven animations, registered stylesheets and
their `@import`s. Your page's `style-src` must allow that stylesheet (`'unsafe-inline'`, or its hash: see
[Host page policy](#host-page-policy)); where it does not, the view removes the guest's stylesheets instead
(`<style>`, `<link rel="stylesheet">`), so no guest animation runs either way, and the element warns once with the
hash to allow.

**`allowAutoplay: false`, the default**: the renderer removes `autoplay` from `<video>` and `<audio>`, so media plays
only when the user starts it with its controls. With `true`, autoplaying media decodes and paints on your page's main
thread where the view shares it, for as long as it plays, outside the time budget (up to +6 points of your page's main thread
for 20 looping videos, measured 2026-10-19 on headless Playwright 1.58.1, before the served view: [(d)](#d-outside-the-bound)).

<a id="warning-autoplay-activation"></a>**With `allowAutoplay: true`, on Firefox the app learns whether the user has clicked or typed on your
page yet.** Firefox starts a frame's audible media only once the page has the user's activation (their click or key
anywhere on it), and the app's CSS reads whether its video plays (`:playing`) back as layout; it renders its video
again to try anew. One bit, readable by polling once it changes. Chromium never starts it (the view has no `autoplay`
delegated); Playwright's WebKit enforces no autoplay rule, so Safari is not measured; muted media starts on every engine
and says nothing. Documented, not handled
([`OR-2026-12-18-autoplay-activation`](RULINGS.md#or-2026-12-18-autoplay-activation); the residual
`autoplayActivation` of the `permissionsPolicy` row in the [threat model](THREAT-MODEL.md#channel-permissionspolicy)).
Reach: Firefox (about 2 to 3% of browsing, StatCounter's worldwide figure, not measured here) × pages that set
`allowAutoplay` (unmeasured) × every visitor of such a page. Amount: one bit per page view. Measured 2026-12-18,
headless, Chromium 159, Firefox 159 and WebKit 27.2 ([view-autoplay-activation.spec.ts](../test/e2e/view-autoplay-activation.spec.ts)
records each engine's cells): on Firefox the app's video stayed paused until a click or a key on the host page, and
played after it; with no act it stayed paused. **What to do:** leave `allowAutoplay` off where whether the user has
acted on your page must stay your page's own; an app that needs sound can start it from its own control, which the
user presses.

What neither switch removes (measured 2026-10-19 on headless Playwright 1.58.1, before the served view): a pointer moving over many elements with `:hover` rules
restyles them on every move (80–100% of the thread while the pointer moves; one operation's cost, driven by the user); animated images (GIF,
APNG, WebP: WebKit +22 points for 2 000); indeterminate `<progress>` (up to +4 points for 5 000). See
[the view's cost, (d)](#d-outside-the-bound).

### `links`

<!-- describes: option:links, limit:MAX_LINKS, limit:MAX_LINK_LENGTH, limit:LINK_TABS_PER_SECOND, limit:LINK_ACTIVATION_WAIT_MS sig:ff0ebbe1e50948de5c8d -->
Strict and sealed mode: the URLs the user's click on a link of the app's opens. You list them in the grants; the app
writes an ordinary link to one of them in its markup:

```ts
sandbox.start({ html, entry: 'main.js', files }, { links: ['https://docs.example.com/guide'] });
```

```html
<a href="https://docs.example.com/guide">Read the guide</a>
```

- **The list.** At most `MAX_LINKS` URLs, no two equal, each a string of at most 2048 characters that parses as a
  URL, has the scheme `https:`, has no user name or password and is equal to its own serialisation
  (`new URL(url).href === url`), so that a URL has one spelling. A list that breaks a rule makes `start()` throw a
  `TypeError` with the message `links is refused: …` and the rule, in every mode, and nothing of it is kept. Left out,
  no link opens.
- **What the view marks.** An HTML `a` whose `href` is a listed URL, compared as strings, character for character,
  with no parsing or normalising of what the app wrote. An `area`, an SVG `a` and a MathML element are never marked;
  every other `href` is inert, as it is without `links`.
- **The click is the request.** On the user's click on a marked link, or on anything inside it but a form control, a
  label or a summary, the view sends your page the link's index in the list, and the element calls
  `window.open(url, '_blank', 'noopener,noreferrer')` with your own copy of that URL, in the task of that message where
  your page already reads the click's activation as its own (`navigator.userActivation`), so the browser's popup blocker
  allows it for the click. The view is another process on Chromium, and its message can arrive before the browser has
  told your page of the click: the element then waits until the page reads the activation, at most 500 ms
  (`LINK_ACTIVATION_WAIT_MS`), and asks then. Enter on a focused link is such a click; a middle click
  (`auxclick`), a script's `click()` and a dispatched event are not. The app's worker has nothing to call: no method of
  the guest's opens a link. The view still cancels the click, so the view itself navigates nowhere.
- **One request a user action.** The app chooses which listed link is under the pointer or has the focus when the user
  acts, so a click or an Enter in the view carries the listed URL the app steered it to: list only URLs you would let
  the app send the user to at any moment. While a key is held, no click is a request: the first press of Enter on a focused
  link is one click, and its auto-repeats, which Firefox turns into a click and a tab each, are none, whichever link
  has the focus by then; a pointer's click during another key's repeat is none either. Your page also opens at most
  `LINK_TABS_PER_SECOND` (2) tabs for one element in any one-second window, whatever the browser allows; a request past
  it opens nothing and is not queued.
- **What the link shows.** The marked link's `href` in the view is the inert one, so the browser's status bar and
  "copy link address" do not show the URL. The URL itself as the `href` would reach its site before any click:
  Chromium connects to the listed host on a pointer press, and Firefox resolves it when the link is rendered and
  fetches the page on a press held one second ([research 33](research/33_link_href/README.md)).
- **You cannot see a blocked tab.** With `noopener`, `window.open` returns `null` whether the browser opened the tab
  or not; a browser set to block every popup, or an extension, can still stop it.

What the app still chooses, and so what each user action tells a listed site's server: which links it shows and how
they look (it can dress one up as something else, or cover its whole box with one), which listed URL each link carries
at the moment of the action, and which listed link is under the pointer or has the focus when the user acts. The app
can move the focus to a marked link at any time (`set({ focus })`), and the user's next Enter in the view, meant for
anything, opens it. So a user's click or Enter in the view is a choice the app can steer among the listed URLs, one per
user action: at most log₂ of their number in bits (5 at `MAX_LINKS`), and its time ([Budgets](#budgets)). List only
URLs you would let the app send the user to at any moment.

### `capabilities` and `unsafeCapabilities`

<!-- describes: capabilities, option:capabilities, option:unsafeCapabilities, option:scriptUnsafe sig:5a252021651b8eec -->
`capabilities` takes the sandbox flags that keep the guest inside the frame: `allow-scripts`, `allow-orientation-lock`.
Capabilities that let the guest act outside the frame (`allow-forms`, `allow-popups`, `allow-modals`,
`allow-downloads`, `allow-presentation`, `allow-pointer-lock` and `fullscreen`) are refused in `capabilities`: `start()`
throws a `TypeError` that names the flag and points to `unsafeCapabilities` (strict and sealed mode's view has
`allow-forms` of its own, so listing it there changes nothing). If you really need one, pass it in `unsafeCapabilities` (**network build**: cooperative and worker mode; strict
and sealed mode drop them); the sandbox logs a warning for each one enabled.

```js
sandbox.start({ html }, {
    mode: 'cooperative',                                  // network build
    capabilities: ['allow-scripts'],
    unsafeCapabilities: ['allow-popups', 'fullscreen'],   // explicit opt-in, warns
});
```

- **A popup** is a new top-level window that no CSP governs, so its URL is an exfiltration channel
  ([research 13](research/13_popup_exfiltration/README.md)). Without `allow-popups` guest code opens no window, but in
  cooperative mode the user still can: a Ctrl-, Shift- or middle-click, or Ctrl/Shift+Enter, on a guest link opens it
  in a new tab in Chromium and Firefox, as for any sandboxed frame (strict mode's links are inert, and open only the
  URLs the embedder lists in [`links`](#links), on the user's click). On Chromium the sandbox's frame is credentialless,
  so a popup that `allow-popups` lets the guest open has no opener: the guest's `window.open()` returns `null`, though
  the page opens.
- **`allow-forms`** is among them because a submission opened in a new tab that way is not checked against
  `form-action` in Chromium. Strict and sealed mode's view always has `allow-scripts allow-forms`: no guest script runs
  there, and it cancels every submit.
- **`fullscreen`** is not a sandbox flag but a Permissions Policy feature: it is set as `allow="fullscreen *"` (plus
  the legacy `allowfullscreen`) on both the wrapper and the guest frame, since a feature reaches the guest only if
  every frame on the way delegates it. The `*` is needed because a sandboxed `srcdoc` frame has a fresh opaque origin
  that the default allowlist never matches. The risk is UI spoofing, since a fullscreen guest can draw a fake browser
  window, which browsers soften by requiring a user gesture and showing an exit hint.
- **`allow-pointer-lock`** is unsafe for the same reason: a guest that holds the pointer lock can hide the cursor and
  capture relative input, so it can draw a cursor of its own over fake host UI.
- **`allow-same-origin` and the `allow-top-navigation*` flags** are never accepted.
- **`scriptUnsafe` is for testing.** It adds `'unsafe-eval'` to the guest policy, so guest code can run strings as code
  (`eval`, `new Function`), and in the network build it enables `execute()`. The e2e suite and most playground presets
  turn it on; content you do not trust should run without it. Enabling it logs one warning per element. Sealed mode,
  the default, refuses it: its policy is the served file's constant one, which admits no string as code. Without it,
  the worker of strict and sealed mode refuses every string itself, before the browser sees it, so a policy that
  refuses one never reports it (in strict mode your page's policy, which the view inherits, with its endpoint).

### `autoResize`

<!-- describes: option:autoResize, limit:AUTO_RESIZE_MAX_HEIGHT, limit:AUTO_RESIZE_MAX_UPDATES_PER_SECOND, limit:AUTO_RESIZE_POINTER_QUIET_MS sig:0c624c3e8135fd17 -->
With `autoResize: true` (sealed, strict and cooperative mode, off by default) the element's height follows the guest's
content as it grows, a frame or two after the content changes (later while the user's pointer is over the element: see
below), and never decreases while the app runs: content that gets shorter leaves empty space below it until `reset()`
or the next `start()`.

```js
sandbox.start({ entry: 'main.js', files }, { autoResize: true });
```

**Read [the warning](#warning-auto-resize) first:** the guest decides the element's height.

- **How.** The guest bootstrap watches the guest's root element with a `ResizeObserver` and reports its height over the
  private port; the host sets the element's `style.height` in pixels (the element is a block, so the height applies).
- **What is measured.** The root element's box, which follows content in normal flow, plus the scroll height when content
  overflows the frame. A guest that pins its root to the viewport (`html { height: 100% }`) still grows the frame.
- **Reports are untrusted.** Guest code cannot post on the private port, but it can make the bootstrap measure any height
  (it can replace what the bootstrap reads), at most once per rendering update. The host accepts only a finite number
  `>= 0`, rounds it up to whole pixels, clamps it to `AUTO_RESIZE_MAX_HEIGHT`, and writes at most once per animation frame
  and at most `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` times a second ([Limits](#limits)), always ending at the tallest
  report. So a guest that grows every frame costs the host page a bounded number of relayouts. Off, nothing a guest does
  changes the element.
- **Never shorter.** The guest sees the pointer while it is over the element, pressed there, or from a `wheel` event the
  moment a scroll brings the element under a resting pointer (WebKit tells your page of that pointer 110 to 214 ms
  later). A shrink then would move your page's content below the element up under the pointer, so that the user's click
  lands on your control instead. So after the first height of a build, a report lower than the height applied is not a
  change, and the tallest height reported applies: a pointer over the sandbox stays over it, whatever the guest knows of
  the pointer, in a layout where a taller element covers its former box.
- **Growth, held while the user points at it.** A growth moves your content below the element down, where the pointer
  may be heading. It is held while the pointer is over the element, during a press that began there (a touch's too, in
  sealed and strict mode, whose view holds it), and for `AUTO_RESIZE_POINTER_QUIET_MS` after the pointer left; then the
  tallest height applies. The first height of a build applies at once, wherever the pointer is, and a growth while the
  pointer is elsewhere applies at the next frame.
- **Lifecycle.** The height stays across `reset()` until the new guest reports; its first height then applies as it is,
  shorter or taller. Like the bridge, it needs the bootstrap to run (`allow-scripts`, inline `script-src`). In worker
  mode it does nothing, with one warning.

---

## Methods

Every method can be called in any state. Methods that build an environment do so only while the element is in
the document; otherwise they take effect when it is inserted.

<!-- generated:begin api-methods -->
### `start(app, grants?)`

```ts
start(app: SandboxApp, grants?: SandboxGrants): void
```

Gives the element its app, once: the app's own content and what you allow it, validated whole before anything is
stored. It builds at once while the element is in the document, otherwise when it is inserted.

- **Two arguments.** `app` is what the app's author wrote (`html`, `entry`, `files`) and may come from data;
 `grants` is yours (the host methods, `guestWrites`, `capabilities` and every other option). Each refuses a key of
 the other and any key it does not know, so an app read from data carries no grant by accident. A grant is
 whatever you pass as the second argument: nothing stops you from passing a stored manifest there, which hands its
 author the grants.
- **All or nothing.** Every option is checked for its shape and type, the files as one batch (see
 `SandboxApp`), an `entry` against the files given (in strict and sealed mode it must name a JavaScript file
 of them), and each method. A refusal throws and leaves the element as it was: without an app, so a corrected one
 can be started on it. What needs a parse of the guest's code (an `import()` in the entry) still ends the build,
 with its reason.
- **Copied.** The options are copied (structured clone), the files into the element's own store, the methods into
 a frozen record: changing your objects afterwards changes nothing.
- **Once.** A second call throws, whatever the element's state, and changes nothing; `started` is `true` from the
 first success on. Reading the arguments may run your code (a getter, a `Proxy`): of two calls that overlap this
 way, the one that finishes validating first binds and the other throws.
- **Its lifecycle.** `reset()` rebuilds the same app, with its files as they are now, committed writes included;
 `terminate()` ends it until a later `reset()` starts it again (a terminated element stays `'terminated'` when
 it is removed, moved or inserted); removing a running element ends its environment and inserting it again
 builds the same app. Until `start()` is called the element builds nothing: inserted, reset or terminated, it
 stays `'idle'`.

**Parameters**

- `app`: The app: its markup, its entry and its files; see `SandboxApp`.
- `grants`: What the embedder allows it: its host methods and options; see `SandboxGrants`. None when
left out.

**Throws:** A `TypeError` for a second call, an argument that is not an object, a key of the other argument or one
neither takes, an option of the wrong shape or type, a mode or an option this build does not have (in the default
build an option of the network modes, with the reason of the `networkModesOff` termination), an `entry` that names
no JavaScript file of `files`, or a method that is not a function or whose name is longer than 256 characters
or starts with `sandbox:`; a
`FileError` with `code` `INVALID_PATH`, `INVALID_FILE` or `FILES_QUOTA_EXCEEDED` for the files. Nothing is
stored then.

### `reset()`

```ts
reset(): void
```

Rebuilds the environment of the same app now, from any state (terminated included): a fresh frame with a fresh
opaque origin and a new snapshot of the app's files, committed writes included. Methods the guest exposed are
gone, the host methods of the grants stay, and pending calls reject with `TERMINATED`. Wait for `ready` before
relying on the new environment. Outside the document it builds nothing until the element is inserted, and on an
element with no app it does nothing.

### `terminate(reason?)`

```ts
terminate(reason?: string): void
```

Removes the frame now, sets `state` to `'terminated'` and dispatches `terminated` with `{ reason }`. Pending calls
reject with `TERMINATED` and later calls are refused at once. The sandbox stays terminated until `reset()`
builds a new environment of the same app: removing, moving or re-inserting the element builds nothing.

Calling it while terminated does nothing, so `terminated` fires once per termination; so does calling it on an
element with no app, which stays `'idle'`. The reason is also written to the console as a warning.

**Parameters**

- `reason`: Why, as the `terminated` event reports it; `'terminated by the host'` when left out. A value that
is not a string, or is empty or only white space, is replaced by that default.

### `execute(code)`

```ts
execute(code: string): void
```

Runs `code` in the guest's global scope as the body of a function: in the guest document in cooperative mode,
in the worker in worker and strict mode. Only the build with the network modes has it. It is compiled with the
`Function` the bootstrap captured before any guest code ran. Nothing reaches the host: no return value and no
report that it returned.

- Needs `scriptUnsafe: true` and a string; otherwise it warns and does nothing. Sealed mode refuses
 `scriptUnsafe`, so there it always does nothing.
- While the element is `'idle'` (not in the document, or no app) or `'terminated'` there is no environment: it
 warns and does nothing, where `call()` rejects.
- While `'loading'` the code is queued and sent when the build becomes `ready`. In cooperative mode it runs once
 the guest document is parsed (see [Ready and the startup gate](#ready-and-the-startup-gate)), in order with calls.
- A synchronous throw becomes a `sandbox-log` line (`level: 'error'`, `source: 'guest'`).
- In worker and strict mode each call has its own `workerExecutionTimeout` deadline. What it bounds is precise:
 the guest's event loop is free at the deadline. The element pings the guest there; the bootstrap answers from
 a handler guest code cannot reach, and only a free event loop can run it. No answer within
 `EXECUTION_TIMEOUT_GRACE_MS` terminates the sandbox.
- Code that is still running at the deadline, or that returned but left work running then (a loop in a
 `setTimeout`), is terminated. Code that ran to its end and left the loop free stays ready, whatever it
 scheduled for later.
- Several calls each have their own deadline, and every deadline checks the one event loop: a loop started by
 any code ends the sandbox at the first deadline it blocks.
- A loop that starts after the last deadline is not bounded by it: `watchdogTimeout` checks the event loop
 continuously and covers that case.

**Parameters**

- `code`: The function body to run.

### `call(method, ...args)`

```ts
call(method: string, ...args: unknown[]): Promise<unknown>
```

Calls a method the guest exposed with `bridge.expose()` and resolves with its result. It works without
`scriptUnsafe`: it never evaluates code.

- Arguments and results are copied by structured clone, at most `RPC_MAX_BYTES` (33 MiB) per message, counted on
 both sides on the copy that is sent: past it a call is refused before anything is sent (`ARGS_NOT_TRANSFERABLE`)
 and a result is answered `RESULT_NOT_TRANSFERABLE`. The measure knows primitives, plain objects and arrays, `Map`,
 `Set`, `Date`, `RegExp`, `ArrayBuffer`, typed arrays and `DataView`, and `String`, `Number`, `Boolean` and `BigInt`
 objects. Any other value (a `Blob` or a `File`, an `Error`, an `ImageData` or another platform object, a
 `SharedArrayBuffer`) is refused the same way, at any depth, with a message that names the value rather than the
 budget; send what you need of it instead: an image's `data`, `width` and `height`, a file's bytes, an error's
 `{ name, message, stack }`. The whole message is counted, the method name included, and a name is at most 256
 characters (`INVALID_CALL`).
- A `Blob` or a `File` crosses in neither direction (I7): a `blob:` URL made of one in your page is a document of your
 origin, so no value of the guest's carries one to your code. The guest sends bytes, and you decide what they are.
- A typed array or `DataView` crosses as what it shows, at any depth and in both directions: one that covers part
 of its buffer (`byteOffset` not 0, or `byteLength` less than its buffer's) arrives as the same kind of view over a
 new buffer that holds exactly its bytes, and one that covers its whole buffer crosses with that buffer. So
 `heap.subarray(ptr, ptr + n)` sends `n` bytes, never the rest of `heap`. Two views of one buffer arrive with a
 buffer each; one view passed twice arrives as one view.
- What comes back is the guest's data. Never make an object URL of its bytes with a type the guest chose (or none) and
 open it, since an SVG or HTML file is then a document of your origin; see [Guest writes](#guest-writes).
- The default timeout is 30 s (`TIMEOUT`). The element's timers and its copy of the arguments use the `setTimeout` and
 `structuredClone` it took when it was constructed: fake timers installed after that (a test's) do not control a
 call's timeout.
- Calls made while `'loading'` are queued and sent when the build becomes `ready`, in every mode (strict and
 sealed mode included, whose view has its ports before it checks in); one that settles while queued (its timeout) leaves the queue
 and never runs. In cooperative mode a call reaches the guest's method once the guest document is parsed (see
 [Ready and the startup gate](#ready-and-the-startup-gate)).
- Calls made while `'idle'` (not in the document, or no app) or `'terminated'` reject at once with `TERMINATED`;
 so do pending ones when the environment goes away.

**Parameters**

- `method`: The name the guest exposed.
- `...args`: The arguments, copied by structured clone.

**Returns:** The guest method's return value (awaited if it is a promise): the guest's data, typed `unknown`, so your
code checks its type and shape before it uses it. No type argument asserts it.

**Throws:** Never synchronously: the promise rejects with an `RpcError`, an `Error` whose `code` is an
`RpcErrorCode`. `UNKNOWN_METHOD`, `HANDLER_ERROR` and `RESULT_NOT_TRANSFERABLE` are reported by the guest and
their message is the guest's text. A host method that lets the rejection propagate hands its own caller the code
and the library's fixed text for it, never this message (see `HostMethod`).

### `callWithTimeout(timeoutMs, method, ...args)`

```ts
callWithTimeout(timeoutMs: number, method: string, ...args: unknown[]): Promise<unknown>
```

Like `call()`, with a timeout of your own for this one call. Every other timeout is waited out in
full, however long: `watchdogTimeout` and `workerExecutionTimeout` do not shorten it.

**Parameters**

- `timeoutMs`: The timeout in ms. `0`, any value that is not above 0, and `Infinity` disable it.
- `method`: The name the guest exposed.
- `...args`: The arguments, copied by structured clone.

**Returns:** The guest method's return value (awaited if it is a promise): the guest's data, typed `unknown`, as `call()`'s.

**Throws:** Never synchronously: the promise rejects as `call()`'s does.

### `listFiles()`

```ts
listFiles(): FileInfo[]
```

The app's files, committed writes included, sorted by path.

**Returns:** One `FileInfo` per file: its path, its MIME type and its size in bytes as stored.

### `listGuestWrites()`

```ts
listGuestWrites(): GuestWrite[]
```

The guest's pending writes and removals (see `guestWrites` and [Guest writes](#guest-writes)), sorted by path. They belong
to the current environment; how long they live is stated once, at [Guest writes lifetime](#guest-writes-lifetime).

**Returns:** One `GuestWrite` per path with a pending change, each a fresh frozen object: `{ path, change: 'write', type, size, content }`
(`type` the library's for the path's extension, `content` the bytes as a `GuestBytes`: `bytes()` a copy, `image()`
and `save()` the safe ways to show and to download them) or `{ path, change: 'remove' }`. Empty while
`guestWrites` is off. Each value is what `commitGuestWrites()` takes: the element knows the values it returned,
by identity.

### `commitGuestWrites(writes, options?)`

```ts
commitGuestWrites(writes: readonly GuestWrite[], options?: { code?: boolean; }): boolean
```

Applies the given values of `listGuestWrites()` to the app's files, all or none, if each is still what is pending at
its path, and removes them from the pending list. The guest sees committed files from the next build on. Fires
`fileschanged` when the files changed.

- It commits exactly what you were handed: each value commits the change it was listed from, never what the
 guest wrote at its path since, and the bytes stored are the ones listed (changing a value's `content` changes
 nothing). The element knows the values it returned by identity, so a copy of one is not one, and a value of
 another element is not either.
- A value is stale when its change is not its path's pending change now: the guest wrote or removed at the path again, the
 change was committed, or a build (`reset()`, the element's re-insertion) discarded the pending writes. If any value
 is stale, nothing is committed and it returns `false`: list again, check again, and commit the new values. Files you
 checked as a set are never committed in part.
- A write whose type is not inert is refused with `FILES_NOT_ALLOWED` unless `options.code` is `true`. Inert types
 are the images, fonts, audio and video a browser only decodes, plain text, JSON and CSS (the inert rows of the one
 type table, `FILE_TYPES`, src/lib/files.ts). JavaScript, HTML, SVG, XML, WebAssembly and any extension the table
 does not have can run or be parsed as code. `code: true` is for a file the app must run (a script it loads); the
 view never shows an HTML file, so a page the guest wrote is not one to commit.
- All checks come first, the quota included (against the files as they are now: in sealed mode their bytes, in the
 network modes with what module and stylesheet rewrites add), so a refusal changes neither the files nor the
 pending list. Sealed mode's view holds the files as it rewrites them to the same cap at the next build, which ends
 with the reason `viewFilesTooLarge` past it.
- A write's type is a function of its path (I8): the guest gives a path and bytes, never a type, so the type and the
 name agree. A write to `evil.html` is an HTML file and needs `code` to commit. The name is still the guest's: if you
 store or serve the bytes elsewhere, choose the name yourself.
- A committed file loads only as what its type is for (see `SandboxApp`): an inert file never runs as a script.
 Committed `text/css` is inert but still CSS: markup of the next build that links it is styled by it.

**Parameters**

- `writes`: The values to commit, each one this element's `listGuestWrites()` returned; required, since there is
no "commit everything". An empty list commits nothing and returns `true`.
- `options`: `code: true` allows the writes whose type is not inert.

**Returns:** `true` when every value was current and all were committed; `false` when one was stale, and nothing was
committed.

**Throws:** A `TypeError` when `writes` is not an array or holds a value this element did not return (a copy included),
before anything is committed. A `FileError` with `code` `FILES_NOT_ALLOWED` or `FILES_QUOTA_EXCEEDED`; then
nothing is committed.

The inert types, exactly: `application/json`, `audio/flac`, `audio/mp4`, `audio/mpeg`, `audio/ogg`, `audio/wav`, `font/otf`, `font/ttf`, `font/woff`, `font/woff2`, `image/avif`, `image/bmp`, `image/gif`, `image/jpeg`, `image/png`, `image/webp`, `image/x-icon`, `text/css`, `text/plain`, `video/mp4`, `video/ogg`, `video/webm`.
<!-- generated:end -->

### Custom element reactions

The browser calls these when the element is inserted, removed or moved; you do not.

<!-- generated:begin api-reactions -->
- `connectedCallback()`: Custom element reaction: the browser calls it when the element is inserted into a document. It builds an environment of the element's app (see `state`) where the element may build one, and nothing for an element with no app or a terminated one, which stays `'terminated'` until `reset()`; nothing is dispatched synchronously.
- `disconnectedCallback()`: Custom element reaction: the browser calls it when the element is removed from a document. The environment ends and pending calls reject with `TERMINATED`. This is not a termination: no `terminated` event is dispatched, and inserting the element again builds a fresh environment. A terminated element stays `'terminated'`: inserting it again builds nothing until `reset()`.
- `adoptedCallback()`: Custom element reaction: the browser calls it when the element is moved into another document (`adoptNode()`, or appending it to an iframe's document). Its environment ends as for a removal and it stays `'idle'` there, with one warning; moved back, it builds again. A terminated element stays `'terminated'`, there and back, until `reset()`.
<!-- generated:end -->

---

## Events

<!-- describes: events, api:WebSandboxEventMap, api:NetworkModeEvents sig:81b62b64585b -->
<!-- generated:begin api-events -->
The events the element dispatches, and the `detail` of each: the type map of `addEventListener()`.

Every event is a `CustomEvent` dispatched on the element and none is `composed`. Listen on the element itself: the
events whose detail carries the guest's data (`sandbox-log`, `violation`, `fileswritten`, `fileschanged`) do not
bubble, nor does the network build's `fetch`, so a bubbling listener on a shared ancestor or on `window` hears no
app's data. A listener added for the capture phase on an ancestor still receives each of them: the
capture phase runs down the whole path whatever `bubbles` says. The `detail` is frozen, deeply: every object and
array in it, a guest's log arguments included. What cannot be frozen stays as it is: the bytes of a typed array or an
`ArrayBuffer`, the entries of a `Map` or a `Set`, a `Date`'s time. Fields that come from the guest are validated and
clamped, but remain the guest's data: read them, do not merge them into your objects. Guest-controlled text (every
value of [Guest chosen text](#guest-chosen-text), the list the registry of guest values gives: a log line's `args`, a violation's
`blockedURI` and `sourceFile`, a fetch record's `url`, the path of a guest's write in `fileswritten` and
`listGuestWrites()`, which also chose its type, and the others listed there): show it with `textContent`, never in an HTML,
URL (such as a link `href`), `eval`, template or `console` format-string sink, and do not forward it to a network sink,
an error reporter or analytics (`fetch`, `navigator.sendBeacon`) as if it were your page's own event: whoever wrote
the app reads that sink. A valid path can hold `'`, `(`, `)`, `;`, `=`, `&`, `!`, `$`, `*`,
`+`, `,` and `@`, so one written into a single-quoted attribute can end it and add one. `terminated.reason` is the
library's text, which never quotes a value of your configuration, or the text you passed to `terminate()`.

| Event | `detail` | Bubbles | When |
| :--- | :--- | :--- | :--- |
| `ready` | none | no | The guest checked in and `state` is now `'ready'`. Once per environment. In cooperative mode the guest document may still be loading (see [Ready and the startup gate](#ready-and-the-startup-gate)). Without `allow-scripts` no guest script runs: `ready` comes with the frame's load, and calls time out. |
| `terminated` | `{ reason: string }` | no | The sandbox was terminated: `state` is `'terminated'` and `detail.reason` says why. Once per termination, for a call to `terminate()`, a budget or liveness check that ended the guest, a failed frame check, or a build that failed (that one in a task of its own, and not at all if another build started meanwhile). Removing the element ends its environment without this event. Branch on `state` and the event, not on the reason's text. |
| `sandbox-log` | `SandboxLog` | no | A log line from the guest's console or written by the element; see `SandboxLog`. Guest lines are limited to `LOG_EVENTS_PER_SECOND` per environment per second. Listen on the element (a capture listener on an ancestor still receives it). |
| `violation` | `SandboxViolation` | no | The guest's policy refused a load; see `SandboxViolation`. At most `VIOLATION_EVENT_LIMIT` per environment. A report is a claim by the guest, not a host fact. Listen on the element (a capture listener on an ancestor still receives it). |
| `fetch` | `FetchRecord` | no | A `sandboxFetch()` request settled, refusals included; see `FetchRecord`. Dispatched only with `fetchBridge` configured, so only in a build with the network modes. Without it `sandboxFetch()` rejects with `FETCH_NOT_ALLOWED` and no event is dispatched. |
| `fileschanged` | `{ paths: string[] }` | no | `commitGuestWrites()` changed the files; `detail.paths` lists the paths that changed. Dispatched synchronously, once per call that changed something. |
| `fileswritten` | `{ paths: string[] }` | no | The guest's write or removal changed what `listGuestWrites()` shows at a path (with `guestWrites`); `detail.paths` holds that one path. At most `GUEST_WRITES_PER_SECOND` per environment per second. Listen on the element (a capture listener on an ancestor still receives it). The path is guest-controlled text: show it with `textContent` (a valid path can end a single-quoted attribute). |
<!-- generated:end -->

<a id="guest-chosen-text"></a>**Guest-chosen text.** Every value the API hands you is classified as the library's, your own
or the guest's (`GUEST_VALUES`, src/lib/guest-values.ts, which a test holds to each build's API report). The guest's text
among them is below: show it with `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or
`console` format-string sink, and do not forward it to a network sink, an error reporter or analytics (`fetch`,
`navigator.sendBeacon`) as if it were your page's own event: a sink the app's author can read makes what you forward a
channel from the app to them, and a reporter of your own stores text an attacker chose. As the first argument of a
`console` method a string is a format string, where `%c` styles the line and `%s` takes the next argument: put a fixed
text first, as the examples do (`console.log('[guest]', ...e.detail.args)`). A number or a
choice the guest makes within the library's bounds is the guest's too: a write's `size`, `change` and `type`,
`GuestBytes`'s `size`, `FileInfo`'s `size` and `type`, a log line's `level`, an `RpcError`'s `code`. Each is bounded (by
the quota, `MAX_TOTAL_BYTES`, or a closed set), and the guest picks it within that bound.

<!-- generated:begin guest-text -->
| Text the guest chooses | Where |
| :--- | :--- |
| the arguments of a host method you grant | `HostMethod` |
| the result of `call()` and `callWithTimeout()` | `WebSandbox.call` |
| `fileswritten`'s `detail.paths` | `WebSandboxEventMap.fileswritten.paths` |
| a log line's `args` | `SandboxLog.args` |
| a violation's `blockedURI` | `SandboxViolation.blockedURI` |
| a violation's `sourceFile` | `SandboxViolation.sourceFile` |
| a `fetch` record's `url` (it can be `javascript:`) | `FetchRecord.url` (the build with the network modes) |
| a path `listFiles()` gives for a committed write | `FileInfo.path` |
| the path of a guest's write (`listGuestWrites()`) | `GuestWrite.path` |
| a guest write's `content.text()` | `GuestBytes.text` |
| the message of a call the guest rejected | `RpcError.message` |
<!-- generated:end -->

<a id="guest-text-in-the-console"></a>**Guest text in your console.** The library's own `console.warn` lines on your page can
hold text the guest chose, each inside a line that starts with the library's own text, which the registry above does not
list (it classifies what the API hands you, and a console line is none of that). Three kinds of line quote it:
- a guest write or removal the element refused, when its message names the path: the path, JSON-quoted and cut at 80
  characters, in at most `GUEST_WRITES_PER_SECOND` such lines a second (past that the lines say `FILES_BUSY` and quote
  nothing). It needs `guestWrites`;
- a host method of yours that throws over the guest's arguments: the engine's message, which may quote them, up to 65536
  characters (Chromium, Firefox and WebKit quote differently), once per failed call, within the call budget;
- a note about a registered or committed stylesheet, once per element and text: for a URL the view cut or a stylesheet it
  could not read, the stylesheet's path and the first cut URL, each JSON-quoted and cut at 256 characters; for one that is
  not UTF-8, and for a stylesheet that names a file of a type its load does not admit (an `@import` of a font), its path
  and the named file's, each JSON-quoted and cut at 80; for stylesheets that import each other in a cycle, up to five
  paths, each cut at 80. An app's file paths are its author's text, as its URLs are.

The guest receives none of it (it gets the library's fixed text for the code), and the app's author cannot read your
console. A reporter that captures the console (a breadcrumb collector, a RUM SDK, a log-forwarding setting) collects it,
so it holds text an attacker chose; whether that is acceptable is yours to decide. Catch inside your own method to keep an
engine message out of the line, and keep guest-chosen paths and URLs out of the stylesheets you register.

The element's own startup message, the guest frame's port announcement (`{ type: 'SANDBOX_PORT' }` from the guest
frame's window), is taken by a capture listener the element adds to your window at each build; a `message` listener of
yours added before it, in the capture phase, sees it first. Act on a message only by `event.source` (above), never by
its shape.

### `sandbox-log` — `SandboxLog`

<!-- describes: limit:LOG_EVENTS_PER_SECOND, limit:LOG_MAX_ARGS, limit:LOG_MAX_STRING, limit:LOG_MAX_BYTES, limit:LOG_BYTES_PER_SECOND, limit:UNCAUGHT_PER_SECOND, limit:UNCAUGHT_CHARACTERS_PER_SECOND, limit:VIEW_OPTIONS.guestText.maxLength, host-lines, api:SandboxLog, api:SandboxLogLevel sig:c106f537ef2bcb8905a960883dc76370543a7ff2bb70 -->
<!-- generated:begin api-sandbox-log -->
| Field | Type | Meaning |
| :--- | :--- | :--- |
| `type` | `'LOG'` | Always `'LOG'`. |
| `level` | `'log' \| 'info' \| 'warn' \| 'error'` | How serious the line is. A level the guest sends that is not one of `SandboxLogLevel` reads as `'log'`. |
| `args` | `readonly unknown[]` | What was logged, structured-cloned: at most `LOG_MAX_ARGS` values, strings cut at `LOG_MAX_STRING` characters, all of them together at most `LOG_MAX_BYTES` (1 MiB). An argument past what is left of that is replaced by a string that says so, and so is one that holds a value the measure refuses, at any depth: a `Blob` or a `File` (I7), an `Error`, a platform object. Guest-controlled text when `source` is `'guest'`: show it with `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or `console` format-string sink. |
| `source` | `'guest' \| 'host'` | `'host'` for a line the element wrote itself, `'guest'` for a line that came from the guest's port, whatever it claims. Set by the element, never read from the line. |
<!-- generated:end -->

Lines with `source: 'guest'`, from one relay in every mode: the guest's `console` (`log`, `info`, `warn`, `error`;
`debug`, `dir`, `dirxml`, `table`, `group` and `groupCollapsed` as `log`; `trace` as `log` after `console.trace()`; a
failed `assert` as `error` after `Assertion failed:`); `Uncaught …` for an uncaught error (strict mode: after the entry
ran) and `Uncaught (in promise) …` for an unhandled rejection; a throw from `execute()`; one `info` line
`<mode> Ready` per environment (`<mode>` is the build's own mode: `sealed`, `strict`, `cooperative` or `worker`). Guest code can post anything here. The guest's console never throws: a value
structured clone refuses (a function, a Symbol, a DOM node, an `Event`, a `Response`, a `Proxy`, a `WeakMap`, a
`Promise`) arrives as a string naming its kind (`[function]`, `[object HTMLDivElement]`), and an `Error` or
`DOMException` as `{ name, message, stack }`. `count`, `countReset`, `time`, `timeLog`, `timeEnd`, `timeStamp`,
`profile`, `profileEnd`, `groupEnd` and `clear` relay nothing; in cooperative mode they reach the browser's own console bounded
like a line. In a worker (sealed, strict and worker mode) the guest's `console` is an object of the library's that holds
these methods and no other, in place of the browser's: the browser's console is out of the guest's reach, so its other
members (Chromium's `context()` and `createTask()`, Firefox's `exception()`, WebKit's `screenshot()`, or one a
browser adds) are `undefined` there. WebKit mutes the errors of a cooperative guest's inline scripts and
handlers and of worker mode's worker: they arrive as `Uncaught Script error.`, all the browser gives.

The bounds: `LOG_MAX_ARGS` and `LOG_MAX_STRING` bound the strings; `LOG_MAX_BYTES` bounds all arguments of a line
together (a typed array, an object of 100 000 keys), measured as [`call()`](#callmethod-args)
measures a message, counting every field a clone delivers ([what the byte measure counts](#limits): a sparse array's
`length` included): an argument past what is left of it is a string saying so (`[Uint8Array: past the log line's byte
budget (1048576)]`), and one holding a value the measure does not know, at any depth (a `Blob` or a `File`, an
`ImageData`), a string naming it (`[unsupported value: Blob]`; a line that skipped the relay arrives with
`[Sandbox] dropped: unsupported value: Blob` in its place); when even that string would not fit, the line ends with one string saying how many
arguments it dropped (`[Sandbox] 3 more argument(s) past the log line's byte budget (1048576)`), so a line never
measures past `LOG_MAX_BYTES` where it arrives. An `Error` anywhere in an argument (in an object, an array, a `Map`, a `Set`,
`Promise.allSettled`'s results; within 64 levels and 10 000 objects) is sent as `{ name, message, stack }` first.
The guest applies them before a line is posted, and sends at most `LOG_EVENTS_PER_SECOND` lines and 4 MiB in any one-second window (one `warn` line when it
starts dropping), so a flood of values does not reach the host page's thread, a sparse array of a large `length` included
(it crosses as the placeholder). In cooperative mode the browser's own console gets a
dropped line not at all and a cut line cut; in sealed, strict and worker mode it gets none (the worker's console is not a
sink, since the guest's `console` there holds the relayed methods only: `sandbox-log` is). The element measures every line again on receipt, and dispatches at most `LOG_EVENTS_PER_SECOND`
guest lines in any one-second window per environment (one warning); the relay's own lines (`<mode> Ready` and its
`warn` lines) are not counted there, so they always arrive. Lines logged before the guest is connected (a strict
entry's top level runs before the worker has its port) are kept, at most 1000 and 4 MiB (one window's worth), and
arrive in order once it is, counted in that second's window; past either cap, one `warn` line says how many were
dropped and for which cap. In strict mode the view relays the later uncaught errors that only it can describe (WebKit
raises them there) within the same `LOG_EVENTS_PER_SECOND` window; the first one it drops sends one `warn` line, also
not counted (the last line of the table below).

In sealed, strict and worker mode an uncaught error or an unhandled rejection is counted, cancelled and relayed, so the
browser does not report it as well. Firefox reports a worker's unhandled rejections to your page's thread all the same,
so in those modes they have a budget per environment: past 1000 uncaught errors and rejections (rejections handled later
included), or 1048576 characters of what the browser reports of them, counted by an upper bound (an error's name and
message; a rejected primitive's text, whatever its type: a string's length, a symbol's description, a bigint's digits,
the last over-counted by under 1%), in any one-second window, the sandbox ends: `the guest raised more uncaught errors
or unhandled rejections in one second than their budget allows`. The count comes first: it reads the event's field
through the browser's own getter and, of a rejected object, its `name` and `message` once each, counting what they
answer (more than the browser reads, which takes data properties only), so a guest that bends what the relay reads in
its own realm (a field it puts on `Object.prototype`, a getter) can lose its line, never the count. One error or
rejection is not bounded by it: the browser reports it before the sandbox can end, so one with a message of hundreds of
millions of characters costs your page's thread that one report.

The element's own lines are never rate-limited. The table gives each one with its level and when it is dispatched;
`…` stands for text that varies. A line with `source: 'guest'` is written in the relay's name and counted as the relay's
own, so it always arrives. The entry's error text that follows an entry failure is a guest line, `Uncaught …`, at most
2048 characters. A `[Sandbox] …` line carries, in place of `…`, the reason the sandbox then ends with (see
[`terminated` reasons](#terminated-reasons)). Lines delivered late, while your page was busy, can arrive closer
together than the guest sent them.

<!-- generated:begin host-lines -->
| Line | Level | Source | When |
| :--- | :--- | :--- | :--- |
| `Execution Timeout` | error | host | workerExecutionTimeout: the event loop was still busy past an execute()'s deadline; the termination follows |
| `[Sandbox] the guest entry failed to start` | error | host | strict mode: the entry failed to start; the entry's own error text follows as a guest line, then the termination |
| `[Sandbox] …` | error | host | the host page's policy refused a frame of the library's, or a bootstrap of the library found its document not the one the library built: … is the termination's reason, which follows |
| `[Sandbox] the guest logged more than 1000 lines in one second; lines past that rate are not dispatched as 'sandbox-log' events.` | warn | host | once per environment, when the element first drops guest lines past LOG_EVENTS_PER_SECOND |
| `[Sandbox] the view spent more than 2000 ms on one operation; a second such operation within 5 minutes ends the sandbox.` | warn | host | strict mode, once per environment: the view's first overrun (VIEW_FIRST_OVERRUN) |
| `[Sandbox] the guest raised more than 1000 uncaught errors in one second that only the view could describe; errors past that are dropped in the view.` | warn | guest | strict mode, once per environment: the view dropped a guest error text past its window (GUEST_TEXT_DROPPED) |
<!-- generated:end -->

### `violation` — `SandboxViolation`

<!-- generated:begin api-violation -->
The `detail` of a `violation` event: the guest's policy refused a load. Guest-supplied: validated and clamped, but not
trusted.

A report is evidence that the guest attempted something the policy refused, never a host fact: guest code can suppress
its own reports, and a frame the guest creates reports to itself. A `fetch()`, `XMLHttpRequest` or `WebSocket` request
of the guest's realm to an origin `origins.connect` does not list (in strict mode, any `WebSocket`) is refused by the
library's request gate before the browser sees it, and reported by the gate in every mode and on every engine, with
the same fields: `directive`
`'connect-src'`, `blockedURI` the URL without credentials or fragment, `sourceFile` `'web-sandbox:request-gate'`, no
line or column (in strict mode `source` `'logic'`). Reports the browser raises itself depend on the engine in workers
(WebKit raises none there), so what remains of them there, such as a redirect the browser refuses, is per engine. At
most `VIOLATION_EVENT_LIMIT` events per environment; in strict mode per `source`, and for the view per directive,
so refused loads of one kind never hide a report of another. See [ADR-005](ADR-005-strict-mode.md).

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `directive` | `string` | The effective directive that refused the load, e.g. `'connect-src'` or `'img-src'`. |
| `blockedURI` | `string` | What was refused: a URL (possibly reduced to its origin by the browser; a `data:` or `blob:` URL is reported by its scheme alone), or `'inline'`, `'eval'` and the like. At most 2048 characters. Guest-controlled text: show it with `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or `console` format-string sink. |
| `sourceFile` | `string?` | Where the refused code ran, when the browser says (a `blob:` URL, `about:srcdoc` and the like), or `'web-sandbox:request-gate'` for a request the library's request gate refused. At most 2048 characters. Guest-controlled text: show it with `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or `console` format-string sink. |
| `lineNumber` | `number?` | The line of the refused code, a positive integer, when the browser gives one. |
| `columnNumber` | `number?` | The column of the refused code, a positive integer, when the browser gives one. |
| `source` | `'view' \| 'logic'?` | Strict and sealed mode ([ADR-005](ADR-005-strict-mode.md), [ADR-008](ADR-008-sealed-mode.md)): which document's report this is, set by the element from the port it arrived on, never read from the report. `'view'` is the view document, which runs no guest code, so its reports are the library's own and complete up to the cap. `'logic'` is the worker: in strict mode the request gate's reports, the same on every engine, and in both modes the browser's own worker reports, which guest code can forge or suppress like any cooperative-mode report and which depend on the engine (WebKit raises none in workers). |
<!-- generated:end -->

### `fetch` — `FetchRecord`

<!-- generated:begin api-fetch-record -->
The `detail` of a `fetch` event: one request through the bridge, reported once when it settled. A union keyed by
`outcome`; each member has exactly the fields its outcome has, and the fields it lacks are typed `never`, so reading
one is allowed and gives `undefined`.

- `'ok'`: a response was handed to the guest, whatever its HTTP status. Has `status`; has no `code`.
- `'refused'`: no request was made; the bridge's rules, or the browser's `Request`, refused it, or the bridge's frame
 could not start. `code` says why (`FETCH_NOT_ALLOWED`, `FETCH_BUSY`, `FETCH_TOO_LARGE` for a request body, or
 `FETCH_FAILED` when the frame could not start). `bytes` is `0`. `reason` is present for a refusal of an origin that
 is not listed (the host page's own origin, or a loopback, private or link-local host) and for a frame that could
 not start: what the host knows beyond the text the guest gets.
- `'failed'`: the request was handed to the bridge's frame and no whole response was handed over; `code` says why (`FETCH_REDIRECT`,
 `FETCH_TOO_LARGE` for a response body, `FETCH_TIMEOUT` or `FETCH_FAILED`). `status` is present once a response's
 status was read (not for a redirect, which is refused first). It is not proof that a request left the page: the browser's `fetch` also rejects some requests before
 sending them (the host page's own `connect-src`, mixed content, local-network blocking).
- `'aborted'`: the environment was torn down (by `reset()`, `terminate()` or removal) before
 the record was made, whatever the request had settled on. `code` is `FETCH_FAILED`; `status` and `bytes` are as
 measured.

A record belongs to the environment that made the request and is dispatched when the request settles, so an `'aborted'`
record of a torn-down environment can arrive after the call that tore it down, while the next build is loading; after
a teardown an environment's records are all `'aborted'`. Fields that come from the guest are validated or clamped
first. `method` is upper case (`''` when the guest sent no valid one). `url` is the whole URL without its fragment, at
most 8192 characters (a longer one is refused and reported cut), or the guest's string cut to that when it is not a
URL. `bytes` counts the response body bytes read. `durationMs` runs from the request to its settlement. `url` is
guest-controlled text (it can be `javascript:`): show it with `textContent`, never in an HTML, URL (such as a link
`href`), `eval`, template or `console` format-string sink.

```ts
type FetchRecord = {
    method: string;
    url: string;
    durationMs: number;
} & ({
    outcome: 'ok';
    status: number;
    bytes: number;
    code?: never;
    reason?: never;
} | {
    outcome: 'refused';
    code: FetchErrorCode;
    reason?: string;
    bytes: 0;
    status?: never;
} | {
    outcome: 'failed';
    code: FetchErrorCode;
    status?: number;
    bytes: number;
    reason?: never;
} | {
    outcome: 'aborted';
    code: 'FETCH_FAILED';
    status?: number;
    bytes: number;
    reason?: never;
})
```
<!-- generated:end -->

### `terminated` reasons

<!-- generated:begin termination-reasons -->
| Reason | Cause |
| :--- | :--- |
| `terminated by the host` | `terminate()` without a reason, or with an empty one (or with your own text instead). |
| `the guest stopped responding (watchdog)` | `watchdogTimeout` expired. |
| `the guest entry failed to start` | Strict and sealed mode: the entry threw or did not parse. |
| `the sandbox's startup script did not run: the host page's Content-Security-Policy must allow it (see docs/API.md#host-page-policy)` | The frame loaded but the library's startup script (strict mode's view bootstrap, cooperative and worker mode's bootstrap) never checked in: the host page's policy refused it. See [Host page policy](#host-page-policy). |
| `the sandbox's worker could not be loaded: the host page's policy refuses blob: workers (worker-src, or a Cross-Origin-Embedder-Policy the engine applies to it; see docs/API.md#host-page-policy)` | Strict, sealed and worker mode: the worker's script could not be loaded at all; nothing of the guest's ran. The build is never `ready` then: worker mode's frame announces the refusal, and strict and sealed mode wait for the worker's start-up verdicts, which a worker that was never loaded cannot send. |
| `the host page's Trusted Types policy does not allow the policy name 'web-sandbox' (trusted-types; see docs/API.md#host-page-policy)` | The host page enforces Trusted Types and its `trusted-types` directive does not name `web-sandbox`, also when the host page's own default policy takes the element's strings (the view and worker mode's frame need the policy themselves). |
| `the sandbox document's origin is not opaque: it is not running in the frame the library built` | A bootstrap of the library's (strict mode's view, the cooperative guest's document, worker mode's frame, the fetch bridge's frame) read an origin other than `'null'`: its document is not in a frame the library sandboxed as built. It stayed inert, so nothing of the guest's ran. |
| `the sandbox document is not an about:srcdoc document: it is not the document the library built` | A bootstrap of the library's read a document URL other than `about:srcdoc`: its document is not the srcdoc the library wrote. It stayed inert, so nothing of the guest's ran. |
| `the sandbox document's base URL is not about:blank: the host page's Content-Security-Policy must allow the library's <base> (base-uri must include about: or be omitted; see docs/API.md#host-page-policy)` | A bootstrap of the library's read a base URL other than `about:blank`: the host page's `base-uri` refused the `<base>` the library's wrapper sets, so the sandbox would have seen the host page's URL. It stayed inert, so nothing of the guest's ran. Allow `about:` in `base-uri`, or omit the directive (see [Host page policy](#host-page-policy)). In sealed mode the view's base URL is the served file's own `<base>`, which the host page's policy does not reach: there the cause is an enforced `Content-Security-Policy` header on the file's response whose `base-uri` refuses it (the file's `<base>` comes before its `<meta>`); serve the file without that header (see [Registering the element](#registering-the-element)). |
| `the host page is cross-origin isolated or has its powers (crossOriginIsolated, SharedArrayBuffer); a sandbox does not run there (see docs/API.md#host-page-policy)` | The host page, or a frame of the library's, has what cross-origin isolation unlocks: it reads `crossOriginIsolated === true`, or it offers a `SharedArrayBuffer` constructor, which no engine offers a page it does not isolate. No sandbox runs there, on any engine. The power is checked, not the flag alone: COOP and COEP together isolate a top-level page; a cross-site frame that sends COEP `require-corp` inside an isolated page reads false on WebKit yet has the powers; Chromium's `Document-Isolation-Policy` isolates a page without COOP; and a `SharedArrayBuffer` of the page's own (a polyfill) is refused as well, since the check fails closed. The element reads the host page as its module was evaluated and builds no frame; a bootstrap of the library's that finds the same in its own document stays inert. Either way nothing of the guest's ran. Serve the page that embeds a sandbox, and the page that frames it, without what isolates it, and load no `SharedArrayBuffer` polyfill before the library (see [Host page policy](#host-page-policy)). |
| `the guest entry is not a registered JavaScript file` | Strict and sealed mode: `entry` names no registered JavaScript file. |
| `the guest entry calls import() or a phase of it (import.source()), which loads nothing in strict and sealed mode: bundle its modules into the entry` | Strict and sealed mode: the entry's text holds `import` followed by `(` or `.` (after any whitespace and comments), in code, a string or a comment: an `import()`, or a phase of one (`import.source()`, `import.defer()`); a static import and `import.meta` do not compile in the worker's classic script. The worker's policy admits no module script, so an import could load nothing, and a policy the worker inherits (strict mode's: the host page's) would report the URL it named to its report endpoint; the build refuses the entry instead, and nothing of the guest's runs. Strict mode scans the entry in the host page, before any frame exists; sealed mode in the worker's prelude, before the entry runs ([design 03](design/03-served-document.md#a-thinner-host)), so its build is never `ready`. Bundle the modules into the entry, and keep `import(` and `import.` out of its strings and comments. |
| `the app's files, with the references of its stylesheets rewritten to the view's own URLs, would hold more than 8388608 bytes, the most the view takes: register smaller stylesheets, or ones that name fewer files` | Sealed mode: the app's files, as the view and the worker get them, would hold more than `MAX_REWRITTEN_BYTES` (8388608) bytes: every file's bytes as given, with each registered stylesheet's references to the app's files rewritten to the view's own `blob:` URLs (each 48 bytes) and the URLs the view cuts as `""`. `start()` and `commitGuestWrites()` count the bytes given, which they can count without reading a stylesheet; the view reads the stylesheets ([design 03](design/03-served-document.md#a-thinner-host)) and ends the build before it makes a file or starts the worker, so nothing of the guest's runs. |
| `the app's CSS nests blocks and functions deeper than 256 levels, which no CSS parser of the view's is given (a registered stylesheet, a <style>, a style attribute or a set({ css }) value): nest it at most 256 levels deep` | Strict and sealed mode: a CSS text of the app's nests blocks (`{`, `(`, `[`) and functions deeper than `VIEW_MAX_CSS_DEPTH` (256) levels, which no parser of the view's is given ([Guest styles](#guest-styles)). The app is refused, never run with that CSS left out. A registered stylesheet nested deeper, linked or not, ends the build before anything of the app runs: sealed mode's view finds it before it makes a file or starts the worker ([design 03](design/03-served-document.md#a-thinner-host)), strict mode's host page before any frame exists; so does a `<style>` or a `style` attribute of `html`, which the view renders before it starts the worker. A later render's `<style>` or `style` attribute, text set into a `<style>`, or a `set({ css })` value nested deeper ends the sandbox, with nothing of that operation applied. The reason names neither the file nor the text. |
| `the sandbox view stopped responding` | Strict and sealed mode: the view did not answer for `VIEW_LIVENESS_TIMEOUT_MS` (always on). |
| `the view spent more than 2000 ms on one operation twice within 5 minutes` | Strict and sealed mode: an operation of the view (a render, `text()` or `set()` applied, with its layout and the rendering update that showed it) took longer than 2000 ms, measured as the view's time budget measures it, and another one had, at most 5 minutes before it. The first such operation only logs a `warn` line (see [`sandbox-log`](#sandbox-log--sandboxlog)); see [`sandboxView`](#sandboxview-strict-mode). |
| `the environment could not be built (…)` | Building the frame failed. |
| `the executed code ran longer than workerExecutionTimeout` | The guest's event loop was still busy `EXECUTION_TIMEOUT_GRACE_MS` after an `execute()` deadline. |
| `the sandbox frame loaded a second time` | Something navigated or reloaded the library's frame (also before its first load, once the guest had checked in). |
| `the guest frame announced itself again (it reloaded or rewrote its document)` | Cooperative and worker mode: the guest frame announced a second port (it reloaded itself, rewrote its document so the bootstrap ran again, or posted a forged announcement), or announced one where no bootstrap runs. Strict and sealed mode: the view announced itself a second time, or once its build was `ready` (its document reloaded or was rewritten, so its bootstrap ran again). |
| `the sandbox did not finish loading` | The build was still `loading` after `LOAD_TIMEOUT_MS` of host time: its frame had not loaded (without `allow-scripts`: subresources included), or, in strict and sealed mode, the view had its ports (sealed mode) or had checked in (strict mode) and its check-in or its worker's start-up verdicts did not come. |
| `the guest frame is missing` | The library's frame has no guest frame. |
| `the guest raised more uncaught errors or unhandled rejections in one second than their budget allows` | Worker, strict and sealed mode: past the budget of uncaught errors and rejections (see [`sandbox-log`](#sandbox-log--sandboxlog) and [Limits](#limits)). |
| `the document at documentUrl did not answer: the file is missing, the server answers its path with another page, a header on it refuses the framing or the view's script, or the host page's frame-src does not admit it (see docs/API.md#registering-the-element)` | Sealed mode: no view announced itself from the first frame of the element's frame within `LOAD_TIMEOUT_MS`, or the frame loaded a document with no frame in it, or the view ran and its start-up gates or its policy check had not answered by then (they wait for the browser to refuse each canary, with no time limit of their own). From outside the frame the first causes look alike: the file is not at `documentUrl`, the server answers that path with another page (an app's fallback page), a header on the file refuses the framing (`X-Frame-Options`, `frame-ancestors`) or the view's script, or the host page's own `frame-src` does not admit `documentUrl` (see [Registering the element](#registering-the-element) and [Host page policy](#host-page-policy)). Where the element could read the file's answer, the check of the file names the first four causes instead (the reasons below); this reason is what is left where it could not: another origin that does not allow the read, a host page whose `connect-src` refuses the request, a network failure, or a server that answers the frame otherwise than the check. |
| `the file at documentUrl is missing: the server answered with a status that is not 2xx (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: the element's own request for `documentUrl` was answered with a status that is not 2xx. Nothing was framed. |
| `the file at documentUrl is not served as HTML: its Content-Type is not text/html (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: the element's own request for `documentUrl` was answered with a `Content-Type` that is not `text/html` (none counts as not HTML). Nothing was framed. |
| `the file at documentUrl is not this version's sealed-document.html: its bytes differ from the library's. It is another version's, or a tool rewrote it (a dev server that inserts its client's script, such as Vite's; a bundler that processes HTML, such as webpack's HTML support or Parcel; a minifier; a CDN that rewrites pages), or a cache holds an old copy: serve the package's file unchanged (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: `documentUrl` answered with bytes that are not this version's `sealed-document.html`, compared whole, by their SHA-256. Every change counts: a script a dev server inserts, a minified or reformatted copy, a copy without the guard or whose view lost its `sandbox` attribute, an app's own page, another version's file. Nothing was framed. |
| `the file at documentUrl is served with a frame-ancestors directive (in a Content-Security-Policy header): serve it without one (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: a `Content-Security-Policy` or `Content-Security-Policy-Report-Only` header on the file has a `frame-ancestors` directive. Nothing was framed. |
| `the file at documentUrl is served with an X-Frame-Options header: serve it without one (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: the file is served with `X-Frame-Options`, whatever its value. Nothing was framed. |
| `the file at documentUrl is served with a Content-Security-Policy header, which the view would run under beside its own policy: serve it without one (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: the file is served with `Content-Security-Policy`, whatever its text: the view and its worker would run under it beside the file's own `<meta>` policy. Nothing was framed. |
| `the file at documentUrl is served with a Content-Security-Policy-Report-Only header, which would report the view's loads to its endpoint: serve it without one (see docs/API.md#registering-the-element)` | Sealed mode, the check of the file: the file is served with `Content-Security-Policy-Report-Only`, whatever its text: the view's loads would be reported to its endpoint. Nothing was framed. |
| `the file at documentUrl is another version's sealed-document.html: its view states another version than this library's, so it was given nothing. Serve the file of the package this page loads, at a URL that changes with the version (see docs/API.md#registering-the-element)` | Sealed mode: the view of the file at `documentUrl` announced itself with a version other than this library's (the digest of the file it was generated as, which the file states of itself), or with none. It received no port and nothing of the app. The check of the file names such a file `documentChanged` where it can read its bytes; this reason is what is left where it could not: another origin that does not allow the read, or a server that answers the frame otherwise than the check. |
| `a start-up gate failed: the sandbox's worker has an origin, not an opaque one: this browser did not keep the sandbox sandboxed, so the guest's entry did not run` | Strict and sealed mode, a start-up gate ([design 03](design/03-served-document.md#the-start-up-gates)): the guest's worker read an origin other than `'null'` (the view's own origin is the environment check's: `environmentOrigin`). Defence in depth after the construction: the view is sandboxed by its own attribute, and its worker shares its origin. No guest code ran in that worker, and no call was sent to it. |
| `a start-up gate failed: the sandbox's view is not a frame of a frame: it is not in the frame the library built, so nothing of the app was sent` | Strict and sealed mode, a start-up gate: the view's window is its parent, or its parent's parent: it is not a frame of the file or the wrapper. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view or its worker can run a string as code, which its policy forbids: this browser did not enforce it, so nothing of the app was sent` | Sealed mode, a start-up gate: `new Function('')` did not throw in the view or the worker, though the file's policy has no `'unsafe-eval'`. Nothing of the app was sent to that view, or no guest code ran in that worker. |
| `a start-up gate failed: a request of the sandbox's view was not refused, though its policy forbids every connection: this browser did not enforce it, so nothing of the app was sent` | Sealed mode, a start-up gate: the view's `fetch` of a `blob:` URL of its own was answered, though the file's policy has `connect-src 'none'`. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view loaded an image its policy forbids: this browser did not enforce it, so nothing of the app was sent` | Sealed mode, a start-up gate: a `data:` image loaded in the view, though the file's policy admits only `blob:` images. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view applied a stylesheet its policy forbids: this browser did not enforce it, so nothing of the app was sent` | Sealed mode, a start-up gate: a `<style>` the file's policy does not admit by hash applied in the view. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view took a <base> its policy forbids: this browser did not enforce it, so nothing of the app was sent` | Sealed mode, a start-up gate: a `<base>` changed the view's base URL, though the file's policy has `base-uri 'none'`. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view kept a cookie, which an opaque document cannot: this browser did not keep its frames sandboxed, so nothing of the app was sent` | Strict and sealed mode, a start-up gate: the view wrote a cookie and read it back. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's view or its worker opened a store, which an opaque document cannot: this browser did not keep its frames sandboxed, so nothing of the app was sent` | Strict and sealed mode, a start-up gate: `localStorage` in the view or `indexedDB.open` in the worker did not throw. Nothing of the app was sent to that view, or no guest code ran in that worker. |
| `a start-up gate failed: the sandbox's view read its parent's document: this browser did not keep its frames apart, so nothing of the app was sent` | Strict and sealed mode, a start-up gate: the view read its parent's document. Nothing of the app was sent. |
| `a start-up gate failed: the sandbox's worker still had a name off its globals allowlist after the allowlist ran: the guest's entry did not run, and no call was sent` | Strict and sealed mode, a start-up gate: after the worker's globals allowlist a name off it was still on the worker's global or its prototypes (in sealed mode the allowlist has no name that makes a request: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`). The worker's script stopped there: the entry did not run, and no call or `execute()` was sent to it. |
| `the view of the file at documentUrl runs under a Content-Security-Policy that is not the file's own (a header on the file's response, which the view and its worker inherit beside the file's <meta>): serve the file with no Content-Security-Policy header (see docs/API.md#registering-the-element)` | Sealed mode, the policy check ([design 03](design/03-served-document.md#what-the-policy-check-provokes)): a violation in the view's document carried a policy text that is not the file's own `<meta>`, with the disposition `enforce`, or a load the `<meta>` admits was refused by another policy: an enforced `Content-Security-Policy` on the file's response (or a `<meta>` the file was changed to). Before the announcement nothing of the app was sent; a violation after it ends the build whenever it comes. Where the check of the file could read the answer, it names the header first (`documentCsp`). |
| `the view of the file at documentUrl runs under a Content-Security-Policy-Report-Only header on the file's response, which would report the view's loads to its endpoint: serve the file without one (see docs/API.md#registering-the-element)` | Sealed mode, the policy check: a violation in the view's document had the disposition `report`: a `Content-Security-Policy-Report-Only` header on the file's response, whose endpoint receives the view's refusals. What it received before the build ended were the canaries' own reports, library strings only. Before the announcement nothing of the app was sent; a violation after it ends the build whenever it comes. Where the check of the file could read the answer, it names the header first (`documentCspReportOnly`). |
<!-- generated:end -->

Branch on `state` and the event, not on these texts. A reason names the problem, never a value: it is a fixed text
of the library's, and where the table shows `…`, the name of an error the element caught (letters and digits; never its
message, which can quote your config or be the guest's words), or the library's own note for an old mode name. It never
quotes your `entry`, your `mode` or anything a guest wrote, so a reason is the same whatever an app's bundle put in the
configuration. The one text that is not the library's is your own: `terminate(reason)` dispatches the reason you
passed. Show a reason with `textContent`, as any other string.

<a id="start-refusals"></a>**`start()`'s refusals.** What `start()` refuses is never a termination: it throws a
`TypeError`, nothing of the app is stored, and the element still has no app. For a value an option cannot take, the
message names the option and what it takes. For the options it refuses as a whole, the message is
`[Sandbox] start(): `, one of these texts, and a full stop:

<!-- generated:begin start-refusals -->
| Message | Cause |
| :--- | :--- |
| `unknown mode: not strict, sealed, cooperative or worker…` | `mode` is not `strict`, `sealed`, `cooperative` or `worker`. For `'iframe'` the reason goes on ` ('iframe' was renamed 'cooperative')`, and in a build without the network modes ([Builds](#builds)) it ends `; this build has sealed mode alone (WEB_SANDBOX_NETWORK_MODES=1 builds the others)`; otherwise nothing follows. |
| `strict, cooperative and worker mode, origins and fetchBridge are the network modes, which this build of the package does not have: build it with WEB_SANDBOX_NETWORK_MODES=1 (WEB_SANDBOX_NETWORK_MODES=1 bun run build:lib)` | The package was built without the network modes (the default: [Builds](#builds)), and the grants name `mode: 'strict'`, `'cooperative'` or `'worker'`, or `origins` or `fetchBridge` (with any value but `undefined`). Such a build has sealed mode alone; build the package with `WEB_SANDBOX_NETWORK_MODES=1` for the others. |
| `` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` `` | In a build with the network modes: `mode` is `'sealed'` or left out (sealed mode is the default), and the grants name `origins` or `fetchBridge` (with any value but `undefined`). |
| `` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'`, in a build with the network modes (WEB_SANDBOX_NETWORK_MODES=1) `` | `mode` is `'sealed'` or left out, and `scriptUnsafe` is `true`. Sealed mode's view and worker run under the served file's constant policy, its `<meta>`, which admits no string as code, so the option has nothing to turn on there; strict mode, which runs strings as code for testing, is one of the network modes ([Builds](#builds)). |
| `html is longer than 262144 characters, the most the view renders at once: render the rest from the entry` | Strict and sealed mode: the app's `html` is longer than `VIEW_RENDER_MAX_LENGTH` (262144) characters, the most one render takes (the initial view is one). It is refused before anything reads it. Render the rest from the entry, in renders of that size. |
| `links is refused: …` | The grant `links` breaks one of its rules, which the reason names after the colon: a list, of at most `MAX_LINKS` entries, each a string of at most 2048 characters that parses as a URL, has the scheme `https:`, has no user name or password and is equal to its own serialisation (`new URL(entry).href`), no two equal. Nothing of the list is kept. |
| `the configuration could not be used (…)` | An option's rule failed on its value with an error that is not one of start()'s own refusals (each of which says the option and what it takes); the error's name follows, as in `(RangeError)`. |
| `sealed mode's view is the served sealed-document.html, and this element was registered without documentUrl: pass it to defineWebSandbox() (see docs/API.md#registering-the-element)` | In a build with the network modes: `mode` is `'sealed'` or left out, and the element was registered without `documentUrl`. Sealed mode has no view but the served file; strict, cooperative and worker mode need none. |
<!-- generated:end -->

---

## Lifecycle

<!-- describes: lifecycle:states, lifecycle:transitions, api:SandboxState sig:204e729ea4b8 -->
| State | Meaning |
| :--- | :--- |
| `idle` | No app yet (`start()` not called), or not in the document (constructed, or removed while not terminated): no frame. An element with no app stays `idle` whatever is done to it. |
| `loading` | A frame was built; waiting for the guest to check in (without `allow-scripts`, for the frame to load; in strict and sealed mode, for the view to announce itself and then check in, and for its worker's start-up gates to hold); in sealed mode a page's first build first waits for the check of the served file, and builds no frame until it answers ([Registering the element](#registering-the-element)); at most `LOAD_TIMEOUT_MS` (host time), then `terminated`. |
| `ready` | The guest can be reached; `ready` was dispatched. In cooperative mode the guest document may still be loading. |
| `terminated` | Torn down by `terminate()`, a budget (watchdog, `workerExecutionTimeout`, the view's longest operation), an integrity check or a failed build; `terminated` was dispatched (a failed build's from a task of its own). It holds until `reset()`: removed, moved, inserted or adopted into another document, the element stays `terminated` and builds nothing. |

There is no `running` state: nothing reports that guest code is running or that it stopped.

| From | Action | To |
| :--- | :--- | :--- |
| `idle` with no app | inserted into the document, moved, `reset()`, `terminate()`, removed | `idle`: nothing is built and nothing is dispatched; a call is refused at once with `TERMINATED` |
| `idle` with its app | inserted into the document | `loading`, then `ready`, or `terminated` if the build is refused or fails, as for `reset()` below |
| any, with its app | `start()` or `reset()` while in the document | `loading`, then `ready`, or `terminated` if the build is refused or fails: one `terminated` per attempt, except for an attempt made from a `terminated` listener that ends with the very reason being dispatched (the same refusal again), which ends `terminated` without another event |
| `loading` or `ready` | removed from the document (a move is a removal, then an insertion, which builds the app again) | `idle`, no event |
| `terminated` | removed, moved, inserted into the document, adopted into another document | `terminated`: nothing is built and nothing is dispatched (a failed build's `terminated` still comes from its task); only `reset()` builds it again |
| any but `terminated`, with its app | `terminate()`, watchdog, `workerExecutionTimeout`, the view's longest operation, integrity check | `terminated` |

**The watchdog** (`watchdogTimeout`, opt-in) checks that the guest's event loop keeps answering. Where the frame shares the
host page's thread, a guest stuck in a loop freezes the page and no watchdog runs until it stops; the watchdog then only
guarantees that the host's own stall is never blamed on the guest. It is off by default because a guest doing long
synchronous work on purpose would be stopped too: an `entry` that loops forever spins its worker until `terminate()`
(the host page stays responsive) unless it is set. It checks liveness only; `terminate()` is how the host stops a guest
at will.

Every rebuild and teardown rejects pending calls with `TERMINATED`, aborts in-flight `sandboxFetch()` requests,
and resets the per-environment caps (log rate, violations). Listeners run synchronously; a listener that calls
`reset()` or `terminate()` is never undone by what the element was doing.

### `ready` and the startup gate

<!-- describes: lifecycle:states, limit:LOAD_TIMEOUT_MS, limit:MAX_INBOUND_IN_FLIGHT, reason:documentSilent sig:204efda4d83bc3e0 -->
`ready` means the guest's startup script checked in: the bootstrap, the first script of the guest document (cooperative
mode), announced its port; in worker mode the worker's frame announced it once its worker runs; in strict and sealed
mode the view's bootstrap announced itself to the host page with the version its document states and its start-up
gates' verdicts, the host page posted it its ports (only to the window that is the first frame of the element's frame,
and only when the version is this library's and every gate held), the view posted its check-in on the port only it
holds, and the guest's worker reported that its own gates held, before the entry ran (design 03,
[the start-up order](design/03-served-document.md#the-start-up-order)). It does not wait for the guest's images or its own scripts, so `LOAD_TIMEOUT_MS`
bounds only that check-in; a page with slow images, or one that never finishes its document, is `ready`. A frame
that loaded but whose startup script never checked in was refused by the host page's policy, and the reason says so. In
sealed mode a view that never announced itself, or a frame of `documentUrl` that holds no frame, ends with "the document
at documentUrl did not answer", whose text lists what looks alike from outside the frame.
The exception is a cooperative frame without `allow-scripts`: no script runs in it, so `ready` comes with the frame's load,
and no guest script has run.

A plugin or guest whose own initialisation outlives `ready` (an `async` setup, a module that awaits) should say when it
is done: expose a method once it is (`bridge.expose('ready', () => true)` in the guest) and have the host retry
`callWithTimeout()` on `UNKNOWN_METHOD`, or call a host method the host exposed for that purpose
(`bridge.call('pluginReady')`).

In cooperative mode the guest document can still be loading at `ready`. Calls and `execute()` code that arrive while it is
being parsed wait in the guest, in one queue in the order they were sent, until it is parsed: `DOMContentLoaded` has
fired (classic, deferred and module scripts have run) or it has loaded. So a method a guest script exposes is there
when a call reaches it. Not covered: methods exposed from `async` scripts, after an `await`, or in a `load` handler
(a call that arrives first is `UNKNOWN_METHOD`). At most `MAX_INBOUND_IN_FLIGHT` calls and executions wait: past
that a call rejects with `BUSY` and an `execute()` is dropped with an error line. A guest that never finishes parsing
(`document.open()` without `close()`) stays `ready` and alive; the calls it is sent time out (`TIMEOUT`). Guest code
cannot open the gate early.

| Kept across a rebuild | Not kept |
| :--- | :--- |
| The app: its host methods, its files (committed writes included), its options; the `autoResize` height (until the new guest reports) | The guest's realm and exposed methods, pending calls, queued `execute()` code, in-flight requests, uncommitted guest writes |

A termination keeps the guest's pending writes until the next build; removing the element discards them
([how long pending writes live](#guest-writes-lifetime)).

[ADR-003](ADR-003-lifecycle-and-liveness.md)

---

## Refusal codes

Every refusal is a plain `Error` with an own string `code`. Branch on the code, never on the message.

### Calls: `RpcErrorCode`

<!-- describes: codes:rpc, api:RpcErrorCode, api:RpcError sig:7d56768c657b -->
From `call()`, `callWithTimeout()` and, in the guest, `bridge.call()` / `bridge.callWithTimeout()`.

| Code | Set by | Meaning | Retry? |
| :--- | :--- | :--- | :--- |
| `TIMEOUT` | local | No answer within the call's timeout. | yes |
| `TERMINATED` | local | The environment was reset, terminated or removed. | after the next `ready` |
| `ARGS_NOT_TRANSFERABLE` | local, reported | The arguments cannot be structured-cloned, measure more than `RPC_MAX_BYTES`, or hold a value the measure does not know (the message names it; see [`call()`](#callmethod-args)); nothing was sent. Reported by the other side for a call that arrived so: the method did not run. Guest calls only: the call is heavier than [`callLimits`](#calllimits)`.maxBytesPerSecond`, so no window could ever carry it. | no |
| `SEND_FAILED` | local | The transport threw while sending. | no |
| `INVALID_CALL` | local | The method name is not a string, or is longer than 256 characters. | no |
| `UNKNOWN_METHOD` | reported | No method of that name is exposed on the other side; built-in names such as `toString` or `__proto__` are not methods, so they land here too. | no |
| `HANDLER_ERROR` | reported | The handler threw or rejected; the message is its text, at most 65536 characters. A host method's text is the message of a plain `Error` or a thrown string; an error of the library's that it let through is its code and the library's fixed text for that code; any other throw is `the method failed (<name>)` (see [App to host](#app-to-host)). | depends on the handler |
| `RESULT_NOT_TRANSFERABLE` | reported | The handler's result cannot be structured-cloned (the library's text, never the clone's error), measures more than `RPC_MAX_BYTES`, or holds a value the measure does not know (as above). | no |
| `BUSY` | reported | The other side already runs `MAX_INBOUND_IN_FLIGHT` of your calls, or 64 MiB of their arguments; the method did not run. Guest calls only: the guest made more calls in the last second than [`callLimits`](#calllimits) allows (by default 1000 calls, or 64 MiB of calls); the guest's `bridge` refuses such a call before sending it, and the element answers one that arrives anyway. | yes |

**Local** codes are set by the side that made the call, from its own state; the other side can never produce
`TIMEOUT`, `TERMINATED`, `SEND_FAILED` or `INVALID_CALL`. **Reported** codes come from the other side, and their
message is its text (at most 65536 characters); any other code the other side claims reads as `HANDLER_ERROR`.
`ARGS_NOT_TRANSFERABLE` is both: the side that made the call refuses such arguments before sending them, and the other
side answers it for arguments that arrive anyway. The guest's `bridge` also refuses with `BUSY` itself, for the
element's per-second budget, so that a call past it never crosses. `state === 'terminated'`
is a second, authoritative signal next to `TERMINATED`: the element sets both from its own state, so the guest can
produce neither. [ADR-002](ADR-002-host-guest-broker.md)

### `sandboxFetch()`: `FetchErrorCode`

<!-- describes: codes:fetch, api:FetchErrorCode sig:7e100e79 -->
Set only by the host (`FETCH_ERROR_CODES`):

| Code | Meaning | Retry? |
| :--- | :--- | :--- |
| `FETCH_NOT_ALLOWED` | Refused before any request: URL, origin, method, a header or the body (also: the bridge is off). | no |
| `FETCH_BUSY` | Refused before any request: `maxConcurrent` requests are in flight. | yes |
| `FETCH_REDIRECT` | The response was a redirect, which is never followed. | no |
| `FETCH_TOO_LARGE` | The request or response body exceeds `maxBytes`. | no |
| `FETCH_TIMEOUT` | No whole response within `timeoutMs`. | yes |
| `FETCH_FAILED` | Network error, CORS (the target sees `Origin: null`), the bridge's frame could not start, or the environment was torn down. | yes |

HTTP error statuses resolve, as with `fetch`. `sandboxFetch()` can also reject with a call code (for example
`TIMEOUT`, as a backstop 5 s after `timeoutMs`), and with a `TypeError` for a body it cannot send. A refusal's message is
its code and the library's fixed text for it (`FETCH_NOT_ALLOWED: …`), the same for every request refused with that code:
why this one was refused is the `fetch` record's `reason`, and the host page's console.

### Files: `FileErrorCode` and `NOT_FOUND`

<!-- describes: codes:files, api:FileErrorCode, api:FileError sig:43e68c1b813b -->
| Code | Where | Meaning |
| :--- | :--- | :--- |
| `INVALID_PATH` | `start()`, `commitGuestWrites()`, guest `write()` / `remove()` | A path is not valid (the element's message names the rule it breaks), or a list of paths is not an array. |
| `INVALID_FILE` | `start()`, guest `write()` | The app's files are not an object, or an entry is not a string, a `Uint8Array` or `{ content, type }` with a valid MIME type (in the guest: content that is not a string, `Blob`, `ArrayBuffer` or typed array, a `{ content, type }` included, since a guest write's type is its path's). |
| `FILES_QUOTA_EXCEEDED` | `start()`, `commitGuestWrites()`, guest `write()` | The files would exceed `MAX_FILES` files or `MAX_TOTAL_BYTES` (in sealed mode by the bytes given, which the host page counts without reading a file; in the network modes a rewritten JavaScript or CSS file counts what its rewrite adds; a guest write counts the files with every pending change applied). Sealed mode's view holds the files as it rewrites them to `MAX_REWRITTEN_BYTES`, and a build past it ends with `viewFilesTooLarge` ([`terminated` reasons](#terminated-reasons)). |
| `FILES_NOT_ALLOWED` | `commitGuestWrites()`, guest `write()` / `remove()` | An opt-in is missing: `guestWrites` is off, or a non-inert file is committed without `{ code: true }`. |
| `FILES_BUSY` | guest `write()` / `remove()` | Past `GUEST_WRITES_PER_SECOND` requests or `GUEST_WRITE_BYTES_PER_SECOND` bytes in any one-second window; nothing was recorded. Retryable. |
| `NOT_FOUND` | guest `sandboxFiles` | Any lookup of a path that is not there, exactly as written (message `no such file`); a `remove()` of a path that is in neither the files nor the guest's writes. Also `url()` of a file that is there and has no URL, with a message of its own (`this file has no URL (read() and text() work)`): a path the guest wrote, and in strict mode's worker a type the view does not show. |

In the guest, the codes other than `NOT_FOUND` come from the element through the broker, so `write()` and
`remove()` can also reject with a [call code](#calls-rpcerrorcode) such as `BUSY` or `TERMINATED`. Their message is the
code and the library's fixed text for it (`INVALID_PATH: …`); the element's own message, which names the path, goes to the
host page's console, and a path the guest chose is in it ([Guest text in your console](#guest-text-in-the-console)).

---

## Files

<!-- describes: api:SandboxApp, api:SandboxFiles, codes:files, limit:MAX_TOTAL_BYTES, limit:MAX_FILES, limit:MAX_PATH_LENGTH, load-kinds sig:199230aa43e6c4c84d75d6567a66 -->
<a id="files"></a>The app's files go to `start()` with it (`SandboxApp.files`); the guest reads them through the global
[`sandboxFiles`](#sandboxfiles), and its markup and styles name them by path. How the guest names a file, and what is
the network build's alone, is here; why it is built this way is [ADR-004](ADR-004-files-as-blob-urls.md).

```js
const files = {
    'main.js': 'sandboxFiles.text("data.json").then(JSON.parse);',  // the entry
    'data.json': '{ "answer": 42 }',
    'logo.png': pngBytes,                                            // a Uint8Array
    'notes': { content: 'plain text', type: 'text/plain' },          // an explicit type
    'css/site.css': '@import "base.css"; body { background: url(../logo.png); }',  // stylesheets too
    'css/base.css': 'p { margin: 0; }',
};
sandbox.start({ entry: 'main.js', files });
```

- **The entry.** `entry` names a JavaScript file of the app's that the worker runs first, as a classic script in a function
  scope of its own: its top-level declarations stay local (assign `globalThis.x` to share) and `this` is the global object.
- **Files belong to the app.** They are validated as one batch and copied when `start()` is called, and survive
  `reset()`, `terminate()` and removal. Each new environment gets a snapshot of them; a running guest never changes
  them. They change only by the app's own writes you commit ([Guest writes](#guest-writes)), which reach the guest at
  the next build.
- **Host API.** The app's `files` (a string is stored as UTF-8, a `Uint8Array` is copied); `listFiles()` returns
  `{ path, type, size }`. `fileschanged` fires with `{ paths }` when a commit changed something.
- **Guest API.** `sandboxFiles.list()`, `url(path)`, `read(path)` (a `Uint8Array`) and `text(path)`. It always exists:
  with no files, `list()` is empty and every lookup fails with `NOT_FOUND`. In worker mode (**network build**) the
  worker has its own.
- **Paths** are relative, like `src/main.js`: letters, digits and `._~!$&'()*+,;=@-`, separated by single slashes, at
  most the path length of [Limits](#limits), no `.` or `..` segments. They are checked, never rewritten.
- **Lookups are exact.** Anything other than a registered path (`../x`, `/x`, `%2e%2e/x`, another sandbox's path)
  fails with `code: 'NOT_FOUND'`, the same as a missing file.
- **Refusals** throw an `Error` with a `code` and change nothing: `INVALID_PATH`, `INVALID_FILE`, or
  `FILES_QUOTA_EXCEEDED` past `MAX_TOTAL_BYTES` in total or `MAX_FILES` files ([Limits](#limits)).
- **Types** come from the extension (`.js` is `text/javascript`, `.css` is `text/css`, …; unknown is
  `application/octet-stream`). The policy gains `blob:` only for the kinds of load the registered types are for
  (`.js` scripts, `.css` styles, `image/*` images, …; every file for `connect`).
- **A reference names a file only for the kind of load its type is for**: `<script src>` and `modulepreload` only
  JavaScript, a stylesheet `<link>` and `@import` only `text/css`, images (`img`, `srcset`, `poster`, icons, CSS
  `url()`) only `image/*`, `@font-face` only `font/*`, media only `audio/*` and `video/*`, `<track>` only `text/vtt`.
  Anything else stays as written, with a warning. This holds for files you register too: `x.js` registered as
  `text/plain` is a text file, never a script.
- **In strict and sealed mode** the view names files by path in `src`, `href` and `poster` of the markup it renders.
  `srcset`, a `<style>`, a `style=""` attribute and `set({ css })` name no file by path: they keep only a URL the view
  minted ([the URL rule](#the-url-rule)), and `srcset` in strict mode an origin `origins` lists.
- **Stylesheets name files by `url()` and `@import`** in a registered `.css` file, relative to that file
  (`url(../img/bg.svg)`, `@import "base.css"`, `@font-face` `src`, `image-set()`). In cooperative mode (**network
  build**) inline `<style>` and `style=""` do too, relative to the page, and `srcset` on `<img>` and `<source>` works
  per candidate ([below](#files-network-build)). A CSS tokenizer finds the references (comments, strings like `content: "x.png"`, `format()` and `local()` are left alone): in sealed mode the
  view, when it builds, so the host page reads no stylesheet. The guest writes its own `blob:` URLs in, each stylesheet
  after the files it names. `read()` and `text()` return the stylesheet as you registered it; `url()` serves the
  rewritten one. In sealed mode the cap counts the bytes you give, and the files as the view rewrites them are held to
  the same total (past it the build ends with its reason).
- **CSS: what does not work** (fails closed, left as written): a query or fragment (`url(bg.svg?v=2)`), an unregistered
  path, and references that lie on a cycle (`a.css` imports `b.css` which imports `a.css`, or a sheet that imports
  itself), which get one warning; the sheets' other rules and references still apply. URLs that only exist at run time
  (`url(var(--x))`, styles set from script), `imagesrcset`, SVG `<style>`, at-rule preludes other than `@import`, and a
  stylesheet that is not UTF-8 (delivered unchanged, with a warning).
- **Not yet**: references inside `<template>`. Use `sandboxFiles.url()` for those, and for anything built at run time.

### Network build: markup references and the module graph

<a id="files-network-build"></a>**Network build.** Cooperative mode (when the bootstrap runs: with `allow-scripts`) names files from the guest's markup
and modules, and the network modes' host rewrites a stylesheet when you register the file. Sealed mode rewrites no
module (none is imported there).

```js
const html = `
    <script type="module" src="app.js"></script>             <!-- markup names files by path -->
    <link rel="stylesheet" href="css/site.css">
    <img src="logo.png" srcset="logo.png 1x">`;
sandbox.start({ html, files }, { mode: 'cooperative', capabilities: ['allow-scripts'] });
```

- **Markup references just work**: `<script src>` (classic or module), stylesheet, icon and preload `<link href>`, and
  `src` of `img`, `source`, `video`, `audio`, `track` plus `video[poster]`, each candidate of `srcset` on `<img>` and
  `<source>`, and `url()` and `@import` in inline `<style>` and `style=""`, when the URL resolves to a registered
  path: `app.js`, `./app.js`, `/app.js`, `img/logo.svg`. Scripts keep their order (`defer`, `async`, modules and
  `document.currentScript` behave as if served). Anything else (an unregistered path, another case, a query or
  fragment such as `logo.svg?v=2`) stays as written and fails closed: it loads nothing and sends no request. The
  matched attribute reads as the `blob:` URL.
- **Modules import each other by relative path** (same conditions): `import { a } from './lib/a.js'`, `'../x.js'`,
  `'/x.js'`, `export * from …`, and `import('./lazy.js')` with a string literal, from a registered module or an inline
  `<script type="module">`. The host rewrites those specifiers to `https://vfs.invalid/<path>` when you register the
  file, and the guest gets one import map from those URLs to its `blob:` URLs, so a module is evaluated once however
  it is reached. `read()` and `text()` return the file as you registered it; `url()` serves the rewritten module. A
  guest `<script type="importmap">` is merged into that one map (entries for `https://vfs.invalid/` are ignored), so
  it works the same in every engine.
- **Modules: what does not work** (fails closed): `import()` of a computed string, `new URL('./x', import.meta.url)`
  (`import.meta.url` is a `blob:` URL; use `sandboxFiles.url()`), module workers, and module graphs in worker mode (no
  import map there). A relative import of an unregistered file is refused by the policy. A file the lexer cannot
  parse is delivered unchanged, with a warning. A rewritten JavaScript file counts its registered bytes plus what the
  rewrite adds against the total cap.
- **Stylesheets, in the network modes**: the host finds the references with the same tokenizer when you register the
  file, and each reference that could name a file counts its path plus 72 bytes against the total cap.

---

## Guest globals

<!-- describes: worker-globals sig:0b1e -->
What guest code can use, by mode. Everything here is installed by the library's bootstrap before any guest code
runs; in cooperative mode that needs `allow-scripts` (the policy always admits it).

| Global | sealed (default) | strict (worker) | cooperative | worker |
| :--- | :--- | :--- | :--- | :--- |
| `bridge` | ✓ | ✓ | ✓ | ✓ |
| `sandboxFiles` | ✓ | ✓ | ✓ | ✓ |
| `sandboxFetch` | ✓ (always refused: `FETCH_NOT_ALLOWED`, sealed mode has no network) | ✓ (refused without `fetchBridge`) | ✓ (refused without `fetchBridge`) | ✓ (refused without `fetchBridge`) |
| `sandboxView` | ✓ | ✓ | — | — |
| `console` | the relayed methods only ([`sandbox-log`](#sandbox-log--sandboxlog)): the library's object, in place of the browser's | the relayed methods only | the document's own, every method that logs relayed | the relayed methods only |

Sealed mode is strict mode's view and worker with no network, so what is said below of strict mode's worker and view holds
in sealed mode too, except the request makers: a sealed worker has no `fetch`, `XMLHttpRequest` or `WebSocket` (nor the two
`XMLHttpRequest` helper interfaces), so `typeof fetch === 'undefined'` there ([the request gate](#the-request-gate)).

Removed before guest code runs: `RTCPeerConnection` (and prefixed variants) in every mode. In strict, sealed and worker mode
also `WebAssembly` unless `scriptUnsafe` (WebKit compiles it without `'wasm-unsafe-eval'` but refuses to instantiate it, so
nothing runs there either; deleting it keeps WebKit's compiler away from guest bytes, [research 24](research/24_sealed_mode/README.md);
cooperative mode keeps it, a frozen limit), and in strict and sealed mode `URL.createObjectURL`. In strict and sealed mode the view document
runs no guest code at all, and acts only on trusted events: a synthetic event is never forwarded to `sandboxView.on`.

**One agent** (strict, sealed and worker mode): the guest's worker has no `Worker`, `SharedWorker` or `postMessage` of
its own, and no `crossOriginIsolated` or `SharedArrayBuffer`, so its code runs in that one worker. WebKit makes a `blob:`
worker read as cross-origin isolated under its document's `Cross-Origin-Embedder-Policy: require-corp` alone (sealed
mode: the served file's; strict and worker mode: your page's), while your page does not; without those names a sealed
guest reads the same on every engine, and has no shared memory at all (it has no `WebAssembly` either). `Atomics` stays,
for plain typed arrays. With `scriptUnsafe` a guest can make shared memory (WebAssembly's), and on WebKit under that header it can
learn that you send it, by posting the memory on a channel of its own; no call, result, log line or write carries shared
memory out of the worker, on any engine. Cooperative mode keeps `Worker`: under that header on WebKit, the workers its
guest document starts read as isolated and can share memory with one another.

<a id="warning-cooperative-shared-memory"></a>**Warning: in cooperative mode on WebKit, under your page's `Cross-Origin-Embedder-Policy: require-corp`, a Spectre-style read of your page's process is a remote possibility.** Two
workers of the same guest share memory, so the guest can build a clock far finer than the 1 ms timer WebKit gives it
(one worker counts while another reads the count). A clock that fine is the tool of Spectre-style attacks, which time
the CPU's cache to read memory of the same process, and WebKit runs the guest's frame in your page's process. Reading
your page's memory this way is a remote possibility, not a demonstrated attack, and it needs all three conditions.
The case that remains is a page that sends `require-corp` and is not cross-origin isolated: a top-level page without
COOP, or a frame of a page that is not isolated. Such a page and the guest's document read not isolated and have no
`SharedArrayBuffer`, so cooperative mode runs, and only the workers the guest's document starts get the shared memory.
A page that has what isolation unlocks runs no sandbox at all, in any mode: an isolated page, and a cross-site frame
that sends `require-corp` inside an isolated page, which on WebKit reads `crossOriginIsolated` false yet has
`SharedArrayBuffer` and the isolated clock (the build ends with the isolation reason; see
[Host page policy](#host-page-policy)). Where WebKit users matter and the content is not your own, do not combine
cooperative mode with `require-corp`: use sealed or strict mode, whose guest runs in one agent and has no shared memory
to build such a clock (above). Different sandboxes on your page never share memory with each other: each guest's opaque
origin is an agent cluster of its own.

**The same on every engine, whatever your page's URL** (strict and sealed mode's worker): a worker is a secure context
when its page's top-level URL is `https:` or a loopback host, and on Firefox and WebKit the guest's worker follows your
page, which would tell the guest which kind of URL your page has and give it a different API on each engine. So it keeps
nothing only a secure context has (`SECURE_CONTEXT_ONLY`): no `SubtleCrypto` and `CryptoKey` (no `crypto.subtle`), no
`crypto.randomUUID()`, no Web Locks (`navigator.locks`, `LockManager`, `Lock`), no WebCodecs coders (`AudioDecoder`,
`AudioEncoder`, `VideoDecoder`, `VideoEncoder`) or image decoder (`ImageDecoder`, `ImageTrack`, `ImageTrackList`), no
server timing (`PerformanceServerTiming`, `serverTiming`), no `navigator.deviceMemory` or `navigator.gpu`; and
`isSecureContext` reads `false`. That is what Chromium's sealed worker has on every page, so no app could count on any of
them. `crypto.getRandomValues()`, `AudioData`, `VideoFrame` and the encoded chunks stay. An app that needs a hash, a key
or a codec calls a host method of the grants, which runs with your page's own APIs. Worker mode keeps them where
the engine offers them.

**No string runs as code** in strict and sealed mode's worker (unless `scriptUnsafe`, which sealed mode refuses): before the
entry runs, `eval`, `Function`, the constructor of every function kind (async, generator, async generator) and
`setTimeout` and `setInterval` given a handler that is not a function throw an `EvalError` of the library's
(`[Sandbox] a string does not run as code in the sandbox …`) and never hand the string to the browser, so the policy the
worker inherits (strict mode's: your page's; sealed mode's: the served file's, with any header on it) is never asked and
reports nothing. A timer given a function works as always. An
entry that holds an import expression (`import()`, or a phase of one: `import.source()`, `import.defer()`) is refused
with the reason `entryImport`: in strict mode by the build, before any frame exists; in sealed mode by the worker's
prelude, after its scope check and before the entry runs, which ends the build before it is `ready`
([design 03](design/03-served-document.md#a-thinner-host)). In every worker, a `securitypolicyviolation` the browser
still raises is relayed to the element's `violation` event and stopped there: no listener of the guest's receives it, and
the fields of `SecurityPolicyViolationEvent` read empty to guest code. Measured figures (examples, 2026-11-07, Playwright
1.58.1's engines on a shared 4-core VM under load): the refusal adds 0.2 ms to the worker's start on Chromium and under
1 ms on Firefox and WebKit (their worker clock counts whole milliseconds). The scan of the entry for an import
expression runs on the host page's thread in strict mode, and in the worker in sealed mode; it is linear in the entry,
whatever its text: a search for the word, and,
once the text holds an `import` that is not part of a longer name, one pass of it from the end that reads every
character a fixed number of times (`test/unit/host-passes-scaling.test.ts` times its worst shapes). Measured (example,
2026-11-07, Node 22's V8 on the same VM): under 1 ms for an entry of the whole 8 MiB file quota without the word,
86 ms with it in a comment, and 141–235 ms for 8 MiB of the worst shapes (a run of `import//`, an unclosed
`import/*`, lines of `//import`). Sealed mode's worker runs the same text (example, 2026-11-28, Chromium 158 in a page on
the same VM: 710 ms for 8 MiB of `import//`, best of 7), and the host page's `start()` of that entry took 15 ms where it
took 795 ms with the scan ([design 03](design/03-served-document.md#a-thinner-host)).

**The worker's globals are an allowlist** (worker, strict and sealed mode): before anything else runs in it, the worker keeps
only the names listed in `src/lib/worker-globals.ts` (`WORKER_GLOBALS`, and `WORKER_NAVIGATOR_MEMBERS` for
`navigator`) and deletes every other one, so a platform API that is not listed is absent. The listed globals that can
make a request are `fetch`, `XMLHttpRequest` and `WebSocket` (`connect-src`), which are the library's
[request gate](#the-request-gate) in strict, cooperative and worker mode (in strict mode `WebSocket` is kept as a name but refuses every
socket: [no `WebSocket`](#strict-no-websocket)), and in worker mode `importScripts` (`script-src`). **Sealed mode's worker
has none of the three**, nor `XMLHttpRequestEventTarget` and `XMLHttpRequestUpload` (`SEALED_WORKER_GLOBALS`: strict mode's list
without `NETWORK_WORKER_GLOBALS`): sealed mode has no network, so the names are absent (`typeof fetch === 'undefined'`), not
refusing functions, and no code that could reach the network is in the sealed worker's source. Strict mode's worker
has no `importScripts`: its policy's `script-src` is the view's hash, so it could never load anything, and nothing only a
secure context has ([Guest globals](#guest-globals): no `crypto.subtle`, Web Locks or WebCodecs coders, in any engine). Kept: the language's built-ins, timers, events, `MessageChannel` within the worker,
encoding, streams, `crypto` (`getRandomValues()`), `Blob`, `File`, `URL`, `OffscreenCanvas` with 2D and WebGL, WebCodecs' frames and chunks (worker mode: its coders, where the engine offers them),
`performance`, `scheduler`, `BroadcastChannel`, and `indexedDB`, which is present but stores nothing: in the sandbox's opaque
origin `indexedDB.open()` rejects with a `SecurityError` on all three engines (measured on 2026-11-14 on Chromium 159, Firefox 159 and
WebKit 27.2). Absent: `EventSource`, `WebTransport`, `WebSocketStream`, `FontFace`
and `fonts`, `caches`, `Notification`, `Worker` and `SharedWorker` (no nested workers), the Service Worker, Push, RTC,
MediaSource and Reporting interfaces, `navigator.serviceWorker` and `navigator.connection`; `navigator.permissions`,
`Permissions` and `PermissionStatus`, `navigator.storage` and `StorageManager`, which an engine can answer from your
page's own record (WebKit answered the worker's permission queries with the grants of your page's origin; Firefox's
`navigator.storage.estimate()` ended the caller's task); and the worker's own
`postMessage`, `onmessage` and `onmessageerror`: the library's port, with its budgets, is the only way from the worker
to its parent (worker mode's frame, strict mode's view). Its uncaught errors and unhandled rejections leave it the same
way, as [`sandbox-log`](#sandbox-log--sandboxlog) lines, within their budget. Every surface of the worker and its parent
document by which guest activity can make work on your page's thread is listed, with its bound, in
`src/lib/egress.ts`.

### `bridge`

| Member | Signature | Description |
| :--- | :--- | :--- |
| `expose` | `(name: string, fn: (...args) => unknown) => void` | Publishes a guest method the host calls with `sandbox.call(name, ...)`. Last registration wins; `sandbox:` names, and names longer than 256 characters, are ignored: nothing is published, and nothing is logged. |
| `call` | `(method: string, ...args) => Promise<unknown>` | Calls a host method of the grants (`start()`'s `methods`). 30 s timeout. At most [`callLimits`](#calllimits) calls in any one second (by default 1000 calls and 64 MiB), per environment: past that a call is refused with `BUSY` and not sent. |
| `callWithTimeout` | `(timeoutMs: number, method: string, ...args) => Promise<unknown>` | With a timeout for this call; `0` disables it. |

The object has more keys than these three (it is the broker's own; S108 is open to remove them): only these are documented, and
a guest that calls another one can post answers the host never asked for, outside the budgets of the [Budgets](#budgets) table.

Usable at once: calls and exposes made before the channel is connected are buffered. Rejections carry the
[`RpcErrorCode`](#calls-rpcerrorcode)s. Guest methods belong to one environment and are gone after a rebuild.

### `sandboxFiles`

<!-- describes: api:SandboxFiles sig:30aa -->
| Member | Signature | Description |
| :--- | :--- | :--- |
| `list` | `() => string[]` | The registered paths, sorted. |
| `url` | `(path: string) => string` | The file's `blob:` URL, minted in the guest's own realm. Throws `NOT_FOUND`: `no such file` for a path that is not there, and `this file has no URL` for a file that is there and has none. In strict mode's worker, only for the types the view shows (below); any other file is `read()` and `text()` only. |
| `read` | `(path: string) => Promise<Uint8Array>` | The bytes as registered, a fresh copy per call. Rejects `NOT_FOUND`. |
| `text` | `(path: string) => Promise<string>` | The content decoded as UTF-8. Rejects `NOT_FOUND`. |
| `write` | `(path: string, entry) => Promise<void>` | Asks the element to record a write ([`guestWrites`](#configuration)). `entry`: the content, a string (as UTF-8), `Blob` (its bytes), `ArrayBuffer` or typed array; copied when called. The type is the library's for the path's extension, or `application/octet-stream` (a `Blob`'s own type is not read), and anything else, a `{ content, type }` included, is refused `INVALID_FILE`. Rejects with a [files code](#files-fileerrorcode-and-not_found). |
| `remove` | `(path: string) => Promise<void>` | Asks the element to record a removal. Rejects `NOT_FOUND` for a path in neither the files nor the guest's writes. |

Always present: with no files, `list()` is empty and every lookup fails. Lookups are exact (`../x`, `/x` and
`%2e%2e/x` are not found). `url()` serves the rewritten form of a module or stylesheet; `read()` and `text()`
return what you registered. [ADR-004](ADR-004-files-as-blob-urls.md)

### Guest writes

<!-- describes: api:GuestWrite, api:GuestBytes, api:GUEST_IMAGE_TYPES sig:3747d6fbb144 -->
With `guestWrites: true`, `sandboxFiles.write()` and `remove()` change the guest's own view once the element
has accepted them: `list()`, `read()` and `text()` show them, `url()` of a written path is `NOT_FOUND` with the message
`this file has no URL` (the guest gets no URL for anything it wrote). A write is a path and bytes, never a type: its type
is the one the library's table has for the path's extension, or `application/octet-stream` for one it does not know, so a
write to `evil.html` is `text/html` whatever the app would have claimed, and a write that carries a type of its own is
refused `INVALID_FILE`. The element checks each request as `start()` checks the app's files (path, content, the
quota with every pending change applied, by the files' count and bytes; in the network modes what the rewrites of a
JavaScript or CSS file add is counted at the commit) and at most `GUEST_WRITES_PER_SECOND` requests and
`GUEST_WRITE_BYTES_PER_SECOND` bytes in any one-second window; a refused request changes nothing on either side. In
sealed mode the commit counts the bytes given too, so a write that the request's check took commits, and what its
stylesheet's references add is the next build's view's to bound (`MAX_REWRITTEN_BYTES`; past it that build ends with
`viewFilesTooLarge`). In the network modes a write that fits by its bytes but not with what its rewrites add (a
stylesheet of many `url()` references) is recorded and listed, and every commit that holds it is refused with
`FILES_QUOTA_EXCEEDED` and changes nothing: the refusal is how you tell, and the other values commit without it. Nothing the
guest writes reaches the files, a policy or another environment until the host calls
[`commitGuestWrites()`](#commitguestwriteswrites-options) with the values
[`listGuestWrites()`](#listguestwrites) returned; it is listed there and announced by `fileswritten`. Each recorded
request is a change of its own: a value commits only while its change is the one pending at its path, so a later write
there (the same bytes included), a commit or a build leaves the value stale. Without `guestWrites`, both methods
reject with `FILES_NOT_ALLOWED`, and so does the element for any request that reaches it. Treat written
content as the guest's data (`content.text()` is the guest's text), and so its path, which also chose its type: show them with `textContent`, never in an HTML, URL, template or `console`
format-string sink (a valid path can hold `'`, `(`, `)`, `;`, `=`, `&`, `!`, `$`, `*`, `+`, `,` and `@`, so one written into a
single-quoted attribute can end it and add one). [ADR-004](ADR-004-files-as-blob-urls.md)

<a id="guest-writes-lifetime"></a>**How long pending writes live.** Each build (`start()`, `reset()`, an insertion)
makes a new, empty overlay and discards the last one's pending writes. Only `terminate()` (and so a budget that
ends the sandbox) keeps them: they stay listable and committable until the next build, and the element's removal
discards them. This is the one statement of the rule; the other passages link here.

**The bytes are the guest's too, and a URL made of them is a document of your origin.** A write's `content` is a
`GuestBytes`, with a named way out for each need, so that the type of a `Blob` made of the guest's bytes and the name of a
file saved from them are the library's:

- `content.image()` answers a `Blob` only for bytes that begin with the signature of one of `GUEST_IMAGE_TYPES` (PNG,
  JPEG, GIF, WebP, AVIF), typed as that image whatever the path says, and `null` for anything else: never SVG, never HTML,
  and `null` for HTML written to `x.png`. Bytes that hold markup or script after an image signature are still typed as
  the image, which a browser only decodes. Put its URL in an `<img>` only.
- `content.save()` has the browser save the bytes as an `application/octet-stream` blob, which no engine renders, under
  a name the library chose: the last segment of the path when its extension is an inert type (the types that commit
  without `{ code: true }`, below), otherwise that segment with `.download` added, so `invoice.pdf.exe` is saved as
  `invoice.pdf.exe.download` and `report.html` as `report.html.download`, files that nothing opens by a double click.
  You name nothing: Chromium and WebKit save a `File` under the link's `download` attribute, not under the `File`'s own
  name, so a name handed to you would be yours to copy, and the natural copy is the guest's path. Nothing navigates; the
  library revokes the blob's URL. Whether the browser asks the user first, or blocks repeated downloads, is the browser's.
- `content.bytes()` is the raw way out, a fresh copy each call. `new Blob([content.bytes()], { type: write.type })`, or a
  `Blob` with no type (Firefox sniffs a typeless blob), is a page of **your** origin when its object URL is opened: an
  SVG or HTML file there runs script with your page's storage and cookies. That step is yours to avoid; never open such
  a URL with `target="_blank"`, an `<iframe>`, an `<object>` or `location`. `content` has methods, so a write cannot be
  structured-cloned or posted as it is (`DataCloneError`); post `content.bytes()`.

Bytes a method returns to `call()` are a `Uint8Array` or an `ArrayBuffer` of the guest's, with none of these steps: the
same rule holds for them. Show an image the app made inside the sandbox view (`render('<img src="path">')`), or in your
page with `image()`; the [recipe](#images-the-app-makes) shows both ways out.

**A committed write's type and its name agree; the name is the guest's.** `commitGuestWrites()` checks the type a file
will be loaded as, which is the type its path's extension has: `evil.html` is `text/html` and needs `{ code: true }`, and
only the extensions of inert types (images, fonts, audio, video, plain text, JSON, CSS) commit without it. The guest still
chooses the name, and so the type. A download in the browser is `content.save()`, which names the file itself. If you
store or serve the bytes anywhere else (an export, a server's response), choose the name and the type yourself, and
send `X-Content-Type-Options: nosniff` and `Content-Disposition: attachment`.

In strict mode the view shows the raster images the guest writes: a write whose type is `image/png`, `image/jpeg`,
`image/gif`, `image/webp` or `image/avif` (as the files would give it, never SVG) can be named by path in `img`,
`poster` or an icon link of the next render, with no rebuild. The element sends the view the bytes it recorded, the
view makes its own URL from them, and the image is only decoded; `write()` resolves once the view has it. A later
write to the path replaces the image; a removal, or a write of any other type, leaves the path naming nothing in the
view (a registered file the guest replaced or removed included). The view
shows what the guest's own `sandboxFiles` holds, whatever the pending list says. A rebuild starts from the registered
files again.

`fileswritten` names a path exactly when a request changed what `listGuestWrites()` shows there. A removal of a path
the guest wrote and the files do not hold withdraws the write: the path leaves the list, and `fileswritten` names it
with nothing listed there. A removal of a path the guest already removed, its committed removal included, changes nothing listed (there is
nothing left to remove) and is announced nowhere. Writing the same bytes and type again
changes nothing listed and is not announced, yet it is a new pending change: a value listed before it is stale, and a
commit with it answers `false`.

The element records a change before it announces it, and `listGuestWrites()` is the truth; the guest's view
changes only when the element's answer arrives. They disagree by design in two cases: a `fileswritten` listener
that calls `terminate()` (the change stays listed and committable, and the environment that asked is gone before
any answer), and a listener that blocks longer than the guest's call timeout, 30 s (the guest's `write()` rejects
with `TIMEOUT`, and the change is listed all the same). A listener's `reset()` discards the change with the rest.

### `sandboxFetch`

`sandboxFetch(url: string, init?: { method?, headers?, body? }): Promise<Response>` — asks the host for the request,
which it decides under the [`fetchBridge`](#fetchbridge) rules and the bridge's frame makes; without `fetchBridge` every request rejects with
`FETCH_NOT_ALLOWED`. Only `method`, `headers` and `body` are read from `init`, each once;
the body is a string, an `ArrayBuffer` or a typed array. Resolves with a whole `Response` (no streaming, no
`AbortSignal`); a response whose declared `Content-Length` is over `maxBytes` is refused unread, and an undeclared body is
abandoned as soon as it passes the cap; rejects with a [`FetchErrorCode`](#sandboxfetch-fetcherrorcode). `fetch` itself is untouched;
assign `globalThis.fetch = sandboxFetch` to route through the bridge. [ADR-006](ADR-006-fetch-bridge.md)

### `sandboxView` (strict mode)

<!-- describes: limit:VIEW_MAX_ELEMENTS, limit:VIEW_MAX_DEPTH, limit:VIEW_MAX_CHARACTERS, limit:VIEW_RENDER_CHARACTERS_PER_SECOND, limit:VIEW_EVENT_LIMITS.maxString, limit:VIEW_EVENT_LIMITS.maxIds, limit:VIEW_EVENT_LIMITS.maxFields, limit:VIEW_EVENT_LIMITS.maxTotal, limit:VIEW_INPUT_IN_FLIGHT, limit:VIEW_SET_STYLE_LIMITS.maxProperties, limit:VIEW_SET_STYLE_LIMITS.maxValue, inherited-context sig:7329ee0cf6ced5b39f62b689f003b322330931f95934bc39 -->
| Member | Signature | Description |
| :--- | :--- | :--- |
| `render` | `(html: string, into?: string \| null) => void` | Replaces the view's body, or the children of the element with id `into`. At most `VIEW_RENDER_MAX_LENGTH` characters (else `RangeError`). The latest render per target wins; one operation is in flight at a time. |
| `text` | `(id: string, text: string) => void` | Makes `text` the only content of the element with that id, as text: the view assigns it and parses nothing, so nothing needs escaping. At most `VIEW_RENDER_MAX_LENGTH` characters (else `RangeError`). Shares its slot with `render`: the latest of the two per target wins. |
| `set` | `(id: string, fields: { value?: string, checked?: boolean, focus?: boolean, scroll?: { top?: number, left?: number }, css?: Record<string, string \| null> }) => void` | Sets the value of an `input`, `textarea`, `select` or `output` (not a file input), the checked state of an `input`, focuses the element (and scrolls it into view within the sandbox only: never the host page), sets its own scroll position (CSS px; never an ancestor's, never the host page's), or sets inline style properties of it (`css`; `null` removes one): only those of `VIEW_STYLE_PROPERTIES`, at most `VIEW_SET_STYLE_LIMITS.maxProperties` a call, each value at most `VIEW_SET_STYLE_LIMITS.maxValue` characters. Any other key, property or a field of another type is a `TypeError`; a value past `VIEW_RENDER_MAX_LENGTH` characters, or past the `css` limits, a `RangeError`. |
| `on` | `(type, id: string \| null, handler: (detail) => void, options?: { pointerCapture?: boolean, rect?: boolean, preventDefault?: boolean }) => () => void` | Subscribes to `click`, `input`, `change`, `submit`, `keydown`, `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, `wheel`, `scroll`, `focusin` or `focusout` on the element with that id (or inside it), or anywhere with `null`. Returns `off`. The handler's `detail` is [described below](#the-event-detail). The options, each `true` or left out: `pointerCapture` (a `pointerdown` handler with an id), `rect` (a handler with an id; its element's rectangle arrives as the detail's `rect`) and `preventDefault` (a `wheel` handler); anything else is a `TypeError`, and more than `VIEW_EVENT_LIMITS.maxIds` elements of one type with options a `RangeError`. |

The renderer is an allowlist: what it does not list is gone before insertion.

**HTML**: `address`, `article`,
`aside`, `footer`, `header`, `h1`, `h2`, `h3`, `h4`, `h5`, `h6`, `hgroup`, `main`, `nav`, `section`, `search`,
`blockquote`, `dd`, `div`, `dl`, `dt`, `figcaption`, `figure`, `hr`, `li`, `menu`, `ol`, `p`, `pre`, `ul`, `a`,
`abbr`, `b`, `bdi`, `bdo`, `br`, `cite`, `code`, `data`, `dfn`, `em`, `i`, `kbd`, `mark`, `q`,
`s`, `samp`, `small`, `span`, `strong`, `sub`, `sup`, `time`, `u`, `var`, `del`, `ins`, `img`, `picture`,
`source`, `video`, `audio`, `track`, `map`, `area`, `table`, `caption`, `colgroup`, `col`, `tbody`, `thead`,
`tfoot`, `tr`, `td`, `th`, `form`, `label`, `input`, `button`, `select`, `datalist`, `optgroup`, `option`,
`textarea`, `output`, `progress`, `meter`, `fieldset`, `legend`, `details`, `summary`, `dialog`, `style`, `link`.
Any other HTML element is unwrapped (its content takes its place and is checked in turn: `wbr`, `ruby`, `rt` and `rp`
are, for what their layout costs); a custom element name with a hyphen (`my-card`) is kept as an inert element; `iframe`, `frame`, `frameset`, `object`, `embed`, `applet`,
`portal`, `fencedframe`, `script`, `noscript`, `noembed`, `noframes`, `template`, `meta`, `base` and `title` go with
their content. A `sandboxView.render()` that dropped a `<script>`, or a reference that names no file the view shows
(below), logs one `warn` line in the guest's `sandbox-log` saying which, at most one per render, as
the element's own notice says it of a script in `html`.

**SVG**: `svg`, `g`, `defs`, `symbol`, `title`, `desc`, `style`, `a`, `rect`, `circle`, `ellipse`, `line`,
`polyline`, `polygon`, `path`, `text`, `tspan`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`,
`pattern`. **MathML**: `math`, `semantics`, `annotation`, `merror`, `mfrac`, `mi`, `mmultiscripts`, `mn`, `mo`,
`mover`, `mpadded`, `mphantom`, `mprescripts`, `mroot`, `mrow`, `ms`, `mspace`, `msqrt`, `mstyle`, `msub`,
`msubsup`, `msup`, `mtable`, `mtd`, `mtext`, `mtr`, `munder`, `munderover`, `none`. Any other SVG or MathML element
goes with its content.

**Attributes**: `id`, `class`, `style`, `title`, `lang`, `dir`, `hidden`, `tabindex`, `role`, `translate`, `inert`,
`spellcheck`, `inputmode`, `enterkeyhint`, `autocapitalize`, `data-*` and `aria-*` everywhere, and per element the
ones it needs (form controls, tables, lists, media, links; SVG geometry and presentation; MathML presentation).
Never an event handler. <a id="the-url-rule"></a>Every URL the guest writes where the view would load it is kept by
one rule, an allowlist: a registered file's URL the view minted, and nothing else, whatever its scheme or spelling.
`src` keeps a registered file's path (which becomes that URL) or, in strict mode, an `https:` or `http:` URL of an
origin [`origins`](#origins) lists for that load (`images` for `img`, `media` for `audio`, `video`, their `source` and
`track`); `srcset` keeps no path, only a URL the view minted or, in strict mode, an `https:` or `http:` URL of an origin
`origins.images` lists; `poster` keeps a registered file's path only. Never a relative URL that names no registered
file, a fragment, `data:`, `javascript:` or any other scheme. A URL the view's policy might refuse is dropped before
insertion, so the browser never loads or refuses it: an `https:` or `http:` URL is kept only when its scheme, host and
port are exactly those of a listed origin (an `http:` URL of a listed `https:` origin is refused by every engine, so it is
dropped). So write URLs in the form you list them. Every `img`, `video`, `audio` and `link` gets
`crossorigin="anonymous"`, the guest's own value replaced, so its loads carry no credentials
([The view's loads](#the-views-loads)), and every `video` gets `disablepictureinpicture` and every `video` and `audio`
`disableremoteplayback`, so the guest's media stays in its box. A dropped URL is reported as a `violation` with the
directive of its load and the URL (without credentials or fragment), within the same cap. CSS keeps no URL but a
registered file's the view minted (in a registered stylesheet, a reference to a registered file), and a fragment in an
SVG reference (`fill`, `stroke`, `clip-path`, `mask`, `mask-image`, `filter`, `marker`: `url(#id)`): every other one a
`style` attribute, a `<style>`, a registered stylesheet, `text()` or `set({ css })` names (`url()`, `@import`,
`image-set()`, `@font-face`, `src()`) becomes `""`, reported the same way. A string CSS reads as text (`content`, a font
family, an area of a grid template, a custom property) stays unless it reads as a URL (`"Note: x"`, `"#"` go), since
`var()` can carry it into `image-set()`. A `<style>` keeps its text only. SVG `fill`, `stroke`, `clip-path` and `mask`
reference only `url(#id)`. Link clicks and form submissions navigate nowhere.

<a id="guest-styles"></a>The view applies the guest's styles through the CSSOM, never as an inline style, so your page's
`style-src` never checks them and your report endpoint hears nothing of them ([Host page policy](#your-report-endpoint)):
a `style` attribute's text becomes the element's own declaration (the element then carries the engine's serialization of
it as its `style` attribute), and a `<style>`, HTML or SVG, becomes a constructed stylesheet that the view adopts. The
`<style>` itself stays in the view as an inert `noframes` element that holds its text (`text()` and a render into it by
its id change the stylesheet's rules, and a render that replaces or removes it removes them). What follows from a
constructed stylesheet: the `<style>`s cascade among themselves in the order of the markup, all after every stylesheet
`<link>` (a document's own stylesheets come before the ones it adopts); a `media` applies as it would; an SVG `<style>`
whose `type` is not CSS applies nothing; an `@import` in a `<style>` loads nothing (link a registered stylesheet with
`<link rel="stylesheet">`, whose `@import`s load); a `title` makes no alternative style sheet; and a selector that names
`style` matches none of them. A `style` attribute that declares `all` (outside its comments and strings, however its
name is escaped) is removed whole: through an element's declaration `all` is hundreds of properties set and serialized
per element in Firefox and WebKit, where a stylesheet's `all` is not; write it in a `<style>`. No CSS text of the
guest's nests blocks (`{`, `(`, `[`) and functions deeper than `VIEW_MAX_CSS_DEPTH` (256) levels where a parser of the
view's reads it: an engine's parser recurses through that nesting with no bound of its own, and 5 000 nested rules (18 KB)
ended Chromium's renderer, `:is()` 20 000 deep WebKit's, with your page in it where the view shares its process
(BD9:LIM-2). An app whose CSS nests deeper is refused, never run with that CSS left out, with the reason
`cssTooDeep` ([`terminated` reasons](#terminated-reasons)): a registered stylesheet nested deeper, linked or not, ends
the build before anything of the app runs, and so does a `<style>` or a `style` attribute of `html`, which the view
renders before it starts the worker; a later render's `<style>` or `style` attribute, text set into a `<style>`, or a
`set({ css })` value nested deeper ends the sandbox, with nothing of that operation applied. The library's tokenizer
reads the depth in the pass that reads the text's URLs, linear in the text however deep it nests. Applying the styles this
way is the operation's own time, inside [the view's budget](#a-the-long-run-bound), and costs about what inline styles
did. Measured (examples, 2026-11-07, Chromium 145, Firefox 146, WebKit 26, headless on a shared 4-core VM;
[research 25](research/25_cssom_styles/README.md#the-cost)): a render of 1 500 elements with a `style` attribute
(100 000 characters) took 24, 39–41 and 37 ms, against 24–25, 29 and 32–35 ms as inline styles; one of 500 `<style>`s,
26, 20–25 and 27–40 ms, against 22–31, 17–18 and 24–27 ms.

<a id="which-css-rules-apply"></a>**Which rules apply.** Every rule of a `<style>` and of a registered stylesheet applies as
the engine parses it, a selector on a state the browser keeps of a field among them (`:autofill`, `:placeholder-shown`;
what that tells the guest is under [Forms and the browser's autofill](#forms-and-the-browsers-autofill)), and every
declaration of a `style` attribute but one of `all` (above).

Not available in strict mode: `use`, markers, SVG filters, SVG `image`, `foreignObject` and animation; `canvas`,
`slot`, `selectedcontent` (customizable `select`); popovers (`popover`, `popovertarget`) and invoker commands
(`commandfor`, `command`); `autofocus`, `contenteditable`; form `action`, `formaction`, `method` and `target`; the
browser's form validation (every form has `novalidate`: [Forms](#forms-and-the-browsers-autofill));
`target` and `download` on links; SVG gradient and pattern templates (`href`). CSS filters, HTML images and inline
SVG cover most of it.

Text is kept, each run of adjacent text joined into one node; comments are dropped. The view holds
at most 50000 elements, nested at most 256 deep below its body, and at most 1048576 characters (its body's
serialization: text, attributes and markup alike), and at most 1000 URL-bearing attributes (`src`, `srcset`, `poster`,
and `<link>`'s `href`, whatever they name), counted over the document a render would leave (what is outside the target
stays): a render past any of them is dropped as a whole, the next one still applies, and the guest's log says
`[Sandbox] sandboxView.render: the view refused a render: …`. The view parses at most 1048576 characters of markup
per second, renders it refused included. It makes at most 200 loads per second, each charged before the browser can
start it: every URL-bearing attribute a render keeps, when it is rendered, and what the CSS an operation applies can
load, when it is applied, counted from the text of its style attributes and `<style>` elements (each `url(`,
`image-set(`, `image(`, `cross-fade(` and `src(`, in any case or escape, comments and strings included, and 200 for
each `@import` and stylesheet `<link>`). A load its document's resource timing reports (a CSS background, a font, a
stylesheet, whatever named it), or one its policy refused, that no URL attribute charged takes from what the CSS
prepaid, of which at most a second's worth is kept, and is charged once that is spent. What the browser does with a URL once it is rendered, loading
and decoding it, is no work of the view's, so its time budget cannot see it. Over its whole life one view loads at most
10000 distinct URLs (each stays in the engine's caches while the view lives; WebKit's host page stalled 1.2 s near
8 000 and 8.8 s near 43 000): a render whose URL attributes would take it past that is refused (`[Sandbox]
sandboxView.render: the view refused a render: the view would load more than 10000
distinct URLs in this environment; nothing of it was applied.`), and so is, once it is reached, a render carrying CSS
that can name a URL (a `<style>`, a stylesheet `<link>`, a `style` attribute with `url(`, `image-set(`, `@import` or a
backslash); a stylesheet already in the view still loads what it names. `reset()` starts a new view. The view spends on
average at most 200 ms of its own time per second on operations, measured (their layout and the rendering update that
shows them included; never time in which the view, hidden or off-screen, rendered nothing). An operation past any of
these waits, and so does the worker's next one (one in flight), so a flood of renders is slowed, not dropped. Each
operation is charged all it took, so the budget bounds the view's long-run share of the thread: an operation of 1.5 s
holds the next back for about 6.5 s. It does not bound each second: the budget holds one second's worth, so a single
second can hold more (simulated: up to 553 ms with operations of at most 200 ms;
[research 17](research/17_formal_methods/README.md)). One operation's own cost is bounded by time alone: one that takes
longer than 2000 ms is an overrun, charged in full like any other (it holds the next operation back at least 9 s), and
the view goes on, with one `warn` line per environment on `sandbox-log`; the second overrun within 5 minutes of the
one before it ends the sandbox (`the view spent more than 2000 ms on one operation twice within 5 minutes`). The time
is wall time, so a loaded machine reaches 2000 ms sooner: one overrun alone does not end the sandbox for that reason.
In WebKit the first `set()` of a 250 000-character textarea value (its value and first paint) is an overrun. Where the view shares your
page's thread, a task of your page's that runs while the view measures its rendering update is counted in it. CSS
animations and transitions, once rendered, are outside this budget: see
[`allowAnimations`](#allowanimations-and-allowautoplay).

Registered files are named by path in `src`, `href` and `poster`. The view shows only files that never open as a
document: CSS, PNG, JPEG, GIF, WebP, AVIF, APNG, BMP and ICO images, WOFF, WOFF2, TTF and OTF fonts, MP3, WAV, Ogg,
MP4, FLAC, WebM and AAC audio, MP4, WebM and Ogg video, and WebVTT; and the raster images the guest wrote (see
[Guest writes](#guest-writes)). Any other file (SVG, HTML, XML, JSON …) is the worker's through `sandboxFiles` only; a
reference to it is dropped ([the URL rule](#the-url-rule)), and the render that holds it logs one `warn` line saying so. Show
vector graphics as inline `<svg>`.

Links are inert: every link's `href` (HTML `a` and `area`, SVG `a` with `href` or `xlink:href`, MathML) becomes
`about:blank#` before insertion, so a rendered link stays a focusable link with the role `link`, its clicks and
Enter still reach `sandboxView.on`, and the browser's own actions on it (copy link address, open in a new tab,
drag) carry no URL of the guest's. To open an external page, expose a host method and call it from a click handler. The browser lets your page open a
window only while it has a user activation, and an activation is the page's, not the view's: a click or key anywhere on
the page, the view included, starts it, and the app's call can fall in it whether or not the app's own handler saw that
click.
**An address you open is a request your page makes, and every part of it (path, query, fragment) can carry the app's data
to that server**, so the app never supplies the address: it names one of a fixed set of links, and your page holds the
addresses. (Opening text the app wrote, even after checking its scheme and origin, lets the app send what it holds to that
origin in the path or query, one tab per user activation.)

```js
const LINKS = new Map([ // every address the app may open, written by you
    ['docs', 'https://example.com/docs'],
    ['help', 'https://example.com/help'],
]);
const openExternal = (name) => {
    const href = typeof name === 'string' ? LINKS.get(name) : undefined;
    if (href === undefined) throw new Error('openExternal: unknown link');
    window.open(href, '_blank', 'noopener,noreferrer');
};
sandbox.start(app, { methods: { openExternal } });
// in the worker: sandboxView.on('click', 'docs', () => bridge.call('openExternal', 'docs'));
```

What is left to the app is which of your links it opens and when: a few bits per user activation of your page (a click
or key anywhere on it, not only the click the app's handler reacts to). Never build the address from the app's text, and do not list an address whose server forwards its query (a redirector).
`test/unit/attacker-text-docs.test.ts` runs this snippet as written and holds that no address but a listed one is opened.

<a id="the-event-detail"></a>An event handler receives:

```ts
{
    type: 'click' | 'input' | 'change' | 'submit' | 'keydown' | 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel'
        | 'wheel' | 'scroll' | 'focusin' | 'focusout',
    ids: string[],                       // ids of the target and its ancestors, nearest first
    target: { tag: string, id: string, name: string, value: string, checked: boolean },
    key?: string,                        // keydown
    form?: [name: string, value: string][], // submit
    pointer?: {                          // pointer*, wheel (x and y only): view CSS px, clamped to the view's box, rounded to 0.1
        x: number, y: number, id: number, kind: 'mouse' | 'pen' | 'touch',
        primary: boolean, button: number, buttons: number, pressure: number,
    },
    wheel?: { dx: number, dy: number, dz: number, unit: 'pixel' | 'line' | 'page' }, // the deltas it stands for, summed
    scroll?: { top: number, left: number, width: number, height: number, clientWidth: number, clientHeight: number },
                                         // scroll: the scrolled element's position and extent (the document's: its root)
    rect?: { x: number, y: number, width: number, height: number }, // with the `rect` option: the handler's element, view CSS px
    modifiers?: { alt: boolean, ctrl: boolean, meta: boolean, shift: boolean }, // pointer*, wheel, keydown
    time?: number,                       // pointer*, wheel, scroll: the event's timeStamp, whole ms
    coalesced?: number,                  // pointermove, wheel, scroll: how many raw events this one stands for
    truncated?: true,                    // something in this detail was cut
}
```

The detail of a `submit` carries the form's fields in `form`, as `[name, value]` pairs under the app's own names (the view's
names for them are mapped back), in the form's order and with a pair for each text value of a control the app named,
the `submit` button that was pressed included; a file and a nameless control give none, and the pairs are cut at the
limit below. Its `target` is the `form` itself (its `value` is `''`, its `checked` `false`). A `change` and an `input` carry
the control's own state in `target` (`value` as the view accepted it, [Forms](#forms-and-the-browsers-autofill); `checked`
for a checkbox or a radio) and the ids of the control and its ancestors in `ids`; only a `submit` has `form`.

Never a URL. Strings are cut at 65536 characters, `ids` at 32 entries, `form` at 1000 fields, and all strings of
one detail together at 262144 characters (of one frame of events, when the view sends several at once); a detail that
was cut has `truncated: true`. A handler that throws is logged and does not stop the others. [ADR-005](ADR-005-strict-mode.md)

**Pointer, wheel, scroll and focus input** ([research 23](research/23_view_input/README.md)), for drag-and-drop within
the view, gestures, custom sliders and virtual lists, all of it guest code in the worker:

- **Only the view's own, trusted events**, as numbers and constants besides the target's strings. Pointer coordinates
  are in the view's CSS px, rounded to 0.1 and clamped to its box: a press that begins in the view goes on delivering
  moves over your page until it is released, in every browser, so a move outside the view is forwarded only while such a
  press is held, at the view's edge, with the modifier keys held, as any iframe's document receives them. Nothing else of
  your page's own input reaches the guest: no keystroke, no coordinate past the edge, no element of yours, and nothing
  of your page's selection or drags ([Forms](#forms-and-the-browsers-autofill), "What enters a control"). `focusin` and
  `focusout` say which of the view's elements gained or lost focus, never where it went (no `relatedTarget`), so a
  `focusout` with no `focusin` after it tells the guest that focus left the view, as the `blur` of a window tells an
  iframe. The guest can raise them itself: `set(id, { focus: true })` moves focus while the view has it, one `set` a
  flush, charged to the view's time budget.
- **Continuous events are coalesced**: `pointermove` per pointer, `wheel` per element and unit (its deltas summed),
  `scroll` per scrolled element (its position and extent read when it is sent), the latest winning, `coalesced` counting
  the raw events. The view sends what it holds at most once per animation frame, and only once the worker has
  acknowledged the last frame of events it sent (`VIEW_INPUT_IN_FLIGHT`, 1; the worker acknowledges a frame once its
  handlers have returned). A handler that blocks gets, when it returns, one frame with the latest state. The discrete
  events (`pointerdown`, `pointerup`, `pointercancel`, `focusin`, `focusout` and the five others) go at once, after
  whatever the view held, so a `pointerup` never overtakes the last move. The view's time spent on its events is charged
  to its time budget, with its operations ([The view's cost](#a-the-long-run-bound)).
- **`pointerCapture`**: on a trusted `pointerdown` in the element, the view captures the pointer to it, in the event, so
  the moves and the release keep naming the element in `ids` after the pointer leaves it (a slider's thumb, a drag), and
  cancels a native drag or a text selection inside it until the release.
- **`rect`**: the worker cannot read layout, so the view gives a handler that asks its element's rectangle,
  `rect: { x, y, width, height }` in view CSS px, read once per frame of events. Layout also tells the guest the view's
  rendering environment: a `@media` rule in its CSS changes an element's size, and `rect` or `set({ scroll })` reads it,
  so the guest can learn the colour scheme, reduced motion, contrast, forced colours, pointer, hover, resolution and
  display mode media features of the view's document, as an opaque iframe does with `matchMedia`. The colour scheme
  follows your page's on Firefox, the resolution a CSS `zoom` on the element or an ancestor on Chromium, and the
  display mode your page's fullscreen on Chromium and Firefox; `print` matches while your page is printed ([the warning](#warning-presentation)). A worker has no `matchMedia`, `screen` or
  `devicePixelRatio` of its own.
- **`preventDefault`**: the view cancels the wheel's default (scrolling) inside the element, or anywhere with `null`.
  While such a subscription exists, scrolling over the sandbox waits for the view's thread, as over any frame with a
  wheel listener that is not passive.
- **The answer**: `set(id, { css })` sets inline style properties of one element (HTML, SVG or MathML) from
  `VIEW_STYLE_PROPERTIES`: `transform`, `translate`, `rotate`, `scale`, `transform-origin`, `opacity`, `visibility`,
  `left`, `top`, `right`, `bottom`, `width`, `height`, `z-index`, `cursor` and custom properties (`--name`, letters,
  digits, `-` and `_`); `null` removes one. At most 16 properties a call (`VIEW_SET_STYLE_LIMITS.maxProperties`), each
  value at most 1024 characters (`VIEW_SET_STYLE_LIMITS.maxValue`). No animation or transition property, so
  `allowAnimations: false` holds; a value that names a URL (`cursor`, a custom property) is treated like a `style`
  attribute's: an `https:` or `http:` URL is replaced with `""` and reported as a `violation`, what remains is charged to
  the view's loads, and the view's policy applies to it; what the `style` attribute grows by counts against the
  view's characters, and a set past them is refused whole. `set(id, { scroll: { top, left } })` sets that element's own
  scroll position, never an ancestor's or your page's; the `scroll` event it raises is trusted and coalesced like the
  user's, so a guest that answers its own scroll events does so at most once a frame.
- **Touch**: pinch and rotation come from two pointer ids. Give the element `touch-action: none` (or `pan-y`) in the
  guest's CSS, or the browser takes the gesture for panning and sends `pointercancel`.
- **Not available**: native drag-and-drop with data from outside the view (files, a selection or a link of your page's,
  an app's drag item): the view cancels a drag it did not start before it is dropped, so it drops nothing
  ([Forms](#forms-and-the-browsers-autofill), "What enters a control"); no drag event is subscribable; `pointerrawupdate`, coalesced and predicted point lists, tilt, twist and contact size; `touch*`
  and `gesture*` events; `keyup`.

Measured (2026-10-24, headless, a shared 4-core VM; [research 23](research/23_view_input/README.md#23-latency)): a
60 Hz drag answered with `set({ css })` is rendered a median 28 ms (Chromium), 25 ms (Firefox) and 50 ms (WebKit) after
the move, one frame of it the worker's round trip, at 0–3% of your page's thread.

`render`, `text` and `set` go to the view in order, one at a time: an id that names no element in the view's body is
dropped, and the next one applies. What `text` and `set` leave in the view counts against its characters and the
characters it handles per second, as a render does (an input's value as its `value` attribute, a textarea's and an
output's as their text); past the budget the operation is dropped and the guest's log says
`[Sandbox] sandboxView.text: the view refused it: …`. `set({ focus: true })` moves focus within the sandbox only while
the user's focus is in it (the view's `document.hasFocus()`: the user last clicked or tabbed into the sandbox, and the
window is focused). Otherwise it is refused, the host page keeps its focused element and its keystrokes, and the log
says `[Sandbox] sandboxView.set: the view refused focus: …`; a `value` or `checked` in the same call still applies. A
`date`, `month`, `week`, `time` or `datetime-local` input is never focused by `set({ focus })`, on any engine: Chromium
scrolls your page to one of its fields whatever the focus asks, so the view refuses it (`VIEW_FOCUS_SCROLLS`) and the
log says `[Sandbox] sandboxView.set: the view refused focus: it focuses no date, month, week, time or datetime-local
input, …`, the rest of the call applied; the user's own press focuses one. A non-focusable element is left as it is. Without this rule a sandboxed frame's `focus()` takes focus from the host
page in Chromium and Firefox, with no user activation (measured; cooperative mode's limit).

A focus the guest or the view causes never scrolls your page, nor does the user's pointer but for the acts
[the warning](#warning-acts-scroll) names. A browser scrolls an element it focuses
into view through every scrolling ancestor, the host page's included, so a guest whose box is partly outside the window
could move your page under the user's resting pointer, and their next click would land on a control of yours. In the
view, focus moves only through one function of the view's, which focuses without scrolling. `set({ focus })` and a click
on a `<label>`, whose activation the view runs itself (the control is focused and clicked, and the guest hears the
label's click, then the control's `click`, `input` and `change`, as before), then bring the element into view inside the
sandbox only (the sandbox's own scrolled boxes and its document; the least movement that shows it). On the user's press
(a mouse button, a pen, a tap), before the browser's own default action, the view focuses the element the browser would
focus (the nearest one under the pointer that takes the focus; a select for anything inside it), so the browser's focus,
and the one a select, a list box or a search field's clear button gives again on a press, finds it focused and scrolls
nothing, whatever the app's CSS does on `:focus`, `:focus-within`, `:has(:focus)` or `:active`, and however tall the
control (BD13:EMBEDDER-1). That focus is one walk up from the pressed element, a focus tried only on an element that
can take one: measured 2026-12-12, headless, a press costs the view at most 0.05 ms on Chromium 159, 0.9 ms on Firefox
159 (the focus change itself, which the browser's press makes anyway) and 0.05 ms on WebKit 27.2, the pressed element
250 deep or a text field. A click on a label whose control is a `date`, `month`, `week`, `time` or `datetime-local`
input clicks the control without focusing it. The browser's form validation, the other focus of its own, does not run
([Forms](#forms-and-the-browsers-autofill)). So a focused element in the part of the sandbox that is outside the window
stays there until the user scrolls your page.

The warnings on what the user's acts and the app's controls do to your page (the reveals, the keys, the cursor and the
tooltips) and the modal `<dialog>` for your own prompts are in [Before you ship](#before-you-ship).

---

### Forms and the browser's autofill

<!-- describes: view-forms, view-insertions, inherited-context sig:53788926bc39 -->

A guest's form gets nothing of the browser's autofill or autocomplete, in strict and sealed mode, and the guest's worker
receives from a control only what the user entered into that control; its CSS can tell which fields of the user's saved
data hold a value, never a value (below) ([research 29](research/29_autofill/README.md); the
`autofill` row of the [threat model](THREAT-MODEL.md#the-host-pages-context)). The browser keeps the user's data for every
site (the history of what they typed, keyed by a field's name; their addresses, cards and logins) and fills a form's
fields from it, several at one choice: a guest that names a field `email` would otherwise be offered what the user typed
into any field of that name, and one choice in one field would fill the guest's other fields, those the user does not
see included.

- **The names are the view's.** Every `input`, `select`, `textarea`, `button`, `fieldset` and `output` the view renders
  has a name the view chose, one per distinct name of the guest's and drawn per view, and a control the guest left
  nameless has one of its own. The details carry the guest's own: `target.name`, and the names of a submit's `form`
  fields; a nameless control is in no `form`, as it is in no submission. In the view's document the attribute is the
  view's, so a guest stylesheet's `[name="…"]` selector matches nothing: select by `id` or `class`.
- **`autocomplete` is the view's.** Every `form`, `input`, `select` and `textarea` has `autocomplete="off"`, and the
  guest's own is dropped: a token such as `one-time-code`, `new-password`, `email` or `cc-number` has no effect. The
  browser offers no history, address, card, login or one-time code in a guest's form, and saves nothing typed into one.
- **The values are the user's.** A control's value reaches the worker only as the guest set it (`render()`, `text()`,
  `set()`, a form's reset) or as the user entered it into that control: a text field while it is focused and the user's
  latest press of a pointer's primary button, key, composition, context menu or drop of the view's own drag was on it; a
  `select`, range, colour, date or time input the user pressed or keyed; a checkbox or radio by the user's click on it or
  on its label. What the user types, deletes, pastes, cuts, undoes, composes with an input method or drags within the
  view reaches the worker unchanged. Any other change (a field filled while the
  user is in another one, a value set by script with or without events of its own, as an extension sets one) is undone
  in the view before anything is forwarded, and its events are not forwarded either: which fields a fill reached would
  say what the user's saved address or card holds. A value written into the field the user is in, while they are in it, is
  taken as theirs: one suggestion of the browser's they pick for that field (Chromium and Firefox fill the chosen field
  so), or text an extension inserts where they type. The user's undo and redo keys are the browser's unless
  `allowUndo: false`, so on WebKit, past their newer edits in the app, they reach your page's fields and the page's
  other frames' ([the warning](#warning-undo-history)).
- **What enters a control is the user's own act in the view.** The browser can put into a field data that is not the
  view's: on Linux a middle-click pastes the PRIMARY selection, which is whatever the user last selected, on your page
  or any other, without copying it (Chromium and Firefox), and a drag the user starts on your page, another page or the
  desktop drops its text, link or file where it is released. The view admits an insertion into a control only by the
  user's own act in it (`VIEW_INSERTIONS`, `src/lib/in-sandbox-view.ts`; the `insertion` row of the [threat
  model](THREAT-MODEL.md#the-host-pages-context)): typing, composing, deleting, undoing (unless `allowUndo: false`) and
  the spellchecker's replacement after a key, a composition, a press of a pointer's primary button or the context menu;
  a paste or a cut by a key, the context menu, or the browser's Edit menu or a touch's paste callout after a primary
  press; a drop only of a drag that started in the view's own document (on Firefox it reveals the field's caret through
  your page: [the warning](#warning-acts-scroll)). Every other insertion is cancelled before the browser applies it: a
  middle-click (any press but the primary button's), and the middle button pressed or released in any order with the
  primary or the secondary one (a chord, a rolled press), pastes nothing and makes no field the user's, since the view
  reads the user's act from the state of the buttons, whichever events the browser raises around it (but not on the
  controls of the app's video or audio player, which raise no press to the view: on Chromium on Linux a middle click
  there can paste the selection, [the warning](#warning-media-paste)); and a drag from outside the view is refused while
  it is over the sandbox (no drop effect), so nothing of it is dropped. A kind of insertion the list does not name, or
  names as nothing's (rich-text formatting, which no control of the view takes), is cancelled too. What the user pastes
  by their own act in the view is theirs, as typing is.
- **The browser's validation does not run.** Every `form` has `novalidate`, and the guest's own `novalidate` and
  `formnovalidate` are dropped: the browser's interactive validation focuses a form's first invalid control and scrolls
  it into view through your page, so a submit whose `required` field is off-screen would move your page under the
  user's pointer (the `scrollPosition` row of the [threat model](THREAT-MODEL.md#the-host-pages-context)). A submit
  always reaches the guest as its `submit` detail, whatever the fields hold, and `:invalid`, `:valid` and the other
  states still match, so the guest validates the fields it receives and shows its own messages.
- **Which fields hold a value is the guest's to style.** The browser keeps states of its own on a field: Chromium marks
  every field it previews (the user arrows onto a suggestion, even one they then dismiss) or fills as `:autofill`, and a
  preview turns `:placeholder-shown` off. The guest's CSS may name them, and `field-sizing`, as any other CSS (a floating
  label, a field that grows with what it holds), so it can lay a field out by whether the user's saved address or card
  holds a value for it, and read that back (`rect`, scroll extents): one bit a field. That is not a leak, by the owner's
  decision ([`OR-2026-11-29-autofill-presence`](RULINGS.md#or-2026-11-29-autofill-presence)): the values and their lengths do not reach the guest. The value model above forwards no value of
  a field the user is not in, and Chromium lays a `field-sizing: content` field it previews or fills out at the fixed
  size, not by the suggestion's text (210 px wide against 10 px unfilled, measured on Chromium 158.0.8127.36 on
  2026-11-29, [research 29](research/29_autofill/README.md); no CI job has a seeded profile, so a new Chromium is measured
  by hand with that research's `probe-state-layout.mjs`; the `autofill` row's residual in the
  [threat model](THREAT-MODEL.md#the-host-pages-context)).
- **What it costs.** No browser autofill or autocomplete in a guest's form: the user types every value. Text a tool
  inserts into a field the guest focused with `set({ focus })`, before the user pressed a pointer or a key in it (some
  dictation does), is undone. No middle-click paste of Linux's selection and no drop of what is dragged from outside the
  sandbox (a file, a link, text of your page's) in a guest's form: the user pastes with a key or the context menu. No
  browser validation message ("Please fill out this field") and no submit held back by an invalid field: the guest
  checks what its `submit` carries. A hidden field named `_charset_` carries the value the guest gave it, not the
  document's encoding.
- **Cooperative mode** is outside it: its guest document reads what the browser fills there.

## Modes

<!-- describes: options, csp:sealed, reason:sealedNetwork, reason:sealedScriptUnsafe, worker-globals sig:6bcf8de801eef72f0b1e -->
Sealed mode is in every build of the package; strict, cooperative and worker mode are the network modes, in the package
only when it is built with its flag ([Builds](#builds)).

| | `sealed` (default) | `strict` | `cooperative` | `worker` |
| :--- | :--- | :--- | :--- | :--- |
| For | content you do not trust | content you do not trust that needs the network | cooperative content | headless code (frozen) |
| Guest code runs in | a worker; the view runs only the library's hash-admitted script | as sealed | the guest document | a worker spawned inside the frame |
| Guest markup | `html` is the initial view, rendered without scripts or handlers; then `sandboxView.render()` | as sealed | `html` | none |
| How code starts | `entry` | `entry`, `execute()` | markup scripts, `execute()` | `execute()` |
| Strings run as code | never: `eval`, `Function`, the other function constructors and a timer given a string throw the library's `EvalError`; an entry that calls `import()` is refused; `scriptUnsafe: true` makes `start()` throw | as sealed, unless `scriptUnsafe` | with `scriptUnsafe` | with `scriptUnsafe` |
| The host page's policy | does not reach the view or its worker (the served file holds the view and sets its policy in its own `<meta>`): the browser checks nothing of it for guest code and sends your page's report endpoint nothing | reaches the view and its worker, which inherit it, but guest code never makes the browser check it (only the view's loads of registered files are checked); with `scriptUnsafe` each string run as code is checked, and reported to the guest and to your endpoint ([your report endpoint](#your-report-endpoint)) | checked, and reported to the guest and to your endpoint | checked (`execute()`'s strings), and reported to your endpoint |
| Network | none: the view's fetch directives are `'none'` or `blob:` for registered files, `connect-src 'none'`; grants that name `origins` or `fetchBridge` make `start()` throw | `origins`, `fetchBridge` | `origins`, `fetchBridge` | `origins`, `fetchBridge` |
| `autoResize` | ✓ | ✓ | ✓ | — |
| `workerExecutionTimeout` | — (no `execute()`) | ✓ | — | ✓ |
| Watchdog bounds a loop | ✓ | ✓ | where the frame runs in its own process | ✓ |
| `unsafeCapabilities` | — | — | ✓ | ✓ |
| Files named from markup | `src`, `href`, `poster` in rendered markup | as sealed | ✓ | — |
| Worker globals | allowlist | allowlist | — | allowlist |

A config without `mode` is sealed; strict mode is named with `mode: 'strict'`. Sealed mode is strict mode with no
network: the same view, worker, renderer and bootstrap, with a view policy (its worker inherits it) that admits no
network source, and `sandboxFetch()` rejects with `FETCH_NOT_ALLOWED`. A config with no `mode` that names `origins` or
`fetchBridge` is refused with the reason
`` origins and fetchBridge open the network, which sealed mode (the default) does not have: set `mode: 'strict'` ``,
and one that sets `scriptUnsafe: true` with
`` scriptUnsafe runs strings as code, which sealed mode (the default) does not: set `mode: 'strict'`, in a build with the network modes (WEB_SANDBOX_NETWORK_MODES=1) ``.
In sealed mode your page's Content-Security-Policy does not reach the view or its worker: the view is held by the served
file, under its own `<meta>` policy, and what can add a policy to it is a header on the file (ended by the checks of
[Registering the element](#registering-the-element)). So guest code never asks the browser for anything your page's
policy decides, and your report endpoint hears nothing of it. In strict mode the view and the worker are `srcdoc`
documents that inherit your page's policy, its text and its report endpoints with it, and the browser reports every
refusal of it to the realm that tried and to your endpoint (see [Host page policy](#host-page-policy)).
`'iframe'` is not a mode; it starts nothing, like any value that is not a mode. [ADR-005](ADR-005-strict-mode.md),
[ADR-008](ADR-008-sealed-mode.md)

### Embeds written for an earlier version

<a id="migrating-to-one-app-per-element"></a><a id="migrating-to-sealed-as-the-default"></a><a id="migrating-to-the-served-document"></a>The three migration tables (to one app per element, to sealed mode as the default, and to the served file) are kept in
[the archive](archive/api-migrations.md); the package is not published, so no released version needs them.

The limits of the modes are in [Mode limits](#mode-limits).

---

## Mode limits

<!-- describes: mode-limits sig:2cbb -->
<a id="mode-limits"></a>What each mode leaves to the embedder and to the browser. Each limit is a row of the registry `MODE_LIMITS`
(`src/lib/mode-limits.ts`); the README links here. The residuals ruled documented, not handled, which some engines or
the user's acts leave (the undo history, your page's presentation, a middle click on a media player, find-in-page,
autofill presence, a cooperating frame and the rest) are not repeated here: they are the rows of
[Before you ship](#before-you-ship), with their warnings, and of the
[threat model](THREAT-MODEL.md#the-host-pages-context), each with its ruling in [RULINGS.md](RULINGS.md).

<a id="what-sealed-and-strict-mode-do-not-cover"></a>
### What sealed and strict mode do not cover

What remains for strict mode and for sealed mode, the default, which shares its view and worker (sealed mode has no
network, so the items about requests and cookies are strict mode's):

<!-- generated:begin mode-limits-sealed-strict -->
- **The host page's availability.**
  Strict mode protects confidentiality and egress. It does not protect the host page's availability wherever the
  view shares the host page's thread: Firefox, Safari and every WebKit browser, Android WebView, and Chromium
  without sandboxed-iframe isolation (the headless shell). There the view's cost is one stated bound, [The view's
  cost to the host page](#the-views-cost-to-the-host-page), measured on every engine by
  `test/e2e/view-bound.spec.ts`: an average share of the thread of at most 20% for the view's own work
  (`VIEW_APPLY_MS_PER_SECOND`, 200 ms a second) plus at most 20 points for the browser's work on
  the loads it makes (`VIEW_URLS_PER_SECOND`, 200 loads a second); at most one stall past
  `VIEW_MAX_OPERATION_MS` (2000 ms) per `VIEW_OVERRUN_WINDOW_MS` (5 minutes) beyond the first (the second operation past it within the window ends the sandbox),
  each that operation's own cost, which nothing can interrupt; the rates and caps that bound the rest; and a
  closed list of what is outside it: animations and transitions while `allowAnimations` is `true` (an opt-in),
  animated images, indeterminate `<progress>` and autoplaying media, relayout after image decodes and font swaps,
  the documented single-operation stalls (CSS filters, bidirectional text, small CSS changes over many elements,
  Chromium's `<img>`, WebKit's 250 000-character textarea), memory, `:hover` restyles while the user's pointer
  moves, and Firefox's cost of unhandled rejections.

  One gap is open in the bounds above, backlogged and not mitigated now (OR-2026-10-21-fix-leaks-first): on desktop Chromium
  one documented stall over about 5 s ends the sandbox ([S79](backlog/S79.md#s79)), and because all the sandboxed
  frames of the page can share the view's process, one sandbox's loop or stall can end another's view too
  ([research 16](research/16_view_isolation/README.md)). `terminate()` ends such a flood, after the reports
  already queued are processed.

  Cooperative mode is no better: there a guest `while (true) {}` freezes the host page wherever the frame shares
  its thread.
- **CSS probing the view's own content.**
  CSS loads nothing from the network in the view, but it can still read the view's own content by style.
- **Worker `violation` reports (`source: 'logic'`).**
  The request gate's are the same on every engine; the browser's own worker reports (a redirect it refuses) are
  per engine (WebKit raises none in workers); all are influenced by guest code. The view's reports are complete
  and unforgeable up to the cap.
- **A worker that closes itself, and memory.**
  A worker that closes itself is noticed only by the watchdog; memory is not bounded.
- **The user's own keys scroll the host page.**
  As in any frame: their typing reveals the focused field's caret, and their Tab the control it lands on, by an
  amount the app chooses within the element's box; so do their press on a date or time input or a customizable
  select on Chromium and their drop of the app's own text into a field on Firefox ([the
  warning](#warning-acts-scroll)). A field the app fixes outside its frame (Firefox, WebKit) and a customizable
  select's picker (Chromium) are revealed past the element's box, as far as the page scrolls
  ([S111](backlog/S111.md#s111), documented). Nothing of the view scrolls the host page without an act of the user's.
  What to do: [the warning](#warning-keys-scroll).
- **The pointer and the window.**
  On Firefox a cursor image of the app's is drawn up to 128 px outside the element, while the click lands in the
  sandbox (what to do: [the warning](#warning-pointer-and-window)). And the app learns which part of its own box
  the window shows or comes near (`loading="lazy"`, `content-visibility: auto`), as any frame does; nothing of the
  host page's content.
- **Cookies.**
  No request of strict mode carries one, on any engine: `fetch()` and `XMLHttpRequest` send none, the worker opens
  no WebSocket, and the view's elements load as CORS requests without credentials while its CSS keeps no network
  URL. The sandbox's frame is credentialless, which only some engines honour, for the requests of the other modes
  the library cannot strip: a WebSocket handshake in cooperative and worker mode (a listed `wss://` server must
  check `Origin`), in cooperative mode also the loads of rendered markup and CSS, `sendBeacon()`, `EventSource`,
  an `<a ping>` click and a nested frame's requests. Every mode drops an `origins` entry on the host page's site
  from every kind, with a warning. The site is decided from the page's origin (`self.origin`) with no probe: the
  page's host and every host that shares its last two labels (`api.example.com` for `app.example.com`), which can
  refuse another site under a suffix such as `github.io`. A loopback, private or link-local host is kept, with a
  warning, only when the host page is itself on one, and dropped otherwise. Use the fetch bridge for an API that
  knows the user: it sends no credentials. What the engines would send is in [the cookies by
  engine](#cookies-by-engine), and the requests the gate does not cover in [the cookie
  carriers](#cookie-carriers).
<!-- generated:end -->

What the cookies limit comes to, rendered from the same facts as [the tables](#cookies-by-engine):

<!-- generated:begin cookie-sentence -->
`fetch()` and `XMLHttpRequest` of the sandbox carry no cookie in any engine: the library sends them without credentials. No request of strict mode carries a cookie, on any engine: its view's elements load as CORS requests without credentials (`crossorigin="anonymous"`), its CSS and posters keep no network URL, and its worker opens no WebSocket. A request the library cannot strip in the other modes (a WebSocket handshake in cooperative and worker mode; in cooperative mode also a load of the guest's markup or CSS, `navigator.sendBeacon()`, `EventSource` with `withCredentials`, an `<a ping>` click and the requests of a frame the guest creates) to an origin on the host page's site carries these cookies: Chromium: none (the sandbox's frame is credentialless); Firefox: `SameSite=None` (none with Total Cookie Protection, Firefox's default); WebKit: `SameSite=None, Lax and Strict`. To an origin on another site it carries that site's own cookies: Chromium: none; Firefox: `SameSite=None` (none with Total Cookie Protection, Firefox's default); WebKit: `SameSite=None` (none with Safari, which blocks third-party cookies; not measured). The host page's site is the site of its own origin, of its top-level URL and of every page that frames it: an engine may decide a request's site from any of them (Chromium: not measured: it sends no cookie with a request of the sandbox; Firefox: not measured: in every layout it sends `SameSite=None` only, as to any third party; WebKit: the top-level document's URL and the frame's own URL, whatever the host page's own origin). An `origins` entry on it is dropped in every mode. Where one of those origins is opaque (a sandboxed document) or cannot be read (a page of another origin above the host page, on an engine without `location.ancestorOrigins`: ), the site is undecided, and every entry that such a request can reach in the mode is dropped as well, with a warning that says why: the `wss://` entries of `connect` in worker mode, every entry in cooperative mode, none in strict mode. The fetch bridge sends none in any engine. The browser may attach credentials that are not cookies to the same requests when it holds them for the origin: cached HTTP authentication (Basic, Digest, integrated Windows or Kerberos) and a TLS client certificate; the tables do not state what each engine sends (not measured), so do not list an origin for a guest that it recognises the user by.
<!-- generated:end -->

<a id="cooperative-mode-limits"></a>
### Cooperative-mode limits

Cooperative mode is for cooperative content. Its limits are a frozen list: the library adds no new guest-realm
patches there, and a new finding in cooperative mode is added here as a limit. None of them applies in sealed mode,
the default, or in strict mode. Measured per engine and asserted by tests; worker mode shares the reporting item
(forgeable reports), and nothing else here.

<!-- generated:begin mode-limits-cooperative -->
- **Same-thread execution.**
  Where the browser runs the guest frame on the host page's thread (WebKit always, Chromium in some environments),
  a guest loop freezes the host page and no watchdog can stop it.
- **A frame the guest creates.**
  From markup (`srcdoc`, `about:blank`) it is a realm of its own, with the platform's WebRTC (its ICE leaves), `fetch` (Firefox's `keepalive` fetch), history traversal (moves the host page in Firefox and WebKit) and naming (do not use named targets on a host page that embeds sandboxes); in WebKit it reads the
  host page URL as its referrer. `frame-src 'none'` refuses only frames that load a URL, not frames made
  from markup.
- **A worker the guest creates.**
  From the guest document or a frame it creates, it is a realm of its own, which the library never reaches; its
  `EventSource` and `FontFace` meet the policy on the engines measured on 2026-11-14. On WebKit under your page's
  `Cross-Origin-Embedder-Policy: require-corp`, two of the guest's workers share memory, from which it can build a
  fine clock: a Spectre-style read of your page's process is a remote possibility ([the
  warning](#warning-cooperative-shared-memory), BD12:REALM-1, OR-2026-12-12-cooperative-shared-memory).
- **WebKit's preconnect.**
  `<link rel=preconnect>` opens a connection to any origin.
- **Requests the gate does not cover.**
  They carry the browser's cookies where the engine sends them: `navigator.sendBeacon()`, `new EventSource(url, {
  withCredentials: true })`, an `<a ping>` click (a POST; Firefox sends none) and the requests of a frame or
  worker the guest creates (their own `fetch()` with `credentials: 'include'`). The request gate covers `fetch()`,
  `XMLHttpRequest` and `WebSocket` only. [The table](#cookie-carriers) lists them (`COOKIE_CARRIERS`, `src/lib/cookie-facts.ts`; BD3:DOC-1), and [the cookies by
  engine](#cookies-by-engine) say what each engine sends.
- **Focus and the clipboard.**
  Guest code takes focus from the host page and receives the user's keystrokes in Firefox (in Chromium and WebKit
  the host page keeps focus), and after a click in the guest writes the clipboard (`writeText()` in Firefox and
  WebKit, `execCommand('copy')` in Chromium and Firefox).
- **Messages.**
  The guest can post to the host window; check `event.source`.
- **The user's link actions.**
  Ctrl-, Shift- or middle-click, or Ctrl/Shift+Enter, on a guest link opens a new tab at the guest's URL in
  Chromium and Firefox, without `allow-popups` (Playwright's WebKit opens none, a measurement limit). A modifier
  click the guest's own script synthesizes opens one in Firefox within a user's activation, and in no other
  engine; on a submit button (with `allow-forms`, an unsafe capability) a user's own modifier click makes
  Chromium open the submission in a new tab past `form-action`.
- **Trusted Types.**
  Under a host page's `require-trusted-types-for 'script'` the guest inherits the requirement, so its own scripts,
  the import map and the markup the bootstrap writes for registered files need Trusted Types too (strict mode
  renders as usual: its view assigns through its own policy; in every mode `execute()` is refused). A browser
  without Trusted Types applies a page's requirement only from `hostContentSecurityPolicy` ([Trusted Types without
  the browser](#trusted-types-without-the-browser)).
- **Session history.**
  The guest's fragment navigations add entries to the tab's history (the back button walks them first), and in
  Chromium so does a navigation the wrapper refuses.
- **Guest-only stalls.**
  A guest that never finishes its document (BR:CB3) stays `ready`, and its calls time out; Firefox replaces a guest's
  `<meta refresh>` with a document that announces nothing. The watchdog ends either where it is on.
- **Forgeable reports.**
  Every `violation` report comes from the guest's realm, so guest code can forge or suppress it; a frame the guest
  creates reports to itself (worker mode: per engine, as in strict mode's worker).
- **The host page's URL and origin.**
  The pre-policy window of a `<meta>` policy over guest markup; the host origin in `ancestorOrigins` and,
  when the guest asks, in image `Referer` (Firefox, WebKit); WebKit's full host URL to same-site origins when
  the guest asks. Strict mode's view holds no guest markup when its policy arrives, and no guest request
  carries a `Referer`.
<!-- generated:end -->

Each guarantee that holds names its code and the test that keeps it closed in [THREAT-MODEL.md](THREAT-MODEL.md). The
adversarial reviews of the design are kept in [the archive](archive/README.md):
[adversarial review report](archive/reviews/ADVERSARIAL-REVIEW-2026-10.md),
[focused review](archive/reviews/FOCUSED-REVIEW-2026-10-14.md), [broad review](archive/reviews/BROAD-REVIEW-2026-10-14.md),
[independent verification](archive/reviews/VERIFICATION-2026-10-14.md).

---

## Building an app in sealed mode

An app is a bundle the user saved, plain HTML and CSS plus its JavaScript logic, and your page drives it from outside: the
host is the app's only input and output, and sealed mode (the default) is what the app runs in. The code below is
[`examples/sealed-app/`](../examples/sealed-app), a todo list; `test/e2e/sealed-app.spec.ts` runs it on all three
engines, and each block here is generated from its file (`bun run docs:gen`), so the page cannot drift from the code.

### The bundle

- **`html`** is the app's initial view: markup the renderer cleans before it shows it. A `<script>` or an `on…` handler
  in it never runs; the code goes in `entry`.
- **`entry`** is the app's JavaScript, one of its files, that runs in the worker with `bridge`, `sandboxFiles` and
  [`sandboxView`](#sandboxview-strict-mode).
- **CSS, images, fonts and media** are files of the app too, named by path in the markup (`href`, `src`, `poster`). The view
  shows the types listed under `sandboxView` (raster images, fonts, audio, video, CSS, WebVTT); an SVG, HTML or JSON file
  is the worker's, read with `sandboxFiles`, and a vector graphic is an inline `<svg>`.
- The three go to [`start()`](#startapp-grants) as one value, the app (`{ html, entry, files }`), and what you allow it
  (its host methods, `guestWrites`) as a second one, the grants: `start()` refuses a grant in the app, so a bundle read
  from data carries none by accident. A grant is whatever you pass as the second argument, and nothing stops you from
  passing a stored manifest there: write the grants in your own code, as `mountTodoApp` does. The files are validated as one batch, at most 1000 files and 8 MiB in all ([Limits](#limits)), and an
  `entry` that names no JavaScript file of them throws.

<!-- generated:begin example:sealed-app-html -->
```html
<link rel="stylesheet" href="app.css">
<h1><img src="logo.png" alt="" width="24" height="24"> Todo</h1>
<form id="add"><input id="new" name="text"> <button>Add</button></form>
<ul id="list"></ul>
<p><span id="count"></span> <span id="badge"></span></p>
```
<!-- generated:end -->

<!-- generated:begin example:sealed-app-css -->
```css
h1 { font: 600 18px sans-serif; color: rgb(34, 170, 119); }
li { list-style: none; font: 14px sans-serif; }
```
<!-- generated:end -->

### The host

`mountTodoApp` takes the container to mount in and your own id for the app (`appId`). It creates the app's own
`<web-sandbox>` there and returns `{ sandbox, stop }`: the element, to send it data (`pushAll`), and `stop()`, which ends
the app and removes the element. To run another app, mount it again: **an element is one app's for its life** ([below](#app-to-host)).

<!-- generated:begin example:sealed-app-host -->
```js
// The embedder's side: start the bundle with what you allow it, answer the app's calls, feed it data.
const MAX_TODOS = 1000; // the app stops adding at the same number (app.js)

// An element runs one app, given once with start(): a second start() on it throws, so each mount makes its own element in
// `container` and returns it with stop(), which ends the app and removes the element; to run another app, call
// mountTodoApp again. `appId` is yours: your own id for this app, never a name the bundle gives itself. It keys the app's
// state in your store, so one app is never handed another's.
export async function mountTodoApp(container, { bundle, appId, store }) {
    const key = `todos:${appId}`;
    const sandbox = document.createElement('web-sandbox');
    let running = true;

    // Built before anything that can fail. After stop() the element is gone: whatever an earlier handler still holds
    // reaches nothing, and the flag keeps a handler that started before it from writing to your store.
    const stop = () => {
        running = false;
        sandbox.terminate();
        sandbox.remove();
    };

    // The app's call runs here with your page's rights, and its argument is the app's data: check its type and size, and
    // keep a copy of what you expect, not the object itself. Array.from visits every index, so a sparse array cannot
    // store holes.
    const save = async (todos) => {
        if (!Array.isArray(todos) || todos.length > MAX_TODOS) throw new Error(`save: expected at most ${MAX_TODOS} todos`);
        const clean = Array.from(todos, (todo) => {
            if (typeof todo?.text !== 'string' || todo.text.length > 200 || typeof todo.done !== 'boolean') throw new Error('save: bad todo');
            return { text: todo.text, done: todo.done };
        });
        // A call that started before stop() runs on: only its answer is dropped. Check the flag right before the write.
        if (!running) return;
        await store.setItem(key, JSON.stringify(clean));
    };

    try {
        const get = (name) => fetch(`${bundle}/${name}`);
        // The app: what the bundle holds; start() refuses a grant in it. No mode: sealed.
        const app = {
            html: await (await get('app.html')).text(),
            entry: 'app.js',
            files: {
                'app.js': await (await get('app.js')).text(),
                'app.css': await (await get('app.css')).text(),
                'logo.png': new Uint8Array(await (await get('logo.png')).arrayBuffer()),
            },
        };
        // The grants: what you allow this app, written here. A grant is whatever this second argument holds, so it is
        // never read from the bundle.
        sandbox.start(app, { methods: { save }, guestWrites: true });
        container.append(sandbox);
        await sandbox.call('load', JSON.parse((await store.getItem(key)) ?? '[]')); // queued until the app is ready
    } catch (error) {
        stop(); // a mount that failed leaves nothing running
        throw error;
    }
    return { sandbox, stop }; // the element, to push data to (pushAll), and stop(), to end the app
}

// A stream: the host sends a batch when it has one, and the next only after the app took the last.
export async function pushAll(sandbox, todos, batchSize = 50) {
    for (let at = 0; at < todos.length; at += batchSize) await sandbox.call('push', todos.slice(at, at + batchSize));
}
```
<!-- generated:end -->

### The app

<!-- generated:begin example:sealed-app-guest -->
```js
let todos = [];
const MAX_TODOS = 1000; // the host refuses a longer list (host.js), so the app stops adding at the same number

// a refused save is shown to the user, never left as an unhandled rejection
const save = () => bridge.call('save', todos).catch((e) => sandboxView.text('count', `not saved: ${e.message}`));

async function show() {
    const open = todos.filter((todo) => !todo.done).length;
    sandboxView.render(todos.map((todo, i) =>
        `<li id="todo-${i}"><input type="checkbox" id="done-${i}"${todo.done ? ' checked' : ''}> <span id="text-${i}"></span></li>`).join(''), 'list');
    todos.forEach((todo, i) => sandboxView.text(`text-${i}`, todo.text)); // text, never markup: nothing to escape
    sandboxView.text('count', `${open} open`);

    // an image the app makes: drawn in the worker, written as a file, shown by its path
    const canvas = new OffscreenCanvas(60, 8);
    const context = canvas.getContext('2d');
    context.fillStyle = '#ddd';
    context.fillRect(0, 0, 60, 8);
    context.fillStyle = '#2a7';
    context.fillRect(0, 0, 60 * (todos.length - open) / Math.max(1, todos.length), 8);
    await sandboxFiles.write('progress.png', await canvas.convertToBlob({ type: 'image/png' }));
    sandboxView.render('<img src="progress.png" alt="progress" width="60" height="8">', 'badge');
}

// host -> app
bridge.expose('load', (saved) => { todos = saved; return show(); });
bridge.expose('push', (batch) => { todos.push(...batch); return show(); });

// user -> app -> host
sandboxView.on('submit', 'add', (event) => {
    const text = event.form.find(([name]) => name === 'text')[1].trim().slice(0, 200);
    if (text === '') return;
    if (todos.length >= MAX_TODOS) return void sandboxView.text('count', `the list is full (${MAX_TODOS} todos)`);
    todos.push({ text, done: false });
    sandboxView.set('new', { value: '' });
    show().then(save);
});
sandboxView.on('change', 'list', (event) => {
    todos[Number(event.ids[0].slice('done-'.length))].done = event.target.checked;
    show().then(save);
});
```
<!-- generated:end -->

### Host to app: data, commands and a stream

The app publishes methods with `bridge.expose()` and the host calls them with `sandbox.call(name, ...args)`: `load` hands
it the saved state, `push` a batch of todos. A call made while the sandbox is loading is queued and sent when it is ready,
which is why `mountTodoApp` can call `load` right after `start()`.

- **A stream is `push(batch)` called at the host's own pace.** Await each call (`pushAll`): it resolves when the app's
  method returns, so return the app's work (`return show()`) and the next batch goes out only after the app took the
  last. A handler that renders a lot is slowed by [the view's budgets](#a-the-long-run-bound), and awaiting is what keeps
  the host from queuing faster than the app can show.
- **Arguments and results are copied** (structured clone, not transferred): at most `RPC_MAX_BYTES` (33 MiB) a message, 256
  calls in flight per side, 30 s to answer unless `callWithTimeout()` says otherwise. A typed array or `DataView` crosses
  as what it shows, in both directions and at any depth: one that covers part of its buffer (`byteOffset` not 0, or
  `byteLength` less than its buffer's) arrives as the same kind of view over a new buffer that holds exactly its bytes,
  and one that covers its whole buffer crosses with that buffer. So a WebAssembly result passed as
  `HEAPU8.subarray(ptr, ptr + n)` sends `n` bytes, not the module's heap. Two views of one buffer arrive with a buffer
  each. A view of shared memory (a shared `WebAssembly.Memory`) is refused on Chromium and Firefox, and on WebKit, whose
  clone copies it into a plain buffer, it crosses with its own bytes like any view
  ([engine ledger](THREAT-MODEL.md#engine-shared-memory-view-clone)). Your calls to the app are not counted
  by [`callLimits`](#calllimits); the app's calls to you are (1000 a second and 64 MiB by default, its guest writes
  included). The refusals are the [`RpcErrorCode`s](#calls-rpcerrorcode) of [`call()`](#callmethod-args).

### App to host

The host gives its methods with `start()`'s grants (`methods: { save }`) and the app calls them with
`bridge.call(name, ...args)` (`save` above). A name the grants do not list is `UNKNOWN_METHOD` to the app, for the
element's whole life.

**Security note for embedders: a host method runs with your page's full rights, and its arguments are the app's data.**

- **Validate every argument**: its type, its length and the shape of what it holds, as `save` does, and keep a copy of what
  you expect (spread or a new object), not the object you were given.
- **Never pass the app's text to a sink that reads it as code or as an address**: not `innerHTML`, `eval`, `new Function`,
  `window.open`, `location` or a link `href`. Show it with `textContent`. When the app has to open a page, grant one
  method that takes a key, never an address, and opens the address your page holds for it (the
  [`openExternal` example](#sandboxview-strict-mode): a `Map` of keys to fixed URLs, an unknown key refused). An address
  you open is a request, and its path and query carry the app's data to that server.
- **Never expose a generic proxy**: no `fetch(url)`, no `get(key)`/`set(key, value)` over `localStorage` or IndexedDB, no
  `run(name, ...args)` dispatcher. Each method does one thing the app needs, to a destination you fixed (this app's own
  storage key, a listed endpoint), at a size you capped. Sealed mode has no network, so a method you grant is the only code
  of your page the app can run: a proxy hands it your page's network, cookies and storage.
- **Everything the app can send your page is the app's data and attacker text**, not only the arguments of your methods:
  its `sandbox-log` lines, the details of `violation` events (`blockedURI`, `sourceFile`), the paths of its guest
  writes (`fileswritten`, `listGuestWrites()`) and the height of its auto-resize ([Guest-chosen text](#guest-chosen-text)
  lists every text of the app's the API hands you). None of it is a request, and none can run
  code, but each is chosen by the app. Show it with `textContent` and never pass it to a URL or HTML sink, and do not
  forward it to a network sink, an error reporter or analytics (`fetch`, `navigator.sendBeacon`, a tracker's `capture()`)
  as if it were your page's own event: a sink the app's author can read makes what you forward a channel from the app to
  them, and a reporter of your own stores the text an attacker chose, with the library's console lines that quote some of
  it ([Guest text in your console](#guest-text-in-the-console)).
- **Never make a URL of the app's bytes with the app's type.** What the app wrote (`listGuestWrites()`) or returned (bytes
  from `call()`) becomes a document of your origin when its object URL is opened. A `Blob` or a `File` from the guest is
  refused wherever it arrives, at any depth: a host method's arguments (`ARGS_NOT_TRANSFERABLE`, before the method runs),
  the result of `call()` (`RESULT_NOT_TRANSFERABLE`) and a log line's arguments (replaced by a string that names it). The
  app must send its bytes (`Uint8Array`, `ArrayBuffer`), and your page decides what they are. A write's bytes have their
  ways out named: show an image in the sandbox view, or in an `<img>` from `content.image()`, which types it by its
  signature; offer anything else with `content.save()`, which saves it under the library's name
  ([Guest writes](#guest-writes)). Bytes from `call()` have neither: type an image yourself after checking its signature,
  and offer anything else as a download of an `application/octet-stream` blob under a name you chose.
- **What a failure tells the app.** A throw or rejection reaches it as `HANDLER_ERROR`, with one of three texts:
  - your own words, as you wrote them: a thrown string, or the message of a plain `Error` your code made
    (`throw new Error(text)`). Put nothing in it you would not tell the app;
  - for an error of the library's that your method lets through (a refusal of `commitGuestWrites()`, of your own
    `call()` to this app or to another element's, a `TypeError` of another element's `start()`), its
    code and a fixed text the library has for that code (`INVALID_PATH: …`, `TIMEOUT: …`), never its message: that
    message is for you, and quotes what you gave the library (your paths, your method names) or what another app
    answered your call;
  - for any other throw, such as the `SyntaxError` of a `JSON.parse` of your data, a `TypeError`, a `DOMException` or a
    subclass of `Error`, `the method failed (<name>)`, with no text of its own, because an engine's message quotes the
    data it was handling.

  A result that cannot be copied reaches it as `RESULT_NOT_TRANSFERABLE` with the library's text. Each text the app
  does not receive is written to your page's console (`console.warn`, once per call). That line can quote text the guest
  chose: the engine's message of a method that throws over the guest's arguments, a refused write's path ([Guest text in
  your console](#guest-text-in-the-console)); a reporter that captures the console collects it.
- **An element is one app's for its life; to run another app, use a new element.** `start()` gives an element its app
  once, and a second `start()` on it throws, whatever the element's state; no other member takes app content or a grant.
  The app's files, its host methods and every handle a host method holds (`sandbox.call`) belong to that element and so
  to that one app: they stay through `reset()`, `terminate()` and the element's removal, and no other app can reach
  them. `mountTodoApp` makes an element for each mount, and `stop()` terminates it and removes it. After `stop()`:
  - the app is ended and its element is out of the page: its pending guest writes are gone with it, and a `call()` that a
    handler of the app makes later on the element it holds is refused. It stays ended if code of your page inserts that
    element again: a terminated element builds nothing until `reset()` ([Lifecycle](#lifecycle));
  - a handler that was already running goes on, and the flag it checks right before it writes to your store (`running`
    above) is what keeps it from writing; nothing it does through the element reaches the next app;
  - the app's methods and files are gone with the element: there is nothing for the next app to call or read.

  `stop()` does not undo what a handler already did to your own state (a write that finished before it), and the flag
  covers your store, not other globals your handler uses.
- **A mount that fails leaves nothing running.** `mountTodoApp` builds `stop()` before anything that can fail (a fetch of
  the bundle, your store, the app's `load`) and calls it and rethrows on any failure, so the app of a failed mount is
  ended, its element removed and its methods unreachable. A `mount` of your own that returns only after `load` should do
  the same.
- **Key each app's state by an id you choose.** The store key carries your own id for the app (`appId` in the example),
  never a fixed key and never a name from the bundle: a fixed key hands every app mounted next the state of the last,
  and lets it overwrite it, on a new element as much as on the same one. The store is your page's, not the element's, so a
  new element does not separate it.
- **A handler that started outlives the app.** `terminate()`, `reset()` and the element's removal drop the answer of a call that
  is running; they do not stop the handler. A handler that writes (`save` here) should check a flag you clear when you
  stop the app, right before the write, and you should delete the app's data only after its handlers have settled.

### Saving the app's state

Two routes, and the host decides what is kept in both:

- **A `save` host method** (the example): the app sends its state as plain data and the host validates and stores it
  wherever it keeps apps (`localStorage` here), and hands it back with the next `load`. The rule above applies.
- **Guest writes**: with `guestWrites: true` the app writes files with `sandboxFiles.write()`, the host sees them in
  `listGuestWrites()` (and `fileswritten`), and `commitGuestWrites(writes)` makes the listed values it accepts files of the app for the
  next build, where the app reads them with `sandboxFiles.text()`. Treat what the app wrote as the app's data, its
  path as well as its bytes: check the size, parse it in a `try`, check its shape, show it with `textContent`.
  Only inert types commit without `{ code: true }`; leave code out for an app's data. The type is the library's for the
  path's extension, never the app's word: `evil.html` is `text/html`, and needs `{ code: true }`
  ([Guest writes](#guest-writes)). Committed files are the app's, on its element.

**`commitGuestWrites(writes)` commits what you listed, or nothing.** Give it the values you validated: each commits the
change it was listed from, with the bytes you checked, even when validating had to wait (an image decode, a digest). If
the app wrote again at one of their paths meanwhile, or a build discarded the pending writes, nothing is committed and it
returns `false`: list again, validate the new values, and commit those. Files you checked as a set are never committed
in part.

### Images the app makes

The view shows the **raster images the app wrote** (PNG, JPEG, GIF, WebP or AVIF, never SVG), by path, with no rebuild:
`progress.png` above is drawn on an `OffscreenCanvas` in the worker, written with `sandboxFiles.write()` (it needs
`guestWrites: true`) and named in the next `render()`. A later write to the path replaces the image. The view has no
`<canvas>`, so the pixels are made in the worker, or the host sends bytes with `call()` and the app writes them. The app's
own images are fixed at the build; see [Guest writes](#guest-writes) for what the view shows.

To show such an image **in your page** (outside the view), take it from `content.image()`, which types it by its
signature and answers `null` for anything that is not a raster image; offer anything else with `content.save()`, which
saves an `application/octet-stream` blob under a name the library chose. Never `new Blob([write.content.bytes()], { type })`
with the write's `type`, which the app chose by its path, and never open the URL in a tab or a frame:

```js
const write = sandbox.listGuestWrites().find((w) => w.path === 'progress.png' && w.change === 'write');
if (write === undefined) return; // the app has written nothing yet
const image = write.content.image(); // a Blob typed by the bytes' signature, or null; never SVG
if (image !== null) {
    img.src = URL.createObjectURL(image); // an <img> only, never a link target
    return;
}
// anything else the app made: the browser saves it, under a name the library chose
write.content.save();
```

(The snippet is the body of a function you call when the app's `fileswritten` fires, hence the `return`s.)

The app cannot `fetch()` its own files either: a sealed guest has no `fetch` (nor `XMLHttpRequest` or `WebSocket`), because sealed
mode has no network, so `typeof fetch === 'undefined'` and `fetch(sandboxFiles.url(path))` is a `ReferenceError`; feature-detect
rather than catch. Read them with `sandboxFiles.read()` or `text()`, which make no request.

### Input

`sandboxView.on(type, id, handler)` delivers the user's input to the app: the example reads a `submit` (the form's fields
arrive in `event.form`, as `[name, value]` pairs under the app's own names) and a `change` (the checkbox; `event.target.checked`), and clears the field with
`sandboxView.set('new', { value: '' })`; the whole [shape of the detail](#the-event-detail) is one block. The browser's autofill does not reach the app's form, and its fields carry only
what the user entered ([Forms and the browser's autofill](#forms-and-the-browsers-autofill)): a value the user did not
type is undone in the view before it is forwarded, and what a test tool does to a field depends on how its engine puts
the text there. Playwright's `fill()` is undone on Chromium and WebKit (a click then submitted the field as it was, empty);
on Firefox it inserts the text as trusted input in the field it has focused, which the view takes as the user's text in
the field the user is in (the `userField` residual of the [autofill](#forms-and-the-browsers-autofill) row), so the app
receives `input`, `change` and the value. A value an extension sets is undone or taken by the same rule. Drive the view
with keyboard events (`keyboard.type()`, `press()`) in the field on every engine, and look for the DOM in the served file's
frame's first child frame ([the two frames](#the-two-frames)).
For drag and drop, sliders, gestures and virtual lists use the pointer, wheel and scroll events with the `pointerCapture`,
`rect` and `preventDefault` options, and answer with `set(id, { css, scroll })`: [Pointer, wheel, scroll and focus
input](#sandboxview-strict-mode) describes them, and [research 23](research/23_view_input/README.md) measures them.

### What a sealed app cannot do

| It cannot | The way out |
| :--- | :--- |
| Reach the network: `fetch`, `XMLHttpRequest` and `WebSocket` are not there (`typeof fetch === 'undefined'`), nor is an `<img>` or a font from a URL | `mode: 'strict'` with [`origins`](#origins) or [`fetchBridge`](#fetchbridge), or have the host fetch and pass the data with `call()`, or register it as a file |
| Run a `<script>` or a handler in `html` | put the code in `entry` |
| Use a `<canvas>`, SVG animation, SVG filters, `contenteditable`, popovers | draw with `OffscreenCanvas` and write a raster image; inline `<svg>` for static vector graphics; `<textarea>` or `<input>` for editing; CSS animations with [`allowAnimations`](#allowanimations-and-allowautoplay) |
| Use WebAssembly (`WebAssembly` is removed from the worker, [research 24](research/24_sealed_mode/README.md)) | write the code in JavaScript. A module **you** wrote and trust may run in your page and hand its results over with `call()` as copies of exactly the bytes they cover (a view arrives with a buffer of its own bytes, not the module's heap). Never the app's own module: running the app's code in your page gives it your page's rights, and the JavaScript glue a toolchain such as Emscripten ships would run as your page |
| Evaluate strings (`eval`, `new Function`, a timer given a string: each throws the library's `EvalError`) or call `execute()` | write the code in the entry. `mode: 'strict'` with `scriptUnsafe`, for testing: sealed mode refuses it, because a string run as code is checked against your page's policy, which reports the refusal with its text to the guest and with the string to your report endpoint |
| Load a module with `import()` (the build refuses an entry whose text holds `import` followed by `(` or `.`, in a string or a comment too, with the reason `entryImport`) | bundle the modules into the entry |
| Open a link or a window by itself | list the URL in [`links`](#links): the user's click on a link to it opens it in a new tab; or an exposed method that takes a key and opens the address you hold for it (the `openExternal` example), which lets the app choose the moment within the browser's 5 seconds of any click ([research 30](research/30_links_popup/README.md)) |
| Be stopped by a deadline of `execute()` (`workerExecutionTimeout` is ignored: sealed mode has no `execute()`) | an app that loops is bounded by `watchdogTimeout` (the sandbox ends when the worker stops answering), and `terminate()` ends it at any time |

---

## Limits

<!-- generated:begin limits -->
| Limit | Value | Exported constant |
| :--- | :--- | :--- |
| Inbound calls running at once, per side and environment | 256 | `MAX_INBOUND_IN_FLIGHT` |
| Guest calls per second, per environment (any one-second window; default of `callLimits.maxPerSecond`) | 1000 | — |
| Bytes of guest calls per second, per environment (any one-second window; default of `callLimits.maxBytesPerSecond`) | 67108864 (64 MiB) | — |
| Default call timeout (ms) | 30000 | — |
| Characters of the kind a message names when it refuses a value it does not know (a guest chooses the tag; the name is cut) | 64 | — |
| Objects a log line is walked through to turn its errors into plain records (an error past it stays, and the measure names it as unsupported) | 10000 | — |
| Levels of that walk | 64 | — |
| Characters of a method name | 256 | — |
| Characters of an error message a call carries | 65536 | — |
| Guest log lines per second, per environment | 1000 | `LOG_EVENTS_PER_SECOND` |
| Guest log lines kept until the guest is connected | 1000 (and 4 MiB) | — |
| Library lines (`own`: its Ready line and the relay's warnings) the host dispatches outside the guest's log window, per environment; past it a marked line counts as the guest's | 4 | — |
| Arguments kept per log line | 64 | `LOG_MAX_ARGS` |
| Characters kept per string log argument | 65536 | `LOG_MAX_STRING` |
| Bytes per log line, all arguments together | 1048576 (1 MiB) | — |
| Bytes of guest log lines sent per second | 4194304 (4 MiB) | — |
| Uncaught errors and unhandled rejections per second, per environment (sealed, strict and worker mode; rejections handled later included); past it the sandbox ends | 1000 | — |
| Characters of uncaught errors and unhandled rejections per second, per environment (sealed, strict and worker mode; the name and message of an error, the text of a primitive); past it the sandbox ends | 1048576 | — |
| Bytes per RPC message (arguments, or a result) | 34603008 (33 MiB) | — |
| Bytes of arguments in inbound calls running at once, per side and environment | 67108864 (64 MiB) | — |
| `violation` events per environment (strict mode: per source, and per directive for the view) | 100 | `VIOLATION_EVENT_LIMIT` |
| Auto-size: tallest height (px) | 100000 | `AUTO_RESIZE_MAX_HEIGHT` |
| Auto-size: height changes per second (and at most one per frame) | 30 | `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` |
| Auto-size: a growth of the height is held while the user's pointer is over the element, and this long after it left (ms) | 500 | — |
| URLs of `links` | 32 | `MAX_LINKS` |
| Characters of a URL of `links` | 2048 | — |
| Tabs one element opens for `links` in any one-second window | 2 | `LINK_TABS_PER_SECOND` |
| Longest wait for the user's activation to reach the host page before a listed link's tab is asked for (ms) | 500 | — |
| Strict: characters per `sandboxView.render()`, `text()` or `set()` value, and of `html` (the initial view) | 262144 | `VIEW_RENDER_MAX_LENGTH` |
| Strict: characters of a render or event target id | 1024 | — |
| Strict: elements in the view | 50000 | — |
| Strict: characters in the view (its body's serialization) | 1048576 | — |
| Strict: characters of markup the view parses per second | 1048576 | — |
| Strict: time the view spends applying operations per second, their layout and rendering included (ms) | 200 | — |
| Strict: longest operation of the view, its layout and rendering included (ms; a longer one is an overrun, and the second within the next row's window ends the sandbox) | 2000 | — |
| Strict: window of the view's repeated-overrun rule (ms, from the first of two overruns) | 300000 | — |
| Strict: URL-bearing attributes in the view (`src`, `srcset`, `poster`, `<link>`'s `href`) | 1000 | — |
| Strict: loads of the view per second (URL-bearing attributes rendered, and every other load or refused load the browser reports) | 200 | — |
| Strict: distinct URLs one view loads, over its life | 10000 | — |
| Strict: nesting depth below the view's body | 256 | — |
| Strict: nesting of blocks and functions in a CSS text of the guest's (a registered stylesheet, a `<style>`, a `style` attribute, a `set({ css })` value); an app whose CSS nests deeper is refused with `cssTooDeep`: a registered stylesheet or the `html`'s CSS ends the build before the entry runs, a later text ends the sandbox with nothing of its operation applied | 256 | — |
| Strict: characters of one event detail, all strings together | 262144 | — |
| Strict: frames of the view's events the worker has not acknowledged, past which the view holds pointer moves, wheel and scroll events back, coalesced (at most one per pointer or element, sent at most once per animation frame) | 1 | `VIEW_INPUT_IN_FLIGHT` |
| Strict: style properties one `sandboxView.set(id, { css })` names | 16 | — |
| Strict: characters of one style value (or custom property name) of `set({ css })` | 1024 | — |
| Strict: view liveness budget (ms) | 5000 | `VIEW_LIVENESS_TIMEOUT_MS` |
| Longest `loading`, until the guest checks in (ms of host time) | 5000 | `LOAD_TIMEOUT_MS` |
| Smallest `watchdogTimeout` besides `0` (off); a smaller one makes `start()` throw (ms) | 1000 | — |
| `workerExecutionTimeout`: how long the event loop may stay busy past a deadline (ms) | 1000 | `EXECUTION_TIMEOUT_GRACE_MS` |
| Files: total bytes | 8388608 (8 MiB) | — |
| Sealed: bytes of the files as the view rewrites them (a slot of a registered stylesheet as its URL, a URL it cuts as `""`); past it the build ends with `viewFilesTooLarge` | 8388608 (8 MiB) | — |
| Files: count | 1000 | — |
| Files: path length | 256 | — |
| Fetch: default `maxBytes` | 1048576 (1 MiB) | — |
| Fetch: largest `maxBytes` | 33554432 (32 MiB) | — |
| Fetch: default `timeoutMs` | 10000 | — |
| Fetch: largest `timeoutMs` | 120000 | — |
| Fetch: default `maxConcurrent` | 4 | — |
| Fetch: largest `maxConcurrent` | 16 | — |
| Fetch: headers of one `sandboxFetch()` request | 64 | — |
| Fetch: characters of a request header value | 8192 | — |
| Fetch: characters of a URL, as written and as parsed | 8192 | — |
| Fetch: characters of a response's status text and headers, together | 262144 | — |
| Guest writes: requests per second, per environment | 100 | `GUEST_WRITES_PER_SECOND` |
| Guest writes: bytes per second, per environment | 8388608 (8 MiB) | `GUEST_WRITE_BYTES_PER_SECOND` |
<!-- generated:end -->

The same limits by channel of guest activity, each with the test that checks it: [Budgets](#budgets).

**What the byte measure counts.** The byte limits above (a log line, an RPC message, the arguments of calls running at
once) are measured with the one measure of `call()`, on the snapshot a sender posts, which is the only form of a value that
leaves a sandbox. It is a closed set of kinds, and counts every field the receiver is handed. Every object, of any kind, costs 16, and an
object met again 8. A string costs two bytes a code unit plus 8; a `BigInt` its two's-complement bytes plus 8 (found by its
hexadecimal digits); any other primitive 8. A plain object adds its keys, each like a string, and their values; a `Map`
16 an entry and its key and value; a `Set` 8 an entry and its value; a `Date` nothing more; a `RegExp` two bytes a character
of its source plus 24; an array the more of its `length` times 8 and its keys, so a sparse array of 2**32 - 1 slots is past
every limit; an `ArrayBuffer` its byte length; a typed array or a `DataView` its whole buffer, once (in an RPC message a view
that covers part of its buffer has already been given a buffer of its own bytes). Any other kind is refused as
unsupported, with its kind named: an `Error`, an `ImageData`, a `SharedArrayBuffer`, a `Blob` or a `File`, and a resizable
`ArrayBuffer` (`resizable ArrayBuffer`), whose clone keeps its maximum length, which its byte length does not count, and
a typed array or a `DataView` over one. The guest's own sender refuses one before it posts (its broker and console relay
measure the copy they would send), so no message of the library's carries one to your page. What a browser does with
a resizable buffer before any receiver can measure it (Chromium reserves its maximum while it clones or deserialises
one, in the guest's own worker too) is the browser's, bounded by nothing the library states ([S89](backlog/S89.md#s89)).
A `Blob` or a
`File` from the guest is refused wherever it arrives, at any depth (I7): its type is the guest's, and a `blob:` URL made of
it in your page is a document of your origin, so the guest must send its bytes (`Uint8Array`, `ArrayBuffer`). The library's
own walks of a delivered value follow its own keys, never an array's `length`.

---

## Budgets

Every channel through which guest activity makes the host page, the view or the network do work, with its bounds in
count, bytes and time, the constant behind each, the bound on what it costs the host page, what it reaches of the network
in sealed mode (nothing, but the URLs you list in [`links`](#links), on the user's click), where its bounds are
enforced, and the test that checks it. A channel with no bound in one of the three says why in that cell. Where it is
enforced is the element on your page, the view (which runs no guest code), or the guest's own realm, which the guest
shares with the library's bootstrap and can bend: a bound enforced there alone names the path that counts it, which
nothing in the guest's realm can skip or switch off. The table is `CHANNEL_BUDGETS` of
`src/lib/egress.ts` rendered with the code's values (`test/unit/budgets.test.ts` keeps the rest equal), next to the egress
table of every surface those channels cross: a surface that relays, budgets or caps and is no channel's fails that test.

It is also where a documented cost to the host page lives: a finding whose only effect is that the guest slows the host
page, within a stated bound the embedder can end, is fixed by that bound in the cost column (for the strict view, by
[The view's cost to the host page](#the-views-cost-to-the-host-page)). The cost column states bounds only: a share, a cap
or a constant. Measured figures stand in the note under the table, with their date and engines.

<!-- generated:begin budgets -->
| Channel | Count | Bytes | Time | Bound on the cost to the host page | Network in sealed mode | Enforced in | Test |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Guest log lines, to `sandbox-log`: the console relay, and the uncaught errors and rejections it relays | `LOG_EVENTS_PER_SECOND` (1000) lines in any second, counted by the guest and again by the host; `LOG_MAX_ARGS` (64) arguments a line | `LOG_MAX_BYTES` (1048576) a line, measured by both ends, placeholders included; `LOG_BYTES_PER_SECOND` (4194304) a second, by the guest; a string argument cut at `LOG_MAX_STRING` (65536) characters | none of its own: one event a line | none beyond the count and the bytes | none: the lines reach the host page only | the guest's realm, the element | test/unit/relay-and-rpc-budgets.test.ts (R1:R3-3); test/unit/structural.test.ts; test/e2e/guest-console.spec.ts (BD15:REALM-1) |
| Uncaught errors and unhandled rejections of the guest's worker, which the browser reports (sealed, strict and worker mode) | `UNCAUGHT_PER_SECOND` (1000) in any second, rejections handled later included; past it the sandbox ends | `UNCAUGHT_CHARACTERS_PER_SECOND` (1048576) characters in any second, of an object's or a function's name and message, and of a primitive's text (a symbol's description, a bigint's digits), whatever its type; past it the sandbox ends | none of its own: the count and the characters | Firefox reports each on the host page's thread, cancelled or not: bounded by the count and the characters, and past them the sandbox ends; one report is not bounded, since the browser makes it before the sandbox can end | none | the guest's realm alone, on a path nothing in the guest's realm can skip or switch off: `eventField`, `fieldOf`, `charactersOf`, `lengthOf`, `symbolCharacters`, `bigintCharacters`, `countUncaught` (in-sandbox-script.ts) | test/e2e/error-cost-and-queued-calls.spec.ts (R5:N-1); test/unit/egress.test.ts; test/e2e/uncaught-poisoned-fields.spec.ts (BD15:REALM-2) |
| Calls the guest makes (`bridge.call`), to the embedder's methods | `callLimits.maxPerSecond` in any second, by default `GUEST_CALLS_PER_SECOND` (1000), counted by the guest and again by the host; `MAX_INBOUND_IN_FLIGHT` (256) running at once | `RPC_MAX_BYTES` (34603008) a call, its whole frame measured by both ends; `callLimits.maxBytesPerSecond` a second, by default `GUEST_CALL_BYTES_PER_SECOND` (67108864); `RPC_MAX_INBOUND_BYTES` (67108864) of arguments running at once; a method name of at most `MAX_NAME_LENGTH` (256) characters | none of its own: the embedder's methods run as long as they take | none beyond the count and the bytes | none of the library's: the only code of the host page the guest can run is the embedder's methods, so they are all it can reach | the guest's realm, the element | test/unit/rpc-bounds-and-call-limits.test.ts (R3:M-2, R3:C-1); test/unit/config-schema.test.ts; test/unit/rate-limit.prop.test.ts |
| Answers to the host's calls (`bridge.expose`) | one a call the host made, for the answers the broker is asked for: the host's pending calls; a guest can post answers nobody asked for outside this count (S108, open) | `RPC_MAX_BYTES` (34603008) an answer, measured by both ends; an error text cut at `MAX_TEXT_LENGTH` (65536) characters by both ends | the host's call timeout (`callWithTimeout`; by default `DEFAULT_TIMEOUT_MS` (30000) ms) | none beyond the host's pending calls and the bytes | none | the guest's realm, the element | test/unit/rpc-bounds-and-call-limits.test.ts (R3:C-1); test/unit/structural.test.ts |
| Guest writes (`sandboxFiles.write`, `remove`) | `GUEST_WRITES_PER_SECOND` (100) requests in any second, and each as a call; what is kept, at most `MAX_FILES` (1000) files with the registered ones | `GUEST_WRITE_BYTES_PER_SECOND` (8388608) in any second; what is kept, at most `MAX_TOTAL_BYTES` (8388608) with the registered files | none of its own: the count and the bytes | none beyond the count and the bytes | none: the host keeps them | the element | test/unit/guest-writes.test.ts; test/e2e/guest-writes.spec.ts |
| `sandboxFetch()`: a request the host decides and the bridge's frame makes, on the guest's behalf | `fetchBridge.maxConcurrent` at once, at most `MAX_MAX_CONCURRENT` (16); and each as a call | `fetchBridge.maxBytes` a response, at most `MAX_MAX_BYTES` (33554432); its status text and headers at most `MAX_RESPONSE_HEAD` (262144) characters together | `fetchBridge.timeoutMs` a request, at most `MAX_TIMEOUT_MS` (120000) ms | none beyond the count, the bytes and the time: each request is one fetch of the bridge's frame (an opaque origin: no Service Worker, no wrapper of the host page's), its body crossing to the host page one chunk at a time, as the host reads it | none: `sandboxFetch()` rejects in the guest with `FETCH_NOT_ALLOWED` and sends nothing; no bridge frame is built | the element | src/lib/fetch-bridge.test.ts; test/e2e/fetch-bridge.spec.ts; test/e2e/fetch-bridge-isolation.spec.ts; test/unit/sealed-build.test.ts; test/e2e/sealed-no-network.spec.ts |
| CSP violation reports, to `violation` | `VIOLATION_EVENT_LIMIT` (100) events an environment (strict mode: per source, and per directive for the view) | each string cut at `VIOLATION_MAX_STRING` (2048) characters before it is posted, by the bootstrap and by the view, and again by the host on receipt | none of its own: the count | none beyond the count | none from the worker: every request the guest tries is refused by the library and reported here, the request gate's refusals included, and no string runs as code and no entry calls `import()`, so no refusing check is asked and no report is sent for what the worker did (INHERITED_CONTEXT.cspReporting). The host page's own policy does not reach the view or its worker, so its report endpoint receives nothing from them. The view runs no guest code, and keeps no URL of the guest's but a registered file's it minted (keepsUrl, BD7:ISO-1: in markup, in CSS, in a registered stylesheet), and applies the guest's styles through the CSSOM, which no `style-src` checks: the only report that can still reach an endpoint is one a policy on the served file's response makes, for a load of a registered file, naming `blob`; the view reports what it dropped here, to the element | the guest's realm, the view, the element | src/lib/in-sandbox-script.test.ts (violation reports); test/e2e/violations.spec.ts; test/unit/structural.test.ts; test/e2e/sealed-no-network.spec.ts |
| Content heights (`autoResize`), to the frame's height | `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` (30) a second, and one a frame | a number, at most `AUTO_RESIZE_MAX_HEIGHT` (100000) px | one relayout of the host page's frame a change; after the first size, only a growth is a change (the height never decreases within one environment, so no change moves the host page's content up under a pointer over the element), and a growth is held while the user's pointer is over the element, a press that began there included, and `AUTO_RESIZE_POINTER_QUIET_MS` (500) ms after it left (only the tallest is kept) | a cap: `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` (30) relayouts of the host page's frame a second | none | the element | src/lib/auto-resize.test.ts; test/e2e/auto-resize.spec.ts |
| Liveness answers (PONG, VIEW_PONG), to the host's probes | one a probe of the host's | a number | `VIEW_LIVENESS_TIMEOUT_MS` (5000) ms for the view to answer; `EXECUTION_TIMEOUT_GRACE_MS` (1000) ms past a deadline for the worker (`workerExecutionTimeout`) | none: the library's own | none | the element | src/lib/watchdog.test.ts; test/e2e/watchdog.spec.ts |
| Strict: the guest's error texts the view relays (GUEST_ERROR, GUEST_UNCAUGHT), to `sandbox-log` | `LOG_EVENTS_PER_SECOND` (1000) a second, counted in the view | each cut at `VIEW_OPTIONS.guestText.maxLength` (2048) characters in the view, before it is posted; each uncaught one counted whole against `UNCAUGHT_CHARACTERS_PER_SECOND` (1048576) characters in any second, as the worker counts the ones it sees (WebKit mutes those of a revoked script there); past it the sandbox ends | none of its own: one line each | none beyond the count and the bytes | none | the view | test/unit/rpc-bounds-and-call-limits.test.ts (R3:C-4); test/e2e/worker-port-and-view-cost.spec.ts (R4:M-5) |
| Strict: the view's operations (`sandboxView.render`, `text`, `set`) | one at a time; the body holds at most `VIEW_MAX_ELEMENTS` (50000) elements, `VIEW_MAX_DEPTH` (256) deep; a set names at most `VIEW_SET_STYLE_LIMITS.maxProperties` (16) style properties | `VIEW_RENDER_MAX_LENGTH` (262144) characters an operation, a style value `VIEW_SET_STYLE_LIMITS.maxValue` (1024); `VIEW_RENDER_CHARACTERS_PER_SECOND` (1048576) a second; `VIEW_MAX_CHARACTERS` (1048576) in the body | `VIEW_APPLY_MS_PER_SECOND` (200) ms a second on average, each operation charged in full; the second operation past `VIEW_MAX_OPERATION_MS` (2000) ms within `VIEW_OVERRUN_WINDOW_MS` (300000) ms ends the sandbox | a share: at most `VIEW_APPLY_MS_PER_SECOND` (200) ms of each second, averaged; see [The view's cost to the host page](#the-views-cost-to-the-host-page) | none | the view | test/e2e/view-bound.spec.ts; test/e2e/view-budget.spec.ts; test/unit/view-budget.prop.test.ts; test/unit/view-input.test.ts (set({ css })) |
| Strict: the view's loads (URL attributes, CSS, and what the browser reports) | `VIEW_URLS_PER_SECOND` (200) a second, each charged before it can start; `VIEW_MAX_URLS` (1000) URL attributes in the body; `VIEW_MAX_DISTINCT_URLS` (10000) distinct URLs over the view's life | what the policy's origins serve: no budget of the library's | none of its own: the rate | a rate: at most `VIEW_URLS_PER_SECOND` (200) loads a second; see [The view's cost to the host page](#the-views-cost-to-the-host-page) | none: `blob:` loads of registered files and guest writes only; the view's policy has no network source, and the renderer drops every network URL before the browser sees it | the view | test/e2e/worker-port-and-view-cost.spec.ts (R4:M-2); test/e2e/strict-view-budget.spec.ts; test/unit/view-css-loads.test.ts; test/unit/view-budget.prop.test.ts; test/unit/sealed-build.test.ts; test/e2e/sealed-no-network.spec.ts |
| Strict: the view's events, to the guest's `sandboxView.on` handlers | of the types a handler listens to: the discrete ones as they are raised (by the user; `focusin` and `focusout` also by the guest's `set({ focus })`, one `set` a flush); pointer moves, wheel and scroll events coalesced to one per pointer or element, sent at most once per animation frame while fewer than `VIEW_INPUT_IN_FLIGHT` (1) frames are unacknowledged; `VIEW_EVENT_LIMITS.maxIds` (32) ids and `VIEW_EVENT_LIMITS.maxFields` (1000) form fields a detail | each string cut at `VIEW_EVENT_LIMITS.maxString` (65536) characters, all of one frame at `VIEW_EVENT_LIMITS.maxTotal` (262144); the rest numbers and constants | the event path charged to the view's `VIEW_APPLY_MS_PER_SECOND` (200) ms a second; continuous events wait while that budget is in debt | within the view's share: at most `VIEW_APPLY_MS_PER_SECOND` (200) ms of each second, averaged, with its operations; see [The view's cost to the host page](#the-views-cost-to-the-host-page) | none | the view | test/e2e/strict-events.spec.ts; test/e2e/strict-pointer-events.spec.ts; test/e2e/strict-scroll-and-wheel.spec.ts; test/e2e/strict-focus-events.spec.ts; test/unit/view-input.test.ts |
| Strict: the view's overrun notices (VIEW_FIRST_OVERRUN, VIEW_OVERRUN), to `sandbox-log` and `terminated` | a first overrun's at most once per 9 s of its debt, and one host line an environment; the second ends the sandbox | none: no field | none of its own: the count | a stall past `VIEW_MAX_OPERATION_MS` (2000) ms at most once per `VIEW_OVERRUN_WINDOW_MS` (300000) ms beyond the first; see [The view's cost to the host page](#the-views-cost-to-the-host-page) | none | the view | test/unit/strict-view-budget.test.ts (the repeated-overrun rule); test/e2e/view-bound.spec.ts |
| Strict and sealed: the user's click on a link the view marked (`links`), to a new tab of a listed URL | one request a user action: a trusted click on a marked link, sent by the view, and none while a key is held (a repeat's click is none); at most `LINK_TABS_PER_SECOND` (2) tabs in any one-second window per element, counted by the host page, whatever the browser allows; none without a user activation; at most `MAX_LINKS` (32) URLs listed | an index of the list, an integer: a choice among the listed URLs, at most log₂ of their number in bits a user action (5 at `MAX_LINKS` (32)), and at most `LINK_TABS_PER_SECOND` (2) times that in any second; no text of the guest's is part of the URL | the user's action: each request is a click on the link itself, or Enter on it while it has the focus; the app chooses which listed URL each link carries, and which link is under the pointer or has the focus when the user acts, and the browser allows the tab for its 5 seconds of activation | one `window.open` a request, and a tab only for a click; the marking (each link's href looked up once among the listed URLs) and the click's walk to its link (at most `VIEW_MAX_DEPTH` (256) elements) run in the view, within its share of at most `VIEW_APPLY_MS_PER_SECOND` (200) ms of each second; see [The view's cost to the host page](#the-views-cost-to-the-host-page) | only the URLs the embedder lists in `links`: each a new tab of the browser's, opened by the host page with no opener and no referrer, on the user's click; what a listed site's server learns is which listed URL the click carried, and when | the view, the element | test/unit/links.test.ts; test/unit/view-links.test.ts; test/e2e/links.spec.ts; test/e2e/links-popup-blocker.spec.ts |
| Cooperative: the guest's own document | none: the guest runs on the host page's thread wherever the engine puts its frame there | none | none: one loop can freeze the host page ([Modes](#modes)) | unbounded: a cooperative-mode limit | not a channel of sealed mode | nowhere: the channel has no bound | docs/API.md (cooperative-mode limits) |
<!-- generated:end -->

**What `terminate()` waits for.** It ends any flood, but only after the reports already queued are processed (a queue the
counts and bytes above bound); and where the view shares the host page's thread it cannot run during a stall of the view
([(b)](#b-the-single-operation-bound)).

<!-- describes: budgets sig:b518 -->
**Measured figures** (examples within the bounds above, not part of them): on Firefox (Playwright 1.58.1's build), on a
shared 4-core VM, 2026-10-19 ([R5:N-1](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-n-1)), the uncaught errors and
rejections of the second row cost the host page's thread: 1000 cancelled a second, idle; 1000 handled a tick later, 4–7%
busy; 1 Mi characters a second, 6% busy. One rejection of 16 Mi characters took about 0.5 s, after which the sandbox
ended. Rejected symbols of 16 Mi or 256 Ki characters of description (2026-12-19), and bigints of 9 633 digits
(2026-12-23), one a timer tick, end the sandbox by the characters, the host page idle, on all three engines (Playwright
1.65.1's builds). Bigints of 60 206 digits did not on Firefox in CI: the relay's decimal text of each took the guest's
worker 47 ms or more, which paced it below the budget, and the host page stayed idle. The strict view's figures are in
[its own section](#the-views-cost-to-the-host-page). The marking of `links` (Playwright 1.65.1's builds, shared 4-core
VM, 2026-11-19, `test/e2e/links.spec.ts`): a render of 262 075 characters of 4 765 links, every one looked up among 32
listed URLs and missing them all, parsed and cleaned in 20.9 ms against 20.4 ms with no list on Chromium, 23.3 ms
against 23.7 ms on Firefox and 26.8 ms against 25.2 ms on WebKit, inside the view's time budget; the walk of a click
from an element 256 deep to its link, 38 to 58 µs. The listeners' costs are in [Measured figures](#measured-listeners).
A held growth keeps one height, the tallest, however many reports arrive.

---

## The view's cost to the host page

Strict mode's one statement of what the view can cost the thread it runs on. Every other place that speaks
of the view's cost ([the mode limits](#what-sealed-and-strict-mode-do-not-cover), [ADR-005](ADR-005-strict-mode.md),
the comments of `src/lib/in-sandbox-view.ts`) links here. `test/e2e/view-bound.spec.ts` measures (a) and (b) on every
engine CI runs, and `test/unit/view-bound.test.ts` keeps the constants named below equal to the code's. The view's
channels, with the other channels of guest activity, are in [Budgets](#budgets).

Measured on headless Playwright 1.58.1 (Chromium's headless shell, Firefox, WebKit) on a shared 4-core VM, 2026-10-19,
unless a row names another source. **These figures predate the served view:** they were taken before sealed mode's view
became the served file ([ADR-010](ADR-010-served-document.md)), and the suite that asserts the bounds
(`test/e2e/view-bound.spec.ts`) now runs on Playwright 1.65.1; they have not been taken again. The shapes are what the statement rests on; the absolute numbers are that machine's.
Busy share is `1 − ticks / idle ticks` of a 10 ms interval on the host page, the idle baseline the best of 3 windows on
the same page right before, the loaded figure the best of 2 windows once the flood is under way (the table below). The
suite asserts with each loaded window between two such baselines, taken with the flood paused, against their mean, so
that the machine's other load is the same in the baseline as in the window.

**Where it applies.** The bound is on the thread the view runs on ([research 16](research/16_view_isolation/README.md)):

| Engine and build | The view runs on | So the bound is on |
| :--- | :--- | :--- |
| Desktop Chromium 127+ (`IsolateSandboxedIframes`) | a process apart from the host page's, shared with the page's other sandboxed frames | that process (so another sandbox's work can stall this view, [S79](backlog/S79.md#s79)); the host page's thread gets only the view's bounded notices (VIOLATION, GUEST_ERROR, RESIZE) |
| Chromium's headless shell, Chromium with that isolation off | the host page's thread | the host page's thread |
| Firefox (Fission isolates only cross-site frames; the view is placed with the site that made it) | the host page's thread | the host page's thread |
| WebKit and Safari (no site isolation) | the host page's thread | the host page's thread |
| Android WebView (no out-of-process frames); Chromium on Android isolates partially | the host page's thread | the host page's thread |

### (a) The long-run bound

<!-- describes: limit:VIEW_APPLY_MS_PER_SECOND, limit:VIEW_URLS_PER_SECOND, limit:VIEW_MAX_URLS, limit:VIEW_MAX_DISTINCT_URLS, limit:VIEW_INPUT_IN_FLIGHT sig:51d3bdbaf2f0e7833309 -->
For operations (a `render()`, `text()` or `set()` applied), whatever each costs (an overrun of (b) is charged in full
like any other), the view's share of the thread, averaged over runs long against a second, is at most

- **20%**: `VIEW_APPLY_MS_PER_SECOND` (200) ms per second of the view's own time: each operation's flush, the layout it
  forces and the rendering update after it, measured and charged in full, however long;
- **plus the browser's work on the view's loads**, which the meter cannot see (fetching, decoding and laying out an
  image, a CSS background or a font; processing a refusal): at most `VIEW_URLS_PER_SECOND` (200) loads a second, each
  measured at about 1 ms of the host page's thread or less (one render of 4 000 new admitted images: Chromium 52%,
  Firefox 46% busy over the 8 s after it; [research 16](research/16_view_isolation/README.md#what-the-browser-does-with-a-renders-urls)),
  so at most **20 points** more for a guest that loads, and none for one that does not.

That is 20% for a view that loads nothing and 40% for one that loads at the rate, on every engine where the view shares
the thread. It is an average, not a cap on each second: an operation is charged after it ran, so a single second can
hold more (398–553 ms of operations of at most 200 ms, simulated: [research 17](research/17_formal_methods/README.md)).

Every load is charged before the browser can start it: a render's URL attributes when it is rendered, and what the CSS
an operation applies can load when the operation is applied, counted from that CSS's text (each `url(`, `image-set(`,
`image(`, `cross-fade(` and `src(`, and a second's worth for each `@import` and stylesheet `<link>`); a load the
platform reports later takes from that prepayment, kept up to a second's worth, and is charged only past it. An
operation is applied only while the load budget is not in debt. So, with R the rate (`VIEW_URLS_PER_SECOND`, 200), the
loads the view's document starts over any t seconds number at most

- R·t + R: the rate, and the second's worth the budget holds;
- plus one operation's own charge, which may take the budget into debt: at most `VIEW_MAX_URLS` attributes and its
  CSS's count;
- plus R: the prepayment carried into the interval, which loads reported in it take before they are charged;
- plus what CSS already in the view loads past what was prepaid for it (a rule that matches only later: elements a
  later render inserts, a media query, a state such as `:hover`; an `image-set()` that picks another image when the
  resolution changes; a linked or imported sheet past its second's worth), charged once the platform reports it, and
  bounded only by that CSS's text.

The server's latency is in none of the first three: nothing an operation can load waits for its response to be charged,
so a slow server cannot let renders through meanwhile ([R5:M-3](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-m-3)). A load the browser itself defers (an image with `loading="lazy"` until it is
scrolled to, media until it plays) is charged when it is rendered and starts later: at most what the body holds of
them, `VIEW_MAX_URLS`.

Measured, the canonical floods (busy share). The suite asserts each against the bound plus 10 points, the measure's own
error: a 10 ms interval loses a tick for every slot a task straddles, so a stream of short tasks reads up to one tick
per task more than the time they took; the time budget alone measured 15–23% under a flood against its 20% (research
16); and the machine is shared, so a window can lose ticks to another process.

| Flood, operations as fast as the view takes them | Bound | Chromium | Firefox | WebKit |
| :--- | :--- | :--- | :--- | :--- |
| Renders: 261 000 characters of text, replacing one of three targets | 20% | 15% (17%) | 7% (9%) | 11% (14%) |
| Element flood: 37 449 empty elements re-rendered | 20% | 15% (43%: one window held a 1.6 s gap; over 4 windows of 10 s, 16% (19%)) | 11% (12%); over 4 windows of 10 s, 20% (23%) | 15% (17%) |
| `set()` loop: a 65 536-character textarea value | 20% | 0% (4%) | 4% (7%) | 14% (16%) |
| Class toggles: `text()` of one rule into a `<style>` over 5 000 elements | 20% | 8% (9%) | 8% (12%) | 16% (16%) |
| `<img>` from a refused source, 6 500 per render (the renderer drops them) | 40% | 1% (8%) | 1% (1%) | 2% (2%) |
| `<img>` from an admitted origin, 1 000 per render, the same URLs | 40% | 14% (17%) | 1% (16%) | 2% (8%) |
| CSS backgrounds from an admitted origin, 500 new per render | 40% | 26% (32%); over 4 windows of 10 s, 9% (15%) | 12% (27%); over 4 windows of 10 s, 3% (13%) | 0% (4%) |
| CSS backgrounds from a refused source, 500 new per render | 40% | 0% (2%) | 9% (9%) | 2% (5%) |
| 1 000 new images per render, every 5.2 s, up to `VIEW_MAX_DISTINCT_URLS` (then refused) | 40% | 18–32% per 10 s window | 10–21% | 17–27% |

The first figure is the best of the windows, the one in parentheses their mean. The machine ran other test suites at the
same time (load average 5–11 on 4 cores), which is why the suite asserts the best window.

**The view's events** (pointer, wheel, scroll and focus input, [`sandboxView`](#sandboxview-strict-mode)) are inside
this bound: the time the view spends on them (reading them, building their details, reading the rectangles and scroll
extents they carry) is measured and charged to the same `VIEW_APPLY_MS_PER_SECOND` as the operations, and the
continuous ones wait while that budget is in debt. Their count is bounded by the frame rate: at most one frame of them
per animation frame, and none while `VIEW_INPUT_IN_FLIGHT` (1) frame is unacknowledged. Measured (2026-10-24,
`docs/research/23_view_input/measure.spec.ts`): a 60 Hz drag answered every frame, 0% (Chromium), 1% (Firefox) and 3%
(WebKit) busy; a burst of moves as fast as the driver sends them, 1 386 a second reaching WebKit's view, of which the
guest received 27 to 62 a second, 0–8%.

### (b) The single-operation bound

<!-- describes: limit:VIEW_MAX_OPERATION_MS, limit:VIEW_OVERRUN_WINDOW_MS, limit:VIEW_APPLY_MS_PER_SECOND, limit:VIEW_LIVENESS_TIMEOUT_MS, limit:VIEW_MAX_URLS, limit:VIEW_MAX_DISTINCT_URLS, reason:viewOverrun, reason:viewLost sig:90ecd2e951d3669af2f0e7834e07d657 -->
An operation that took longer than `VIEW_MAX_OPERATION_MS` (2000) ms as the meter measures it (its flush, forced layout
and rendering update) is an **overrun**. The view charges it in full, like any other, so the next operation waits until
the debt is repaid (at least 9 s, five times its cost less the 200 ms the budget held), and goes on; the first overrun of
an environment is said in one `warn` line on `sandbox-log`. The **second overrun within `VIEW_OVERRUN_WINDOW_MS`
(300000 ms, 5 minutes)** of the one before it ends the sandbox (`the view spent more than 2000 ms on one operation
twice within 5 minutes`), and no operation runs after it; an overrun later than that is a first overrun again, and the
window runs from it. Why not the first: the meter measures wall time on a thread the view shares with your page and the
machine, so under load it passes 2000 ms for operations that are healthy ([ADR-005](ADR-005-strict-mode.md)).

**Exception: desktop Chromium** ([S79](backlog/S79.md#s79), open). There the view runs in a process apart from the host page's,
so the host page's ticks keep counting while the view is busy, and the view's liveness ping (5000 ms)
ends the sandbox (`the sandbox view stopped responding`) at the **first** operation that keeps the view silent for longer
than that, as a 240 000-character bidirectional paragraph does (5.7 s measured, Chromium 145). An overrun of 2 to about 5
s is survived there as described; a longer one is not. This fails closed, and the host page is not stalled.
The process is shared by all the sandboxed frames of the page, so the same happens across sandboxes: a loop in another
sandbox's cooperative guest, or one documented stall in another strict view, keeps this view silent and its liveness ping
ends it too (measured on Chromium 145 with two sandboxes at the default configuration; a cooperative sandbox in that
position is frozen for as long as the other's loop runs).

So the bound is: **at most one stall past 2000 ms per 5 minutes beyond the first**, and **each stall is what that one
operation costs before the view can observe it**: an operation is not interruptible, so the view learns its cost only
when it has ended, and the host page stalls for all of it. That cost is bounded only by the caps of (c) on what the
document holds. The long-run share of (a) holds all the same, since every overrun is charged in full. Measured
(`test/e2e/view-bound.spec.ts`, (b)): a render of elements under a rule whose `:has()` looks at all their later
siblings (30 000 in Chromium, 24 000 in Firefox and WebKit), an operation of 3.9 s (Chromium), 9.0 s (Firefox) and
6.5 s (WebKit) on a page of its own, stalled the host page for 3.9 s, 8.9 s and 7.2 s; the sandbox stood. The next such
render, made at once, ran 18.3 s, 43.5 s and 34.7 s later (the debt: five times the first's cost, less the 200 ms the
budget held) and stalled the host page for 4.0 s, 9.3 s and 6.5 s; the sandbox ended, and a third render queued behind
it never ran. What one operation within the caps can cost is listed in (d), the documented single-operation stalls.

One render's loads add to it, after the operation: up to `VIEW_MAX_URLS` (1000) URL attributes, about a second of the
host page's thread at most, and what its CSS can load, which its count bounds ((a)); all of them are charged when the
operation is applied, and the next operation waits until the load budget has repaid them. Measured at
`VIEW_MAX_DISTINCT_URLS`, the host page's longest stall: Chromium 297 ms, Firefox 654 ms, WebKit 809 ms ([R5:M-4](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-m-4)).

### (c) The rates and caps that bound what the meter does not see

The first three rows are (a)'s and (b)'s; the rest bound what the view's meter cannot see.

<!-- generated:begin view-cost-caps -->
| Constant | Value | Bounds |
| :--- | :--- | :--- |
| `VIEW_APPLY_MS_PER_SECOND` | 200 | (a): milliseconds of the view's own time per second, on average; an operation past it waits. |
| `VIEW_MAX_OPERATION_MS` | 2000 | (b): milliseconds of one operation, as the meter measures it; past it the operation is an overrun, charged in full. |
| `VIEW_OVERRUN_WINDOW_MS` | 300000 | (b): the second overrun within this many milliseconds of the one before it ends the sandbox. |
| `VIEW_URLS_PER_SECOND` | 200 | Loads per second, each charged before it can start: every URL-bearing attribute a render keeps, and what the CSS an operation applies can load (its `url(`, `image-set(`, `image(`, `cross-fade(` and `src(` tokens, and a second's worth per `@import` and stylesheet `<link>`), when the operation is applied. A load the document's resource timing reports, or a violation the view observes, that no URL attribute charged takes from that prepayment (at most a second's worth is kept), and is charged once it is spent. An operation past it applies; the next one waits. The bound over any interval: (a). |
| `VIEW_MAX_URLS` | 1000 | URL-bearing attributes the view's body holds: what one render can make the browser load. |
| `VIEW_MAX_DISTINCT_URLS` | 10000 | Distinct URLs one view loads over its life: what stays in the engine's caches (WebKit's stalls grow with it; below the table). |
| `VIEW_MAX_ELEMENTS` | 50000 | Elements the body holds: what any restyle, relayout or repaint, seen or not, covers. |
| `VIEW_MAX_DEPTH` | 256 | Nesting below the body. |
| `VIEW_MAX_CSS_DEPTH` | 256 | Nesting of blocks and functions in a CSS text of the guest's: what an engine's parser recurses through (below the table); an app whose CSS nests deeper is refused (`cssTooDeep`), so no such text reaches a parser ([guest styles](#guest-styles)). |
| `VIEW_MAX_CHARACTERS` | 1048576 | Characters the body holds (its serialization: text, attributes and markup). |
| `VIEW_RENDER_CHARACTERS_PER_SECOND` | 1048576 | Characters of markup the view parses per second, refused renders included, counted as its parser is given them: with each `<style>` and `style` attribute renamed (the view applies them through the CSSOM), which makes such markup longer than the guest wrote it. |
| `VIEW_RENDER_MAX_LENGTH` | 262144 | Characters of one operation. |
| `VIEW_INPUT_IN_FLIGHT` | 1 | Frames of the view's events the worker has not acknowledged, past which the continuous ones wait, coalesced: what the guest's events cost the worker's queue and the view, whatever the engine delivers. |
| `LOG_EVENTS_PER_SECOND` | 1000 | The guest's error texts the view posts to the host page per second (GUEST_ERROR and GUEST_UNCAUGHT frames, each cut to 2048 characters before posting). |
| `VIOLATION_EVENT_LIMIT` | 100 | `violation` events the host page dispatches from the view, per directive; every refusal is charged to `VIEW_URLS_PER_SECOND` all the same. |
| `UNCAUGHT_PER_SECOND` | 1000 | Uncaught errors and unhandled rejections of the guest's worker per second, which Firefox reports on the view's thread; past it the sandbox ends. |
| `UNCAUGHT_CHARACTERS_PER_SECOND` | 1048576 | Their characters per second; past it the sandbox ends (the `name` and `message` of any object are counted, whatever it says it is). |
<!-- generated:end -->

Why two of the caps: WebKit's stalls grew with the distinct URLs one view loads (1.2 s near 8 000, 8.8 s near 43 000), and an
engine's CSS parser ended a renderer past 5 000 levels of nesting.

The call budgets (`callLimits`) and the worker's log budget do not touch the view: calls and log lines go between the
host page and the worker over the logic port, never through the view.

### (d) Outside the bound

This list is closed: a cost of the view not listed here and not inside (a) or (b) is a finding.

| What | Magnitude, measured | Source |
| :--- | :--- | :--- |
| CSS animations and transitions while `allowAnimations: true` (an opt-in), and while they run | 5 000 animated elements: 81–92% busy (Firefox 21–89% by property); transitions 75–87%; scroll-driven animations 47–92%. `false` brings every vector back to idle. | [research 16](research/16_view_isolation/README.md#what-keeps-a-shared-thread-busy); [`allowAnimations`](#allowanimations-and-allowautoplay) |
| What else runs on its own, which `allowAnimations: false` does not stop: animated images, indeterminate `<progress>`, autoplaying media with `allowAutoplay: true` | 2 000 animated PNGs: WebKit 39% (+22 points), Firefox 12%; 5 000 `<progress>`: up to +4 points; 20 looping videos: up to +6 points | research 16 |
| Relayout after image decodes or font swaps: the browser's work after the frame the meter measured; only the load rate and the caps of (c) bound it | One render of 1 000 admitted images without dimensions above 15 000 paragraphs, the responses spread over 2 s, so that each arrival lays the paragraphs out again: over the 3 s after it, Chromium 40%, Firefox 22%, WebKit 37% busy, longest gap 226, 55 and 289 ms (the loads themselves included; (a)'s flood of images with dimensions, 3–8%). One `@font-face` swap over 15 000 paragraphs: 2%, 5% and 23% busy over the 3 s around it, longest gap 31, 54 and 214 ms. | [review round 5](archive/reviews/REVIEW-ROUND-5-2026-10-19.md), "What remains"; `test/e2e/view-bound.spec.ts` (d), on demand |
| The documented single-operation stalls, each one operation's own cost: CSS filters, bidirectional text, small CSS changes over many elements, selectors whose matching grows faster than the elements, `<img>` in Chromium, and WebKit's first value of a 250 000-character textarea | 10 `blur()`s on 1 000 elements: WebKit 3.7 s (100 on 1 000: over 180 s); 240 000 characters of bidirectional text in one paragraph: tens of seconds in Chromium and WebKit; a 31-character `text()` into a `<style>` over 46 000 elements: Firefox 7 s; a rule whose `:has()` looks at every later sibling, over 24 000 elements: Chromium 4.2 s, Firefox 8.9–9.2 s, WebKit 7.1–8.6 s; 6 500 `<img alt>`: Chromium 1.9–2.6 s, Firefox and WebKit about 150 ms (an example, measured 2026-10-18); the first `set()` of a 250 000-character textarea: WebKit over 2 s, an overrun the sandbox survives. Past `VIEW_MAX_OPERATION_MS` each is an overrun, after the stall: charged in full, and the second within `VIEW_OVERRUN_WINDOW_MS` ends the sandbox ((b)). | [broad review](archive/reviews/BROAD-REVIEW-2026-10-14.md), review rounds [1](archive/reviews/REVIEW-ROUND-1-2026-10-15.md), [4](archive/reviews/REVIEW-ROUND-4-2026-10-18.md) and [5](archive/reviews/REVIEW-ROUND-5-2026-10-19.md) |
| The view's start-up passes over the app's files, once a build (`start()`, `reset()`), in one task on the view's thread and charged to no budget: the plan (each stylesheet's references and the cut of every URL the one rule does not keep), the install (the files made as one Blob each, a stylesheet's bytes after a UTF-8 byte order mark) and the join of the worker's source; each linear in the files, so bounded by the files' 8 MiB and 1 000 files. Only where the view shares the host page's thread (Firefox, WebKit, Chromium's headless shell) is it the host page's time, and `terminate()` cannot end it while it runs | Measured 2026-11-28 on Firefox 159, WebKit 27.2 and the Chromium 158 headless shell, at the caps, the host page's longest stall: 1 M cut URLs in 8 MiB, ready, 10.3–15.1 s on Firefox and 10.6–12.2 s on WebKit (Chromium, 32 768 cuts, 139–191 ms: its install was made linear, BD8:LIM-1), and measured 2026-11-29 with the install of one part, the same 8 MiB of cut URLs (about 1 M), ready: Chromium 3.7–4.0 s, Firefox 5.1–6.0 s, WebKit 3.7–4.1 s (BD9:LIM-4); 160 k slots, 4.1–4.6 s and 2.9–4.1 s; slots past the cap, which the plan counts and ends with `viewFilesTooLarge`, 4.7–5.7 s, 2.4–2.8 s and 2.4–3.2 s; an 8 MiB entry (the join), 0.34–0.57 s, 0.34–0.49 s and 0.76–0.81 s; a small app, at most 0.11 s. | [board pass 8](archive/reviews/BOARD-PASS-8-2026-11-28.md#bd8-lim-2); [design 03](design/03-served-document.md#a-thinner-host) |
| A registered stylesheet the guest links (`<link rel="stylesheet">` of a file's URL): the browser's parse of its rules, and of the stylesheets its `@import`s load, on the view's thread, after the load the budget counts and outside the operation the meter measures; bounded by the files' 8 MiB and cached by URL, so a later link of the same file costs less. Each `@import` it holds names a registered stylesheet the view made: the cut removes one whose URL names no file whole, since `url("")` loads the importing sheet itself and Chromium's cost for those is the square of their number (32 768: 9.3 s; BD9:LIM-3) | Measured 2026-11-28, two files of 3.5 MiB of rules linked alternately six times, the longest host stall: Chromium 1.8 s, Firefox 1.7 s, WebKit 1.0 s (0.27–0.55 s on the later links of the same file). Measured 2026-11-29 on the Chromium 158 headless shell, Firefox 159 and WebKit 27.2, the host page's longest stall over the start of an app that links a stylesheet of `@import url(b.css);`, b.css registered: 16 384 imports (256 KiB), 0.24, 0.19 and 0.16 s; 131 072 (2 MiB), 1.0, 1.3 and 1.0 s, linear; as many of `url(zz)`, a URL that names no file, each @import of which the view leaves out: 0.16, 0.15 and 0.11 s; 0.83, 1.05 and 0.82 s. | [board pass 8](archive/reviews/BOARD-PASS-8-2026-11-28.md#bd8-lim-4) |
| Memory: not bounded | No budget counts it. The caps of (c) bound what the document holds, not what that costs in memory (decoded images, the caches of up to `VIEW_MAX_DISTINCT_URLS` URLs, layout structures); measured only where it ended a run: a flood of large rejections took Firefox's content process to 7 GB before the uncaught budget ended such floods | [R5:N-1](archive/reviews/REVIEW-ROUND-5-2026-10-19.md#r5-n-1) |
| `:hover` restyles driven by the user's pointer over many elements | 80–100% busy while the pointer moves (5 000 elements under a `:hover ~` rule) | research 16 |
| Firefox's cost of the worker's unhandled rejections, which it reports on the view's thread, cancelled or not | Within `UNCAUGHT_PER_SECOND`: 1 000 cancelled a second idle, 1 000 handled a tick later 4–7% busy, 1 Mi characters a second 6%; one rejection of 16 Mi characters about 0.5 s, after which the sandbox ends. A relay worker does not change it. The characters of every object's `name` and `message` count, whatever its `Symbol.toStringTag` says. | `src/lib/egress.ts`; [research 19](research/19_relay_worker/README.md) |

Outside the statement altogether, as everywhere: cooperative mode, whose guest runs in a frame that can freeze the host
page with one loop where it shares its thread ([Modes](#modes)).

---

## Host page policy

<!-- describes: api:viewScriptHash sig:ce76 -->
Sealed mode's frame is the served file, `sealed-document.html` at your `documentUrl` ([Registering the
element](#registering-the-element)), which holds the view ([the two frames](#the-two-frames)): a document of its own, whose one policy is the file's own `<meta>`, so your
page's policy does not reach it. What your page's policy decides for sealed mode is only whether the element may frame
the file and check it: `frame-src` (or `child-src`, or `default-src`, which it falls back to) must admit `documentUrl`,
and so should `connect-src`, so that the element can check the file (without it there is no check, and one violation per
build: [the check of the file](#registering-the-element)). The frames of
strict, cooperative and worker mode are `srcdoc` documents, and a `srcdoc` document inherits the policies of the page
that made it: a copy of its Content-Security-Policy list, its Trusted Types requirement and its
Cross-Origin-Embedder-Policy. Every policy in the list must allow a load, so your page's policy narrows those modes'
sandboxes, never widens them. What your page's policy must allow:

| Your page's | sealed (default) | strict | cooperative | worker |
| :--- | :--- | :--- | :--- | :--- |
| `script-src` | nothing: the view's script runs under the file's policy | the view bootstrap's hash, `'sha256-…'` (below), or `'unsafe-inline'`; `'unsafe-eval'` for `execute()` | `'unsafe-inline'` (the bootstrap and the guest's inline scripts; its hash changes with every build), plus what the guest loads | `'unsafe-inline'`, `'unsafe-eval'` for `execute()` |
| `worker-src` (or `script-src` without it) | nothing | `blob:` | — (`blob:` for workers the guest makes) | `blob:` |
| `style-src` | nothing: the file sizes the view with a stylesheet its own policy admits | `'unsafe-inline'`, or the wrapper style's hash `'sha256-jKvfmEYIGlm8DGk4pp05gJ0MwYdTY+NU6tSvyPZyDow='`; while `allowAnimations` is `false` (the default), also the view's animation stylesheet's hash `'sha256-+xgty2clGX4Uw4d4EP9TmDH+dSL1A5dfieXcAO96Zec='`. Nothing for the guest's own styles: the view applies its `style` attributes, `<style>` elements and `set({ css })` through the CSSOM, which no `style-src` checks ([below](#your-report-endpoint)); `blob:` where the guest links a registered stylesheet | `'unsafe-inline'`, or the wrapper style's hash (no animation stylesheet); `'unsafe-inline'` for the guest's own inline styles, which its document holds as written | `'unsafe-inline'`, or the wrapper style's hash (no animation stylesheet) |
| `img-src`, `media-src`, `font-src`, `connect-src` | `connect-src`: `documentUrl`, so that the element can check the file (without it there is no check, and one violation per build); nothing else: the view's loads are the file's policy's (`blob:` for registered files, `connect-src 'none'`) | `blob:` for registered files of that kind; every origin in `origins` (in `connect-src`, named by scheme and host, not `'self'`: [below](#your-connect-src)) | `blob:` for registered files of that kind; every origin in `origins` | the same |
| `frame-src` / `child-src` | `documentUrl` (`'self'` when the file is on your page's origin); a policy that refuses it ends the build with `the document at documentUrl did not answer …` | nothing (a `srcdoc` frame loads no URL) | the same | the same |
| `base-uri` | nothing: the file sets its own base | `about:` (for example `base-uri 'self' about:`), or omit the directive: the wrapper sets `<base href="about:blank">` so the guest never sees your page's URL, and a policy that refuses it (`'self'`, `'none'`) ends the build, because every bootstrap first checks its document's base URL | the same | the same |
| With `fetchBridge` | — (sealed mode has none) | the bridge's frame runs the view bootstrap too: the same hash, or `'unsafe-inline'`, admits it; `connect-src`: every origin in `fetchBridge.allow` (the frame's requests inherit your policy; name each origin by scheme and host, [below](#your-connect-src)) | the same: `'unsafe-inline'` admits the frame's script | the same |
| Trusted Types | nothing: the element writes no HTML for sealed mode's view (it sets the frame's URL), and the file's document has no Trusted Types requirement of yours, so `require-trusted-types-for` and a `trusted-types` list change nothing there | `require-trusted-types-for 'script'` works: the element and the view assign through one policy named `web-sandbox` from their first write (so the page gets no violation, console error or report from them), which blesses only the sandbox's own documents; a `trusted-types` directive must name it (add `'allow-duplicates'` if two copies of the library share the page). Strings are not evaluated: `execute()` and the guest's `eval` are refused. A browser without Trusted Types (Firefox 146; Chromium 159, Firefox 159 and WebKit 27.2, measured 2026-11-14, all have it) cannot do this itself: pass your page's policy as `hostContentSecurityPolicy` and the library refuses as the others do (a `trusted-types` list that does not name the policy ends the build with the Trusted Types reason, and `execute()` warns and does nothing); without it nothing is applied there ([Trusted Types without the browser](#trusted-types-without-the-browser)) | the guest inherits the requirement: its scripts, the import map and the markup the bootstrap writes for registered files need Trusted Types too; `execute()` is refused | works (the frame starts the worker through the policy); `execute()` is refused |
| `Cross-Origin-Embedder-Policy: require-corp` (without `Cross-Origin-Opener-Policy: same-origin`) | Chromium frames the file (the element's frame is `credentialless`); Firefox and WebKit refuse the frame of a file whose response does not opt in, and the build ends with `the document at documentUrl did not answer …` (measured 2026-11-19, Chromium 159, Firefox 159, WebKit 27.2); with `credentialless` instead, Firefox refuses it the same way | works on every engine measured on 2026-11-14 (Chromium 159, Firefox 159, WebKit 27.2); an engine that applies a CORP check to the view's `blob:` worker refuses it. WebKit's `blob:` workers then read as cross-origin isolated (the page and the view do not); the guest's code runs in its one worker, which has no `crossOriginIsolated`, `Worker` or `SharedWorker`, and no call, result, log line or write carries shared memory out of it: the library refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind, whatever the engine's copy would do. With `scriptUnsafe` the guest can still tell that you send the header, on WebKit, by posting a shared memory on a channel of its own | works; resources from `origins` need CORP or CORS headers. On WebKit the workers your guest's document starts read as cross-origin isolated and can share memory with one another (WebAssembly's shared memory), as they could on an isolated page | as strict |
| `Cross-Origin-Opener-Policy: same-origin` with `Cross-Origin-Embedder-Policy` (`require-corp` or `credentialless`), when the browser makes the page cross-origin isolated; any other isolation (Chromium's `Document-Isolation-Policy`); and your page as a cross-site frame that sends `require-corp` inside an isolated page | not supported (as strict mode: the element builds no frame) | **not supported, on any engine**: no sandbox runs on a page that has what cross-origin isolation unlocks. The element reads your page as its module was evaluated, before it creates a frame: when it reads `crossOriginIsolated === true` or offers a `SharedArrayBuffer` constructor, it ends the build with `the host page is cross-origin isolated or has its powers …`; no frame exists and nothing of the guest runs. The powers are checked, not the flag alone: WebKit's frame of an isolated page reads `crossOriginIsolated` false yet has `SharedArrayBuffer` and the isolated clock, and is refused by it; Firefox's reads true; Chromium's has neither and runs. A `SharedArrayBuffer` polyfill your page loads before the library is refused the same way (the check fails closed). The outcome follows your page's isolation, not the engine (which pairs isolate a page is the browser's: COOP with `require-corp` does everywhere, and with `credentialless` in Chromium and Firefox but not in WebKit, where the sandbox then runs). The library's own bootstraps check the same in their documents as well, so a page that hides its own flag and constructor is still refused where its frames have the powers | not supported (the same) | not supported (the same) |

- <a id="cross-origin-isolated-host"></a>**A cross-origin isolated host page: why it is refused, and what to do.** No mode gives the guest a
  `SharedArrayBuffer` shared with another agent, or WebAssembly threads: the guest's worker is one agent, with no
  `Worker`, `SharedWorker`, `crossOriginIsolated` or `SharedArrayBuffer` (["One agent"](#guest-globals)); sealed mode
  has no `WebAssembly` at all; the library's port refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind, so
  with `scriptUnsafe` none crosses it. A host page that is cross-origin isolated, or that has the powers
  isolation unlocks (`SharedArrayBuffer`, a fine clock built on it), is refused in every mode, on every engine, with
  `the host page is cross-origin isolated or has its powers …`: the guest's frame would share a process with a
  high-resolution clock and shared memory, the tools of a Spectre-class read of your page's memory, and on Firefox
  and WebKit the guest's frame runs in your page's own process
  ([The view's cost to the host page](#the-views-cost-to-the-host-page)). The reasoning is the `coep` row of the
  [host page's context](THREAT-MODEL.md#the-host-pages-context) (`INHERITED_CONTEXT`, `BD12:REALM-1`). There is no
  option that lifts the refusal ([`OR-2026-10-23-isolation`](RULINGS.md#or-2026-10-23-isolation)), and hiding the flag or the constructor does not work: the library checks the powers,
  not the flag, in the page and in its own frames. What an embedder on an isolated page can do is **run the sandbox from
  a page that is not isolated**:
  - *A cross-origin frame.* Serve the embedding page from another origin that sends no `Cross-Origin-Opener-Policy`
    and frame it from your isolated page without `allow="cross-origin-isolated"` on the `<iframe>`. To be framed under
    your page's `Cross-Origin-Embedder-Policy`, the frame sends its own COEP and `Cross-Origin-Resource-Policy:
    cross-origin`, and `crossOriginIsolated` is `false` in it for want of that permission. **Chromium only**: on
    Chromium such a frame has no `SharedArrayBuffer` and a 0.1 ms clock, and the sandbox runs in it; on Firefox it
    reads isolated and on WebKit it reads `crossOriginIsolated` false yet has `SharedArrayBuffer` and the isolated
    clock, so both refuse it too (the engine ledger's [`nested-isolation-flag`](THREAT-MODEL.md#engine-nested-isolation-flag):
    measured 2026-12-12 on Chromium 159, Firefox 159 and WebKit 27.2). Test the pair you ship on each engine you support.
  - *A popup, or another tab.* Open the sandbox page as a top-level page with no COOP and no COEP: a page that sends
    neither is not isolated. A page that sends `Cross-Origin-Opener-Policy: same-origin` severs `window.opener` to
    the page it opened, so the two pages talk through a channel of your own, not through the opener.
  - *Without `Document-Isolation-Policy`.* Chromium's `Document-Isolation-Policy` (Chromium only) isolates a document
    with no COOP, so it is refused like the pair: the page that embeds a sandbox sends none.
  - *What does not work.* A frame of the sandbox's own page inside the isolated page that sends `require-corp` is the
    nested case above; a page that sends only `Cross-Origin-Embedder-Policy` is not isolated and is supported
    ([the row above](#host-page-policy)).
  The page that embeds the sandbox is the one that must not be isolated: the app around it may be.
- **What a refusal looks like**: in sealed mode, a `frame-src` that refuses `documentUrl` ends the build with `the
  document at documentUrl did not answer …`, whose text lists the other causes that look the same from outside the
  frame. In the other modes the build ends with a reason that names your page's policy: `the sandbox's startup
  script did not run …` (a refused bootstrap), `the sandbox's worker could not be loaded …` (a refused `blob:` worker),
  `… does not allow the policy name 'web-sandbox' …` (Trusted Types), `the sandbox document's base URL is not about:blank
  …` (a `base-uri` without `about:`; the bootstrap stays inert, so nothing of the guest's runs), `the host page is cross-origin isolated or has its powers …` (an isolated host page, or one with `SharedArrayBuffer`; no frame is created). The fetch bridge's frame and the strict view run
  one bootstrap under one hash and one policy, so a host policy that refuses one refuses the other, and strict mode then
  ends the build with the startup reason above. A bridge frame that fails to start alone (its script refused while the
  sandbox runs) leaves the sandbox running and fails the bridge closed: every `sandboxFetch()` rejects with `FETCH_FAILED`,
  each `fetch` record is `refused` with a `reason` that names the hash, and the element warns once. A refused wrapper style leaves the frame 150 px
  high, and the element warns with the hash to allow, once the view found the refusal itself (it tries the wrapper's
  text under the policies it inherits, and reads whether they gave it a style sheet; neither the view's size at its check-in, which can precede the frame's layout, nor its computed style, which a view not laid out yet does not have, decides anything); so does a refused animation stylesheet (`allowAnimations` `false`, the default),
  whose view then shows no guest stylesheet.
- **Cooperative and worker mode need `'unsafe-inline'` in your page's `script-src`**, and that has a price. Their
  bootstrap is inline and its hash changes with every build, so no hash or nonce can name it. Next to a hash or a nonce a
  browser ignores `'unsafe-inline'`, so a page whose `script-src` carries one (the one `viewScriptHash()` serves, or its
  own nonce) cannot run these modes: the build ends with `the sandbox's startup script did not run …`. A page that allows
  `'unsafe-inline'` allows inline script everywhere on it, and so gives up its defence against an injected `<script>`.
  Prefer strict mode, whose hash sits beside your own hashes and nonces; using `'unsafe-inline'` there instead of the hash
  costs the same.
- <a id="your-report-endpoint"></a>**Your report endpoint (`report-uri`, `report-to`) and your policy's text.** In sealed mode your page's
  policy does not reach the view or its worker, so your endpoint receives nothing from them: no violation of the guest's
  and no refusal of a registered file's `blob:` load. A policy header on the served file is what could put a policy and an endpoint on them
  (ended by the checks of the file and of the policy, [above](#registering-the-element)). The rest of this bullet is strict mode (the other
  modes' documents are `srcdoc` documents): its documents and its worker
  inherit your page's policy list as it is, its text and its endpoints with it, and the browser reports every refusal
  of it twice: to the realm that tried (a `securitypolicyviolation` event that carries your policy's text, its nonces,
  its endpoint with any key in its URL) and to your endpoint (a POST with the refused URL, path and query included, and a
  sample of a script or a style). In strict mode without `scriptUnsafe`, guest code never makes the
  browser check your policy: the worker refuses every string run as code itself (`eval`, `Function`, the other function
  constructors, a timer given a string: the library's `EvalError`), the build refuses an entry that calls `import()`, and
  every request is refused by the library before the browser sees it; whatever still raises a violation in the worker
  is stopped before guest code hears it. So the guest reads nothing of your policy, and your endpoint receives nothing
  it caused from the worker. Nor from the element: a strict build hands nothing of the guest's to a parser, a
  loader or a markup sink of your page's realm, where the browser would check it against your policy (Chromium checks
  each `style` attribute, `<style>` and `<base>` it parses, and reports them; WebKit checks a `style` attribute): the `html` goes to the view as data,
  and the element warns about its scripts from what the view's renderer noted it dropped. Every function of the element
  that receives guest content is a row of `HOST_PASSES` (`src/lib/host-passes.ts`), held to that by a scan of the code.
  Cooperative mode reads its guest document with an inert parser in your page's realm, which Chromium checks as its
  frame then does. The view runs no guest code, and applies the guest's styles through the CSSOM, never as an
  inline style: a `style` attribute becomes the element's own declaration, a `<style>` (HTML or SVG) a constructed
  stylesheet of the view's, and `set({ css })` sets the declaration's properties. No `style-src` checks any of them, so a
  `style-src` of hashes alone, `'report-sample'` and all, refuses and reports none of the guest's styles (all three
  engines; [research 25](research/25_cssom_styles/README.md)). No other URL the guest writes reaches your policy either:
  the view keeps one, in markup, in CSS and in a registered stylesheet, only when it is a registered file's URL it
  minted ([the URL rule](#the-url-rule)), whatever its scheme, and reports each one it drops to the element as a
  `violation`, never to your endpoint. A URL of a scheme your fetch directives do not name (`data:`, `about:`, an
  extension's, one the guest made up) would otherwise be refused and reported to your endpoint with its scheme whole, and
  no policy of yours can refuse such a scheme without the report. What the strict view still has checked against your policy
  is its loads of registered files: a `blob:` load under an `img-src`, `media-src`, `font-src` or `style-src` without
  `blob:` is refused and reported to your endpoint, naming `blob` as blocked and nothing of the file (Chromium and
  Firefox; WebKit sends no report from the view); how many there are, and when, is the guest's choice. Admit `blob:` as
  the table above says, or treat those reports as the guest's data (sealed mode has none of them).
  Strict mode with `scriptUnsafe`, cooperative mode and worker mode run guest strings and scripts that your policy checks:
  your endpoint then receives reports whose URLs and samples the guest chose, as many as the engine sends (it throttles
  bursts, not a steady rate). Treat every field of them as untrusted guest data, or serve the embedding page without
  reporting.
- **Your page's URL scheme.** A frame is a secure context when its top-level page's URL is potentially trustworthy
  (`https:`, or a loopback host), and on Firefox and WebKit a worker follows it. Strict and sealed mode's worker keeps
  nothing that depends on it and reads `isSecureContext` as `false` ([Guest globals](#guest-globals)), so a guest cannot
  tell which kind of URL your page has; worker mode's worker and cooperative mode's guest document can, on Firefox and
  WebKit ([the host page's context](THREAT-MODEL.md#what-a-sealed-guest-can-reach-row-by-row)).
- **Your `img-src`, `media-src`, `font-src` and the other fetch directives narrow `origins` silently**, in the engines
  that apply the inherited list: an origin listed in `origins` that your page's policy does not allow is refused in the
  sandbox too. The refusal happens in the sandbox's documents, so it arrives as the element's `violation` event (where the
  browser reports it), never as a `securitypolicyviolation` on your page, and nothing warns at `start()`. Your
  `connect-src` is different: the library applies it itself, from `hostContentSecurityPolicy`, with a warning
  ([below](#your-connect-src)).
- **The view bootstrap's hash** is `viewScriptHash()`, the very value the element puts in the view's `script-src`, and in
  the fetch bridge's frame's: the library has one hashed bootstrap, which runs the view in strict mode and, with
  `fetchBridge`, the frame that makes the bridge's requests in every mode, so one hash admits both.
  It is constant for one version of the built package (the bootstrap is a string literal of the package's bundle, so your
  bundler or minifier does not change it), and it changes with the package's version, so it is not listed here: read
  it in a build step (importing the package needs no DOM, in Node or Bun) and put it in your page's policy:

  ```js
  import { viewScriptHash } from 'web-sandbox';
  const policy = `script-src 'self' ${viewScriptHash()}; worker-src blob:`; // viewScriptHash() is 'sha256-…', quoted
  ```

  The sources are not the built package: a project that bundles `src/index.ts` from a checkout has no such literal, and its
  bundler prints the bootstrap's functions its own way, so a build step that imports the sources computes another hash
  than the page's bundle does, and a policy that lists it refuses the view's startup script. `viewScriptHash()` warns, once,
  where it runs from the sources. From a checkout, build the package (`bun run build:lib`) and import `dist/index.js` in
  both places, or read the hash in the page that runs the sources.

  The wrapper style's and the animation stylesheet's hashes are constants of the library, listed in the table above.

### Your `connect-src`

<!-- describes: option:hostContentSecurityPolicy, connect-facts, host-source-rules sig:fb7c1ed2a5d6 -->
The engines do not agree on what some sources of your page's `connect-src` admit in a sandbox document
([the table below](#connect-src-by-engine)). So the library applies your policy to the two lists that
open connections, the same on every engine: every origin in `origins.connect` and `fetchBridge.allow` that your
`connect-src` (or `default-src`) does not admit is **dropped with one warning per list**, before the guest's and the
bridge's policies are written. A `wss://` entry whose `https://` twin was dropped goes with it. Nothing else changes:
the other directives, the sandbox's own policy and the rest of the configuration are as configured, and an origin your
policy admits is kept, as is every origin when your policy governs no connections.

<!-- generated:begin connect-sentence -->
Without the library's own rules the engines disagree: a `'self'` source of the host page's `connect-src` admits origins it does not name in no engine measured (an engine may), a `wss://host` source also admits `https://host` requests in WebKit only, and a host written without a scheme is read differently by each. The library applies the page's policy and these two rules itself, so `origins.connect` and `fetchBridge.allow` mean the same everywhere.
<!-- generated:end -->

**The library takes your policy only from [`hostContentSecurityPolicy`](#configuration).** No browser API returns a
page's policy, and the library does not guess it from the page: it makes no request, adds no frame and listens for no
violation to learn it. So a configuration that lists an `origins.connect` or `fetchBridge.allow` entry passes one of:

- **Your policy as text**: the enforced policy, exactly as your page is served with it (the `Content-Security-Policy`
  header, plus the `content` of any `<meta http-equiv="Content-Security-Policy">`; several policies separated by commas,
  as in a header). A Report-Only policy is not passed. The library narrows both lists by it, as above.
- **`false`**: your page sends no Content-Security-Policy. The lists are kept as configured. If your page does send one
  after all, the library does not apply it: the browser does, and the engines differ ([the table
  below](#connect-src-by-engine)).

```js
sandbox.start({ entry: 'main.js', files }, {
    mode: 'strict',
    origins: { connect: ['https://api.example.com'] },
    hostContentSecurityPolicy: "default-src 'self'; connect-src 'self' https://api.example.com", // or false
});
```

**Left out, both lists are dropped**, whatever your page sends, with one warning that names the dropped entries and
says what to pass (`… hostContentSecurityPolicy was not given, so the library does not know your page's
Content-Security-Policy …`). The guest's `fetch()`, `XMLHttpRequest` and `WebSocket` to those origins are then refused
by the [request gate](#the-request-gate) and reported as a `violation`, and its `sandboxFetch()` with
`FETCH_NOT_ALLOWED`; the sandbox builds and runs. A configuration that lists no such entry needs no option. The text
you pass is the library's only knowledge of your policy: keep it in step with what your page is served with (a build
step that writes both from one value does).

The parser reads `connect-src` only. It keeps an origin only where every engine of the suite admits it, so what it keeps is
admitted everywhere and what it drops is dropped everywhere, even where one engine would have admitted it; anything it
does not understand admits nothing, so it can only narrow. Policies are an intersection: an origin must pass each one
your page sends, header and `<meta>` alike. The grammar:

<!-- generated:begin host-source-rules -->
| Source in your `connect-src` | Admits an `origins.connect` or `fetchBridge.allow` entry when | Example |
| :--- | :--- | :--- |
| `connect-src`, else `default-src` | the directive that governs `fetch()`, `XMLHttpRequest` and `WebSocket`; a policy with neither admits every origin; a directive named twice counts the first time | `connect-src https://a.example; default-src 'none'` admits `https://a.example` |
| `'none'`, or no source | nothing; next to other sources it is ignored | `connect-src 'none'` drops `https://a.example` |
| `'self'` | nothing: in a sandboxed frame an engine may let it admit origins it does not name, so name the origin | `connect-src 'self'` drops `https://app.example` |
| `*` | an origin of the network schemes `http`, `https`, `ws` and `wss` | `connect-src *` admits `https://a.example` |
| `scheme:` | an origin of that scheme; `http:` also `https:`, `ws:` also `wss:`, and no other widening | `connect-src https:` admits `https://a.example` |
| `scheme://host[:port]` | an origin whose host is equal (case folded) and whose port is equal, the scheme's default when the source names none; the scheme as for `scheme:`, except that an upgraded scheme (`http://` for `https://`, `ws://` for `wss://`) needs no port written, or `:*` | `connect-src https://a.example` admits `https://a.example` |
| `*.host` and `:*` | a subdomain of the host (one or more labels, not the bare domain); any port | `connect-src https://*.example` admits `https://a.example` |
| `host/path` | nothing: a path admits some of an origin, never the origin (a lone `/` is the whole origin) | `connect-src https://a.example/api` drops `https://a.example` |
| `host[:port]`, without a scheme | nothing: WebKit reads it against the frame's own scheme, and Chromium does not take it with a port, so write the scheme | `connect-src a.example` drops `https://a.example` |
| anything else | nothing: nonces, hashes, `'unsafe-*'`, `'strict-dynamic'`, `data:`, `blob:`, `filesystem:`, a keyword the parser does not know, a token that is not a source | `connect-src 'unsafe-inline' 'unsafe-eval' 'strict-dynamic'` drops `https://a.example` |
<!-- generated:end -->

Two sources deserve a sentence. **`'self'` admits nothing**: an engine may admit an origin it does not name for it in a sandboxed frame
(the table below: none of the three measured does), so the same entry could reach in one and not in another. To let the sandbox, or the bridge, reach
your own origin, name it (`connect-src 'self' https://app.example`). And **write the scheme**: a host without one is read
against the frame's own scheme by some engines. These are the two places the library narrows beyond what your browser
alone would.

<a id="connect-src-by-engine"></a>
What each engine does without the library's rules, and why they exist (the table is the source of these sentences, and of
the rules above):

<!-- generated:begin connect-facts -->
| Engine | A `'self'` source of your `connect-src` admits an origin it does not name | A host written without a scheme admits the `https://` origin it names | A `http://h:P` source admits `https://h:P` | A `wss://h` source also admits `https://h` | Found by |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Chromium | no | yes, not with a port | no | no | 2026-11-14, Playwright 1.65.1, Chromium 159: test/e2e/connect-uniform.spec.ts (every source of the grammar table against fetch and WebSocket requests of a guest, the page's policy left to the browser) |
| Firefox | no | yes | yes | no | 2026-11-14, Playwright 1.65.1, Firefox 159: as Chromium |
| WebKit | no | no | yes | yes | 2026-11-14, Playwright 1.65.1, WebKit 27.2: as Chromium |
<!-- generated:end -->

### Trusted Types without the browser

<!-- describes: option:hostContentSecurityPolicy, trusted-types-rules sig:fb7c6b2f -->
A page that sends `require-trusted-types-for 'script'` makes the browser refuse a string at a script sink, and its
`trusted-types` list must name the library's policy `web-sandbox`. Chromium, Firefox and WebKit enforce both themselves: a list that
does not name the policy ends the build with the Trusted Types reason, and the string of `execute()` is not evaluated in the
guest. A browser without Trusted Types (Firefox 146; Chromium 159, Firefox 159 and WebKit 27.2, measured 2026-11-14, all have it) would build and run `execute()` on the same page. To
make it answer alike, pass your page's policy as [`hostContentSecurityPolicy`](#configuration): where the browser has no
Trusted Types the library then reads the two directives from your text and refuses as the other browsers do, in every mode;
`execute()` logs one warning ("`execute()` refused") and does nothing. The browsers that have Trusted Types ignore the text
for this and go on enforcing their own, so one configuration gives one result everywhere.

Without the option nothing is applied in a browser that has no Trusted Types: the library never asks your page for its
policy ([above](#your-connect-src)). `hostContentSecurityPolicy: false` applies none of it either. The grammar is the part the browsers that have Trusted Types agree
on; where they differ (the case of the `'script'` keyword, a `require-trusted-types-for` named twice) the library follows the
specification and the table has no row:

<!-- generated:begin trusted-types-rules -->
| In your policy | Rule | Example | Strict and worker mode | Cooperative mode | `execute()` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `require-trusted-types-for 'script'` | the requirement: strings are refused at script sinks, so `execute()` is refused; the directive's name folds case | `require-trusted-types-for 'script'` | builds | builds | refused |
|  |  | `REQUIRE-TRUSTED-TYPES-FOR 'script'` | builds | builds | refused |
|  |  | `require-trusted-types-for 'script'; TRUSTED-TYPES other` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'style'` | builds | builds | runs |
|  |  | `img-src *; connect-src 'self'` | builds | builds | runs |
| `trusted-types` without the requirement | names the policies the page lets be made and refuses nothing by itself: a string is still taken, so the build goes on | `trusted-types other` | builds | builds | runs |
|  |  | `trusted-types 'none'` | builds | builds | runs |
| `trusted-types` naming `web-sandbox`, or `*` | admits the library's policy: the build goes on, with the requirement too | `require-trusted-types-for 'script'; trusted-types web-sandbox` | builds | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types a web-sandbox b 'allow-duplicates'` | builds | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types *` | builds | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types * 'allow-duplicates'` | builds | builds | refused |
| `trusted-types` naming other policies, or `'none'` | with the requirement the library's policy is refused, and the build ends with the Trusted Types reason; names are case-sensitive | `require-trusted-types-for 'script'; trusted-types other` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types 'none'` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types Web-Sandbox` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types web-sandbox2` | ends the build | ends the build | refused |
|  |  | `trusted-types other; require-trusted-types-for 'script'` | ends the build | ends the build | refused |
| `trusted-types default` | a page whose every list allows a policy named `default` may have made one, which takes the element's strings in cooperative mode; strict and worker mode make their policy in a frame that has none, so a refused name ends them | `require-trusted-types-for 'script'; trusted-types default` | ends the build | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types default other` | ends the build | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types default web-sandbox` | builds | builds | refused |
| a list of policies | is read as the browsers do: the requirement of any policy counts, and the library's policy must pass every `trusted-types` list | `require-trusted-types-for 'script', trusted-types other` | ends the build | ends the build | refused |
|  |  | `trusted-types web-sandbox, require-trusted-types-for 'script'` | builds | builds | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types web-sandbox, trusted-types other` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types web-sandbox, trusted-types default` | ends the build | ends the build | refused |
|  |  | `require-trusted-types-for 'script'; trusted-types default web-sandbox, trusted-types default` | ends the build | builds | refused |
<!-- generated:end -->

---

## Exports

The Build column says which [build](#builds) has an export: every build, or only the one with the network modes.

Values:

<!-- generated:begin api-exports-values -->
| Export | Build | What it is |
| :--- | :--- | :--- |
| `defineWebSandbox` | every build | Registers `WebSandbox` as a custom element and returns the class. |
| `viewScriptHash` | every build | The CSP hash source of the library's bootstrap for this build of the package, to allow in the host page's own Content-Security-Policy for strict mode: strict mode's view runs it and, in a build with the network modes, so does the fetch bridge's frame. |
| `SandboxDevTools` | every build | Logs one sandbox's `sandbox-log` lines to the host page's console, safely: the values go after a fixed first argument, so a guest string is never read as a console format string. |
| `WebSandbox` | every build | The `<web-sandbox>` custom element: one app, given once with `start()`, run in a sandboxed environment that `reset()` rebuilds. |
| `AUTO_RESIZE_MAX_HEIGHT` | every build | The tallest height, in CSS pixels, a guest can give the element; larger reports are clamped to it. |
| `AUTO_RESIZE_MAX_UPDATES_PER_SECOND` | every build | At most this many height changes per second (and never more than one per animation frame). |
| `EXECUTION_TIMEOUT_GRACE_MS` | every build | How long, in ms, the guest's event loop may still be busy at an `execute()` deadline (`workerExecutionTimeout`): the element pings the guest there, and a guest that has not answered within this time ends the sandbox. |
| `FETCH_ERROR_CODES` | network | Every `FetchErrorCode`, as a value. |
| `GUEST_IMAGE_TYPES` | every build | The types `GuestBytes`'s `image()` can answer a `Blob` of: the raster images, which a browser only decodes, and opened on their own are an image, never a document. |
| `GUEST_WRITE_BYTES_PER_SECOND` | every build | Most bytes of written content recorded per environment in any one-second window (`guestWrites`); later writes are refused with `FILES_BUSY`. |
| `GUEST_WRITES_PER_SECOND` | every build | Most guest write and remove requests handled per environment in any one-second window (`guestWrites`); later ones are refused with `FILES_BUSY`. |
| `LINK_TABS_PER_SECOND` | every build | The most tabs one element opens for its listed links in any one-second window, whatever the browser counts as a user activation. |
| `LOAD_TIMEOUT_MS` | every build | How long, in ms, a build may stay `loading` before the sandbox terminates; the reason names the host page's policy when the frame loaded and its startup script never checked in. |
| `LOG_EVENTS_PER_SECOND` | every build | Most guest lines dispatched as `sandbox-log` per environment in any one-second window (a sliding window). |
| `LOG_MAX_ARGS` | every build | Most arguments one `SandboxLog` line keeps; later ones are dropped. |
| `LOG_MAX_STRING` | every build | Longest string argument of a `SandboxLog` line, in UTF-16 code units; a longer one is cut. |
| `MAX_INBOUND_IN_FLIGHT` | every build | Most calls from the other side that run at once on one channel: a further request is answered `BUSY` at once and its method is not called. |
| `MAX_LINKS` | every build | The most URLs `links` may list (design 02): an index of the list carries at most log₂(32) = 5 bits a user action. |
| `SAFE_CAPABILITIES` | every build | The values the `capabilities` option accepts: sandbox flags that keep the guest inside the frame. |
| `UNSAFE_CAPABILITIES` | network | The values the `unsafeCapabilities` option accepts: each reaches outside the frame and warns once when enabled. |
| `UNSAFE_PERMISSIONS` | network | The Permissions Policy features among `UNSAFE_CAPABILITIES`, granted through the frames' `allow` attribute. |
| `UNSAFE_SANDBOX_FLAGS` | network | The sandbox flags among `UNSAFE_CAPABILITIES`: each reaches outside the frame and needs an explicit opt-in. |
| `VIEW_INPUT_IN_FLIGHT` | every build | The most batches of the view's events the worker has not acknowledged yet (research 23). |
| `VIEW_LIVENESS_TIMEOUT_MS` | every build | How long, in ms, strict mode's view may go without answering before the sandbox terminates ([ADR-005](ADR-005-strict-mode.md)). |
| `VIEW_RENDER_MAX_LENGTH` | every build | The most characters (UTF-16 code units, 256 Ki) one strict-mode view operation may carry: the `html` of `sandboxView.render()`, the string of `text()` and the value of `set()`. |
| `VIEW_SET_STYLE_LIMITS` | every build | Limits of one `sandboxView.set(id, { css })` (research 23): the properties it names, and the characters of each value (and of a custom property's name). |
| `VIEW_STYLE_PROPERTIES` | every build | The inline style properties `sandboxView.set(id, { css })` may set on an element (research 23): what a drag, a gesture, a slider or a virtual list moves, and nothing else. |
| `VIOLATION_EVENT_LIMIT` | every build | Most `violation` events one environment can produce; later reports are dropped, with one warning. |
<!-- generated:end -->

`document.createElement('web-sandbox')` is typed as a `WebSandbox` (`HTMLElementTagNameMap`), and its
`addEventListener` types each event's `detail`.

Types:

<!-- generated:begin api-exports-types -->
| Type | Build | What it is |
| :--- | :--- | :--- |
| `CallLimits` | every build | The per-second budget of the calls the guest makes (`SandboxConfigOptions.callLimits`). |
| `CooperativeSandboxConfig` | network | The configuration of cooperative mode, for content that cooperates: guest code runs in the guest document, within the documented limits of the mode ([Cooperative mode limits](#cooperative-mode-limits)). |
| `FetchBridgeConfig` | network | The `fetchBridge` option: what `sandboxFetch()` in the guest may reach. |
| `FetchErrorCode` | network | Why `sandboxFetch()` rejected: the rejection's `code`, and the `code` of a `FetchRecord`. |
| `FetchRecord` | network | The `detail` of a `fetch` event: one request through the bridge, reported once when it settled. |
| `FileContent` | every build | A file's content in the app's files (`SandboxApp`): a string is stored as UTF-8, a `Uint8Array` is copied. |
| `FileEntry` | every build | One entry of the app's files (`SandboxApp`): the content, typed by its path's extension, or `{ content, type }` with an explicit MIME type. |
| `FileError` | every build | The shape of every refusal of the file methods: a plain `Error` with an own `code`. |
| `FileErrorCode` | every build | Why a change to the files was refused: the `code` of a `FileError`. |
| `FileInfo` | every build | One registered file, as `listFiles()` reports it. |
| `GuestBytes` | every build | A guest write's bytes (`GuestWrite.content`), with the ways out the library names. |
| `GuestImageType` | every build | One type of `GUEST_IMAGE_TYPES`. |
| `GuestWrite` | every build | One pending change of the guest, as `listGuestWrites()` reports it: a write (with its `type`, `size` and the written bytes in `content`, a `GuestBytes`) or a removal. |
| `HostMethod` | every build | A host method the guest calls with `bridge.call(name, ...args)`, given to `start()` in `SandboxGrants`. |
| `NetworkModeEvents` | network | The events the network modes add to the element's (`WebSandboxEventMap`): in a build that has them, the element's event map holds these too. |
| `NetworkModeMethods` | network | The methods the network modes add to the element (`WebSandbox`): in a build that has them, the element has these too, and in the default build it has none of them. |
| `NetworkSandboxDefinition` | network | The definition of an element that runs the network modes only, in the build with them: no `documentUrl`, since strict, cooperative and worker mode keep documents of their own. |
| `NetworkSandboxOptions` | network | The options that open the network: `origins` and `fetchBridge`. |
| `RpcError` | every build | The shape of every rejection of `call()` and `callWithTimeout()`: a plain `Error` with an own `code`. |
| `RpcErrorCode` | every build | Why a call was refused: the `code` of an `RpcError`. |
| `RpcLibraryCode` | every build | The codes a library method (a `sandbox:` name) reports, from one closed set disjoint from `RpcErrorCode`: the fetch bridge's `FETCH_…` codes and the guest writes' `FileErrorCode` values. |
| `SafeCapability` | every build | A member of `SAFE_CAPABILITIES`: an entry of the `capabilities` option. |
| `SandboxApp` | every build | The app `start()` runs: its own content, what its author wrote. |
| `SandboxCapability` | network | A value that may end up in a frame's `sandbox` attribute: a `SafeCapability` or a member of `UNSAFE_SANDBOX_FLAGS`. |
| `SandboxConfig` | every build | The options of one of the modes the build has (`SandboxConfigByMode`), the app's and the embedder's together: a union keyed by `mode`. |
| `SandboxConfigByMode` | every build | The configuration of each mode this build of the package has, by the mode's name. |
| `SandboxConfigOptions` | every build | The options every mode takes, and the ones a mode's config narrows (`SealedSandboxConfig`, and in a build with the network modes the configurations of strict, cooperative and worker mode). |
| `SandboxFiles` | every build | The guest's view of the registered files: the global `sandboxFiles`, present in every environment (empty when no file is registered). |
| `SandboxGrants` | every build | What the embedder allows the app `start()` runs: the host methods, and every option that is not the app's own (`SandboxApp`), for the modes this build has, keyed by `mode` as `SandboxConfig` is. |
| `SandboxLog` | every build | The `detail` of a `sandbox-log` event: one log line, frozen. |
| `SandboxLogLevel` | every build | The level of a `SandboxLog` line. |
| `SandboxOrigins` | network | The `origins` option: the exact origins the guest may load each kind of resource from, one list per kind. |
| `SandboxState` | every build | Where the element is in its lifecycle; read it from `state`. |
| `SandboxViolation` | every build | The `detail` of a `violation` event: the guest's policy refused a load. |
| `SealedSandboxConfig` | every build | The configuration of sealed mode, the default ([ADR-008](ADR-008-sealed-mode.md)): strict mode with no network. |
| `SealedSandboxDefinition` | every build | The element's tag name, and where the page serves sealed mode's view. |
| `StrictSandboxConfig` | network | The configuration of strict mode ([ADR-005](ADR-005-strict-mode.md)): sealed mode's view and worker, with the network options. |
| `StrictSandboxOrigins` | network | `SandboxOrigins` in strict mode: no `scripts`, since the view runs only the library's bootstrap ([ADR-005](ADR-005-strict-mode.md)). |
| `UnsafeCapability` | network | A member of `UNSAFE_CAPABILITIES`: an entry of the `unsafeCapabilities` option. |
| `UnsafePermission` | network | A member of `UNSAFE_PERMISSIONS`: a capability granted through the frames' `allow` attribute, not a sandbox flag. |
| `WebSandboxDefinition` | every build | What `defineWebSandbox` takes in this build: one of the definitions of `WebSandboxDefinitionByBuild`. |
| `WebSandboxDefinitionByBuild` | every build | The definitions `defineWebSandbox` takes, by the build that takes them. |
| `WebSandboxEventMap` | every build | The events the element dispatches, and the `detail` of each: the type map of `addEventListener()`. |
| `WorkerSandboxConfig` | network | The configuration of worker mode: guest code runs in a worker inside the frame. |
<!-- generated:end -->

The playground's scenarios (`src/lib/presets.ts`) are not part of the package: each preset is a `code` payload
with the `rules` (a config every mode can run) and optional `files` it runs with, shared with the regression
specs.

---

## Examples

**Markup with a host method** (cooperative mode):

```js
const sandbox = document.querySelector('web-sandbox');
sandbox.start({
    html: `<button id="b">Save</button>
           <script>b.onclick = () => bridge.call('save', { at: Date.now() });</script>`,
}, {
    mode: 'cooperative',
    capabilities: ['allow-scripts'],
    methods: {
        save: (record) => {
            // one thing, to a destination you fixed, with the fields you expect (never `store.put({ ...record })`: the app would pick the key)
            if (typeof record?.at !== 'number') throw new Error('save: bad record');
            store.put({ id: 'last-save', at: record.at });
        },
    },
});
```

**Calling into the guest, branching on codes**:

```js
sandbox.addEventListener('ready', async () => {
    try {
        console.log(await sandbox.callWithTimeout(2000, 'sum', 1, 2));
    } catch (error) {
        if (error.code === 'UNKNOWN_METHOD') console.warn('the guest exposes no sum()');
        else if (error.code === 'TIMEOUT') console.warn('the guest did not answer');
        else throw error;
    }
});
```

**Strict mode with files, a watchdog and the fetch bridge** (sealed mode, the default, has no `fetchBridge`):

```js
sandbox.start({
    entry: 'main.js',
    files: {
        'main.js': `
            sandboxView.render('<button id="load">Load</button><ul id="list"></ul>');
            sandboxView.on('click', 'load', async () => {
                const items = await (await sandboxFetch('https://api.example/items')).json();
                sandboxView.render(items.map((_, n) => '<li id="item-' + n + '"></li>').join(''), 'list');
                // what the API returns is text, never markup: text() assigns it, so nothing needs escaping
                items.forEach((item, n) => sandboxView.text('item-' + n, String(item.name)));
            });`,
    },
}, {
    mode: 'strict',
    watchdogTimeout: 2000,
    fetchBridge: { allow: ['https://api.example'] },
});
sandbox.addEventListener('fetch', (e) => console.log(e.detail.outcome, e.detail.url));
sandbox.addEventListener('terminated', (e) => console.warn(e.detail.reason));
```

**Observing a sandbox**:

```js
sandbox.addEventListener('sandbox-log', (e) => console.log(`[${e.detail.source}]`, e.detail.level, ...e.detail.args));
sandbox.addEventListener('violation', (e) => console.warn('violation', e.detail.directive, e.detail.blockedURI));
```

---

## Measured figures

<a id="measured-figures"></a>Examples that stand beside a bound, never part of it: each is dated, names its engines and machine, and no test pins it
(the bounds themselves are stated where they apply, and each has its test). The figures of [the view's cost to the host
page](#the-views-cost-to-the-host-page) and of [Budgets](#budgets) stay with their bounds, but for the costs of the
listeners, which Budgets links ([below](#measured-listeners)).

### Start-up

<a id="measured-start-up"></a>Start-up of a sealed build ([Registering the element](#registering-the-element)), from insertion to `ready` with the file in the browser's cache, measured 2026-11-19 on a shared 4-core machine (medians of 24 starts, two runs): Chromium 159 31 and 37 ms, Firefox 159 64 and 70 ms, WebKit 27.2 36 and 37 ms, against 34, 64 and 33 ms with the view as a `srcdoc` document.

### The check of the file

<a id="measured-the-check-of-the-file"></a>The cost of [the check of the file](#registering-the-element). Measured 2026-11-20 on a 4-core machine, loopback, from insertion to `ready` (medians of 12, two runs, the second on an idle machine), a page's first build with a cold and a warm cache against a later build, which makes no check: Chromium 159 41 and 42 ms against 35 ms, then 36 and 33 against 28; Firefox 159 74 and 77 against 67, then 56 and 50 against 45; WebKit 27.2 90 and 82 against 38, then 46 and 48 against 26. With a cacheable file, Chromium's frame took the check's response from the cache (one request reached the server); Firefox and WebKit requested the file again for the frame (two).

### The start-up gates

<a id="measured-the-start-up-gates"></a>The cost of the start-up gates and the wait for the worker's verdicts. Measured 2026-11-20 on a 4-core machine (load average 3.9), loopback, from insertion to `ready` for a later build of a page (the file checked, the check kept), medians of 12: Chromium 159 41 ms, Firefox 159 74 ms, WebKit 27.2 31 ms, against 35, 67 and 38 ms before them on the same machine (the first run above).

### The policy check

<a id="measured-the-policy-check"></a>The cost of the policy check. Measured 2026-11-20 on a shared 4-core machine, loopback, from insertion to `ready` on a new page each (medians of 24, alternating with a file whose check provokes nothing; three runs): Chromium 159 98 to 105 ms against 103 to 113, Firefox 159 157 to 167 against 144 to 151, WebKit 27.2 88 to 108 against 103 to 126: on Firefox 10 to 16 ms, on the others within the spread of a first start. With three cores kept busy, 200 starts per engine were all `ready`, and none dispatched a `violation`.

### Listeners

<a id="measured-listeners"></a>The view's held-key listeners (a keydown's, a keyup's and the click's check of the flag; Playwright 1.65.1's builds, shared 4-core VM, 2026-11-19): 0.3 to 3 ns for the three bodies, and 0.5 µs (Chromium) to 1.1 µs (Firefox, WebKit) more on the dispatch of a keydown, a click and a keyup, and up to 3.1 µs (Firefox) in a run beside another suite's. The pointer hold of the content heights' row (Playwright 1.65.1's builds, shared 4-core VM, 2026-11-30): the body of the element's `pointerenter` and `pointerleave` listeners, 70 ns (Firefox, WebKit) to 98 ns (Chromium) a crossing with a height held; the view's bookkeeping of a press, 10 to 36 ns, and 0.5 µs (Chromium) to 2.6 µs (Firefox) the first time an element is pressed (its two release listeners). The view's reading of the button state for the user's latest act (`VIEW_BUTTON_EVENTS`; Playwright 1.65.1's builds, shared 4-core VM, 2026-12-13): 5 to 30 ns for its body, and 0.4 µs (Chromium) to 0.8 µs (Firefox, WebKit) more on the dispatch of a `pointermove`, the one of its events that comes in a stream.
