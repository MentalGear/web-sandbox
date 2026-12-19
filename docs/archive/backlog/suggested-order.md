# Suggested order (of the first backlog)

| Milestone | Items | Why in this order |
| :--- | :--- | :--- |
| **M1 · Turn the lights on** | T1, T2, T3, D2 | Until the suite runs, no security claim is verified and no later change is safe. CI belongs here so the same drift cannot recur. |
| **M2 · Make the claims true** | S1, S2, S7, S9, D1, B3, B4 | A documented capability that does not hold (S1) or does not install (D1) costs more than a missing one. B3/B4 ride along — DevTools is silent and the element self-registers nowhere. |
| **M3 · Harden** | S3, S4, S13, S15, S16, T4, T5, H3 | The injection path and the session-id model are the two places where the design's assumptions are unverified; presets and type checking keep them that way. S13 is a candidate egress route that CSP does not cover. S15 leaks the host page's URL to the guest; S16 lets a config meant to deny widen the policy. |
| **M4 · Make it adoptable** | B1, B7, B2, C1, C2 | RPC + lifecycle is the parity bar set by websandbox and Penpal; B7 makes RPC failures safe to branch on; the VFS is the differentiator, so it must actually work. |
| **M5 · Extend** | B5, B6, C3, C5, S5, S6, D3, H1, H2, H5 | Observability, quotas, docs and hygiene once the base is trustworthy. |
| **Bets** | hosted-origin mode, QuickJS spike | Independent; run when there is slack. |
