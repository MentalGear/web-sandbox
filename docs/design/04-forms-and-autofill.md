# 04 · Forms and the browser's autofill

**Status: built**, and described where the code is: [API.md](../API.md#forms-and-the-browsers-autofill), the `autofill`
row of [the threat model](../THREAT-MODEL.md#the-host-pages-context), and
[research 29](../research/29_autofill/README.md). This file says why the design depends on it and what is still owed.
Invariant I16 of [the folder's index](README.md).

## Why it is part of this design

A browser keeps the user's data for every site (the history of what they typed, keyed by a field's name; their
addresses, cards and logins) and fills form fields from it. Research 29 measured, with a seeded profile on Chromium 159
and Firefox 159:

| Store | Today's view, before the value model | In a served document, before the value model |
| :--- | :--- | :--- |
| History of what the user typed | reached the guest, after the user picked the suggestion | the same |
| Saved passwords | never filled or offered | never filled or offered |
| Saved addresses and cards (Chromium) | not offered, only because of how Chromium treats a frame inside a shadow root | **filled at Chromium's defaults**: the whole address or card after one choice, fields moved off-screen included |

The served document ([03](03-served-document.md)) gives the view an `http(s)` URL, which is what turns the last row on.
So the value model had to exist before the served document does.

## What is built

The invariant: the guest receives from a control only what the user entered into that control. Besides it, the guest can tell that a fill happened (every other control is a new element), and with `allowFieldContentStyles` (true by default) it reads, on Chromium during a preview, which fields of the saved profile hold a value, never the values: the `fieldContent` residual, below.

| Layer | What it does | Rung |
| :--- | :--- | :--- |
| The view owns `name` | every control gets a name the view drew; the guest sees its own names in what is forwarded | by construction: no store of the browser holds anything under that name |
| `autocomplete` is the view's | off the guest's allowlist, and `off` on every form and field | by construction, for the browsers that honour it |
| The value model | a control's value is accepted only from a trusted event on the control the user is in; any other change is undone before anything is forwarded | a model in the view, independent of any one browser's rules |
| The browser's state of a control is not the guest's to select (BD8:ISO-1) | no guest rule names a pseudo-class or pseudo-element off the view's allowlists (`:autofill` and its aliases, the `-internal-` states, and every name an engine adds, are not on them), in a `<style>` or a registered stylesheet, which the view makes admitted, so a `<link>` and its `@import`s load no other text (its bytes are the admitted text after a UTF-8 byte order mark, so the browser parses that text whatever encoding the file names: BD9:ISO-1); after a fill every control the browser can fill but the one the user is in is replaced by a new element, whether the fill reached it or not (BD9:ISO-2: a new element lacks a last remembered size and every other state the engine keeps of an element, so renewing only the fields a fill reached said which they were). With `allowFieldContentStyles: false`, `:placeholder-shown` is left out too and no declaration keeps `field-sizing` | by construction: the guest's layout is not a function of `:autofill` or any other state the browser keeps (but, by default, of what a preview does to `:placeholder-shown` and `field-sizing`: the `fieldContent` residual), so its readback (`rect`, scroll extents) says nothing of it, during a preview or after it; with the grant's `false`, not of a preview at all. Which controls are new elements is the same whatever the fill reached: the replacement follows the fill of the user's own field, which every fill has (Chromium marks it, measured) |

What remains by design: a value written into the field the user is in, while they are in it, is taken as theirs (one
suggestion they pick for that field, or text an extension inserts where they type). And that a fill happened: the other
controls are new elements after it, as the value the guest receives from the user's field already shows. On an engine
that marks no field it fills, the replacement follows the first field the model undid, so it says that the fill reached
a field besides the user's: one bit a fill, not one a field (not measured on Safari; Chromium marks the user's field on
every fill).

What remains by default (owner, 2026-11-29): `allowFieldContentStyles`, true unless the embedder sets it `false`, admits
`:placeholder-shown` and keeps `field-sizing`, for CSS-only floating labels and fields that grow with what they hold. A
preview turns the one off and sizes the other by the suggestion, so on Chromium the guest can read back, during a
preview, which fields of the user's saved address or card hold a value, never the values (the `autofill` row's residual
`fieldContent`; measured in [research 29](../research/29_autofill/README.md#the-browsers-state-of-a-field-bd8iso-1)).
The owner judged that knowledge, without the data, of little risk against the two features lost; `false` removes it.

## What is still owed

| Owed | When |
| :--- | :--- |
| The research 29 harness against the library **in the served document**: **measured on Chromium 158.0.8127.36** (2026-11-28), framed as the element frames it (the file's frame `sandbox="allow-scripts allow-forms"`): one choice gives the guest the chosen field and nothing else, at Chromium's defaults and with `AutofillExtractShadowDomIframes`; no login and no history. The view forwards no event of a field the browser filled besides the chosen one (the run found that it did, with the undone value: one bit per field of the saved profile; fixed in the value model, `b28ee25`, and measured again). The guest's CSS did read which fields a preview or a fill reached, through `:autofill`, `:placeholder-shown` and `field-sizing` and the layout it reads back (BD8:ISO-1); with the allowlists and `allowFieldContentStyles: false` no extent changes on a preview, after Escape or after a fill; with the grant left out, the default, the fields a preview fills read differently while it lasts, and none after it (measured 2026-11-29) ([research 29](../research/29_autofill/README.md#the-browsers-state-of-a-field-bd8iso-1)) | done |
| The same on **Firefox 159.0**: **measured** (2026-11-28): no login, no form history and no address reached the guest in the served document; Firefox offers no address in a frame inside a shadow root (the plain served document in one was offered only its form history, which the view keeps out), so the value model is what holds if it starts to. WebKit 27.2 (Playwright's build): its control offered nothing, so it measures nothing ([research 29](../research/29_autofill/README.md#firefox-1590-and-webkit-272)) | done |
| Safari, with the checklist of research 29 | before the docs promise it there |
| Firefox's saved cards (its addresses: the row above) | the same |
| A password manager's extension, with the checklist of research 29 | the same |
