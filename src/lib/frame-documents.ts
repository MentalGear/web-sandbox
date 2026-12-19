/**
 * What every frame of the library's has in common, in both builds: the attributes of its isolation
 * (setWrapperFrameIsolation), the base URL and the referrer policy its documents state, the wrapper's one stylesheet
 * (which sealed mode's served file sizes its view by: sealed-document.ts), and the escapes of what the library writes
 * into a document or a script. The `srcdoc` documents themselves (the wrapper, the guest's, strict mode's view and the
 * fetch bridge's frame) are the network modes' (srcdoc-documents.ts): sealed mode's view is the served file, which the
 * element frames by its URL and never writes.
 */

/**
 * The base URL the guest inherits (backlog S15). A srcdoc document takes its base URL from the document
 * that embeds it, so without this the guest's document.baseURI — and every relative URL it resolves,
 * import.meta.url of an inline module, a link's href — is the host page's full URL: path, query and
 * fragment. The wrapper sets this inert base and the guest inherits it instead; the guest cannot replace
 * it, since its policy has base-uri 'none'.
 *
 * about:blank rather than an https://….invalid URL: a relative URL cannot be resolved against it at
 * all, so relative URLs in guest markup fail closed — no request, not even one that CSP then blocks —
 * where an .invalid base would turn them into real requests that only the policy stops. Absolute URLs
 * (blob: files, workers, allowlisted origins) are unaffected. In Chromium, Firefox
 * and WebKit baseURI and import.meta.url read about:blank; `<img src="x.png">` sends nothing.
 * Relative references to REGISTERED files are resolved by the host before the guest exists
 * (markup-references.ts); every other relative URL still fails closed here.
 *
 * The host page's own `base-uri` can refuse this element (the frames inherit its policy), which leaves the host page's
 * URL as the guest's base. Every bootstrap reads its base URL first (environment-check.ts, S74) and stays inert on
 * anything but this value; the element then ends the sandbox.
 */
export const WRAPPER_BASE = 'about:blank';

/**
 * The name of sealed mode's served file (sealed-document.ts generates it): in each build's output directory, in the
 * package's `exports`, and in the reasons that tell an embedder to serve it (reasons.ts).
 */
export const SEALED_DOCUMENT_FILE = 'sealed-document.html';

/**
 * The referrer policy of both frames (backlog S15). Set as the iframe attribute, it decides what the
 * guest's document.referrer is: WebKit otherwise reports the host page's origin there, or its full URL
 * when the host page's own policy allows that. Set as the wrapper's <meta name="referrer">, it is the
 * policy the guest inherits, so the guest's requests carry no Referer by default (Firefox and WebKit
 * otherwise send the host origin on image requests). The guest can choose another policy for its own
 * requests — no document can prevent that. To a cross-site target the Referer it can produce carries at
 * most the host origin (S15 platform limits in docs/backlog/S15.md); to a same-site target WebKit sends the full
 * host URL (S18). And WebKit gives a frame the GUEST creates the host page URL as its document.referrer,
 * because it takes it from the first non-srcdoc document up the tree (S17). Strict mode closes both (ADR-005).
 */
export const FRAME_REFERRER_POLICY = 'no-referrer';

/**
 * The attribute that makes the wrapper iframe credentialless (S74, class A, `INHERITED_CONTEXT.cookies`). Chromium loads
 * a credentialless frame, and every frame and worker nested in it, with an empty, ephemeral cookie jar and storage: no
 * request of the sandbox carries a cookie of the host site's or of the site it is made to, whatever its SameSite value,
 * its kind (fetch, `no-cors`, an image, a stylesheet, a WebSocket) or its destination. Firefox and WebKit have no such
 * attribute and ignore it (cookie-facts.ts says what they send). The frame's popups open `noopener`: the guest's
 * `window.open()` returns null, and the page it opens cannot reach back to the guest.
 */
export const FRAME_CREDENTIALLESS = 'credentialless';

/**
 * The attributes every frame the library makes for a sandbox carries besides `sandbox` and the permissions: both wrapper
 * iframes (strict, and cooperative or worker mode) and the fetch bridge's frame. They are the referrer policy
 * (FRAME_REFERRER_POLICY) and FRAME_CREDENTIALLESS. A structural test (test/unit/frame-isolation.test.ts) fails for a
 * frame made in `src/` that does not go through here.
 */
export function setWrapperFrameIsolation(iframe: HTMLIFrameElement): void {
    iframe.setAttribute('referrerpolicy', FRAME_REFERRER_POLICY);
    iframe.setAttribute(FRAME_CREDENTIALLESS, '');
}

/**
 * Escapes a value for use inside a double-quoted HTML attribute.
 */
export function escapeAttribute(value: string): string {
    return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

/**
 * Serializes a value as a JS literal that is safe to place inside an inline <script>.
 */
export function toInlineScriptLiteral(value: unknown): string {
    // escaping "<" means the literal can never contain "</script>" or "<!--"
    return JSON.stringify(value).replaceAll('<', '\\u003c');
}

/**
 * The wrapper's one stylesheet: the guest frame fills the wrapper. A srcdoc document inherits the host page's policy
 * (R1:R3-1), so a host page whose style-src has neither 'unsafe-inline' nor this text's hash
 * (the hash of WRAPPER_STYLE: a constant of the library that docs/API.md#host-page-policy lists, kept equal by test/unit/host-page-policy.test.ts) refuses it.
 * Without it the frame still fills the width and has no border or margin (attributes, which no style-src governs),
 * but is 150 px high: nothing but CSS sizes a frame's height to a parent of auto height, and a srcdoc document is
 * never in quirks mode, where a percentage height would do. The wrapper has no script (it loads exactly once, by
 * design), so a constructed stylesheet is not an option either. Strict mode's view reports its size, and the element
 * warns when the frame came out short (network-host.ts, _checkViewSize).
 */
export const WRAPPER_STYLE = 'html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}';
