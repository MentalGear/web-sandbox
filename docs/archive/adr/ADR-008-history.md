# ADR-008 history

History, not current state: the text of [ADR-008](../../ADR-008-sealed-mode.md) that its amendments replaced, verbatim, as it stood at commit a053835. Where a passage differs from the ADR, the ADR holds. Only the targets of relative links are changed, to resolve from this folder.

## Amendment (2026-11-28): the served document ([ADR-010](../../ADR-010-served-document.md))

Sealed mode's view became the served file `sealed-document.html`, under the file's constant `<meta>` policy (the owner's decision D8). The passages it replaced:

### The view's policy, in point 1 of the decision

1. **No network, by construction.** The view's policy comes from its own template, `sealedViewPolicy`, whose input has no
   `origins` key: every fetch directive is `'none'`, or `blob:` for a kind of registered file, and `connect-src` is
   `'none'` always (the worker reads its files with `sandboxFiles.read()`, which makes no request).

### The host page's policy, at the end of point 1

   The host page's own policy is not the view's: the view and the worker are `srcdoc` and `blob:` documents, which
   inherit the page's whole policy list, with its text and its reporting endpoints, and every check of that list that
   refuses makes the browser report it, to the realm that tried and to the page's `report-uri` or `report-to` endpoint
   (BD6:ISO-1, BD6:ISO-2). So guest code never reaches such a check, by construction: point 2.

### The view's styles and loads, at the end of point 2

`style` attribute or a `<style>` element (ADR-005, "The renderer"), so the page's `style-src` needs nothing for them
   and reports none of them. What it still has checked against the host page's policy is the library's loads of
   registered files, which a page whose policy refuses `blob:` gets reports of, naming only `blob`
   ([Host page policy](../../API.md#host-page-policy)).

### The count of the inherited context's rows, in the consequences

  (research 24, §1). Of the 22 rows of the host page's inherited context, 5 do not apply in sealed mode, 2 are reduced and
  15 remain, each failing closed with a reason, closed by construction

### The shared view, in the consequences

- **Two modes share one view**, so drift between them is the risk.
