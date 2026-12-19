/**
 * The limits of the modes, each stated once (docs/API.md, "Mode limits", is rendered from this registry; the README and
 * the backlog link to it).
 *
 * - `sealed-strict`: what remains for strict mode and for sealed mode, the default, which shares its view and worker
 *   (sealed mode has no network, so the items about requests and cookies are strict mode's).
 * - `cooperative`: cooperative mode's frozen list. The library adds no new guest-realm patch there: a new finding in
 *   cooperative mode is a row here. None of them applies in sealed or in strict mode; worker mode shares the reports
 *   item only.
 *
 * `text` is Markdown whose links are relative to docs/API.md, where it is rendered. A row's claims are the owner's
 * documented limits: reword one only to keep it true, never to change what it says.
 *
 * Not imported by the library: a registry, read by the tests and the docs (src/lib/build-modules.ts).
 */
import { VIEW_APPLY_MS_PER_SECOND, VIEW_MAX_OPERATION_MS, VIEW_OVERRUN_WINDOW_MS, VIEW_URLS_PER_SECOND } from './in-sandbox-view';

// The view's long-run bound in shares of the thread (docs/API.md, "(a) The long-run bound"): its own time a second, and
// the browser's work on its loads at about 1 ms of the thread each.
const VIEW_OWN_SHARE_PERCENT = VIEW_APPLY_MS_PER_SECOND / 10;
const VIEW_LOAD_POINTS = VIEW_URLS_PER_SECOND / 10;
const OVERRUN_WINDOW_MINUTES = VIEW_OVERRUN_WINDOW_MS / 60_000;

/** Which list a limit is on. */
export type ModeLimitScope = 'sealed-strict' | 'cooperative';

/** One limit: its short name, which list it is on and the Markdown that states it. */
export interface ModeLimit {
    readonly scope: ModeLimitScope;
    readonly title: string;
    readonly text: string;
}

export const MODE_LIMITS = {
    availability: {
        scope: 'sealed-strict',
        title: `The host page's availability`,
        text: `Strict mode protects confidentiality and egress. It does not protect the host page's availability wherever the
view shares the host page's thread: Firefox, Safari and every WebKit browser, Android WebView, and Chromium
without sandboxed-iframe isolation (the headless shell). There the view's cost is one stated bound, [The view's
cost to the host page](#the-views-cost-to-the-host-page), measured on every engine by
\`test/e2e/view-bound.spec.ts\`: an average share of the thread of at most ${VIEW_OWN_SHARE_PERCENT}% for the view's own work
(\`VIEW_APPLY_MS_PER_SECOND\`, ${VIEW_APPLY_MS_PER_SECOND} ms a second) plus at most ${VIEW_LOAD_POINTS} points for the browser's work on
the loads it makes (\`VIEW_URLS_PER_SECOND\`, ${VIEW_URLS_PER_SECOND} loads a second); at most one stall past
\`VIEW_MAX_OPERATION_MS\` (${VIEW_MAX_OPERATION_MS} ms) per \`VIEW_OVERRUN_WINDOW_MS\` (${OVERRUN_WINDOW_MINUTES} minutes) beyond the first (the second operation past it within the window ends the sandbox),
each that operation's own cost, which nothing can interrupt; the rates and caps that bound the rest; and a
closed list of what is outside it: animations and transitions while \`allowAnimations\` is \`true\` (an opt-in),
animated images, indeterminate \`<progress>\` and autoplaying media, relayout after image decodes and font swaps,
the documented single-operation stalls (CSS filters, bidirectional text, small CSS changes over many elements,
Chromium's \`<img>\`, WebKit's 250 000-character textarea), memory, \`:hover\` restyles while the user's pointer
moves, and Firefox's cost of unhandled rejections.

One gap is open in the bounds above, backlogged and not mitigated now (OR-2026-10-21-fix-leaks-first): on desktop Chromium
one documented stall over about 5 s ends the sandbox ([S79](backlog/S79.md#s79)), and because all the sandboxed
frames of the page can share the view's process, one sandbox's loop or stall can end another's view too
([research 16](research/16_view_isolation/README.md)). \`terminate()\` ends such a flood, after the reports
already queued are processed.

Cooperative mode is no better: there a guest \`while (true) {}\` freezes the host page wherever the frame shares
its thread.`,
    },
    cssProbing: {
        scope: 'sealed-strict',
        title: `CSS probing the view's own content`,
        text: `CSS loads nothing from the network in the view, but it can still read the view's own content by style.`,
    },
    workerReports: {
        scope: 'sealed-strict',
        title: `Worker \`violation\` reports (\`source: 'logic'\`)`,
        text: `The request gate's are the same on every engine; the browser's own worker reports (a redirect it refuses) are
per engine (WebKit raises none in workers); all are influenced by guest code. The view's reports are complete
and unforgeable up to the cap.`,
    },
    selfClosingWorker: {
        scope: 'sealed-strict',
        title: `A worker that closes itself, and memory`,
        text: `A worker that closes itself is noticed only by the watchdog; memory is not bounded.`,
    },
    userKeys: {
        scope: 'sealed-strict',
        title: `The user's own keys scroll the host page`,
        text: `As in any frame: their typing reveals the focused field's caret, and their Tab the control it lands on, by an
amount the app chooses within the element's box; so do their press on a date or time input or a customizable
select on Chromium and their drop of the app's own text into a field on Firefox ([the
warning](#warning-acts-scroll)). A field the app fixes outside its frame (Firefox, WebKit) and a customizable
select's picker (Chromium) are revealed past the element's box, as far as the page scrolls
([S111](backlog/S111.md#s111), documented). Nothing of the view scrolls the host page without an act of the user's.
What to do: [the warning](#warning-keys-scroll).`,
    },
    pointerAndWindow: {
        scope: 'sealed-strict',
        title: `The pointer and the window`,
        text: `On Firefox a cursor image of the app's is drawn up to 128 px outside the element, while the click lands in the
sandbox (what to do: [the warning](#warning-pointer-and-window)). And the app learns which part of its own box
the window shows or comes near (\`loading="lazy"\`, \`content-visibility: auto\`), as any frame does; nothing of the
host page's content.`,
    },
    cookies: {
        scope: 'sealed-strict',
        title: `Cookies`,
        text: `No request of strict mode carries one, on any engine: \`fetch()\` and \`XMLHttpRequest\` send none, the worker opens
no WebSocket, and the view's elements load as CORS requests without credentials while its CSS keeps no network
URL. The sandbox's frame is credentialless, which only some engines honour, for the requests of the other modes
the library cannot strip: a WebSocket handshake in cooperative and worker mode (a listed \`wss://\` server must
check \`Origin\`), in cooperative mode also the loads of rendered markup and CSS, \`sendBeacon()\`, \`EventSource\`,
an \`<a ping>\` click and a nested frame's requests. Every mode drops an \`origins\` entry on the host page's site
from every kind, with a warning. The site is decided from the page's origin (\`self.origin\`) with no probe: the
page's host and every host that shares its last two labels (\`api.example.com\` for \`app.example.com\`), which can
refuse another site under a suffix such as \`github.io\`. A loopback, private or link-local host is kept, with a
warning, only when the host page is itself on one, and dropped otherwise. Use the fetch bridge for an API that
knows the user: it sends no credentials. What the engines would send is in [the cookies by
engine](#cookies-by-engine), and the requests the gate does not cover in [the cookie
carriers](#cookie-carriers).`,
    },
    sameThread: {
        scope: 'cooperative',
        title: `Same-thread execution`,
        text: `Where the browser runs the guest frame on the host page's thread (WebKit always, Chromium in some environments),
a guest loop freezes the host page and no watchdog can stop it.`,
    },
    guestFrames: {
        scope: 'cooperative',
        title: `A frame the guest creates`,
        text: `From markup (\`srcdoc\`, \`about:blank\`) it is a realm of its own, with the platform's WebRTC (its ICE leaves), \`fetch\` (Firefox's \`keepalive\` fetch), history traversal (moves the host page in Firefox and WebKit) and naming (do not use named targets on a host page that embeds sandboxes); in WebKit it reads the
host page URL as its referrer. \`frame-src 'none'\` refuses only frames that load a URL, not frames made
from markup.`,
    },
    guestWorkers: {
        scope: 'cooperative',
        title: `A worker the guest creates`,
        text: `From the guest document or a frame it creates, it is a realm of its own, which the library never reaches; its
\`EventSource\` and \`FontFace\` meet the policy on the engines measured on 2026-11-14. On WebKit under your page's
\`Cross-Origin-Embedder-Policy: require-corp\`, two of the guest's workers share memory, from which it can build a
fine clock: a Spectre-style read of your page's process is a remote possibility ([the
warning](#warning-cooperative-shared-memory), BD12:REALM-1, OR-2026-12-12-cooperative-shared-memory).`,
    },
    preconnect: {
        scope: 'cooperative',
        title: `WebKit's preconnect`,
        text: `\`<link rel=preconnect>\` opens a connection to any origin.`,
    },
    uncoveredRequests: {
        scope: 'cooperative',
        title: `Requests the gate does not cover`,
        text: `They carry the browser's cookies where the engine sends them: \`navigator.sendBeacon()\`, \`new EventSource(url, {
withCredentials: true })\`, an \`<a ping>\` click (a POST; Firefox sends none) and the requests of a frame or
worker the guest creates (their own \`fetch()\` with \`credentials: 'include'\`). The request gate covers \`fetch()\`,
\`XMLHttpRequest\` and \`WebSocket\` only. [The table](#cookie-carriers) lists them (\`COOKIE_CARRIERS\`, \`src/lib/cookie-facts.ts\`; BD3:DOC-1), and [the cookies by
engine](#cookies-by-engine) say what each engine sends.`,
    },
    focusAndClipboard: {
        scope: 'cooperative',
        title: `Focus and the clipboard`,
        text: `Guest code takes focus from the host page and receives the user's keystrokes in Firefox (in Chromium and WebKit
the host page keeps focus), and after a click in the guest writes the clipboard (\`writeText()\` in Firefox and
WebKit, \`execCommand('copy')\` in Chromium and Firefox).`,
    },
    messages: {
        scope: 'cooperative',
        title: `Messages`,
        text: `The guest can post to the host window; check \`event.source\`.`,
    },
    linkActions: {
        scope: 'cooperative',
        title: `The user's link actions`,
        text: `Ctrl-, Shift- or middle-click, or Ctrl/Shift+Enter, on a guest link opens a new tab at the guest's URL in
Chromium and Firefox, without \`allow-popups\` (Playwright's WebKit opens none, a measurement limit). A modifier
click the guest's own script synthesizes opens one in Firefox within a user's activation, and in no other
engine; on a submit button (with \`allow-forms\`, an unsafe capability) a user's own modifier click makes
Chromium open the submission in a new tab past \`form-action\`.`,
    },
    trustedTypes: {
        scope: 'cooperative',
        title: `Trusted Types`,
        text: `Under a host page's \`require-trusted-types-for 'script'\` the guest inherits the requirement, so its own scripts,
the import map and the markup the bootstrap writes for registered files need Trusted Types too (strict mode
renders as usual: its view assigns through its own policy; in every mode \`execute()\` is refused). A browser
without Trusted Types applies a page's requirement only from \`hostContentSecurityPolicy\` ([Trusted Types without
the browser](#trusted-types-without-the-browser)).`,
    },
    sessionHistory: {
        scope: 'cooperative',
        title: `Session history`,
        text: `The guest's fragment navigations add entries to the tab's history (the back button walks them first), and in
Chromium so does a navigation the wrapper refuses.`,
    },
    guestStalls: {
        scope: 'cooperative',
        title: `Guest-only stalls`,
        text: `A guest that never finishes its document (BR:CB3) stays \`ready\`, and its calls time out; Firefox replaces a guest's
\`<meta refresh>\` with a document that announces nothing. The watchdog ends either where it is on.`,
    },
    forgeableReports: {
        scope: 'cooperative',
        title: `Forgeable reports`,
        text: `Every \`violation\` report comes from the guest's realm, so guest code can forge or suppress it; a frame the guest
creates reports to itself (worker mode: per engine, as in strict mode's worker).`,
    },
    hostUrlAndOrigin: {
        scope: 'cooperative',
        title: `The host page's URL and origin`,
        text: `The pre-policy window of a \`<meta>\` policy over guest markup; the host origin in \`ancestorOrigins\` and,
when the guest asks, in image \`Referer\` (Firefox, WebKit); WebKit's full host URL to same-site origins when
the guest asks. Strict mode's view holds no guest markup when its policy arrives, and no guest request
carries a \`Referer\`.`,
    },
} as const satisfies Record<string, ModeLimit>;

/** The id of a limit of {@link MODE_LIMITS}. */
export type ModeLimitId = keyof typeof MODE_LIMITS;

/** The limits of one list, in the order the registry declares them. */
export const limitsOf = (scope: ModeLimitScope): readonly (readonly [ModeLimitId, ModeLimit])[] => {
    const entries = Object.entries(MODE_LIMITS) as [ModeLimitId, ModeLimit][];
    return entries.filter(([, limit]) => limit.scope === scope);
};
