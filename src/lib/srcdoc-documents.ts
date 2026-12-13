import { assertHashableScript, assertParserSafeScript } from './csp/script-hash';
import { escapeAttribute, FRAME_REFERRER_POLICY, WRAPPER_BASE, WRAPPER_STYLE } from './frame-documents';
import { mintUncodedError } from './minted-errors';

/**
 * The `srcdoc` documents of the network modes (OR-2026-11-07-network-modes-build-flag; ADR-009), which the element writes through the one HTML
 * sink of the library's (html-sinks.ts, setLibrarySrcdoc):
 *
 *   host page
 *   ├─ wrapper frame  (library-owned, CSP: frame-src 'none')
 *   │  └─ guest frame (security block first, then untrusted content; strict mode's: the view document)
 *   └─ bridge frame   (with fetchBridge: library-owned, its own policy, the hashed bootstrap; buildBridgeDocument)
 *
 * The wrapper exists because no CSP directive limits where a document may navigate *itself*.
 * The embedder's frame-src does: it is checked on every navigation of a child frame, including
 * ones the child starts, and before the request is sent. So the guest cannot carry data out
 * by navigating itself (location.href, links, forms, meta refresh) — research 14.
 *
 * Sealed mode writes none of them: its view is the served file (sealed-document.ts; design 03), which the element frames
 * by its URL, so the default build has no `srcdoc` document and no module of it imports this one.
 */

// Only frame-src: the guest srcdoc inherits this policy, so anything stricter would also bind the guest.
// It has no base-uri on purpose: the wrapper's own <base> (WRAPPER_BASE) must apply. Nothing untrusted
// can add a <base> to the wrapper (it has no script, and the guest is cross-origin to it), and the
// guest's own policy keeps base-uri 'none'.
export const WRAPPER_CSP = "frame-src 'none'";

export interface GuestDocumentParts {
    csp: string;
    bootstrapScript: string; // trusted script that runs before any guest content
    content?: string; // untrusted markup
    // The bootstrap writes the guest markup itself, with document.write() as its last statement (markup
    // references, markup-references.ts). Then the document ends with the bootstrap script, so what it
    // writes is the rest of the document: not even our </head> follows (a guest <plaintext> would turn
    // it into text). `content` must be empty then.
    bootstrapWritesContent?: boolean;
}

/**
 * Builds the guest document.
 * The security block is *prepended* rather than spliced into the user's markup: the parser then
 * always sees the CSP <meta> first, inside <head>, and the user's own doctype, <html> and <head>
 * tags that follow are ignored (or merged) by the parser. No user content can come before the policy
 * or swallow it (research 11.3).
 */
export function buildGuestDocument(parts: GuestDocumentParts): string {
    // The bootstrap is library text plus literals that escape "<" (toInlineScriptLiteral); asserted anyway,
    // since a build (a consumer's bundler, a minifier) could put "</script" into a library function's source.
    assertParserSafeScript(parts.bootstrapScript);
    const securityBlock = [
        `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(parts.csp)}">`,
        // No CSP directive governs <link rel=dns-prefetch> or rel=preconnect: they resolve a host name, or open a
        // connection, to any origin (BR:PD3). This turns DNS prefetching off for the guest
        // document where an engine honours it (Firefox); what remains is a residual (docs/API.md, "Mode limits"), closed by strict mode.
        `<meta http-equiv="x-dns-prefetch-control" content="off">`,
        `<script>${parts.bootstrapScript}</script>`,
    ].join('');

    if (parts.bootstrapWritesContent) {
        if (parts.content) throw mintUncodedError(Error, '[Sandbox] guest markup is either written by the bootstrap or embedded, not both');
        return `<!DOCTYPE html><html><head>${securityBlock}`;
    }
    return `<!DOCTYPE html><html><head>${securityBlock}</head>${parts.content ?? ''}`;
}

// Legacy attributes for browsers that predate the `allow` attribute for a feature.
// When `allow` covers the feature, the legacy attribute is ignored.
const LEGACY_PERMISSION_ATTRIBUTES: Record<string, string> = {
    fullscreen: 'allowfullscreen',
};

/**
 * The iframe attributes that delegate `permissions` (Permissions Policy features) to a frame.
 * Each feature is granted to `*`: the default allowlist ('src') resolves to a fresh opaque origin
 * for a sandboxed srcdoc frame, which never matches the frame's document, so Firefox and WebKit
 * would deny the feature. The frame can only ever hold our document (it cannot navigate), so `*`
 * grants nothing more.
 */
export function permissionAttributes(permissions: readonly string[]): Record<string, string> {
    if (permissions.length === 0) return {};

    const attributes: Record<string, string> = {
        allow: permissions.map(permission => `${permission} *`).join('; '),
    };
    for (const permission of permissions) {
        const legacy = LEGACY_PERMISSION_ATTRIBUTES[permission];
        if (legacy) attributes[legacy] = '';
    }
    return attributes;
}

/**
 * The start of every wrapper document (buildWrapperDocument): its policy, before anything else. The Trusted Types
 * policy the element assigns a srcdoc through (trusted-types.ts) blesses only HTML that starts with it.
 */
export const WRAPPER_PREFIX = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${WRAPPER_CSP}">`;

/**
 * Builds the wrapper document that embeds the guest document.
 * The wrapper carries the same sandbox flags as the guest: nested sandbox flags only ever add up,
 * so a stricter wrapper would silently restrict the guest as well.
 * The same goes for `allow` (Permissions Policy): a feature reaches the guest only if every frame
 * on the way delegates it.
 * Sized by WRAPPER_STYLE, and by presentational attributes where a host page's style-src refuses it (see there).
 */
export function buildWrapperDocument(guestDocument: string, sandboxFlags: string, permissions: readonly string[] = []): string {

    let permissionMarkup = '';
    for (const [name, value] of Object.entries(permissionAttributes(permissions))) {
        permissionMarkup += value ? ` ${name}="${escapeAttribute(value)}"` : ` ${name}`;
    }

    const guestFrame = `<iframe sandbox="${escapeAttribute(sandboxFlags)}"${permissionMarkup} referrerpolicy="${FRAME_REFERRER_POLICY}" width="100%" height="100%" frameborder="0" srcdoc="${escapeAttribute(guestDocument)}"></iframe>`;

    // The base and the referrer policy sit in <head>, so both are in force before the parser reaches the
    // guest frame: the guest takes its base URL and referrer policy from the wrapper when it is created.
    const head = `<base href="${WRAPPER_BASE}">`
        + `<meta name="referrer" content="${FRAME_REFERRER_POLICY}">`
        + `<style>${WRAPPER_STYLE}</style>`;

    return `${WRAPPER_PREFIX}${head}</head><body marginwidth="0" marginheight="0">${guestFrame}</body></html>`;
}

/**
 * The start of the fetch bridge's frame document (buildBridgeDocument): its policy, whose first directives are always
 * these (csp-generator.ts, bridgeFramePolicy). The Trusted Types policy the element assigns a srcdoc through
 * (trusted-types.ts) blesses only HTML that starts with it or with WRAPPER_PREFIX.
 */
export const BRIDGE_POLICY_START = "default-src 'none'; script-src ";
export const BRIDGE_PREFIX = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${BRIDGE_POLICY_START}`;

/** The sandbox flags of the fetch bridge's frame: scripts, and an opaque origin of its own (never allow-same-origin). */
export const BRIDGE_FRAME_SANDBOX = 'allow-scripts';

/**
 * Builds the fetch bridge's frame document (BD1:ISO-1; bridge-frame.ts): its policy (bridgeFramePolicy), no referrer,
 * and the library's hashed bootstrap in a script element with the bridge's role (`role`, in-sandbox-view.ts,
 * BRIDGE_ROLE), which runs the bridge's frame there. Nothing else: no guest byte, no markup, no style. Its base is the
 * wrapper's (WRAPPER_BASE): a srcdoc takes the host page's URL as its base otherwise, and the bootstrap's environment
 * check (environment-check.ts, S74) reads about:blank there as in every document of the library's.
 */
export function buildBridgeDocument(csp: string, bootstrap: string, role: string): string {
    if (!csp.startsWith(BRIDGE_POLICY_START)) throw mintUncodedError(Error, '[Sandbox] the bridge frame document needs the bridge frame policy');
    assertHashableScript(bootstrap);
    return `${BRIDGE_PREFIX}${escapeAttribute(csp.slice(BRIDGE_POLICY_START.length))}"><meta name="referrer" content="${FRAME_REFERRER_POLICY}"><base href="${WRAPPER_BASE}"><script data-role="${escapeAttribute(role)}">${bootstrap}</script></head><body></body></html>`;
}

/**
 * Strict mode's view document: the policy, the inherited referrer policy restated, the bootstrap, and an empty body. No
 * guest byte is ever part of it: rendered markup arrives later, through the renderer.
 */
export function buildViewDocument(csp: string, bootstrap: string): string {
    return '<!DOCTYPE html><html><head>'
        + `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">`
        + '<meta name="referrer" content="no-referrer">'
        + `<script>${bootstrap}</script>`
        + '</head><body></body></html>';
}
