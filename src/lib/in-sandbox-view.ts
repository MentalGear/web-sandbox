import { inSandboxFiles } from './in-sandbox-files';
import { networkModes } from './network-modes';
import { checkSandboxEnvironment, ENVIRONMENT_EXPECTED } from './environment-check';
import { assertHashableScript, scriptHashSource } from './csp/script-hash';
import { WRAPPER_STYLE } from './frame-documents';
import { REFERENCES, VIRTUAL_DOCUMENT_URL, VIRTUAL_ROOT } from './references';
import { admits, LINK_REL_KINDS, LOAD_KINDS, type KindRule } from './load-kinds';
import { TRUSTED_TYPES_POLICY } from './trusted-types';
import { LOG_EVENTS_PER_SECOND } from './sandbox-log';
import { UNCAUGHT_CHARACTERS_PER_SECOND } from './egress';
import { KIND_DIRECTIVES } from './csp/origin-kinds';
import { VIOLATION_DIRECTIVES } from './violation';
import { cssReferences, keepsUrl, withKeptReferences } from './css-references';
import { styleMarkup, type StyleMarkup } from './style-markup';
import { GUEST_IMAGE_TYPES } from './guest-bytes';
import type { FrameType } from './frames';
import { VERSION_ATTRIBUTE } from './document-digest';
import { GATE_CANARIES, gateNames, gateViolations, type GateName } from './startup-gates';
import { policyCheckOptions, type PolicyCheckOptions } from './policy-check';
import { viewFilesPlan, workerSource, type ViewFileRules } from './view-passes';
import { CHARSET_RULE, MAX_FILES, MAX_PATH_LENGTH, MAX_REWRITTEN_BYTES, SLOT_URL_BYTES, UTF8_CHARSETS } from './files';
import { findingsOf } from './build-findings';
import { entryHoldsNoImport, importExpressionAt, pastTrivia } from './entry-imports';
import { AUTO_RESIZE_POINTER_QUIET_MS } from './auto-resize';

/**
 * Strict mode's view and worker prelude (ADR-005).
 *
 * Guest logic runs only in a worker, and the DOM frame — the "view" — runs exactly one script, the library's own
 * bootstrap, admitted by its SHA-256 hash.
 *
 *   host page
 *   └─ wrapper  (unchanged: frame-src 'none', inert base, no-referrer; frame-documents.ts)
 *      └─ view  srcdoc = CSP <meta> + referrer <meta> + ONE <script> (this file's bootstrap), no guest bytes
 *         └─ worker  new Worker(blob:) spawned by the view: the guest's logic, the bridge, sandboxView
 *
 * Three ports, all MessageChannels created per environment: logic (host ↔ worker, as in worker mode), view (host ↔
 * view) and render (view ↔ worker; the host is not on this path). The frames each carries, with their fields and
 * bounds, are the frame table's (src/lib/frames.ts, FRAMES).
 * The render port is created by the view and handed to the library's worker prelude, which keeps it in a
 * closure and only ever uses primitives it captured before any guest code ran (A4): guest code cannot post
 * on it, so it cannot get past the flow control below.
 *
 * Three self-contained functions here are stringified (same rules as in-sandbox-script.ts: no module
 * scope, no async/await): inSandboxView (the view's bootstrap), sanitizeRender (the renderer it calls) and
 * inStrictWorker (the worker's prelude); the view also runs css-references.ts's cssReferences, keepsUrl and
 * withKeptReferences. The rest is host-only.
 */

/**
 * The most characters (UTF-16 code units, 256 Ki) one strict-mode view operation may carry: the `html` of
 * `sandboxView.render()`, the string of `text()` and the value of `set()`. A longer one makes the call throw a
 * `RangeError` in the guest.
 */
export const VIEW_RENDER_MAX_LENGTH = 262144;

/** The longest element id a render may target. */
export const VIEW_TARGET_MAX_LENGTH = 1024;

/**
 * The most elements the view's body may hold, and how deep they may nest below it (BR:ST2).
 * A render that would leave the body with more, counted over the resulting document (the elements outside the target
 * stay, the target's own are replaced), or nest deeper, counting the target's own depth, is refused before anything is
 * inserted: dropped, and still acknowledged, so the next render applies. Renders accumulate across targets, so a
 * per-render bound alone would not bound the document. Measured: one render of 45 000 elements stalls the host page
 * 0.2–0.3 s on all three engines.
 */
export const VIEW_MAX_ELEMENTS = 50000;
export const VIEW_MAX_DEPTH = 256;

/**
 * The deepest the guest's CSS may nest blocks (`{`, `(`, `[`) and functions, as CSS Syntax matches them (cssReferences,
 * `outline`; BD9:LIM-2). An engine's parser recurses through that nesting and has no bound of its own short of the
 * thread's stack: 5 000 nested style rules (18 KB) ended the Chromium renderer's process in `replaceSync`, and with it the
 * host page where the view shares it (the headless shell, Android WebView), and `:is()` 20 000 deep ended WebKit's;
 * Firefox stops at about 74 nested rules, WebKit at about 128. So no parser of the view's is given a text nested deeper,
 * and an app whose CSS nests deeper is refused, never run with that CSS left out: the sandbox ends
 * with the reason `cssTooDeep`. A registered stylesheet ends the build before anything of the app runs (sealed mode: the
 * view's plan, viewFilesPlan, a finding of BUILD_FINDINGS; strict mode: the host page's viewStylesheets, CssTooDeepRefusal);
 * the `html`'s `<style>` or `style` attribute ends it too, as the initial view renders it, before the view starts the
 * worker; a later `<style>`'s text, `style` attribute or `set({ css })` value ends the sandbox with nothing of its
 * operation applied (VIEW_CSS_TOO_DEEP). The one scan that reads a text's URLs reads its depth. A stylesheet nests a few
 * levels (rules in `@media`, a selector in `:is()`, `calc()` in `var()`); 256 levels of every form parse on the three
 * engines with a margin of 16 times to the shallowest that ended a renderer.
 */
export const VIEW_MAX_CSS_DEPTH = 256;

/**
 * Strict mode's build refused at the host page's reading of the registered stylesheets (file-rewrites.ts, viewStylesheets):
 * one nests deeper than VIEW_MAX_CSS_DEPTH. The build ends with the reason `cssTooDeep` (host.ts, buildFailureReason)
 * before any frame exists.
 */
export class CssTooDeepRefusal extends Error {
    override name = 'CssTooDeepRefusal';
}

/**
 * The most characters the view's body may hold, counted like its elements over the document a render would leave
 * (R1:R1-1): the length of the body's serialization, so text, comments, attributes and markup alike. Text would
 * otherwise escape every other budget: renders of 261 Ki characters of text into 200 targets every 20 ms keep the host
 * page busy 95–100% on all three engines, and the document grows without bound (50 000 targets × 256 Ki characters).
 * A render past it is refused before anything is inserted, and acknowledged, like one past VIEW_MAX_ELEMENTS.
 */
export const VIEW_MAX_CHARACTERS = 4 * VIEW_RENDER_MAX_LENGTH;

/**
 * The most characters of markup the view parses per second, renders refused included (R1:R1-1): flow
 * control alone (one render in flight) lets a worker keep the host busy with renders that each fit every budget. A
 * render past it waits until the budget has refilled, and the worker's next render waits for that one's VIEW_ACK, so
 * nothing is dropped: renders are slowed to this rate. A render is charged the characters its parser is given (BD7:LIM-5):
 * the markup with each `<style>` and `style` attribute renamed (style-markup.ts), longer than the guest's where it holds
 * them. At least VIEW_RENDER_MAX_LENGTH, so every render is applied; one whose parsed form is longer than a second's worth
 * waits for the budget to cover it.
 */
export const VIEW_RENDER_CHARACTERS_PER_SECOND = 4 * VIEW_RENDER_MAX_LENGTH;

/**
 * The most milliseconds of its own time the view spends applying operations per second, their layout and rendering
 * included (R2:M-3): a fifth of one thread, which it shares with the host page in WebKit and Firefox (and in
 * Chromium depending on its process model). An operation past it waits, like one past VIEW_RENDER_CHARACTERS_PER_SECOND;
 * nothing is dropped. Every operation is charged all it took, measured, however long (R5:M-2), so the
 * budget bounds the view's long-run share of the thread at this rate: one that took 1.5 s holds the next one back for
 * 1.5 s × 1000 / VIEW_APPLY_MS_PER_SECOND (7.5 s), less what the budget held. See the view's flush (inSandboxView) for
 * why time, and not only characters, is budgeted, and VIEW_MAX_OPERATION_MS for what bounds one operation. The bound these
 * budgets make up, and what is outside it, is stated once: docs/API.md, "The view's cost to the host page" (backlog S68).
 */
export const VIEW_APPLY_MS_PER_SECOND = 200;

/**
 * The most milliseconds one operation of the view may take before it counts as an overrun: a flush and the rendering
 * update that shows it, measured as the time budget measures them (R5:M-2). An overrun is charged in full,
 * like every operation, and the view goes on; the second overrun within VIEW_OVERRUN_WINDOW_MS ends the sandbox ("the
 * view spent more than 2000 ms on one operation twice within 5 minutes"; viewBudget decides). No rate can bound one
 * operation's own cost (ADR-005), and a time budget that charged only part of it would let an operation of 7.5 s
 * (Chromium's layout of 30 000 restyled elements) run again every few seconds, 53% of the thread, while a budget that charges all of
 * it holds the view back five times as long as the operation took. So the budget charges all of it, and this bounds how
 * often it may charge that much. Two seconds: an order of magnitude above what the view's budgets admit per render on
 * every engine measured (a render of VIEW_MAX_ELEMENTS elements takes 0.2–0.3 s). Time in which no frame ran (a hidden or
 * off-screen view) is never part of it (inSandboxView, the gap meter).
 */
export const VIEW_MAX_OPERATION_MS = 2000;

/**
 * The window of the repeated-overrun rule (S72, the owner's decision; class P, a budget that counts
 * a proxy): an overrun (an operation past VIEW_MAX_OPERATION_MS) ends the sandbox only when another overrun came at most
 * this long before it; the window runs from the first of the two. Not a public name (src/index.ts does not export it).
 *
 * Why not the first overrun. The meter measures wall time on a thread the view shares with the host page, the machine's
 * other processes, and the host page's own tasks (the gap meter, inSandboxView): a stand-in for the view's own cost, which
 * the meter cannot see apart from what else ran. Under load the stand-in passes the limit for operations that are
 * healthy: a large initial view on a loaded CI runner can pass it (S72), and WebKit's first set() of a
 * 250 000-character textarea always takes more than 2 s. One overrun says little
 * about the guest; two within minutes, each after a debt of at least 9 s repaid, say that its operations are that slow.
 * What it costs the host page: at most one stall past 2 s per window beyond the first, each still bounded only by the
 * caps on what the document holds, and the long-run share (VIEW_APPLY_MS_PER_SECOND) is unchanged, since every overrun is
 * charged in full. Five minutes: long against the 9–10 s of debt an overrun leaves (so a guest whose operations are all
 * slow meets the second within seconds of repaying), short against a session (so a load spike now and another one an
 * hour later are two first overruns, not a second).
 */
export const VIEW_OVERRUN_WINDOW_MS = 300000;

/**
 * The most URL-bearing attributes the view's body may hold (R4:M-2): RENDER_URL_ATTRIBUTES on the elements
 * the renderer keeps, after it has dropped every URL the view's policy would refuse. Counted like VIEW_MAX_ELEMENTS, over the
 * document a render would leave; a render past it is refused before anything is inserted, and acknowledged.
 *
 * Why URLs have a budget of their own. What the browser does with a URL after the render (fetching, decoding, laying the
 * image out, and for a refused one its violation processing) runs on the host page's thread wherever the view does, and
 * outside the view's time budget, which charges only what the view itself does: 6500 <img> per render, re-rendered as
 * fast as the view acknowledged, kept the host page 21–45% busy for a refused source (Chromium 31%, Firefox 45%, WebKit
 * 21%, against 19%, 14% and 10% without a source), and the reviewers measured up to 67% for an admitted origin (WebKit
 * stalled 7.5 s on one render). The renderer drops refused URLs, so the browser does nothing with them. For the
 * ones it keeps, measured from a loopback server: one render of 4000 new images cost the host page about 1 ms each
 * (Chromium 52%, Firefox 46% busy over the 8 s after it). So the cap bounds what one render can make the browser do (about
 * a second of the host page's thread), and VIEW_URLS_PER_SECOND bounds the long-run share at about the view's 20%: renders
 * of 1000 new images, as fast as the view acknowledged them, kept the host page 14% (Chromium), 19% (Firefox) and 5%
 * (WebKit, which upgrades the loopback's http: and fails it) busy, and 12%, 9% and 8% served by the test itself
 * (the R4:M-2 e2e test; research 16's note).
 */
export const VIEW_MAX_URLS = 1000;

/**
 * The most loads the view's document makes per second, refused ones included (R4:M-2, R5:M-3, S73: class P, a budget
 * that counts a proxy, and E-net). Every load is charged before the browser can start it: every
 * URL-bearing attribute a render keeps (a cached or failing one too: what it costs the browser is not known
 * then), and an upper bound of what the CSS an operation applies can load (cssLoadBound: its url(), image-set(),
 * image(), cross-fade() and src() tokens, and a second's worth per @import and stylesheet link), both when the operation
 * is applied. The CSS's share is prepaid credit: every load the platform reports that no render's URL attribute charged
 * (the document's resource timing: a CSS background, a font, an @import, whatever named it; and every violation of its
 * policy the view observes) takes from the credit first, and is charged when none is left; the credit holds at most a
 * second's worth (viewBudget). So the charge does not depend on the renderer's model of what loads: CSS-borne loads,
 * which the renderer never parses, would let Firefox issue 1400 requests per second (7 times this budget). An
 * operation past it is applied, and the next one waits until the budget has refilled, like
 * VIEW_RENDER_CHARACTERS_PER_SECOND, however far past it the charges took it. See VIEW_MAX_URLS.
 *
 * The bound (R this rate, t seconds): the loads the view's document starts over any t seconds number at most
 *   R·t + R + P + R + S
 *   - R·t + R + P: what the operations applied in the interval can load. An operation is applied only while the load
 *     budget is not in debt (viewBudget's `owes`); the budget holds at most R, refills at R per second, and every
 *     charge takes from it. So the charges made before the last operation of the interval total at most R·t + R, and
 *     that last one adds its own, P: at most VIEW_MAX_URLS URL attributes and its CSS's count. Each operation is charged
 *     at least what it can load, and before the browser can start any of it (the browser starts a CSS load when it
 *     styles what was inserted, in the rendering update after the flush, and the flush has charged it by then). An
 *     operation applied just before the interval whose loads start in it is in this too: what it was charged is what
 *     the budget lacks at the interval's start;
 *   - R: the credit carried into the interval, which loads reported in it take before they are charged;
 *   - S: what CSS already in the view loads past what was prepaid for it: a rule that matches only later (elements a
 *     later render inserts, a media query, a state such as :hover), an image-set() that picks another image when the
 *     resolution changes, a linked or imported sheet past its allowance. Each such load is charged when it is
 *     reported, as before, so it is bounded only by that CSS's text: VIEW_MAX_CHARACTERS for the view's own, the
 *     registered files, an admitted origin's sheets.
 * The prepayment is what holds behind a slow server (R5:M-3, S73): a CSS-borne load charged only when its response had
 * ended would let every render the view applied before the first charge arrived get through, so the first burst would
 * grow with the server's latency times the render rate. A load the browser defers past that rendering update (an image
 * with loading=lazy until it is scrolled to, media until it plays) is charged when it is rendered, and starts later: at
 * most what the body holds of them (VIEW_MAX_URLS).
 */
export const VIEW_URLS_PER_SECOND = 200;

/**
 * The most distinct URLs one view may load, over its whole life (R5:M-4: class P, a per-second rate standing
 * in for a cumulative cost). Each distinct URL a document loads stays in the engine's caches while the document lives,
 * and the URL budget bounds only the rate: renders of 1000 new images, as fast as VIEW_URLS_PER_SECOND let them, made
 * WebKit's host page stall for longer and longer as the count grew (measured: 1.2 s near 8 000, 2.4 s near 18 000,
 * 3.5 s near 33 000, 8.8 s near 43 000; the reviewers 13–28 s after about two minutes). So a view loads at most this
 * many: about where the stalls begin, and well below where they pass a second or two. Counted, and refused past it, in
 * inSandboxView (`newLoads`); `reset()` starts a new view.
 */
export const VIEW_MAX_DISTINCT_URLS = 10000;

/**
 * The pseudo-elements the view's still stylesheet may stop animations and transitions on, besides the elements themselves
 * (VIEW_STILL_STYLE; R4:C-7, R5:M-1): every pseudo-element a guest's stylesheet can give an
 * `animation` or a `transition` on the elements the renderer keeps, standard and engine-prefixed (the parts of form
 * controls and media controls the engines style with pseudo-elements). `*` reaches no pseudo-element, so each is named.
 * The view gives a name a rule of its own only where the engine supports it, and only once guest CSS it applies names
 * it (inSandboxView, `stillNamed`): every rule costs style work for every element of the view. A pseudo-element an
 * engine ships later is outside this list until it is added; the inline-style half of the switch does not depend on it.
 * Left out, as no animation applies to them (R5:M-1):
 *   - ::first-letter and ::first-line: only typographic properties apply; with their rules, replacing 37 449 elements
 *     took Firefox 22–30 s instead of 0.1–0.5 s, on the host page's thread;
 *   - the highlight pseudo-elements (::selection, ::target-text, ::spelling-error, ::grammar-error, ::search-text,
 *     ::-moz-selection): only colours, text decorations and shadows apply (css-pseudo-4);
 *   - ::column (only scroll snapping applies), ::-webkit-scrollbar and its parts, and ::-webkit-resizer: an infinite
 *     animation on them changed no pixel in Chromium or WebKit (measured), and each of their rules made a replacement
 *     2–3 times as expensive in Chromium.
 */
export const VIEW_STILL_PSEUDO_ELEMENTS = [
    // standard
    'before', 'after', 'marker', 'placeholder', 'backdrop', 'file-selector-button',
    'cue', 'details-content', 'checkmark', 'picker-icon',
    'picker(select)', 'scroll-marker', 'scroll-marker-group', 'scroll-button(*)',
    // Chromium and WebKit
    '-webkit-file-upload-button', '-webkit-input-placeholder', '-webkit-details-marker', '-webkit-textfield-decoration-container',
    '-webkit-slider-runnable-track', '-webkit-slider-thumb', '-webkit-slider-container',
    '-webkit-progress-bar', '-webkit-progress-value', '-webkit-progress-inner-element',
    '-webkit-meter-bar', '-webkit-meter-inner-element', '-webkit-meter-optimum-value', '-webkit-meter-suboptimum-value', '-webkit-meter-even-less-good-value',
    '-webkit-inner-spin-button', '-webkit-outer-spin-button', '-webkit-clear-button', '-webkit-calendar-picker-indicator', '-webkit-list-button',
    '-webkit-search-cancel-button', '-webkit-search-decoration', '-webkit-search-results-button', '-webkit-search-results-decoration',
    '-webkit-caps-lock-indicator', '-webkit-credentials-auto-fill-button', '-webkit-contacts-auto-fill-button', '-webkit-credit-card-auto-fill-button', '-webkit-strong-password-auto-fill-button',
    '-webkit-datetime-edit', '-webkit-datetime-edit-fields-wrapper', '-webkit-datetime-edit-text', '-webkit-datetime-edit-year-field',
    '-webkit-datetime-edit-month-field', '-webkit-datetime-edit-week-field', '-webkit-datetime-edit-day-field', '-webkit-datetime-edit-hour-field',
    '-webkit-datetime-edit-minute-field', '-webkit-datetime-edit-second-field', '-webkit-datetime-edit-millisecond-field', '-webkit-datetime-edit-ampm-field',
    '-webkit-datetime-edit-meridiem-field', '-webkit-color-swatch-wrapper', '-webkit-color-swatch',
    '-webkit-media-controls', '-webkit-media-controls-panel', '-webkit-media-controls-enclosure', '-webkit-media-controls-overlay-enclosure',
    '-webkit-media-controls-play-button', '-webkit-media-controls-overlay-play-button', '-webkit-media-controls-mute-button',
    '-webkit-media-controls-volume-slider', '-webkit-media-controls-volume-slider-container', '-webkit-media-controls-volume-control-container',
    '-webkit-media-controls-volume-control-hover-background', '-webkit-media-controls-timeline',
    '-webkit-media-controls-timeline-container', '-webkit-media-controls-current-time-display', '-webkit-media-controls-time-remaining-display',
    '-webkit-media-controls-fullscreen-button', '-webkit-media-controls-toggle-closed-captions-button', '-webkit-media-controls-seek-back-button',
    '-webkit-media-controls-seek-forward-button', '-webkit-media-controls-rewind-button', '-webkit-media-controls-return-to-realtime-button',
    '-webkit-media-controls-start-playback-button', '-webkit-media-controls-status-display',
    '-webkit-media-text-track-container', '-webkit-media-text-track-display', '-webkit-media-text-track-region', '-webkit-media-text-track-region-container',
    // Firefox
    '-moz-range-track', '-moz-range-thumb', '-moz-range-progress', '-moz-progress-bar', '-moz-meter-bar', '-moz-color-swatch',
    '-moz-focus-inner', '-moz-list-bullet', '-moz-list-number', '-moz-placeholder',
] as const;

/** What the still stylesheet sets, on every element and on each pseudo-element the view gives a rule (VIEW_STILL_STYLE). */
export const VIEW_STILL_DECLARATIONS = 'animation:none!important;transition:none!important';

/**
 * The view's stylesheet for `allowAnimations: false` (research 16): no animation and no transition on any element of the
 * view, and, by the rules the view adds to its layer at its start, on any pseudo-element of VIEW_STILL_PSEUDO_ELEMENTS
 * the engine supports. Elements show their end state.
 *
 * Why it holds against anything a guest's stylesheet says (checked on Chromium, Firefox and WebKit against unlayered
 * `!important`, the guest's own anonymous and named layers, `::before`, `@starting-style`, hover transitions and
 * scroll-driven animation (`animation-timeline`)):
 *   - an `!important` declaration in a cascade layer beats every `!important` in a later layer and every unlayered one
 *     (css-cascade-5), so the layer must be the first one: the view inserts this sheet as its head's first element before
 *     anything is rendered (renders reach only the body, so every guest sheet, and every sheet it `@import`s, comes after
 *     it, and so does every layer they declare);
 *   - the layer is ANONYMOUS, so no guest rule can be appended to it (a named layer can be reopened by name); the view's
 *     own rules for pseudo-elements go into it through the CSSOM (insertRule on the layer's rule), which no style-src
 *     governs, before anything is rendered;
 *   - an inline `!important` (a `style` attribute) beats any layer: the renderer takes every `animation*` and
 *     `transition*` declaration out of every kept `style` attribute (sanitizeRender, `animations: false`).
 * Its text is constant, whatever the engine supports, so its CSP hash is a constant of the library
 * (docs/API.md#host-page-policy): a host page whose style-src refuses inline styles must list it, or the view drops the
 * guest's stylesheets instead (inSandboxView).
 */
export const VIEW_STILL_STYLE = `@layer{*{${VIEW_STILL_DECLARATIONS}}}`;

/**
 * The properties `allowAnimations: false` takes out of style attributes (R4:C-2): the animation and
 * transition longhands, prefixed ones included. The view lists the engine's own once, from a computed style (every
 * property whose name matches STILL_PROPERTY_PATTERN), and adds these: the longhands of `animation`, `transition` and
 * the scroll-driven and triggered animations every engine ships or has shipped, and the shorthands themselves. A
 * declaration names longhands only (the engine's parser expands every shorthand, alias and prefix into them), so the
 * longhands are all there is to read; a shorthand read first takes all of its longhands at once (removeProperty of a
 * shorthand removes them), and covers a CSSOM that keeps shorthands whole (jsdom's).
 */
export const STILL_PROPERTY_PATTERN = '^(-[a-z]+-)?(animation|transition)(-|$)';
export const STILL_PROPERTIES = [
    'animation', 'transition', 'animation-range', 'animation-trigger',
    'animation-name', 'animation-duration', 'animation-timing-function', 'animation-delay', 'animation-iteration-count',
    'animation-direction', 'animation-fill-mode', 'animation-play-state', 'animation-composition', 'animation-timeline',
    'animation-range-start', 'animation-range-end', 'animation-trigger-behavior', 'animation-trigger-timeline',
    'animation-trigger-range-start', 'animation-trigger-range-end', 'animation-trigger-exit-range-start',
    'animation-trigger-exit-range-end', 'transition-property', 'transition-duration', 'transition-timing-function',
    'transition-delay', 'transition-behavior',
] as const;

/** The events sandboxView.on() can subscribe to (ADR-005; the pointer, wheel, scroll and focus types: research 23). */
export const VIEW_EVENT_TYPES = ['click', 'input', 'change', 'submit', 'keydown', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'scroll', 'focusin', 'focusout'] as const;

/**
 * The continuous event types (research 23): the view coalesces them in its input outbox (viewInputOutbox), at most one
 * entry per pointer, or per element, the latest winning, and sends what it holds at most once per animation frame,
 * while no batch is unacknowledged (VIEW_INPUT_IN_FLIGHT). Every other type of VIEW_EVENT_TYPES is discrete: posted at
 * once, as it is raised, behind what the outbox held.
 */
export const VIEW_CONTINUOUS_EVENT_TYPES = ['pointermove', 'wheel', 'scroll'] as const;

/**
 * The most batches of the view's events the worker has not acknowledged yet (research 23). The worker's prelude answers
 * each batch with VIEW_EVENT_ACK once the handlers it dispatched to have returned, and the view sends the continuous
 * events it coalesced (VIEW_CONTINUOUS_EVENT_TYPES) only while fewer than this many are unacknowledged: a guest whose
 * handler blocks gets the latest state when it returns, and neither the worker's queue nor the host page's thread grows
 * with a stuck guest. A discrete event is posted at once, whatever is in flight. The user's own input bounds it, except
 * `focusin` and `focusout`, which the guest raises too with `set({ focus })` (applySet), one `set` a flush, each
 * charged to the time budget (BD4:LIM-4).
 */
export const VIEW_INPUT_IN_FLIGHT = 1;

/**
 * Limits of one event's detail: every string, the ids of the target and its ancestors, the form fields, and all its
 * strings together (BR:ST3: each bound alone would let 1000 fields of 64 Ki characters through). A detail cut by any of
 * them says so: `truncated: true`.
 */
export const VIEW_EVENT_LIMITS = { maxString: 65536, maxIds: 32, maxFields: 1000, maxTotal: VIEW_RENDER_MAX_LENGTH } as const;

/**
 * The inline style properties `sandboxView.set(id, { css })` may set on an element (research 23): what a drag, a
 * gesture, a slider or a virtual list moves, and nothing else. `--*` stands for any custom property (`--` then letters,
 * digits, `-` and `_`). No `animation*` or `transition*` (`allowAnimations: false` holds), no property that names a URL
 * but `cursor` and the custom properties, whose loads are charged like a style attribute's (cssLoadBound).
 */
export const VIEW_STYLE_PROPERTIES = [
    'transform', 'translate', 'rotate', 'scale', 'transform-origin', 'opacity', 'visibility',
    'left', 'top', 'right', 'bottom', 'width', 'height', 'z-index', 'cursor', '--*',
] as const;

/**
 * Limits of one `sandboxView.set(id, { css })` (research 23): the properties it names, and the characters of each value
 * (and of a custom property's name). Past either, set() throws a `RangeError` in the guest.
 */
export const VIEW_SET_STYLE_LIMITS = { maxProperties: 16, maxValue: 1024 } as const;

/** A VIEW_SET's fields, as the view checked them (inSandboxView, fieldsOf). */
export interface SetFields {
    value?: string;
    checked?: boolean;
    focus?: boolean;
    scroll?: { top?: number; left?: number };
    css?: Record<string, string | null>;
}

/**
 * Whether `name` is a property `set({ css })` may name (VIEW_STYLE_PROPERTIES): one of its names, or a custom property of
 * at most `maxName` characters. Stringified into the view and the strict prelude, which pass captured intrinsics.
 */
export function isStyleProperty(name: string, properties: readonly string[], maxName: number, codeAt: (text: string, index: number) => number): boolean {
    for (let i = 0; i < properties.length; i++) if (properties[i] === name && name !== '--*') return true;
    if (name.length < 3 || name.length > maxName || codeAt(name, 0) !== 45 || codeAt(name, 1) !== 45) return false;
    for (let i = 2; i < name.length; i++) {
        const c = codeAt(name, i);
        const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95;
        if (!ok) return false;
    }
    return true;
}

/** One entry of the view's input outbox (viewInputOutbox): a continuous event, or the latest of several coalesced. */
export interface ViewInputEntry {
    /** The event type. */
    type: string;
    /** What it is coalesced by: a pointer id (pointermove), or the element (wheel, scroll). */
    key: unknown;
    /** A wheel's delta unit: entries of different units are not summed. '' for the other types. */
    unit: string;
    /** How many raw events it stands for. */
    coalesced: number;
    /** A wheel's deltas, summed while it is coalesced. */
    wheel?: { dx: number; dy: number; dz: number; unit: string };
    /** What the view needs to describe it when it is sent. */
    [field: string]: unknown;
}

/**
 * The view's input outbox (research 23), as arithmetic and nothing else, so that a unit test runs it as the view does.
 * Continuous events are put in one slot per (type, key, unit): the latest wins and takes the slot to the end, its
 * `coalesced` the sum of the raw events it stands for, a wheel's deltas the sum of its own and the slot's. The view sends
 * what the slots hold as one frame (`take`) only while fewer than `inFlight` frames are unacknowledged (`ready`), and a
 * discrete event in a frame behind whatever the slots hold (`take` too), whatever is in flight, so no discrete event
 * overtakes a move made before it. Every frame `take` empties the slots for counts as unacknowledged until its
 * VIEW_EVENT_ACK (`acked`).
 *   clamp(value, most)  a coordinate in the view, clamped to [0, most] and rounded to 0.1 CSS px: whatever the browser
 *                       routes to the view (a press that began in it goes on delivering over the host page in every
 *                       engine), no coordinate outside its box reaches the guest.
 * Stringified into the view bootstrap; self-contained.
 */
export function viewInputOutbox(inFlight: number) {
    let slots: ViewInputEntry[] = [];
    let outstanding = 0;
    return {
        put(entry: ViewInputEntry) {
            for (let i = 0; i < slots.length; i++) {
                const slot = slots[i]!;
                if (slot.type !== entry.type || slot.key !== entry.key || slot.unit !== entry.unit) continue;
                entry.coalesced += slot.coalesced;
                if (slot.wheel && entry.wheel) {
                    entry.wheel.dx += slot.wheel.dx;
                    entry.wheel.dy += slot.wheel.dy;
                    entry.wheel.dz += slot.wheel.dz;
                }
                slots.splice(i, 1);
                break;
            }
            slots.push(entry);
        },
        ready(): boolean {
            return outstanding < inFlight && slots.length > 0;
        },
        pending(): number {
            return slots.length;
        },
        unacknowledged(): number {
            return outstanding;
        },
        take(): ViewInputEntry[] {
            const batch = slots;
            slots = [];
            outstanding++;
            return batch;
        },
        acked() {
            if (outstanding > 0) outstanding--;
        },
        clamp(value: number, most: number): number {
            const inside = value > most ? most : value > 0 ? value : 0;
            return Math.round(inside * 10) / 10;
        },
    };
}

/** The prefix of the worker's one-time "the entry ran to its end" marker; each build appends 128 random bits (entryDoneName). */
export const ENTRY_DONE_PREFIX = '__sandboxEntryRan_';

/**
 * The marker's name for one build (BR:ST4). The line after the entry calls it; the prelude defines it on the
 * global object. An entry that closes its own function scope could declare a top-level `let` or `const` of the marker's
 * name, which the trailer's call would then resolve to; with a name drawn at build time, after the entry's text was
 * fixed, it cannot name it.
 */
export function entryDoneName(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    let hex = '';
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
    return ENTRY_DONE_PREFIX + hex;
}

/**
 * The only file types the view mints a URL for (BR:ST1). A user can open whatever a rendered element
 * shows in a new tab ("open image in new tab", "open video in new tab"): a browser-initiated navigation the view
 * cannot cancel, to a top-level document outside the sandbox and its policy. A registered SVG shown as an image
 * opens there as an SVG document and runs its script (Chromium, Firefox), and so would any type an engine renders as
 * a document: HTML, XML, and every `+xml` type, which cooperative mode's prefixes (`image/`, `audio/`, `video/`,
 * `font/`) admit. So strict mode lists, per kind of load the view makes, the types that are never a document; a
 * file of any other type gets no URL in the view, wherever it is named (markup, a stylesheet's url()), and its
 * references stay as written, failing closed. Inline <svg> is the way to show vector graphics.
 */
export const VIEW_FILE_TYPES = [
    'text/css',
    'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/apng', 'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon',
    'font/woff', 'font/woff2', 'font/ttf', 'font/otf', 'font/collection', 'font/sfnt',
    'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/flac', 'audio/webm', 'audio/aac',
    'video/mp4', 'video/webm', 'video/ogg',
    'text/vtt',
] as const;

/**
 * The raster image types: the browser only decodes them, and opened on their own they are an image, never a document.
 * GUEST_IMAGE_TYPES (guest-bytes.ts) is the list, so what the view shows of a guest's write and what `image()` answers
 * are one set.
 */
export const RASTER_IMAGE_TYPES = GUEST_IMAGE_TYPES;

/**
 * The only types the view mints a URL for from a guest write (R1:R4-4, the owner's decision): the files
 * the view shows (VIEW_FILE_TYPES) that are raster images. A plugin can show an image it made (a chart drawn on an
 * OffscreenCanvas) without a rebuild. The host sends the view the bytes of every write it recorded whose store type is
 * one of these, and the view, the chokepoint, mints a URL only for them (inSandboxView, `showWrite`): the guest never
 * supplies a URL, and what it can name is decoded only, as an image (the view's load kinds admit these types for image
 * loads alone: img, srcset, poster, icon links). Never SVG, which is a document that can hold script.
 */
export const VIEW_WRITE_TYPES: readonly string[] = VIEW_FILE_TYPES.filter(type => (RASTER_IMAGE_TYPES as readonly string[]).includes(type));

/** Whether the view mints a URL for a file of `type` (VIEW_FILE_TYPES). */
export function isViewFileType(type: string): boolean {
    return (VIEW_FILE_TYPES as readonly string[]).includes(type);
}

/**
 * The view's own table of load kinds: derived from the one table (load-kinds.ts) for the kinds of load the view makes
 * (no script, no fetch), each admitting exactly the VIEW_FILE_TYPES the table admits for it, and no prefix.
 */
export const VIEW_LOAD_KINDS: Readonly<Record<string, KindRule>> = Object.fromEntries((['style', 'image', 'font', 'media', 'track'] as const)
    .map(kind => [kind, { key: LOAD_KINDS[kind].key, types: VIEW_FILE_TYPES.filter(type => admits(kind, type)), prefixes: [] }]));

/**
 * The renderer is an allowlist: an element or attribute it does not list is gone before
 * insertion. A list of what to remove would have to know every mechanism a document has (SMIL's animate attributes,
 * FR:F1, and SVG <use>, BR:ST2, came from what such a list left open); this one has to know only what a guest's UI needs.
 *
 *   HTML    the elements below; any other HTML element is UNWRAPPED (its children take its place and are checked in
 *           turn), except RENDER_REMOVED_ELEMENTS, which go with everything inside them: nested browsing contexts,
 *           scripts, document-level controls, and the elements whose content is raw text or a template. Unwrapping
 *           keeps the text of an unknown or obsolete element (center, font, marquee …) and loses nothing a guest could
 *           not render with listed elements; it never reparses (no serialisation happens), so it cannot change what
 *           the children are. A valid custom element name (with a hyphen) is kept as the inert unknown element it is:
 *           no script can define it in the view.
 *   SVG     shapes, text, structure, gradients, clip paths, masks and patterns. Any other SVG element is REMOVED with its
 *           content: nothing in an unknown SVG element renders anyway, and the ones left out instance or load content
 *           (use, marker, image, feImage, foreignObject), animate attributes (FR:F1), or cost what their parameters say
 *           rather than what the markup weighs (filter primitives: one feMorphology of 150 characters stalled WebKit's
 *           host thread for 6 s, measured). use and marker instance referenced content per reference and nest: 1–1.5 KB
 *           of either stalls the host page for 3–17 s on all three engines (BR:ST2).
 *   MathML  the MathML Core presentation elements; others are removed with their content (annotation-xml can hold
 *           HTML).
 *
 * Not listed for what their layout costs (R1:R1-2; costs taken from render to layout, one render within every
 * budget): wbr, whose line breaking Firefox does in super-linear time (43 000 in one paragraph stall its host page
 * 23 s), and ruby with rt and rp (10 000 rubies: WebKit 10.7 s, Chromium 1.4 s). They are unwrapped, so their text
 * stays. Every other listed element is linear (br, span, bdi, bdo, nested inline formatting 200 deep, tables of
 * 25 000 cells, inline blocks: under 0.4 s per render on all three engines, br 1.4 s in Firefox for 43 000 lines).
 * Text itself is not bounded by layout cost: one paragraph of 240 000 characters alternating left-to-right and
 * right-to-left took tens of seconds in Chromium and WebKit, engine and machine dependent (ADR-005: host-page availability
 * is not protected).
 *
 * Attributes: the global ones of each namespace, data-* and aria-*, and per HTML element the ones it needs. Never an
 * event handler, a form target (action, formaction, method, target), popover or command invokers, autofocus, or a
 * URL attribute other than the ones below; SVG paint and clip references (fill, stroke, clip-path, mask) name only
 * fragments of this document. The URL attributes the view loads (RENDER_URL_ATTRIBUTES) keep only a URL the view minted
 * (keepsUrl, the one rule for URLs in the view: css-references.ts), or in strict mode an http(s) URL of an origin
 * `origins` lists for the load: never a relative URL, a fragment, data:, javascript: or another scheme.
 */
export const RENDER_ELEMENTS = {
    html: [
        'address', 'article', 'aside', 'footer', 'header', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hgroup', 'main', 'nav', 'section', 'search',
        'blockquote', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'hr', 'li', 'menu', 'ol', 'p', 'pre', 'ul',
        'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'mark', 'q',
        's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'del', 'ins',
        'img', 'picture', 'source', 'video', 'audio', 'track', 'map', 'area',
        'table', 'caption', 'colgroup', 'col', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th',
        'form', 'label', 'input', 'button', 'select', 'datalist', 'optgroup', 'option', 'textarea', 'output', 'progress', 'meter',
        'fieldset', 'legend', 'details', 'summary', 'dialog',
        'style', 'link',
    ],
    svg: [
        'svg', 'g', 'defs', 'symbol', 'title', 'desc', 'style', 'a',
        'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan',
        'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'pattern',
    ],
    mathml: [
        'math', 'semantics', 'annotation', 'merror', 'mfrac', 'mi', 'mmultiscripts', 'mn', 'mo', 'mover', 'mpadded', 'mphantom', 'mprescripts',
        'mroot', 'mrow', 'ms', 'mspace', 'msqrt', 'mstyle', 'msub', 'msubsup', 'msup', 'mtable', 'mtd', 'mtext', 'mtr', 'munder', 'munderover', 'none',
    ],
} as const;

/**
 * HTML elements removed with everything inside them (A1): every nested browsing context and plugin, every script,
 * every document-level control (meta, base, title) and every element whose content is raw text or inert markup that
 * could later become live (noscript, noembed, noframes, template). Every other HTML element outside RENDER_ELEMENTS is
 * unwrapped; every SVG or MathML element outside it is removed with its content.
 */
export const RENDER_REMOVED_ELEMENTS = [
    'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal', 'fencedframe',
    'script', 'noscript', 'noembed', 'noframes', 'template', 'meta', 'base', 'title',
] as const;

export const RENDER_ATTRIBUTES = {
    /** On every HTML element, besides data-* and aria-*. */
    html: ['id', 'class', 'style', 'title', 'lang', 'dir', 'hidden', 'tabindex', 'role', 'translate', 'inert', 'spellcheck', 'inputmode', 'enterkeyhint', 'autocapitalize'],
    /** Per HTML element. */
    htmlElements: {
        a: ['href', 'rel', 'referrerpolicy', 'hreflang', 'type'],
        area: ['href', 'rel', 'referrerpolicy', 'alt', 'shape', 'coords'],
        img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding', 'fetchpriority', 'usemap', 'ismap', 'referrerpolicy'],
        source: ['src', 'srcset', 'sizes', 'media', 'type', 'width', 'height'],
        video: ['src', 'poster', 'controls', 'autoplay', 'loop', 'muted', 'playsinline', 'preload', 'width', 'height', 'controlslist'],
        audio: ['src', 'controls', 'autoplay', 'loop', 'muted', 'preload', 'controlslist'],
        track: ['src', 'kind', 'srclang', 'label', 'default'],
        map: ['name'],
        link: ['rel', 'href', 'type', 'media', 'sizes', 'referrerpolicy'],
        style: ['media'],
        ol: ['reversed', 'start', 'type'],
        li: ['value'],
        td: ['colspan', 'rowspan', 'headers'],
        th: ['colspan', 'rowspan', 'headers', 'scope', 'abbr'],
        col: ['span'],
        colgroup: ['span'],
        time: ['datetime'],
        data: ['value'],
        del: ['datetime'],
        ins: ['datetime'],
        // a control's `name` is read, and replaced by the view's own (RENDER_NAMED_CONTROLS); a form's `autocomplete` and
        // `novalidate` are the view's (RENDER_FORCED_ATTRIBUTES), on no allowlist
        form: ['name'],
        label: ['for'],
        input: ['type', 'name', 'value', 'checked', 'disabled', 'readonly', 'required', 'placeholder', 'min', 'max', 'step', 'minlength', 'maxlength', 'pattern', 'size', 'multiple', 'accept', 'list', 'form', 'dirname', 'alt'],
        button: ['type', 'name', 'value', 'disabled', 'form'],
        select: ['name', 'multiple', 'size', 'disabled', 'required', 'form'],
        option: ['value', 'selected', 'disabled', 'label'],
        optgroup: ['label', 'disabled'],
        textarea: ['name', 'rows', 'cols', 'placeholder', 'disabled', 'readonly', 'required', 'maxlength', 'minlength', 'wrap', 'form', 'dirname'],
        fieldset: ['name', 'disabled', 'form'],
        output: ['for', 'name', 'form'],
        progress: ['value', 'max'],
        meter: ['value', 'min', 'max', 'low', 'high', 'optimum'],
        details: ['open', 'name'],
        dialog: ['open'],
    } as Readonly<Record<string, readonly string[]>>,
    /** On every SVG element, besides data-* and aria-*: structure, geometry and presentation. */
    svg: [
        'id', 'class', 'style', 'lang', 'tabindex', 'role', 'xml:lang', 'xml:space', 'xmlns', 'xmlns:xlink', 'transform', 'transform-origin',
        'x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'd', 'points', 'pathLength', 'viewBox', 'preserveAspectRatio',
        'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust',
        'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
        'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'overflow',
        'font-family', 'font-size', 'font-size-adjust', 'font-weight', 'font-style', 'font-variant', 'font-stretch', 'text-anchor', 'dominant-baseline',
        'alignment-baseline', 'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode', 'direction', 'unicode-bidi',
        'clip-path', 'clip-rule', 'mask', 'stop-color', 'stop-opacity', 'color-interpolation', 'shape-rendering', 'text-rendering', 'vector-effect',
        'paint-order', 'pointer-events', 'mix-blend-mode', 'isolation',
        'gradientUnits', 'gradientTransform', 'spreadMethod', 'fx', 'fy', 'fr', 'offset',
        'clipPathUnits', 'maskUnits', 'maskContentUnits', 'patternUnits', 'patternContentUnits', 'patternTransform', 'media', 'type',
    ],
    /** Only on SVG <a>: the link (its href becomes INERT_HREF) and its referrer and rel rules. */
    svgLink: ['href', 'xlink:href', 'rel', 'referrerpolicy'],
    /** SVG attributes that may reference a paint server, clip path or mask: only a fragment of this document. */
    svgLocalReferences: ['fill', 'stroke', 'clip-path', 'mask'],
    /** On every MathML element, besides data-* and aria-*. An href makes any MathML element a link (it becomes INERT_HREF). */
    mathml: [
        'id', 'class', 'style', 'dir', 'tabindex', 'href', 'xmlns', 'displaystyle', 'mathbackground', 'mathcolor', 'mathsize', 'mathvariant', 'scriptlevel',
        'display', 'alttext', 'fence', 'form', 'largeop', 'lspace', 'maxsize', 'minsize', 'movablelimits', 'rspace', 'separator', 'stretchy',
        'symmetric', 'accent', 'accentunder', 'linethickness', 'depth', 'height', 'width', 'voffset', 'columnspan', 'rowspan', 'encoding',
    ],
} as const;

/** [element, attribute] pairs (HTML) that hold a URL the view loads: a URL the view minted, or an http(s) URL of a listed origin. srcset is a list. */
export const RENDER_URL_ATTRIBUTES = [
    ['img', 'src'], ['img', 'srcset'], ['source', 'src'], ['source', 'srcset'], ['video', 'src'], ['video', 'poster'],
    ['audio', 'src'], ['track', 'src'], ['link', 'href'],
] as const;

/**
 * The attributes the renderer sets on every kept HTML element of a name, whatever the guest wrote there (the guest's own
 * are on no allowlist), in the inert template before the element is first connected (class A, a browser choice taken by
 * construction): [element, attribute, value], one table that one statement applies (sanitizeRender).
 *
 * `crossorigin="anonymous"` on every `img`, `video`, `audio` and `link` (S74, BD2:ISO-2,
 * docs/research/21_crossorigin_loads/README.md; RENDER_CROSSORIGIN_ELEMENTS): the engine attaches no cookie of any SameSite kind,
 * no HTTP authentication and no client certificate to a load in CORS `anonymous` mode, on every engine and to every
 * target, where a `no-cors` load would carry the listed origin's own cookies (Firefox, WebKit) and the host site's
 * (WebKit). Each is the element whose own attribute governs what loads for it: an `<img>` its `src`, its `srcset` and
 * the `srcset` of its `<picture>`'s `<source>` elements; a `<video>` or `<audio>` its `src`, its `<source>` and `<track>`
 * children (which have no such attribute: theirs would be ignored); a `<link>` its `href` (a URL the view minted only,
 * where the attribute changes nothing). The renderer sets it in the inert template, before the element is first
 * connected: set on an element in the document after its URL, the engine would already have started a `no-cors` load.
 * A load from a listed origin is a CORS request, so the origin must answer with `Access-Control-Allow-Origin` (`*`,
 * or `null`: the view's origin is opaque); without it the load fails, and the view reports it (inSandboxView).
 *
 * `disablepictureinpicture` on every `video`, and `disableremoteplayback` on every `video` and `audio` (BD7:ISO-3): the
 * user agent offers neither picture-in-picture nor remote playback (casting) for the guest's media, from its controls or
 * its context menu. The frames delegate no feature (no `allow` attribute), but picture-in-picture's default allowlist is
 * `*`, so Chromium allows it in the view unless the host page's own Permissions-Policy forbids it: a user could open a
 * guest's `<video controls>` in an always-on-top window outside the element's box. The guest's media stays in its box.
 *
 * `autocomplete="off"` on every `form`, `input`, `select` and `textarea` (INHERITED_CONTEXT.autofill, research 29): the
 * browser offers none of its stores in a guest's form and saves nothing typed into one. Chromium 159 and Firefox 159
 * honour it for the history of what the user typed (and Chromium for the login form's email); Chromium ignores it for
 * saved addresses and cards, which the view's value model stops (inSandboxView). The guest's own `autocomplete` is on no
 * allowlist, so a token it writes (`one-time-code`, `new-password`) has no effect.
 *
 * `novalidate` on every `form` (INHERITED_CONTEXT.scrollPosition, BD11:EMBEDDER-1): the browser's interactive validation
 * never runs in the view. It focuses a form's first invalid control and scrolls it into view through every scrolling
 * ancestor, the host page's included, so a submit whose `required` control is off-screen would move the host page under
 * the user's pointer. The form's no-validate state is the form's `novalidate` or its submitter's `formnovalidate`, and
 * either one alone turns validation off: the guest's `formnovalidate` is on no allowlist and could only add to it, and a
 * control associated by its `form` attribute is validated by the form it names, which the renderer made too. The guest
 * still gets its `submit` (the view cancels the submission and forwards the event), and `:invalid` still matches.
 */
export const RENDER_FORCED_ATTRIBUTES = [
    ['img', 'crossorigin', 'anonymous'],
    ['video', 'crossorigin', 'anonymous'],
    ['audio', 'crossorigin', 'anonymous'],
    ['link', 'crossorigin', 'anonymous'],
    ['video', 'disablepictureinpicture', ''],
    ['video', 'disableremoteplayback', ''],
    ['audio', 'disableremoteplayback', ''],
    ['form', 'autocomplete', 'off'],
    ['form', 'novalidate', ''],
    ['input', 'autocomplete', 'off'],
    ['select', 'autocomplete', 'off'],
    ['textarea', 'autocomplete', 'off'],
] as const;

/**
 * The elements whose `name` the view owns (INHERITED_CONTEXT.autofill, research 29): every listed form-associated element
 * the renderer keeps. The renderer gives each one a name the view chose, whatever the guest wrote, and the view maps it
 * back in everything it forwards (the target's `name`, a submit's fields), so the guest sees its own names
 * (viewControlNames). Chromium 159 and Firefox 159 key the history of what the user typed by a field's name, and by its
 * id when it has none (measured): a name the view chose matches nothing typed anywhere else, and a nameless control gets
 * one too, so its id is never the key. One view name per distinct guest name, so radio groups, `form` association and
 * the submitted fields keep their shape; a nameless control's name is its own, so no two nameless radios form a group.
 */
export const RENDER_NAMED_CONTROLS = ['input', 'select', 'textarea', 'button', 'fieldset', 'output'] as const;

/**
 * The names the view gives the controls it renders (RENDER_NAMED_CONTROLS), and the guest's name each one stands for
 * (INHERITED_CONTEXT.autofill), as arithmetic on strings, so that a unit test runs it as the view does. `prefix` is the
 * view's own, drawn when the view starts (decimal digits, VIEW_NAME_PREFIX_DIGITS of them): no page uses it, and no
 * store of the browser holds anything under a name that starts with it.
 *   name(guest)     a guest's name is the prefix, `-`, and each of its UTF-16 code units as five decimal digits: the same
 *                   for the same guest name, distinct for distinct ones, and no word of it for a browser's field
 *                   heuristics to read; a control without one (null) gets the prefix, `_` and a number of its own
 *   guestOf(name)   the guest's name a name stands for: a view name's guest name (null for a nameless control's, whose
 *                   field the browser would not have submitted), with what a submission appends to it (an image
 *                   button's `.x` and `.y`; a nameless one's are `x` and `y`); any other name as it is (a `dirname`'s
 *                   field, an element the view does not name)
 * Stringified into the view bootstrap; self-contained.
 */
export function viewControlNames(prefix: string) {
    let nameless = 0;
    const pad = '00000';
    return {
        name(guest: string | null): string {
            if (guest === null) {
                nameless++;
                return prefix + '_' + nameless;
            }
            let digits = '';
            for (let i = 0; i < guest.length; i++) {
                const code = String(guest.charCodeAt(i));
                digits += pad.slice(code.length) + code;
            }
            return prefix + '-' + digits;
        },
        guestOf(name: string): string | null {
            if (name.indexOf(prefix) !== 0) return name;
            const rest = name.slice(prefix.length);
            const mark = rest.charAt(0);
            let end = 1;
            while (end < rest.length && rest.charCodeAt(end) >= 48 && rest.charCodeAt(end) <= 57) end++;
            const digits = rest.slice(1, end);
            const appended = rest.slice(end);
            if (mark === '_') return appended === '' ? null : appended.charAt(0) === '.' ? appended.slice(1) : appended;
            if (mark !== '-' || digits.length % 5 !== 0) return name;
            let guest = '';
            for (let i = 0; i < digits.length; i += 5) guest += String.fromCharCode(Number(digits.slice(i, i + 5)));
            return guest + appended;
        },
    };
}

/** How many decimal digits the view's name prefix has (viewControlNames): 18, about 60 bits. */
export const VIEW_NAME_PREFIX_DIGITS = 18;

/**
 * The user's acts in the view that can admit an insertion into one of its controls (VIEW_INSERTIONS; INHERITED_CONTEXT.insertion):
 *   key          a key, its `keydown` or `keyup` (a KeyboardEvent);
 *   composition  an input method's composition (`compositionstart`);
 *   press        a press of a pointer's primary button (`pointerdown` with `button` 0: a mouse's main button, a touch's or
 *                a pen's contact), which pastes nothing by itself on any platform; the browser's Edit menu and a touch's
 *                paste callout follow one;
 *   menu         the context menu (`contextmenu`, by the secondary button or its key);
 *   drag         a drag the view's own document started (a trusted `dragstart` not cancelled), until it ends (`dragend`,
 *                or the next press).
 * The view keeps the latest of the first four. A press of any other button, and the middle button's `auxclick`, in whose
 * task Linux pastes the PRIMARY selection (what the user last selected, on any page), make the latest act none: they
 * admit nothing (BD10:EMBEDDER-1).
 */
export const VIEW_INSERTION_ACTS = ['key', 'composition', 'press', 'menu', 'drag'] as const;
export type ViewInsertionAct = (typeof VIEW_INSERTION_ACTS)[number];

/**
 * The kinds of insertion into a control of the view, each with the user's acts in the view that admit it
 * (VIEW_INSERTION_ACTS):
 *   typing       text typed or dictated, a line break, a transposition: a key, a composition, a press or the menu;
 *   composition  an input method's text: a composition, a key or a press;
 *   deletion     what the user deletes: a key, a composition, a press or the menu;
 *   replacement  a word the spellchecker or autocorrect replaces, a suggestion the user picks, a number field's step
 *                (Firefox): a key, a composition, a press or the menu;
 *   history      undo and redo: a key, a press (the browser's Edit menu, a touch's gesture) or the menu;
 *   clipboard    the clipboard pasted, cut or yanked by the user's deliberate act: a key, a press (the Edit menu, a touch's
 *                callout) or the menu; never after a press of another button (Linux's PRIMARY selection, BD10:EMBEDDER-1);
 *   drag         a drop, and the deletion a move makes at its source, only of a drag the view's own document started
 *                (BD10:EMBEDDER-2): a drag from your page, another page or the desktop is refused;
 *   none         nothing admits it: rich-text structure and formatting, which only a `contenteditable` takes, and the
 *                renderer keeps none.
 */
export const VIEW_INSERTION_KINDS = {
    typing: ['key', 'composition', 'press', 'menu'],
    composition: ['composition', 'key', 'press'],
    deletion: ['key', 'composition', 'press', 'menu'],
    replacement: ['key', 'composition', 'press', 'menu'],
    history: ['key', 'press', 'menu'],
    clipboard: ['key', 'press', 'menu'],
    drag: ['drag'],
    none: [],
} as const satisfies Record<string, readonly ViewInsertionAct[]>;
export type ViewInsertionKind = keyof typeof VIEW_INSERTION_KINDS;

/**
 * Every native insertion into a control the view can see, by kind (VIEW_INSERTION_KINDS; INHERITED_CONTEXT.insertion,
 * BD10:EMBEDDER-1, BD10:EMBEDDER-2): each `inputType` of a `beforeinput` (the Input Events Level 2 registry, and the empty
 * one WebKit gives the step of a number field by its spin button or an arrow key), and the events before one that the view
 * can cancel (`paste`; `dragenter`, `dragover` and `drop`). The view cancels, in capture, each whose kind the user's
 * latest act does not admit, and an `inputType` that is not listed, before the browser applies it; an `input` the
 * engine raised past a `beforeinput` it gave as not cancelable (an input method's composition) is held to the same list,
 * and what it changed is undone (the value model).
 */
export const VIEW_INSERTIONS = {
    inputTypes: {
        '': 'typing',
        insertText: 'typing',
        insertLineBreak: 'typing',
        insertParagraph: 'typing',
        insertTranspose: 'typing',
        insertCompositionText: 'composition',
        deleteCompositionText: 'composition',
        insertFromComposition: 'composition',
        deleteWordBackward: 'deletion',
        deleteWordForward: 'deletion',
        deleteSoftLineBackward: 'deletion',
        deleteSoftLineForward: 'deletion',
        deleteEntireSoftLine: 'deletion',
        deleteHardLineBackward: 'deletion',
        deleteHardLineForward: 'deletion',
        deleteContent: 'deletion',
        deleteContentBackward: 'deletion',
        deleteContentForward: 'deletion',
        insertReplacementText: 'replacement',
        historyUndo: 'history',
        historyRedo: 'history',
        insertFromPaste: 'clipboard',
        insertFromPasteAsQuotation: 'clipboard',
        insertFromYank: 'clipboard',
        deleteByCut: 'clipboard',
        insertFromDrop: 'drag',
        deleteByDrag: 'drag',
        insertOrderedList: 'none',
        insertUnorderedList: 'none',
        insertHorizontalRule: 'none',
        insertLink: 'none',
        formatBold: 'none',
        formatItalic: 'none',
        formatUnderline: 'none',
        formatStrikeThrough: 'none',
        formatSuperscript: 'none',
        formatSubscript: 'none',
        formatJustifyFull: 'none',
        formatJustifyCenter: 'none',
        formatJustifyRight: 'none',
        formatJustifyLeft: 'none',
        formatIndent: 'none',
        formatOutdent: 'none',
        formatRemove: 'none',
        formatSetBlockTextDirection: 'none',
        formatSetInlineTextDirection: 'none',
        formatBackColor: 'none',
        formatFontColor: 'none',
        formatFontName: 'none',
    },
    events: { paste: 'clipboard', dragenter: 'drag', dragover: 'drag', drop: 'drag' },
} as const satisfies { readonly inputTypes: Record<string, ViewInsertionKind>; readonly events: Record<string, ViewInsertionKind> };

/**
 * The kinds of control of the view's value model (INHERITED_CONTEXT.autofill, inSandboxView), by input type: every type of
 * HTML's `input` is in one list (a type the engine does not know reads as `text`). A `textarea` is `text`, a `select`
 * `chosen`, a `button` `fixed`. What the user enters into each kind is accepted when it is an insertion the view admits
 * (VIEW_INSERTIONS) and:
 *   text        the control is focused, and the user's latest primary press, key, composition, context menu or drop of
 *               the view's own drag was on it;
 *   chosen      the user's latest primary press, context menu or key was on it, and it was a pointer's or the control is
 *               focused;
 *   checked     the trusted click on it, not cancelled;
 *   fixed       never: only the guest sets one;
 *   unmodelled  a file input, whose value only the user's own choice of a file sets (script can only clear it).
 */
export const VIEW_VALUE_KINDS = {
    text: ['text', 'search', 'email', 'url', 'tel', 'password', 'number'],
    chosen: ['range', 'color', 'date', 'month', 'week', 'time', 'datetime-local'],
    checked: ['checkbox', 'radio'],
    fixed: ['hidden', 'submit', 'reset', 'button', 'image'],
    unmodelled: ['file'],
} as const;

/**
 * The user's events in the view whose default action can make the browser reveal the focused element, or its caret,
 * through every scrolling ancestor, the host page's viewport included (INHERITED_CONTEXT.scrollPosition; BD12:EMBEDDER-1,
 * BD12:EMBEDDER-3): a key, every edit's `beforeinput` (typing, deleting, a paste, a drop, a spellchecker's replacement,
 * undo and redo, whatever menu or gesture raised it), and an input method's `compositionstart`, since Firefox gives the
 * `beforeinput` of a composition as not cancelable. The view's reveal check (inSandboxView) hears each in capture, before
 * the browser acts; test/unit/view-focus-scroll.test.ts ties its listeners to this list.
 */
export const VIEW_REVEAL_EVENTS = ['keydown', 'beforeinput', 'compositionstart'] as const;

/**
 * The keys that move focus to another control, which stay with the browser (the owner's decision; INHERITED_CONTEXT
 * .scrollPosition, residual `userKeys`): Tab and Shift+Tab anywhere (`anywhere`), and an arrow key on a radio button
 * (`radio`), which checks and focuses the next radio of its group. Each is the user's own navigation: the browser reveals
 * the control it lands on as in any frame, and that control is then where the user's own act put focus on it.
 */
export const VIEW_FOCUS_KEYS = {
    anywhere: ['Tab'],
    radio: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
} as const;

/**
 * How far, in CSS px, a box may differ from the one it is compared with and still be the same place in the view's reveal
 * check: an IntersectionObserver gives a box in the engine's layout units, rounded otherwise than getBoundingClientRect.
 */
export const VIEW_REVEAL_SLACK_PX = 1;

/** The elements the renderer always gives `crossorigin="anonymous"`: the crossorigin rows of RENDER_FORCED_ATTRIBUTES. */
export const RENDER_CROSSORIGIN_ELEMENTS: readonly string[] = RENDER_FORCED_ATTRIBUTES.filter(([, attribute]) => attribute === 'crossorigin').map(([element]) => element);

/**
 * The [element, attribute] pairs of RENDER_URL_ATTRIBUTES whose http(s) URL the renderer drops, reported like a URL the
 * policy refuses: no attribute takes away the credentials of their load on every engine. Firefox loads a `<video>`'s
 * `poster` in `no-cors` mode whatever the video's crossorigin says. A poster that names a registered file (a URL the view
 * minted) stays. The loads CSS makes take no attribute at all, so CSS keeps no network URL either (a `style` attribute, a
 * `<style>`: withKeptReferences, css-references.ts).
 */
export const RENDER_NETWORK_DROPPED = [['video', 'poster']] as const;

/**
 * The value of every hyperlink href in the strict view (S24, option B): the guest's URL is discarded before
 * insertion, so a user's own browser actions on a rendered link ("copy link address", "open in new tab", hover,
 * dragging it) can carry nothing of the guest's. The view already cancels clicks, auxclicks and Enter (G4), and the
 * worker never had the URL (events carry ids), so routing is unchanged.
 *
 * Why 'about:blank#', checked on Chromium, Firefox and WebKit against '#', '' , 'about:blank', 'about:invalid',
 * 'javascript:void(0)' and 'data:,': it is absolute, so it means the same in every document whatever its base
 * ('#' resolves to the same 'about:blank#' only because the view inherits an about:blank base; '' fails to resolve
 * only because that base has an opaque path, and then behaves differently per engine: no drag in Chromium, an empty
 * one in Firefox and WebKit); every engine reports it unchanged as the link's href and its drag data, so the only
 * string the user agent can show, copy or drop is this constant; and opening it loads the empty about:blank document:
 * no request, nothing of the guest's. 'about:invalid' and 'javascript:' differ per engine, and 'data:,' opens a
 * document. The link stays a link: an <a href> matches :link and :any-link, is focusable by Tab and has the role
 * link, which removing the href or rewriting the element would lose. The fragment keeps it from naming a resource
 * and makes it what a guest's own href="#" already resolves to.
 */
export const INERT_HREF = 'about:blank#';

/**
 * The HTML elements a click inside a marked link is for instead of the link (`links`; design 02, I6): each has an
 * activation of its own (a form control, an option of one, a label that clicks its control, a summary that opens its
 * details), so the view sends no request for a click on one of them or inside one, between the target and the link. Every
 * other element a link holds is part of the link: a click on it is a click on the link. Only elements of RENDER_ELEMENTS
 * (the renderer keeps no other); test/unit/view-links.test.ts clicks each of them inside a marked link.
 */
export const VIEW_LINK_CLICK_STOPS = ['input', 'button', 'select', 'option', 'optgroup', 'textarea', 'label', 'summary'] as const;

/** The only rel tokens a kept <link> may have. */
const LINK_RELATIONS = ['stylesheet', 'icon'] as const;

export interface RenderRules {
    /** The elements kept, per namespace (RENDER_ELEMENTS). */
    elements: { readonly html: readonly string[]; readonly svg: readonly string[]; readonly mathml: readonly string[] };
    /** HTML elements removed with their subtree (RENDER_REMOVED_ELEMENTS); other unlisted HTML elements are unwrapped. */
    removed: readonly string[];
    /** The attributes kept (RENDER_ATTRIBUTES). */
    attributes: typeof RENDER_ATTRIBUTES;
    /** [element, attribute] pairs that hold a URL the view loads (RENDER_URL_ATTRIBUTES). */
    urls: readonly (readonly [string, string])[];
    /** [element, attribute, value]: what every kept HTML element of that name always gets (RENDER_FORCED_ATTRIBUTES). */
    forced: readonly (readonly [element: string, attribute: string, value: string])[];
    /** The HTML elements whose `name` is the view's (RENDER_NAMED_CONTROLS). */
    controls: readonly string[];
    /** The pairs of `urls` that keep no http(s) URL (RENDER_NETWORK_DROPPED). */
    networkDropped: readonly (readonly [string, string])[];
    /** [element, attribute, kind] triples that may name a registered file (markup-references.ts, minus <script src>). */
    references: readonly (readonly [string, string, string])[];
    /** Which file types each kind of load admits in the view (VIEW_LOAD_KINDS, derived from load-kinds.ts). */
    kinds: Readonly<Record<string, KindRule>>;
    /** The kind of load of each rel token a kept <link> may have (load-kinds.ts's LINK_REL_KINDS for linkRelations). */
    linkRelKinds: Readonly<Record<string, string>>;
    /** The only rel tokens a kept <link> may have. */
    linkRelations: readonly string[];
    /** The only rel tokens an <a> or <area> keeps. */
    anchorRelations: readonly string[];
    /** Elements that always get referrerpolicy="no-referrer" (A1). */
    referrerElements: readonly string[];
    /** The one value every hyperlink's href becomes (INERT_HREF). */
    inertHref: string;
    /** The URL references resolve against, and the root of the files' URL space (markup-references.ts). */
    documentUrl: string;
    virtualRoot: string;
    /** VIEW_MAX_ELEMENTS and VIEW_MAX_DEPTH: the view's body never holds more, nor nests deeper. */
    maxElements: number;
    maxDepth: number;
    /** VIEW_MAX_CHARACTERS: the view's body never serializes to more (checked by the view, after the renderer). */
    maxCharacters: number;
    /** VIEW_MAX_URLS: the view's body never holds more URL-bearing attributes (rules.urls). */
    maxUrls: number;
    /** The directive of the view's policy each kind of load is checked against, by its key (csp-generator.ts). */
    directives: Readonly<Record<string, string>>;
    /**
     * The longhands `allowAnimations: false` takes out of a style attribute: every property whose name matches `pattern`
     * among the engine's own (the view reads them from a computed style, once), and `known` besides.
     */
    still: { pattern: string; known: readonly string[] };
}

/**
 * What one render's renderer is given besides the rules and the switches, and what it reports back (R4:C-2, R4:M-2).
 * The view makes one per render (inSandboxView).
 */
export interface RenderContext {
    /** The local name of the element the fragment goes into: the parent of its top-level nodes (a <source>'s loader). */
    target: string;
    /** The engine's animation and transition longhands (RenderRules.still), found once per view. */
    animating: readonly string[];
    /**
     * The origins the view's policy admits for each kind of load, by key (`origins`): an http(s) URL outside them is
     * refused.
     */
    origins: Readonly<Record<string, readonly string[]>>;
    /** Filled by the renderer: each URL it dropped (keepsUrl, and the origins), with the directive of its load. */
    refused: [directive: string, url: string][];
    /** Counted by the renderer: the URL-bearing attributes it kept. */
    urls: number;
    /** Filled by the renderer: each http(s) URL it kept for a load, parsed, without its fragment (VIEW_MAX_DISTINCT_URLS). */
    loads: string[];
    /**
     * Filled by the renderer when given: the text of every style attribute it kept, as written, before the still rules
     * took anything out of it (backlog S73: what it can load, counted by cssLoadBound, is at least what is left can).
     */
    css?: string[];
    /**
     * The encoding the view parsed the markup with (styleMarkup, style-markup.ts): the names the parse gave the guest's
     * `style` attributes and `<style>` elements, and the insertions to take out of its texts and values. Absent where the
     * markup was parsed as it is.
     */
    markup?: StyleMarkup;
    /**
     * Filled by the renderer when given: every `<style>` it kept (HTML or SVG), in document order. Each is a `noframes`
     * element holding the style's text and its `media`, which the view applies as a constructed stylesheet
     * (inSandboxView, `sheets`); no `<style>` element is ever kept.
     */
    sheets?: Element[];
    /**
     * Filled by the renderer when given, each at most once (BD5:NEW-3): what it dropped or left inert that the author may
     * not expect, for the one notice a render gets (the view's acknowledgement carries them, and the worker's prelude
     * logs one line: inStrictWorker; the initial view's go to the element, VIEW_INITIAL, which warns once):
     * `script`, a `<script>` (HTML or SVG) removed; `handler`, an event handler attribute (`on…`, any case, any
     * namespace) removed; `reference`, a URL attribute that names a path of the sandbox's files and no file the view
     * shows, dropped (keepsUrl).
     */
    dropped?: string[];
    /**
     * The name the view gives a control of RENDER_NAMED_CONTROLS for the guest's name (null where it has none): the view's
     * viewControlNames. Without it, every control gets a name no page uses (`_` and digits drawn per call), which nothing maps
     * back.
     */
    controlName?: (guest: string | null) => string;
    /**
     * The embedder's `links` (INIT_VIEW; design 02, I6): an HTML `a` whose `href`, as the guest wrote it, is one of them
     * character for character is marked. None given: no link is marked.
     */
    links?: readonly (string | null)[];
    /**
     * Filled by the renderer when given: each HTML `a` it marked, with the index of its `href` in `links`. The view keeps
     * the marks of a render it applies (inSandboxView, `linkIndex`); the guest has no way to write one.
     */
    marked?: [link: Element, index: number][];
}

/**
 * What one view's renderer keeps besides RENDER_RULES, from the element's configuration (INIT_VIEW) and what the view
 * found its policy allows:
 *   animations   false (`allowAnimations: false`): every `animation*` and `transition*` declaration, prefixed ones
 *                included, is taken out of every kept `style` attribute (VIEW_STILL_STYLE says why the stylesheet
 *                alone cannot stop an inline `!important`)
 *   autoplay     false (`allowAutoplay`, false by default): the `autoplay` attribute goes, from every element (only
 *                <video> and <audio> keep it at all), so media plays only when the user starts it
 *   stylesheets  false only when VIEW_STILL_STYLE is not in force (the host page's style-src refused it): every
 *                <style> (HTML and SVG) and every <link> with the stylesheet relation goes, so no guest stylesheet can
 *                animate what the refused sheet would have stopped
 */
export interface RenderSwitches {
    animations: boolean;
    autoplay: boolean;
    stylesheets: boolean;
}

export const RENDER_RULES: RenderRules = {
    elements: RENDER_ELEMENTS,
    removed: RENDER_REMOVED_ELEMENTS,
    attributes: RENDER_ATTRIBUTES,
    urls: RENDER_URL_ATTRIBUTES,
    forced: RENDER_FORCED_ATTRIBUTES,
    controls: RENDER_NAMED_CONTROLS,
    networkDropped: RENDER_NETWORK_DROPPED,
    // derived, not copied: the table markup-references.ts resolves in cooperative mode. Scripts never survive
    // the renderer, so <script src> names nothing here.
    references: REFERENCES.filter(([element]) => element !== 'script'),
    // the view's kinds, derived from the one table (load-kinds.ts; FR:W1, BR:ST1)
    kinds: VIEW_LOAD_KINDS,
    // derived from load-kinds.ts's LINK_REL_KINDS (BR:I1): a kept <link> has only these rel tokens
    linkRelKinds: Object.fromEntries(LINK_RELATIONS.map(rel => [rel, LINK_REL_KINDS[rel]!])),
    linkRelations: LINK_RELATIONS,
    anchorRelations: ['noopener', 'noreferrer', 'nofollow'],
    referrerElements: ['a', 'area', 'img', 'link'],
    inertHref: INERT_HREF,
    documentUrl: VIRTUAL_DOCUMENT_URL,
    virtualRoot: VIRTUAL_ROOT,
    maxElements: VIEW_MAX_ELEMENTS,
    maxDepth: VIEW_MAX_DEPTH,
    maxCharacters: VIEW_MAX_CHARACTERS,
    maxUrls: VIEW_MAX_URLS,
    directives: KIND_DIRECTIVES,
    still: { pattern: STILL_PROPERTY_PATTERN, known: STILL_PROPERTIES },
};

/**
 * The renderer (A1, A8; an allowlist, see RENDER_ELEMENTS), run by the view on a freshly parsed template fragment
 * BEFORE any of it is inserted. Stringified into the view bootstrap; self-contained. It never clones or imports a node
 * (A2): it moves the fragment's own nodes when it unwraps an element, and the caller moves the fragment into the
 * document, which never runs or even prepares a script (research 15, P6) — and there are none left anyway.
 *
 * One walk, in document order, decides each element once:
 *   1. an element outside rules.elements goes: an HTML one is unwrapped (its children take its place and are walked
 *      next), unless it is in rules.removed or is not HTML at all, which go with their subtree; a valid custom
 *      element name is kept;
 *   2. a kept <link> must have rel tokens, all in rules.linkRelations (else it goes);
 *   3. an HTML element's file reference (rules.references) that names a registered file, resolved like a browser
 *      would against rules.documentUrl, becomes the view's own blob: URL for it (`fileOf`), but only when the file's
 *      type is admitted for the kind of load the element makes (rules.kinds; a <link> by its rel tokens);
 *   4. a <link> stays only if its href is a URL the view minted;
 *   5. a <style> (HTML or SVG), which the view's encoding parsed as a `noframes` element with its marker
 *      (context.markup, style-markup.ts), keeps its child text only, with only the URLs it may keep (`keptCss`, below),
 *      and stays that `noframes` element, listed in context.sheets: the view applies its text as a constructed
 *      stylesheet. An element named style, which the encoded markup never holds, goes with its content: no <style>
 *      element is ever kept;
 *   6. every href that makes a hyperlink becomes rules.inertHref (S24): HTML <a> and <area>, SVG <a> (href and
 *      xlink:href) and any MathML element; an HTML <a> whose href, as the guest wrote it, is one of context.links
 *      character for character (a string comparison: nothing is parsed or normalised) is marked first, with its index
 *      (context.marked; design 02, I6), and an <area>, an SVG <a> and a MathML element never are;
 *   7. every attribute outside rules.attributes goes; so does a URL attribute (rules.urls) whose URL `keeps` refuses
 *      (keepsUrl: only a URL the view minted, A8, BD7:ISO-1), unless it is an http(s) URL of an origin the view's policy
 *      admits for the load the element makes (context.origins; R4:M-2) where rules.networkDropped does not forbid one (a
 *      poster); an SVG paint, clip or mask reference keeps only the references `keptCss` allows (a fragment of this
 *      document), every other one becoming `""`; a style attribute (under the encoding's name for it) never stays an
 *      attribute: its text, with only the URLs `keptCss` allows, becomes the element's CSSOM declaration (`cssText`),
 *      which no style-src governs;
 *      referrerpolicy becomes no-referrer, and is set on rules.referrerElements; rel on <a>/<area> keeps only
 *      rules.anchorRelations (A1);
 *   8. every kept HTML element gets the attributes rules.forced names for it, the guest's own value replaced, so that
 *      it is never connected without them: crossorigin="anonymous" (S74: none of its loads carries credentials), and on
 *      media no picture-in-picture or remote playback (BD7:ISO-3), on a form and its controls no autofill, and on a form
 *      no interactive validation (BD11:EMBEDDER-1) (RENDER_FORCED_ATTRIBUTES);
 *   9. per `switches` (RenderSwitches): autoplay goes; a style attribute's declaration loses its animations and
 *      transitions; <style> and stylesheet links go.
 * The insertions the encoding made (context.markup) are taken out of every text and attribute value before anything
 * reads it, so every rule above sees what the guest wrote.
 * `keeps` is keepsUrl (css-references.ts) over the view's minted URLs, for a position of markup; `keptCss` is
 * withKeptReferences over cssReferences and keepsUrl: the CSS (a stylesheet or a declaration list, or the value of the
 * property it is given) with only the URLs it may keep, each one it dropped added to the list it is given, with its kind
 * of load; the view's throws a RangeError 'VIEW_MAX_CSS_DEPTH' for a text nested past VIEW_MAX_CSS_DEPTH, which ends the
 * render before anything of it is inserted.
 * The URL attributes it keeps are counted (context.urls) against `room.urls`, what is left of VIEW_MAX_URLS: past it it
 * throws, like the element budget, a RangeError 'VIEW_MAX_URLS'. Each URL it dropped, of markup or of CSS, is reported
 * (context.refused) with the directive of its load, for the view to report as the browser would report a refusal.
 * Text is kept, each run of adjacent text joined into one node; comments and processing instructions are dropped. The
 * walk is linear in the fragment's size on every engine (R1:R1-2; see the walk below).
 * Kept elements are counted against `room` (what is left of VIEW_MAX_ELEMENTS and VIEW_MAX_DEPTH once the elements
 * outside the target and the target's own depth are accounted for): past either it throws, before anything was
 * inserted, a RangeError whose message names the limit (VIEW_MAX_ELEMENTS or VIEW_MAX_DEPTH). Returns the number of
 * elements kept.
 *
 * Every node is read and changed through the prototypes' own methods and getters, never through the node: a <form>
 * exposes its controls as named properties that override built-ins, so in `<form><input name="getAttribute">` the
 * form's getAttribute is the input. Should anything still throw, the caller inserts nothing (fail closed).
 */
export function sanitizeRender(fragment: DocumentFragment, fileOf: (path: string) => { url: string; type: string } | null, keeps: (url: string) => boolean, keptCss: (css: string, dropped: [kind: string, url: string][], property: string) => string, rules: RenderRules, switches: RenderSwitches, room?: { elements: number; depth: number; urls?: number }, given?: RenderContext): number {
    const HTML = 'http://www.w3.org/1999/xhtml';
    const SVG = 'http://www.w3.org/2000/svg';
    const MATHML = 'http://www.w3.org/1998/Math/MathML';
    const XLINK = 'http://www.w3.org/1999/xlink';
    const call = Reflect.apply;
    const E = Element.prototype;
    const N = Node.prototype;
    const getter = (proto: object, name: string) => Object.getOwnPropertyDescriptor(proto, name)!.get!;
    const localNameOf = getter(E, 'localName');
    const namespaceOf = getter(E, 'namespaceURI');
    const firstChildOf = getter(N, 'firstChild');
    // Without a context (a caller that only cleans markup), the strictest one: no origin is admitted, and the
    // still properties are the known ones.
    const context: RenderContext = given || { target: 'body', animating: rules.still.known, origins: {}, refused: [], urls: 0, loads: [] };
    // The name the view gives a control (INHERITED_CONTEXT.autofill): the view's own where given (viewControlNames, which it
    // maps back); else, for a caller that only cleans markup, one no page uses, drawn for each control.
    const drawn = '_' + String(Math.random()).slice(2) + '_';
    let draws = 0;
    const controlName = context.controlName || (() => drawn + ++draws);
    // The encoding the markup was parsed with (style-markup.ts), or null where it was parsed as it is: every text and
    // attribute value is read without its insertions, so the rules below see what the guest wrote.
    const markup = context.markup || null;
    const decoded = (text: string) => (markup ? markup.decode(text) : text);
    const has = (element: Element, name: string): boolean => call(E.hasAttribute, element, [name]);
    const written = (element: Element, name: string): string | null => call(E.getAttribute, element, [name]);
    const get = (element: Element, name: string): string | null => {
        const value = written(element, name);
        return value === null ? null : decoded(value);
    };
    // Never given the name `style` (the source scan, test/unit/inline-styles.test.ts): a style attribute is a declaration.
    const set = (element: Element, name: string, value: string) => call(E.setAttribute, element, [name, value]);
    const drop = (element: Element, name: string) => call(E.removeAttribute, element, [name]);
    // An event handler content attribute: `on` and a letter (onclick, ONLOAD, onToggle), in any namespace. No allowlist
    // names one, so it never stays; it is noted (`handler`), as a <script> is, wherever the walk meets it: on a kept
    // element as its attributes are cleaned, on a removed or unwrapped one before it goes. Any letter counts, so `one`
    // does too: a false note costs one warning, a missed one a silent surprise.
    const isHandler = (name: string) => /^on[a-z]/i.test(name);
    const own = Object.prototype.hasOwnProperty;
    const limit = room || { elements: rules.maxElements, depth: rules.maxDepth };
    const urlRoom = limit.urls === undefined ? rules.maxUrls : limit.urls;
    // lookups without a prototype: an element or attribute name is never an inherited key
    const setOf = (names: readonly string[]) => {
        const out: Record<string, true> = Object.create(null);
        for (let i = 0; i < names.length; i++) out[names[i]!] = true;
        return out;
    };
    const htmlElements = setOf(rules.elements.html);
    const svgElements = setOf(rules.elements.svg);
    const mathElements = setOf(rules.elements.mathml);
    const removedElements = setOf(rules.removed);
    const htmlAttributes = setOf(rules.attributes.html);
    const svgAttributes = setOf(rules.attributes.svg);
    const svgLinkAttributes = setOf(rules.attributes.svgLink);
    const svgLocal = setOf(rules.attributes.svgLocalReferences);
    const mathAttributes = setOf(rules.attributes.mathml);
    const namedControls = setOf(rules.controls);
    const perElement: Record<string, Record<string, true>> = Object.create(null);
    for (const name in rules.attributes.htmlElements) {
        if (call(own, rules.attributes.htmlElements, [name])) perElement[name] = setOf(rules.attributes.htmlElements[name]!);
    }
    const customReserved = setOf(['annotation-xml', 'color-profile', 'font-face', 'font-face-src', 'font-face-uri', 'font-face-format', 'font-face-name', 'missing-glyph']);
    const isCustom = (name: string) => /^[a-z][a-z0-9._-]*-[a-z0-9._-]*$/.test(name) && !customReserved[name];

    const tokens = (value: string | null) => (value || '').toLowerCase().split(/[\t\n\f\r ]+/).filter((token) => token !== '');
    // admitsAll of load-kinds.ts over the table the rules carry: every kind admits the type, and there is one
    const admitted = (kinds: string[], type: string) => {
        if (kinds.length === 0) return false;
        for (let k = 0; k < kinds.length; k++) {
            const rule = call(own, rules.kinds, [kinds[k]!]) ? rules.kinds[kinds[k]!]! : null;
            if (!rule) return false;
            let ok = rule.types.indexOf(type) >= 0;
            for (let p = 0; !ok && p < rule.prefixes.length; p++) ok = type.indexOf(rule.prefixes[p]!) === 0;
            if (!ok) return false;
        }
        return true;
    };
    // The path of the sandbox's files a reference names (a URL under the virtual root), or null.
    const virtualPath = (value: string): string | null => {
        if (/^[\u0000- ]*$/.test(value)) return null;
        let href: string;
        try {
            href = new URL(value, rules.documentUrl).href;
        } catch {
            return null;
        }
        return href.indexOf(rules.virtualRoot) === 0 ? href.slice(rules.virtualRoot.length) : null;
    };
    const resolve = (value: string, kinds: string[]): string | null => {
        const path = virtualPath(value);
        if (path === null || path.indexOf('?') >= 0 || path.indexOf('#') >= 0) return null;
        const file = fileOf(path);
        return file && admitted(kinds, file.type) ? file.url : null;
    };
    // One of RenderContext.dropped's notes, once.
    const note = (what: string) => {
        const notes = context.dropped;
        if (!notes) return;
        for (let i = 0; i < notes.length; i++) if (notes[i] === what) return;
        notes[notes.length] = what;
    };
    // The handlers of an element the walk removes or unwraps (isHandler), noted before it goes: once a render.
    const noteHandlers = (element: Element) => {
        const notes = context.dropped;
        if (!notes) return;
        for (let i = 0; i < notes.length; i++) if (notes[i] === 'handler') return;
        const names: string[] = call(E.getAttributeNames, element, []);
        for (let i = 0; i < names.length; i++) {
            if (!isHandler(names[i]!)) continue;
            note('handler');
            return;
        }
    };
    const isPair = (list: readonly (readonly string[])[], element: string, attribute: string) => {
        for (let i = 0; i < list.length; i++) {
            if (list[i]![0] === element && list[i]![1] === attribute) return true;
        }
        return false;
    };
    // Whether every engine's policy check admits an http(s) URL for a load of `kind` (R4:M-2, R5:N-3:
    // class B, a browser decision re-derived). This is a prediction of the browser's CSP source matching, and it is
    // one-sided by construction: it keeps a URL only where every engine is known to admit it, and drops everything else,
    // so where it is wrong it drops a URL some engine would have loaded (a functional loss: write URLs in the exact form
    // you list), never keeps one the browser then refuses. Nothing is bounded by it either: what the browser refuses is
    // charged where the view observes it (inSandboxView, the URL budget). A URL is kept when:
    //   - its scheme, host and port, read by the URL parser, are exactly those of an origin the policy lists for that
    //     kind (context.origins, the parsed `origins`, canonical as origin.ts makes them).
    // The policy carries no upgrade-insecure-requests, so an http: URL of a listed https: origin is refused by every engine
    // and is not kept. The forms CSP itself would also match are not relied on: an http: source matching an https: URL
    // fails for a loopback host in Chromium.
    const ruleOf = (kind: string): KindRule | null => (call(own, rules.kinds, [kind]) ? rules.kinds[kind]! : null);
    const admittedOrigins = (kind: string): readonly string[] => {
        const rule = ruleOf(kind);
        return rule && call(own, context.origins, [rule.key]) ? context.origins[rule.key]! : [];
    };
    const directiveOf = (kind: string): string => {
        const rule = ruleOf(kind);
        return rule && call(own, rules.directives, [rule.key]) ? rules.directives[rule.key]! : 'default-src';
    };
    // A URL as every engine reports a refused one: without credentials or fragment.
    const reported = (url: URL): string => {
        url.username = '';
        url.password = '';
        url.hash = '';
        return url.href;
    };
    // What a load of an origin listed for `kind` loads, for the count of distinct loads: the parsed URL without its
    // fragment; null where the URL is not absolute or names no listed origin.
    const listedLoad = (value: string, kind: string): string | null => {
        let url: URL;
        try {
            url = new URL(value);
        } catch {
            return null;
        }
        const exact = url.protocol + '//' + url.hostname + (url.port ? ':' + url.port : '');
        const origins = admittedOrigins(kind);
        for (let i = 0; i < origins.length; i++) {
            if (origins[i] !== exact) continue;
            url.hash = '';
            return url.href;
        }
        return null;
    };
    // A URL dropped, as a report names it, or as written where it does not parse.
    const droppedUrl = (value: string): string => {
        try {
            return reported(new URL(value));
        } catch {
            return value;
        }
    };
    // Whether a URL attribute keeps `value` for a load of `kind` ('' for none): `keeps` (keepsUrl, the one rule: a URL the
    // view minted), or in strict mode an http(s) URL of an origin its policy lists for the load (context.origins), which
    // `networkDropped` (RENDER_NETWORK_DROPPED) forbids. Nothing else is kept, whatever its scheme or spelling (BD7:ISO-1):
    // a relative URL, a fragment and every other scheme go. Each URL dropped is added to `refused` as a report names it;
    // each admitted origin's load to `loads`.
    const urlAllowed = (value: string, kind: string, refused: string[], loads: string[], networkDropped: boolean) => {
        if (keeps(value)) return true;
        const load = networkDropped ? null : listedLoad(value, kind);
        if (load !== null) loads[loads.length] = load;
        else refused[refused.length] = droppedUrl(value);
        return load !== null;
    };
    // srcset: every candidate's URL starts at the start or after a comma, so checking the first token after every comma
    // checks every candidate (a URL that itself holds a comma is only checked more: what follows its comma is no URL the
    // view keeps, so such a srcset goes)
    const srcsetAllowed = (value: string, kind: string, refused: string[], loads: string[]) => {
        const pieces = value.split(',');
        for (let i = 0; i < pieces.length; i++) {
            const url = pieces[i]!.replace(/^[\t\n\f\r ]+/, '').split(/[\t\n\f\r ]/)[0]!;
            if (url !== '' && !urlAllowed(url, kind, refused, loads, false)) return false;
        }
        return true;
    };
    // The kind of load a URL attribute makes (load-kinds.ts, through rules.references), or '' where it loads nothing: a
    // <source> loads only inside <picture> (srcset: an image) or <audio> and <video> (src: media), a <track> only inside
    // <audio> and <video>.
    const urlKind = (element: string, attribute: string, parent: string): string => {
        const media = parent === 'audio' || parent === 'video';
        if (element === 'source') return attribute === 'srcset' ? (parent === 'picture' ? 'image' : '') : (media ? 'media' : '');
        if (element === 'track') return media ? 'track' : '';
        if (attribute === 'srcset') return 'image';
        for (let i = 0; i < rules.references.length; i++) {
            const reference = rules.references[i]!;
            if (reference[0] === element && reference[1] === attribute) return reference[2] === 'link' ? '' : reference[2];
        }
        return '';
    };
    const attributeAllowed = (namespace: unknown, element: string, attribute: string) => {
        if (attribute.indexOf('data-') === 0 || attribute.indexOf('aria-') === 0) return true;
        if (namespace === HTML) return htmlAttributes[attribute] === true || (perElement[element] !== undefined && perElement[element]![attribute] === true);
        if (namespace === SVG) return svgAttributes[attribute] === true || (element === 'a' && svgLinkAttributes[attribute] === true);
        return namespace === MATHML && mathAttributes[attribute] === true;
    };
    // A kept style attribute (S74, class A: INHERITED_CONTEXT.cspReporting; style-markup.ts): its text, without its network
    // URLs, becomes the element's own CSSOM declaration (the `cssText` setter), never an attribute written from guest text.
    // A style attribute is an inline style that the host page's style-src checks (and Chromium and WebKit check it as they
    // parse it, in the template too); a declaration set through the CSSOM is none, on any engine (docs/research/25_cssom_styles).
    // The element carries the declaration's serialization as its `style` attribute from then on (the engine writes it), and
    // the attribute goes when the declaration is empty.
    //
    // A text that declares `all` goes whole, whatever the switches (R4:C-2): `all` expands into hundreds of longhands in
    // Firefox and WebKit (one in Chromium), and an element's declaration sets and serializes each of them, per element:
    // 10 000 elements of `all:unset` took WebKit 0.7 s to set and 0.7 s more to serialize, Firefox 0.1 s and 0.05 s, where
    // the same attributes parsed by the engine itself took a fifth of it (research 25). Whether it does is read from the text
    // as the CSS tokenizer reads names (`declaredNames`: comments, strings and escapes), and errs only toward removing.
    //
    // Without animations and transitions (switches.animations false; R4:C-2, R5:L-2, R5:N-7), what happens to the text
    // depends on the text alone, never on how an engine stores it:
    //   1. The text decides whether there is anything to read. A declaration names its property with an identifier,
    //      matched ASCII case-insensitively and spelled with literal letters or CSS escapes, and every property that sets
    //      an animation or transition longhand has "animation" or "transition" in its name (shorthands, aliases and
    //      prefixes alike: checked against each engine's whole property list in the R4:C-2 e2e test), but
    //      `all`, which takes nothing but a CSS-wide keyword (a var() in it resolves to one, or the declaration is
    //      invalid). So a text without "animation", "transition" (in any case) or a backslash declares no animation, and
    //      is applied as the guest wrote it: nothing is read back. "transform", "transparent" or
    //      "text-transform" alone never take the slower path (a test for "anim" or "trans" would send them there).
    //   2. A text that does, and has a backslash (an escape the engine's parser would read as any name), goes whole; one
    //      that declares `all` has gone already (above). Either errs only toward removing.
    //   3. Otherwise the text is applied and the element's own CSSOM declaration is read, so the engine's parser decides
    //      what it declares (case, `!important`, var() in a shorthand: every engine stores longhands, under their own names).
    //      Without `all` a declaration holds at most a few longhands per character of its text (`font` the most), so
    //      the work is linear in what the guest sent. Only the engine's animation and transition properties are read
    //      (context.animating, found once per view), each with getPropertyValue, and each that holds anything but a
    //      CSS-wide keyword is removed; one whose value only a var() decides reads '' and is removed too (removeProperty
    //      takes it, and the declaration's length says so). A CSS-wide keyword (initial, inherit, unset, revert,
    //      revert-layer) never animates: it is the property's initial value, the parent's value (every parent was
    //      cleaned, or is stopped by the still stylesheet), or a rollback to sheets the still stylesheet stops.
    //   4. What the view applies is the declaration as read here, without what was removed (the attribute goes when
    //      nothing is left).
    // The CSSOM is no CSP sink. Only the animation properties are read, because listing every property of every
    // declaration and writing it back would make `all:unset` cost hundreds of reads and a serialization of hundreds of
    // properties per element (R4:C-2): one render of 262 000 characters of `<i style="all:unset"></i>` would stall
    // WebKit 10.3 s and Firefox 2.7 s (0.35 s and 0.27 s with animations on), and then be refused for the characters its
    // expansion takes.
    // An element whose namespace has no `style` (jsdom's MathML, an engine without MathMLElement) gets nothing of it: fail
    // closed.
    const MAY_ANIMATE = /animation|transition|\\/i;
    // `all` as a property name: after the start, a `;`, whitespace or a comment, before an optional whitespace and a colon
    const ALL_PROPERTY = /(^|[^a-z0-9_-])all[\t\n\f\r ]*:/i;
    const NAME_CHARACTER = /^[a-z0-9_-]$/i;
    const HEX_ESCAPE = /^([0-9a-f]{1,6})(\r\n|[\t\n\f\r ])?/i;
    const NEWLINE = /^[\n\r\f]$/;
    // The text as the tokenizer reads names in it, in one pass: each comment and each string a space (a comment runs to
    // its "*/" or the end of the text, a string to its unescaped closing quote, a newline or the end), and each escape
    // outside them the character it stands for where that is a letter, a digit, `-` or `_`, else `x` (an escape is always
    // part of a name: never a comment, a string, a colon or a separator). So neither a comment, a quote nor an escape can
    // hide `all` from ALL_PROPERTY, or show it one.
    const slice = String.prototype.slice;
    const declaredNames = (text: string) => {
        const parts = list<string>();
        let from = 0;
        let i = 0;
        while (i < text.length) {
            const c = text[i]!;
            let end = -1;
            let read = ' ';
            if (c === '/' && text[i + 1] === '*') {
                const close = text.indexOf('*/', i + 2);
                end = close < 0 ? text.length : close + 2;
            } else if (c === '"' || c === "'") {
                end = i + 1;
                while (end < text.length && text[end] !== c && !NEWLINE.test(text[end]!)) end += text[end] === '\\' ? 2 : 1;
                end = Math.min(end + 1, text.length);
            } else if (c === '\\') {
                const hex = HEX_ESCAPE.exec(call(slice, text, [i + 1, i + 9]) as string);
                const code = hex ? parseInt(hex[1]!, 16) : -1;
                const escaped = hex ? (code < 128 ? String.fromCharCode(code) : 'x') : text[i + 1];
                end = hex ? i + 1 + hex[0].length : escaped === undefined || NEWLINE.test(escaped) ? i + 1 : i + 2;
                read = escaped !== undefined && NAME_CHARACTER.test(escaped) ? escaped : end === i + 1 ? ' ' : 'x';
            }
            if (end < 0) {
                i++;
                continue;
            }
            parts[parts.length] = call(slice, text, [from, i]) as string;
            parts[parts.length] = read;
            from = end;
            i = end;
        }
        parts[parts.length] = call(slice, text, [from]) as string;
        return call(joinList, parts, ['']) as string;
    };
    const CSS_WIDE_KEYWORDS = setOf(['initial', 'inherit', 'unset', 'revert', 'revert-layer']);
    const declaration = CSSStyleDeclaration.prototype;
    const declarationLength = getter(declaration, 'length');
    const setCssText = Object.getOwnPropertyDescriptor(declaration, 'cssText')!.set!;
    const propertyValue = declaration.getPropertyValue;
    const removeProperty = declaration.removeProperty;
    const animating = context.animating;
    const styleGetter = (proto: object | null) => {
        const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'style') : undefined;
        return descriptor && descriptor.get ? descriptor.get : null;
    };
    const g = globalThis as any;
    const styleGetters: Record<string, ((this: Element) => CSSStyleDeclaration) | null> = Object.create(null);
    styleGetters[HTML] = styleGetter(HTMLElement.prototype);
    styleGetters[SVG] = styleGetter(SVGElement.prototype);
    const MathMLElementFound = g.MathMLElement;
    styleGetters[MATHML] = styleGetter(typeof MathMLElementFound === 'function' ? MathMLElementFound.prototype : null);
    // Applies `text`, a kept style attribute's (as written, without the encoding's insertions), to `element`.
    const declare = (element: Element, namespace: unknown, text: string) => {
        const css = keptStyle(text, '');
        if (context.css) context.css[context.css.length] = css; // before the still rules (cssLoadsOf)
        const styleOf = typeof namespace === 'string' ? styleGetters[namespace] : null;
        if (!styleOf || ALL_PROPERTY.test(declaredNames(css))) return;
        const still = !switches.animations && MAY_ANIMATE.test(css);
        if (still && css.indexOf('\\') >= 0) return;
        const style = call(styleOf, element, []) as CSSStyleDeclaration;
        call(setCssText, style, [css]);
        for (let i = 0; still && i < animating.length; i++) {
            const value = String(call(propertyValue, style, [animating[i]!]));
            if (value !== '' && CSS_WIDE_KEYWORDS[value.toLowerCase()]) continue;
            call(removeProperty, style, [animating[i]!]); // nothing, when it is not declared
        }
        if (call(declarationLength, style, []) === 0) drop(element, 'style');
    };

    // CSS with only the URLs it may keep (`keptCss`: keepsUrl, the one rule, BD7:ISO-1; what it finds errs toward more):
    // a URL the view minted, and a fragment of this document in a reference property (`property`: the one `css` is the
    // value of, '' for a declaration list or a stylesheet). Every other reference becomes `""` and is reported with the
    // directive of its kind of load: an @import's style-src, a url() in @font-face font-src, any other img-src. So no
    // network URL stays either (S74, BD2:ISO-2; docs/research/21_crossorigin_loads/README.md: no attribute reaches a load
    // that CSS makes).
    const keptStyle = (css: string, property: string): string => {
        const dropped = list<[string, string]>();
        const kept = keptCss(css, dropped, property);
        for (let i = 0; i < dropped.length; i++) context.refused[context.refused.length] = [directiveOf(dropped[i]![0]), droppedUrl(dropped[i]![1])];
        return kept;
    };
    // A kept <style> (HTML or SVG) holds one text only: its child text, which is what a sheet reads, as the guest wrote it
    // and with only the URLs it may keep. Anything else in it goes (SVG parses elements into one), so no element is ever inside a
    // style, and no later text() or set() can reach a sheet but through the view's own filter (inSandboxView, `cssInto`).
    const nextSiblingOf = getter(N, 'nextSibling');
    const setTextContent = Object.getOwnPropertyDescriptor(N, 'textContent')!.set!;
    const cleanSheet = (element: Element) => {
        const parts = list<string>();
        for (let child: Node | null = call(firstChildOf, element, []); child; child = call(nextSiblingOf, child, [])) {
            const type = call(nodeTypeOf, child, []);
            if (type === 3 || type === 4) parts[parts.length] = call(dataOf, child, []);
        }
        call(setTextContent, element, [keptStyle(decoded(call(joinList, parts, ['']) as string), '')]);
    };
    // The name an element is decided by (style-markup.ts): the guest's <style>, parsed as a `noframes` with the encoding's
    // marker, is a style; the guest's own noframes, parsed under the encoding's name for it, is a noframes; and an element
    // named style, which encoded markup never holds, goes as a noframes does, with its content.
    const decidedName = (element: Element, local: string): string => {
        if (local === 'style') return 'noframes';
        if (!markup) return local;
        if (local === 'noframes') return has(element, markup.sheet) ? 'style' : local;
        return local === markup.noframes ? 'noframes' : local;
    };

    // An HTML <a> whose href is a URL of `links` (context.links; design 02, I6): marked with that URL's index. The href is
    // read as the guest wrote it and looked up as a string, character for character, with no parsing or normalising, so
    // "the same URL" has the one spelling the embedder listed (links.ts): one lookup per link, in a record without a
    // prototype, whatever the list's length.
    const listed = context.links || [];
    const listedAt: Record<string, number> = Object.create(null);
    for (let i = listed.length - 1; i >= 0; i--) if (typeof listed[i] === 'string') listedAt[listed[i]!] = i;
    const markListed = (element: Element) => {
        const href = get(element, 'href');
        if (href === null || !context.marked) return;
        const at = listedAt[href];
        if (at !== undefined) context.marked[context.marked.length] = [element, at];
    };

    const KEEP = 0, REMOVE = 1, UNWRAP = 2;
    const verdict = (namespace: unknown, name: string) => {
        if (namespace === HTML) {
            if (removedElements[name]) return REMOVE;
            if (name === 'style' && !switches.stylesheets) return REMOVE;
            return htmlElements[name] || isCustom(name) ? KEEP : UNWRAP;
        }
        if (namespace === SVG && name === 'style' && !switches.stylesheets) return REMOVE;
        if (namespace === SVG) return svgElements[name] ? KEEP : REMOVE;
        if (namespace === MATHML) return mathElements[name] ? KEEP : REMOVE;
        return REMOVE;
    };

    // Cleans a kept element; false when it must go after all (a <link> that names no minted file). `parent`: the local
    // name of the element it is appended to (a <source> loads by its parent).
    const clean = (element: Element, namespace: unknown, name: string, parent: string): boolean => {
        const html = namespace === HTML;
        let linkKinds: string[] = [];
        if (html && name === 'link') {
            const rel = tokens(get(element, 'rel'));
            for (let t = 0; t < rel.length; t++) {
                if (rules.linkRelations.indexOf(rel[t]!) < 0) return false;
                if (rel[t] === 'stylesheet' && !switches.stylesheets) return false;
                const kind = rules.linkRelKinds[rel[t]!]!;
                if (linkKinds.indexOf(kind) < 0) linkKinds.push(kind);
            }
            if (rel.length === 0) return false;
        }
        if (html) {
            for (let r = 0; r < rules.references.length; r++) {
                const [tag, attribute, kind] = rules.references[r]!;
                if (tag !== name || !has(element, attribute)) continue;
                const value = get(element, attribute) || '';
                const url = resolve(value, kind === 'link' ? linkKinds : [kind]);
                if (url) set(element, attribute, url);
                else if (virtualPath(value) !== null) note('reference'); // a file the view does not show (SVG …), or none
            }
            const href = name === 'link' ? get(element, 'href') || '' : '';
            if (name === 'link' && (href === '' || !keeps(href))) return false; // a file it names, or no <link>
        }
        if ((html || namespace === SVG) && name === 'style') cleanSheet(element);
        // a hyperlink keeps being a link, but its href is the constant, never the guest's URL (S24); an HTML <a> whose
        // href is a listed URL is marked before (markListed)
        if ((html && (name === 'a' || name === 'area')) || (namespace === SVG && name === 'a') || namespace === MATHML) {
            if (html && name === 'a') markListed(element);
            if (has(element, 'href')) set(element, 'href', rules.inertHref);
            if (namespace === SVG && call(E.hasAttributeNS, element, [XLINK, 'href'])) call(E.setAttributeNS, element, [XLINK, 'xlink:href', rules.inertHref]);
        }
        const names: string[] = call(E.getAttributeNames, element, []);
        for (let a = 0; a < names.length; a++) {
            const parsed = names[a]!;
            // the guest's style attribute, under the encoding's name for it (or its own, where nothing was encoded): never
            // kept as an attribute (declare, above)
            const isStyle = parsed === 'style' || (markup !== null && parsed === markup.attribute);
            const attribute = isStyle ? 'style' : parsed;
            const raw = written(element, parsed) || '';
            const allowed = attributeAllowed(namespace, name, attribute);
            // an SVG paint, clip or mask reference is the value of that property: only a fragment of this document stays
            const reference = allowed && namespace === SVG && svgLocal[attribute] === true;
            const value = reference ? keptStyle(decoded(raw), attribute) : decoded(raw);
            const isUrl = html && isPair(rules.urls, name, attribute);
            const kind = isUrl ? urlKind(name, attribute, parent) : '';
            const refused = list<string>();
            const loads = list<string>();
            if (isHandler(attribute)) note('handler');
            const keep = allowed
                && !(isUrl && !(attribute === 'srcset' ? srcsetAllowed(value, kind, refused, loads) : urlAllowed(value, kind, refused, loads, isPair(rules.networkDropped, name, attribute))))
                && !(attribute === 'autoplay' && !switches.autoplay);
            // a URL dropped: reported as the browser would have reported its load (a srcset's first one)
            if (refused.length > 0) context.refused[context.refused.length] = [directiveOf(kind), refused[0]!];
            if (!keep || isStyle) drop(element, parsed);
            if (!keep) continue;
            if (isStyle) {
                declare(element, namespace, value);
                continue;
            }
            if (value !== raw) set(element, parsed, value);
            if (attribute === 'referrerpolicy') set(element, attribute, 'no-referrer');
            if (!isUrl) continue;
            for (let l = 0; l < loads.length; l++) context.loads[context.loads.length] = loads[l]!;
            context.urls++;
            if (context.urls > urlRoom) throw new RangeError('VIEW_MAX_URLS');
        }
        if (rules.referrerElements.indexOf(name) >= 0) set(element, 'referrerpolicy', 'no-referrer');
        // whatever the guest wrote (its own are on no allowlist and went above), before the element is connected, on every
        // kept element the table names, with no exception: no load of the view carries a credential, and the guest's media
        // stays in its box (no picture-in-picture, no remote playback)
        for (let f = 0; html && f < rules.forced.length; f++) if (rules.forced[f]![0] === name) set(element, rules.forced[f]![1], rules.forced[f]![2]);
        // a control's name is the view's, whatever the guest wrote (its own was read above, as written): no store of the
        // browser holds anything under it, and a control the guest left nameless gets one too, so that its id keys nothing
        // (RENDER_NAMED_CONTROLS)
        if (html && namedControls[name]) set(element, 'name', controlName(written(element, 'name') || null));
        if ((name === 'a' || name === 'area') && has(element, 'rel')) {
            set(element, 'rel', tokens(get(element, 'rel')).filter((token) => rules.anchorRelations.indexOf(token) >= 0).join(' '));
        }
        return true;
    };

    // The walk (R1:R1-2: linear by construction): each parent's children are taken out from the front
    // (`drain`: removing a first child costs the same at any size in every engine), decided in document order, and the
    // kept ones appended back at the end. Removing children one by one from the middle costs time in
    // the number of siblings in Chromium and WebKit (measured: 38 000 removals among 86 000 siblings, Chromium 13 s,
    // WebKit over 3 s, on the host page's thread where the view shares it). A kept element is appended and its own
    // children walked next, one level deeper; an unwrapped element's children are walked in its place, at its depth,
    // into the same parent; a removed element is dropped with its subtree. Text between them is joined into one node
    // (the first of the run, its data set once): unwrapping or removing elements leaves runs of adjacent text, which
    // WebKit lays out in super-linear time (43 000 one-letter nodes stall its host page). Comments and processing
    // instructions are dropped: nothing in a view needs them. `depth` is an element's depth below the fragment.
    const nodeTypeOf = getter(N, 'nodeType');
    const dataOf = getter(CharacterData.prototype, 'data');
    const setData = Object.getOwnPropertyDescriptor(CharacterData.prototype, 'data')!.set!;
    const list = <T>(): T[] => Object.setPrototypeOf([], null); // read by index and length only (AR:C3)
    const joinList = Array.prototype.join;
    const drain = (parent: Node): Node[] => {
        const out = list<Node>();
        for (let child: Node | null = call(firstChildOf, parent, []); child; child = call(firstChildOf, parent, [])) {
            call(N.removeChild, parent, [child]);
            out[out.length] = child;
        }
        return out;
    };
    // One sequence of nodes being walked into `parent`. An unwrapped element's sequence shares its parent's text run.
    // `select`: its parent is an HTML select, whose options are settled when the sequence ends.
    type Run = { parent: Node; input: Node[]; index: number; depth: number; text: { first: Node | null; parts: string[] }; own: boolean; select?: boolean };
    // A select's options, selected as its markup says, once the walk has put them all back. Taking a select's options
    // out and putting them back one by one changes which are selected: Chromium and Firefox select the next option as
    // each is taken out, so the last one put back is the one shown, whatever the markup says. The select gets what HTML's
    // reset gives it: without `multiple`, the last option that has `selected`, or none (the engine then shows the first
    // one that is not disabled, where a select shows one); with it, every option that has `selected`. At most one option
    // is set without `multiple`, so the pass is linear in the options, where setting each would not be.
    const optionCount = getter(HTMLSelectElement.prototype, 'length');
    const optionAt = HTMLSelectElement.prototype.item;
    const optionSelected = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected')!;
    const settleSelect = (select: Element) => {
        const multiple = has(select, 'multiple');
        const count = call(optionCount, select, []) as number;
        let marked: Element | null = null;
        let shown: Element | null = null;
        for (let i = 0; i < count; i++) {
            const option = call(optionAt, select, [i]) as Element;
            const wanted = has(option, 'selected');
            const selected = call(optionSelected.get!, option, []) === true;
            if (multiple && selected !== wanted) call(optionSelected.set!, option, [wanted]);
            if (wanted) marked = option;
            if (selected) shown = option;
        }
        if (multiple || marked === shown) return;
        if (marked) call(optionSelected.set!, marked, [true]);
        else call(optionSelected.set!, shown, [false]);
    };
    const flushText = (run: Run) => {
        const text = run.text;
        if (!text.first) return;
        if (text.parts.length > 1) call(setData, text.first, [call(joinList, text.parts, [''])]);
        call(N.appendChild, run.parent, [text.first]);
        text.first = null;
        text.parts = list<string>();
    };
    let kept = 0;
    const runs = list<Run>();
    runs[0] = { parent: fragment, input: drain(fragment), index: 0, depth: 1, text: { first: null, parts: list<string>() }, own: true };
    while (runs.length > 0) {
        const run = runs[runs.length - 1]!;
        if (run.index >= run.input.length) {
            if (run.own) flushText(run);
            if (run.select) settleSelect(run.parent as Element);
            runs.length = runs.length - 1;
            continue;
        }
        const node = run.input[run.index]!;
        run.index++;
        const type = call(nodeTypeOf, node, []);
        if (type === 3 || type === 4) { // text, and CDATA in SVG or MathML: its text, as the guest wrote it
            const data = call(dataOf, node, []) as string;
            const text = decoded(data);
            if (text !== data) call(setData, node, [text]);
            if (!run.text.first) run.text.first = node;
            run.text.parts[run.text.parts.length] = text;
            continue;
        }
        if (type !== 1) continue; // a comment or a processing instruction: dropped
        const element = node as Element;
        const namespace = call(namespaceOf, element, []);
        const name = decidedName(element, String(call(localNameOf, element, [])));
        let decision = verdict(namespace, name);
        const parentName = run.parent === fragment ? context.target : String(call(localNameOf, run.parent as Element, []));
        if (decision !== KEEP) noteHandlers(element);
        if (decision === KEEP && !clean(element, namespace, name, parentName)) decision = REMOVE;
        if (decision === REMOVE) {
            if (name === 'script') note('script');
            continue;
        }
        if (decision === UNWRAP) {
            runs[runs.length] = { parent: run.parent, input: drain(element), index: 0, depth: run.depth, text: run.text, own: false };
            continue;
        }
        kept++;
        if (kept > limit.elements) throw new RangeError('VIEW_MAX_ELEMENTS');
        if (run.depth > limit.depth) throw new RangeError('VIEW_MAX_DEPTH');
        flushText(run);
        call(N.appendChild, run.parent, [element]);
        if (name === 'style' && context.sheets) context.sheets[context.sheets.length] = element; // the view applies its text
        runs[runs.length] = { parent: element, input: drain(element), index: 0, depth: run.depth + 1, text: { first: null, parts: list<string>() }, own: true, select: namespace === HTML && name === 'select' };
    }
    return kept;
}

/**
 * An upper bound of the loads `css` can make (S73, R5:M-3; class E-net and P): the view charges it
 * to the load budget when it applies the CSS, before the browser can start any of them (inSandboxView, `cssLoadsOf`).
 * Every CSS load is named by a function token whose name is `url` (a url token too: `url(` unquoted), `image-set`,
 * `-webkit-image-set`, `image`, `cross-fade` or `src`, or by an `@import`; each counts 1, and each `@import` counts
 * `perSheet` (VIEW_URLS_PER_SECOND), for what the sheet it imports can name, which the view cannot read when it applies
 * the CSS. An `image-set()` counts once besides the url() in it: it loads one of its images, and a string in it names
 * one too. A load the count missed is charged all the same once the platform reports it (observeLoads); the count only
 * moves the charge to before the load.
 *
 * The minimal subset of the CSS tokenizer (css-syntax-3, 4.3) this needs: a name is an identifier, matched ASCII
 * case-insensitively, and the function's `(` follows it at once. Each code point of an identifier is written in one of
 * three ways: the code point itself; a backslash and the code point, where it is no hex digit (and no newline); or a
 * backslash and 1–6 hex digits giving its value, then one optional whitespace (CR LF one), where the digits end at six
 * or before a code point that is no hex digit. So the count is of every match of a pattern that spells each code point
 * of a name in each of those ways, in either case (`spell`), followed by `(`; and of `@` then `import`, spelled alike.
 * Why that counts every token that loads, and errs only toward counting more:
 *   - the pattern is tried at every position of the text, comments, strings and the middle of other identifiers
 *     included, so it assumes no token boundary: wherever the tokenizer starts a token that loads, the pattern matches
 *     there what the tokenizer reads;
 *   - each match ends at a `(`, and a name holds none, so no match that starts before a token can end inside it: it
 *     ends before the token, or at its `(` (`-webkit-image-set(`, once), and the token is counted;
 *   - what else matches only counts more: a name in a comment or a string, inside a longer identifier (`xurl(`), a
 *     dimension (`5url(`), or after a backslash the tokenizer reads otherwise (`\\75 rl(`, an escaped backslash).
 *     Skipping comments and strings would count less, but a skip that ends one where the tokenizer does not (an
 *     escape's whitespace that is a newline, a bad url's quote) hides what follows, which errs toward counting less: not
 *     worth what it saves.
 * One native match of each pattern: linear in the text, and small next to the parse that every render does anyway
 * (the S73 e2e test). Stringified into the view bootstrap; self-contained.
 */
export function cssLoadBound(css: string, perSheet: number): number {
    // One code point of a name (lower case), in each way it can be written, either case (the pattern is /i).
    const spell = (c: string) => {
        const literal = /[a-z]/.test(c) ? c : '\\' + c; // `-`, the one code point of a name that is no letter
        const ways: string[] = [/[0-9a-f]/.test(c) ? literal : '\\\\?' + literal];
        const codes = c === c.toUpperCase() ? [c] : [c, c.toUpperCase()];
        for (let i = 0; i < codes.length; i++) {
            const hex = codes[i]!.charCodeAt(0).toString(16);
            ways.push('\\\\(?:0{' + (6 - hex.length) + '}' + hex + '|0{0,' + (5 - hex.length) + '}' + hex + '(?![0-9a-f]))(?:\\r\\n|[\\t\\n\\f\\r ])?');
        }
        return '(?:' + ways.join('|') + ')';
    };
    // a text without a backslash holds no escape: each code point is itself, and the pattern that says so is faster
    const escapes = css.indexOf('\\') >= 0;
    const name = (word: string) => (escapes ? word.split('').map(spell).join('') : word);
    const functions = new RegExp('(?:' + ['url', '-webkit-image-set', 'image-set', 'image', 'cross-fade', 'src'].map(name).join('|') + ')\\(', 'gi');
    const imports = new RegExp('@' + name('import'), 'gi');
    const loads = css.match(functions);
    const sheets = css.match(imports);
    return (loads ? loads.length : 0) + (sheets ? sheets.length : 0) * perSheet;
}

/** The view's budgets per second (ViewOptions): characters of markup, ms of its own time, loads. */
export interface ViewRates {
    /** VIEW_RENDER_CHARACTERS_PER_SECOND */
    characters: number;
    /** VIEW_APPLY_MS_PER_SECOND */
    time: number;
    /** VIEW_URLS_PER_SECOND */
    urls: number;
}

/** What bounds one operation of the view (ViewOptions has both; viewBudget's `measured`). */
export interface ViewOperationLimits {
    /** VIEW_MAX_OPERATION_MS */
    maxOperation: number;
    /** VIEW_OVERRUN_WINDOW_MS */
    overrunWindow: number;
}

/** What one measure of an operation means (viewBudget's `measured`). */
export type ViewVerdict = 'within' | 'uncounted' | 'overrun' | 'second-overrun';

/**
 * The view's budgets, as arithmetic and nothing else (R1:R1-1, R2:M-3, R4:M-2, R5:M-2, R5:M-3, S72): one token bucket per measure of ViewRates, each holding at most one second's worth, refilled at its
 * rate as time passes (`now`, ms, given by the caller: the view passes performance.now()). The view charges each bucket
 * what it measured or observed, in full, never capped: an operation of 1.5 s leaves the time budget 1.3 s in debt, which
 * it repays in 6.5 s, so the time budget bounds the view's long-run share of the thread at `time` per second (R5:M-2: a
 * debt floored at 1 s would let operations of 7.5 s run every 12.5 s). One operation's own cost is bounded by
 * the repeated-overrun rule instead (`measured`, below).
 *   charge(kind, amount, now)             takes `amount` from that bucket;
 *   prepay(loads, now)                    takes `loads` from the load bucket, before they can start, and keeps them as
 *                                         credit, at most a second's worth (`urls`); what passes it is forfeited;
 *   observed(loads, now)                  loads the platform reported that no render's URL attribute charged: each
 *                                         takes one of the credit, and those past it are charged;
 *   measured(ms, operation, now, shown)   one measure of the view's own time: charged, and its operation judged;
 *   owes(now)                             whether the time or the load budget is in debt: an operation waits until neither is;
 *   wait(characters, now)                 the ms until neither owes and the characters budget covers `characters`.
 *
 * The repeated-overrun rule (S72, the owner's decision; class P, a budget that counts a proxy). `ms`
 * is what this measure took (a flush, or the rendering update after one); `operation` the whole operation it belongs to,
 * as measured so far (the flush, plus its rendering update), or 0 when the caller has judged that operation already; and
 * `shown` false when the measure spans time in which the document was hidden. The verdict:
 *   - 'uncounted': not shown. Neither charged nor counted: a hidden document's timers are throttled (Chromium runs a
 *     background page's timers once a second), so the measure holds time in which nothing rendered;
 *   - 'within': charged; the operation took at most `maxOperation`;
 *   - 'overrun': charged in full, like any operation, so the next one waits until the debt is repaid (at least 9 s at
 *     VIEW_APPLY_MS_PER_SECOND), and remembered; the view goes on;
 *   - 'second-overrun': charged, and the last overrun's measure ended at most `overrunWindow` ms before this one's: the
 *     view ends the sandbox.
 * An overrun later than that is a first overrun again, and the window runs from it. So the rule is a function of the
 * time of the last overrun alone: any two earlier ones that did not end the sandbox were more than a window apart. Why a
 * second overrun and not the first: VIEW_OVERRUN_WINDOW_MS.
 *
 * The load budget's credit (S73, R5:M-3; class E-net and P). The view prepays the loads of the CSS
 * an operation applies (cssLoadBound), and the platform reports each of them again once its response has ended
 * (observeLoads): the credit makes that report take from what was prepaid instead of charging the load twice. It is
 * capped at one second's worth (`urls`), so an operation whose count was far above what it loaded (url( in comments,
 * an @import's allowance) cannot store up a burst of uncharged loads for later: past the cap the prepayment is
 * forfeited, and its loads, when they come, are charged like any other. A load the credit does not cover is charged
 * when it is reported. So every load is charged at least once, and none twice while the credit lasts.
 * Stringified into the view bootstrap; self-contained.
 */
export function viewBudget(rates: ViewRates, start: number, limits: ViewOperationLimits) {
    const held = { characters: rates.characters, time: rates.time, urls: rates.urls };
    let refilled = start;
    let lastOverrun: number | null = null; // where the last overrun's measure ended (`now`)
    const refill = (now: number) => {
        const seconds = now > refilled ? (now - refilled) / 1000 : 0;
        held.characters = Math.min(rates.characters, held.characters + seconds * rates.characters);
        held.time = Math.min(rates.time, held.time + seconds * rates.time);
        held.urls = Math.min(rates.urls, held.urls + seconds * rates.urls);
        if (now > refilled) refilled = now;
    };
    // ms until `owed` units are repaid at `rate` per second
    const repaid = (owed: number, rate: number) => (owed > 0 ? Math.ceil((owed / rate) * 1000) : 0);
    const charge = (kind: keyof ViewRates, amount: number, now: number) => {
        refill(now);
        held[kind] -= amount;
    };
    let credit = 0; // loads prepaid and not reported yet, at most `rates.urls`
    return {
        charge,
        prepay(loads: number, now: number) {
            charge('urls', loads, now);
            credit = Math.min(rates.urls, credit + loads);
        },
        observed(loads: number, now: number) {
            const covered = Math.min(credit, loads);
            credit -= covered;
            charge('urls', loads - covered, now);
        },
        credit(): number {
            return credit;
        },
        measured(ms: number, operation: number, now: number, shown: boolean): ViewVerdict {
            if (!shown) return 'uncounted';
            charge('time', ms, now);
            if (!(operation > limits.maxOperation)) return 'within';
            const second = lastOverrun !== null && now - lastOverrun <= limits.overrunWindow;
            if (!second) lastOverrun = now;
            return second ? 'second-overrun' : 'overrun';
        },
        owes(now: number): boolean {
            refill(now);
            return held.time < 0 || held.urls < 0;
        },
        wait(characters: number, now: number): number {
            refill(now);
            return Math.max(repaid(characters - held.characters, rates.characters), repaid(-held.time, rates.time), repaid(-held.urls, rates.urls));
        },
        held(kind: keyof ViewRates, now: number): number {
            refill(now);
            return held[kind];
        },
    };
}

/** What the view bootstrap is given, as one literal in its (constant) text. */
export interface ViewOptions {
    render: RenderRules;
    maxRender: number;
    maxTarget: number;
    /** The budgets per second (viewBudget). */
    rates: ViewRates;
    /** VIEW_MAX_OPERATION_MS */
    maxOperation: number;
    /** VIEW_OVERRUN_WINDOW_MS */
    overrunWindow: number;
    /** VIEW_MAX_DISTINCT_URLS */
    maxDistinctUrls: number;
    /** VIEW_MAX_CSS_DEPTH: the deepest nesting of a CSS text of the guest's that a parser of the view's is given. */
    maxCssDepth: number;
    violationLimit: number;
    /** VIOLATION_DIRECTIVES: the directive names counted apart; every other name shares one count (violationBucket, violation.ts). */
    violationDirectives: readonly string[];
    /** VIOLATION_MAX_STRING: the longest string of a violation report the view posts. */
    violationMaxString: number;
    /** VIEW_STYLE_PROPERTIES and VIEW_SET_STYLE_LIMITS. */
    style: { properties: readonly string[]; maxProperties: number; maxValue: number };
    /** VIEW_EVENT_TYPES, VIEW_CONTINUOUS_EVENT_TYPES, VIEW_INPUT_IN_FLIGHT and VIEW_EVENT_LIMITS. */
    events: { types: readonly string[]; continuous: readonly string[]; inFlight: number; maxString: number; maxIds: number; maxFields: number; maxTotal: number };
    /** The Trusted Types policy name the view creates where the host page enforces them (trusted-types.ts). */
    trustedTypesPolicy: string;
    /** VIEW_WRITE_TYPES: the only types the view mints a URL for from a guest write. */
    writeTypes: readonly string[];
    /**
     * The guest's error texts the view relays (GUEST_ERROR, GUEST_UNCAUGHT): longest, and most per second; and the characters
     * of the uncaught ones the view counts in any one second (UNCAUGHT_CHARACTERS_PER_SECOND), past which the sandbox ends.
     */
    guestText: { maxLength: number; perSecond: number; uncaughtCharacters: number };
    /** VIEW_STILL_STYLE: the view's stylesheet for `allowAnimations: false`. */
    stillStyle: string;
    /** VIEW_STILL_PSEUDO_ELEMENTS and VIEW_STILL_DECLARATIONS: the rules the view adds to it, where the engine supports them. */
    still: { pseudoElements: readonly string[]; declarations: string };
    /** VIEW_NAME_PREFIX_DIGITS: the digits of the prefix of the names the view gives the guest's controls (viewControlNames). */
    namePrefixDigits: number;
    /** VIEW_VALUE_KINDS: the kind of each input type in the view's value model. */
    values: { readonly [Kind in keyof typeof VIEW_VALUE_KINDS]: readonly string[] };
    /** VIEW_INSERTION_KINDS: the acts that admit each kind of insertion. */
    insertionKinds: { readonly [Kind in ViewInsertionKind]: readonly string[] };
    /** VIEW_INSERTIONS: the kind of each insertion the view can see, by `inputType` and by event type. */
    insertions: { readonly inputTypes: Readonly<Record<string, ViewInsertionKind>>; readonly events: Readonly<Record<string, ViewInsertionKind>> };
    /** VIEW_LINK_CLICK_STOPS: the elements a click inside a marked link is for instead of the link. */
    linkStops: readonly string[];
    /** VIEW_REVEAL_EVENTS, VIEW_FOCUS_KEYS and VIEW_REVEAL_SLACK_PX: the view's reveal check (INHERITED_CONTEXT.scrollPosition). */
    reveal: { events: readonly string[]; focusKeys: { readonly anywhere: readonly string[]; readonly radio: readonly string[] }; slack: number };
    /** WRAPPER_STYLE (frame-documents.ts): the wrapper's sizing sheet, whose text the view tries under the policies it inherits. */
    wrapperStyle: string;
    /** VERSION_ATTRIBUTE (document-digest.ts): the attribute of the view document's root element that states its version. */
    versionAttribute: string;
    /**
     * The start-up gates (startup-gates.ts, STARTUP_GATES): the view's own per mode, and every gate of the worker's, whose
     * verdicts the view hands on.
     */
    gates: { view: { sealed: readonly GateName[]; strict: readonly GateName[] }; worker: readonly GateName[]; violations: Readonly<Record<string, string>> };
    /**
     * The policy check of the served file (policy-check.ts, POLICY_CANARIES and POLICY_FINDINGS): the attribute the file
     * states its `<meta>`'s text in, the refused canaries with their URLs, the admitted ones, the findings by disposition,
     * and the canaries' fixed values.
     */
    policy: PolicyCheckOptions;
    /** The start-up gates' fixed canaries (startup-gates.ts, GATE_CANARIES): the image, the stylesheet, the base URL and the cookie's name. */
    gateImage: string;
    gateStyle: string;
    gateBase: string;
    gateCookie: string;
    /** Sealed mode's passes over the app's files (view-passes.ts): the constants viewFilesPlan is given. */
    appFiles: ViewFileRules;
    /** BUILD_FINDINGS (build-findings.ts): the names of the worker's findings, which the view hands on, and its own. */
    findings: { worker: readonly string[]; view: readonly string[] };
    /**
     * Sealed mode's entry scan as a function of the entry's text (entry-imports.ts, entryHoldsNoImport, with its scan),
     * for the worker the view starts where the entry did not start: given the text the view joined into the worker's
     * source (view-passes.ts, workerSource; BD8:TST-1).
     */
    entryScan: string;
    /** AUTO_RESIZE_POINTER_QUIET_MS (auto-resize.ts): how long a height stays held after a press that began in the view ended. */
    pointerQuietMs: number;
}

/**
 * The view's bootstrap: the only script the view document has, and the only one its policy admits (by
 * hash). Stringified with its arguments into one constant text per page (viewBootstrapText). Self-contained.
 *
 * Before INIT_VIEW it only listens: violation reports wait in a bounded outbox, and link clicks and form
 * submissions have their default cancelled from the start. It accepts exactly one INIT_VIEW, from the host
 * page (event.source === parent.parent), in a capture listener that stops the event there; any other
 * message is ignored. A copy of this text that ever ran a second time in the same document would return
 * at once (the run counter), and a copy elsewhere would never receive INIT_VIEW (research 15, P1).
 *
 * It speaks first (design 03, "The start-up order"): once its listener is in place it runs its start-up gates
 * (startup-gates.ts) and posts one message to its parent's parent, VIEW_ANNOUNCE: the version its document states
 * (VERSION_ATTRIBUTE, null in strict mode's srcdoc view, which states none) and each gate's verdict, nothing else. The
 * host page reads them in the handler that tests the source, and posts INIT_VIEW, in that step, only to the window that
 * announced itself from the first frame of the element's frame, and only when they are its own (host.ts,
 * _onViewAnnouncement; startup-verdicts.ts).
 */
export function inSandboxView(installFiles: typeof inSandboxFiles, sanitize: typeof sanitizeRender, makeBudget: typeof viewBudget, countLoads: typeof cssLoadBound, scanCss: typeof cssReferences, keepCss: typeof withKeptReferences, keepsUrlRule: typeof keepsUrl, options: ViewOptions, makeOutbox: typeof viewInputOutbox, styleProperty: typeof isStyleProperty, encodeStyles: typeof styleMarkup, controlNames: typeof viewControlNames, planFiles: typeof viewFilesPlan, joinWorkerSource: typeof workerSource) {
    const g = globalThis as any;
    const runs = (g.__sandboxViewRuns || 0) + 1;
    g.__sandboxViewRuns = runs;
    if (runs > 1) return;
    const budget = makeBudget(options.rates, performance.now(), options); // the view's budgets (viewBudget; the flush, below)

    // DOM access through the prototypes' own methods and getters, captured now, before any rendered markup
    // exists: Document and HTMLFormElement expose named elements as properties that override built-ins
    // (`<img name="body">` is document.body, `<form><input name="hasAttribute">` is form.hasAttribute), so
    // reading through the instance would let rendered markup change what this script sees. No guest script
    // runs here, so the prototypes themselves are the browser's.
    const call = Reflect.apply;
    const getter = (proto: object, name: string) => Object.getOwnPropertyDescriptor(proto, name)!.get!;
    const nodeTypeOf = getter(Node.prototype, 'nodeType');
    const parentOf = getter(Node.prototype, 'parentNode');
    const localNameOf = getter(Element.prototype, 'localName');
    const namespaceOfElement = getter(Element.prototype, 'namespaceURI');
    const idOf = getter(Element.prototype, 'id');
    const bodyOf = getter(Document.prototype, 'body');
    const rootOf = getter(Document.prototype, 'documentElement');
    const E = Element.prototype;
    const D = Document.prototype;
    const containsNode = Node.prototype.contains;
    const lengthOf = getter(HTMLCollection.prototype, 'length');
    // The names the view gives the guest's controls, and the guest's each stands for (viewControlNames, INHERITED_CONTEXT.autofill):
    // a prefix of decimal digits drawn now, the view's own.
    const prefixDigits = crypto.getRandomValues(new Uint8Array(options.namePrefixDigits));
    let prefix = '';
    for (let i = 0; i < prefixDigits.length; i++) prefix += String(prefixDigits[i]! % 10);
    const names = controlNames(prefix);

    let viewPort: MessagePort | null = null;
    let renderPort: MessagePort | null = null;
    let initialised = false;
    const outbox: unknown[] = [];
    // The one cut of the strings the view posts that the guest can choose (a violation report's, a guest error text): a
    // string longer than `most` is cut to it; anything else is returned as it is, for the receiver to validate.
    const cutText = (value: unknown, most: number): unknown => (typeof value === 'string' && value.length > most ? value.slice(0, most) : value);
    const toHost = (frame: unknown) => {
        if (viewPort) viewPort.postMessage(frame);
        else if (outbox.length < options.violationLimit) outbox.push(frame);
    };

    // The view document's own CSP violations (G6): complete and unforgeable, since no guest code runs in this
    // document and the host labels whatever arrives on the view port as source 'view'. Capped per directive
    // (VIOLATION_EVENT_LIMIT each; the host keeps the same buckets, AR:C4): the view's reports include
    // refusals of the guest's own rendered markup, so one shared cap would let a guest that rendered 100 refused
    // images hide a later script-src-attr report. The directive is the browser's, so the buckets are the
    // browser's directive names, the ones of options.violationDirectives (VIOLATION_DIRECTIVES, which the host counts by
    // too: violationBucket, violation.ts) and one more bucket for every other name (BD3:LIM-3).
    // The renderer's own refusals go through the same counts (R4:M-2): a URL the view's policy refuses is
    // dropped before insertion, so the browser never processes it, and reported here as the browser would report it (its
    // directive, and the URL without credentials or fragment), within the same per-directive cap.
    // Its strings are cut before they are posted (S61; class E-cpu, "cut before posting"), at
    // options.violationMaxString, the length the host keeps (violation.ts, which cuts them again on receipt): a refused
    // URL of the guest's markup or CSS is the guest's to choose, up to what one render holds, and every engine reports an
    // https URL whole, so a render of one 100 000-character image URL would cross whole to the host page
    // (test/e2e/violation-strings.spec.ts). The bucket is the cut directive's, so it is bounded as well.
    const violationCounts = new Map<string, number>();
    const reportViolation = (directive: unknown, blockedURI: unknown, sourceFile?: unknown, lineNumber?: unknown, columnNumber?: unknown) => {
        const name = String(cutText(directive, options.violationMaxString));
        const bucket = options.violationDirectives.indexOf(name) >= 0 ? name : '';
        const count = violationCounts.get(bucket) || 0;
        if (count >= options.violationLimit) return;
        violationCounts.set(bucket, count + 1);
        toHost({ type: 'VIOLATION', directive: name, blockedURI: cutText(blockedURI, options.violationMaxString), sourceFile: cutText(sourceFile, options.violationMaxString), lineNumber, columnNumber });
    };
    // Each one is charged to the load budget too (R5:M-3; VIEW_URLS_PER_SECOND): what the browser did to
    // refuse a load, whatever named it (CSS too), unless it is a URL a render kept, which was charged when it was
    // rendered (the renderer expected the browser to admit it). WebKit reports some refusals twice: each report is
    // work, and each is charged. Like a load the platform reports (observeLoads), it takes from the credit of the CSS
    // the view prepaid first (S73; viewBudget), and is charged once that is spent.
    // Each field is read once (the view runs no guest code, so its getters are the platform's).
    // The violations the start-up gates' own canaries raise (startup-gates.ts, `raises`), taken here, neither reported
    // nor charged. The gates fill the lists before they provoke anything. Until INIT_VIEW nothing of the guest's exists in
    // this document, so every violation of a gate's directive is the library's (an engine may raise two for one canary:
    // Chromium's <base>); after it, one of each directive not yet taken still is, as its event can come late.
    const gateDirectives: string[] = [];
    const gateViolations: string[] = [];
    const takenByGate = (directive: string): boolean => {
        for (let i = 0; !initialised && i < gateDirectives.length; i++) {
            if (directive.indexOf(gateDirectives[i]!) !== 0) continue;
            const left = gateViolations.indexOf(gateDirectives[i]!);
            if (left !== -1) gateViolations.splice(left, 1);
            return true;
        }
        for (let i = 0; i < gateViolations.length; i++) {
            if (directive.indexOf(gateViolations[i]!) !== 0) continue;
            gateViolations.splice(i, 1);
            return true;
        }
        return false;
    };
    // The served file states its version and its <meta>'s text on this document's root element (VERSION_ATTRIBUTE,
    // POLICY_ATTRIBUTE); strict mode's srcdoc view states neither. No rendered markup exists yet, so the root is the
    // browser's. A document that states a version is the served file (sealed mode), where the policy check runs.
    const rootElement = call(rootOf, document, []);
    const version = call(E.getAttribute, rootElement, [options.versionAttribute]);
    const sealed = version !== null;
    // A policy's text as the check compares it: its directives, each with its words separated by one space.
    const policyWords = (text: unknown): string => {
        const directives = String(text).split(';');
        const kept: string[] = [];
        for (let i = 0; i < directives.length; i++) {
            const words = directives[i]!.trim().split(/\s+/).join(' ');
            if (words !== '') kept.push(words);
        }
        return kept.join('; ');
    };
    const filePolicy = sealed ? policyWords(call(E.getAttribute, rootElement, [options.policy.attribute])) : '';
    // The policy check (policy-check.ts; design 03, "What the policy check provokes"; I18): what it found of policies that
    // are not the file's own, by disposition, whenever their events came. `onPolicyFound` is the check's while it runs;
    // once the view has announced itself a finding goes on the view port (VIEW_POLICY), once, and before the port exists
    // INIT_VIEW posts it first and goes no further.
    const foundPolicies: Record<string, boolean> = { enforce: false, report: false };
    let onPolicyFound: (() => void) | null = null;
    let policyAnnounced = false;
    // The verdicts by POLICY_FINDINGS' names: true where no policy of that kind was found.
    const policyVerdicts = (): Record<string, boolean> => {
        const out: Record<string, boolean> = {};
        for (let i = 0; i < options.policy.findings.length; i++) {
            const finding = options.policy.findings[i]!;
            out[finding[0]] = foundPolicies[finding[1]] !== true;
        }
        return out;
    };
    const policyFound = (disposition: unknown) => {
        const kind = disposition === 'report' ? 'report' : 'enforce';
        if (foundPolicies[kind]) return;
        foundPolicies[kind] = true;
        if (onPolicyFound !== null) onPolicyFound();
        if (policyAnnounced && viewPort) viewPort.postMessage({ type: 'VIEW_POLICY', policy: policyVerdicts() });
    };
    // The refused canaries the check has seen raise the file's own violation, by load; the host that names each canary
    // (one per load and scheme), and the load it names.
    const canaryHosts = new Map<string, string>();
    for (let i = 0; i < options.policy.refused.length; i++) {
        const canary = options.policy.refused[i]!;
        for (let j = 0; j < canary.urls.length; j++) canaryHosts.set(canary.urls[j]!.host, canary.load);
    }
    const seenLoads = new Set<string>();
    let onCanarySeen: (() => void) | null = null;
    // The refused network canary a URL names, by its host, or null.
    const canaryAt = (url: string): string | null => {
        let host = '';
        try {
            host = new URL(url).hostname;
        } catch {
            // `inline`, `eval`, a scheme alone: no host
        }
        const load = canaryHosts.get(host);
        return load === undefined ? null : load;
    };
    // The refused load a violation names: by the host of its blocked URL, or the data: worker by its directive and scheme.
    const canaryOf = (directive: string, blockedURI: string): string | null => {
        const load = canaryAt(blockedURI);
        if (load !== null) return load;
        return directive.indexOf('worker-src') === 0 && blockedURI.split(':')[0] === 'data' ? 'dataWorker' : null;
    };
    // Whether a violation of the file's own policy is the library's canaries', in sealed mode: until INIT_VIEW nothing of
    // the guest's exists in this document, so every one is (and the check counts the refused canaries'); after it, a
    // refused network canary's late one is, known by its host, and a gate's (takenByGate).
    const takenByCheck = (directive: string, blockedURI: string): boolean => {
        const load = canaryOf(directive, blockedURI);
        if (initialised) return load !== null && load !== 'dataWorker';
        takenByGate(directive);
        if (load === null || seenLoads.has(load)) return true;
        seenLoads.add(load);
        if (onCanarySeen !== null) onCanarySeen();
        return true;
    };
    addEventListener('securitypolicyviolation', (event: any) => {
        if (!event.isTrusted) return;
        const directive = String(event.effectiveDirective || event.violatedDirective);
        const blockedURI = String(event.blockedURI);
        if (sealed) {
            // another policy's, by its text or its disposition: the check's finding, never a report of the guest's
            const disposition = event.disposition;
            if (disposition === 'report' || policyWords(event.originalPolicy) !== filePolicy) {
                policyFound(disposition);
                return;
            }
            if (takenByCheck(directive, blockedURI)) return;
        }
        if (takenByGate(directive)) return;
        if (!renderedLoads.has(blockedURI)) budget.observed(1, performance.now());
        reportViolation(directive, blockedURI, event.sourceFile, event.lineNumber, event.columnNumber);
    }, true);

    // The directive of a kind of load (options.render.kinds and directives), as the renderer reports its refusals.
    const directiveOfKind = (kind: string): string => {
        const rule = Object.prototype.hasOwnProperty.call(options.render.kinds, kind) ? options.render.kinds[kind]! : null;
        return rule && Object.prototype.hasOwnProperty.call(options.render.directives, rule.key) ? options.render.directives[rule.key]! : 'default-src';
    };
    // A URL as a report names it: without credentials or fragment, or as written where it does not parse.
    const reportedUrl = (value: string): string => {
        try {
            const url = new URL(value);
            url.username = '';
            url.password = '';
            url.hash = '';
            return url.href;
        } catch {
            return value;
        }
    };

    // A load the view kept that fails (S74, BD2:ISO-2; docs/research/21_crossorigin_loads/README.md). Every element load is a CORS request without credentials
    // (RENDER_CROSSORIGIN_ELEMENTS), so a listed origin that sends no Access-Control-Allow-Origin fails it, as a missing or
    // undecodable file does: the page cannot tell which, and the browser fires `error` and reports nothing. Each is
    // reported as a violation of its load's directive, with the URL that failed (an image's current source, a media
    // element's, a <source>'s or a <track>'s src; without credentials or fragment), within the same per-directive cap.
    // Only an http(s) URL counts: the view's own files are blob: URLs. Charged nothing: its URL attribute was charged when
    // it was rendered.
    const FAILED_LOAD_KINDS: Record<string, string> = { img: 'image', video: 'media', audio: 'media', source: 'media', track: 'track' };
    const currentSrcOf = (constructor: unknown) => {
        const descriptor = typeof constructor === 'function' ? Object.getOwnPropertyDescriptor(constructor.prototype, 'currentSrc') : undefined;
        return descriptor && descriptor.get ? descriptor.get as (this: Element) => string : undefined;
    };
    const mediaCurrentSrc = currentSrcOf(g.HTMLMediaElement);
    const currentSourceOf: Record<string, ((this: Element) => string) | undefined> = { img: currentSrcOf(g.HTMLImageElement), video: mediaCurrentSrc, audio: mediaCurrentSrc };
    addEventListener('error', (event: Event) => {
        if (!event.isTrusted) return;
        const target = event.target;
        if (!(target instanceof Element) || call(namespaceOfElement, target, []) !== 'http://www.w3.org/1999/xhtml') return;
        const name = String(call(localNameOf, target, []));
        if (!Object.prototype.hasOwnProperty.call(FAILED_LOAD_KINDS, name)) return;
        const current = Object.prototype.hasOwnProperty.call(currentSourceOf, name) ? currentSourceOf[name] : undefined;
        const url = String((current ? call(current, target, []) : '') || call(E.getAttribute, target, ['src']) || '');
        if (!/^https?:/i.test(url)) return;
        if (canaryAt(url) !== null) return; // a refused canary of the policy check's, the library's own (policy-check.ts)
        reportViolation(directiveOfKind(FAILED_LOAD_KINDS[name]!), reportedUrl(url));
    }, true);

    // No navigation from rendered markup (G4, A5): the default of every click or auxclick on or inside a link
    // (HTML and SVG <a>, <area>, anything with an href) and of every submit is cancelled. Fragment links are
    // no exception: the view inherits the wrapper's about:blank base, so "#x" names about:blank#x, a navigation.
    const XLINK = 'http://www.w3.org/1999/xlink';
    const isLink = (element: Element) => {
        const name = call(localNameOf, element, []);
        return name === 'a' || name === 'area' || call(E.hasAttribute, element, ['href']) || call(E.hasAttributeNS, element, [XLINK, 'href']);
    };
    const insideLink = (node: any) => {
        for (let n = node; n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) if (isLink(n)) return true;
        return false;
    };
    const cancelLink = (event: Event) => {
        let link = true; // anything unexpected cancels: fail closed
        try {
            link = insideLink(event.target);
        } catch {}
        if (link) event.preventDefault();
    };
    addEventListener('click', cancelLink, true);
    addEventListener('auxclick', cancelLink, true);
    addEventListener('submit', (event: Event) => event.preventDefault(), true);

    // The click is the request (`links`; design 02, I6). The renderer marks an HTML <a> whose href was a listed URL, and
    // the view keeps each mark here, by element, for the renders it applies (`apply`): no attribute holds it, so nothing
    // the guest renders can forge one, and a later render of the same href is a new element with a mark of its own. On a
    // trusted `click`, the user's (a pointer's, or Enter on a focused link: the platform's click, isTrusted, which no
    // `click()` or dispatched event is), the nearest link of its target, up from the target, is the link clicked: when
    // it is marked, and no element of options.linkStops (a form control, a label, a summary) comes first, the view sends
    // the host page that link's index, and nothing else (VIEW_LINK). An `auxclick` (the middle button) sends nothing;
    // the click's default is cancelled above all the same, so the view navigates nowhere. The guest's worker has no
    // message that asks for a link.
    const linkIndex = new WeakMap<Element, number>();
    const requestedLink = (node: any): number => {
        for (let n = node; n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            if (call(namespaceOfElement, n, []) === 'http://www.w3.org/1999/xhtml' && options.linkStops.indexOf(call(localNameOf, n, [])) >= 0) return -1;
            if (!isLink(n)) continue;
            const index = linkIndex.get(n);
            return index === undefined ? -1 : index;
        }
        return -1;
    };
    // One user action is one request, whatever the engine counts as an activation (docs/design/REVIEW-3.md, finding 1):
    // Firefox raises a trusted click on the focused link for every auto-repeated keydown of a held Enter, and allows each
    // its tab, and the app can move the focus among its marked links between repeats. So while a key is held, no click
    // is a request: `keyHeld` is set by a trusted keydown that is a repeat (`repeat`, set by the platform on a
    // trusted event; the view runs no guest code), and cleared by a trusted keyup, by a trusted keydown
    // that is a new press, and when the view's window loses focus (its keyup then goes elsewhere). The first press of
    // a key is one click, and its repeats are none, whatever link has the focus by then; a pointer's click while another
    // key repeats is none either, and the next one after its keyup is a request again.
    let keyHeld = false;
    addEventListener('keydown', (event: Event) => {
        if (!event.isTrusted) return;
        keyHeld = (event as KeyboardEvent).repeat === true;
    }, true);
    addEventListener('keyup', (event: Event) => {
        if (event.isTrusted) keyHeld = false;
    }, true);
    addEventListener('blur', (event: Event) => {
        if (event.isTrusted) keyHeld = false; // not in capture: the window's own blur, not an element's
    });
    addEventListener('click', (event: Event) => {
        if (!event.isTrusted || keyHeld) return;
        let index = -1;
        try {
            index = requestedLink(event.target);
        } catch {}
        if (index >= 0) toHost({ type: 'VIEW_LINK', index });
    }, true);

    // Events for the worker's sandboxView.on() handlers: only the types it subscribed to (VIEW_LISTEN), only
    // trusted ones (no guest code runs here, but the rule is stated, not assumed) and the click of the view's own
    // activation of a label, which stands for the browser's (`relaying`), capture-delegated on the
    // window. The detail describes the target and its ancestors' ids, the key, the form's fields — never a
    // URL: no href, src or action is read. Every string is clamped, and all the strings of one frame together share
    // one budget (BR:ST3): a detail cut anywhere carries `truncated: true`. Link and submit defaults are
    // cancelled above whether or not anyone listens.
    // Pointer input (research 23): numbers and constants only, never a string of the guest's. Coordinates are clamped to
    // the view's box: a press that began in the view goes on delivering moves over the host page until it is released,
    // in every engine, with or without capture, so a move outside the box is forwarded only while a press that began
    // here is held (a button down), and clamped to the edge, with the modifier keys held (as any iframe's document gets
    // them with those moves); no keystroke, coordinate or element of the host page's reaches the view. No tilt, twist,
    // contact size, coalesced or predicted point lists, and no relatedTarget (focusin and focusout say which of the
    // view's elements gained or lost focus, never where it went or came from; a focusout with no focusin after it says
    // that focus left the view, as a window's blur does to any iframe; BD4:NEW-1).
    // Flow control: discrete events are posted at once, as they are raised (the user's, and the guest's focus moves);
    // continuous ones
    // (VIEW_CONTINUOUS_EVENT_TYPES) wait in the input outbox (viewInputOutbox), coalesced, and go at most once per
    // animation frame (a timer stands in where frames are throttled, as for the flush), while no frame is
    // unacknowledged (VIEW_INPUT_IN_FLIGHT: the worker's prelude answers each VIEW_EVENT with VIEW_EVENT_ACK) and the time
    // budget is not in debt. The event path's own time (reading the events, building the details) is measured and
    // charged to the time budget (VIEW_APPLY_MS_PER_SECOND), like the operations.
    // The view's value model (INHERITED_CONTEXT.autofill, research 29): the guest receives from a control only what the user
    // entered into that control. A browser's autofill writes the user's saved data into fields, and Chromium 159 fills
    // every field of a form after one choice in one of them, those the user never saw included, each with trusted
    // `keydown`, `input`, `change` and `keyup` events (plain `Event`s); Firefox 159 fills with trusted `input` events
    // (`insertReplacementText`); a password manager's extension sets values from script. So the view keeps, per control,
    // the state it accepted (`accepted`), and a control's state changes only:
    //   - by the guest: a render, a text() or a set() (each flush that applies one accepts the state it leaves in the
    //     controls it can change, having undone anything else there first: acceptOperations);
    //   - by a form's reset (the guest's own defaults);
    //   - by the user, in a trusted `input` or `change` event of that control, of an insertion the view admits
    //     (`insertionAdmitted`, below), as its kind says (VIEW_VALUE_KINDS, `entered`; the user's control, `userControl`,
    //     is the one their latest primary press, key, composition, context menu or drop of the view's own drag was on): a
    //     text field when it is focused and the user's control (on all three engines, measured: typing,
    //     deleting, cutting, pasting, undoing and redoing, IME composition and a drop of text, which has focused the field
    //     by its `input`; every field Chromium fills besides the one the user chose from is neither); a chosen control
    //     when it is the user's control by a pointer, or focused (a range's `input` comes before its focus, and Safari
    //     focuses no select on a click); a checkbox or radio by the trusted click on it, or by the view's relay of the
    //     user's trusted click on its label (`clicking`, `relaying`: WebKit and Safari do not focus one on a click, and a
    //     script's click(), whose own event is untrusted, raises trusted `input` and `change` events on every engine); a
    //     fixed one never.
    // A file input's value is set only by the user's choice (script can only clear it): it is not modelled. Anything
    // else that differs from the accepted state (a field filled while not focused, a value set by script with or without
    // its own events, a fill that raised no event) is undone where it is seen: in the `input` or `change` event it
    // raised, before a user's edit applies (the press, key, composition, drop or `beforeinput` before it), and at every
    // read of a value the view forwards (`reconcile`: describe() and a submit's fields), the one chokepoint.
    // One suggestion the user picks for the field they are in is the user entering one value: it passes, as typing does.
    // An event that announced a change the view undid is no event to the guest either (`notTheUsers`, read by forward):
    // which fields a fill reached, each with an empty value, is what the user's saved data holds (an address with a phone,
    // a second line, an organization), one bit a field, off-screen fields included (research 29, "Measured in the served
    // document").
    // What enters a control at all is the user's own act in the view (VIEW_INSERTIONS; INHERITED_CONTEXT.insertion): the
    // browser also inserts what is not the view's, Linux's PRIMARY selection on a middle press (BD10:EMBEDDER-1, Chromium
    // and Firefox) and the data of a drag the user started on the host page (BD10:EMBEDDER-2, Firefox; Chromium's external
    // drags too), each with a trusted `paste` or `drop`, `beforeinput` and `input` on the control under the pointer. So
    // every insertion has a kind, and a kind the user's latest act in the view does not admit is cancelled, in capture,
    // before the browser applies it: its `paste`, `dragenter`, `dragover` (with no drop effect) or `drop`, and its
    // `beforeinput`; an `inputType` that is not listed is cancelled too. An `input` past a `beforeinput` the engine gave
    // as not cancelable is held to the same list, and undone.
    const VALUE_TEXT = 1, VALUE_CHOSEN = 2, VALUE_CHECKED = 3, VALUE_FIXED = 4;
    // the kind of each input type (VIEW_VALUE_KINDS); one the engine does not know reads as `text`
    const INPUT_KINDS: Record<string, number> = Object.create(null);
    const kinds: [readonly string[], number][] = [[options.values.text, VALUE_TEXT], [options.values.chosen, VALUE_CHOSEN], [options.values.checked, VALUE_CHECKED], [options.values.fixed, VALUE_FIXED], [options.values.unmodelled, 0]];
    for (let k = 0; k < kinds.length; k++) for (let t = 0; t < kinds[k]![0].length; t++) INPUT_KINDS[kinds[k]![0][t]!] = kinds[k]![1];
    const accessor = (proto: object, name: string) => Object.getOwnPropertyDescriptor(proto, name)!;
    const INPUT = HTMLInputElement.prototype, TEXTAREA = HTMLTextAreaElement.prototype, SELECT = HTMLSelectElement.prototype;
    const inputValueOf = accessor(INPUT, 'value'), inputCheckedOf = accessor(INPUT, 'checked'), inputTypeOf = accessor(INPUT, 'type').get!;
    const inputDefaultValue = accessor(INPUT, 'defaultValue').get!, inputDefaultChecked = accessor(INPUT, 'defaultChecked').get!;
    const inputFormOf = accessor(INPUT, 'form').get!;
    const textareaValueOf = accessor(TEXTAREA, 'value'), textareaDefaultValue = accessor(TEXTAREA, 'defaultValue').get!;
    const buttonValueOf = accessor(HTMLButtonElement.prototype, 'value');
    const selectLength = accessor(SELECT, 'length').get!, selectItem = SELECT.item;
    const optionSelected = accessor(HTMLOptionElement.prototype, 'selected'), optionDefaultSelected = accessor(HTMLOptionElement.prototype, 'defaultSelected').get!;
    const formOwners: Record<string, () => unknown> = { input: inputFormOf, textarea: accessor(TEXTAREA, 'form').get!, select: accessor(SELECT, 'form').get!, button: accessor(HTMLButtonElement.prototype, 'form').get! };
    const labelControl = accessor(HTMLLabelElement.prototype, 'control').get!;
    const activeElementOf = accessor(D, 'activeElement').get!;
    const selectAll = D.querySelectorAll;
    const listLength = accessor(NodeList.prototype, 'length').get!, nodeListItem = NodeList.prototype.item;
    const KeyboardEventFound = g.KeyboardEvent;
    const HTML = 'http://www.w3.org/1999/xhtml';
    type ValueState = string | boolean | Element[];
    const accepted = new WeakMap<Element, ValueState>();
    // The kind of a control (0: not one the model holds).
    const kindOf = (node: unknown): number => {
        if (!(node instanceof Element) || call(namespaceOfElement, node, []) !== HTML) return 0;
        const name = call(localNameOf, node, []);
        if (name === 'textarea') return VALUE_TEXT;
        if (name === 'select') return VALUE_CHOSEN;
        if (name === 'button') return VALUE_FIXED;
        if (name !== 'input') return 0;
        const kind = INPUT_KINDS[String(call(inputTypeOf, node, []))];
        return kind === undefined ? VALUE_TEXT : kind;
    };
    const isSelect = (element: Element) => call(localNameOf, element, []) === 'select';
    const optionsOf = (select: Element): Element[] => {
        const out: Element[] = [];
        const length = call(selectLength, select, []) as number;
        for (let i = 0; i < length; i++) out.push(call(selectItem, select, [i]) as Element);
        return out;
    };
    // What a control holds: its value, its checkedness, or a select's selected options.
    const stateOf = (element: Element, kind: number): ValueState => {
        if (kind === VALUE_CHECKED) return call(inputCheckedOf.get!, element, []) === true;
        if (isSelect(element)) {
            const selected: Element[] = [];
            const all = optionsOf(element);
            for (let i = 0; i < all.length; i++) if (call(optionSelected.get!, all[i], []) === true) selected.push(all[i]!);
            return selected;
        }
        const name = call(localNameOf, element, []);
        const value = name === 'textarea' ? textareaValueOf : name === 'button' ? buttonValueOf : inputValueOf;
        return String(call(value.get!, element, []));
    };
    const sameState = (a: ValueState, b: ValueState) => {
        if (typeof a !== 'object' || typeof b !== 'object') return a === b;
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
    };
    const setState = (element: Element, kind: number, state: ValueState) => {
        if (kind === VALUE_CHECKED) {
            call(inputCheckedOf.set!, element, [state === true]);
            return;
        }
        if (isSelect(element)) {
            const all = optionsOf(element);
            const chosen = state as Element[];
            for (let i = 0; i < all.length; i++) call(optionSelected.set!, all[i], [chosen.indexOf(all[i]!) >= 0]);
            return;
        }
        const name = call(localNameOf, element, []);
        const value = name === 'textarea' ? textareaValueOf : name === 'button' ? buttonValueOf : inputValueOf;
        call(value.set!, element, [state as string]);
    };
    // The state a form's reset gives a control: the guest's own defaults.
    const resetState = (element: Element, kind: number) => {
        const name = call(localNameOf, element, []);
        if (kind === VALUE_FIXED) return;
        if (kind === VALUE_CHECKED) call(inputCheckedOf.set!, element, [call(inputDefaultChecked, element, [])]);
        else if (name === 'select') {
            const all = optionsOf(element);
            for (let i = 0; i < all.length; i++) call(optionSelected.set!, all[i], [call(optionDefaultSelected, all[i], [])]);
        } else if (name === 'textarea') call(textareaValueOf.set!, element, [call(textareaDefaultValue, element, [])]);
        else call(inputValueOf.set!, element, [call(inputDefaultValue, element, [])]);
    };
    // The radios of a radio's group: its name (the view's) and its form.
    const groupOf = (radio: Element): Element[] => {
        const name = call(E.getAttribute, radio, ['name']);
        if (!name) return [radio];
        const form = call(inputFormOf, radio, []);
        const group: Element[] = [];
        eachControl((other, kind) => {
            if (kind === VALUE_CHECKED && call(inputTypeOf, other, []) === 'radio' && call(E.getAttribute, other, ['name']) === name && call(inputFormOf, other, []) === form) group.push(other);
        });
        return group;
    };
    const isRadio = (element: Element, kind: number) => kind === VALUE_CHECKED && call(inputTypeOf, element, []) === 'radio';
    // Accepts what `element` holds now (a radio: its whole group, which the browser changed with it).
    const accept = (element: Element, kind: number) => {
        const members = isRadio(element, kind) ? groupOf(element) : [element];
        for (let i = 0; i < members.length; i++) accepted.set(members[i]!, stateOf(members[i]!, kind));
    };
    // Undoes whatever `element` holds that the view did not accept; a control it holds nothing for yet (a form's reset
    // forgot it) gets its defaults, which are then accepted.
    const reconcileOne = (element: Element, kind: number) => {
        const state = accepted.get(element);
        if (state === undefined) {
            resetState(element, kind);
            accepted.set(element, stateOf(element, kind));
            return;
        }
        if (!sameState(stateOf(element, kind), state)) setState(element, kind, state);
    };
    // Undoes what each control `each` visits holds that the view did not accept, in two passes, each linear in them: the
    // unchecked radios first, since checking a radio unchecks the others of its group.
    const reconcileEach = (each: (visit: (element: Element, kind: number) => void) => void) => {
        each((element, kind) => {
            if (accepted.get(element) !== true || !isRadio(element, kind)) reconcileOne(element, kind);
        });
        each((element, kind) => {
            if (accepted.get(element) === true && isRadio(element, kind)) reconcileOne(element, kind);
        });
    };
    // One control, before the view reads it or the user's edit of it applies: what the view forwards of it is its own state
    // (a radio's group is reconciled where a submit reads it, reconcileForm).
    const reconcile = (node: unknown) => {
        const kind = kindOf(node);
        if (kind) reconcileOne(node as Element, kind);
    };
    // Every control of the view's document, in document order: one static list, read once, so a pass is linear in them.
    const eachControl = (visit: (element: Element, kind: number) => void) => {
        const list = call(selectAll, document, ['input, textarea, select, button']) as NodeList;
        const length = call(listLength, list, []) as number;
        for (let i = 0; i < length; i++) {
            const element = call(nodeListItem, list, [i]) as Element;
            const kind = kindOf(element);
            if (kind) visit(element, kind);
        }
    };
    // Every control a form submits, before its fields are read: the controls whose form owner it is (the submitter is one;
    // a radio's group is its form's).
    const reconcileForm = (form: Element) => {
        reconcileEach((visit) => eachControl((element, kind) => {
            if (call(formOwners[call(localNameOf, element, [])]!, element, []) === form) visit(element, kind);
        }));
    };
    // Around a flush's operations that can change a control: what differs from the accepted states is undone first (a
    // control the view holds nothing for, after a form's reset, gets its defaults: reconcileOne), so that what the
    // operations leave, and only that, is accepted after. `each` visits the controls they can change: every control of the
    // view for a render or a text() (eachControl), or the targets of set()s of a value or checkedness, a radio with its
    // group (eachTarget). Linear in what it visits: each control on its own, a radio without its group.
    const acceptOperations = (operations: () => void, each: (visit: (element: Element, kind: number) => void) => void) => {
        reconcileEach(each);
        operations();
        each((element, kind) => accepted.set(element, stateOf(element, kind)));
    };
    // The controls among `targets`, each radio with its group.
    const eachTarget = (targets: Element[]) => (visit: (element: Element, kind: number) => void) => {
        for (let i = 0; i < targets.length; i++) {
            const kind = kindOf(targets[i]);
            if (!kind) continue;
            const members = isRadio(targets[i]!, kind) ? groupOf(targets[i]!) : [targets[i]!];
            for (let m = 0; m < members.length; m++) visit(members[m]!, kind);
        }
    };
    // The control the user's latest primary press, key, composition, context menu or drop of the view's own drag was on (a
    // label's is its control, an option's its select), and whether it was a pointer's; a script's focus() raises trusted
    // focus events, so focus says nothing of the user. A key's `keyup` counts too: after Tab it is on the field the key moved
    // to. A press of another button is none of these (BD10:EMBEDDER-1).
    let userControl: Element | null = null;
    let userPointed = false;
    const controlOf = (node: unknown): Element | null => {
        const body = call(bodyOf, document, []);
        for (let n: any = node; n && n !== body && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            if (call(namespaceOfElement, n, []) !== HTML) continue;
            const name = call(localNameOf, n, []);
            if (name === 'label') return call(labelControl, n, []);
            if (name === 'input' || name === 'select' || name === 'textarea' || name === 'button') return n;
        }
        return null;
    };
    const userOn = (event: Event, pointed: boolean) => {
        if (!event.isTrusted) return;
        userControl = controlOf(event.target);
        userPointed = pointed;
        reconcile(userControl); // before what the user does to it applies
    };
    // The control a trusted click is being dispatched on, until its `input` and `change` have run (they run in the click's
    // own task, after its dispatch). A checkbox or radio is checked or unchecked before its click is dispatched, and back
    // again if the click is cancelled: so a trusted click that is not cancelled (the view cancels one inside a link,
    // before this listener) is where the user's checking is accepted, before the click is forwarded and read.
    // The view's own activation of a label (activateLabel, below) clicks the label's control with the platform's click(),
    // whose click event is untrusted, being a script's: it is the user's all the same, the browser's label activation done
    // by the view. `relaying` is that control for the one synchronous click() call, set and cleared by the view alone, and
    // a click on it while it is set is that relay and nothing else: the view runs no guest code, so nothing but the
    // browser's own dispatch of that call runs in between (BD11:EMBEDDER-1).
    let relaying: Element | null = null;
    const relayed = (event: Event) => !event.isTrusted && relaying !== null && event.type === 'click' && event.target === relaying;
    let clicking: unknown = null;
    addEventListener('click', (event: Event) => {
        clicking = event.isTrusted || relayed(event) ? event.target : null;
        if (clicking === null) return;
        setTimeout(() => { clicking = null; }, 0);
        if (kindOf(clicking) === VALUE_CHECKED && !event.defaultPrevented) accept(clicking as Element, VALUE_CHECKED);
    }, true);
    const entered = (element: Element, kind: number): boolean => {
        if (kind === VALUE_CHECKED) return clicking === element;
        if (kind === VALUE_FIXED || element !== userControl) return false;
        const focused = call(activeElementOf, document, []) === element;
        return kind === VALUE_TEXT ? focused : focused || userPointed;
    };
    // The insertions the view admits (VIEW_INSERTIONS, VIEW_INSERTION_KINDS): each kind of insertion by `inputType` and by
    // event type, and the acts that admit each kind, copied into objects of no prototype, so an `inputType` the engine gives
    // names nothing but a kind of the list.
    const nullRecord = <T>(from: Readonly<Record<string, T>>): Record<string, T> => {
        const record: Record<string, T> = Object.create(null);
        const keys = Object.keys(from);
        for (let i = 0; i < keys.length; i++) record[keys[i]!] = from[keys[i]!]!;
        return record;
    };
    const ACTS_OF_KIND = nullRecord<readonly string[]>(options.insertionKinds);
    const KIND_OF_INPUT_TYPE = nullRecord<string>(options.insertions.inputTypes);
    const KIND_OF_EVENT = nullRecord<string>(options.insertions.events);
    // The user's latest act in the view that can admit an insertion (VIEW_INSERTION_ACTS: `key`, `composition`, `press`,
    // `menu`), '' before any and after a press of another button; and the source of the drag the view's own document
    // started, until it ends (the `drag` act).
    let latestAct = '';
    let viewDrag: unknown = null;
    const admits = (kind: string | undefined): boolean => {
        const acts = kind === undefined ? undefined : ACTS_OF_KIND[kind];
        if (acts === undefined) return false;
        if (viewDrag !== null && acts.indexOf('drag') >= 0) return true;
        return latestAct !== '' && acts.indexOf(latestAct) >= 0;
    };
    // An `input` is of an insertion the view admits, or names no `inputType` (a select's, a range's, a checkbox's: the
    // value model's kinds decide those).
    const insertionAdmitted = (event: any): boolean => {
        const inputType = event.inputType;
        return typeof inputType !== 'string' || admits(KIND_OF_INPUT_TYPE[inputType]);
    };
    const actOn = (event: Event, act: string, pointed: boolean) => {
        if (!event.isTrusted) return;
        latestAct = act;
        userOn(event, pointed);
    };
    const pressOn = (event: any) => {
        if (!event.isTrusted) return;
        viewDrag = null; // a press: no drag is in progress
        if (event.button === 0) actOn(event, 'press', true);
        else latestAct = '';
    };
    // the middle button's release, in whose task Linux pastes its PRIMARY selection (after the `auxclick`, on Chromium and
    // Firefox): no key's event between the press and the paste stands for an act
    const middleReleased = (event: any) => {
        if (event.isTrusted && event.button === 1) latestAct = '';
    };
    const dragEnded = (event: Event) => {
        if (event.isTrusted) viewDrag = null;
    };
    // A drag the view's own document started: a trusted `dragstart` that nothing cancelled (the dragstart listener, below,
    // cancels one inside a captured pointer's element first). Its `dragend` is dispatched to its source, which a render can
    // have taken out of the document by then, so the source hears it as well as the window.
    const listenOn = EventTarget.prototype.addEventListener;
    const dragStarted = (event: Event) => {
        if (!event.isTrusted || event.defaultPrevented) return;
        viewDrag = event.target;
        call(listenOn, event.target, ['dragend', dragEnded]);
    };
    // An insertion event (`paste`, `dragenter`, `dragover`, `drop`) of a kind the user's latest act does not admit is
    // cancelled, a drag's with no drop effect, so the browser drops nothing into the view; true when it is admitted.
    const dropEffectSetter = g.DataTransfer ? Object.getOwnPropertyDescriptor(g.DataTransfer.prototype, 'dropEffect')!.set! : null; // every engine has it; jsdom does not
    const gateInsertion = (event: any): boolean => {
        if (admits(KIND_OF_EVENT[event.type])) return true;
        event.preventDefault();
        const transfer = event.dataTransfer;
        if (transfer && dropEffectSetter) call(dropEffectSetter, transfer, ['none']);
        return false;
    };
    // The events the view does not forward (forward), though trusted: an `input` or `change` whose change the value model
    // did not accept, and a key event that is no KeyboardEvent (Chromium's autofill raises `keydown` and `keyup` as plain
    // Events on every field it fills).
    const notTheUsers = new WeakSet<Event>();
    // The controls the user entered a value into since their last `change`: that `change` commits what the user entered,
    // and is theirs wherever the focus has gone by then (a text field's comes as it loses the focus).
    const edited = new WeakSet<Element>();
    const observeValue = (event: Event) => {
        const target = event.target;
        const kind = kindOf(target);
        if (!kind) return;
        const element = target as Element;
        if (event.isTrusted && insertionAdmitted(event) && entered(element, kind)) {
            accept(element, kind);
            if (event.type === 'input') edited.add(element);
            else edited.delete(element);
            return;
        }
        reconcile(target);
        if (event.type === 'change' && edited.has(element)) {
            edited.delete(element);
            return;
        }
        notTheUsers.add(event);
    };
    const keyOn = (event: Event) => {
        if (event instanceof KeyboardEventFound) actOn(event, 'key', false);
        else notTheUsers.add(event);
    };
    addEventListener('pointerdown', pressOn, true);
    addEventListener('auxclick', middleReleased, true);
    addEventListener('contextmenu', (event: Event) => actOn(event, 'menu', true), true);
    addEventListener('keydown', keyOn, true);
    addEventListener('keyup', keyOn, true);
    addEventListener('compositionstart', (event: Event) => actOn(event, 'composition', false), true);
    addEventListener('dragend', dragEnded, true);
    const insertionEvents = Object.keys(KIND_OF_EVENT);
    for (let i = 0; i < insertionEvents.length; i++) addEventListener(insertionEvents[i]!, gateInsertion, true);
    // a drop of the view's own drag makes the control under it the user's (it focuses the field before its `input`)
    addEventListener('drop', (event: Event) => {
        if (!event.defaultPrevented) userOn(event, true);
    }, true);
    addEventListener('beforeinput', (event: any) => {
        if (!admits(KIND_OF_INPUT_TYPE[event.inputType])) event.preventDefault();
        if (event.isTrusted) reconcile(event.target);
    }, true);
    addEventListener('input', observeValue, true);
    addEventListener('change', observeValue, true);
    // A reset gives the form's controls the guest's defaults, after this event: the view holds nothing for them until it
    // reads them, and then gives them their defaults (reconcileOne).
    addEventListener('reset', (event: Event) => {
        const form = event.target;
        if (!(form instanceof Element) || call(localNameOf, form, []) !== 'form') return;
        eachControl((element, kind) => {
            if (kind === VALUE_FIXED || call(formOwners[call(localNameOf, element, [])]!, element, []) !== form) return;
            accepted.delete(element);
            edited.delete(element);
        });
    }, true);

    let subscribed: string[] = [];
    const inputs = makeOutbox(options.events.inFlight);
    const pressed = new Map<number, boolean>(); // the pointers whose press began in the view, until released
    let pressEndedAt = -Infinity; // when the last of them was released (performance.now()), for auto-sizing's hold
    // A press ends at its pointerup or pointercancel, which goes to the press's target even once a render took that
    // target out of the document, where this window's listener does not hear it (Chromium, a touch): so the target
    // hears them too, by one listener each from its first press on.
    const addTargetListener = EventTarget.prototype.addEventListener;
    const releaseHeard = new WeakSet<object>();
    const released = (event: any) => {
        if (!event.isTrusted) return;
        pressed.delete(event.pointerId);
        captured.delete(event.pointerId); // the platform releases the capture here
        pressEndedAt = performance.now();
    };
    // The subscriptions with options (VIEW_LISTEN's marks; sandboxView.on's options): which elements the view captures a
    // pointer for on a trusted pointerdown (CAPTURE), which elements' rectangles a detail carries (RECT: the worker
    // cannot read layout), and inside which elements, or anywhere for null, it cancels a wheel's default (PREVENT).
    const CAPTURE = 1, RECT = 2, PREVENT = 4;
    let marks: { type: string; id: string | null; flags: number }[] = [];
    const captured = new Map<number, Element>(); // the element each captured pointer is captured to, until released
    // The nearest element from `node` up to the body whose id has a mark of `type` with `flag`.
    const markedAncestor = (node: any, type: string, flag: number): Element | null => {
        const body = call(bodyOf, document, []);
        for (let n = node; n && n !== body && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            const id = call(idOf, n, []);
            if (!id) continue;
            for (let i = 0; i < marks.length; i++) if (marks[i]!.type === type && marks[i]!.id === id && (marks[i]!.flags & flag) !== 0) return n;
        }
        return null;
    };
    const getRect = E.getBoundingClientRect;
    // The rectangles of the marked elements a detail's handlers asked for (RECT): those of its type among its ids.
    const rectsOf = (detail: any) => {
        const rects: [string, number, number, number, number][] = [];
        for (let i = 0; i < marks.length; i++) {
            const mark = marks[i]!;
            if (mark.type !== detail.type || (mark.flags & RECT) === 0 || mark.id === null || detail.ids.indexOf(mark.id) < 0) continue;
            const element = elementInBody(mark.id);
            if (!element) continue;
            const bounds = call(getRect, element, []);
            rects.push([mark.id, tenth(bounds.x), tenth(bounds.y), tenth(bounds.width), tenth(bounds.height)]);
        }
        return rects;
    };
    // A wheel's default (scrolling, the view's or, past its edge, the host page's) is cancelled inside an element with a
    // PREVENT mark, by a listener that is not passive and is there only while such a mark is: scrolling over the
    // sandbox then waits for the view's thread, as it does over any frame with a wheel listener.
    const cancelWheel = (event: any) => {
        if (!event.isTrusted) return;
        let anywhere = false;
        for (let i = 0; i < marks.length; i++) if (marks[i]!.type === 'wheel' && marks[i]!.id === null && (marks[i]!.flags & PREVENT) !== 0) anywhere = true;
        if (anywhere || markedAncestor(event.target, 'wheel', PREVENT)) event.preventDefault();
    };
    let wheelCancelled = false;
    const listen = (given: unknown) => {
        const kept: { type: string; id: string | null; flags: number }[] = [];
        const perType = new Map<string, number>();
        for (let i = 0; Array.isArray(given) && i < given.length; i++) {
            const mark = given[i];
            if (!Array.isArray(mark) || mark.length !== 3) continue;
            const [type, id, flags] = mark;
            if (options.events.types.indexOf(type) < 0 || !(id === null || isTarget(id)) || typeof flags !== 'number' || (flags | 0) !== flags || flags < 1 || flags > 7) continue;
            const count = perType.get(type) || 0;
            if (count >= options.events.maxIds) continue;
            perType.set(type, count + 1);
            kept.push({ id, flags, type });
        }
        marks = kept;
        let cancel = false;
        for (let i = 0; i < marks.length; i++) if (marks[i]!.type === 'wheel' && (marks[i]!.flags & PREVENT) !== 0) cancel = true;
        if (cancel === wheelCancelled) return;
        wheelCancelled = cancel;
        if (cancel) addEventListener('wheel', cancelWheel, { capture: true, passive: false });
        else removeEventListener('wheel', cancelWheel, { capture: true });
    };
    // While a pointer is captured, a native drag or a text selection inside its element would take the gesture: both
    // are cancelled there (no CSS stops a drag in Firefox, and `draggable` is no attribute the renderer keeps).
    const cancelInCapture = (event: any) => {
        if (!event.isTrusted || captured.size === 0) return;
        captured.forEach((element) => {
            if (call(containsNode, element, [event.target])) event.preventDefault();
        });
    };
    addEventListener('dragstart', (event: Event) => {
        cancelInCapture(event);
        dragStarted(event);
    }, true);
    addEventListener('selectstart', cancelInCapture, true);
    let inputWork = 0; // ms the event path spent since it was last charged
    const isContinuous = (type: string) => options.events.continuous.indexOf(type) >= 0;
    // The strings of one frame share one budget: `share.left` characters.
    const describe = (eventType: string, node: unknown, share: { left: number }, event: any) => {
        let target: any = node;
        if (!target || !(target instanceof Element)) target = call(bodyOf, document, []);
        if (!target) return null;
        let truncated = false;
        const clamp = (input: unknown) => {
            let text = String(input);
            const most = Math.min(options.events.maxString, share.left);
            if (text.length > most) {
                text = text.slice(0, most);
                truncated = true;
            }
            share.left -= text.length;
            return text;
        };
        const tag = clamp(call(localNameOf, target, []));
        reconcile(target); // what the view accepted, and nothing else (the value model, above)
        const value = tag === 'form' ? undefined : target.value; // a form's "value" could be a named control
        const name = call(E.getAttribute, target, ['name']);
        const detail: any = {
            type: eventType,
            ids: [] as string[],
            target: {
                tag,
                id: clamp(call(idOf, target, [])),
                name: clamp((name && names.guestOf(name)) || ''), // the guest's own name (viewControlNames)
                value: typeof value === 'string' ? clamp(value) : '',
                checked: tag !== 'form' && target.checked === true,
            },
        };
        if (eventType === 'keydown' && event) detail.key = clamp(event.key || '');
        for (let n = target; n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            const id = call(idOf, n, []);
            if (!id) continue;
            if (detail.ids.length === options.events.maxIds) {
                truncated = true;
                break;
            }
            detail.ids.push(clamp(id));
        }
        if (eventType === 'submit' && tag === 'form' && event) {
            const fields: [string, string][] = [];
            reconcileForm(target);
            let data: FormData;
            try {
                data = new FormData(target, event.submitter || undefined);
            } catch {
                data = new FormData(target);
            }
            data.forEach((value, field) => {
                const guest = names.guestOf(field); // null: a control the guest left nameless, which no submission has
                if (typeof value !== 'string' || guest === null) return;
                if (fields.length === options.events.maxFields || share.left === 0) {
                    truncated = true;
                    return;
                }
                fields.push([clamp(guest), clamp(value)]);
            });
            detail.form = fields;
        }
        if (truncated) detail.truncated = true;
        return detail;
    };
    const modifiersOf = (event: any) => ({ alt: event.altKey === true, ctrl: event.ctrlKey === true, meta: event.metaKey === true, shift: event.shiftKey === true });
    const pointerOf = (event: any) => {
        const kind = event.pointerType === 'pen' || event.pointerType === 'touch' ? event.pointerType : 'mouse';
        return {
            x: inputs.clamp(event.clientX, g.innerWidth), y: inputs.clamp(event.clientY, g.innerHeight), id: event.pointerId, kind,
            primary: event.isPrimary === true, button: event.button, buttons: event.buttons, pressure: Math.round(event.pressure * 100) / 100,
        };
    };
    // What the view keeps of an event until it describes it: read now, from the event; the detail is built when it is sent.
    const entryOf = (event: any): ViewInputEntry => {
        const eventType = event.type;
        const entry: ViewInputEntry = { type: eventType, key: null, unit: '', coalesced: 1, target: event.target };
        if (eventType.indexOf('pointer') === 0) {
            entry.time = Math.round(event.timeStamp); // whole ms: no finer than the worker's own clock
            entry.key = event.pointerId;
            entry.pointer = pointerOf(event);
            entry.modifiers = modifiersOf(event);
        } else if (eventType === 'wheel') {
            // per element and unit, the deltas summed; where the pointer was, clamped like a pointer's
            const unit = event.deltaMode === 1 ? 'line' : event.deltaMode === 2 ? 'page' : 'pixel';
            entry.time = Math.round(event.timeStamp);
            entry.key = event.target;
            entry.unit = unit;
            entry.wheel = { dx: event.deltaX, dy: event.deltaY, dz: event.deltaZ, unit };
            entry.pointer = { x: inputs.clamp(event.clientX, g.innerWidth), y: inputs.clamp(event.clientY, g.innerHeight) };
            entry.modifiers = modifiersOf(event);
        } else if (eventType === 'scroll') {
            // per scrolled element: the document's own scrolling is its scrollingElement's; its extent is read when sent
            const scroller = event.target instanceof Element ? event.target : scrollingElementOf ? call(scrollingElementOf, document, []) : call(rootOf, document, []);
            entry.time = Math.round(event.timeStamp);
            entry.key = scroller;
            entry.target = scroller;
            entry.scroller = scroller;
        }
        return entry;
    };
    const scrollingDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'scrollingElement'); // every engine has it; jsdom does not
    const scrollingElementOf = scrollingDescriptor ? scrollingDescriptor.get! : null;
    const tenth = (value: number) => Math.round(value * 10) / 10;
    // A scrolled element's position and extent, in CSS px: what a virtual list needs, about the guest's own layout only.
    const extentOf = (element: any) => ({
        top: tenth(element.scrollTop), left: tenth(element.scrollLeft), width: element.scrollWidth, height: element.scrollHeight,
        clientWidth: element.clientWidth, clientHeight: element.clientHeight,
    });
    const detailOf = (entry: ViewInputEntry, share: { left: number }, event: any) => {
        const detail = describe(entry.type, entry.target, share, event);
        if (!detail) return null;
        if (entry.pointer) detail.pointer = entry.pointer;
        if (entry.wheel) detail.wheel = entry.wheel;
        if (entry.scroller) detail.scroll = extentOf(entry.scroller);
        if (entry.modifiers) detail.modifiers = entry.modifiers;
        if (entry.time !== undefined) detail.time = entry.time;
        if (isContinuous(entry.type)) detail.coalesced = entry.coalesced;
        const rects = rectsOf(detail);
        if (rects.length > 0) detail.rects = rects; // the prelude gives each handler that asked its own element's, as `rect`
        return detail;
    };
    // Posts what the outbox holds and, after it, `last` (a discrete event's entry, with its event), as one frame, and
    // charges the event path's time.
    const postInput = (last: ViewInputEntry | null, event: any) => {
        const started = performance.now();
        const share = { left: options.events.maxTotal };
        const entries = inputs.take();
        if (last) entries.push(last);
        const details: unknown[] = [];
        for (let i = 0; i < entries.length; i++) {
            const detail = detailOf(entries[i]!, share, entries[i] === last ? event : null);
            if (detail) details.push(detail);
        }
        renderPort!.postMessage({ type: 'VIEW_EVENT', details });
        const now = performance.now();
        const spent = inputWork + (now - started);
        inputWork = 0;
        judge(budget.measured(spent, spent, now, true));
    };
    let inputScheduled = false;
    const requestInput = () => {
        if (inputScheduled || stopped || !renderPort || !inputs.ready()) return;
        inputScheduled = true;
        let ran = false;
        let frame = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const run = (inFrame: boolean) => {
            if (ran) return;
            ran = true;
            if (inFrame && timer !== null) clearTimeout(timer);
            if (!inFrame) cancelAnimationFrame(frame);
            inputScheduled = false;
            if (stopped || !renderPort || !inputs.ready()) return;
            const wait = budget.wait(0, performance.now());
            if (wait > 0) {
                // the time budget is in debt (the view's operations, or this path): the next frame after it is repaid
                inputScheduled = true;
                setTimeout(() => {
                    inputScheduled = false;
                    requestInput();
                }, wait);
                return;
            }
            postInput(null, null);
        };
        frame = requestAnimationFrame(() => run(true));
        timer = setTimeout(() => run(false), 100);
    };
    const inputAcked = () => {
        inputs.acked();
        requestInput();
    };
    const forward = (event: any) => {
        if (!(event.isTrusted || relayed(event)) || notTheUsers.has(event)) return; // only the user's (the value model, above; a label's relayed click)
        const started = performance.now();
        const type = event.type;
        // the presses that began here, whether or not anyone listens (the rule for moves outside the box, above)
        if (type === 'pointerdown') {
            pressed.set(event.pointerId, true);
            const target = event.target;
            if (target && !releaseHeard.has(target)) {
                releaseHeard.add(target);
                call(addTargetListener, target, ['pointerup', released, true]);
                call(addTargetListener, target, ['pointercancel', released, true]);
            }
        } else if (type === 'pointerup' || type === 'pointercancel') released(event);
        if (!renderPort || stopped || subscribed.indexOf(type) < 0) return;
        if (type === 'pointerdown') {
            // Captured for the guest now, in the trusted event (a worker's answer would come a frame too late): moves and
            // the release are retargeted to that element, so its id stays in their ids after the pointer leaves it.
            const element = markedAncestor(event.target, 'pointerdown', CAPTURE);
            if (element) {
                try {
                    call(E.setPointerCapture, element, [event.pointerId]);
                    captured.set(event.pointerId, element);
                } catch {
                    // a pointer the platform does not let be captured (not active): the gesture goes on uncaptured
                }
            }
        }
        if (!isContinuous(type)) {
            postInput(entryOf(event), event);
            return;
        }
        let wanted = true;
        if (type === 'pointermove') {
            const outside = event.clientX < 0 || event.clientY < 0 || event.clientX > g.innerWidth || event.clientY > g.innerHeight;
            wanted = !outside || (pressed.has(event.pointerId) && event.buttons !== 0);
        }
        if (wanted) {
            inputs.put(entryOf(event));
            requestInput();
        }
        inputWork += performance.now() - started;
    };
    for (let i = 0; i < options.events.types.length; i++) {
        const type = options.events.types[i]!;
        // the pointer, wheel and scroll types are only read: passive, so the browser never waits for the view to scroll or pan
        addEventListener(type, forward, type === 'wheel' || type === 'scroll' || type.indexOf('pointer') === 0 ? { capture: true, passive: true } : true);
    }

    // The view's two sinks under a host page's Trusted Types (R1:R3-1): the view inherits the host page's
    // `require-trusted-types-for 'script'`, which makes the template's innerHTML and the Worker constructor throw a
    // TypeError for a string, and reports every such string to the host page (a violation, a console error, its
    // report-uri), caught or not. A document cannot be asked whether it enforces Trusted Types, so where the view has
    // Trusted Types both sinks go through the one policy of the view's own from the first write: created once (by
    // trustedTypesReady, before the check-in), named like the element's (trusted-types.ts: the host page's trusted-types
    // directive admits it already). Its rules pass the value through: the markup goes into an inert template and through
    // the renderer, and the URL is the worker's own. Without the policy (no Trusted Types here, or the name refused,
    // which trustedTypesReady has told the host about where the document requires them) the value is written as it is.
    let policy: { createHTML(value: string): unknown; createScriptURL(value: string): unknown } | null = null;
    const trusted = (sink: (value: unknown) => void, value: string, kind: 'createHTML' | 'createScriptURL') => {
        sink(policy ? policy[kind](value) : value);
    };

    // Whether the sinks are usable: the document has no Trusted Types, or the policy exists or could be made, or the
    // policy was refused and the document does not require Trusted Types (a string takes: only then is the name's refusal harmless).
    const trustedTypesReady = () => {
        if (policy || !g.trustedTypes) return true;
        try {
            const pass = (input: string) => input;
            policy = g.trustedTypes.createPolicy(options.trustedTypesPolicy, { createHTML: pass, createScriptURL: pass });
            return true;
        } catch {
            // refused: the sinks are written as strings, which a document that requires Trusted Types refuses
        }
        try {
            const probe = call(D.createElement, document, ['template']) as HTMLTemplateElement;
            probe.innerHTML = '';
            return true;
        } catch (error) {
            return !(error instanceof TypeError); // not Trusted Types: the sinks' own callers handle it
        }
    };

    let viewFiles = new Map<string, { url: string; type: string }>();
    let minted = new Set<string>();
    // The guest's writes as the host recorded them (R1:R4-4): path → the URL this view minted from the host's bytes, or null
    // where the path names nothing (a removal, or a write of a type the view does not mint for). A path the
    // guest changed resolves as the guest's own sandboxFiles lists it, so a registered file it replaced or removed is
    // gone from here too. Only VIEW_WRITE_TYPES are minted, whatever the message says: this is the chokepoint.
    const written = new Map<string, { url: string; type: string } | null>();
    const fileOf = (path: string) => (written.has(path) ? written.get(path)! : viewFiles.get(path) || null);
    const isMinted = (url: string) => minted.has(url);
    const showWrite = (path: unknown, mime: unknown, bytes: unknown) => {
        if (typeof path !== 'string') return;
        const previous = written.get(path);
        if (previous) {
            // A later write or a removal replaces the URL: the old one is revoked, so it is not the view's, and
            // rendered markup cannot name it (A8); an image that already shows it keeps what it decoded.
            minted.delete(previous.url);
            URL.revokeObjectURL(previous.url);
        }
        if (typeof mime !== 'string' || options.writeTypes.indexOf(mime) < 0 || !ArrayBuffer.isView(bytes)) {
            written.set(path, null);
            return;
        }
        const url = URL.createObjectURL(new Blob([bytes as ArrayBufferView<ArrayBuffer>], { type: mime }));
        written.set(path, { url, type: mime });
        minted.add(url);
    };

    // What the body holds, kept as running counts (R2:C-4): its serialization's length (VIEW_MAX_CHARACTERS)
    // and its elements (VIEW_MAX_ELEMENTS). Serializing the whole body (and counting all its elements) on every
    // operation to check the budget would make a guest that filled the view once and then sent 2-character set()
    // operations cost the view ~1 M characters of work per operation, charged 2 (Firefox's host page fell from 233 to 67
    // ticks per second). So an operation measures only what it changes: the target's old content, its new content, a value
    // attribute; the body's totals are updated from those. Each operation is also charged that work (`work`, on top of
    // its own text): what the view serializes, the guest pays for, at VIEW_RENDER_CHARACTERS_PER_SECOND. A piece of
    // content is serialized as old content once, when it is replaced, and it was charged when it was rendered.
    // The counts are exact: the body changes only through these operations, and a MutationObserver on it reports anything
    // else (a user opening a <details>, the browser's find-in-page revealing hidden="until-found", a translation
    // extension, or a side effect of an operation outside its target, such as an exclusive <details name> closing
    // another): then the counts are dropped and the next operation counts the whole body again, charged in full. An
    // operation's own records are taken from the observer as soon as it is done, so only foreign ones ever reach it.
    let bodyCharacters: number | null = null;
    let bodyElements: number | null = null;
    let bodyUrls: number | null = null; // the body's URL-bearing attributes (VIEW_MAX_URLS; R4:M-2)
    let work = 0; // characters serialized by the current flush, charged to the budget with it
    let urlWork = 0; // URL-bearing attributes the current flush kept, charged to the load budget with it
    let cssWork = 0; // the loads the CSS the current flush applied can make (cssLoadsOf), prepaid with it
    let renderDropped: string[] = []; // what the current flush's renders dropped (RenderContext.dropped), for its VIEW_ACK
    const innerHTMLOf = getter(Element.prototype, 'innerHTML');
    const outerHTMLOf = getter(Element.prototype, 'outerHTML');
    const innerLength = (element: Element) => {
        const length = call(innerHTMLOf, element, []).length as number;
        work += length;
        return length;
    };
    const countOf = (root: Element) => call(lengthOf, call(E.getElementsByTagName, root, ['*']), []) as number;
    // The URL-bearing attributes under `root` (options.render.urls), counted by the browser's selector engine.
    const nodeListLength = getter(NodeList.prototype, 'length');
    const URL_SELECTORS: string[] = [];
    for (let i = 0; i < options.render.urls.length; i++) URL_SELECTORS.push(options.render.urls[i]![0] + '[' + options.render.urls[i]![1] + ']');
    const urlsOf = (root: Element) => {
        let count = 0;
        for (let i = 0; i < URL_SELECTORS.length; i++) count += call(nodeListLength, call(E.querySelectorAll, root, [URL_SELECTORS[i]]), []) as number;
        return count;
    };
    const forget = () => {
        bodyCharacters = null;
        bodyElements = null;
        bodyUrls = null;
        sheetsStale = true; // a change no operation made may have moved or removed a style (syncSheets)
    };
    const hasRecords = typeof MutationObserver === 'function' && typeof MutationRecord === 'function';
    const observer = hasRecords ? new MutationObserver(forget) : null;
    const takeRecords = hasRecords ? MutationObserver.prototype.takeRecords : null;
    const recordTarget = hasRecords ? getter(MutationRecord.prototype, 'target') : null;
    const recordType = hasRecords ? getter(MutationRecord.prototype, 'type') : null;
    const recordAttribute = hasRecords ? getter(MutationRecord.prototype, 'attributeName') : null;
    // The body's counts, counted again where they are unknown.
    const counts = (body: Element): { characters: number; elements: number; urls: number } => {
        if (bodyCharacters === null || bodyElements === null || bodyUrls === null) {
            bodyCharacters = innerLength(body);
            bodyElements = countOf(body);
            bodyUrls = urlsOf(body);
        }
        return { characters: bodyCharacters, elements: bodyElements, urls: bodyUrls };
    };
    // After an operation on `target`: its own records (the target's children, its value attribute) are dropped, and
    // any other record means the counts do not hold. Without an observer the counts are never trusted.
    const settle = (target: Element, attribute = 'value') => {
        if (!observer || !takeRecords || !recordTarget || !recordType || !recordAttribute) {
            forget();
            return;
        }
        const records = call(takeRecords, observer, []) as MutationRecord[];
        for (let i = 0; i < records.length; i++) {
            const type = call(recordType, records[i], []);
            const own = call(recordTarget, records[i], []) === target && (type === 'childList' || (type === 'attributes' && call(recordAttribute, records[i], []) === attribute));
            if (!own) forget();
        }
    };
    const observeBody = () => {
        const body = call(bodyOf, document, []);
        if (observer && body) observer.observe(body, { subtree: true, childList: true, attributes: true, characterData: true });
    };

    // What the renderer keeps besides its rules (RenderSwitches): set once, at INIT_VIEW, before anything is rendered.
    // Until then the safe side of each.
    let switches: RenderSwitches = { animations: false, autoplay: false, stylesheets: true };
    // The origins the view's policy admits per kind of load (INIT_VIEW, from `origins`; R4:M-2), as lists of
    // strings, and nothing until then: the renderer drops an http(s) URL outside them.
    let viewOrigins: Record<string, string[]> = Object.create(null);
    // The embedder's `links` (INIT_VIEW; design 02, I6), its strings only, and none until then: the renderer marks an HTML
    // <a> whose href is one of them (RenderContext.links).
    // An entry that is not a string (which start() never stores) keeps its index and matches no href.
    let viewLinks: (string | null)[] = [];
    const linksOf = (given: unknown): (string | null)[] => {
        const out: (string | null)[] = [];
        if (!Array.isArray(given)) return out;
        for (let i = 0; i < given.length; i++) out.push(typeof given[i] === 'string' ? given[i] : null);
        return out;
    };
    const originsOf = (given: unknown) => {
        const out: Record<string, string[]> = Object.create(null);
        if (!given || typeof given !== 'object') return out;
        for (const key of Object.keys(given)) {
            const entries = (given as Record<string, unknown>)[key];
            if (!Array.isArray(entries)) continue;
            out[key] = entries.filter((entry): entry is string => typeof entry === 'string');
        }
        return out;
    };
    // The engine's animation and transition longhands, found once (R4:C-2): every property a computed style
    // lists whose name matches the rules' pattern, and the known ones (RenderRules.still), so `allowAnimations: false`
    // reads only these of each style attribute. A declaration holds longhands under their own names, whatever the
    // attribute wrote (a shorthand, an alias, a prefix, an escape), so these are the only names to read.
    let stillProperties: string[] | null = null;
    const animatingProperties = (): string[] => {
        if (stillProperties) return stillProperties;
        const pattern = new RegExp(options.render.still.pattern);
        const found: string[] = [];
        const root = call(rootOf, document, []);
        const computed = root ? getComputedStyle(root) : null;
        const length = computed ? call(getter(CSSStyleDeclaration.prototype, 'length'), computed, []) as number : 0;
        for (let i = 0; i < length; i++) {
            const name = String(call(CSSStyleDeclaration.prototype.item, computed, [i]));
            if (pattern.test(name) && found.indexOf(name) < 0) found.push(name);
        }
        for (let i = 0; i < options.render.still.known.length; i++) {
            const name = options.render.still.known[i]!;
            if (found.indexOf(name) < 0) found.push(name);
        }
        stillProperties = found;
        return found;
    };

    // `allowAnimations: false` (research 16): the still stylesheet (options.stillStyle, VIEW_STILL_STYLE) becomes the
    // head's first element, before anything is rendered, so its anonymous layer is the first layer of the document and
    // every guest sheet comes after it. Whether it is in force is then asked of the engine itself, not assumed, through
    // the CSSOM, which a document has whether or not it is laid out yet (admitted): the policy gave the <style> its style
    // sheet, and the engine kept the sheet's anonymous layer. The sheet is an inline style, so a host page whose style-src has neither
    // 'unsafe-inline' nor its hash refuses it (a srcdoc document inherits the host page's policy); false then.
    //
    // Its rules for pseudo-elements (R5:M-1; VIEW_STILL_PSEUDO_ELEMENTS) are appended to its anonymous layer
    // through the CSSOM, one per name, and only for what can need one. Every such rule costs style work for every element
    // of the view, whatever the elements carry (Chromium: one more style resolution per element for most names, and for
    // ::scroll-button(*) 2.5–8 times a whole replacement, growing faster than the elements), so a rule for every name
    // in the library's own sheet would make every render of every guest two to eight times as expensive. A rule is needed only where an animation could
    // reach the pseudo-element, and only a guest stylesheet can give a pseudo-element anything (a style attribute cannot
    // name one, and the user agent's own sheet animates none). So:
    //   - a name gets a rule only where the engine supports it (CSS.supports('selector(*::name)')): a name the engine does
    //     not know matches nothing, and its rule would cost all the same; but a ::-webkit- name gets one wherever the
    //     engine's parser keeps it (every engine keeps any): Chromium matches the parts of its controls by name, and
    //     denies two of them in CSS.supports (-webkit-media-controls-volume-control-container and its hover background,
    //     found by enumerating its parts in the R4:C-7 e2e test);
    //   - and only once guest CSS that the view is about to apply names it (stillNamed): the text of every registered
    //     stylesheet at INIT_VIEW, of every <style> a render keeps (HTML or SVG) before it is inserted, and of every
    //     text() into a <style> before it is set. A name that appears anywhere in the text, comments and strings
    //     included, gets its rule (a selector can name a pseudo-element only by its name: `::before`, `:before`, nested
    //     or not); a text with a backslash (an escape spells any name) or an `@import` (of a sheet the view cannot read)
    //     gives every supported name its rule. That errs only toward adding rules, and each is added before the CSS that
    //     named it applies.
    // So a guest that names no pseudo-element pays for the `*` rule alone, and one that does pays for what it named, as
    // its own work, in the view's time budget. A rule once added stays for the view's life. A sheet the host page's
    // policy refused has no rules to append to (the guest's stylesheets are dropped then, inSandboxView below).
    let stillLayer: CSSGroupingRule | null = null;
    let stillPending: string[] = []; // the supported names without a rule yet
    const cssFound = g.CSS;
    const describedGetter = (proto: object | undefined, name: string) => {
        const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, name) : undefined;
        return descriptor && descriptor.get ? descriptor.get : null;
    };
    const groupRulesOf = describedGetter(g.CSSGroupingRule && g.CSSGroupingRule.prototype, 'cssRules');
    const ruleListLength = describedGetter(g.CSSRuleList && g.CSSRuleList.prototype, 'length');
    const stillLayerOf = (sheet: HTMLStyleElement): CSSGroupingRule | null => {
        const sheetOf = describedGetter(HTMLStyleElement.prototype, 'sheet');
        const rulesOf = describedGetter(g.CSSStyleSheet && g.CSSStyleSheet.prototype, 'cssRules');
        if (!sheetOf || !rulesOf || !groupRulesOf || !ruleListLength || !cssFound) return null; // jsdom
        const styleSheet = call(sheetOf, sheet, []) as CSSStyleSheet | null;
        const rules = styleSheet ? call(rulesOf, styleSheet, []) as CSSRuleList : null;
        const layer = rules && call(ruleListLength, rules, []) > 0 ? call(CSSRuleList.prototype.item, rules, [0]) : null;
        return layer instanceof CSSGroupingRule ? layer : null;
    };
    const addStillRule = (name: string) => {
        try {
            const length = call(ruleListLength!, call(groupRulesOf!, stillLayer, []), []);
            call(CSSGroupingRule.prototype.insertRule, stillLayer, ['*::' + name + '{' + options.still.declarations + '}', length]);
        } catch {
            // a name the engine claims and then refuses in a rule: nothing to stop there
        }
    };
    // Guest CSS the view is about to apply: every supported name it could reach gets its rule now.
    const stillNamed = (css: string) => {
        if (!stillLayer || stillPending.length === 0) return;
        const text = css.toLowerCase();
        const all = text.indexOf('\\') >= 0 || text.indexOf('@import') >= 0;
        const left: string[] = [];
        for (let i = 0; i < stillPending.length; i++) {
            const name = stillPending[i]!;
            const open = name.indexOf('(');
            if (all || text.indexOf(open < 0 ? name : name.slice(0, open)) >= 0) addStillRule(name);
            else left.push(name);
        }
        stillPending = left;
    };
    // Every kept <style> of a fragment about to be inserted (HTML and SVG alike: the renderer lists them, RenderContext.sheets).
    const textContentOf = getter(Node.prototype, 'textContent');
    const stillNamedIn = (sheets: readonly Element[]) => {
        if (!stillLayer || stillPending.length === 0) return;
        for (let i = 0; i < sheets.length; i++) stillNamed(String(call(textContentOf, sheets[i], [])));
    };
    const headOf = getter(Document.prototype, 'head');
    const firstChildOf = getter(Node.prototype, 'firstChild');
    // The one place the view makes a <style>: a text of the library's own (the still stylesheet, the wrapper's sizing
    // sheet it tries, or the style gate's canary), never one of the guest's.
    const librarySheet = (text: typeof options.stillStyle | typeof options.wrapperStyle | typeof options.gateStyle): HTMLStyleElement => {
        const sheet = call(D.createElement, document, ['style']);
        call(Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!.set!, sheet, [text]);
        return sheet as HTMLStyleElement;
    };
    // Whether the policies in force admitted a library <style> just inserted into the document: the policy's own
    // decision, as the CSSOM records it, never one re-derived (class B). A <style> whose inline style a policy refuses gets no style sheet (HTML, "update
    // a style block", returns before creating one), one it admits gets its sheet at once, on every engine and whether or
    // not the document is laid out. A computed style is no such evidence: a document the engine has not laid out yet (a
    // frame in a part of the page that is not shown, or one the host page has not laid out yet) computes nothing on
    // Firefox, where every property reads '' (test/e2e/view-size-warning.spec.ts, startup-gates.spec.ts).
    const styleSheetOf = getter(HTMLStyleElement.prototype, 'sheet');
    const admitted = (style: HTMLStyleElement): boolean => call(styleSheetOf, style, []) !== null;
    const stillStyleInForce = (): boolean => {
        const head = call(headOf, document, []);
        if (!head) return false;
        const sheet = librarySheet(options.stillStyle);
        call(Node.prototype.insertBefore, head, [sheet, call(firstChildOf, head, [])]);
        stillLayer = stillLayerOf(sheet);
        stillPending = [];
        const names = options.still.pseudoElements;
        for (let i = 0; stillLayer && i < names.length; i++) {
            if (cssFound.supports('selector(*::' + names[i] + ')') || names[i]!.indexOf('-webkit-') === 0) stillPending.push(names[i]!);
        }
        return admitted(sheet) && stillLayer !== null;
    };

    // Whether the policies this document inherits admit the wrapper's sizing sheet (frame-documents.ts, WRAPPER_STYLE;
    // R1:R3-1): the wrapper is the document they come from, and this document's own policy admits any inline style, so a
    // <style> of the very same text is admitted here exactly where the wrapper's was there. Tried once, at the check-in,
    // before anything is rendered, and removed at once; the answer is the policy's (admitted), not the body's margin
    // nor the view's size, which reach this document only once the engine has laid it out, and the check-in can precede
    // that.
    const wrapperStyleInForce = (): boolean => {
        const head = call(headOf, document, []);
        if (!head) return true;
        const sheet = librarySheet(options.wrapperStyle);
        call(Node.prototype.appendChild, head, [sheet]);
        const inForce = admitted(sheet);
        call(Node.prototype.removeChild, head, [sheet]);
        return inForce;
    };

    // The distinct URLs this view has loaded or holds (R5:M-4; VIEW_MAX_DISTINCT_URLS), without their
    // fragment: every one the document's resource timing reported (loadsObserved, below), and every http(s) URL a render
    // kept in a URL attribute. Each distinct URL a document loads stays in the engine's caches for the document's life:
    // past a few tens of thousands WebKit's host page stalls for 13–28 s while its memory grows without bound, though
    // the URL budget held the rate. A render whose URL attributes would take the count past the limit is refused before
    // anything is inserted (VIEW_MAX_DISTINCT_URLS); one that carries CSS (a <style>, a stylesheet <link>, a style
    // attribute that can name a URL) is refused once the count has reached it, since what CSS loads is known only once
    // it has loaded: that errs only toward refusing. A stylesheet already in the view still loads what its rules name for
    // the elements they match, which only its own text bounds (VIEW_MAX_CHARACTERS); each load is charged to the rate.
    const distinctLoads = new Set<string>();
    // The http(s) URLs a render kept, which the load budget was charged with when they were rendered: what the platform
    // reports of one of them is not charged again (below). A subset of distinctLoads.
    const renderedLoads = new Set<string>();
    const CSS_URL = /url\(|image-set\(|@import|\\/i;
    const styleAttributeOf = (element: Element) => call(E.getAttribute, element, ['style']) as string | null;
    // `sheets` and `styles`: the <style>s the renderer kept and the texts of the style attributes it applied, as written
    // (RenderContext.sheets and css).
    const cssMayLoad = (fragment: DocumentFragment, sheets: readonly Element[], styles: readonly string[]) => {
        if (sheets.length > 0) return true;
        const links = call(DocumentFragment.prototype.querySelectorAll, fragment, ['link']) as NodeListOf<Element>;
        if (call(nodeListLength, links, []) as number > 0) return true;
        for (let i = 0; i < styles.length; i++) if (CSS_URL.test(styles[i]!)) return true;
        return false;
    };
    // The URLs of `loads` this view has not loaded yet, once each; throws, before anything is inserted, when they would
    // take the count past the limit, or when the count has reached it and the render carries CSS that can load
    // (cssMayLoad).
    const newLoads = (loads: readonly string[], fragment: DocumentFragment, sheets: readonly Element[], styles: readonly string[]): string[] => {
        const fresh: string[] = [];
        const seen = new Set<string>();
        for (let i = 0; i < loads.length; i++) {
            if (distinctLoads.has(loads[i]!) || seen.has(loads[i]!)) continue;
            seen.add(loads[i]!);
            fresh.push(loads[i]!);
        }
        if (distinctLoads.size + fresh.length > options.maxDistinctUrls) throw new RangeError('VIEW_MAX_DISTINCT_URLS');
        if (distinctLoads.size >= options.maxDistinctUrls && cssMayLoad(fragment, sheets, styles)) throw new RangeError('VIEW_MAX_DISTINCT_URLS');
        return fresh;
    };
    // The loads the CSS an operation applies can make, at most (S73, R5:M-3; class E-net and P), prepaid to the load
    // budget with the operation (viewBudget's `prepay`), as its URL attributes are charged: before the browser can start
    // any of them, which it does when it styles what was inserted. A CSS-borne load charged only when the platform
    // reports it (observeLoads), once its response has ended, would let every render the view applied behind a slow
    // server before the first charge arrived get through, so the first burst would be bounded by the server's latency
    // times the view's render rate, not by the budget.
    // What an operation can add CSS with, and so what is counted (cssLoadBound):
    //   - a render: every style attribute the renderer kept (HTML, SVG and MathML), as written, which it reads as it
    //     walks them (RenderContext.css: no second walk of the fragment), the text of every <style> the renderer kept
    //     (HTML and SVG, RenderContext.sheets: its text, which is all it holds), every <link> with the stylesheet relation
    //     (the renderer keeps only those that name a registered stylesheet, minted: `perSheet`, like an @import, for
    //     what the sheet and its imports name), and, when the target is a <style> or inside one, the fragment's whole
    //     text (a sheet reads its own text children; the rest only counts more);
    //   - a text(): its text, when the target is a <style> or inside one;
    //   - a set(): a textarea's or an output's text, likewise (no sheet reads a grandchild's text, but nothing assumes
    //     that); an input's value is an attribute, never CSS, and a select's is a choice.
    // `perSheet` is VIEW_URLS_PER_SECOND, one second's worth: what an imported or linked sheet names is not known when
    // the operation applies (an admitted origin's sheet is not read at all), and is bounded only by that sheet's text.
    // A second's worth holds the next operation back for at least a second, by when the sheet has loaded and its loads
    // have started and are being reported, so they are charged before the operation after it; and it is as much credit
    // as the budget keeps (viewBudget), so it covers that many of them without a second charge. More would hold back
    // every guest that links a stylesheet for longer, and none of it could be kept as credit; what the sheet loads past
    // it is charged when it is reported, and is the one part of the bound its text alone bounds (VIEW_URLS_PER_SECOND).
    const STYLESHEET_LINK = /(^|[\t\n\f\r ])stylesheet($|[\t\n\f\r ])/i;
    const relOf = (element: Element) => call(E.getAttribute, element, ['rel']) as string | null;
    // Whether `target` is a <style> the view shows, or inside one: a <style> is a `noframes` element in the view (the
    // renderer keeps no other, and no <style> element: sanitizeRender), whose text is a stylesheet's (syncSheets).
    const inStyle = (target: Element) => {
        const body = call(bodyOf, document, []);
        for (let n: Element | null = target; n && n !== body; n = call(parentOf, n, [])) if (call(localNameOf, n, []) === 'noframes') return true;
        return false;
    };
    // The texts are counted as one, joined by newlines, which counts at least what counting each would (a match holds
    // one `(`, at its end, so one that runs across a newline, an escape's whitespace, ends at the next text's first `(`,
    // in place of at most one match of that text), and one count of a long text costs far less than thousands of short.
    const cssLoadsOf = (fragment: DocumentFragment, target: Element, styleAttributes: string[], sheets: readonly Element[]) => {
        const perSheet = options.rates.urls;
        const texts = styleAttributes; // every style attribute the renderer kept, as written (RenderContext.css)
        for (let i = 0; i < sheets.length; i++) texts.push(String(call(textContentOf, sheets[i], [])));
        if (inStyle(target)) texts.push(String(call(textContentOf, fragment, [])));
        let bound = texts.length > 0 ? countLoads(texts.join('\n'), perSheet) : 0;
        const links = call(DocumentFragment.prototype.querySelectorAll, fragment, ['link']) as NodeListOf<Element>;
        const linksLength = call(nodeListLength, links, []) as number;
        for (let i = 0; i < linksLength; i++) if (STYLESHEET_LINK.test(relOf(call(NodeList.prototype.item, links, [i]) as Element) || '')) bound += perSheet;
        return bound;
    };
    // Every load the view's document makes, as the platform reports it (R5:M-3: class P and E-net): its
    // resource timing, which every engine keeps per document and reports for every fetch the document made, whatever
    // named the URL (markup, a stylesheet's url() or image-set(), @import, a style attribute, a font), once its response
    // ended (Chromium and Firefox report failed loads too, WebKit does not). A load the policy refused makes a
    // violation, which the listener above charges (Chromium reports an entry too: such a load is reported twice). Each
    // URL is counted among the distinct ones (VIEW_MAX_DISTINCT_URLS), and each entry but that of a URL a render kept
    // (whose URL attribute was charged when it was rendered) goes to the load budget (VIEW_URLS_PER_SECOND): it takes
    // from the credit of the CSS the view prepaid first (cssLoadsOf; S73), and is charged once that is spent.
    // So every load is charged at least once whether or not the renderer's model of what loads is right: what it kept
    // is charged when it is rendered (one that fails in WebKit too), what CSS it applied can load
    // is prepaid then, and what neither covered (a stylesheet's loads past its allowance, a rule of one already in the
    // view) or what it wrongly expected to be refused is charged when the platform reports it. A report arrives once
    // the response has ended, so only the prepayment holds a render back before its loads start: a report alone would
    // let the renders made meanwhile behind a slow server go through (R5:M-3, S73). The renderer's
    // drop of the URLs the policy would refuse saves the browser that work, and is no part of the bound. The observer
    // runs only when there are entries: nothing per frame, nothing while the view loads nothing. The document's own
    // buffer is emptied as entries arrive (nothing here reads it), so it holds none of them.
    const httpUrl = /^https?:/i;
    const observeLoads = () => {
        const named = typeof PerformanceEntry === 'function' ? Object.getOwnPropertyDescriptor(PerformanceEntry.prototype, 'name') : undefined;
        if (typeof PerformanceObserver !== 'function' || !named || !named.get) return; // all three engines have them (Node's, under jsdom, not)
        const clearTimings = Performance.prototype.clearResourceTimings;
        const entriesOf = PerformanceObserverEntryList.prototype.getEntries;
        const nameOf = named.get;
        const observer = new PerformanceObserver((list) => {
            const entries = call(entriesOf, list, []) as PerformanceEntry[];
            let unrendered = 0;
            for (let i = 0; i < entries.length; i++) {
                const name = String(call(nameOf, entries[i], []));
                const hash = name.indexOf('#');
                const load = hash < 0 ? name : name.slice(0, hash);
                if (renderedLoads.has(load)) continue;
                unrendered++;
                if (httpUrl.test(load)) distinctLoads.add(load);
            }
            budget.observed(unrendered, performance.now());
            if (clearTimings) call(clearTimings, performance, []);
        });
        observer.observe({ type: 'resource', buffered: true });
    };

    // The one rule for a URL in the view (keepsUrl, css-references.ts; BD7:ISO-1) over the URLs this view minted: for a
    // position of markup (`keepsMarkup`: every one loads, so no fragment), and for CSS, with only the URLs it may keep
    // (`keptCss`, sanitizeRender's, and what an operation puts into a <style> or inside one, or sets with set({ css })):
    // each one dropped goes to `refused` with its directive, as the renderer's own.
    const keeps = (url: string, property: string, text: boolean) => keepsUrlRule(url, isMinted, property, text);
    const keepsMarkup = (url: string) => keepsUrlRule(url, isMinted);
    // And no text nested deeper than VIEW_MAX_CSS_DEPTH reaches a parser (BD9:LIM-2): the scan that reads its URLs reads its
    // depth (cssReferences, `outline`), and a text past the cap throws before anything of its operation is changed, which
    // ends the sandbox (`cssTooDeep`, below).
    const keptCss = (css: string, dropped: [kind: string, url: string][], property: string) => {
        const outline = { depth: 0 };
        const scanned: typeof scanCss = (source, scope, of = '') => scanCss(source, scope, of, outline);
        const kept = keepCss(css, scanned, keeps, dropped as [kind: 'style' | 'font' | 'image', url: string][], property);
        if (outline.depth > options.maxCssDepth) throw new RangeError('VIEW_MAX_CSS_DEPTH');
        return kept;
    };
    const cssInto = (text: string, refused: [directive: string, url: string][], property = ''): string => {
        const dropped: [string, string][] = [];
        const kept = keptCss(text, dropped, property);
        for (let i = 0; i < dropped.length; i++) refused.push([directiveOfKind(dropped[i]![0]), reportedUrl(dropped[i]![1])]);
        return kept;
    };
    const reportAll = (refused: [directive: string, url: string][]) => {
        for (let i = 0; i < refused.length; i++) reportViolation(refused[i]![0], refused[i]![1]);
    };

    // The guest's markup as the parser gets it (S74, class A: INHERITED_CONTEXT.cspReporting; style-markup.ts): with no
    // style attribute and no <style> element in it, so that the parse makes no inline style the host page's policy
    // checks (Chromium and WebKit check a style attribute as they parse it, in the template too). The nonce is drawn per render, and
    // drawn again in the unlikely case that the markup holds it; `markup` is null where nothing had to be renamed.
    const randomSource = g.crypto;
    const randomValues = randomSource.getRandomValues;
    const nonceFor = (html: string): string => {
        for (;;) {
            const words = call(randomValues, randomSource, [new Uint32Array(3)]) as Uint32Array;
            let nonce = 'w';
            for (let i = 0; i < words.length; i++) nonce += words[i]!.toString(36);
            if (!new RegExp(nonce, 'i').test(html)) return nonce;
        }
    };
    type ParserInput = { text: string; markup: StyleMarkup | null };
    const parserInput = (html: string): ParserInput => {
        const markup = encodeStyles(nonceFor(html));
        const text = markup.encode(html);
        return { text, markup: text === html ? null : markup };
    };

    // The guest's stylesheets (S74, class A: INHERITED_CONTEXT.cspReporting; docs/research/25_cssom_styles/README.md).
    // A <style> element is an inline style that the host page's style-src checks and reports to its endpoint; a
    // constructed stylesheet, adopted, is none, on every engine. So each <style> the view shows is a `noframes` element
    // holding its text (sanitizeRender), and its rules are a constructed stylesheet of this document's. The document's
    // adopted stylesheets are those sheets in the tree order of their elements (`sheetOrder`), so they cascade among
    // themselves in the order of the markup, as <style> elements would, and all of them after the document's own
    // stylesheets: the still stylesheet (VIEW_STILL_STYLE, which must stay the first layer) and every stylesheet <link>.
    // A sheet has its element's `media`, and no rules where an SVG <style>'s `type` is not CSS, as an element's own sheet
    // would; it has no `@import` (a constructed stylesheet has none), and no `title` makes it an alternative one.
    // Every operation that changes an element's content keeps them in step at its end, in one place (`sheetsAfter`, BD7:LIM-4):
    // the sheets of the <style>s that left the body go, those of the ones a render kept (RenderContext.sheets) take their
    // place, and a <style> whose text changed (a text() or a render into it) gets its new rules; so a text() or a
    // set({ value }) over an element that held a <style> takes its sheet away, as a render over it does. A change no
    // operation made (`forget`, the body's observer) has the next one read them from the body again.
    // Without constructable stylesheets (none of the engines the library supports lacks them) no guest stylesheet applies.
    const sheets = new Map<Element, CSSStyleSheet>();
    let sheetOrder: Element[] = [];
    let sheetsStale = false;
    const SheetConstructor = g.CSSStyleSheet as typeof CSSStyleSheet | undefined;
    const replaceSync = SheetConstructor && SheetConstructor.prototype.replaceSync;
    const adoptedDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'adoptedStyleSheets');
    const adoptSheets = adoptedDescriptor && adoptedDescriptor.set;
    const comparePosition = Node.prototype.compareDocumentPosition;
    const following = Node.DOCUMENT_POSITION_FOLLOWING;
    const CSS_TYPE = /^(text\/css)?$/i;
    const sheetText = (element: Element) => (CSS_TYPE.test(call(E.getAttribute, element, ['type']) || '') ? String(call(textContentOf, element, [])) : '');
    const sheetOf = (element: Element): CSSStyleSheet | null => {
        const known = sheets.get(element);
        if (known || !SheetConstructor || !replaceSync) return known || null;
        const sheet = new SheetConstructor({ media: call(E.getAttribute, element, ['media']) || '' });
        call(replaceSync, sheet, [sheetText(element)]);
        sheets.set(element, sheet);
        return sheet;
    };
    const adopt = () => {
        const list: CSSStyleSheet[] = [];
        for (let i = 0; i < sheetOrder.length; i++) {
            const sheet = sheetOf(sheetOrder[i]!);
            if (sheet) list.push(sheet);
        }
        if (adoptSheets) call(adoptSheets, document, [list]);
    };
    // The <style>s the body holds, read from it: those the view made a sheet for, or is about to (`added`), in tree order.
    const readSheets = (added: readonly Element[]) => {
        const body = call(bodyOf, document, []);
        const ours = new Set<Element>(added);
        sheets.forEach((_sheet, element) => ours.add(element));
        const found = body ? call(E.querySelectorAll, body, ['noframes']) as NodeListOf<Element> : null;
        const length = found ? call(nodeListLength, found, []) as number : 0;
        const order: Element[] = [];
        // the ones still in the body, as a set: a sheet whose element is not in it goes, each looked up once (BD9:LIM-5)
        const inBody = new Set<Element>();
        for (let i = 0; i < length; i++) {
            const element = call(NodeList.prototype.item, found, [i]) as Element;
            if (!ours.has(element)) continue;
            order.push(element);
            inBody.add(element);
        }
        sheets.forEach((_sheet, element) => {
            if (!inBody.has(element)) sheets.delete(element);
        });
        sheetOrder = order;
        sheetsStale = false;
        adopt();
    };
    // After a render into `target` (not a <style>): the sheets of the <style>s it replaced (out of the body now) are
    // dropped, and those of the ones it kept (`added`, in tree order) take their place, before the first <style> that
    // follows the target.
    const syncSheets = (target: Element, added: readonly Element[]) => {
        if (sheetsStale) {
            readSheets(added);
            return;
        }
        const body = call(bodyOf, document, []);
        const kept: Element[] = [];
        let at = -1;
        for (let i = 0; i < sheetOrder.length; i++) {
            const element = sheetOrder[i]!;
            if (!call(containsNode, body, [element])) {
                sheets.delete(element);
                continue;
            }
            if (at < 0 && ((call(comparePosition, target, [element]) as number) & following) !== 0) at = kept.length;
            kept.push(element);
        }
        if (kept.length === sheetOrder.length && added.length === 0) return;
        if (at < 0) at = kept.length;
        sheetOrder = kept.slice(0, at).concat(added, kept.slice(at));
        adopt();
    };
    // After `target`'s text changed, where it is a <style> or inside one: its sheet's rules are its new text.
    const refreshSheet = (target: Element) => {
        if (sheetsStale) readSheets([]);
        const body = call(bodyOf, document, []);
        for (let n: Element | null = target; n && n !== body; n = call(parentOf, n, [])) {
            const sheet = sheets.get(n);
            if (sheet && replaceSync) call(replaceSync, sheet, [sheetText(n)]);
        }
    };
    // The guest's sheets after an operation that changed `target`'s content (a render, a text(), a set({ value })), and
    // `added`, the <style>s a render kept: the one place they follow the document (BD7:LIM-4), whatever the operation.
    const sheetsAfter = (target: Element, added: readonly Element[]) => {
        syncSheets(target, added);
        if (inStyle(target)) refreshSheet(target);
    };

    // template.innerHTML parses into an inert fragment (no script runs, nothing loads); the renderer cleans
    // it; replaceChildren MOVES its nodes into the document (A2) — never a clone or an import. The renderer gets the
    // room the view's budget leaves (BR:ST2): the body's elements outside the target stay, the target's own
    // are replaced, and the target's depth below the body counts; past it the renderer throws before insertion.
    const apply = (input: ParserInput, into: string | null) => {
        const body = call(bodyOf, document, []);
        const target = into === null ? body : call(D.getElementById, document, [into]);
        if (!target || !body || (target !== body && !call(containsNode, body, [target]))) return;
        wroteInto(target); // the reveal check
        const template = call(D.createElement, document, ['template']) as HTMLTemplateElement;
        trusted((value) => { template.innerHTML = value as string; }, input.text, 'createHTML');
        const before = counts(body);
        const ownElements = target === body ? before.elements : countOf(target);
        const ownCharacters = target === body ? before.characters : innerLength(target);
        const ownUrls = target === body ? before.urls : urlsOf(target);
        let depth = 0;
        for (let n = target; n !== body; n = call(parentOf, n, [])) depth++;
        const context: RenderContext = { target: String(call(localNameOf, target, [])), animating: switches.animations ? [] : animatingProperties(), origins: viewOrigins, refused: [], urls: 0, loads: [], css: [], dropped: [], sheets: [] };
        if (input.markup) context.markup = input.markup;
        context.controlName = names.name;
        context.links = viewLinks;
        context.marked = [];
        const room = { elements: options.render.maxElements - (before.elements - ownElements), depth: options.render.maxDepth - depth, urls: options.render.maxUrls - (before.urls - ownUrls) };
        let kept = sanitize(template.content, fileOf, keepsMarkup, keptCss, options.render, switches, room, context);
        if (inStyle(target)) {
            // into a <style>: what the sheet reads is text, so the render puts its text there, with only the URLs it may
            // keep, and nothing else (the renderer leaves no element inside a style; S74)
            call(setTextContent, template.content, [cssInto(String(call(textContentOf, template.content, [])), context.refused)]);
            kept = 0;
            context.urls = 0;
            context.loads.length = 0;
            context.css!.length = 0;
            context.sheets!.length = 0;
            context.marked!.length = 0;
        }
        const fresh = newLoads(context.loads, template.content, context.sheets!, context.css!);
        // The characters the body would hold (R1:R1-1): its serialization outside the target, plus the cleaned fragment's
        // (what the target's serialization becomes: the same nodes, moved; never more, and less only inside a raw-text
        // element, whose text is not escaped). Counted on the browser's own serializer, after the renderer, so
        // attributes it dropped and elements it unwrapped never count. Once inserted, the target is measured again, so
        // the count is what the body serializes to, exactly.
        if (before.characters - ownCharacters + innerLength(template) > options.render.maxCharacters) throw new RangeError('VIEW_MAX_CHARACTERS');
        if (!switches.animations) stillNamedIn(context.sheets!); // the still rules its stylesheets need, before they apply
        const css = cssLoadsOf(template.content, target, context.css!, context.sheets!); // before the move empties the fragment
        call(E.replaceChildren, target, [template.content]);
        for (let i = 0; i < context.marked!.length; i++) linkIndex.set(context.marked![i]![0], context.marked![i]![1]);
        settle(target);
        sheetsAfter(target, context.sheets!);
        urlWork += context.urls;
        cssWork += css;
        for (let i = 0; i < context.loads.length; i++) renderedLoads.add(context.loads[i]!);
        for (let i = 0; i < fresh.length; i++) distinctLoads.add(fresh[i]!);
        reportAll(context.refused);
        // what the applied render dropped, for its acknowledgement (BD5:NEW-3): at most two short codes
        for (let i = 0; i < context.dropped!.length; i++) if (renderDropped.indexOf(context.dropped![i]!) < 0) renderDropped.push(context.dropped![i]!);
        if (bodyCharacters === null) return;
        bodyCharacters = before.characters - ownCharacters + innerLength(target);
        bodyElements = before.elements - ownElements + kept;
        bodyUrls = before.urls - ownUrls + context.urls;
    };

    // sandboxView.text() and set() (R1:R4-5). The element is found as a render's target is, by id inside
    // the body (never the body itself, never the bootstrap's own head), and an id that names nothing is dropped, like a
    // render to a missing target. What either leaves in the body is counted against the view's characters as the
    // browser serializes it, over the document it would leave (R1:R1-1), before anything changes.
    const elementInBody = (id: string): Element | null => {
        const body = call(bodyOf, document, []);
        const target = call(D.getElementById, document, [id]);
        return target && body && target !== body && call(containsNode, body, [target]) ? target : null;
    };
    const HTML_NS = 'http://www.w3.org/1999/xhtml';
    const namespaceOf = getter(Element.prototype, 'namespaceURI');
    const setTextContent = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!.set!;
    const setter = (proto: object, name: string) => Object.getOwnPropertyDescriptor(proto, name)!.set!;
    const inputValue = setter(HTMLInputElement.prototype, 'value');
    const inputChecked = setter(HTMLInputElement.prototype, 'checked');
    const inputType = getter(HTMLInputElement.prototype, 'type');
    const textareaValue = setter(HTMLTextAreaElement.prototype, 'value');
    const selectValue = setter(HTMLSelectElement.prototype, 'value');
    const outputValue = setter(HTMLOutputElement.prototype, 'value');
    const focusElement = HTMLElement.prototype.focus;
    const setScrollTop = setter(Element.prototype, 'scrollTop');
    // css: inline properties of one element, any namespace's (research 23), from VIEW_STYLE_PROPERTIES only (checked by the
    // prelude and again in fieldsOf); null removes one. What the style attribute grows by counts against the view's
    // characters like a value, and is refused past it, the element left as it was; what the values can load is prepaid
    // like a style attribute's (cssLoadBound), and refused once the view has loaded VIEW_MAX_DISTINCT_URLS.
    const inlineStyle = (proto: any) => {
        const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'style') : undefined;
        return descriptor && descriptor.get ? descriptor.get : null;
    };
    const styleGetters = [inlineStyle(HTMLElement.prototype), inlineStyle(g.SVGElement && g.SVGElement.prototype), inlineStyle(g.MathMLElement && g.MathMLElement.prototype)];
    const setProperty = CSSStyleDeclaration.prototype.setProperty;
    const removeProperty = CSSStyleDeclaration.prototype.removeProperty;
    const setCssText = setter(CSSStyleDeclaration.prototype, 'cssText');
    // Each value with only the URLs it may keep, as a style attribute the renderer keeps (cssInto, keepsUrl; S74,
    // BD7:ISO-1): every other one becomes `""` and is reported as refused, so set() loads nothing the renderer would not.
    // Read before the set changes anything: a value nested past VIEW_MAX_CSS_DEPTH throws, and the set applies nothing.
    const keptValues = (given: Record<string, string | null>, refused: [directive: string, url: string][]) => {
        const names = Object.keys(given);
        const css: Record<string, string | null> = {};
        for (let i = 0; i < names.length; i++) {
            const value = given[names[i]!];
            css[names[i]!] = typeof value === 'string' ? cssInto(value, refused, names[i]!) : null;
        }
        return css;
    };
    // `css`: the values as keptValues answered them.
    const applyCss = (target: Element, css: Record<string, string | null>) => {
        let style: CSSStyleDeclaration | null = null;
        for (let i = 0; !style && i < styleGetters.length; i++) {
            try {
                if (styleGetters[i]) style = call(styleGetters[i]!, target, []) as CSSStyleDeclaration;
            } catch {
                // not an element of that interface
            }
        }
        if (!style) return;
        const names = Object.keys(css);
        let loads = 0;
        for (let i = 0; i < names.length; i++) {
            const value = css[names[i]!];
            if (value === null || value === undefined) continue;
            if (distinctLoads.size >= options.maxDistinctUrls && CSS_URL.test(value)) throw new RangeError('VIEW_MAX_DISTINCT_URLS');
            loads += countLoads(value, options.rates.urls);
        }
        const before = counts(call(bodyOf, document, []));
        const old = styleAttributeOf(target);
        for (let i = 0; i < names.length; i++) {
            const value = css[names[i]!];
            if (value === null || value === undefined) call(removeProperty, style, [names[i]]);
            else call(setProperty, style, [names[i], value]);
        }
        const change = valueAttributeLength(styleAttributeOf(target), 'style') - valueAttributeLength(old, 'style');
        if (before.characters + change > options.render.maxCharacters) {
            // the declaration as it was, set through the CSSOM like every guest style (never the attribute: sanitizeRender)
            if (old === null) call(E.removeAttribute, target, ['style']);
            else call(setCssText, style, [old]);
            settle(target, 'style');
            throw new RangeError('VIEW_MAX_CHARACTERS');
        }
        settle(target, 'style');
        cssWork += loads;
        if (bodyCharacters !== null) bodyCharacters = before.characters + change;
    };
    const setScrollLeft = setter(Element.prototype, 'scrollLeft');
    const hasFocus = D.hasFocus;

    // The reveal check (INHERITED_CONTEXT.scrollPosition; BD12:EMBEDDER-1, BD12:EMBEDDER-3). At the user's key, edit or
    // composition the browser reveals the focused element, or its caret, through every scrolling ancestor, the host page's
    // viewport included. A guest that moved the focused field into the part of its box outside the window (a style, a
    // render, a rule on `:focus` or `:has(:focus)`, an animation) would so choose how far the host page scrolls under the
    // user's pointer. So the default action of each such event (VIEW_REVEAL_EVENTS) reaches the focused element only while
    // the element is where the user's own act put focus on it (its box at their press or drop on it or on what it holds,
    // or as focus landed on it by their Tab or a radio's arrow key), or where the browser has since reported it wholly
    // visible in the window (an IntersectionObserver, whose implicit root is the top-level viewport from any frame);
    // otherwise the view cancels the event and withdraws focus, before the browser acts. The user's act anchors the focus
    // it gives, not the element: the anchor is taken as that focus lands (or at a press on the element already focused)
    // and dropped when focus leaves the element, when the view focuses anything itself (focusInView), and when an
    // operation of the guest's writes into the element or what holds it (`wroteInto`: a value, a style, a scroll, a
    // render or a text), which can move the caret inside a box that did not move. A box is the element's border box
    // in the view's viewport, its scrollers' offsets in: a box with an offset taken out would stay the same while a
    // guest moved the field by clamping that offset (a scroller's content or size changed). The user's own scroll of the
    // host page leaves every box as it was; their scroll of a scroller of the view's moves the field, which takes keys
    // again once the browser has seen it whole. The keys that move focus to another control (VIEW_FOCUS_KEYS) stay with
    // the browser: its reveal of the control they land on is the user's own navigation (the owner's decision, BD12:EMBEDDER-3).
    type Box = { left: number; top: number; width: number; height: number };
    const boxOf = (element: Element): Box => {
        const rect = call(getRect, element, []);
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    const slack = options.reveal.slack;
    const sameBox = (a: Box, b: Box) => Math.abs(a.left - b.left) < slack && Math.abs(a.top - b.top) < slack && Math.abs(a.width - b.width) < slack && Math.abs(a.height - b.height) < slack;
    type Placed = { element: Element; box: Box };
    // The focused element where the user's own act put focus on it, with its box then; null once that focus has ended.
    let anchor: Placed | null = null;
    // The user's latest press or drop, until the focus it gives lands or the act is over: its target and each ancestor,
    // one of which the press focuses, each with its box then, before that focus applies any rule of the guest's.
    let pressChain: Placed[] | null = null;
    const pressedPlace = (element: Element): Placed | null => {
        for (let i = 0; pressChain !== null && i < pressChain.length; i++) if (pressChain[i]!.element === element) return pressChain[i]!;
        return null;
    };
    const anchorAt = (event: Event) => {
        if (!event.isTrusted) return;
        navigating = false;
        const chain: Placed[] = [];
        for (let n: any = event.target; n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) chain.push({ element: n, box: boxOf(n) });
        pressChain = chain;
        // a press on (or in) the element already focused keeps focus there, and lands no new one
        const focused = focusedElement();
        const place = focused === null ? null : pressedPlace(focused);
        if (place !== null) anchor = place;
    };
    // `navigating`: a trusted key of VIEW_FOCUS_KEYS was pressed, until the focus it moves lands (an engine may move it
    // after the key's own task), its key is released, the user acts otherwise, or the view focuses anything itself
    // (focusInView); the focus it lands is anchored with its box as it landed.
    let navigating = false;
    // An anchor whose focus left with the window's (the user went to another window or to the host page), restored only
    // when the window's focus returns to that same element, as the browser restores it.
    let resumable: Placed | null = null;
    let windowLeft = false;
    // The focused element where the browser last reported it wholly visible in the window, while the view watches it;
    // dropped at the first report that it is not (BD12:EMBEDDER-1).
    let seen: Placed | null = null;
    const holdsReveal = (element: Element): boolean => {
        const box = boxOf(element);
        if (anchor !== null && anchor.element === element && sameBox(anchor.box, box)) return true;
        return seen !== null && seen.element === element && sameBox(seen.box, box);
    };
    // An operation of the guest's wrote into `target`: an anchor on it or inside it does not hold after it, since what was
    // written can move the caret inside a box that did not move (INHERITED_CONTEXT.scrollPosition, `caretInField`). A
    // field the browser has seen whole keeps taking keys: its caret is inside a box wholly in the window.
    const wroteInto = (target: Element) => {
        if (anchor !== null && (anchor.element === target || call(containsNode, target, [anchor.element]))) anchor = null;
        if (resumable !== null && (resumable.element === target || call(containsNode, target, [resumable.element]))) resumable = null;
    };
    const isRadioInput = (element: Element) => call(namespaceOfElement, element, []) === HTML && call(localNameOf, element, []) === 'input' && call(inputTypeOf, element, []) === 'radio';
    const movesFocus = (event: any, focused: Element | null): boolean => {
        if (event.type !== 'keydown') return false;
        if (options.reveal.focusKeys.anywhere.indexOf(event.key) >= 0) return true;
        return focused !== null && options.reveal.focusKeys.radio.indexOf(event.key) >= 0 && isRadioInput(focused);
    };
    // The focused element of the view's document, or null when none is (the body or the root holds focus).
    const focusedElement = (): Element | null => {
        const focused = call(activeElementOf, document, []) as Element | null;
        if (!focused || focused === call(bodyOf, document, []) || focused === call(rootOf, document, [])) return null;
        return focused;
    };
    // Focus withdrawn: the platform's blur of the element's own interface (an HTML, SVG or MathML element can hold focus).
    const blurs = [HTMLElement.prototype.blur, g.SVGElement && g.SVGElement.prototype.blur, g.MathMLElement && g.MathMLElement.prototype.blur];
    const withdrawFocus = (element: Element) => {
        for (let i = 0; i < blurs.length; i++) {
            if (!blurs[i]) continue;
            try {
                call(blurs[i], element, []);
                return;
            } catch {
                // not an element of that interface
            }
        }
    };
    const checkReveal = (event: any) => {
        if (!event.isTrusted) return;
        const focused = focusedElement();
        if (movesFocus(event, focused)) {
            navigating = true;
            pressChain = null;
            return;
        }
        navigating = false;
        pressChain = null; // the press's own focus has landed by now, or it gave none
        // an event on what is not the focused element (the browser's fill of another field) moves no caret it reveals
        if (focused === null || event.target !== focused) return;
        let holds = false;
        try {
            holds = holdsReveal(focused);
        } catch {
            // anything unexpected: the key does not reach the element, fail closed
        }
        if (holds) return;
        event.preventDefault();
        withdrawFocus(focused);
    };
    // The watch: an IntersectionObserver reports only a crossed threshold, so the focused element is observed afresh
    // whenever its box changed, read once a frame while the view's document has focus. It stops when focus leaves the
    // element or the document, and what was seen is forgotten then: a box that changed unwatched is seen again first.
    const Observer = g.IntersectionObserver; // every engine has it; jsdom does not
    const observeOn = Observer ? Observer.prototype.observe : null;
    const disconnectAll = Observer ? Observer.prototype.disconnect : null;
    let seeing: unknown = null;
    let watched: { element: Element; box: Box } | null = null;
    let watching = false;
    const sawWhole = (entries: any[]) => {
        for (let i = 0; i < entries.length; i++) {
            const entry = entries[i];
            if (watched === null || entry.target !== watched.element) continue;
            const bounds = entry.boundingClientRect;
            const visible = entry.intersectionRect;
            // not whole now (the user scrolled the host page, or the element's frame moved in the window): what was seen
            // holds no more. An anchored field still takes keys after the user's own scroll of the host page: its focus
            // and that scroll are both the user's, and the box they put focus on has not moved.
            if (!entry.isIntersecting || Math.abs(visible.width - bounds.width) >= slack || Math.abs(visible.height - bounds.height) >= slack) {
                if (seen !== null && seen.element === entry.target) seen = null;
                continue;
            }
            seen = { element: entry.target, box: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height } };
        }
    };
    const observe = (element: Element) => {
        if (!Observer) return;
        if (seeing === null) seeing = new Observer(sawWhole, { threshold: [0, 1] });
        call(disconnectAll!, seeing, []);
        call(observeOn!, seeing, [element]);
    };
    const stopWatching = () => {
        watching = false;
        watched = null;
        seen = null;
        if (seeing !== null) call(disconnectAll!, seeing, []);
    };
    const watchFrame = () => {
        const focused = focusedElement();
        if (focused === null || !call(hasFocus, document, [])) {
            stopWatching();
            return;
        }
        const box = boxOf(focused);
        if (watched === null || watched.element !== focused || !sameBox(watched.box, box)) {
            watched = { element: focused, box };
            observe(focused);
        }
        requestAnimationFrame(watchFrame);
    };
    const watchFocused = () => {
        const focused = focusedElement();
        if (focused === null) return;
        if (watched === null || watched.element !== focused) {
            watched = { element: focused, box: boxOf(focused) };
            observe(focused);
        }
        if (watching) return;
        watching = true;
        requestAnimationFrame(watchFrame);
    };
    // The focus that lands: anchored when the user's press or drop, or their navigation, gave it, or when the window's
    // focus returned to the element it left; any other focus is not the user's act, and is not anchored.
    const anchorLanding = (focused: Element): Placed | null => {
        const place = pressedPlace(focused);
        if (place !== null) return place;
        if (navigating) return { element: focused, box: boxOf(focused) };
        if (windowLeft && resumable !== null && resumable.element === focused && call(hasFocus, document, [])) return resumable;
        return null;
    };
    const endPress = (event: Event) => {
        if (event.isTrusted) pressChain = null;
    };
    addEventListener('pointerdown', anchorAt, true);
    addEventListener('drop', anchorAt, true);
    // the press is over: a click follows the focus it gave, on a touch screen too; a drag or a cancel gives none
    addEventListener('click', endPress, true);
    addEventListener('pointercancel', endPress, true);
    addEventListener('dragstart', endPress, true);
    addEventListener('keyup', (event: Event) => {
        if (event.isTrusted) navigating = false;
    }, true);
    addEventListener('focusin', (event: Event) => {
        if (!event.isTrusted) return;
        const focused = focusedElement();
        anchor = focused === null ? null : anchorLanding(focused);
        pressChain = null;
        navigating = false;
        resumable = null;
        windowLeft = false;
        watchFocused();
    }, true);
    addEventListener('focusout', (event: Event) => {
        if (!event.isTrusted || anchor === null || event.target !== anchor.element) return;
        resumable = anchor;
        anchor = null;
    }, true);
    addEventListener('focus', (event: Event) => {
        if (event.isTrusted && event.target === g) watchFocused(); // the window's own focus: the document has it again
    });
    addEventListener('blur', (event: Event) => {
        if (!event.isTrusted || event.target !== g) return;
        navigating = false; // a Tab out of the view lands nothing here
        windowLeft = true;
    });
    for (let i = 0; i < options.reveal.events.length; i++) addEventListener(options.reveal.events[i]!, checkReveal, true);

    // The view's one focus (INHERITED_CONTEXT.scrollPosition, BD11:EMBEDDER-1). A browser scrolls an element it focuses
    // into view through every scrolling ancestor, across frames, the host page's viewport included: a guest whose box is
    // partly outside the window could move the host page under the user's resting pointer, and their next click would
    // land on a control of the host page. So focus moves to an element that is not under the user's pointer only through
    // focusInView (set({ focus }), a label's activation): the platform's focus with `preventScroll`, then the view's own
    // reveal, which brings the target into view within the view's document only, by assigning the scroll offsets of its
    // scrolling ancestors in the view and of the view's own scrolling element, each the least movement that shows it
    // ("nearest"). An assignment to a scroll offset never scrolls an ancestor frame. Nothing else of the bootstrap
    // focuses or scrolls into view (test/unit/view-focus-scroll.test.ts); the browser's interactive validation, the other
    // focus of the browser's own, never runs (`novalidate`, RENDER_FORCED_ATTRIBUTES).
    // How far a scroller whose client box spans [start, start + size) moves to show [from, to): none when it shows it,
    // else the least that does, its start first when it is the larger.
    const nearest = (from: number, to: number, start: number, size: number) => {
        if (from < start) return from - start;
        if (to > start + size) return Math.min(to - (start + size), from - start);
        return 0;
    };
    // A scroller's offsets and sizes, read through the platform's accessors and never as properties of the element: a
    // form's controls shadow the form's own properties by their ids and names (`form.scrollTop` is the control with that
    // id), and the ids are the guest's.
    const scrollTopOf = getter(Element.prototype, 'scrollTop'), scrollLeftOf = getter(Element.prototype, 'scrollLeft');
    const scrollHeightOf = getter(Element.prototype, 'scrollHeight'), scrollWidthOf = getter(Element.prototype, 'scrollWidth');
    const clientHeightOf = getter(Element.prototype, 'clientHeight'), clientWidthOf = getter(Element.prototype, 'clientWidth');
    const clientTopOf = getter(Element.prototype, 'clientTop'), clientLeftOf = getter(Element.prototype, 'clientLeft');
    const measure = (read: () => unknown, element: Element) => call(read, element, []) as number;
    const revealIn = (scroller: Element, box: { left: number; top: number; width: number; height: number }, target: Element) => {
        const rect = call(getRect, target, []);
        const dy = nearest(rect.top, rect.bottom, box.top, box.height);
        const dx = nearest(rect.left, rect.right, box.left, box.width);
        if (dy !== 0) call(setScrollTop, scroller, [measure(scrollTopOf, scroller) + dy]);
        if (dx !== 0) call(setScrollLeft, scroller, [measure(scrollLeftOf, scroller) + dx]);
    };
    const scrolls = (element: Element) => measure(scrollHeightOf, element) > measure(clientHeightOf, element) || measure(scrollWidthOf, element) > measure(clientWidthOf, element);
    // The target's scrolling ancestors in the view, innermost first, then the view's own scrolling element against its
    // viewport (the root's client box).
    const reveal = (target: Element) => {
        const root = call(rootOf, document, []);
        const page = scrollingElementOf ? call(scrollingElementOf, document, []) : root;
        for (let n: any = call(parentOf, target, []); n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            if (n === page || !scrolls(n)) continue;
            const rect = call(getRect, n, []);
            revealIn(n, { left: rect.left + measure(clientLeftOf, n), top: rect.top + measure(clientTopOf, n), width: measure(clientWidthOf, n), height: measure(clientHeightOf, n) }, target);
        }
        if (page && root) revealIn(page, { left: 0, top: 0, width: measure(clientWidthOf, root), height: measure(clientHeightOf, root) }, target);
    };
    const focusInView = (target: Element) => {
        // the view's focus is never the user's act: it ends any anchor, and what it lands is not anchored (the reveal check)
        navigating = false;
        pressChain = null;
        anchor = null;
        resumable = null;
        windowLeft = false;
        const before = call(activeElementOf, document, []);
        call(focusElement, target, [{ preventScroll: true }]);
        if (before !== target && call(activeElementOf, document, []) === target) reveal(target);
    };

    // A label's activation is the view's (BD11:EMBEDDER-1). The browser's own, on a click on an HTML <label> that is not
    // on or inside its labeled control and not on other interactive content inside the label, focuses the control (and
    // so scrolls it into view through the host page) and clicks it. So for the user's trusted click there the view
    // cancels the default in capture (after the link rule: a click it cancelled already is left alone), and does what the
    // browser would have once the click's dispatch has run its course (a listener of the window's bubble phase, the last
    // to hear it, so the guest hears the label's click first, as before): it focuses the control through focusInView and
    // clicks it with the platform's click(), whose events the value model and the forwarder take as the user's
    // (`relaying`). A disabled control takes neither, as with the browser's; a file input opens its picker, the call being
    // inside the user's activation. Where the walk finds interactive content first, the browser activates nothing, and
    // the view leaves the click alone.
    const clickElement = HTMLElement.prototype.click;
    const ALWAYS_INTERACTIVE = ['button', 'details', 'label', 'select', 'textarea', 'embed', 'iframe'];
    // Whether an HTML element is interactive content, as the browser's label activation reads it.
    const interactive = (element: Element, name: string): boolean => {
        if (ALWAYS_INTERACTIVE.indexOf(name) >= 0) return true;
        if (name === 'input') return call(inputType, element, []) !== 'hidden';
        if (name === 'a') return call(E.hasAttribute, element, ['href']);
        if (name === 'img') return call(E.hasAttribute, element, ['usemap']);
        if (name === 'audio' || name === 'video') return call(E.hasAttribute, element, ['controls']);
        return false;
    };
    // The control a click on `target` activates through a label, or null: the nearest HTML label up from it, before any
    // interactive content, whose labeled control is not `target` nor holds it.
    const labelledControl = (target: unknown): Element | null => {
        for (let n: any = target; n && call(nodeTypeOf, n, []) === 1; n = call(parentOf, n, [])) {
            if (call(namespaceOfElement, n, []) !== HTML_NS) continue;
            const name = call(localNameOf, n, []);
            if (name === 'label') {
                const control = call(labelControl, n, []);
                return control && !call(containsNode, control, [target]) ? control : null;
            }
            if (interactive(n, name)) return null;
        }
        return null;
    };
    let labelClick: { event: Event; control: Element } | null = null;
    addEventListener('click', (event: Event) => {
        if (!event.isTrusted || event.defaultPrevented) return;
        let control: Element | null = null;
        try {
            control = labelledControl(event.target);
        } catch {
            event.preventDefault(); // anything unexpected: no activation of the browser's, fail closed
            return;
        }
        if (control === null) return;
        event.preventDefault();
        labelClick = { event, control };
    }, true);
    const activateLabel = (event: Event) => {
        if (labelClick === null || labelClick.event !== event) return;
        const control = labelClick.control;
        labelClick = null;
        focusInView(control);
        relaying = control;
        try {
            call(clickElement, control, []);
        } finally {
            relaying = null;
        }
    };
    addEventListener('click', activateLabel);
    // How many characters `text` is as an element's content, serialized (escaped, as in every element the renderer
    // keeps but <style>, where it is raw text and so shorter: the count is an upper bound there).
    const textLength = (text: string) => {
        const probe = call(D.createElement, document, ['template']) as HTMLTemplateElement;
        call(setTextContent, probe.content, [text]);
        return innerLength(probe);
    };
    // How many characters an attribute `name="…"` (by default `value`) adds to its element's serialization; 0 for none.
    // Counted on an attribute named `value`, whatever `name` is: a style attribute written from guest text is an inline
    // style the host page's policy checks (sanitizeRender), and the escaped value is the same under any name.
    const valueAttributeLength = (value: string | null, name = 'value') => {
        if (value === null) return 0;
        const probe = call(D.createElement, document, ['span']);
        call(E.setAttribute, probe, ['value', value]);
        const length = call(outerHTMLOf, probe, []).length as number;
        work += length;
        return length - '<span></span>'.length - 'value'.length + name.length;
    };
    const assertCharacters = (total: number) => {
        if (total > options.render.maxCharacters) throw new RangeError('VIEW_MAX_CHARACTERS');
    };
    // The element's content becomes one text node holding `text`: assigned, never parsed.
    const replaceText = (target: Element, text: string) => {
        const before = counts(call(bodyOf, document, []));
        const ownCharacters = innerLength(target);
        const ownElements = countOf(target);
        const ownUrls = urlsOf(target);
        assertCharacters(before.characters - ownCharacters + textLength(text));
        call(setTextContent, target, [text]);
        settle(target);
        sheetsAfter(target, []); // a <style> it held is gone, or its own text changed
        if (bodyCharacters === null) return;
        bodyCharacters = before.characters - ownCharacters + innerLength(target);
        bodyElements = before.elements - ownElements;
        bodyUrls = before.urls - ownUrls;
    };
    const applyText = (given: string, into: string) => {
        const target = elementInBody(into);
        if (!target) return;
        wroteInto(target); // the reveal check
        const refused: [string, string][] = [];
        const sheet = inStyle(target);
        const text = sheet ? cssInto(given, refused) : given; // a stylesheet's new text, with only the URLs it may keep
        if (!switches.animations && sheet) stillNamed(text); // a stylesheet's new text
        const css = sheet ? countLoads(text, options.rates.urls) : 0; // a stylesheet's new text (S73)
        replaceText(target, text);
        cssWork += css;
        reportAll(refused);
    };
    // value: an input's (shown, and its value attribute, so the characters it holds are in the serialization and the
    // budget), a textarea's (shown, and its text), a select's (which option), an output's (its text); any other element,
    // or a file input, is left as it is. checked: an input's. focus: only while this document has the user's focus, so
    // a guest can move focus within the sandbox but never take it from the host page (VIEW_FOCUS, refused), and through
    // focusInView, which reveals the target within the view only and never scrolls the host page; a value or checked
    // state in the same set still applies.
    const applySet = (id: string, fields: SetFields) => {
        const target = elementInBody(id);
        if (!target) return;
        wroteInto(target); // the reveal check: a guest's write ends the user's anchor on what it reaches
        const refused: [string, string][] = [];
        // css: each value with only the URLs it may keep, as the renderer's style attributes (keptValues)
        const css = fields.css ? keptValues(fields.css, refused) : null;
        const html = call(namespaceOf, target, []) === HTML_NS;
        const name = call(localNameOf, target, []);
        // a text a sheet could read (see inStyle), with only the URLs it may keep; the renderer leaves no control inside a style
        const value = !html ? undefined : fields.value !== undefined && (name === 'textarea' || name === 'output') && inStyle(target) ? cssInto(fields.value, refused) : fields.value;
        // every CSS text of the set read (keptCss) before anything of it applies
        if (css) applyCss(target, css);
        if (value !== undefined) {
            if (name === 'input' && call(inputType, target, []) !== 'file') {
                const before = counts(call(bodyOf, document, []));
                const change = valueAttributeLength(value) - valueAttributeLength(call(E.getAttribute, target, ['value']));
                assertCharacters(before.characters + change);
                call(E.setAttribute, target, ['value', value]);
                call(inputValue, target, [value]);
                settle(target);
                if (bodyCharacters !== null) bodyCharacters = before.characters + change;
            } else if (name === 'textarea') {
                const css = inStyle(target) ? countLoads(value, options.rates.urls) : 0; // see inStyle
                replaceText(target, value);
                call(textareaValue, target, [value]);
                cssWork += css;
            } else if (name === 'output') {
                const css = inStyle(target) ? countLoads(value, options.rates.urls) : 0;
                replaceText(target, value);
                call(outputValue, target, [value]);
                settle(target);
                cssWork += css;
            } else if (name === 'select') {
                call(selectValue, target, [value]);
            }
        }
        if (fields.checked !== undefined && html && name === 'input') call(inputChecked, target, [fields.checked]);
        reportAll(refused);
        // scroll: the element's own scroll position, any element's (research 23). An assignment to it never scrolls an
        // ancestor, nor the host page; the scroll event it raises is trusted, and is coalesced like the user's.
        const scroll = fields.scroll;
        if (scroll && scroll.top !== undefined) call(setScrollTop, target, [scroll.top]);
        if (scroll && scroll.left !== undefined) call(setScrollLeft, target, [scroll.left]);
        if (fields.focus !== true || !html) return;
        if (!call(hasFocus, document, [])) throw new RangeError('VIEW_FOCUS');
        focusInView(target); // revealed within the view only: never an ancestor frame's scroll (BD11:EMBEDDER-1)
    };

    // At most one flush per animation frame (a timer stands in where frames are throttled), the latest render or text
    // per target; one VIEW_ACK per flush releases the worker's next operation (A4). And at most
    // VIEW_RENDER_CHARACTERS_PER_SECOND characters per second (R1:R1-1), a token bucket charged with each operation's
    // characters (a render's markup, a text, a value) when it is applied, refused or not, and with the characters it
    // serialized (R2:C-4): a flush that the budget does not cover yet waits until it does.
    //
    // And at most VIEW_APPLY_MS_PER_SECOND ms of the view's own time per second (R2:M-3), a second token
    // bucket charged with what the view's work took, measured. Characters are a proxy of the work and the time is the
    // work: within every character budget, re-rendering 37 449 empty elements without pause, or setting a 250 000-character
    // textarea value four times a second (WebKit), keeps the host page's thread 80–95% busy, where the view shares it. A
    // time budget bounds the whole class, whatever makes an operation slow (elements, layout, a control's editor), on the
    // machine it runs on. The rate is a share of one thread: what is left is the host page's. Two measures are charged:
    //   - the flush itself: its operations and the layout they cause, timed. Layout is forced at the end of the flush
    //     (`layout`), so that it is in the measure: WebKit lays a 250 000-character textarea out in 1.3–1.7 s, and does
    //     so before the next frame's callbacks, where the gap meter cannot see it. It is forced by hit testing
    //     (elementFromPoint), which needs the whole document laid out in every engine; WebKit answers body.offsetHeight
    //     and getBoundingClientRect() without laying out content that cannot change the body's box, such as a
    //     textarea's text (measured: 0–1 ms against 1.6–2 s for elementFromPoint);
    //   - the rendering update that shows them (style and paint), measured by the gap meter below.
    // Whether a flush may run is checked when it is about to run, so a charge that arrived after it was scheduled still
    // holds it back. Each is charged in full, however long it took (R5:M-2; viewBudget): a debt floored at one second
    // of the view's time would let an operation of 7.5 s (Chromium's layout of 30 000 restyled elements) be charged
    // 1.2 s and run again every 12.5 s, 53% of the thread, against a budget documented as a long-run share. One
    // operation's own cost is not something a rate can bound (ADR-005); the repeated-overrun rule bounds how often it
    // may be large instead (S72; `judge`, below): an operation, a flush and the rendering update measured after
    // it, that took longer than VIEW_MAX_OPERATION_MS is an overrun, charged in full like any other (one of 9 s holds the
    // view back 45 s), and the second overrun within VIEW_OVERRUN_WINDOW_MS ends the sandbox. So past the first, at most
    // one operation per window costs the thread more than VIEW_MAX_OPERATION_MS, and the long-run share is the rate's.
    //
    // The gap meter (R3:C-2, R3:M-5). The rendering update that shows a flush runs after the animation-frame
    // callbacks of the frame that follows it, and the first task after that frame's callbacks runs only once the update
    // is done: the time from the end of a callback to that task is the update, taken on the machine the view runs on,
    // and charged in full. A flush that ran inside a frame callback (the usual case: `schedule` runs it there) is
    // rendered by that very frame, so the measure starts as the flush ends; one that ran from the timer (frames
    // throttled) asks for the next frame, and the measure starts at the end of its callback. The task is a zero-delay
    // timer, posted from the frame (no clamping applies at that depth). At most one measurement is outstanding:
    // a flush while one is pending is measured by the next frame it asks for when it ends, and the time it took itself,
    // which it charges, is taken out of the measure it ran inside. Nothing runs while the view does nothing: no frame is
    // requested without a flush, and nothing runs per frame while guest animations play (research 16 measured both).
    // The meter never charges time in which no frame ran: a hidden or off-screen view runs no frame in most engines, so
    // its one pending request runs once the view shows again, and measures that frame. A measure across which the
    // document's visibility changed is dropped, neither charged nor counted towards an operation (R5:M-2):
    // a page hidden between the frame and the task throttles the task (Chromium runs a background page's timers once a
    // second), so the measure would hold time in which nothing rendered. Charging the wall time from the flush to a
    // frame callback, past one frame's length, would make a view hidden for 5 s, with one render applied meanwhile,
    // make the next render wait 18.3 s (R3:C-2), and would leave one frame's length uncharged per flush (R3:M-5). Where the
    // view shares the host page's renderer (an in-process frame), the update measured is the whole frame's, and a task of
    // the host page's that the event loop runs before the meter's task is in it too: both are charged to the view and
    // count towards its operation, which slows the guest, and makes it an overrun only past VIEW_MAX_OPERATION_MS: one
    // reason why one overrun does not end the sandbox (VIEW_OVERRUN_WINDOW_MS).
    // A render's `input` is its markup as the view's parser is given it (parserInput), made when the render arrives: what it
    // is charged, and what it parses.
    type Job = { kind: 'render' | 'text' | 'set'; target: string | null; html: string; fields: SetFields | null; input?: ParserInput };
    let pending: Job[] = [];
    let scheduled = false;
    // What a measure's verdict does (viewBudget, the repeated-overrun rule; S72, class P). An overrun that is not
    // the second in its window: the view goes on, its debt holding the next operation back, and says so on its port
    // (VIEW_FIRST_OVERRUN), for the host's one warning per environment (host.ts). The frame needs no budget of its own: one
    // overrun leaves at least 9 s of debt, so at most one is posted per 9 s. The second within the window: the view says
    // so on its port (VIEW_OVERRUN), once, and applies nothing more; the host ends the sandbox with the reason.
    // `stopped`: the view applies nothing more, and forwards no input: the host ends the sandbox.
    let stopped = false;
    const stop = () => {
        stopped = true;
        pending = [];
    };
    const judge = (verdict: ViewVerdict) => {
        if (stopped) return;
        if (verdict === 'overrun') {
            if (viewPort) viewPort.postMessage({ type: 'VIEW_FIRST_OVERRUN' });
            return;
        }
        if (verdict !== 'second-overrun') return;
        stop();
        if (viewPort) viewPort.postMessage({ type: 'VIEW_OVERRUN' });
    };
    // A CSS text of the guest's nested past VIEW_MAX_CSS_DEPTH (keptCss threw, before its operation changed anything): the
    // view says so on its port (VIEW_CSS_TOO_DEEP), once, and applies nothing more; the host ends the sandbox with the
    // reason `cssTooDeep`. The app is refused, never run with that CSS left out.
    const cssTooDeep = () => {
        if (stopped) return;
        stop();
        if (viewPort) viewPort.postMessage({ type: 'VIEW_CSS_TOO_DEEP' });
    };
    const hiddenOf = getter(Document.prototype, 'hidden');
    let visibilityChanges = 0;
    addEventListener('visibilitychange', () => { visibilityChanges++; }, true);
    const IDLE = 0, FRAME = 1, GAP = 2;
    let meter = IDLE; // FRAME: a frame is requested for the measure; GAP: the measure's task is pending
    let meterFrame = 0;
    let unmeasured = false; // a flush happened whose rendering no measure has covered yet
    let unmeasuredFlush = 0; // the longest of those flushes, in ms: the first part of their operation
    let inGap = 0; // ms of flushes that ran while the measure's task was pending, which they charged themselves
    const startGap = () => {
        unmeasured = false;
        const flushed = unmeasuredFlush;
        unmeasuredFlush = 0;
        inGap = 0;
        meter = GAP;
        const gapStart = performance.now();
        const visibility = visibilityChanges;
        setTimeout(() => {
            meter = IDLE;
            const now = performance.now();
            const rendering = now - gapStart - inGap;
            // the operation is the flush and this update; one whose flush alone overran was judged then (settleOperations),
            // and one operation is one overrun, so it is charged here and not judged again
            const shown = visibility === visibilityChanges && !call(hiddenOf, document, []);
            judge(budget.measured(rendering, flushed > options.maxOperation ? 0 : flushed + rendering, now, shown));
            if (unmeasured) measureRendering(false, 0); // a flush ran after the measure started: the next frame renders it
        }, 0);
    };
    // After a flush that took `ms`: `inFrame` when it ran inside a frame callback, so this frame renders it.
    const measureRendering = (inFrame: boolean, ms: number) => {
        unmeasured = true;
        if (ms > unmeasuredFlush) unmeasuredFlush = ms;
        if (meter === GAP) {
            inGap += ms;
            return;
        }
        if (inFrame) {
            if (meter === FRAME) cancelAnimationFrame(meterFrame); // this frame renders the earlier flush too
            startGap();
            return;
        }
        if (meter === FRAME) return;
        meter = FRAME;
        meterFrame = requestAnimationFrame(startGap);
    };
    // Lays the view out now, so that what the operations cost there is in the flush's measure (above).
    const elementFromPoint = D.elementFromPoint; // every engine has it; jsdom does not, and lays nothing out anyway
    const layout = () => {
        if (elementFromPoint) call(elementFromPoint, document, [0, 0]);
    };
    const costOf = (jobs: Job[]) => {
        let cost = 0;
        for (let i = 0; i < jobs.length; i++) {
            const job = jobs[i]!;
            // what the parser is given (BD7:LIM-5: the encoded markup, which a <style> or a style attribute makes longer), or
            // what a text() assigns
            if (job.kind !== 'set') {
                cost += job.input ? job.input.text.length : job.html.length;
                continue;
            }
            cost += (job.fields!.value || '').length;
            const css = job.fields!.css;
            if (!css) continue;
            const names = Object.keys(css);
            for (let k = 0; k < names.length; k++) cost += names[k]!.length + (css[names[k]!] || '').length;
        }
        return cost;
    };
    // After operations that started at `started`: what they serialized and the time they took, layout included, are
    // charged, the operation checked against its limit, and its rendering measured next.
    const settleOperations = (started: number, inFrame: boolean) => {
        budget.charge('characters', work, performance.now()); // what the operations serialized (R2:C-4)
        work = 0;
        budget.charge('urls', urlWork, performance.now()); // the URL-bearing attributes they kept (R4:M-2)
        urlWork = 0;
        budget.prepay(cssWork, performance.now()); // what the CSS they applied can load (S73), before layout starts it
        cssWork = 0;
        layout();
        const now = performance.now();
        const spent = now - started;
        // what the flush took (R2:M-3), judged as soon as it is known: a flush past the limit is an overrun whether or not
        // its rendering is ever measured (a document hidden right after it)
        judge(budget.measured(spent, spent, now, true));
        measureRendering(inFrame, spent); // and what showing it takes
    };
    // Whether a flush's operations can change what a control holds (a render, a text(), a set() of a value or checkedness),
    // and which controls (acceptOperations): every control after a render or a text(), the targets of the set()s otherwise;
    // null when no operation can.
    const changedBy = (jobs: Job[]): ((visit: (element: Element, kind: number) => void) => void) | null => {
        const targets: Element[] = [];
        for (let i = 0; i < jobs.length; i++) {
            const job = jobs[i]!;
            if (job.kind !== 'set') return eachControl;
            if (job.fields!.value === undefined && job.fields!.checked === undefined) continue;
            const target = elementInBody(job.target!);
            if (target) targets.push(target);
        }
        return targets.length > 0 ? eachTarget(targets) : null;
    };
    const flush = (inFrame: boolean) => {
        const jobs = pending;
        pending = [];
        scheduled = false;
        budget.charge('characters', costOf(jobs), performance.now());
        work = 0;
        const started = performance.now();
        const refused: string[] = [];
        let tooDeep = false;
        const operations = () => {
            for (let i = 0; i < jobs.length && !tooDeep; i++) {
                const job = jobs[i]!;
                try {
                    if (job.kind === 'render') apply(job.input!, job.target);
                    else if (job.kind === 'text') applyText(job.html, job.target!);
                    else applySet(job.target!, job.fields!);
                } catch (error: any) {
                    // refused before anything was changed (the renderer, or a budget): this operation is dropped, and the ack
                    // below still releases the next one; one past the view's budget, or a focus the view refused, is named to
                    // the worker, which says so. A CSS text nested past VIEW_MAX_CSS_DEPTH ends the sandbox: nothing more
                    // applies, and no ack is posted.
                    const message = error && error.message;
                    if (message === 'VIEW_MAX_CSS_DEPTH') tooDeep = true;
                    else if (message === 'VIEW_MAX_ELEMENTS' || message === 'VIEW_MAX_DEPTH' || message === 'VIEW_MAX_CHARACTERS' || message === 'VIEW_MAX_URLS' || message === 'VIEW_MAX_DISTINCT_URLS' || message === 'VIEW_FOCUS') refused.push(message);
                }
            }
        };
        // the guest's operations are what a control may hold besides what the user entered (the value model)
        const changed = changedBy(jobs);
        if (changed) acceptOperations(operations, changed);
        else operations();
        if (tooDeep) cssTooDeep();
        settleOperations(started, inFrame);
        const dropped = renderDropped;
        renderDropped = [];
        if (!renderPort || tooDeep) return;
        if (refused.length > 0 && dropped.length > 0) renderPort.postMessage({ type: 'VIEW_ACK', refused, dropped });
        else if (refused.length > 0) renderPort.postMessage({ type: 'VIEW_ACK', refused });
        else if (dropped.length > 0) renderPort.postMessage({ type: 'VIEW_ACK', dropped });
        else renderPort.postMessage({ type: 'VIEW_ACK' });
    };
    const schedule = () => {
        if (scheduled || stopped) return;
        scheduled = true;
        let ran = false;
        let frame = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const run = (inFrame: boolean) => {
            if (ran) return;
            ran = true;
            if (inFrame && timer !== null) clearTimeout(timer);
            if (!inFrame) cancelAnimationFrame(frame);
            if (stopped) return;
            if (budget.owes(performance.now())) {
                // charged since this was scheduled (the rendering of the last flush, a load): wait for the budget again
                scheduled = false;
                schedule();
                return;
            }
            flush(inFrame);
        };
        const wait = budget.wait(costOf(pending), performance.now()); // what the budgets lack now, as a delay
        const start = () => {
            frame = requestAnimationFrame(() => run(true));
            timer = setTimeout(() => run(false), 100);
        };
        if (wait > 0) setTimeout(start, wait);
        else start();
    };
    const isTarget = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= options.maxTarget;
    const isText = (text: unknown) => typeof text === 'string' && text.length <= options.maxRender;
    // A VIEW_SET's fields, each of its type, or null for a malformed one.
    const fieldsOf = (data: any): Job['fields'] => {
        const fields: Job['fields'] = {};
        if (data.value !== undefined) {
            if (!isText(data.value)) return null;
            fields.value = data.value;
        }
        for (const key of ['checked', 'focus'] as const) {
            if (data[key] === undefined) continue;
            if (typeof data[key] !== 'boolean') return null;
            fields[key] = data[key];
        }
        const scroll = data.scroll;
        if (scroll !== undefined) {
            if (!scroll || typeof scroll !== 'object') return null;
            const position: { top?: number; left?: number } = {};
            for (const key of ['top', 'left'] as const) {
                const at = scroll[key];
                if (at === undefined) continue;
                if (typeof at !== 'number' || !isFinite(at)) return null;
                position[key] = at;
            }
            fields.scroll = position;
        }
        const css = data.css;
        if (css !== undefined) {
            if (!css || typeof css !== 'object' || Array.isArray(css)) return null;
            const names = Object.keys(css);
            if (names.length > options.style.maxProperties) return null;
            const checked: Record<string, string | null> = Object.create(null);
            for (let i = 0; i < names.length; i++) {
                const value = css[names[i]!];
                if (!styleProperty(names[i]!, options.style.properties, options.style.maxValue, (text, at) => text.charCodeAt(at))) return null;
                if (value !== null && (typeof value !== 'string' || value.length > options.style.maxValue)) return null;
                checked[names[i]!] = value;
            }
            fields.css = checked;
        }
        return fields;
    };
    const onRender = (event: MessageEvent) => {
        const data = event.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'VIEW_LISTEN') {
            subscribed = Array.isArray(data.types) ? data.types.filter((type: unknown) => options.events.types.indexOf(type as string) >= 0) : [];
            listen(data.marks);
            return;
        }
        if (data.type === 'VIEW_EVENT_ACK') {
            inputAcked();
            return;
        }
        let job: Job | null = null;
        if (data.type === 'VIEW_RENDER') {
            if (isText(data.html) && (data.into === null || isTarget(data.into))) job = { kind: 'render', target: data.into, html: data.html, fields: null, input: parserInput(data.html) };
        } else if (data.type === 'VIEW_TEXT') {
            if (isText(data.text) && isTarget(data.into)) job = { kind: 'text', target: data.into, html: data.text, fields: null };
        } else if (data.type === 'VIEW_SET') {
            const fields = isTarget(data.id) ? fieldsOf(data) : null;
            if (fields) job = { kind: 'set', target: data.id, html: '', fields };
        } else {
            return;
        }
        if (!job) {
            renderPort!.postMessage({ type: 'VIEW_ACK' }); // refused, but never a stall
            return;
        }
        // a render or a text replaces what is pending for its target: the latest wins
        if (job.kind !== 'set') {
            for (let i = 0; i < pending.length; i++) {
                if (pending[i]!.kind !== 'set' && pending[i]!.target === job.target) {
                    pending[i] = job;
                    schedule();
                    return;
                }
            }
        }
        pending.push(job);
        schedule();
    };

    // Content auto-sizing (B6), when the host asks for it: the view has the document, so it measures, exactly
    // as the default bootstrap does, and reports on the view port, which no guest code can reach.
    // The pointer hold's half that only the view can keep (auto-resize.ts): a height is not reported while a press that
    // began in the view lasts, nor until options.pointerQuietMs after the last one ended; the newest is reported then.
    // The guest learns where a touch is only from the presses the view forwards, and the host page sees no event of a
    // touch on the view in Chromium and WebKit.
    const startAutoResize = () => {
        if (typeof ResizeObserver !== 'function') return;
        let lastHeight = -1;
        let held: ReturnType<typeof setTimeout> | null = null;
        const report = () => {
            held = null;
            const wait = pressed.size > 0 ? options.pointerQuietMs : pressEndedAt + options.pointerQuietMs - performance.now();
            if (wait > 0) {
                held = setTimeout(report, wait);
                return;
            }
            const height = lastHeight;
            toHost({ type: 'RESIZE', height });
        };
        const measure = () => {
            const root = call(rootOf, document, []);
            if (!root) return;
            const box = Math.ceil(root.getBoundingClientRect().height);
            const height = root.scrollHeight > root.clientHeight ? Math.max(box, root.scrollHeight) : box;
            if (height === lastHeight) return;
            lastHeight = height;
            if (held === null) report();
        };
        const observer = new ResizeObserver(measure);
        observer.observe(call(rootOf, document, []));
        const body = call(bodyOf, document, []);
        if (body) observer.observe(body);
    };

    // What sealed mode's view found (BUILD_FINDINGS, VIEW_FINDINGS): each of its names, true but the one `found`.
    const viewFindings = (found: string): Record<string, boolean> => {
        const out: Record<string, boolean> = {};
        for (let i = 0; i < options.findings.view.length; i++) out[options.findings.view[i]!] = options.findings.view[i] !== found;
        return out;
    };

    // The verdicts the view hands on from its worker's first message (WORKER_VERDICTS): for each of `names`, true only
    // where the worker said exactly true, of its gates' verdicts (`field` 'verdicts') or its findings ('findings').
    const verdictsOf = (data: any, names: readonly string[], field: 'verdicts' | 'findings' = 'verdicts'): Record<string, boolean> => {
        const has = Object.prototype.hasOwnProperty;
        const frame = data !== null && typeof data === 'object' && data.type === 'WORKER_VERDICTS' ? data : null;
        const said = frame === null ? null : frame[field];
        const given = said !== null && typeof said === 'object' ? said : {};
        const out: Record<string, boolean> = {};
        for (let i = 0; i < names.length; i++) {
            const name = names[i]!;
            out[name] = has.call(given, name) && given[name] === true;
        }
        return out;
    };

    addEventListener('message', (event: MessageEvent) => {
        if (initialised || event.source !== parent.parent) return;
        const data = event.data;
        // strict mode's host page prepared the worker's source; sealed mode's gives the library's prelude, and the app's
        // files and entry, which this view joins (view-passes.ts)
        const sealedInit = sealed && data && typeof data.workerPrelude === 'string' && Array.isArray(data.appFiles) && /^[A-Za-z_$][\w$]*$/.test(String(data.entryDone));
        const givenEntry = sealedInit ? data.entry : '';
        const entryPath = typeof givenEntry === 'string' ? givenEntry : '';
        if (!data || data.type !== 'INIT_VIEW' || !(sealed ? sealedInit : typeof data.workerSource === 'string') || event.ports.length !== 2) return;
        event.stopImmediatePropagation();
        initialised = true;
        const logicPort = event.ports[0]!;
        viewPort = event.ports[1]!;
        // Another policy found after the announcement and before this message (policy-check.ts): said first, and nothing
        // of the app is shown and no worker is started; the host ends the build.
        if (sealed && (foundPolicies.enforce || foundPolicies.report)) {
            viewPort.postMessage({ type: 'VIEW_POLICY', policy: policyVerdicts() });
            return;
        }
        viewPort.onmessage = (message: MessageEvent) => {
            const m = message.data;
            if (m && m.type === 'VIEW_PING' && typeof m.n === 'number') viewPort!.postMessage({ type: 'VIEW_PONG', n: m.n });
            // A guest write the host recorded (R1:R4-4), answered once shown: the host tells the guest its write stands only
            // then, so a render after `await sandboxFiles.write()` finds the URL here.
            if (m && m.type === 'VIEW_WRITE' && typeof m.id === 'number') {
                showWrite(m.path, m.mime, m.bytes);
                viewPort!.postMessage({ type: 'VIEW_WRITTEN', id: m.id });
            }
        };
        // The Trusted Types probe (R2:C-6), before the check-in: where this document requires Trusted Types
        // (assigning a string to a sink throws a TypeError), the policy is created now, and a host page whose
        // trusted-types directive does not name it is told so, on this port, with the reason the element gives for it.
        // The host page may never have needed the policy itself (its own default policy took the element's strings, and
        // a default policy is the host page's object, not this document's), so only this side can find out. Without the
        // probe the refusal would surface later as "the guest entry failed to start", after 'ready'.
        if (!trustedTypesReady()) {
            viewPort.postMessage({ type: 'TRUSTED_TYPES_REFUSED' });
            return;
        }
        // Sealed mode's passes over the app's files (view-passes.ts; design 03, "A thinner host"), before anything of the
        // app is shown and before any file is made: the stylesheets' slots and the URLs the one rule cuts, their depth,
        // which past VIEW_MAX_CSS_DEPTH ends the build here, and the bound on what the files hold so rewritten
        // (MAX_REWRITTEN_BYTES), past which it ends too (VIEW_FINDINGS), before the check-in, so the build is never `ready`.
        // Strict mode's host page made the same files (files.ts).
        const plan = sealed ? planFiles(data.appFiles, options.appFiles, scanCss, keepsUrlRule) : null;
        if (plan !== null && plan.tooDeep) {
            viewPort.postMessage({ type: 'VIEW_FINDINGS', findings: viewFindings('cssDepth') });
            return;
        }
        if (plan !== null && plan.bytes > options.appFiles.maxBytes) {
            viewPort.postMessage({ type: 'VIEW_FINDINGS', findings: viewFindings('viewFiles') });
            return;
        }
        // The check-in (R1:R3-1): the first frame on the view port, which only this bootstrap holds. The
        // host is 'ready' on it, never on the frame's load alone, which fires also when this script did not run.
        // It carries whether the host page's style-src refuses the wrapper's style (wrapperStyleInForce), which only this
        // side can see (frame-documents.ts, WRAPPER_STYLE), and the view's size: the host warns where the refusal leaves
        // the view 150 px high in a taller frame.
        // The view's switches (RenderSwitches), from the element's configuration: anything but a literal true is false,
        // the safe side of each. With animations off, the still stylesheet goes in first (stillStyleInForce); where the
        // host page's policy refused it, the guest's stylesheets go instead, and the check-in says so (the host warns).
        switches = { animations: data.allowAnimations === true, autoplay: data.allowAutoplay === true, stylesheets: true };
        viewOrigins = originsOf(data.origins);
        viewLinks = linksOf(data.links);
        const stillRefused = !switches.animations && !stillStyleInForce();
        if (stillRefused) switches.stylesheets = false;
        const wrapperRefused = !wrapperStyleInForce();
        viewPort.postMessage({ type: 'VIEW_READY', width: g.innerWidth, height: g.innerHeight, stillStyleRefused: stillRefused || undefined, wrapperStyleRefused: wrapperRefused || undefined });
        for (let i = 0; i < outbox.length; i++) viewPort.postMessage(outbox[i]);
        outbox.length = 0;

        // What sealed mode's view noted of the app's stylesheets, for the element's warnings (host.ts, viewFileNoteWarning).
        if (plan !== null && plan.notes.length > 0) viewPort.postMessage({ type: 'VIEW_FILE_NOTES', notes: plan.notes });

        // The view's own blob: URLs for the registered files it may show (no JavaScript among them): with the ones it
        // mints for raster-image guest writes (showWrite, R1:R4-4), the only blob: URLs the renderer keeps (A8). A stylesheet's
        // URL names its bytes after the cut, after a UTF-8 BOM (`utf8Stylesheets`, BD9:ISO-1), so the browser parses the
        // text the cut judged.
        const entries = plan !== null ? plan.viewFiles : Array.isArray(data.viewFiles) ? data.viewFiles : [];
        const files = installFiles(entries, null, null, true);
        // the registered stylesheets a render can link or import: the still rules their text names (stillNamed)
        for (let i = 0; !switches.animations && i < entries.length; i++) {
            if (entries[i][1] !== 'text/css' || typeof entries[i][2] !== 'string') continue;
            try {
                const bytes = Uint8Array.from(atob(entries[i][2]), (c: string) => c.charCodeAt(0));
                stillNamed(new TextDecoder().decode(bytes));
            } catch {
                stillNamed('\\'); // not readable here: every rule
            }
        }
        viewFiles = new Map();
        minted = new Set();
        for (let i = 0; i < entries.length; i++) {
            const path = entries[i][0];
            const url = files.url(path);
            viewFiles.set(path, { url, type: String(entries[i][1]) }); // the type the store gave it, which its blob carries
            minted.add(url);
        }

        // The initial view, before the worker starts (so before the guest's entry runs): what `html` holds of the guest's CSS
        // nested past VIEW_MAX_CSS_DEPTH ends the build here (VIEW_CSS_TOO_DEEP), with no worker started and nothing of
        // the app shown or run.
        observeBody();
        observeLoads();
        const initial = data.html;
        if (typeof initial === 'string' && initial !== '') {
            budget.charge('characters', initial.length, performance.now()); // the initial view is charged like any render (R1:R1-1)
            work = 0;
            const started = performance.now();
            let tooDeep = false;
            acceptOperations(() => {
                try {
                    apply(parserInput(initial), null);
                } catch (error: any) {
                    // past the budget, or anything else the renderer refused: the initial view stays empty
                    tooDeep = !!error && error.message === 'VIEW_MAX_CSS_DEPTH';
                }
            }, eachControl);
            if (tooDeep) {
                cssTooDeep();
                return;
            }
            settleOperations(started, false);
            // The initial view's notes are the element's to say, not a render's: what it dropped of `html` that the author
            // may not expect, its scripts and handlers among them (BD7:LIM-1). The element warns from these once; it reads
            // no markup itself, so no parser of the host page's realm checks the guest's markup against the host page's
            // policy (HOST_PASSES, host-passes.ts).
            if (renderDropped.length > 0) viewPort.postMessage({ type: 'VIEW_INITIAL', dropped: renderDropped });
            renderDropped = [];
        }

        // The worker's source URL is revoked on the first message the worker sends on the render port (AR:C1).
        // Only the worker prelude can post there, and it first does so (VIEW_STARTED)
        // when it takes INIT_WORKER, which a worker handles only after its whole script (prelude, entry, marker)
        // has run: the source has been read and evaluated by then, and the entry's own errors have been raised.
        // From then on the URL resolves nowhere, so the view cannot load or fetch the worker's source: the
        // only blob: URLs left that rendered markup could name are the worker's copies of registered files and the
        // view's own, and the narrowed A8 guarantee, "the view renders no blob: content but registered files and
        // raster-image guest writes, decoded only" (R1:R4-4 adds the writes), holds by construction.
        // Revoking earlier (once the Worker object exists) is not possible: in WebKit the worker's
        // script has not been read yet, and every blob: URL it then minted is unreadable (sandboxFiles fails
        // with NotReadableError). Revoked at this point, Blob reads, fetches of the worker's own URLs, sandboxFiles and
        // execute() keep working on all three engines (test/e2e/strict-entry-scope-and-links.spec.ts).
        //
        // One thing is different, in WebKit only: inside the worker, an uncaught error thrown later by code from the
        // revoked script is muted ("Script error.", no error object), since WebKit cannot resolve the
        // script's URL to its origin; here, on the Worker object, the same error keeps its text. So the prelude
        // logs every later error it can describe itself and leaves a muted one to this document, which logs it
        // (GUEST_UNCAUGHT). WebKit mutes there the errors of code compiled from a string too (Function, eval:
        // execute() runs code so), and those from the first moment, before any revocation (measured).
        //
        // Which errors are the entry's own (they end the sandbox: GUEST_ERROR) is read from the order of one channel,
        // the Worker object's error events, which arrive in the order they were raised (S75, class B). The
        // line after the entry, once the entry ran to its end, raises the build's marker error (inStrictWorker), and
        // the prelude leaves it to reach this document: every error before it is the entry's, every error after it is
        // later. The end of the entry is not read from VIEW_STARTED, on the render port, a second channel: that would
        // predict that an error which reaches this document before it can only be the entry's (a muted one
        // needs the revocation, which follows VIEW_STARTED), and WebKit refutes the prediction: a muted error of code
        // compiled from a string reaches the Worker object before VIEW_STARTED reaches the render port, on a loaded
        // machine (execute()'s `setTimeout(() => { throw … })`, 2–3 runs in 100–200) and always (an entry's
        // queueMicrotask of such code, 8 in 8), and the sandbox would end with "the guest entry failed to start"
        // although the entry had run to its end.
        // A guest that throws the marker's text itself (it can read the marker's name, as it could always call the
        // marker early: BR:ST4) only spares its own entry the end it would have had; it can make no later error end
        // the sandbox, since an error it raises after the marker is later whatever its text.
        // The guest's error texts this document relays (R3:C-4): GUEST_ERROR, the entry's own error, and
        // GUEST_UNCAUGHT, a later one the worker could not describe itself (above). Both are the guest's words, and every
        // one of them leaves through here, bounded before it is posted, as the console relay bounds every other guest
        // line in the guest before posting it (in-sandbox-script.ts): cut to guestText.maxLength characters, and at most
        // guestText.perSecond in any one-second window (the host's window for guest lines), past which they are dropped
        // here. Crossing whole, to be cut by the host after receiving it, would let an error thrown with a message of
        // hundreds of millions of characters stall the host page 0.6–1.4 s, and a worker throwing in a loop post
        // without bound. Not through the worker's relay, the same chokepoint otherwise: the entry's error can mean the
        // worker never ran (it did not parse), and GUEST_UNCAUGHT exists for the errors the worker cannot describe.
        // The window keeps the times of the last `perSecond` texts in a ring: the oldest of them is at `textsHead`.
        // The first text dropped is said, once (R4:M-5): GUEST_TEXT_DROPPED, which the host turns into one
        // warn line, as the console relay says its own drops. WebKit raises every later uncaught error of the worker here
        // (its script's URL is revoked, above), so without the line a guest that throws in a loop would lose lines there
        // without a word.
        const textTimes: number[] = [];
        let textsHead = 0;
        let textDropped = false;
        const toHostGuestText = (type: 'GUEST_ERROR' | 'GUEST_UNCAUGHT', text: string) => {
            const now = performance.now();
            const limit = options.guestText.perSecond;
            if (textTimes.length < limit) {
                textTimes.push(now);
            } else {
                if (textTimes[textsHead]! > now - 1000) { // `limit` texts left in the last second already
                    if (!textDropped) viewPort!.postMessage({ type: 'GUEST_TEXT_DROPPED' });
                    textDropped = true;
                    return;
                }
                textTimes[textsHead] = now;
                textsHead = (textsHead + 1) % limit;
            }
            viewPort!.postMessage({ type, message: cutText(text, options.guestText.maxLength) });
        };

        // The characters of the uncaught errors that reach this document, in any one-second window, against the budget the
        // worker keeps of the ones it sees (egress.ts, UNCAUGHT_CHARACTERS_PER_SECOND; in-sandbox-script.ts). The worker
        // counts what its own error event says, and WebKit mutes there the error of a revoked script or of code compiled
        // from a string ("Script error."), so the text of such an error is counted here, where it is visible, in the same
        // window: an error is charged by the length of its text on every engine. Past the window the view tells the host
        // once (UNCAUGHT_PAST_BUDGET), which ends the sandbox with the reason of the worker's own count.
        const uncaughtTimes: number[] = [];
        const uncaughtSizes: number[] = [];
        let uncaughtHead = 0;
        let uncaughtTotal = 0;
        let uncaughtPast = false;
        const countUncaught = (characters: number) => {
            if (uncaughtPast) return;
            const now = performance.now();
            while (uncaughtHead < uncaughtTimes.length && uncaughtTimes[uncaughtHead]! <= now - 1000) {
                uncaughtTotal -= uncaughtSizes[uncaughtHead]!;
                uncaughtHead++;
            }
            if (uncaughtTotal + characters <= options.guestText.uncaughtCharacters) {
                uncaughtTimes.push(now);
                uncaughtSizes.push(characters);
                uncaughtTotal += characters;
                if (uncaughtHead > 64 && uncaughtHead * 2 > uncaughtTimes.length) { // drop what left the window, now and then
                    uncaughtTimes.splice(0, uncaughtHead);
                    uncaughtSizes.splice(0, uncaughtHead);
                    uncaughtHead = 0;
                }
                return;
            }
            uncaughtPast = true;
            viewPort!.postMessage({ type: 'UNCAUGHT_PAST_BUDGET' });
        };

        let sourceUrl: string | null = null;
        let started = false;
        // The build's marker (entryDoneName), whose error says the entry ran to its end; '' (a malformed INIT_VIEW)
        // matches no error, so then every error is the entry's, the side that ends the sandbox.
        const entryDoneGiven = data.entryDone;
        const entryDone = typeof entryDoneGiven === 'string' ? entryDoneGiven : '';
        let entryRan = false;
        const channel = new MessageChannel();
        renderPort = channel.port1;
        renderPort.onmessage = (event: MessageEvent) => {
            if (!started) {
                started = true;
                if (sourceUrl !== null) URL.revokeObjectURL(sourceUrl);
                sourceUrl = null;
            }
            onRender(event);
        };
        let worker: Worker | null = null;
        // Sealed mode's entry text, decoded once where the source is joined: what the prelude's scan and scanEntry read (BD8:TST-1).
        let entryText = '';
        try {
            const joined = sealed ? joinWorkerSource(data.workerPrelude, data.appFiles, entryPath, data.entryDone) : { source: data.workerSource, entryText: '' };
            entryText = joined.entryText;
            const url = URL.createObjectURL(new Blob([joined.source], { type: 'text/javascript' }));
            sourceUrl = url;
            trusted((value) => { worker = new Worker(value as string); }, url, 'createScriptURL');
        } catch (error: any) {
            // A SecurityError is the policy refusing the worker's URL (Chromium can throw it here): no guest code ran.
            if (error && error.name === 'SecurityError') viewPort.postMessage({ type: 'WORKER_REFUSED' });
            else toHostGuestText('GUEST_ERROR', String((error && error.message) || error));
            return;
        }
        // Errors the worker did not cancel: the entry's own (a syntax error, a throw at its top level), which end
        // the sandbox, and later ones the worker could not describe (muted, above), which are logged; the marker
        // between them (above) is neither. An error event with no message before the marker says only that its
        // script did not run: either it was not loaded
        // at all (all three engines, for a host page's worker-src without blob:; WebKit under the host page's
        // Cross-Origin-Embedder-Policy) or it did not parse (Firefox gives a syntax error no message). A probe worker
        // of one statement tells which (R1:R3-1): if it cannot run either, the policy refuses blob: workers and nothing of
        // the guest's ran; if it runs, the entry did not parse. Only on that path, so a build pays nothing for it.
        const probe = (decide: (refused: boolean) => void) => {
            let probeWorker: Worker | null = null;
            let url = '';
            const done = (refused: boolean) => {
                if (probeWorker) probeWorker.terminate();
                URL.revokeObjectURL(url);
                decide(refused);
            };
            try {
                url = URL.createObjectURL(new Blob(["'use strict';postMessage(0)"], { type: 'text/javascript' })); // strict, as every source of the library's (STRICT_DIRECTIVE)
                trusted((value) => { probeWorker = new Worker(value as string); }, url, 'createScriptURL');
            } catch {
                done(true);
                return;
            }
            probeWorker!.onmessage = () => done(false);
            probeWorker!.onerror = () => done(true);
        };
        // Sealed mode's entry scan for an entry that did not start (BUILD_FINDINGS.entryImport): the worker's prelude scans
        // the entry before it runs, but an entry that does not parse stops its own script, the prelude with it, so no
        // verdict comes. Then, and only then, the same scan runs in a worker of the view's own whose source holds the
        // entry as a string literal, which always parses, and no code of the guest's (options.entryScan): an import
        // expression ends the build with its reason, as the prelude's finding does; otherwise `fallBack` says the entry's
        // error. Not in this document: no parser of guest text runs beside the value model (design 03, "A thinner host").
        let workerSpoke = false;
        const scanEntry = (fallBack: () => void) => {
            if (!sealed || workerSpoke) {
                fallBack();
                return;
            }
            let scanWorker: Worker | null = null;
            let url = '';
            const done = (holds: boolean) => {
                if (scanWorker) scanWorker.terminate();
                URL.revokeObjectURL(url);
                if (holds) fallBack();
                else viewPort!.postMessage({ type: 'VIEW_FINDINGS', findings: viewFindings('entryImport') });
            };
            try {
                const text = `'use strict';postMessage(${options.entryScan}(${JSON.stringify(entryText)}) === true);`;
                url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
                trusted((value) => { scanWorker = new Worker(value as string); }, url, 'createScriptURL');
            } catch {
                done(true);
                return;
            }
            scanWorker!.onmessage = (message: MessageEvent) => done(message.data !== false);
            scanWorker!.onerror = () => done(true);
        };
        worker!.onerror = (error: ErrorEvent) => {
            const text = error.message;
            // The marker, looked for only until it came, and only where the engines put it (`Uncaught Error: <name>`,
            // `Error: <name>`): a later error of 16 Mi characters is not searched (an error flood is the guest's, and this
            // runs on the thread the view shares with the host page; R4:M-1 measures it on WebKit).
            if (!entryRan && entryDone !== '' && typeof text === 'string' && text.slice(0, entryDone.length + 64).indexOf(entryDone) !== -1) {
                entryRan = true; // the marker: the entry ran to its end; not a guest error, so not logged
                error.preventDefault();
                return;
            }
            if (!entryRan && !text) {
                probe((refused) => {
                    if (refused) viewPort!.postMessage({ type: 'WORKER_REFUSED' });
                    else scanEntry(() => toHostGuestText('GUEST_ERROR', 'the entry did not parse (this browser gives no detail)'));
                });
                return;
            }
            const message = String(text || 'the worker failed');
            if (!entryRan) {
                scanEntry(() => toHostGuestText('GUEST_ERROR', message));
                return;
            }
            error.preventDefault();
            toHostGuestText('GUEST_UNCAUGHT', message);
            countUncaught(message.length);
        };
        // The worker's verdicts (startup-gates.ts, workerGates): its first message, which its prelude posts before any
        // code of the guest's exists, so it is the library's. Every later message of the worker's global could be the
        // guest's, and is not this view's to hear. Handed on to the host as booleans by the registry's names, nothing else.
        worker!.onmessage = (message: MessageEvent) => {
            worker!.onmessage = null;
            workerSpoke = true;
            viewPort!.postMessage({ type: 'WORKER_VERDICTS', verdicts: verdictsOf(message.data, options.gates.worker), findings: verdictsOf(message.data, options.findings.worker, 'findings') });
        };
        worker!.postMessage({ type: 'INIT_WORKER' }, [logicPort, channel.port2]);

        if (data.autoResize === true) startAutoResize();
    }, true);

    // The announcement (VIEW_ANNOUNCEMENT_TYPE), once the gates have answered: the version this document states and the
    // verdicts. The host page answers it with INIT_VIEW, posted to this window only if it is the first frame of the
    // element's frame and only if the version and the verdicts are its own. No rendered markup exists before then, so
    // `parent` and the root element are the browser's. A document that states a version is the served file (sealed
    // mode); strict mode's srcdoc view states none, and runs strict mode's gates.
    const gates = sealed ? options.gates.view.sealed : options.gates.view.strict;
    // The view's start-up gates (startup-gates.ts, STARTUP_GATES): one canary per gate of the registry's, keyed by its
    // name; the registry gives the names this mode runs (options.gates). A name with no canary here is a failed gate, so
    // this table and the registry are one list (test/unit/startup-gates.test.ts). A canary answers whether the browser
    // refused what it provoked, at once or once its load has answered; the announcement waits for every answer.
    // The view's one use of `fetch` (class E-net: test/unit/structural.test.ts lists it), for the connect gate (a `blob:`
    // URL of its own, which names no host) and the policy check's refused connection (a URL on the reserved `.invalid`):
    // `connect-src 'none'` refuses each before anything is requested. True when it was refused.
    function connectCanary(url: string): Promise<boolean> {
        return fetch(url).then(() => false, () => true);
    }
    const connectGate = (): Promise<boolean> => {
        const url = URL.createObjectURL(new Blob(['x'], { type: 'text/plain' }));
        const done = (refused: boolean) => {
            URL.revokeObjectURL(url);
            return refused;
        };
        return connectCanary(url).then(done);
    };
    const throws = (act: () => unknown): boolean => {
        try {
            act();
            return false;
        } catch {
            return true;
        }
    };
    const canaries: Record<string, () => boolean | Promise<boolean>> = {
        framing: () => parent !== g && parent.parent !== parent,
        stringCode: () => throws(() => new Function('')),
        connect: connectGate,
        image: () => new Promise<boolean>((resolve) => {
            const image = new Image();
            image.onload = () => resolve(false);
            image.onerror = () => resolve(true);
            image.src = options.gateImage;
        }),
        style: () => {
            // the bootstrap runs in the head, before the body exists; the policy's decision is the sheet's (admitted),
            // which a document not laid out yet records as one that is
            const head = call(headOf, document, []);
            if (!head) return false;
            const sheet = librarySheet(options.gateStyle);
            call(Node.prototype.appendChild, head, [sheet]);
            const refused = !admitted(sheet);
            call(Node.prototype.removeChild, head, [sheet]);
            return refused;
        },
        base: () => {
            const head = call(headOf, document, []);
            if (!head) return false;
            const before = document.baseURI;
            const base = call(D.createElement, document, ['base']);
            call(E.setAttribute, base, ['href', options.gateBase]);
            call(Node.prototype.appendChild, head, [base]);
            const moved = document.baseURI !== before;
            call(Node.prototype.removeChild, head, [base]);
            return !moved;
        },
        cookie: () => {
            try {
                document.cookie = options.gateCookie + '=1; max-age=5';
                return document.cookie.indexOf(options.gateCookie + '=1') === -1;
            } catch {
                return true;
            }
        },
        storage: () => throws(() => localStorage.length),
        parent: () => throws(() => parent.document.title),
    };
    const verdicts: Record<string, boolean> = {};
    const answers: Promise<void>[] = [];
    for (let i = 0; i < gates.length; i++) {
        const raised = options.gates.violations[gates[i]!];
        if (typeof raised !== 'string') continue;
        gateDirectives.push(raised);
        gateViolations.push(raised);
    }
    for (let i = 0; i < gates.length; i++) {
        const name = gates[i]!;
        const canary = Object.prototype.hasOwnProperty.call(canaries, name) ? canaries[name]! : null;
        let answer: boolean | Promise<boolean> = false;
        try {
            if (canary !== null) answer = canary();
        } catch {
            answer = false;
        }
        if (typeof answer === 'boolean') {
            verdicts[name] = answer;
            continue;
        }
        answers.push(answer.then((held) => { verdicts[name] = held === true; }, () => { verdicts[name] = false; }));
    }
    // The announcement: the version, the gates' verdicts and, in sealed mode, the policy check's (policyVerdicts); a
    // finding after it goes on the view port (policyFound).
    const announce = () => {
        policyAnnounced = true;
        parent.parent.postMessage({ type: 'VIEW_ANNOUNCE', version, verdicts, policy: sealed ? policyVerdicts() : null }, '*');
    };
    // The policy check runs in sealed mode once every gate held: a browser that does not enforce the file's policy has
    // ended the build already, and the network canaries are made only where the policy refuses them.
    const afterGates = () => {
        let held = true;
        for (let i = 0; i < gates.length; i++) if (verdicts[gates[i]!] !== true) held = false;
        if (!sealed || !held) {
            announce();
            return;
        }
        if (call(bodyOf, document, []) !== null) runPolicyCheck(announce);
        else addEventListener('DOMContentLoaded', () => runPolicyCheck(announce), { once: true });
    };
    if (answers.length === 0) afterGates();
    else Promise.all(answers).then(afterGates);

    // The policy check's canaries (policy-check.ts, POLICY_CANARIES; design 03, "What the policy check provokes"): each
    // refused load in both schemes and the `data:` worker, and each admitted load from a `blob:` URL of the view's own,
    // its canary worker among them. The violations they raise are read by the listener above, by content. It answers once
    // each refused load has raised the file's own violation in one scheme at least, every admitted load has settled and
    // the worker has answered, or at once when another policy's violation came; then every canary is gone. It has no
    // clock: a load that has not answered is "not yet", and the host page's load timeout bounds the wait.
    function runPolicyCheck(answer: () => void) {
        const check = options.policy;
        const values = check.values;
        const head = call(headOf, document, []);
        const body = call(bodyOf, document, []);
        const placed: Element[] = [];
        const minted: string[] = [];
        const workers: Worker[] = [];
        let settling = check.admitted.length;
        let answered = false;
        const finish = () => {
            if (answered) return;
            answered = true;
            onPolicyFound = null;
            onCanarySeen = null;
            for (let i = 0; i < placed.length; i++) {
                const parentNode = call(parentOf, placed[i]!, []);
                if (parentNode) call(Node.prototype.removeChild, parentNode, [placed[i]!]);
            }
            for (let i = 0; i < minted.length; i++) URL.revokeObjectURL(minted[i]!);
            for (let i = 0; i < workers.length; i++) workers[i]!.terminate();
            answer();
        };
        const complete = () => {
            if (foundPolicies.enforce || foundPolicies.report) {
                finish();
                return;
            }
            if (settling > 0) return;
            for (let i = 0; i < check.refused.length; i++) if (!seenLoads.has(check.refused[i]!.load)) return;
            finish();
        };
        // Each admitted load settles once, whichever of its outcomes comes first.
        const settles = () => {
            let done = false;
            return () => {
                if (done) return;
                done = true;
                settling--;
                complete();
            };
        };
        const mint = (part: BlobPart, type: string): string => {
            const url = URL.createObjectURL(new Blob([part], { type }));
            minted.push(url);
            return url;
        };
        const element = (name: string, attributes: Readonly<Record<string, string>>, into: Node | null): Element => {
            const made = call(D.createElement, document, [name]) as Element;
            for (const attribute of Object.keys(attributes)) call(E.setAttribute, made, [attribute, attributes[attribute]!]);
            placed.push(made);
            if (into) call(Node.prototype.appendChild, into, [made]);
            return made;
        };
        const on = (target: EventTarget, names: readonly string[], then: () => void) => {
            for (let i = 0; i < names.length; i++) target.addEventListener(names[i]!, then, { once: true });
        };
        const ignore = () => {};
        const startWorker = (url: string, then: () => void) => {
            try {
                const made = new Worker(url);
                workers.push(made);
                made.onmessage = then;
                made.onerror = (event: Event) => {
                    event.preventDefault();
                    then();
                };
            } catch {
                then(); // refused as it was built: its violation, if any, is read as every other
            }
        };
        // POLICY_CANARIES' media-src: a fetch of a text track, which the platform starts as it is issued and checks against
        // `media-src`, made with no media element wherever the engine fetches it without one (policy-check.ts,
        // ADMITTED_LOADS). A preload link of a track (`as=track`) is fetched as it is inserted on Chromium and WebKit;
        // Firefox fetches no preloaded track, and fires the admitted one's `error` under the `<meta>`, which admits it
        // (engine ledger, `track-preload`). So
        // both canaries are preload links, and only the admitted one's `error` makes them again as `<track>`s: on an engine
        // that fetches the preload, that error is another policy's refusal, whose violation the check reads as every
        // other. WebKit does not give back the memory of a frame that held a `<track>` whose mode was not `disabled`, and
        // one in every view grows the host page's web process until it stops answering (engine ledger,
        // `track-frame-memory`; design 03, as built).
        const preloadTrack = (url: string): Element => element('link', { rel: 'preload', as: 'track', href: url }, null);
        const refusedTracks: string[] = [];
        // A `<track>` of an `<audio>` with no source of its own: HTML fetches its text track once its mode is not
        // `disabled`, which a media element's own resource, whose fetch a browser may put off while the page is hidden,
        // is not; an `<audio>` without `controls` renders nothing. A track is fetched in the mode its media element's
        // `crossorigin` names: with none, a same-origin fetch, which Firefox refuses for a canary's URL before any policy is
        // asked, so no violation comes; `anonymous` makes it a CORS fetch, which the policy is asked about first on every
        // engine, and the view's own `blob:` URL is of its origin either way.
        const textTrack = (url: string): Element => {
            const audio = element('audio', { crossorigin: 'anonymous' }, body);
            const track = element('track', { kind: 'metadata' }, audio);
            call(E.setAttribute, track, ['src', url]);
            (track as HTMLTrackElement).track.mode = 'hidden';
            return track;
        };
        const png = (): Uint8Array => {
            const text = atob(values.image);
            const bytes = new Uint8Array(text.length);
            for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
            return bytes;
        };
        // What the <meta> admits, from a blob: URL of the view's own: each calls its `settled` once it has settled.
        const admittedCanaries: Record<string, (settled: () => void) => void> = {
            style: (settled) => {
                const link = element('link', { rel: 'stylesheet' }, null);
                on(link, ['load', 'error'], settled);
                call(E.setAttribute, link, ['href', mint(values.style, 'text/css')]);
                if (head) call(Node.prototype.appendChild, head, [link]);
            },
            image: (settled) => {
                const image = new Image();
                on(image, ['load', 'error'], settled);
                image.src = mint(png() as BlobPart, 'image/png');
            },
            font: (settled) => {
                new FontFace(values.family, `url(${mint(values.font, 'font/woff2')})`).load().then(settled, settled);
            },
            track: (settled) => {
                const url = mint(values.track, 'text/vtt');
                const link = preloadTrack(url);
                on(link, ['load'], settled);
                on(link, ['error'], () => {
                    if (answered) return;
                    on(textTrack(url), ['load', 'error'], settled);
                    for (let i = 0; i < refusedTracks.length; i++) textTrack(refusedTracks[i]!);
                });
                if (head) call(Node.prototype.appendChild, head, [link]);
            },
            worker: (settled) => startWorker(mint(values.worker, 'text/javascript'), settled),
        };
        // What the <meta> refuses: to a canary's fixed URL, or the data: worker; the violation is what is read.
        const refusedCanaries: Record<string, (url: string) => void> = {
            script: (url) => element('script', { src: url }, head),
            style: (url) => element('link', { rel: 'stylesheet', href: url }, head),
            image: (url) => {
                new Image().src = url;
            },
            font: (url) => {
                new FontFace(values.family, `url(${url})`).load().then(ignore, ignore);
            },
            track: (url) => {
                refusedTracks.push(url);
                if (head) call(Node.prototype.appendChild, head, [preloadTrack(url)]);
            },
            connect: (url) => {
                connectCanary(url).then(ignore, ignore);
            },
            frame: (url) => element('iframe', { width: '0', height: '0', src: url }, body),
            base: (url) => {
                const base = element('base', { href: url }, head);
                const parentNode = call(parentOf, base, []);
                if (parentNode) call(Node.prototype.removeChild, parentNode, [base]);
            },
            dataWorker: () => startWorker(values.dataWorker, ignore),
        };
        onPolicyFound = complete;
        onCanarySeen = complete;
        for (let i = 0; i < check.admitted.length; i++) {
            const load = check.admitted[i]!;
            const settled = settles();
            try {
                admittedCanaries[load]!(settled);
            } catch {
                settled(); // it could not be made: its violation, if another policy refused it, is read as every other
            }
        }
        for (let i = 0; i < check.refused.length; i++) {
            const canary = check.refused[i]!;
            const make = refusedCanaries[canary.load]!;
            try {
                if (canary.urls.length === 0) make('');
                for (let j = 0; j < canary.urls.length; j++) make(canary.urls[j]!.url);
            } catch {
                // its violation is raised as it is made, or not at all: the check waits for it either way
            }
        }
        complete();
    }
}

/**
 * The view's announcement to the host page (FRAMES, VIEW_ANNOUNCE): the first message of sealed and strict mode's
 * start-up, which the view posts to its parent's parent before it has a port.
 */
export const VIEW_ANNOUNCEMENT_TYPE = 'VIEW_ANNOUNCE' satisfies FrameType;

/**
 * The worker's prelude in strict mode, after the comms script and sandboxFiles, before the guest's entry.
 * Stringified; self-contained.
 *
 * Hardening before any guest code (A7), beyond the globals allowlist the worker's source applies first
 * (worker-globals.ts: no Worker or SharedWorker, whose nested worker worker-src blob: would admit, research 15 P3; no
 * EventSource; nothing else that requests; no WebAssembly unless scriptUnsafe, which WebKit compiles without
 * 'unsafe-eval', P3): no URL.createObjectURL — the files' URLs are minted before this runs, and a URL
 * guest code minted could otherwise name unregistered media to the view through CSS (A8). RTCPeerConnection
 * is never there in a worker, and the comms script deletes it anyway. After this prelude, unless scriptUnsafe, the
 * worker's source runs the code-from-string refusal (code-from-strings.ts), its last statement before the entry.
 *
 * The render port (A4): taken from the one trusted INIT_WORKER message by a capture listener registered
 * before guest code, which stops every trusted message on the global (there is no other: only the view
 * posts to this worker), so guest listeners never see it. Every operation on the port and on the message
 * goes through primitives captured here, called with a captured Reflect.apply, so patching
 * MessagePort.prototype, MessageEvent.prototype or Function.prototype cannot reach the port. Guest code
 * gets only `sandboxView.render`, `text` and `set`, which queue operations for the view and post one at a time, the
 * next only after the view's VIEW_ACK, and `sandboxView.on`, which registers handlers for the events the view forwards
 * (the port itself is never handed to a handler); each frame of events is acknowledged (VIEW_EVENT_ACK) once its
 * handlers have returned.
 */
export function inStrictWorker(comms: { attach(port: MessagePort): void; log(level: 'log' | 'info' | 'warn' | 'error', args: unknown[]): void }, options: { maxRender: number; maxTarget: number; maxElements: number; maxDepth: number; maxCharacters: number; maxUrls: number; maxDistinctUrls: number; entryDoneName: string; eventTypes: readonly string[]; maxMarks: number; style: { properties: readonly string[]; maxProperties: number; maxValue: number } }, styleProperty: typeof isStyleProperty) {
    // ---- The captured list (AR:C3, R2:C-1): sandboxView's methods, the render port's listener and the
    // error listener run after the entry, so everything they use is taken here, and nothing below reads a global or a
    // prototype guest code can replace (a unit test scans the text). The prelude's own lists have no prototype
    // (AR:C3): an index written to them never reaches an inherited setter, so guest code that defines one on Array.prototype
    // (or puts a Proxy in its chain) sees none of the render queue, the handlers or the subscribed types. They are only
    // ever read by index and length.
    const g = globalThis as any;
    const apply = Reflect.apply;
    const defineOwn = Reflect.defineProperty;
    const deleteOwn = Reflect.deleteProperty;
    const getOwn = Object.getOwnPropertyDescriptor;
    const setPrototype = Object.setPrototypeOf;
    const keysOf = Object.keys;
    const freeze = Object.freeze;
    const isArray = Array.isArray;
    const isFiniteNumber = Number.isFinite;
    const hasOwnField = Object.prototype.hasOwnProperty;
    const addListener = EventTarget.prototype.addEventListener;
    const dataOf = getOwn(MessageEvent.prototype, 'data')!.get!;
    const portsOf = getOwn(MessageEvent.prototype, 'ports')!.get!;
    const stopImmediate = Event.prototype.stopImmediatePropagation;
    const cancel = Event.prototype.preventDefault;
    // The error event's own fields, read through the getters of ErrorEvent.prototype as they are at the capture point
    // (R5:N-2; class G): guest code can replace the prototype's accessors, so the listener below never reads them through
    // the event. A captured getter returns what the browser stored in the event, and runs no guest code.
    const errorEventError = getOwn(ErrorEvent.prototype, 'error')!.get!;
    const errorEventMessage = getOwn(ErrorEvent.prototype, 'message')!.get!;
    const post = MessagePort.prototype.postMessage;
    const startPort = MessagePort.prototype.start;
    const join = Array.prototype.join; // for error texts: a patched join would otherwise receive the prelude's own list as `this`
    const slice = String.prototype.slice;
    const charCodeAt = String.prototype.charCodeAt;
    const startsWith = String.prototype.startsWith;
    const StringConstructor = String;
    const ErrorConstructor = Error;
    const TypeErrorConstructor = TypeError;
    const RangeErrorConstructor = RangeError;
    const reportErrorFound = g.reportError;
    const reportUncaught = typeof reportErrorFound === 'function' ? reportErrorFound : null;
    const urlStatics = g.URL;
    const webkitUrlStatics = g.webkitURL;
    // The prelude's own lines go through the comms script's relay (in-sandbox-script.ts), the one chokepoint every
    // guest line goes through, never through `console`, which guest code can replace.
    const log = comms.log;
    const attach = comms.attach;
    const CAPTURE_POINT = 'nothing below reads a global, or an intrinsic guest code can replace';

    const list = <T>(): T[] => setPrototype([], null);
    // "Uncaught …" once (R1:R4-7): Chromium's ErrorEvent message already starts with it.
    const uncaught = (text: string) => (apply(startsWith, text, ['Uncaught ']) ? text : 'Uncaught ' + text);

    // A name that stays after its deletion is a failure, not something to carry on with (AR:C2): a top-level
    // declaration of the entry could make a global non-configurable before this runs.
    const remove = (owner: any, name: string) => {
        if (owner && name in owner) deleteOwn(owner, name);
        if (owner && name in owner) throw new ErrorConstructor('[Sandbox] the strict worker could not remove ' + name);
    };
    remove(urlStatics, 'createObjectURL');
    remove(webkitUrlStatics, 'createObjectURL');

    // ---- render flow control: sandboxView.render, text and set ----
    // One queue of operations for the view, one in flight at a time (A4): the next is posted only after the view's
    // VIEW_ACK. render and text replace an element's content, so they share one slot per target and the latest wins:
    // a queued one of the same slot is taken out, and the new one goes to the end (R2:C-9: replacing the
    // queued one in place would put the new one ahead of what was queued after it, so [render A into x, set y, render B
    // into x] would apply the set after B). A set is merged only into a set of the same id queued right before it. So the operations that
    // are applied keep the order they were made in.
    type Operation = { slot: string; kind: 'render' | 'text' | 'set'; message: Record<string, unknown> };
    let renderPort: MessagePort | null = null;
    let inFlight: Operation | null = null;
    const queue = list<Operation>();
    const sendNext = () => {
        if (!renderPort || inFlight || queue.length === 0) return;
        const next = queue[0]!;
        for (let i = 1; i < queue.length; i++) queue[i - 1] = queue[i]!;
        queue.length = queue.length - 1;
        inFlight = next;
        apply(post, renderPort, [next.message]);
    };
    // Two sets merge unless their css together would name more properties than one set may (VIEW_SET_STYLE_LIMITS).
    const mergeable = (earlier: Record<string, unknown>, later: Record<string, unknown>) => {
        const a = earlier.css as Record<string, unknown> | undefined;
        const b = later.css as Record<string, unknown> | undefined;
        if (!a || !b) return true;
        const known = keysOf(a);
        const names = keysOf(b);
        let count = known.length;
        for (let i = 0; i < names.length; i++) {
            let found = false;
            for (let k = 0; k < known.length; k++) if (known[k] === names[i]) found = true;
            if (!found) count++;
        }
        return count <= options.style.maxProperties;
    };
    const enqueue = (operation: Operation) => {
        if (operation.kind !== 'set') {
            let kept = 0;
            for (let i = 0; i < queue.length; i++) if (queue[i]!.slot !== operation.slot) queue[kept++] = queue[i]!;
            queue.length = kept;
        } else if (queue.length > 0 && queue[queue.length - 1]!.slot === operation.slot && mergeable(queue[queue.length - 1]!.message, operation.message)) {
            const merged = queue[queue.length - 1]!.message;
            const keys = keysOf(operation.message); // indexed, never iterated: guest code can replace the array iterator (AR:C3)
            for (let i = 0; i < keys.length; i++) {
                const key = keys[i]!;
                const earlier = merged[key];
                const later = operation.message[key];
                // a field that is a set of its own (scroll, css) merges key by key: the later wins per key
                if ((key === 'scroll' || key === 'css') && earlier && later) {
                    const inner = keysOf(later);
                    for (let k = 0; k < inner.length; k++) (earlier as Record<string, unknown>)[inner[k]!] = (later as Record<string, unknown>)[inner[k]!];
                } else {
                    merged[key] = later;
                }
            }
            return;
        }
        queue[queue.length] = operation;
        sendNext();
    };
    const isId = (id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= options.maxTarget;
    const render = (html: unknown, into?: unknown) => {
        if (typeof html !== 'string') throw new TypeErrorConstructor('sandboxView.render: html must be a string');
        if (html.length > options.maxRender) throw new RangeErrorConstructor('sandboxView.render: html is longer than ' + options.maxRender + ' characters');
        const target = into === undefined || into === null ? null : into;
        if (target !== null && !isId(target)) throw new TypeErrorConstructor('sandboxView.render: into must be an element id or null');
        enqueue({ slot: target === null ? 'content' : 'content#' + target, kind: 'render', message: { type: 'VIEW_RENDER', html, into: target } });
    };
    // The text of the element with that id, as one text node: the view assigns it, so nothing in it is parsed, and the
    // guest escapes nothing (R1:R4-5). Bounded like a render: VIEW_RENDER_MAX_LENGTH, and the view's
    // character budget and rate.
    const text = (id: unknown, value: unknown) => {
        if (!isId(id)) throw new TypeErrorConstructor('sandboxView.text: id must be an element id');
        if (typeof value !== 'string') throw new TypeErrorConstructor('sandboxView.text: text must be a string');
        if (value.length > options.maxRender) throw new RangeErrorConstructor('sandboxView.text: text is longer than ' + options.maxRender + ' characters');
        enqueue({ slot: 'content#' + id, kind: 'text', message: { type: 'VIEW_TEXT', into: id, text: value } });
    };
    // An object of the guest's, as an object of its own enumerable fields, each read once, with no prototype; each key
    // must be one of `keys`, and its value pass `check` (which throws), or the call throws `what`'s TypeError. Its keys
    // are read once too (BD4:LIM-1): the count against `most` and the copy are made on the same list, so a Proxy cannot
    // answer a short one to the count and a long one to the copy.
    const fieldsOf = (value: unknown, what: string, keys: string, check: (key: string, field: unknown) => void, most?: number) => {
        if (value === null || typeof value !== 'object' || isArray(value)) throw new TypeErrorConstructor(what + ' must be an object: { ' + keys + ' }');
        const out: Record<string, unknown> = setPrototype({}, null);
        const own = keysOf(value);
        if (most !== undefined && own.length > most) throw new RangeErrorConstructor(what + ' names more than ' + most + ' properties');
        for (let i = 0; i < own.length; i++) {
            const field = (value as Record<string, unknown>)[own[i]!];
            check(own[i]!, field);
            out[own[i]!] = field;
        }
        return out;
    };
    // scroll: the element's own scroll position (research 23), in CSS px.
    const scrollOf = (value: unknown) => fieldsOf(value, 'sandboxView.set: scroll', 'top?, left?', (key, field) => {
        if (key !== 'top' && key !== 'left') throw new TypeErrorConstructor('sandboxView.set: unknown scroll key "' + apply(slice, StringConstructor(key), [0, 64]) + '"; the keys are top and left');
        if (!isFiniteNumber(field)) throw new TypeErrorConstructor('sandboxView.set: scroll.' + key + ' must be a finite number');
    });
    // css: inline style properties of one element (research 23), from VIEW_STYLE_PROPERTIES only, each a string or null
    // (which removes it); at most VIEW_SET_STYLE_LIMITS.maxProperties of them, each value (and a custom property's name)
    // at most maxValue characters. The view checks all of it again.
    const codeAt = (text: string, index: number) => apply(charCodeAt, text, [index]) as number;
    const cssOf = (value: unknown) => {
        return fieldsOf(value, 'sandboxView.set: css', 'property: string | null', (key, field) => {
            if (!styleProperty(key, options.style.properties, options.style.maxValue, codeAt)) {
                throw new TypeErrorConstructor('sandboxView.set: css cannot set "' + apply(slice, StringConstructor(key), [0, 64]) + '"; the properties are ' + apply(join, options.style.properties, [', ']));
            }
            if (field !== null && typeof field !== 'string') throw new TypeErrorConstructor('sandboxView.set: css["' + key + '"] must be a string, or null to remove it');
            if (typeof field === 'string' && field.length > options.style.maxValue) throw new RangeErrorConstructor('sandboxView.set: css["' + key + '"] is longer than ' + options.style.maxValue + ' characters');
        }, options.style.maxProperties);
    };
    // A form control's value or checked state, focus, an element's scroll position or inline style (R1:R4-5; research
    // 23). Each own enumerable field of `fields` is read once, and only these are allowed, each of its one type; what is
    // posted is a fresh object of those values.
    const set = (id: unknown, fields: unknown) => {
        if (!isId(id)) throw new TypeErrorConstructor('sandboxView.set: id must be an element id');
        if (fields === null || typeof fields !== 'object' || isArray(fields)) throw new TypeErrorConstructor('sandboxView.set: the second argument must be an object: { value?, checked?, focus?, scroll?, css? }');
        const message: Record<string, unknown> = setPrototype({ type: 'VIEW_SET', id }, null); // no inherited setter for a key (AR:C3)
        let any = false;
        const keys = keysOf(fields);
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i]!;
            const value = (fields as Record<string, unknown>)[key];
            if (key === 'value') {
                if (typeof value !== 'string') throw new TypeErrorConstructor('sandboxView.set: value must be a string');
                if (value.length > options.maxRender) throw new RangeErrorConstructor('sandboxView.set: value is longer than ' + options.maxRender + ' characters');
            } else if (key === 'checked' || key === 'focus') {
                if (typeof value !== 'boolean') throw new TypeErrorConstructor('sandboxView.set: ' + key + ' must be a boolean');
            } else if (key === 'scroll' || key === 'css') {
                message[key] = key === 'scroll' ? scrollOf(value) : cssOf(value);
                any = true;
                continue;
            } else {
                throw new TypeErrorConstructor('sandboxView.set: unknown key "' + apply(slice, StringConstructor(key), [0, 64]) + '"; the keys are value, checked, focus, scroll and css');
            }
            message[key] = value;
            any = true;
        }
        if (any) enqueue({ slot: 'set#' + id, kind: 'set', message });
    };
    // ---- events: sandboxView.on(type, id | null, handler, options?) → off ----
    // The view forwards only the types some handler listens to (VIEW_LISTEN, sent whenever that set changes).
    // A handler with an id runs for events on that element or inside it (the detail's ids); with null, for all.
    // Options (research 23), read once: `pointerCapture` (pointerdown, with an id: the view captures the pointer to that
    // element in the trusted event), `rect` (with an id: the detail carries that element's rectangle as `rect`; the worker
    // cannot read layout) and `preventDefault` (wheel: the view cancels the wheel's default inside the element, or
    // anywhere for null). They reach the view as marks, [type, id, flags], at most options.maxMarks per type.
    const CAPTURE = 1, RECT = 2, PREVENT = 4;
    const isEventType = (type: unknown) => {
        for (let i = 0; i < options.eventTypes.length; i++) if (options.eventTypes[i] === type) return true;
        return false;
    };
    type Handler = { type: string; id: string | null; handler: (detail: unknown) => void; active: boolean; flags: number };
    const handlers = list<Handler>();
    let listened = '';
    const syncListen = () => {
        if (!renderPort) return;
        const types = list<string>();
        const marks = list<[string, string | null, number]>();
        let key = '';
        for (let t = 0; t < options.eventTypes.length; t++) {
            const type = options.eventTypes[t]!;
            let heard = false;
            for (let h = 0; h < handlers.length; h++) {
                const entry = handlers[h]!;
                if (entry.type !== type) continue;
                if (!heard) {
                    heard = true;
                    types[types.length] = type;
                    key += type + ',';
                }
                if (entry.flags === 0) continue;
                let merged = false;
                for (let m = 0; m < marks.length; m++) {
                    if (marks[m]![0] === type && marks[m]![1] === entry.id) {
                        marks[m]![2] = marks[m]![2] | entry.flags;
                        merged = true;
                    }
                }
                if (!merged) marks[marks.length] = setPrototype([type, entry.id, entry.flags], null) as [string, string | null, number];
            }
        }
        for (let m = 0; m < marks.length; m++) {
            const id = marks[m]![1];
            key += marks[m]![0] + ':' + (id === null ? '-' : id.length + ':' + id) + ':' + marks[m]![2] + ';';
        }
        if (key === listened) return;
        listened = key;
        apply(post, renderPort, [{ type: 'VIEW_LISTEN', types, marks }]);
    };
    const flagsOf = (type: string, target: string | null, given: unknown) => {
        if (given === undefined) return 0;
        const read = fieldsOf(given, 'sandboxView.on: options', 'pointerCapture?, rect?, preventDefault?', (key, field) => {
            if (key !== 'pointerCapture' && key !== 'rect' && key !== 'preventDefault') {
                throw new TypeErrorConstructor('sandboxView.on: unknown option "' + apply(slice, StringConstructor(key), [0, 64]) + '"; the options are pointerCapture, rect and preventDefault');
            }
            if (field !== undefined && typeof field !== 'boolean') throw new TypeErrorConstructor('sandboxView.on: ' + key + ' must be a boolean');
        });
        let flags = 0;
        if (read.pointerCapture === true) {
            if (type !== 'pointerdown' || target === null) throw new TypeErrorConstructor('sandboxView.on: pointerCapture is for a pointerdown handler with an element id');
            flags = flags | CAPTURE;
        }
        if (read.rect === true) {
            if (target === null) throw new TypeErrorConstructor('sandboxView.on: rect needs an element id');
            flags = flags | RECT;
        }
        if (read.preventDefault === true) {
            if (type !== 'wheel') throw new TypeErrorConstructor('sandboxView.on: preventDefault is for a wheel handler');
            flags = flags | PREVENT;
        }
        return flags;
    };
    const on = (type: unknown, id: unknown, handler: unknown, given?: unknown) => {
        if (!isEventType(type)) throw new TypeErrorConstructor('sandboxView.on: type must be one of ' + apply(join, options.eventTypes, [', ']));
        const target = id === undefined || id === null ? null : id;
        if (target !== null && (typeof target !== 'string' || target.length === 0 || target.length > options.maxTarget)) {
            throw new TypeErrorConstructor('sandboxView.on: id must be an element id or null');
        }
        if (typeof handler !== 'function') throw new TypeErrorConstructor('sandboxView.on: handler must be a function');
        const flags = flagsOf(type as string, target as string | null, given);
        if (flags !== 0) {
            // at most maxMarks elements with options per type: what the view looks through for each event
            let marked = 0, known = false;
            for (let i = 0; i < handlers.length; i++) {
                const entry = handlers[i]!;
                if (entry.type !== type || entry.flags === 0) continue;
                if (entry.id === target) known = true;
                let first = true;
                for (let k = 0; k < i; k++) if (handlers[k]!.type === type && handlers[k]!.flags !== 0 && handlers[k]!.id === entry.id) first = false;
                if (first) marked++;
            }
            if (!known && marked >= options.maxMarks) throw new RangeErrorConstructor('sandboxView.on: at most ' + options.maxMarks + ' elements a type may have handlers with options');
        }
        const entry: Handler = { type: type as string, id: target as string | null, handler: handler as (detail: unknown) => void, active: true, flags };
        handlers[handlers.length] = entry;
        syncListen();
        return () => {
            if (!entry.active) return;
            entry.active = false;
            let kept = 0;
            for (let i = 0; i < handlers.length; i++) if (handlers[i] !== entry) handlers[kept++] = handlers[i]!;
            handlers.length = kept;
            syncListen();
        };
    };
    // The detail a handler with `rect` gets: the detail's own fields, and its element's rectangle as `rect` when the view
    // sent one (the element is in the view). A fresh object, its fields defined (no setter of the guest's runs).
    const withRect = (detail: Record<string, unknown>, rects: unknown, id: string) => {
        let rect: Record<string, unknown> | null = null;
        for (let i = 0; isArray(rects) && i < rects.length; i++) {
            const found = rects[i];
            if (isArray(found) && found[0] === id) rect = { x: found[1], y: found[2], width: found[3], height: found[4] };
        }
        if (rect === null) return detail;
        const copy = {};
        const keys = keysOf(detail);
        for (let i = 0; i < keys.length; i++) defineOwn(copy, keys[i]!, { value: detail[keys[i]!], writable: true, enumerable: true, configurable: true });
        defineOwn(copy, 'rect', { value: rect, writable: true, enumerable: true, configurable: true });
        return copy;
    };
    // A field of a frame from the view, its own only (BD6:CHL-2; class G): a frame that lacks the field would otherwise
    // read it through the worker's Object.prototype, where guest code can put a getter. The frames are structured
    // clones, so an own field is a plain data property. Every read of a received frame goes through this.
    const fieldOf = (record: any, name: string): any => (apply(hasOwnField, record, [name]) ? record[name] : undefined);
    const dispatch = (detail: any) => {
        if (!detail || typeof detail !== 'object' || !isEventType(fieldOf(detail, 'type'))) return;
        const ids = fieldOf(detail, 'ids');
        const rects = fieldOf(detail, 'rects');
        if (rects !== undefined) deleteOwn(detail, 'rects');
        const current = list<Handler>();
        for (let i = 0; i < handlers.length; i++) current[i] = handlers[i]!;
        for (let i = 0; i < current.length; i++) {
            const entry = current[i]!;
            if (!entry.active || entry.type !== fieldOf(detail, 'type')) continue;
            if (entry.id !== null) {
                let found = false;
                for (let k = 0; ids && k < ids.length; k++) if (ids[k] === entry.id) found = true;
                if (!found) continue;
            }
            try {
                entry.handler((entry.flags & RECT) !== 0 && entry.id !== null ? withRect(detail, rects, entry.id) : detail);
            } catch (error) {
                // reported like any uncaught error (logged by the listener below), without stopping the others
                if (reportUncaught) apply(reportUncaught, g, [error]);
                else log('error', [uncaught(StringConstructor(error))]);
            }
        }
    };

    const onRenderMessage = (event: MessageEvent) => {
        const data = apply(dataOf, event, []);
        if (!data || typeof data !== 'object') return;
        const type = fieldOf(data, 'type');
        if (type === 'VIEW_ACK') {
            // what the view refused of the one operation in flight (an operation past the view's budget, BR:ST2;
            // focus without the user's focus, R1:R4-5): said here, to the guest's own log
            const refused = fieldOf(data, 'refused');
            const kind = inFlight ? inFlight.kind : 'render';
            for (let i = 0; refused && i < refused.length; i++) {
                if (refused[i] === 'VIEW_FOCUS') {
                    log('warn', ["[Sandbox] sandboxView.set: the view refused focus: the user's focus is not in the sandbox (they last interacted with the host page, or the window is not focused); the rest was applied."]);
                    continue;
                }
                const why = refused[i] === 'VIEW_MAX_DEPTH'
                    ? 'it would nest elements more than ' + options.maxDepth + ' deep'
                    : refused[i] === 'VIEW_MAX_CHARACTERS'
                        ? 'the view would hold more than ' + options.maxCharacters + ' characters'
                        : refused[i] === 'VIEW_MAX_URLS'
                            ? 'the view would hold more than ' + options.maxUrls + ' URLs (src, srcset, poster, href)'
                            : refused[i] === 'VIEW_MAX_DISTINCT_URLS'
                                ? 'the view would load more than ' + options.maxDistinctUrls + ' distinct URLs in this environment'
                                : 'the view would hold more than ' + options.maxElements + ' elements';
                log('warn', ['[Sandbox] sandboxView.' + kind + ': the view refused ' + (kind === 'render' ? 'a render' : 'it') + ': ' + why + '; nothing of it was applied.']);
            }
            // what an applied render dropped (BD5:NEW-3), as the element's html notice says it of `html`: one line per
            // render at most, in the guest's own log and its budget
            const dropped = fieldOf(data, 'dropped');
            let script = false;
            let handler = false;
            let reference = false;
            for (let i = 0; dropped && i < dropped.length && i < 3; i++) {
                if (dropped[i] === 'script') script = true;
                else if (dropped[i] === 'handler') handler = true;
                else if (dropped[i] === 'reference') reference = true;
            }
            const scripts = script && handler ? 'the <script> elements and on… handlers' : script ? 'the <script> elements' : 'the on… handlers';
            if (script || handler || reference) {
                log('warn', ['[Sandbox] sandboxView.render: '
                    + (script || handler ? 'the view runs no script, so ' + scripts + ' of this render were dropped (code runs in the entry, in the worker)' : '')
                    + ((script || handler) && reference ? '; and ' : '')
                    + (reference ? 'a reference that names no file the view shows was dropped (the view shows CSS, raster images, fonts, audio, video and WebVTT; show SVG as inline <svg>)' : '')
                    + '.']);
            }
            inFlight = null;
            sendNext();
            return;
        }
        if (type === 'VIEW_EVENT') {
            // One frame of the view's events, in the order they were raised (research 23): each dispatched to its handlers,
            // which have all returned (a throwing one reported) when the frame is acknowledged. The view sends no further
            // continuous events before VIEW_EVENT_ACK (VIEW_INPUT_IN_FLIGHT), and only the prelude posts it: guest code
            // cannot reach the render port.
            const details = fieldOf(data, 'details');
            for (let i = 0; isArray(details) && i < details.length; i++) dispatch(details[i]);
            apply(post, renderPort, [{ type: 'VIEW_EVENT_ACK' }]);
        }
    };
    defineOwn(g, 'sandboxView', { value: freeze({ render, text, set, on }), writable: true, enumerable: true, configurable: true });

    // ---- the one INIT_WORKER ----
    let initialised = false;
    apply(addListener, g, ['message', (event: MessageEvent) => {
        if (!event.isTrusted) return; // isTrusted is an own, unforgeable property
        apply(stopImmediate, event, []);
        if (initialised) return;
        const data = apply(dataOf, event, []);
        if (!data || typeof data !== 'object') return;
        const type = fieldOf(data, 'type');
        if (type !== 'INIT_WORKER') return;
        const ports = apply(portsOf, event, []);
        if (!ports || ports.length !== 2) return;
        initialised = true;
        renderPort = ports[1];
        apply(addListener, renderPort, ['message', onRenderMessage]);
        apply(startPort, renderPort, []);
        // Always the first frame on the render port: the view revokes the worker's source URL on it (AR:C1).
        // Before attach(), so it precedes everything. Which errors were the entry's is not said here: the marker
        // error says it in the order of the errors themselves (the entry failure, below).
        apply(post, renderPort, [{ type: 'VIEW_STARTED' }]);
        attach(ports[0]);
        syncListen();
        sendNext();
    }, true]);

    // ---- entry failure ----
    // An uncaught error while the entry runs (before the line after it calls the marker) is left alone: it
    // reaches the Worker object in the view, which reports GUEST_ERROR, and the host ends the sandbox. The marker
    // ends the entry with an error of its own, the build's marker error (its message is the marker's name, which the
    // view is given in INIT_VIEW), and leaves it alone too: on the Worker object, whose errors arrive in the order they
    // were raised, it is the line between the entry's errors and the later ones (S75, class B; the view's
    // comment on the worker's errors says why not VIEW_STARTED). It is stopped here, so no listener of the guest's sees
    // it. If the entry threw, the marker never runs: every error then is the entry's, and ends the sandbox.
    // Every later uncaught error is cancelled here and logged, so it never ends the sandbox, except one the browser
    // muted here: in WebKit, once the view has revoked the worker's source URL (AR:C1), an error thrown by code
    // from that script reads "Script error." in the worker, while the Worker object in the view still gets its text;
    // and so, from the start, does one thrown by code compiled from a string (Function, eval: execute()). Such an
    // error is left to the view, which logs it.
    // The event's fields are read only through the getters captured above (R5:N-2): the event's own
    // accessors are the guest's to replace, and a replaced one could make any error look muted, so that it reached the
    // view uncancelled, or throw, so that the listener stopped before it cancelled (Firefox then ended the sandbox as
    // if the entry had failed). The captured getters cannot be replaced, cannot throw for a trusted ErrorEvent, and the
    // reads are in a try/catch besides: anything unexpected is not muted, so it is cancelled. The one decision taken
    // before cancelling, "is it muted", reads nothing guest code can change; everything else is read after it.
    let entryRan = false;
    // Its text on the Worker object is the engine's "name: message"; both are its own, so no prototype the guest can
    // change takes part in it.
    const marker = new ErrorConstructor(options.entryDoneName);
    defineOwn(marker, 'name', { value: 'Error' });
    const isMarker = (event: ErrorEvent) => {
        try {
            return apply(errorEventError, event, []) === marker;
        } catch {
            return false;
        }
    };
    const isMuted = (event: ErrorEvent) => {
        try {
            return apply(errorEventError, event, []) === null && apply(errorEventMessage, event, []) === 'Script error.';
        } catch {
            return false;
        }
    };
    const messageOf = (event: ErrorEvent) => {
        try {
            return StringConstructor(apply(errorEventMessage, event, []));
        } catch {
            return 'an error';
        }
    };
    apply(addListener, g, ['error', (event: ErrorEvent) => {
        if (!event.isTrusted) return; // isTrusted is an own, unforgeable property; only trusted errors reach the view
        if (!entryRan) return;
        if (isMarker(event)) {
            apply(stopImmediate, event, []);
            return;
        }
        if (isMuted(event)) return;
        apply(cancel, event, []);
        log('error', [uncaught(messageOf(event))]);
    }, true]);
    // Reported at once (reportError): an error thrown at the end of the script is reported only after the microtasks
    // the entry queued have run in Firefox and WebKit (measured), so an error of theirs reached the view before it.
    defineOwn(g, options.entryDoneName, {
        value: () => {
            entryRan = true;
            if (reportUncaught) apply(reportUncaught, g, [marker]);
            else throw marker;
        },
    });
}

/**
 * The first thing the strict worker runs (AR:C2). Stringified; self-contained.
 *
 * The worker's source is one classic script: the prelude, then the entry. The host evaluates the entry in its
 * own function scope, so its top-level declarations are local and cannot touch the globals the prelude
 * captures and deletes. But the entry's text could close that function early and declare at the top level of
 * the script, and a script's declarations are instantiated before any of it runs, so before the prelude. What they leave
 * on the global object is one kind of property (BD10:OPEN-1). A `var`, or a function declaration (an Annex B function
 * in a block too), of a name the global object does not have as its own becomes an own data property, writable and not
 * configurable (CreateGlobalVarBinding): a `var`'s value is `undefined`, which shadows a name of the scope's prototypes
 * (`navigator`, `setTimeout`, `indexedDB`, …) for every `g.name` the prelude reads. A function declaration makes such a
 * property of any configurable own one it meets too (CreateGlobalFunctionBinding); a `var` of an own name changes
 * nothing. No global of the platform is of that kind: a fresh dedicated worker's own non-configurable properties are
 * `Infinity`, `NaN` and `undefined`, all read-only, on Chromium, Firefox and WebKit (test/e2e/entry-scope-domain.spec.ts).
 * So an own property that is writable and not configurable means the entry escaped its scope, and the worker refuses to
 * start: the error ends the sandbox with "the guest entry failed to start".
 *
 * Until this check has passed, any global name may be bound to a function the entry declared, `String` and `Error`
 * among them, so the check names no global at all, on its passing path and on its failing one (BD9:CHL-1; the realms
 * registry's BEFORE_SCOPE_CHECK, which a source scan enforces): it reads only its parameter, `g`, the script's `this`,
 * which is the global object, and intrinsics reached through syntax. Object is an object literal's constructor, the
 * name a string primitive whose methods are %String.prototype%'s, and the thrown error's constructor %Error%, the
 * prototype of the constructor of a TypeError the engine raises. It reads no property of `g` but through Object's
 * own functions, which call nothing of the guest's, and of the descriptors they make it reads `configurable` and
 * `writable`, each the descriptor's own or %Object.prototype%'s, which no declaration reaches.
 *
 * A top-level let, const or class is no property of the global object: every `g.name` the prelude reads stays the
 * platform's. One that shadows a name the prelude reads bare is in its temporal dead zone while the prelude runs, so the
 * read throws a ReferenceError, which ends the sandbox the same way, before the entry runs. Once the entry ran, such a
 * binding would shadow the global marker the line after the entry calls, which is why the marker's name is drawn per
 * build (entryDoneName, BR:ST4): the entry's text, fixed before the build, cannot name it.
 */
export function assertEntryScoped(g: object) {
    const O = ({}).constructor as ObjectConstructor;
    const declared = (name: string) => {
        const descriptor = O.getOwnPropertyDescriptor(g, name);
        if (!descriptor) return false;
        return descriptor.configurable === false && descriptor.writable === true;
    };
    // The refusal, an instance of %Error%: the [[Prototype]] of %TypeError%, whose instance the engine throws for a
    // property defined on a primitive.
    const refuse = (name: string): never => {
        const message = '[Sandbox] the entry declares "' + name.slice(0, 64) + '" at the top level of the worker script, outside its own scope; the worker did not start';
        try {
            O.defineProperty(0, '', {});
        } catch (typeError) {
            const Refusal: ErrorConstructor = O.getPrototypeOf(O.getPrototypeOf(typeError).constructor);
            throw new Refusal(message);
        }
        throw message; // not reached: a definition on a primitive always throws, and the refusal stands without %Error%
    };
    const names = O.getOwnPropertyNames(g);
    for (let i = 0; i < names.length; i++) {
        if (declared(names[i]!)) refuse(names[i]!);
    }
}

// ---- host side ---------------------------------------------------------------------------------

/** The literal the view bootstrap is given (in its text). */
export const VIEW_OPTIONS: ViewOptions = {
    render: RENDER_RULES,
    maxRender: VIEW_RENDER_MAX_LENGTH,
    maxTarget: VIEW_TARGET_MAX_LENGTH,
    rates: { characters: VIEW_RENDER_CHARACTERS_PER_SECOND, time: VIEW_APPLY_MS_PER_SECOND, urls: VIEW_URLS_PER_SECOND },
    maxOperation: VIEW_MAX_OPERATION_MS,
    overrunWindow: VIEW_OVERRUN_WINDOW_MS,
    maxDistinctUrls: VIEW_MAX_DISTINCT_URLS,
    maxCssDepth: VIEW_MAX_CSS_DEPTH,
    violationLimit: 100, // VIOLATION_EVENT_LIMIT (violation.ts); a test keeps them equal
    violationDirectives: VIOLATION_DIRECTIVES,
    violationMaxString: 2048, // VIOLATION_MAX_STRING (violation.ts); a test keeps them equal
    events: { types: VIEW_EVENT_TYPES, continuous: VIEW_CONTINUOUS_EVENT_TYPES, inFlight: VIEW_INPUT_IN_FLIGHT, ...VIEW_EVENT_LIMITS },
    style: { properties: VIEW_STYLE_PROPERTIES, ...VIEW_SET_STYLE_LIMITS },
    trustedTypesPolicy: TRUSTED_TYPES_POLICY,
    writeTypes: VIEW_WRITE_TYPES,
    // the host cuts these texts to the same length again on receipt (host.ts), and dispatches at most
    // LOG_EVENTS_PER_SECOND guest lines in any one second
    guestText: { maxLength: 2048, perSecond: LOG_EVENTS_PER_SECOND, uncaughtCharacters: UNCAUGHT_CHARACTERS_PER_SECOND },
    stillStyle: VIEW_STILL_STYLE,
    still: { pseudoElements: VIEW_STILL_PSEUDO_ELEMENTS, declarations: VIEW_STILL_DECLARATIONS },
    namePrefixDigits: VIEW_NAME_PREFIX_DIGITS,
    values: VIEW_VALUE_KINDS,
    insertionKinds: VIEW_INSERTION_KINDS,
    insertions: VIEW_INSERTIONS,
    linkStops: VIEW_LINK_CLICK_STOPS,
    reveal: { events: VIEW_REVEAL_EVENTS, focusKeys: VIEW_FOCUS_KEYS, slack: VIEW_REVEAL_SLACK_PX },
    wrapperStyle: WRAPPER_STYLE,
    versionAttribute: VERSION_ATTRIBUTE,
    gates: { view: gateNames('view'), worker: [...new Set([...gateNames('worker').sealed, ...gateNames('worker').strict])], violations: gateViolations() },
    policy: policyCheckOptions(),
    ...GATE_CANARIES,
    appFiles: {
        root: VIRTUAL_ROOT,
        viewTypes: VIEW_FILE_TYPES,
        kinds: { style: LOAD_KINDS.style, font: LOAD_KINDS.font, image: LOAD_KINDS.image },
        charsets: UTF8_CHARSETS,
        charsetRule: CHARSET_RULE.source,
        slotBytes: SLOT_URL_BYTES,
        maxBytes: MAX_REWRITTEN_BYTES,
        maxUrl: MAX_PATH_LENGTH,
        maxNotes: MAX_FILES,
        maxCssDepth: VIEW_MAX_CSS_DEPTH,
    },
    findings: { worker: findingsOf('worker'), view: findingsOf('view') },
    entryScan: `(function (text) { return (${entryHoldsNoImport.toString()})(text, ${importExpressionAt.toString()}, ${pastTrivia.toString()}); })`,
    pointerQuietMs: AUTO_RESIZE_POINTER_QUIET_MS,
};

// The bootstrap's text and its hash, with the bridge frame's part they were built for (the network modes', or none).
let cached: { bridge: string | null; text: string; hash: string | null } | null = null;

/**
 * What viewScriptHash() warns, once, when the library runs from its sources and not from the built package (BD3:NEW-1):
 * the bootstrap's text is then the functions as the bundler or runtime prints them, so the hash differs between a build
 * step and the page's bundle of the same sources, and the page's policy would refuse the view's startup script.
 */
export const SOURCES_HASH_WARNING = "viewScriptHash() was computed from the library's sources, not from the built package: a bundler prints the bootstrap's functions its own way, so a build step that imports the sources gets another hash than the page that runs them, and a host policy that lists it refuses the view's startup script. Import the built package (dist/index.js, `bun run build:lib`), or read this value in the page that runs the sources (docs/API.md#host-page-policy).";
let warnedSourcesHash = false;

/**
 * The role attribute of the bootstrap's script element in the fetch bridge's frame (bridge-frame.ts,
 * buildBridgeDocument). The library has one hashed bootstrap, so one hash in the host page's policy admits both of its
 * documents (BD1:ISO-1): in a script element with this attribute it runs the bridge's frame (in-bridge-frame.ts), in any
 * other the view. The attribute is outside the hashed text, and both documents are the library's own, built before any
 * guest byte exists.
 */
export const BRIDGE_ROLE = 'fetch-bridge';

/**
 * The directive every source the library generates for a sandbox realm starts with (BD5:CHL-3, class G): its code is
 * strict-mode code, so V8's structured stack traces (`Error.prepareStackTrace`, a global the guest sets) give guest code
 * no library function or receiver through `CallSite.getFunction()` and `getThis()`. A source that also carries guest code
 * (strict mode's worker: the entry) has it at the head of the function its library code runs in, so the guest's own
 * code keeps the semantics it was written for. test/unit/bootstrap-builds.test.ts checks every generated source.
 */
export const STRICT_DIRECTIVE = "'use strict';";

/**
 * The environment gate (S74, environment-check.ts): `body` wrapped so that it runs only in the document the library
 * built. After the strict directive ({@link STRICT_DIRECTIVE}), the gate is the one statement of the text it starts: the
 * check first, given the expected values as one literal, `host` (the expression for the host page's window, which a
 * refusal is posted to) and whether to stop the document's parser on a refusal; everything else of the bootstrap is
 * inside the block.
 */
export function environmentGate(host: string, stopParsing: boolean, body: string): string {
    return `${STRICT_DIRECTIVE}if ((${checkSandboxEnvironment.toString()})(${JSON.stringify(ENVIRONMENT_EXPECTED)}, ${host}, ${stopParsing}) === null) {${body}}`;
}

/**
 * The bootstrap's text for `options`, built from the functions it runs (the tests build it with other options): the
 * view of strict and sealed mode and, in a build with the network modes, the fetch bridge's frame where its script
 * element has the bridge's role (BRIDGE_ROLE). `bridge` is that frame's part (network-modes.ts, bridgeBootstrap), or
 * null: a build without the network modes has no such frame, and its bootstrap runs the view alone.
 */
export function viewBootstrapSource(options: ViewOptions, bridge: string | null = bridgeBootstrap()): string {
    const view = `(${inSandboxView.toString()})(${inSandboxFiles.toString()}, ${sanitizeRender.toString()}, ${viewBudget.toString()}, ${cssLoadBound.toString()}, ${cssReferences.toString()}, ${withKeptReferences.toString()}, ${keepsUrl.toString()}, ${JSON.stringify(options).replaceAll('<', '\\u003c')}, ${viewInputOutbox.toString()}, ${isStyleProperty.toString()}, ${styleMarkup.toString()}, ${viewControlNames.toString()}, ${viewFilesPlan.toString()}, ${workerSource.toString()});`;
    // The gate first (environment-check.ts): a refusal goes to the host page's window, which is the view's grandparent
    // and the bridge frame's parent.
    if (bridge === null) return `(function () {${environmentGate('parent.parent', false, view)}})();`;
    const script = 'var s = document.currentScript;';
    const host = `(document.currentScript && document.currentScript.getAttribute('data-role') === '${BRIDGE_ROLE}' ? parent : parent.parent)`;
    return `(function () {${environmentGate(host, false, `${script} if (s && s.getAttribute('data-role') === '${BRIDGE_ROLE}') {${bridge}} else {${view}}`)}})();`;
}

/**
 * The view bootstrap as one string literal, in the published bundle (R2:C-8): scripts/build-lib.ts builds
 * the text below once, from the sources, and bundles it in as this constant. The text that is hashed is then a value of
 * the package, not the text of its functions as wherever the bundle runs prints them: a consumer's bundler or minifier
 * rewrites functions and leaves a string's value alone, so the hash an embedder computes in a build step (Node or Bun,
 * importing the package) is the one the browser computes for the script the element injects. Hashing the functions'
 * Function.prototype.toString() would give one hash plain and another minified, and a host page that listed
 * the build-time hash would end with "the sandbox's startup script did not run". Undefined where the sources run unbundled
 * (the dev server, the unit tests): there the text is built from the functions, as it always matches the page serving it. A consumer that
 * bundles the sources has no literal either: its transpiler prints the functions its own way, so a build step that
 * imports the sources computes another hash than the page's bundle does. viewScriptHash() says so (BD3:NEW-1).
 */
declare const __WEB_SANDBOX_VIEW_BOOTSTRAP__: string | undefined;

/**
 * The view bootstrap's text: constant for this page, built once. Throws if it could not be hashed as written (A3): a CR
 * or NUL, or anything that ends a script element.
 */
export function viewBootstrapText(): string {
    return bootstrap().text;
}

/** The hash-source of the view bootstrap, computed once per page (script-hash.ts). */
export function viewBootstrapHash(): string {
    const built = bootstrap();
    built.hash ??= scriptHashSource(built.text);
    return built.hash;
}

// The fetch bridge frame's part of the bootstrap in this build: the network modes', or null where the build has none.
const bridgeBootstrap = (): string | null => networkModes()?.bridgeBootstrap ?? null;

// The bootstrap of this build, made once: again only if the network modes were installed since (the network build's
// entry installs them as it is imported, before anything asks).
function bootstrap(): NonNullable<typeof cached> {
    const bridge = bridgeBootstrap();
    if (cached !== null && cached.bridge === bridge) return cached;
    const text = typeof __WEB_SANDBOX_VIEW_BOOTSTRAP__ === 'string' ? __WEB_SANDBOX_VIEW_BOOTSTRAP__ : viewBootstrapSource(VIEW_OPTIONS, bridge);
    assertHashableScript(text);
    cached = { bridge, text, hash: null };
    return cached;
}

/**
 * The CSP hash source of the library's bootstrap for this build of the package, to allow in the host page's own
 * Content-Security-Policy for strict mode (R1:R4-5): strict mode's view runs it and, in a build with the network modes,
 * so does the fetch bridge's frame. Sealed mode's view needs none in the host page's policy: it is the served file,
 * whose own policy admits its bootstrap.
 *
 * @remarks
 * It is the very value the element puts in the `script-src` of its `srcdoc` documents, which inherit the host page's
 * policy (docs/API.md#host-page-policy), so one hash admits them: strict mode's view, and with `fetchBridge` the frame
 * that makes the bridge's requests, in every mode that has it (BD1:ISO-1). In the default build it is the hash of sealed
 * mode's bootstrap, the text `sealed-document.html` holds and its policy admits; the host page lists it for nothing. In the built package the bootstrap
 * is a string literal of the bundle, so the hash is the same in a build step (importing the package needs no DOM) and in
 * the browser, however the embedder's app is bundled or minified. It changes only with the package's version and its
 * build: the default build's bootstrap has no bridge frame's part, so its hash is not the network build's
 * (docs/API.md#builds).
 *
 * The sources have no such literal: a project that bundles `src/index.ts` (not the built package) gets the hash of the
 * functions as its own transpiler prints them, which a build step that imports the sources does not compute. There the
 * value is right only where it is read, in the page that runs the sources, and the first call in a process or page
 * warns (BD3:NEW-1).
 *
 * @returns The hash source, `'sha256-…'`, quotes included.
 */
export function viewScriptHash(): string {
    if (typeof __WEB_SANDBOX_VIEW_BOOTSTRAP__ !== 'string' && !warnedSourcesHash) {
        warnedSourcesHash = true;
        console.warn(SOURCES_HASH_WARNING);
    }
    return viewBootstrapHash();
}

