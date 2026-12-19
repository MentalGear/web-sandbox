/**
 * The engine-difference ledger: one row for every difference between Chromium, Firefox and WebKit that the library or
 * its tests still observe. A difference is either made uniform (and leaves the ledger) or stays, and then it has a row
 * here: what differs, what each engine does, why it stays, and the specs that pin it.
 *
 * Values first: this is the one list. The table of docs/THREAT-MODEL.md ("Engine differences that change a guarantee")
 * is rendered from it (`bun run docs:gen`), and `test/unit/engine-ledger.test.ts` keeps the specs honest: every
 * `browserName`-dependent branch, per-engine map or `engines:` override under `test/e2e/` cites the id of its row in a
 * `// ledger: <id>` comment, no cited id is unknown, and every row is cited by each spec it names. An engine difference
 * can therefore not enter the suite silently.
 *
 * Two rows state values that live in tables of their own, `COOKIE_ENGINE_FACTS` and `CONNECT_ENGINE_FACTS`; their cells
 * are rendered from those tables, so no engine's behaviour is stated twice.
 *
 * Internal: not exported from the package.
 */
import { COOKIE_ENGINES, engineClause } from './cookie-facts';
import { CONNECT_ENGINE_FACTS, CONNECT_ENGINES } from './connect-facts';

export interface EngineDifference {
    /** What differs, in a phrase. */
    readonly what: string;
    /** What each engine does. */
    readonly chromium: string;
    readonly firefox: string;
    readonly webkit: string;
    /** Why it stays (the layer it comes from) and what the library does about it. */
    readonly why: string;
    /** The specs that pin it; each one carries a `// ledger: <id>` comment. */
    readonly tests: readonly string[];
}

const cookie = (engine: (typeof COOKIE_ENGINES)[number]) => engineClause(engine, 'sameSite', undefined, false).replace(/^[^:]+: /, '') + ' to the host page\'s site (the table below)';
const connect = (engine: (typeof CONNECT_ENGINES)[number]) => {
    const facts = CONNECT_ENGINE_FACTS[engine];
    return `a \`'self'\` source ${facts.selfAdmitsOtherOrigins ? 'admits' : 'does not admit'} an origin it does not name; a host without a scheme: ${facts.bareHostAdmitted}; \`wss://h\` ${facts.wssSourceAdmitsHttps ? 'also admits' : 'does not admit'} \`https://h\``;
};

/**
 * What each engine does when a cooperative guest takes focus and uses the clipboard (the row `focus-and-clipboard`, whose
 * cells are rendered from these values; test/e2e/guest-realm-hardening.spec.ts expects exactly them). Values of
 * Chromium 159, Firefox 159 and WebKit 27.2 (Playwright 1.65.1).
 */
export const FOCUS_AND_CLIPBOARD_FACTS = {
    // a frame's focus() without a user's gesture is ignored
    chromium: { guestTakesFocus: false, keystrokesReachGuest: false, writeTextAfterClick: false, writeTextInClickHandler: false, copyAfterClick: true },
    firefox: { guestTakesFocus: true, keystrokesReachGuest: true, writeTextAfterClick: true, writeTextInClickHandler: true, copyAfterClick: true },
    webkit: { guestTakesFocus: false, keystrokesReachGuest: false, writeTextAfterClick: true, writeTextInClickHandler: true, copyAfterClick: false },
} as const;

const focusAndClipboard = (engine: keyof typeof FOCUS_AND_CLIPBOARD_FACTS) => {
    const facts = FOCUS_AND_CLIPBOARD_FACTS[engine];
    const focus = facts.guestTakesFocus
        ? `Focus moves to the guest's element and ${facts.keystrokesReachGuest ? 'the keystrokes reach the guest' : 'the keystrokes do not reach the guest'}`
        : 'The host page keeps focus, so the keystrokes go to the host page';
    const write = facts.writeTextAfterClick ? 'works after a click' : facts.writeTextInClickHandler ? "is refused after a click and works in the click's own handler" : 'is refused';
    return `${focus}; \`writeText()\` ${write}; \`execCommand('copy')\` ${facts.copyAfterClick ? 'works' : 'is refused'} after a click`;
};

/**
 * What each engine defers in the view until the host page scrolls near the element's box (the row
 * `host-window-lazy-rendering`, whose cells are rendered from these values; test/e2e/sealed-host-window.spec.ts expects
 * exactly them). `lazyImageLoads`: an `img` with `loading="lazy"` far down the box loads when the host page scrolls near it;
 * `contentVisibilityLaysOut`: an element with `content-visibility: auto` is laid out then. Values of Chromium 159,
 * Firefox 159 and WebKit 27.2 (Playwright 1.65.1; BD12:EMBEDDER-2, BD12:EMBEDDER-4).
 */
export const HOST_WINDOW_FACTS = {
    chromium: { lazyImageLoads: false, contentVisibilityLaysOut: true },
    firefox: { lazyImageLoads: true, contentVisibilityLaysOut: true },
    webkit: { lazyImageLoads: true, contentVisibilityLaysOut: false },
} as const;

const hostWindowLazyRendering = (engine: keyof typeof HOST_WINDOW_FACTS) => {
    const facts = HOST_WINDOW_FACTS[engine];
    const image = facts.lazyImageLoads ? 'a lazy image loads when the host page scrolls near it' : 'a lazy image did not load in the view';
    const layout = facts.contentVisibilityLaysOut ? '`content-visibility: auto` lays an element out then' : '`content-visibility: auto` lays an element out at once';
    return `${image}; ${layout}`;
};

/**
 * What each engine hands the view of the host page's own presentation state, which a guest reads back as layout through
 * the media features its CSS evaluates (the row `host-presentation`, whose cells are rendered from these values;
 * test/e2e/host-presentation.spec.ts expects exactly them). `colorSchemeFollowsHost`: the view prefers the colour scheme
 * the frame inherits from the host page (its root, the element or an ancestor, or its `<meta name="color-scheme">`), not
 * the user's; `zoomScalesResolution`: the host page's CSS `zoom` on the element or an ancestor scales the view's
 * `resolution` and `devicePixelRatio`; `fullscreenDisplayMode`: while the host page shows an element of its own
 * fullscreen, the view matches `display-mode: fullscreen`. Values of Chromium 159, Firefox 159 and WebKit 27.2
 * (Playwright 1.65.1).
 */
export const HOST_PRESENTATION_FACTS = {
    chromium: { colorSchemeFollowsHost: false, zoomScalesResolution: true, fullscreenDisplayMode: true },
    firefox: { colorSchemeFollowsHost: true, zoomScalesResolution: false, fullscreenDisplayMode: true },
    webkit: { colorSchemeFollowsHost: false, zoomScalesResolution: false, fullscreenDisplayMode: false },
} as const;

const hostPresentation = (engine: keyof typeof HOST_PRESENTATION_FACTS) => {
    const facts = HOST_PRESENTATION_FACTS[engine];
    const scheme = facts.colorSchemeFollowsHost ? "the view's `prefers-color-scheme` follows the host page's `color-scheme`" : "the view's `prefers-color-scheme` is the user's, whatever the host page's `color-scheme`";
    const zoom = facts.zoomScalesResolution ? "the host page's `zoom` on the element or an ancestor scales the view's `resolution`" : "the host page's `zoom` leaves the view's `resolution` as it is";
    const fullscreen = facts.fullscreenDisplayMode ? 'the view matches `display-mode: fullscreen` while the host page is fullscreen' : 'the view does not match `display-mode: fullscreen` while the host page is fullscreen';
    return `${scheme}; ${zoom}; ${fullscreen}`;
};

/**
 * What a middle click on the controls of a guest's `<video controls>` or `<audio controls>` pastes into the guest's field
 * after the user's primary press there, when the guest re-renders the pressed player and puts the focus back in the field
 * between the press and the release (the row `media-primary-paste`, whose cells are rendered from these values;
 * test/e2e/view-media-primary-paste.spec.ts expects exactly them). `pastesPrimary`: the release pastes Linux's PRIMARY
 * selection into the field, which reaches the guest's worker. Values of Chromium 159, Firefox 159 and WebKit 27.2
 * (Playwright 1.65.1, Linux; BD15:EMBEDDER-2, BD15:EMBEDDER-1).
 */
export const MEDIA_PRIMARY_PASTE_FACTS = {
    chromium: { pastesPrimary: true },
    firefox: { pastesPrimary: false },
    webkit: { pastesPrimary: false },
} as const;

const mediaPrimaryPaste = (engine: keyof typeof MEDIA_PRIMARY_PASTE_FACTS) => MEDIA_PRIMARY_PASTE_FACTS[engine].pastesPrimary
    ? "The player's controls raise no press or release of the middle button to the view's document, and the re-rendered player no `auxclick`: the release pastes the PRIMARY selection into the field the guest refocused, and the guest's worker reads it"
    : 'Nothing is pasted into the field, the player re-rendered and the field refocused or not';

/**
 * Whether a guest's audible `<video autoplay>` starts in the view, with `allowAutoplay: true`, before and after the user's
 * click or key on the host page, and whether the guest can read it back (the row `autoplay-activation`, whose cells are
 * rendered from these values; test/e2e/view-autoplay-activation.spec.ts expects exactly them). `audibleStarts`: `never`,
 * `after-host-act` (once the page has the user's activation, at the guest's next autoplay attempt) or `at-once`;
 * `playingReadBack`: the guest's rule on an ancestor of the video, `:has(:playing)`, changes the layout while the video
 * plays, so the guest reads whether it plays (Chromium parses `:playing` but did not restyle by it while a muted video
 * played). A muted video starts at once on every engine. Values of Chromium 159, Firefox 159 and WebKit 27.2 (Playwright 1.65.1, Linux; BD15:EGRESS-1).
 */
export const AUTOPLAY_ACTIVATION_FACTS = {
    chromium: { audibleStarts: 'never', playingReadBack: false },
    firefox: { audibleStarts: 'after-host-act', playingReadBack: true },
    webkit: { audibleStarts: 'at-once', playingReadBack: true },
} as const;

const AUDIBLE_STARTS = {
    never: 'does not start, before or after the user\'s act on the host page (the frame has no `autoplay` delegated)',
    'after-host-act': "starts once the host page has the user's activation (their click or key on it), at the guest's next autoplay attempt, and not before",
    'at-once': "starts at once, with or without the user's act (Playwright's WebKit enforces no autoplay rule; Safari is not measured)",
} as const;

const autoplayActivation = (engine: keyof typeof AUTOPLAY_ACTIVATION_FACTS) => {
    const facts = AUTOPLAY_ACTIVATION_FACTS[engine];
    const reads = facts.playingReadBack ? 'a rule of the guest\'s on `:has(:playing)` lays out by it, which the guest reads back' : 'a rule of the guest\'s on `:has(:playing)` did not lay out by a playing (muted) video';
    return `An audible \`<video autoplay>\` ${AUDIBLE_STARTS[facts.audibleStarts]}; ${reads}`;
};

/**
 * What the view sees of the host page printed, which a guest reads back as layout (the row `host-print`, whose cells are
 * rendered from these values; test/e2e/view-host-print.spec.ts expects exactly them). `printMediaInView`: while the host
 * page's media is `print` (as Playwright emulates it), the view's `print` media matches, so a `@media print` rule of the
 * guest's applies; `printsInPlaywright`: Playwright prints a page on the engine (`page.pdf()`), and there a print loads the
 * view's lazy images. Values of Chromium 159, Firefox 159 and WebKit 27.2 (Playwright 1.65.1; BD15:EGRESS-2).
 */
export const HOST_PRINT_FACTS = {
    chromium: { printMediaInView: true, printsInPlaywright: true },
    firefox: { printMediaInView: true, printsInPlaywright: false },
    webkit: { printMediaInView: true, printsInPlaywright: false },
} as const;

const hostPrint = (engine: keyof typeof HOST_PRINT_FACTS) => {
    const facts = HOST_PRINT_FACTS[engine];
    const media = facts.printMediaInView ? "the view's `print` media matches while the host page's does" : "the view's `print` media does not match while the host page's does";
    const print = facts.printsInPlaywright ? "a print of the host page loads the view's lazy image" : 'a print is not measured (Playwright prints on Chromium only)';
    return `${media}; ${print}`;
};

/**
 * Whose edits the user's undo and redo keys walk in a field of the view (the row `undo-history-scope`, whose cells are
 * rendered from these values; test/e2e/view-undo-history.spec.ts expects exactly them). `historyIsThePage`: one undo
 * history for the page, every frame's edits in it, so the user's Undo or Redo in the view undoes or redoes the page's
 * newest edit first: past their newer edits in the guest's field, their typing in a field of the host page or of the
 * page's other frames, with trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) there. Values of Chromium 159, Firefox 159 and WebKit 27.2 (Playwright 1.65.1, Linux).
 */
export const UNDO_HISTORY_FACTS = {
    chromium: { historyIsThePage: false },
    firefox: { historyIsThePage: false },
    webkit: { historyIsThePage: true },
} as const;

const undoHistory = (engine: keyof typeof UNDO_HISTORY_FACTS) => UNDO_HISTORY_FACTS[engine].historyIsThePage
    ? "The page's: the user's Undo or Redo in the view undoes or redoes the page's newest edit first, whichever field it is in: past their newer edits in the guest's field, their typing in a field of the host page or of the page's other frames, same-origin or not, with trusted `beforeinput` and `input` (`historyUndo`, `historyRedo`) there"
    : "The frame's: the user's Undo or Redo in the guest's field walks the view's edits only, never the host page's";

const E2E = 'test/e2e/';

/** The ledger, by row id. */
export const ENGINE_DIFFERENCES = {
    'view-thread': {
        what: "Where the strict view runs, so whether a view stall stalls the host page",
        chromium: "Its own process on the desktop (127+); the host page's thread in the headless shell and on Android",
        firefox: "The host page's thread",
        webkit: "The host page's thread",
        why: "The browser's process model. Isolation cannot be emulated; the bound on the view's cost (docs/API.md) is stated for every engine, and availability, not isolation, is what it promises",
        tests: [`${E2E}view-bound.spec.ts`],
    },
    'cooperative-thread': {
        what: "Whether a cooperative frame shares the host page's thread",
        chromium: "Its own process in some environments, the host's thread in others",
        firefox: "Not fixed: the suite measures it per run",
        webkit: "The host page's thread",
        why: "Browser policy, not the page's to set. A cooperative guest loop can freeze the host page where it shares the thread; strict mode, whose guest code runs in a worker, is the answer",
        tests: [`${E2E}watchdog.spec.ts`],
    },
    'firefox-rejection-reports': {
        what: "Who pays for a worker's unhandled rejections and uncaught errors",
        chromium: "Nothing once the worker cancels them",
        firefox: "Reports every rejection on the host page's thread, cancelled or not",
        webkit: "Nothing once the worker cancels them",
        why: "Firefox reports before anything in the worker can stop it. The uncaught budget (`UNCAUGHT_PER_SECOND`, `UNCAUGHT_CHARACTERS_PER_SECOND`) ends the sandbox instead",
        tests: [`${E2E}error-cost-and-queued-calls.spec.ts`],
    },
    'webkit-muted-errors': {
        what: "The text of an uncaught error of a revoked script or of code compiled from a string",
        chromium: "The error and its text, in the worker and in cooperative mode",
        firefox: "The error and its text, in the worker and in cooperative mode",
        webkit: "`Script error.` in cooperative mode's inline scripts and in worker mode's worker; strict mode's view relays the real text and counts its characters in the uncaught budget",
        why: "WebKit mutes errors whose script it cannot resolve to the document's origin. Worker mode has no view to count in, and cooperative mode no API; the line is the browser's",
        tests: [`${E2E}relay-and-rpc-budgets.spec.ts`, `${E2E}error-cost-and-queued-calls.spec.ts`, `${E2E}uncaught-event-reads.spec.ts`],
    },
    'worker-violation-reports': {
        what: "`securitypolicyviolation` reports raised inside a worker (`source: 'logic'`) for `importScripts` or a module `import()` in worker mode (strict and sealed mode's build refuses an entry that calls `import()`, and their worker has no `importScripts`; a refused `fetch()`, `XMLHttpRequest` or `WebSocket` is the request gate's own report on every engine)",
        chromium: "Raises the refusal in the worker (`script-src-elem`)",
        firefox: "The refusal reaches the creating document (in strict and sealed mode, the view's report)",
        webkit: "Raises the refusal in the worker (`script-src-elem`), as Chromium",
        why: "Each engine reports a refused worker import its own way (Chromium and WebKit in the worker, Firefox to the creating document). Reports from the guest's realm are claims, and the refusal itself is the same on every engine",
        tests: [`${E2E}violations.spec.ts`, `${E2E}worker-security.spec.ts`, `${E2E}blob-delivery.spec.ts`],
    },
    'reporting-api-delivery': {
        what: "Whether a host page's `report-to` endpoint (`Reporting-Endpoints`) receives its policy's reports in the e2e harness",
        chromium: "None arrived, not even the host page's own, within 180 s (headless; measured)",
        firefox: 'None: the Reporting API is off, so a page with `report-to` alone receives nothing',
        webkit: "Delivered as `csp-violation` reports, the host page's own within seconds",
        why: "A limit of the harness (Chromium) and an engine's default (Firefox); `report-uri` is delivered on every engine. The library's guarantee does not depend on it: the guest's worker reaches no refusing check of the host page's policy, so no endpoint of it has anything to receive (INHERITED_CONTEXT.cspReporting); the spec asserts it on `report-uri` on every engine, and on `report-to` where a report arrives",
        tests: [`${E2E}sealed-host-policy.spec.ts`],
    },
    'reporting-opaque-origin': {
        what: "Whether an opaque-origin (sandboxed) document and its worker file reports (deprecation reports with the guest's own line and column, CSS deprecations the guest triggers through the CSSOM) under `Reporting-Endpoints`, `Report-To`, `NEL`, `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy`, `Permissions-Policy-Report-Only`, `Document-Policy-Report-Only` or `Integrity-Policy-Report-Only` on the served file's response",
        chromium: "Queues none for the sealed view or its worker (DevTools protocol, `Network.enableReportingApi`), while a top-level page under the same header, doing the same acts, queues a deprecation report; delivery to an endpoint was never observed in the e2e harness, even from that page, so the evidence is the queue (Chromium 159)",
        firefox: "Raises none, for the view or its worker, and a top-level page raises none either (Firefox 159)",
        webkit: "Raises none, for the view or its worker, and a top-level page raises none either (WebKit 27.2)",
        why: "The browser's Reporting API files a document's reports only for a document with an origin to report for; the sealed view and its worker are opaque-origin, so a header on the served file that names an endpoint has nothing to receive. The check of the file does not refuse these headers (design 03, \"The check of the file\"), so this row is the fact their safety rests on. The spec asserts it at the endpoint on every engine and at the queue on Chromium, where its control page queues",
        tests: [`${E2E}served-file-reporting.spec.ts`],
    },
    'entry-parse-detail': {
        what: "The guest line for a strict entry that does not parse (the reason, the host line and the state are the same on every engine)",
        chromium: "`Uncaught SyntaxError: <the engine's message>`",
        firefox: "`Uncaught the entry did not parse (this browser gives no detail)`: its error event carries no message, and the library tells the unparsed entry from a refused worker with a one-statement probe worker and states the placeholder",
        webkit: "`Uncaught the entry did not parse (this browser gives no detail)`, as Firefox",
        why: "Firefox and WebKit give a worker's syntax error no message or line. The library cannot recover what the engine withholds; the message of an engine that gives one is the guest's error text, relayed as a guest line, and no line or column is part of the API on any engine",
        tests: [`${E2E}strict.spec.ts`],
    },
    'worker-global-set': {
        what: "Which of the allowlisted globals (`WORKER_GLOBALS`) and navigator members (`WORKER_NAVIGATOR_MEMBERS`) the guest worker has: a name an engine does not offer is not there (worker and strict mode alike; `SharedArrayBuffer`, on no allowlist (ONE_AGENT_ABSENT), and strict mode's missing `importScripts` and secure-context-only names, `SECURE_CONTEXT_ONLY`, are the same on every engine)",
        chromium: "Lacks `InternalError`, `onoffline`, `ononline`, and, because its opaque-origin worker is not a secure context, `CryptoKey`, `SubtleCrypto`, `Lock`, `LockManager`, the WebCodecs coders and image decoder (`AudioDecoder`, `AudioEncoder`, `VideoDecoder`, `VideoEncoder`, `ImageDecoder`, `ImageTrack`, `ImageTrackList`) and the navigator's `deviceMemory`, `globalPrivacyControl`, `locks`, `gpu` (worker mode; strict mode's worker keeps no secure-context-only name on any engine)",
        firefox: "Lacks `SecurityPolicyViolationEvent`, `QuotaExceededError`, `WebGLObject` and the navigator's `deviceMemory`, `gpu`",
        webkit: "Lacks `InternalError`, `onlanguagechange`, `scheduler`, `Scheduler`, `TaskController`, `TaskSignal`, `TaskPriorityChangeEvent`, `WebGLObject` and the navigator's `deviceMemory`, `globalPrivacyControl`, `gpu`",
        why: "Which APIs an engine ships (and, for secure-context-only ones, whether it counts a `blob:` worker of an opaque origin as secure). The library only deletes names off the allowlist, so an absent name is absent and none is added; no name that can make a request or open a channel differs (the four request makers are present on every engine, `importScripts` in worker mode)",
        tests: [`${E2E}worker-globals-and-termination.spec.ts`],
    },
    'view-report-delivery': {
        what: "Whether a refusal of the view's (a registered file's `blob:` load, on a page whose policy refuses `blob:`: the `cspReporting` residual) reaches the page's report endpoint",
        chromium: "Reports it to the page's endpoint, naming `blob`",
        firefox: "Reports it to the page's endpoint, naming `blob`",
        webkit: "Raises the violation in the view and sends the page's endpoint nothing from it (it reports the host page's own)",
        why: "Whether an engine delivers a report from an opaque `srcdoc` frame. Documented residual: every report names only `blob` as blocked, and the guest hears none. The guest's styles are no part of it on any engine: the view applies them through the CSSOM, which no `style-src` checks (docs/research/25_cssom_styles)",
        tests: [`${E2E}sealed-reach.spec.ts`],
    },
    'worker-eventsource-fontface': {
        what: "A worker the guest makes in cooperative mode: its `EventSource` and `FontFace` against the policy",
        chromium: "Refused by the policy",
        firefox: "Refused by the policy",
        webkit: "Refused by the policy",
        why: "A worker the guest makes is a realm the library never reaches; the library's own worker allowlist leaves both out, and every engine's worker policy checks refuse them",
        tests: [`${E2E}worker-globals-and-termination.spec.ts`],
    },
    'webassembly-unsafe-eval': {
        what: "WebAssembly under a policy without `'unsafe-eval'` or `'wasm-unsafe-eval'`",
        chromium: "Compiling is refused; nothing runs",
        firefox: "Compiling is refused; nothing runs",
        webkit: "Compiles, but every instantiation is refused; nothing runs",
        why: "WebKit checks the policy when it instantiates, not when it compiles (research 24). The library deletes `WebAssembly` from the worker unless `scriptUnsafe`, which keeps WebKit's compiler away from guest bytes and hides the compile-only difference",
        tests: [`${E2E}strict-entry-scope-and-links.spec.ts`],
    },
    'coep-require-corp': {
        what: "A host page with `Cross-Origin-Embedder-Policy` (`require-corp` or `credentialless`) without COOP, which does not make it cross-origin isolated",
        chromium: "Strict mode runs. Sealed mode runs under either value: the element's frame is credentialless, so the served file is framed without opting in",
        firefox: "Strict mode runs. Sealed mode ends with `documentSilent` under either value: the frame of a served file whose response does not opt in is refused",
        webkit: "Strict mode runs. Sealed mode ends with `documentSilent` under `require-corp`, as Firefox's; under `credentialless` it runs.",
        why: "Whether an engine applies the page's embedder policy to a frame the element made credentialless, and to a `blob:` worker made by an opaque-origin document (none refuses the worker). No API reads a page's COEP, so the library cannot decide before the build: a refused frame ends it with the named reason. Which header on the served file makes Firefox and WebKit frame it is not measured with the library (ADR-010)",
        tests: [`${E2E}host-policy.spec.ts`, `${E2E}directive-matrix.ts`],
    },
    'worker-coep-isolation': {
        what: "Whether a `blob:` worker reads `crossOriginIsolated` true, and shares memory with another agent, under its document's `Cross-Origin-Embedder-Policy: require-corp` when neither that document nor the host page is isolated (the served file's header in sealed mode, the host page's in the other modes)",
        chromium: "It reads false, has no `SharedArrayBuffer`, and a shared memory cannot be posted (`DataCloneError`). The guest's smallest `performance.now()` step is 0.1 ms in strict, sealed and worker mode, with the header and without it (measured 2026-12-11, Chromium 159, Playwright 1.65.1)",
        firefox: "It reads false, has no `SharedArrayBuffer`, and a shared memory cannot be posted (`DataCloneError`). The guest's smallest `performance.now()` step is 1 ms in strict, sealed and worker mode, with the header and without it (measured 2026-12-11, Firefox 159, Playwright 1.65.1)",
        webkit: "It reads true, with or without `Cross-Origin-Opener-Policy` beside the header (false under `credentialless`): it has no `SharedArrayBuffer` global and `performance.now()` keeps its 1 ms step (the guest's smallest step is 1 ms in strict, sealed and worker mode, with the header and without it; measured 2026-12-11, WebKit 27.2, Playwright 1.65.1), but a shared memory (WebAssembly's) posts to its document, to another worker and on its own `MessageChannel`, and is shared. Strict, sealed and worker mode run, their guest with no `crossOriginIsolated`, `Worker` or `SharedWorker`; with `scriptUnsafe` a guest learns that the header is sent by posting a shared memory on a channel of its own, which succeeds here alone. Cooperative mode runs, as on the other engines, and the workers its guest document starts read isolated and share memory with one another",
        why: "Which realms an engine isolates is the browser's, and the page and the guest's document read not isolated, so the element's check of the page cannot see it. Shared memory harms only where another agent touches it: strict, sealed and worker mode run the guest's code in one agent by construction (worker-globals.ts, ONE_AGENT_ABSENT), and no route out of it carries shared memory, whatever the clone does (the row `shared-memory-view-clone`; BD12:REALM-1). Cooperative mode's guest document starts workers of its own, as docs/API.md states",
        tests: [`${E2E}worker-isolation.spec.ts`],
    },
    'coop-coep-isolation': {
        what: "Which COOP and COEP pairs make the host page cross-origin isolated, which the library refuses on every engine",
        chromium: "COOP `same-origin` isolates the page with `require-corp` or `credentialless`",
        firefox: "Isolates the page with `require-corp` or `credentialless`",
        webkit: "Isolates it with `require-corp` only; with `credentialless` the page is not isolated and the sandbox runs",
        why: "Which pairs isolate a page is the browser's. The library reads the page's isolation by its powers (`crossOriginIsolated`, or a `SharedArrayBuffer` constructor: the row `nested-isolation-flag`), so the outcome follows the page's isolation, never the engine",
        tests: [`${E2E}directive-matrix.ts`],
    },
    'nested-isolation-flag': {
        what: "What a page reads of its own isolation, and which powers it has, when it is a cross-site frame that sends COEP `require-corp` and CORP `cross-origin` inside a page that is cross-origin isolated (COOP `same-origin`, COEP `require-corp`), with no `allow=\"cross-origin-isolated\"`; and what a sandboxed `srcdoc` frame of it reads",
        chromium: "The frame reads `crossOriginIsolated` false, has no `SharedArrayBuffer`, and its smallest `performance.now()` step is 0.1 ms, as its sandboxed frame's: no power (with `allow=\"cross-origin-isolated\"` it reads true, with `SharedArrayBuffer` and a 5 µs step). Every mode is ready, its guest with no `SharedArrayBuffer` and a 0.1 ms step; a page that hid its own flag and constructor is ready too, its frames having no power (measured 2026-12-12, Chromium 159, Playwright 1.65.1)",
        firefox: "The frame and its sandboxed frame read `crossOriginIsolated` true, with `SharedArrayBuffer` and a 0.02 ms step, as an isolated top page does: the element refuses the page by the flag (measured 2026-12-12, Firefox 159, Playwright 1.65.1, with a page that reports through the platform page's console: Playwright's Firefox does not reach a cross-origin frame of an isolated page, so the spec skips its two isolated cases there, and an isolated top page's refusal is test/e2e/realistic-host.spec.ts's)",
        webkit: "The frame and its sandboxed `srcdoc` frame read `crossOriginIsolated` false, yet have `SharedArrayBuffer` (it constructs) and a 0.02 ms step, against 1 ms in a page that is not isolated: the flag says no while the powers are granted. The element refuses the page by its `SharedArrayBuffer`, and a page that hid its own is refused by its frames' check (measured 2026-12-12, WebKit 27.2, Playwright 1.65.1)",
        why: "Which frames of an isolated page an engine isolates is the browser's, and WebKit's flag does not say it. The library checks the powers, not the flag alone: a realm that reads `crossOriginIsolated === true` or offers a `SharedArrayBuffer` constructor is refused (environment-check.ts, `holdsIsolationPowers`), in the host page before any frame and in each frame's own realm, so the outcome follows the powers on every engine",
        tests: [`${E2E}nested-isolation.spec.ts`],
    },
    'ancestor-origins': {
        what: "`location.ancestorOrigins` in a cooperative guest",
        chromium: "Lists the host origin",
        firefox: "Lists `null` for the wrapper and for the host page: the host origin is not shown",
        webkit: "Lists the host origin",
        why: "The page cannot set it, and a no-referrer policy does not mask it. A documented limit of cooperative mode, whose list is frozen (S44)",
        tests: [`${E2E}host-url.spec.ts`, `${E2E}realistic-host.spec.ts`],
    },
    'referrer-of-nested-frame': {
        what: "The referrer of a frame the guest makes (cooperative)",
        chromium: "Empty",
        firefox: "Empty",
        webkit: "The host page's URL without its fragment",
        why: "WebKit takes a navigation's referrer from the first non-`srcdoc` document up the tree, with no check for the opaque origin between. No document or attribute the library controls changes that (S17, S18)",
        tests: [`${E2E}host-url.spec.ts`],
    },
    'referrer-on-requests': {
        what: "The referrer on a request of the sandbox, and on the host page's own cross-site `unsafe-url` request",
        chromium: "None from the sandbox (an opaque origin has no referrer); the host page's own request carries the full URL",
        firefox: "The host origin on image requests where the policy in force allows a referrer; the host page's own request carries the origin",
        webkit: "As Firefox",
        why: "How each engine treats an opaque-origin referrer. A guest can ask for a referrer per request or with its own `<meta>`, and no document can stop that",
        tests: [`${E2E}host-url.spec.ts`],
    },
    'popup-opener': {
        what: "A popup opened with `allow-popups` (cooperative)",
        chromium: "`window.open()` returns `null` and the popup opens without an opener",
        firefox: "`window.open()` returns the window; the opener is kept",
        webkit: "`window.open()` returns the window; the opener is kept",
        why: "Chromium's credentialless frames force `noopener`. A patch of the realm would be bypassable from a frame the guest makes",
        tests: [`${E2E}capability-presets.spec.ts`],
    },
    'trusted-types': {
        what: "A host page's Trusted Types requirement",
        chromium: "Applied: the build ends when the page's `trusted-types` list omits `web-sandbox`, and `execute()` is refused",
        firefox: "Applied, as Chromium (159). Firefox 146 had no Trusted Types: nothing is applied unless `hostContentSecurityPolicy` gives the policy, from which the library refuses as the others do",
        webkit: "Applied, as Chromium",
        why: "Firefox 146 had no Trusted Types and 159 has them. `hostContentSecurityPolicy` lets the library decide the same way where the browser cannot; a browser that has Trusted Types is governed by its own",
        tests: [`${E2E}host-policy.spec.ts`, `${E2E}trusted-types-uniform.spec.ts`],
    },
    'cookies': {
        what: "Cookies sent with a request of the sandbox that cannot be stripped (a WebSocket handshake in cooperative and worker mode; in cooperative mode a load of markup or CSS) to a listed origin on the host page's site (and on another site)",
        chromium: cookie('chromium'),
        firefox: cookie('firefox'),
        webkit: cookie('webkit'),
        why: "Only Chromium honours `credentialless` on the wrapper frame. A same-site entry of `origins` is dropped in every mode, where the host page's site is that of its origin, its top-level URL and every page that frames it (the engines decide a request's site from different ones), and where it cannot be decided (an opaque or unreadable origin among them) every entry a request of COOKIE_CARRIERS reaches in the mode is dropped (`test/e2e/host-site-layouts.spec.ts`); `fetchBridge` sends no cookie on any engine, and neither do `fetch()`, `XMLHttpRequest` and every request of strict mode, whose view loads without credentials and whose worker opens no WebSocket (made uniform: `test/e2e/view-credentials.spec.ts`, `test/e2e/request-gate.spec.ts`)",
        tests: [`${E2E}cookies.spec.ts`, `${E2E}request-gate.spec.ts`, `${E2E}view-credentials.spec.ts`, `${E2E}host-site-layouts.spec.ts`],
    },
    'connect-src': {
        what: "What the host page's `connect-src` sources admit in a sandbox document",
        chromium: connect('chromium'),
        firefox: connect('firefox'),
        webkit: connect('webkit'),
        why: "The engines read some sources differently. The library applies the page's policy as `hostContentSecurityPolicy` gives it to `origins.connect` and `fetchBridge.allow` itself, and lists a `wss://` entry only beside its `https://` twin, so with the policy given the outcome is one on every engine; without the option both lists are dropped, on every engine. With `false` (the page sends no policy) the library narrows nothing: a policy the page does send is then applied by each engine as this row says",
        tests: [`${E2E}connect-uniform.spec.ts`],
    },
    'secure-cookie-over-http': {
        what: "A `Secure` cookie sent to the test suite's plain-http listener (the suite, not the library)",
        chromium: "Sent",
        firefox: "Sent",
        webkit: "Stored but not sent to an http origin",
        why: "WebKit refuses a Secure cookie over http; a production host page is https. The suite expects what the engine sends",
        tests: [`${E2E}realistic-host.spec.ts`],
    },
    'shared-memory-view-clone': {
        what: "A shared `WebAssembly.Memory`, or a typed array over its `SharedArrayBuffer`, in a call or a result, on a page that is not cross-origin isolated, and in a worker under its document's `Cross-Origin-Embedder-Policy: require-corp`",
        chromium: "Structured clone refuses it, in both: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, with the clone's refusal",
        firefox: "Structured clone refuses it, in both: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, with the clone's refusal",
        webkit: "On the page, structured clone refuses it, as on Chromium and Firefox. In the worker (the row `worker-coep-isolation`) the clone shares it, and the library's measure refuses it by its kind: `ARGS_NOT_TRANSFERABLE` or `RESULT_NOT_TRANSFERABLE`, `… an unsupported value: WebAssembly.Memory` (or `SharedArrayBuffer`), and a log line's argument becomes `[unsupported value: …]`",
        why: "Each engine's structured clone of shared memory. The library does not rely on it: the measure refuses a `SharedArrayBuffer` and a `WebAssembly.Memory` by kind (structured-size.ts, SNAPSHOT_REFUSED_KINDS) before anything is posted, at each send of the guest's and each arrival at the host's (BD12:REALM-1), so no engine shares memory with the other side; and no engine sends bytes the view does not show (an engine that copies the shared buffer into a plain `ArrayBuffer` sends the view's own bytes, as for any view): the broker's snapshot carries each view's own bytes only (rpc.ts, compactViews)",
        tests: [`${E2E}rpc-what-crosses.spec.ts`, `${E2E}worker-isolation.spec.ts`],
    },
    'unresolved-import-events': {
        what: "A stylesheet `@import` or a `srcset` that cannot resolve: the events, and what the CSSOM shows",
        chromium: "The link fires `error`; the import rule's sheet is unreadable (`SecurityError`); the `<img>` fires `error`",
        firefox: "The link fires `load`; the sheet is empty; the `<img>` fires no event",
        webkit: "The link fires `error`; the rule has no sheet; the `<img>` fires `error`",
        why: "Each engine's own handling of a URL that cannot resolve. Nothing loads and nothing is requested on any of them",
        tests: [`${E2E}files.spec.ts`],
    },
    'import-scripts-mime': {
        what: "`importScripts` of a registered file whose type is not JavaScript (worker mode)",
        chromium: "Runs it",
        firefox: "Refuses it (`NetworkError`)",
        webkit: "Refuses it (`NetworkError`)",
        why: "Chromium skips the HTML spec's MIME check for classic worker imports. The file is the embedder's, so the guest gains nothing",
        tests: [`${E2E}inert-files-and-smil.spec.ts`, `${E2E}blob-delivery.spec.ts`],
    },
    'module-worker-opaque-blob': {
        what: "A module worker the guest starts from a `blob:` URL it made (cooperative)",
        chromium: "Refused, with a bare error event and no policy violation",
        firefox: "Starts",
        webkit: "Starts",
        why: "Chromium refuses a module worker whose `blob:` URL was made in an opaque-origin document, under any policy. The default policy's `worker-src` is not the cause",
        tests: [`${E2E}blob-delivery.spec.ts`],
    },
    'import-map-later': {
        what: "A second import map in a guest document",
        chromium: "Honoured",
        firefox: "Ignored: only the first map counts, and none once a module script was prepared",
        webkit: "Honoured",
        why: "Firefox 159 honours one import map per document",
        tests: [`${E2E}blob-delivery.spec.ts`],
    },
    'blob-module-literal-key': {
        what: "A relative specifier inside a `blob:` module, against the guest's own literal import-map keys",
        chromium: "`TypeError`",
        firefox: "Resolves through the key",
        webkit: "Resolves through the key",
        why: "How each engine resolves a specifier against a `blob:` base URL. Nothing outside the guest's own map is reached",
        tests: [`${E2E}blob-delivery.spec.ts`],
    },
    'cross-origin-worker-errors': {
        what: "How a refused cross-origin worker URL, or `importScripts` of one, reports",
        chromium: "`new Worker()` throws `SecurityError`; `importScripts` fails with `NetworkError`",
        firefox: "`new Worker()` fires `error`; `importScripts` throws `SecurityError`",
        webkit: "`new Worker()` fires `error`; `importScripts` fails with `NetworkError`",
        why: "Each engine's own exception type. The load is refused on all three",
        tests: [`${E2E}blob-delivery.spec.ts`],
    },
    'blob-mime-checks': {
        what: "MIME checks on `blob:` stylesheets and classic scripts the guest loads",
        chromium: "A `text/plain` stylesheet fires `load` but is not applied; a classic script of type `image/png` runs",
        firefox: "A `text/plain` stylesheet fires `error`; a classic script of type `image/png` runs",
        webkit: "A `text/plain` stylesheet fires `error`; a classic script of type `image/png` is refused",
        why: "Each engine's own MIME checks for `blob:` loads. The policy refuses these loads by default; the difference shows only when an embedder admits them",
        tests: [`${E2E}blob-delivery.spec.ts`],
    },
    'refused-navigation-history': {
        what: "A frame navigation the wrapper's policy refuses (cooperative)",
        chromium: "Commits an error page: one history entry, and the frame holds `chrome-error://`",
        firefox: "No history entry",
        webkit: "No history entry",
        why: "Chromium's error page for a blocked frame navigation. The guest document is gone on every engine that commits one",
        tests: [`${E2E}worker-globals-and-termination.spec.ts`, `${E2E}blob-delivery.spec.ts`],
    },
    'nested-frame-history': {
        what: "`history.back()` from a frame the guest makes (cooperative)",
        chromium: "Does not traverse the tab's history",
        firefox: "Traverses it",
        webkit: "Traverses it",
        why: "Each browser's rules for session history of nested frames. One of cooperative mode's documented limits (S44)",
        tests: [`${E2E}guest-realm-hardening.spec.ts`],
    },
    'modifier-click-links': {
        what: "A modifier click or Enter on a guest link or form (cooperative, without `allow-popups`), a user's own or one the guest's script synthesizes",
        chromium: "A user's own: opens a new tab at the guest's URL, and submits a form in a new tab past `form-action 'none'` with `allow-forms`. A synthesized one: opens none",
        firefox: "A user's own: opens a new tab after a user click; no form submission. A synthesized one: opens the link within a user's transient activation (after any click in the guest)",
        webkit: "Opens none",
        why: "How each browser treats a user's gesture in a sandboxed frame; no policy governs the new tab. Strict mode renders inert links",
        tests: [`${E2E}relay-and-rpc-budgets.spec.ts`, `${E2E}worker-globals-and-termination.spec.ts`],
    },
    'meta-refresh-termination': {
        what: "How a guest's `<meta http-equiv=refresh>` ends the sandbox (cooperative)",
        chromium: "A second announcement from the new document",
        firefox: "The frame refreshes to a document without a bootstrap, so no second announcement: the watchdog ends it",
        webkit: "A second announcement from the new document",
        why: "Firefox refreshes the frame to a document the bootstrap never ran in. The sandbox ends on every engine; only the reason differs",
        tests: [`${E2E}guest-realm-hardening.spec.ts`],
    },
    'keepalive-fetch': {
        what: "`fetch` with `keepalive` from a frame the guest makes (cooperative) past `connect-src`",
        chromium: "Refused by `connect-src`",
        firefox: "Refused by `connect-src`",
        webkit: "Refused by `connect-src`",
        why: "The guest realm's own `fetch` is gated and refuses `keepalive` on every engine; a frame the guest makes has the platform's `fetch`, whose keepalive request every engine checks against `connect-src`",
        tests: [`${E2E}guest-realm-hardening.spec.ts`],
    },
    'preconnect': {
        what: "`<link rel=preconnect>` to an origin the policy blocks (cooperative)",
        chromium: "No connection",
        firefox: "No connection",
        webkit: "Opens a connection; no request is sent",
        why: "WebKit's preconnect does not consult `connect-src`; a connection carries no data of the guest's",
        tests: [`${E2E}guest-realm-hardening.spec.ts`],
    },
    'focus-and-clipboard': {
        what: "Guest focus and the clipboard (cooperative)",
        chromium: focusAndClipboard('chromium'),
        firefox: focusAndClipboard('firefox'),
        webkit: focusAndClipboard('webkit'),
        why: "Each browser's focus and user-activation rules for an opaque-origin frame. Residuals of cooperative mode (S36)",
        tests: [`${E2E}guest-realm-hardening.spec.ts`, `${E2E}strict-entry-scope-and-links.spec.ts`],
    },
    'redirect-refusal-outcome': {
        what: "A synchronous `XMLHttpRequest` in a worker (strict and worker mode) to a listed origin that redirects to one the policy does not list",
        chromium: "`send()` throws a `NetworkError`",
        firefox: "`send()` returns with `status` 0 and no exception (a document's, in cooperative mode, throws a `NetworkError`)",
        webkit: "`send()` throws a `NetworkError`",
        why: "Each engine's network-error path for a synchronous request. The gate sees the first URL, which it admits; the browser's policy refuses the redirect on every engine, so nothing reaches the unlisted origin, and an asynchronous XHR, a `fetch` and the view's loads end the same way on all three",
        tests: [`${E2E}redirect-refusal.spec.ts`],
    },
    'ping-attribute': {
        what: "`<a ping>` in the guest document",
        chromium: "Sends the ping to an allowed origin; a blocked one is a `connect-src` violation",
        firefox: "Pings are off by default: nothing is sent, nothing is refused",
        webkit: "As Chromium",
        why: "Firefox's `browser.send_pings` is off. Nothing leaves in any engine to an origin the policy blocks",
        tests: [`${E2E}hard-security.spec.ts`],
    },
    'discarded-directives-console': {
        what: "The console line for a CSP directive the browser discards",
        chromium: "Prints one for each discarded directive (the suite's positive control)",
        firefox: "None",
        webkit: "None",
        why: "Diagnostics only. The library's policies contain no discarded directive, which the spec shows on Chromium",
        tests: [`${E2E}guard-rails.spec.ts`],
    },
    'form-submit-event': {
        what: "A `submit` event on a form in a frame without `allow-forms`",
        chromium: "None",
        firefox: "None",
        webkit: "Dispatched, though no submission starts",
        why: "A WebKit platform behaviour; the flag stays dropped and nothing is submitted",
        tests: [`${E2E}allow-forms-and-view-writes.spec.ts`],
    },
    'policy-canary-host': {
        what: "A policy on the served file's response whose source names the policy check's canaries' reserved host (`*.canary.invalid`)",
        chromium: 'Admits the canaries: the check sees nothing, and the build is ready',
        firefox: 'Admits the canaries: the check sees nothing, and the build is ready',
        webkit: "Refuses them: the header's own violation comes beside the file's, and the check ends the build",
        why: "The engines' matching of a host source in an opaque document (research 31, Q6). Where the check sees nothing, the renderer's rules keep every load of the guest's from existing, so no report carries guest text on any engine (design 03, \"What is left unseen\")",
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'string-code-header': {
        what: "A policy header on the served file that refuses code from strings alone (a `script-src` without `'unsafe-eval'` that admits everything else the view loads), enforced or report-only",
        chromium: "The view hears the header's refusal of the start-up gate's `new Function('')`: the start ends (`viewCsp`, `viewCspReportOnly`)",
        firefox: 'As on Chromium',
        webkit: "The start is ready: the engine files that refusal under the file's document, so the view hears no event of the header's policy. The endpoint receives the gate's own report, one a start, with no guest text; a guest's reach for 22 compilers of a string (the spec's list) adds none and runs no string",
        why: "Which document an engine files a refusal of code from strings under is the engine's (`opaque-reports` is the same engine's way of reporting them). The check reads the events its document hears (`POLICY_DIRECTIVES`, the `script-src` row's `unseen`); the file's own `<meta>` refuses code from strings as well (the `stringCode` gate), so the header can add a report of the refusal and no string of the guest's runs",
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'opaque-reports': {
        what: "Reports of a policy on the served file's response for the refusals of its opaque view",
        chromium: "Sent to the policy's endpoint",
        firefox: "Sent to the policy's endpoint",
        webkit: 'Not sent: WebKit sends no report from an opaque document but the refusals of code from strings, filed under the file\'s URL',
        why: 'A WebKit platform behaviour (research 31, Q3); the violations are raised in the view on every engine, which is what the policy check reads',
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'form-control-parts': {
        what: "The style an engine computes for a form control's user-agent parts (`::file-selector-button`, the range thumb)",
        chromium: "The file button's part",
        firefox: "The file button's and the range thumb's parts",
        webkit: "None: the suite compares the element's pixels in time instead",
        why: "Which parts an engine exposes to the CSSOM. The still stylesheet covers them all; the host page's ticks are the evidence on every engine",
        tests: [`${E2E}view-switches.spec.ts`],
    },
    'focus-during-removal': {
        what: "The host window's `focus` event while a frame is being removed",
        chromium: "Not fired inside the removal",
        firefox: "Fired inside the removal: the teardown is re-entered",
        webkit: "Not fired inside the removal",
        why: "Event timing of the engine. Teardown is re-entrancy-safe either way (the spec asserts the nested build stood)",
        tests: [`${E2E}teardown-reentry.spec.ts`],
    },
    'structured-stack-traces': {
        what: "Whether the engine consults `Error.prepareStackTrace`, a global guest code sets, and hands it `CallSite`s whose `getFunction()` is a function on the stack",
        chromium: 'Consults it (V8): a `CallSite` gives every sloppy-mode function on the stack, and none of a strict-mode frame or below it',
        firefox: 'Does not consult it: `new Error().stack` stays a string',
        webkit: 'Does not consult it: `new Error().stack` stays a string',
        why: "The engine's API. Every source the library generates for a sandbox realm is strict-mode code (`STRICT_DIRECTIVE`, BD5:CHL-3), so on V8 too guest code finds only its own functions there",
        tests: [`${E2E}strict.spec.ts`],
    },
    'view-frame-access': {
        what: "How the suite reads the strict view's frames (the suite, not the library)",
        chromium: "Through the DevTools protocol: the view may be out of process, which Playwright links unreliably; the accessibility role is checked from HTML-AAM facts",
        firefox: "Playwright's frame API and `getByRole`",
        webkit: "Playwright's frame API and `getByRole`",
        why: "A tooling limit. The observable behaviour asserted is the same on all three",
        tests: [`${E2E}strict-view.ts`, `${E2E}inert-files-and-smil.spec.ts`, `${E2E}strict-entry-scope-and-links.spec.ts`, `${E2E}worker-port-and-view-cost.spec.ts`],
    },
    'view-allowed-features': {
        what: "Which permissions-policy features the strict view's document allows, as a list a test can read, and a user's gesture for picture-in-picture",
        chromium: "Lists them (`document.featurePolicy.allowedFeatures()`): the features whose default allowlist is `*`, picture-in-picture among them; the DevTools protocol gives an evaluation a user's gesture",
        firefox: "Exposes no list (`document.featurePolicy` is absent)",
        webkit: "Exposes no list (`document.featurePolicy` is absent)",
        why: "The platform's. The one feature a sealed guest's markup reaches, picture-in-picture, is taken away on every engine by construction (RENDER_FORCED_ATTRIBUTES), which the spec checks on all three; the list is classified where an engine exposes it (SEALED_REACH, VIEW_FEATURES)",
        tests: [`${E2E}view-permissions.spec.ts`],
    },
    'service-worker-control': {
        what: "Whether the suite's Service Worker controls the harness page (the suite, not the library)",
        chromium: "Controls it",
        firefox: "Playwright's Firefox: it never controls the harness, so the positive control shows nothing",
        webkit: "Controls it",
        why: "A tooling limit; the spec records it as an annotation where it applies",
        tests: [`${E2E}fetch-bridge-isolation.spec.ts`],
    },
    'popup-blocker': {
        what: "Whether a spec can switch the browser's popup blocker on (the suite, not the library)",
        chromium: "On in the full build (`channel: 'chromium'`) launched without Playwright's `--disable-popup-blocking`; the headless shell, Playwright's default, has none",
        firefox: "On with `dom.disable_open_during_load` (Playwright's preferences switch it off)",
        webkit: "Playwright's builds have none: a `window.open` with no gesture opens a tab (research 30)",
        why: "A tooling limit. The spec of `links` with the blocker on launches Chromium and Firefox with it and skips WebKit; test/e2e/links.spec.ts holds on all three engines that the host page calls `window.open` only for the user's click on a marked link. Safari's blocker is not measured",
        tests: [`${E2E}links-popup-blocker.spec.ts`],
    },
    'hidden-page': {
        what: 'How a spec puts a page in the background, a tab the user left (the suite, not the library)',
        chromium: "A page Playwright drives stays `visible` (its focus emulation counts as a capturer of the page, and each page is a window of its own): the page is a tab of Chrome itself in its new headless mode, driven over the DevTools protocol, and hidden by activating a second tab; there Chrome puts off a media element's load until the page is shown",
        firefox: 'A page Playwright drives stays `visible` when a second page of its context is brought to the front (CI, 2026-11-28): the spec skips, and a hidden page is not measured',
        webkit: 'As on Firefox',
        why: "A tooling limit. The library's policy check waits for no load whose start the page governs (policy-check.ts, ADMITTED_LOADS), so a sandbox started in a hidden page is ready on any engine that starts a fetch of a text track there",
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'track-preload': {
        what: 'A preload link of a text track (`<link rel=preload as=track>`), the policy check\'s `media-src` canaries',
        chromium: 'Fetched as it is inserted and checked against `media-src`: a `blob:` URL the `<meta>` admits loads, a canary\'s URL raises the `<meta>`\'s violation',
        firefox: "Not fetched: the admitted link fires `error` under the `<meta>`, which admits it, and the refused one raises no violation",
        webkit: 'As on Chromium (the refused link also fires `error`, before its violation)',
        why: "Browser support for `as=track` preloads (Firefox 159 fetches none). The check makes both canaries as preload links, which need no media element, and only the admitted link's `error` makes them again as a `<track>` of an `<audio>`: on Firefox in every start, on Chromium and WebKit only where another policy refused the link, whose violation the check reads as every other (policy-check.ts, ADMITTED_LOADS)",
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'track-frame-memory': {
        what: 'The memory of a frame that held a `<track>` whose mode was not `disabled`, once the frame is gone',
        chromium: "Not measured: the policy check makes no `<track>` here in a healthy start (`track-preload`)",
        firefox: "Not measured; the policy check still makes three such tracks a start here (`track-preload`), and 200 loaded starts are ready (part 4)",
        webkit: "Kept, about 11 MB a plain frame (2026-11-28), whether the track loaded or was refused, its mode set back to `disabled` and its elements removed before the frame or not; a frame whose track stayed `disabled` keeps under 1 MB. A media control is kept one by one, not once a view (2026-11-28, five views of each, removed): 300 `<audio controls>` a view +932 MB in all (about 0.6 MB a control), 300 `<video controls>` +368 MB (about 0.25 MB a control), one `<audio controls>` about 12 MB a view; removing the sandbox frees none of it, so the embedder cannot end it. With three tracks a start, the policy check grew the host page's web process until it stopped answering near 200 starts (about 10 GB)",
        why: "WebKit 27.2 (WPE): the engine's, not the page's to free. The policy check makes no `<track>` where the preload link of a track is fetched (`track-preload`), so on WebKit a healthy start makes none; a guest's own `<track>` keeps its frame's memory the same way, and each media control in its view keeps its own (S96), which the library does not mitigate",
        tests: [`${E2E}policy-check.spec.ts`],
    },
    'media-load-deadlock': {
        what: 'Two media elements of one page that load bytes that are not media at the same time',
        chromium: 'The page keeps answering: 60 of 60 plain pages (2026-12-05)',
        firefox: 'As on Chromium: 60 of 60',
        webkit: "The page's process can stop answering for good, and the host page with it, since the view shares it: 27 of 240 plain pages that held an `<audio>` and a `<video>` whose `blob:` sources were an HTML document (2026-12-05, four browsers at once; 1 of 30 with one browser), none of 140 that held one such element, none of 60 with `preload=\"none\"` on both. The main thread waits in GStreamer's `gst_pad_pause_task` for a pad's stream lock, which a `typefind` thread holds while it waits for bytes; nothing the embedder calls ends it",
        why: "WebKit 27.2 (WPE) on GStreamer 1.24.2: the engine's media stack, which no code of a page reaches; Safari's is another and is not measured. The library does not mitigate it (S109). A spec whose media elements name bytes that are not media gives them `preload=\"none\"`: the engine then builds no pipeline over them, and the view mints their URLs all the same",
        tests: [`${E2E}strict-renderer.spec.ts`],
    },
    'touch-on-the-view': {
        what: "Whether the host page hears a touch on a sandbox's frame, which `autoResize`'s pointer hold reads",
        chromium: "No pointer event of the touch reaches the element; the guest's frame gets the press, and the tap's click is hit-tested at its end, so content moved under the finger during the press takes it (measured 2026-11-30)",
        firefox: '`pointerover` and `pointerenter` (`pointerType` touch) on the element at the touch, and its `pointerleave` only at a later touch elsewhere',
        webkit: 'No pointer event of the touch reaches the element',
        why: "The engines' routing of a touch to a frame of another origin. Made uniform where it matters: the host page's hold follows no touch, and in sealed and strict mode the view, which forwards every press to the guest, holds its height reports while a press that began in it lasts (auto-resize.ts, in-sandbox-view.ts). Cooperative mode's touch press stays unheld on Chromium and WebKit for a growth (documented); a shrink is no change in any mode, since the height never decreases within one environment (auto-resize.ts, BD11:OPEN-1). The suite holds a touch down through Chromium's DevTools protocol: Playwright has no touch held down on Firefox or WebKit",
        tests: [`${E2E}auto-resize.spec.ts`],
    },
    'wheel-under-resting-pointer': {
        what: "When the host page hears `pointerenter`, and the guest a `wheel` event, as a wheel scroll brings a sandbox's frame under a pointer that does not move (`autoResize`'s pointer hold reads the first)",
        chromium: '`pointerenter` during the scroll; the guest gets the next `wheel` event, with the pointer\'s coordinates',
        firefox: '`pointerenter` 60 to 110 ms after the scroll stopped; the guest gets no `wheel` event of that gesture',
        webkit: '`pointerenter` 110 to 214 ms after the scroll stopped; the guest gets the next `wheel` event, with the pointer\'s coordinates, before it (BD11:OPEN-1, measured 2026-12-01)',
        why: "The engines' order of hover updates after a scroll. Made harmless for a shrink: the auto height never decreases within one environment, so no report moves the host page's content up under the pointer, whatever the host page has heard (auto-resize.ts). What stays: a growth WebKit's late `pointerenter` does not hold, which can move the element itself only in a layout where a taller element does not cover its former box",
        tests: [`${E2E}auto-resize.spec.ts`],
    },
    'primary-selection-paste': {
        what: "Whether a middle-click pastes Linux's PRIMARY selection (what the user last selected, on any page) into the control under the pointer",
        chromium: '`pointerdown` and `auxclick` of button 1, then a cancelable `paste` and `beforeinput` (`insertFromPaste`), and `input` (Chromium 159, Linux); a middle button pressed while another is down raises no `pointerdown` (a `pointermove` and `mousedown` of button 1), and released after the other no `auxclick` (`pointerup` and `mouseup` of button 1), before the same `paste`',
        firefox: 'The same events as Chromium for a middle-click (Firefox 159, Linux); an `auxclick` of button 1 in every order of a chord',
        webkit: 'Pastes nothing, into the view or a control of the host page (WebKit 27.2, WPE)',
        why: "The platform's selection model, which only X11 and Wayland builds have. Made uniform in the view: the user's latest act is read from the button state of every pointer and mouse event (VIEW_BUTTON_EVENTS), and any button but the primary and the secondary one admits no insertion (VIEW_INSERTIONS, BD10:EMBEDDER-1), whatever events the engine raises around it, so no engine pastes the selection into a control of the view, by a middle-click or a chord, where the view hears the press; on a guest's media controls it hears none (the row `media-primary-paste`); WebKit is the control of an engine without the path",
        tests: [`${E2E}view-insertions.spec.ts`],
    },
    'media-primary-paste': {
        what: "Whether a middle click on the controls of a guest's `<video controls>` or `<audio controls>` pastes Linux's PRIMARY selection into the guest's field, when the guest re-renders the pressed player and refocuses the field between the press and the release",
        chromium: mediaPrimaryPaste('chromium'),
        firefox: mediaPrimaryPaste('firefox'),
        webkit: mediaPrimaryPaste('webkit'),
        why: "The engines' media controls, which keep the press to themselves, and the platform's selection model. Documented, not handled (OR-2026-12-18-media-primary-paste): the residual `mediaPrimaryPaste` of the `insertion` row of INHERITED_CONTEXT (BD15:EMBEDDER-2, BD15:EMBEDDER-1). Each lever alone (the re-render, the refocus) and the same play on a `div` paste nothing on every engine",
        tests: [`${E2E}view-media-primary-paste.spec.ts`],
    },
    'autoplay-activation': {
        what: "Whether, with `allowAutoplay: true`, a guest's audible `<video autoplay>` starts before and after the user's click or key on the host page, and whether the guest's CSS reads it back (`:playing`)",
        chromium: autoplayActivation('chromium'),
        firefox: autoplayActivation('firefox'),
        webkit: autoplayActivation('webkit'),
        why: "The engines' autoplay rules: Firefox lets a frame's audible media start once the page has the user's activation, whatever the frame's delegation; Chromium needs `autoplay` delegated to the frame, which the view never has. Documented, not handled (OR-2026-12-18-autoplay-activation): on Firefox the guest learns one bit, whether the user has acted on the host page yet, the residual `autoplayActivation` of the `permissionsPolicy` row of INHERITED_CONTEXT (BD15:EGRESS-1)",
        tests: [`${E2E}view-autoplay-activation.spec.ts`],
    },
    'host-print': {
        what: "What the view sees of the host page printed, which a guest reads back as layout: its `print` media, and its lazy images loaded for the print",
        chromium: hostPrint('chromium'),
        firefox: hostPrint('firefox'),
        webkit: hostPrint('webkit'),
        why: "Printing a page lays every frame of it out again for print. Documented, not handled (OR-2026-12-18-host-print): the residual `hostPrint` of the `hostPresentation` row of INHERITED_CONTEXT (BD15:EGRESS-2)",
        tests: [`${E2E}view-host-print.spec.ts`],
    },
    'undo-history-scope': {
        what: "Whose edits the user's undo and redo keys walk in a field of the view: the frame's, or the page's, every frame's edits in one history",
        chromium: undoHistory('chromium'),
        firefox: undoHistory('firefox'),
        webkit: undoHistory('webkit'),
        why: "The engine's editing model. By default documented, not handled (OR-2026-12-13-undo-history): cancelling the keys in the view takes keyboard undo from the user in the guest's fields on every engine, so it is the embedder's option, `allowUndo: false` (OR-2026-12-18-undo-opt-out), for an app that undoes its own way; the guest cannot run the command itself (the `undoHistory` row). Measured with the Linux builds' keys; Safari on macOS and iOS is not measured",
        tests: [`${E2E}view-undo-history.spec.ts`, `${E2E}view-allow-undo.spec.ts`, `${E2E}sealed-reach.spec.ts`],
    },
    'drag-into-a-frame': {
        what: "Which drag from outside the view the suite can release over a sandboxed frame",
        chromium: "Playwright's mouse drag of the host page reaches no sandboxed frame; the DevTools protocol's `Input.dispatchDragEvent` is an external drag, which no document of the page started, and reaches the view's control",
        firefox: "Playwright's mouse drag of the host page's item, link or selection reaches the view's control under the pointer",
        webkit: "Playwright's mouse drag reaches no sandboxed frame, and the driver has no external drag: the evidence is the view's cancel of a dispatched `dragover` and `drop`",
        why: "The drivers' drag-and-drop, not the engines' rule: the view refuses every drag it did not start on every engine (VIEW_INSERTIONS, BD10:EMBEDDER-2), and admits a drop of its own drag, which Firefox reveals through the host page (the row `drop-caret-reveal`); each engine's spec drives the drag its driver has",
        tests: [`${E2E}view-insertions.spec.ts`],
    },
    'temporal-input-focus-scroll': {
        what: "Whether a focus of a `date`, `month`, `week`, `time` or `datetime-local` input scrolls it into view whatever `preventScroll` says",
        chromium: "It does: the view's `focus({ preventScroll: true })` of one, and the user's press on one after the view's own focus, focus one of its fields with a scroll through every scrolling ancestor, the host page included (1010 px with a `:focus`, `:focus-within` or `:has(:focus)` rule that moves it 1290 px in a 1400 px element, 1020 px with an `:active` one)",
        firefox: "It does not: `preventScroll` holds, and the press the view focused first scrolls nothing; `month` and `week` are text fields",
        webkit: "It does not: `preventScroll` holds, and the press the view focused first scrolls nothing",
        why: "Chromium's focus of the input's inner field, which no call of the view's reaches. The view never focuses such an input itself, on every engine alike (VIEW_UNPREVENTABLE_FOCUS_TYPES: the guest's `set({ focus })` is refused, a label's activation clicks without focusing); the user's press on one is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition (OR-2026-12-12-unpreventable-reveal)",
        tests: [`${E2E}view-focus-scroll.spec.ts`],
    },
    'drop-caret-reveal': {
        what: "Whether the user's drop of a drag of the view's own text into a field reveals the field's caret through the host page",
        chromium: "It does not: a drop into a field that a `:focus` rule of the guest's moved scrolls nothing of the host page",
        firefox: "It does: the drop focuses the field and reveals the caret of its insertion through every scrolling ancestor, the host page included, in the same task (1010 px with a `:focus`, `:focus-within` or `:has(:focus)` rule that moves the field 1290 px in a 1400 px element); `month` and `week` inputs are text fields that take the drop",
        webkit: "It does not: a drop into a field that a `:focus` rule of the guest's moved scrolls nothing of the host page",
        why: "Firefox's default action of a drop, which no call of the view's reaches. The view admits a drop of its own drag (VIEW_INSERTIONS, BD10:EMBEDDER-2), and the scroll is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition (OR-2026-12-12-unpreventable-reveal)",
        tests: [`${E2E}view-focus-scroll.spec.ts`],
    },
    'picker-option-reveal': {
        what: "Whether the opening of a customizable select's picker (`appearance: base-select` on the select and its `::picker(select)`), placed by the guest's CSS below the window, scrolls the host page",
        chromium: "It does: the user's click, double click or held press opens the picker in the top layer and focuses its selected option with a scroll into view through every scrolling ancestor, the host page included, by the picker's own offset (a picker fixed at `top: N` moves the host page N − 251 px, 5749 px at 6000, past the element's box); the context menu opens no picker",
        firefox: "It does not: Firefox 159 has no customizable select without a flag, and its picker is the browser's own",
        webkit: "It does not: the picker opened by the user's press scrolls nothing of the host page",
        why: "The engine's focus of an option in the top layer, which no call of the view's reaches. The guest keeps the customizable select (OR-2026-12-12-unpreventable-reveal); the scroll is the residual `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition, with no bound but the host page's scroll range (OR-2026-12-12-fixed-picker, S111)",
        tests: [`${E2E}view-focus-scroll.spec.ts`],
    },
    'fixed-target-reveal': {
        what: "Whether the user's act on a field the guest made `position: fixed` outside the frame's viewport scrolls the host page past the element's box",
        chromium: "It does not: the user's Tab to such a field, their key in it and their drop into it scroll nothing of the host page; with an ancestor of `contain: layout` its Tab does, by the field's own offset",
        firefox: "It does: their Tab to it, their key in it and their drop of the guest's own text into it reveal it by its own offset (a field at `top: 3000px` in a 1400 px element: about 2660 px at a Tab or a drop, 2310 px at a key)",
        webkit: "It does at their Tab and their key, by its own offset (about 2310 px at a Tab, 2660 px at a key, for a field at `top: 3000px`), and not at a drop",
        why: "A fixed-position field is outside every scroller of the view, so the reveal the engine runs at the user's act moves the host page by the field's offset in the frame's viewport rather than the view's. The scroll is the residuals `userKeys` and `unpreventableReveal` of INHERITED_CONTEXT.scrollPosition, with no bound but the host page's scroll range (OR-2026-12-12-fixed-picker, S111); the guest's own acts scroll nothing",
        tests: [`${E2E}view-focus-scroll.spec.ts`],
    },
    'host-window-lazy-rendering': {
        what: "Which of the guest's lazily rendered content the view loads or lays out when the host page scrolls near the element's box (an `img` with `loading=\"lazy\"`, an element with `content-visibility: auto`), which a guest reads back as layout",
        chromium: hostWindowLazyRendering('chromium'),
        firefox: hostWindowLazyRendering('firefox'),
        webkit: hostWindowLazyRendering('webkit'),
        why: "The engines' rule for what a frame defers, which any frame knows (an `IntersectionObserver`): which part of its own box the window comes near, with nothing of the host page's content. Documented, not handled (OR-2026-12-05-host-window-box; the `hostWindow` row of INHERITED_CONTEXT, BD12:EMBEDDER-2, BD12:EMBEDDER-4)",
        tests: [`${E2E}sealed-host-window.spec.ts`],
    },
    'custom-cursor-image': {
        what: "Whether a guest's custom cursor image is drawn where it crosses the element's edge, over the host page",
        chromium: "Shown only while the image lies wholly inside the frame; otherwise the next value of `cursor` (0 px outside the element; measured on a headed X server, 2026-12-04, Chromium 159, Playwright 1.65.1)",
        firefox: "Drawn across the edge: with the pointer 40 px inside the corner, 14 703 of a 128 × 128 image's 16 384 px were over the host page; 32 and 64 px images cross it too (measured on a headed X server, 2026-12-04, Firefox 159, Playwright 1.65.1)",
        webkit: 'As Chromium (WebKit GTK, WebKit 27.2, measured on a headed X server, 2026-12-04); Safari on macOS and the Windows builds are not measured',
        why: "The engines' drawing of the pointer, which no page policy reaches. Documented, not handled (OR-2026-12-05-cursor-image; the `cursorImage` row of INHERITED_CONTEXT, BD12:EMBEDDER-6): the pointer is inside the element and an image is at most 128 × 128 px (256 px images are refused on all three engines), so its pixels reach at most 128 px outside the element's box, and the click lands in the sandbox. The spec proves what the view admits; the pixels need a headed X server and are in the report",
        tests: [`${E2E}sealed-host-window.spec.ts`],
    },
    'host-presentation': {
        what: "Which of the host page's own presentation state the view's media features follow, which a guest reads back as layout: the host page's colour scheme (`prefers-color-scheme`), its CSS `zoom` (`resolution`) and its fullscreen (`display-mode`)",
        chromium: hostPresentation('chromium'),
        firefox: hostPresentation('firefox'),
        webkit: hostPresentation('webkit'),
        why: "The engines' evaluation of a frame's media features from the frame's presentation, which the frame inherits from the host page. Documented, not handled (OR-2026-12-13-host-presentation): the residuals `hostColorScheme`, `hostZoom` and `hostFullscreen` of the `hostPresentation` row of INHERITED_CONTEXT",
        tests: [`${E2E}host-presentation.spec.ts`],
    },
} as const satisfies Record<string, EngineDifference>;

export type EngineDifferenceId = keyof typeof ENGINE_DIFFERENCES;

/** The ids, in ledger order. */
export const ENGINE_DIFFERENCE_IDS = Object.keys(ENGINE_DIFFERENCES) as EngineDifferenceId[];
