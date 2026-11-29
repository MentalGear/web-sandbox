# ADR-009 history

History, not current state: the text of [ADR-009](../../ADR-009-network-modes-build-flag.md) that its amendments replaced, verbatim, as it stood at commit a053835. Where a passage differs from the ADR, the ADR holds. Only the targets of relative links are changed, to resolve from this folder.

## Amendment (2026-11-28): the served document ([ADR-010](../../ADR-010-served-document.md))

Sealed mode's view became the served file `sealed-document.html`, whose bootstrap is one text in both builds (the owner's decision D8). The passages it replaced:

### Point 7 of the decision

7. **The hashed bootstrap is each build's own.** The library has one hashed script. In the network build it runs the
   view, or the fetch bridge's frame where its script element has that role, as before, and its hash is the one it was.
   The default build has no bridge frame, so its bootstrap is the view alone and `viewScriptHash()` returns another
   value. A host page's policy lists the hash of the build it ships.

### What the default build is not yet, in the consequences

  lifecycle reducer's inputs for an announced port; and the parameter by which strict mode hands the view its network
  (`_prepareViewFrame`, `_getStrictWorkerSource`), which the default build gives `null`. Cutting them means two

### A condition to revisit, which D8 met

- sealed mode moves to served documents (D8): its build path changes, and the seam stays where it is;
