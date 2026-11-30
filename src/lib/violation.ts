/**
 * CSP violation reports from the guest (backlog S5).
 *
 * The guest bootstrap (in-sandbox-script.ts) listens for securitypolicyviolation before any guest code
 * runs and forwards each one over the port as a VIOLATION frame; the host turns it into a 'violation'
 * event on the element. A <meta> policy cannot use report-uri / report-to (S7), so this is the only
 * reporting route. The bootstrap's request gate (S74) reports the fetch(), XMLHttpRequest and WebSocket requests it
 * refuses itself, as VIOLATION frames of the same shape on every engine, marked by their sourceFile (GATE_SOURCE_FILE).
 *
 * What a report is worth: every field comes from the guest's realm. The guest's end of the port never reaches guest
 * code (CAPTURE_POINT, ADR-002#the-channel), but the bootstrap shares its realm with guest code, which can bend what
 * the bootstrap reads, so a report is a claim by the guest, never a host fact. A report is evidence that the guest
 * attempted something the policy refused; the absence of reports proves nothing, since guest code can suppress its
 * own (and a frame the guest creates reports to itself, not here). Hence the detail is minimal, every field is
 * validated and clamped here, and the number of events per environment is capped.
 */

/**
 * What each field of `SecurityPolicyViolationEvent.prototype` reads to guest code in the guest's worker (strict, sealed and
 * worker mode; S74, class A: INHERITED_CONTEXT.cspPolicyText; BD6:ISO-1): its type's empty value. The worker inherits its
 * view's policy list (strict and worker mode's: the host page's; sealed mode's: the served file's, with any header on it),
 * and a violation of it carries that policy's text (`originalPolicy`), its report setting
 * (`disposition`, `sample`) and the document's state; the bootstrap stops every trusted one at its own listener, and this
 * is what is left for an event the guest makes itself. A field an engine adds and this list does not name reads `''`;
 * test/e2e/sealed-host-policy.spec.ts enumerates the prototype on every engine against it. The library reads the
 * platform's getters, captured before (in-sandbox-script.ts, readEvent).
 */
export const VIOLATION_EVENT_FIELDS: Readonly<Record<string, string | number>> = Object.freeze({
    documentURI: '', referrer: '', blockedURI: '', effectiveDirective: '', violatedDirective: '', originalPolicy: '',
    sourceFile: '', sample: '', disposition: '', statusCode: 0, lineNumber: 0, columnNumber: 0,
    // WebKit's names for the line and the column, beside the standard ones
    lineno: 0, colno: 0,
});

/**
 * The `detail` of a `violation` event: the guest's policy refused a load. Guest-supplied: validated and clamped, but not
 * trusted.
 *
 * @remarks
 * A report is evidence that the guest attempted something the policy refused, never a host fact: guest code can suppress
 * its own reports, and a frame the guest creates reports to itself. A `fetch()`, `XMLHttpRequest` or `WebSocket` request
 * of the guest's realm to an origin `origins.connect` does not list (in strict mode, any `WebSocket`) is refused by the
 * library's request gate before the browser sees it, and reported by the gate in every mode and on every engine, with
 * the same fields: `directive`
 * `'connect-src'`, `blockedURI` the URL without credentials or fragment, `sourceFile` `'web-sandbox:request-gate'`, no
 * line or column (in strict mode `source` `'logic'`). Reports the browser raises itself depend on the engine in workers
 * (WebKit raises none there), so what remains of them there, such as a redirect the browser refuses, is per engine. At
 * most {@link VIOLATION_EVENT_LIMIT} events per environment; in strict mode per `source`, and for the view per directive,
 * so refused loads of one kind never hide a report of another. See ADR-005.
 */
export interface SandboxViolation {
    /** The effective directive that refused the load, e.g. `'connect-src'` or `'img-src'`. */
    directive: string;
    /**
     * What was refused: a URL (possibly reduced to its origin by the browser; a `data:` or `blob:` URL is reported by its
     * scheme alone), or `'inline'`, `'eval'` and the like. At most 2048 characters. Guest-controlled text: show it with
     * `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or `console` format-string sink.
     */
    blockedURI: string;
    /**
     * Where the refused code ran, when the browser says (a `blob:` URL, `about:srcdoc` and the like), or
     * `'web-sandbox:request-gate'` for a request the library's request gate refused. At most 2048 characters.
     * Guest-controlled text: show it with `textContent`, never in an HTML, URL (such as a link `href`), `eval`, template or
     * `console` format-string sink.
     */
    sourceFile?: string;
    /** The line of the refused code, a positive integer, when the browser gives one. */
    lineNumber?: number;
    /** The column of the refused code, a positive integer, when the browser gives one. */
    columnNumber?: number;
    /**
     * Strict and sealed mode (ADR-005, ADR-008): which document's report this is, set by the element from the port it
     * arrived on, never read from the report. `'view'` is the view document, which runs no guest code, so its reports are
     * the library's own and complete up to the cap. `'logic'` is the worker: in strict mode the request gate's reports, the
     * same on every engine, and in both modes the browser's own worker reports, which guest code can forge or suppress
     * like any cooperative-mode report and which depend on the engine (WebKit raises none in workers).
     */
    source?: 'view' | 'logic';
}

/**
 * Most `violation` events one environment can produce; later reports are dropped, with one warning. It bounds the host
 * work a guest can cause through this channel, since dispatching an event runs embedder listeners. In strict mode it applies
 * per `source`, and for the view per directive. The guest bootstrap stops forwarding at the same number.
 */
export const VIOLATION_EVENT_LIMIT = 100;

/**
 * The directive names a browser's report can carry as the effective directive (CSP Level 3 fetch, document and
 * navigation directives): the strict view counts its reports per name in this list, plus one count for every other
 * name (host.ts, _dispatchViolation), so its events are bounded whatever names arrive.
 */
export const VIOLATION_DIRECTIVES: readonly string[] = [
    'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr',
    'img-src', 'font-src', 'connect-src', 'media-src', 'object-src', 'frame-src', 'child-src', 'worker-src',
    'manifest-src', 'base-uri', 'form-action', 'frame-ancestors',
];

/**
 * The count a strict view's report is kept under: its directive when it is a known one, else `'*'`. The host counts by
 * it (host.ts, _dispatchViolation); the view counts by the same partition (VIEW_OPTIONS.violationDirectives is
 * VIOLATION_DIRECTIVES), so the two cap the same reports (BD3:LIM-3).
 */
export const violationBucket = (directive: string): string => (VIOLATION_DIRECTIVES.includes(directive) ? directive : '*');

/**
 * The `sourceFile` of a report of the request gate (in-sandbox-script.ts): a request of the guest's realm that the gate
 * refused, before the browser saw it. Not a URL, so no report of the browser's carries it.
 */
export const GATE_SOURCE_FILE = 'web-sandbox:request-gate';

/** Longest string of a report the host keeps (blockedURI, sourceFile); a longer one is cut on receipt. */
export const VIOLATION_MAX_STRING = 2048;
const DIRECTIVE = /^[a-z][a-z-]{0,63}$/;

const clampString = (value: unknown): string | undefined =>
    typeof value === 'string' ? value.slice(0, VIOLATION_MAX_STRING) : undefined;

const positiveInteger = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * Validates one VIOLATION frame from the port and returns the event detail, or null to drop it: a frame
 * without a well-formed directive name or a string blockedURI is not a report. Only the fields named in
 * SandboxViolation are read; anything else on the frame is ignored.
 */
export function toViolationDetail(frame: unknown, source?: 'view' | 'logic'): SandboxViolation | null {
    if (!frame || typeof frame !== 'object') return null;
    const data = frame as Record<string, unknown>;

    const directive = data.directive;
    if (typeof directive !== 'string' || !DIRECTIVE.test(directive)) return null;
    const blockedURI = clampString(data.blockedURI);
    if (blockedURI === undefined) return null;

    const detail: SandboxViolation = { directive, blockedURI };
    const sourceFile = clampString(data.sourceFile);
    if (sourceFile) detail.sourceFile = sourceFile;
    const lineNumber = positiveInteger(data.lineNumber);
    if (lineNumber !== undefined) detail.lineNumber = lineNumber;
    const columnNumber = positiveInteger(data.columnNumber);
    if (columnNumber !== undefined) detail.columnNumber = columnNumber;
    if (source === 'view' || source === 'logic') detail.source = source;

    return Object.freeze(detail);
}
