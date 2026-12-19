# Already done (as of the first backlog)

So `IMPROVEMENTS.md` is not re-proposed wholesale:

- **`MessageChannel` communication** (§3) — `setupChannel()` (`src/host.ts:150`), both modes.
- **Promise-based RPC, both directions** — `src/lib/rpc.ts` over the same channel, both modes (B1).
- **CSP generation from typed config** — `src/lib/csp/csp-generator.ts`, hardened with a
  `default-src 'none'` fallback and 12 passing unit tests.
- **Opaque origin via `srcdoc`** — closes findings 03 and 05 by construction.
- **Headless worker mode** — isolated inside the sandbox frame since S1.
- **Lifecycle state machine** (§4) — `state`, `terminate()` and `reset()` on the element, without
  the XState dependency (B2).
- **Virtual files** — guest-realm blob URLs through `sandboxFiles`, both modes, named from markup,
  modules, stylesheets and `srcset` (C1–C3, ADR-004).
